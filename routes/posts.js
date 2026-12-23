/**
 * Posts Routes Module
 * 
 * Handles all blog post-related endpoints including:
 * - Creating, updating, and deleting posts
 * - Retrieving posts (with pagination and filtering)
 * - Post reactions (like, love, etc.)
 * - Post engagement metrics
 * - Admin post management
 * 
 * @module routes/posts
 * @requires express
 * @requires express-validator
 * @requires multer
 */

const express = require('express');
const crypto = require('crypto');
const { containsBadWords } = require('../utils/filter');
const { body, validationResult } = require('express-validator');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createIpLimiter, createUserOrIpLimiter, IS_PRODUCTION } = require('../lib/route-rate-limits');
const { createNotification, markCoauthorInviteNotificationRead } = require('../utils/notifications');
const pool = require('../config/database');
const { getDbDriver } = require('../config/database');
const { authenticateToken, requireAdmin, optionalAuth, requirePermission, requireVerified, hasPermission } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');
const { sanitize, sanitizeText } = require('../lib/sanitize');
const { jsonForUploadError } = require('../lib/upload-error');
const { requireImageMagicBytes, requirePdfMagicBytes } = require('../lib/upload-magic');
const { findPublicUserByUsername } = require('../lib/user-lookup');
const { ciLike } = require('../lib/search-sql');

const sanitizer = require('sanitize-html');
const { optimizeImage } = require('../utils/image-optimizer');
const { POST_COUNT_JOINS, POST_COUNT_SELECT } = require('../lib/post-aggregates');
const { normalizeCategoryValue, persistCategories, splitCategories } = require('../lib/post-categories');
const { mutedFilterSql, isSeparated } = require('../lib/user-mutes');
const { blockIfMuted } = require('../middleware/mute-check');
const { buildPostSearchFilter } = require('../lib/post-search');
const { attachPostPublicExtras, attachCoauthorsToPosts, fetchPostWithCounts, loadPostDetailBundle, enrichPostDetailLive, attachUserReactionsToPosts, loadGuestCommentsPage } = require('../lib/post-public-detail');
const {
    TTL_LIST,
    TTL_DETAIL,
    TTL_FILTERS,
    getListVersion,
    getPostVersion,
    hashQuery,
    listCacheKey,
    detailCacheKey,
    reactionsCacheKey,
    commentsCacheKey,
    getOrLoad,
    invalidatePostPublic,
    setPublicCacheHeaders,
} = require('../lib/post-public-cache');
const { logUserActivity, logStaffAction } = require('../utils/activityLogger');
const { incrementCommentReplyCount } = require('../lib/vote-denorm');
const {
    commentCountsOnPost,
    adjustPostReactionCount,
    adjustPostCommentCount,
} = require('../lib/post-counts');
const { applyPostPublishDelta } = require('../lib/profile-stats');
const { normalizeUserContentRow } = require('../lib/user-content-soft-delete');
const { preparePostContentForStorage, preparePostContentForDisplay } = require('../lib/quill-content');
const { sendValidationError } = require('../lib/validation-response');
const { checkGrammar } = require('../lib/grammar-check');
const { pdfToBlogContent, applyImageUrls } = require('../lib/pdf-import');
const { reimportPdfIntoPost } = require('../lib/reimport-pdf-content');
const { recordPostRevision, recordPostActivityEvent, listPostRevisions, getPostRevision, getRevisionDiff } = require('../lib/post-revisions');
const { markdownToQuillDelta } = require('../lib/markdown-to-delta');

const router = express.Router();

router.use(methodRateLimit(
    createIpLimiter('rte-posts-read', 100, 400),
    createUserOrIpLimiter('rte-posts-write', 35, 140)
));
const IS_POSTGRES = getDbDriver() === 'postgres';

/**
 * Defensive sanitizer for user-supplied names that are embedded in
 * notification messages. These notifications are sometimes rendered
 * with innerHTML on the client, so we strip any HTML/JS before storing.
 */
function safeNameForNotification(...values) {
    for (const v of values) {
        if (typeof v === 'string' && v.trim().length > 0) {
            return sanitizeText(v.trim()).slice(0, 80) || 'Someone';
        }
    }
    return 'Someone';
}

async function getFeaturedPostIds() {
    try {
        const [rows] = await pool.execute("SELECT value FROM site_settings WHERE `key` = 'featured_post_ids' LIMIT 1");
        if (!rows || rows.length === 0 || !rows[0].value) return [];
        const parsed = JSON.parse(rows[0].value);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .map((v) => Number(v))
            .filter((n) => Number.isInteger(n) && n > 0);
    } catch (_) {
        return [];
    }
}

function schedulePostCacheInvalidate(postId, slug) {
    void invalidatePostPublic(postId, { slug }).catch(() => {});
}

/**
 * Rate limiter for single-post views (prevents viewbotting by limiting requests per IP)
 * 60 requests per minute per IP for viewing individual posts
 */
const postViewLimiter = createLimiter({
    prefix: 'rte-posts-view',
    windowMs: 1 * 60 * 1000,
    max: 60,
    message: { message: 'Too many post views; please slow down.' },
});

/** List/search endpoints hit the DB with joins — tighter than generic GET. */
const postListLimiter = createLimiter({
    prefix: 'rte-posts-list',
    windowMs: 60 * 1000,
    max: IS_PRODUCTION ? 50 : 200,
    keyGenerator: (req) => `ip:${req.ip}`,
    message: { message: 'Too many requests; please slow down.' },
});

const postAuthorReadLimiter = createLimiter({
    prefix: 'rte-posts-author-read',
    windowMs: 60 * 1000,
    max: IS_PRODUCTION ? 40 : 160,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many requests; please slow down.' },
});

/**
 * Rate limiter for post reactions (add/remove) — prevents reaction botting
 * 30 requests per minute per IP
 */
const reactionLimiter = createLimiter({
    prefix: 'rte-posts-reaction',
    windowMs: 1 * 60 * 1000,
    max: 30,
    message: { message: 'Too many reactions; please slow down.' },
});

/**
 * Rate limiter for post comments — prevents comment spam/botting
 * 15 comments per minute per IP
 */
const commentCreateLimiter = createLimiter({
    prefix: 'rte-posts-comment',
    windowMs: 1 * 60 * 1000,
    max: 15,
    message: { message: 'Too many comments; please slow down.' },
});

/**
 * Rate limiter for post create/update routes.
 *
 * Each write can include a featured image that runs through sharp() resize
 * + WebP encode — that's CPU-heavy enough to be a DoS vector if looped.
 * Keyed on the authenticated user (so a shared NAT doesn't affect others)
 * and cheap enough that real authors won't hit it.
 */
const postWriteLimiter = createLimiter({
    prefix: 'rte-posts-write',
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => (req.user && req.user.id)
        ? `user:${req.user.id}`
        : `ip:${req.ip}`,
    message: { message: 'Too many post writes; please slow down.' }
});

const postCoauthorLimiter = createLimiter({
    prefix: 'rte-posts-coauthor',
    windowMs: 15 * 60 * 1000,
    max: 40,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many co-author requests; please slow down.' },
});

const postAdminMutateLimiter = createLimiter({
    prefix: 'rte-posts-admin-mutate',
    windowMs: 15 * 60 * 1000,
    max: 50,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many post admin actions; please slow down.' },
});

/** Inline editor images — Sharp + disk; tighter cap than general post writes. */
const contentImageUploadLimiter = createLimiter({
    prefix: 'rte-posts-content-image',
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => (req.user && req.user.id)
        ? `user:${req.user.id}`
        : `ip:${req.ip}`,
    message: { message: 'Too many image uploads. Please wait a few minutes.' }
});

/** PDF → draft post import (CPU/memory heavier than a single image). */
const pdfImportLimiter = createLimiter({
    prefix: 'rte-posts-import-pdf',
    windowMs: 15 * 60 * 1000,
    max: 8,
    keyGenerator: (req) => (req.user && req.user.id)
        ? `user:${req.user.id}`
        : `ip:${req.ip}`,
    message: { message: 'Too many PDF imports. Please wait a few minutes.' }
});

const grammarCheckLimiter = createLimiter({
    prefix: 'rte-posts-grammar-check',
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => (req.user && req.user.id)
        ? `user:${req.user.id}`
        : `ip:${req.ip}`,
    message: { message: 'Too many grammar checks. Please wait a few minutes.' }
});

/**
 * Multer Storage Configuration
 * 
 * Uses memory storage for manual processing/optimization via sharp.
 */
const storage = multer.memoryStorage();

const upload = multer({
    storage: storage,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB file limit
        fieldSize: 10 * 1024 * 1024, // allow rich editor JSON content payloads
        files: 2,
    },
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|gif|webp/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);

        if (mimetype && extname) {
            return cb(null, true);
        } else {
            cb(new Error('Only image files are allowed!'));
        }
    }
});

// Shared validators for post creation/updating
const postValidators = [
    body('title')
        .notEmpty().withMessage('Title is required')
        .isLength({ max: 100 }).withMessage('Title must be 100 characters or less'),
    body('content').notEmpty().withMessage('Content is required'),
    body('excerpt').optional().isLength({ max: 300 }).withMessage('Excerpt must be less than 300 characters'),
    body('category').notEmpty().withMessage('Category is required'),
    body('tags').optional().isArray().withMessage('Tags must be an array')
];

// Also create a fields parser to capture text fields along with files
const uploadWithFields = multer({
    storage: storage,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5MB file limit
        fieldSize: 10 * 1024 * 1024, // allow rich editor JSON content payloads
        files: 2,
    },
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|gif|webp/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);

        if (mimetype && extname) {
            return cb(null, true);
        } else {
            cb(new Error('Only image files are allowed!'));
        }
    }
}).any();

// Create a flexible upload middleware that accepts multiple field names
const flexibleUpload = (req, res, next) => {
    
    upload.any()(req, res, (err) => {
        if (err) {
            const { status, message } = jsonForUploadError(err);
            return res.status(status).json({ message });
        }
        
        
        // Map any uploaded file to featured_image field
        if (req.files && req.files.length > 0) {
            req.file = req.files[0];
        }
        
        // Parse tags from string to array if needed
        if (req.body.tags) {
            
            if (typeof req.body.tags === 'string') {
                try {
                    req.body.tags = JSON.parse(req.body.tags);
                } catch (e) {
                    // If JSON parsing fails, treat as comma-separated string
                    req.body.tags = req.body.tags.split(',').map(tag => tag.trim()).filter(tag => tag && tag.length > 0);
                }
            } else if (Array.isArray(req.body.tags)) {
                // If it's already an array, flatten it and process each element
                const allTags = [];
                req.body.tags.forEach(tagItem => {
                    if (typeof tagItem === 'string') {
                        try {
                            const parsed = JSON.parse(tagItem);
                            if (Array.isArray(parsed)) {
                                allTags.push(...parsed);
                            } else {
                                allTags.push(tagItem);
                            }
                        } catch (e) {
                            // If not JSON, treat as comma-separated
                            const splitTags = tagItem.split(',').map(tag => tag.trim()).filter(tag => tag && tag.length > 0);
                            allTags.push(...splitTags);
                        }
                    }
                });
                req.body.tags = allTags;
            }
        }
        
        // Ensure tags is always an array and remove any empty strings
        if (req.body.tags) {
            req.body.tags = Array.isArray(req.body.tags) 
                ? req.body.tags.filter(tag => tag && typeof tag === 'string' && tag.trim().length > 0)
                : [];
        } else {
            req.body.tags = [];
        }
        
        next();
    });
};

// Single-image upload helper for editor-embedded images.
const singleImageUpload = (req, res, next) => {
    upload.single('image')(req, res, (err) => {
        if (err) {
            const { status, message } = jsonForUploadError(err);
            return res.status(status).json({ message });
        }
        next();
    });
};

const pdfUpload = multer({
    storage: storage,
    limits: {
        fileSize: 15 * 1024 * 1024, // 15MB
        files: 1,
    },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        const mime = String(file.mimetype || '').toLowerCase();
        const okExt = ext === '.pdf';
        const okMime = mime === 'application/pdf'
            || mime === 'application/x-pdf'
            || mime === 'application/octet-stream';
        if (okExt && okMime) return cb(null, true);
        cb(new Error('Only PDF files are allowed!'));
    },
});

const singlePdfUpload = (req, res, next) => {
    pdfUpload.single('pdf')(req, res, (err) => {
        if (err) {
            const { status, message } = jsonForUploadError(err);
            return res.status(status).json({ message });
        }
        next();
    });
};

function slugifyTitle(title) {
    const base = String(title || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9 -]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');
    return base || 'post';
}

async function uniquePostSlug(baseSlug, excludeId = null) {
    const root = String(baseSlug || 'post').slice(0, 200) || 'post';
    for (let i = 0; i < 30; i++) {
        const candidate = i === 0 ? root : `${root}-${i}`;
        const sql = excludeId
            ? 'SELECT 1 AS ok FROM posts WHERE slug = ? AND id != ? LIMIT 1'
            : 'SELECT 1 AS ok FROM posts WHERE slug = ? LIMIT 1';
        const params = excludeId ? [candidate, excludeId] : [candidate];
        const [rows] = await pool.execute(sql, params);
        if (!rows.length) return candidate;
    }
    return `${root}-${crypto.randomBytes(3).toString('hex')}`;
}

// Get all published posts (public)
router.get('/', postListLimiter, optionalAuth, async (req, res) => {
    try {
        // Clamp pagination so an attacker cannot request ?limit=1e9 to exhaust DB/memory.
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
        const offset = (page - 1) * limit;
        const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
        const categories = typeof req.query.categories === 'string'
            ? req.query.categories.split(',').map(v => v.trim()).filter(Boolean)
            : [];
        const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : '';
        const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().slice(0, 60) : '';
        const author = typeof req.query.author === 'string' ? req.query.author.trim().slice(0, 60) : '';
        const publishedFrom = typeof req.query.published_from === 'string' ? req.query.published_from : '';
        const publishedTo = typeof req.query.published_to === 'string' ? req.query.published_to : '';
        const dateRange = typeof req.query.date_range === 'string' ? req.query.date_range : '';
        const sortBy = req.query.sort || 'newest'; // newest, most_reactions, most_views, most_comments, oldest, relevance
        const isPostgres = getDbDriver() === 'postgres';
        const tagSearchExpr = isPostgres ? 'CAST(p.tags AS TEXT)' : 'p.tags';

        const whereParts = ["(p.status = 'published' OR (p.status = 'scheduled' AND p.published_at <= NOW()))"];
        const params = [];

        if (categories.length > 0) {
            const catClauses = [];
            const catParams = [];
            for (const cat of categories) {
                catClauses.push(`p.category = ? OR p.category LIKE ? OR p.category LIKE ? OR p.category LIKE ?`);
                catParams.push(cat, `${cat},%`, `%,${cat}`, `%,${cat},%`);
            }
            whereParts.push(`(${catClauses.join(' OR ')})`);
            params.push(...catParams);
        } else if (category && category !== 'all') {
            whereParts.push(`(p.category = ? OR p.category LIKE ? OR p.category LIKE ? OR p.category LIKE ?)`);
            params.push(category, `${category},%`, `%,${category}`, `%,${category},%`);
        }

        let searchFilter = { useFulltext: false };
        if (search) {
            searchFilter = await buildPostSearchFilter(pool, search, { tagSearchExpr });
            if (searchFilter.clause) {
                whereParts.push(searchFilter.clause.replace(/^AND\s+/, ''));
                params.push(...searchFilter.params);
            }
        }

        if (tag) {
            whereParts.push(`LOWER(${tagSearchExpr}) LIKE LOWER(?)`);
            params.push(`%${tag}%`);
        }

        if (author) {
            whereParts.push(`(${ciLike('u.username')} OR ${ciLike('u.display_name')})`);
            const authorTerm = `%${author}%`;
            params.push(authorTerm, authorTerm);
        }

        if (dateRange === '7d' || dateRange === '30d' || dateRange === '90d' || dateRange === '1y') {
            const days = dateRange === '7d' ? 7 : dateRange === '30d' ? 30 : dateRange === '90d' ? 90 : 365;
            whereParts.push('p.published_at >= DATE_SUB(NOW(), INTERVAL ? DAY)');
            params.push(days);
        } else {
            if (publishedFrom) {
                whereParts.push('DATE(p.published_at) >= DATE(?)');
                params.push(publishedFrom);
            }
            if (publishedTo) {
                whereParts.push('DATE(p.published_at) <= DATE(?)');
                params.push(publishedTo);
            }
        }

        const whereClause = `WHERE ${whereParts.join(' AND ')}`;

        const listVer = await getListVersion();
        const cacheKey = listCacheKey(`main:${hashQuery({
            page, limit, category, categories, search, tag, author,
            publishedFrom, publishedTo, dateRange, sortBy,
        })}`, listVer);

        const { value: cachedPayload, hit } = await getOrLoad(cacheKey, TTL_LIST, async () => {
            // Determine ORDER BY clause based on sort parameter
            let orderBy;
            const orderParams = [];
            switch (sortBy) {
                case 'most_reactions':
                    orderBy = 'ORDER BY p.reaction_count DESC, p.published_at DESC';
                    break;
                case 'most_views':
                    orderBy = 'ORDER BY p.view_count DESC, p.published_at DESC';
                    break;
                case 'most_comments':
                    orderBy = 'ORDER BY p.comment_count DESC, p.published_at DESC';
                    break;
                case 'oldest':
                    orderBy = 'ORDER BY p.published_at ASC';
                    break;
                case 'relevance':
                    if (search && searchFilter.useFulltext && searchFilter.rankExpr) {
                        orderBy = `ORDER BY ${searchFilter.rankExpr} DESC, p.published_at DESC`;
                        orderParams.push(String(search).trim().slice(0, 120));
                    } else if (search) {
                        const relevanceTerm = `%${search}%`;
                        const rel = (col) => `(CASE WHEN ${ciLike(col)} THEN 1 ELSE 0 END)`;
                        orderBy = `
                        ORDER BY (
                            ${rel('p.title')} * 7
                            + ${rel('p.excerpt')} * 4
                            + ${rel('p.content')} * 2
                            + ${rel('p.category')} * 3
                            + (CASE WHEN LOWER(${tagSearchExpr}) LIKE LOWER(?) THEN 1 ELSE 0 END) * 3
                        ) DESC, p.published_at DESC
                    `;
                        orderParams.push(relevanceTerm, relevanceTerm, relevanceTerm, relevanceTerm, relevanceTerm);
                    } else {
                        orderBy = 'ORDER BY p.published_at DESC';
                    }
                    break;
                case 'newest':
                default:
                    orderBy = 'ORDER BY p.published_at DESC';
                    break;
            }

            const [posts] = await pool.execute(`
            SELECT 
                p.*,
                u.username as author_username,
                u.display_name as author_display_name,
                u.first_name as author_first_name,
                u.last_name as author_last_name,
                ${POST_COUNT_SELECT}
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            ${POST_COUNT_JOINS}
            ${whereClause}
            ${orderBy}
            LIMIT ? OFFSET ?
        `, [...params, ...orderParams, limit, offset]);

            const [countResult] = await pool.execute(`
            SELECT COUNT(*) as total
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            ${whereClause}
        `, params);

            const totalPosts = countResult[0].total;
            const totalPages = Math.ceil(totalPosts / limit);

            posts.forEach((post) => {
                post.user_reactions = [];
            });
            await attachCoauthorsToPosts(posts);

            return {
                posts,
                filters: {
                    search,
                    category: category || null,
                    categories,
                    tag: tag || null,
                    author: author || null,
                    dateRange: dateRange || null,
                    publishedFrom: publishedFrom || null,
                    publishedTo: publishedTo || null,
                    sort: sortBy,
                },
                pagination: {
                    currentPage: page,
                    totalPages,
                    totalPosts,
                    hasNext: page < totalPages,
                    hasPrev: page > 1,
                },
            };
        });

        let payload = cachedPayload || {
            posts: [],
            filters: {},
            pagination: { currentPage: page, totalPages: 0, totalPosts: 0, hasNext: false, hasPrev: false },
        };
        if (req.user && payload.posts && payload.posts.length) {
            const posts = payload.posts.map((p) => ({ ...p }));
            await attachUserReactionsToPosts(posts, req.user.id);
            payload = { ...payload, posts };
        }

        setPublicCacheHeaders(res, hit);
        res.json(payload);

    } catch (error) {
        console.error('Get posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get blog filter metadata for dynamic blog UI
router.get('/filters', postListLimiter, async (req, res) => {
    try {
        const listVer = await getListVersion();
        const cacheKey = listCacheKey('filters', listVer);
        const { value, hit } = await getOrLoad(cacheKey, TTL_FILTERS, async () => {
            const publishWhere = "(p.status = 'published' OR (p.status = 'scheduled' AND p.published_at <= NOW()))";

            // Catalog desks from post_categories, plus any free-text categories
            // that only exist on posts (comma-split), so the archive can filter
            // by every category — not just ones already in the lookup table.
            const [categoryRows] = await pool.execute(`
            SELECT c.name AS category, COUNT(p.id) AS post_count
            FROM post_categories c
            LEFT JOIN posts p ON (
                p.category = c.name OR
                p.category LIKE CONCAT(c.name, ',%') OR
                p.category LIKE CONCAT('%,', c.name) OR
                p.category LIKE CONCAT('%,', c.name, ',%')
            ) AND ${publishWhere}
            GROUP BY c.id, c.name
            ORDER BY post_count DESC, c.name ASC
        `);
            const [fromPosts] = await pool.execute(`
            SELECT category AS name, COUNT(*) AS post_count
            FROM posts p
            WHERE ${publishWhere}
              AND category IS NOT NULL AND category != ''
            GROUP BY category
        `);
            const byName = new Map();
            for (const row of categoryRows || []) {
                byName.set(String(row.category), {
                    category: String(row.category),
                    post_count: Number(row.post_count) || 0,
                    fromPosts: false,
                });
            }
            for (const row of fromPosts || []) {
                const count = Number(row.post_count) || 0;
                for (const name of splitCategories(row.name, Infinity)) {
                    const existing = byName.get(name);
                    if (existing) {
                        // Catalog LIKE counts win; free-text-only desks accumulate.
                        if (existing.fromPosts) existing.post_count += count;
                    } else {
                        byName.set(name, { category: name, post_count: count, fromPosts: true });
                    }
                }
            }
            const mergedCategories = Array.from(byName.values())
                .map(({ category, post_count }) => ({ category, post_count }))
                .sort((a, b) => {
                    const countDiff = (Number(b.post_count) || 0) - (Number(a.post_count) || 0);
                    if (countDiff !== 0) return countDiff;
                    return String(a.category || '').localeCompare(String(b.category || ''));
                });

            const isPostgres = getDbDriver() === 'postgres';
            const [tagRows] = await pool.execute(
                isPostgres
                    ? `
                    SELECT tags
                    FROM posts
                    WHERE (status = 'published' OR (status = 'scheduled' AND published_at <= NOW()))
                      AND tags IS NOT NULL
                    ORDER BY published_at DESC
                    LIMIT 1000
                `
                    : `
                    SELECT tags
                    FROM posts
                    WHERE (status = 'published' OR (status = 'scheduled' AND published_at <= NOW()))
                      AND tags IS NOT NULL AND tags != ''
                    ORDER BY published_at DESC
                    LIMIT 1000
                `
            );

            const tagCounts = {};
            for (const row of tagRows) {
                let tags = row.tags;
                if (!tags) continue;
                if (typeof tags === 'string') {
                    try {
                        tags = JSON.parse(tags);
                    } catch (_) {
                        tags = tags.split(',').map(t => t.trim());
                    }
                }
                if (!Array.isArray(tags)) continue;
                for (const rawTag of tags) {
                    const normalized = String(rawTag || '').trim();
                    if (!normalized) continue;
                    tagCounts[normalized] = (tagCounts[normalized] || 0) + 1;
                }
            }

            const topTags = Object.entries(tagCounts)
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                .slice(0, 40)
                .map(([name, post_count]) => ({ name, post_count }));

            return {
                categories: mergedCategories,
                tags: topTags,
            };
        });

        setPublicCacheHeaders(res, hit);
        res.json(value || { categories: [], tags: [] });
    } catch (error) {
        console.error('Get post filters error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Admin-curated featured posts for homepage.
router.get('/featured', postListLimiter, async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 6, 1), 20);
        const listVer = await getListVersion();
        const cacheKey = listCacheKey(`featured:${limit}`, listVer);
        const { value, hit } = await getOrLoad(cacheKey, TTL_LIST, async () => {
            const publishedWhere = "(p.status = 'published' OR (p.status = 'scheduled' AND p.published_at <= NOW()))";
            const featuredIds = await getFeaturedPostIds();

            let featuredRows = [];
            if (featuredIds.length > 0) {
                const placeholders = featuredIds.map(() => '?').join(',');
                const [rows] = await pool.execute(
                    `
                SELECT
                    p.*,
                    u.username as author_username,
                    u.display_name as author_display_name,
                    ${POST_COUNT_SELECT}
                FROM posts p
                LEFT JOIN users u ON p.author_id = u.id
                ${POST_COUNT_JOINS}
                WHERE ${publishedWhere}
                  AND p.id IN (${placeholders})
                `,
                    featuredIds
                );
                const byId = new Map(rows.map((r) => [Number(r.id), r]));
                featuredRows = featuredIds.map((id) => byId.get(Number(id))).filter(Boolean);
            }

            if (featuredRows.length < limit) {
                const excludeIds = featuredRows.map((r) => Number(r.id));
                const excludeClause = excludeIds.length ? `AND p.id NOT IN (${excludeIds.map(() => '?').join(',')})` : '';
                const [fallbackRows] = await pool.execute(
                    `
                SELECT
                    p.*,
                    u.username as author_username,
                    u.display_name as author_display_name,
                    ${POST_COUNT_SELECT}
                FROM posts p
                LEFT JOIN users u ON p.author_id = u.id
                ${POST_COUNT_JOINS}
                WHERE ${publishedWhere}
                  ${excludeClause}
                ORDER BY p.published_at DESC
                LIMIT ?
                `,
                    [...excludeIds, limit - featuredRows.length]
                );
                featuredRows = featuredRows.concat(fallbackRows);
            }

            const posts = featuredRows.slice(0, limit);
            await attachCoauthorsToPosts(posts);
            return { posts };
        });

        setPublicCacheHeaders(res, hit);
        res.json(value || { posts: [] });
    } catch (error) {
        console.error('Get featured posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Trending feed ranked by engagement score + recency.
router.get('/trending', postListLimiter, async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 6, 1), 20);
        const listVer = await getListVersion();
        const cacheKey = listCacheKey(`trending:${limit}`, listVer);
        const { value, hit } = await getOrLoad(cacheKey, TTL_LIST, async () => {
            const [rows] = await pool.execute(
                `
            SELECT
                p.*,
                u.username as author_username,
                u.display_name as author_display_name,
                ${POST_COUNT_SELECT},
                (
                    (COALESCE(p.view_count, 0) * 1.0)
                    + (COALESCE(p.reaction_count, 0) * 4.0)
                    + (COALESCE(p.comment_count, 0) * 3.0)
                ) as trending_score
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            ${POST_COUNT_JOINS}
            WHERE (p.status = 'published' OR (p.status = 'scheduled' AND p.published_at <= NOW()))
            ORDER BY trending_score DESC, p.published_at DESC
            LIMIT ?
            `,
                [limit]
            );
            await attachCoauthorsToPosts(rows);
            return { posts: rows };
        });

        setPublicCacheHeaders(res, hit);
        res.json(value || { posts: [] });
    } catch (error) {
        console.error('Get trending posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Personalized recommendation feed for homepage.
router.get('/recommended', postListLimiter, optionalAuth, async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 6, 1), 20);
        const publishedWhere = "(p.status = 'published' OR (p.status = 'scheduled' AND p.published_at <= NOW()))";

        // Fallback for guests: popular published posts.
        if (!req.user || !req.user.id) {
            const listVer = await getListVersion();
            const cacheKey = listCacheKey(`recommended:guest:${limit}`, listVer);
            const { value, hit } = await getOrLoad(cacheKey, TTL_LIST, async () => {
                const [rows] = await pool.execute(
                    `
                SELECT
                    p.*,
                    u.username as author_username,
                    u.display_name as author_display_name,
                    ${POST_COUNT_SELECT}
                FROM posts p
                LEFT JOIN users u ON p.author_id = u.id
                ${POST_COUNT_JOINS}
                WHERE ${publishedWhere}
                ORDER BY p.reaction_count DESC, p.view_count DESC, p.published_at DESC
                LIMIT ?
                `,
                    [limit]
                );
                await attachCoauthorsToPosts(rows);
                return { posts: rows };
            });
            setPublicCacheHeaders(res, hit);
            return res.json(value || { posts: [] });
        }

        // Build category preferences from user reactions + comments.
        const [categoryPrefs] = await pool.execute(
            `
            SELECT category, SUM(weight) AS score
            FROM (
                SELECT p.category AS category, COUNT(*) * 3 AS weight
                FROM reactions r
                JOIN posts p ON p.id = r.post_id
                WHERE r.user_id = ? AND p.category IS NOT NULL AND p.category != ''
                GROUP BY p.category
                UNION ALL
                SELECT p.category AS category, COUNT(*) * 2 AS weight
                FROM comments c
                JOIN posts p ON p.id = c.post_id
                WHERE c.user_id = ? AND p.category IS NOT NULL AND p.category != ''
                GROUP BY p.category
            ) t
            GROUP BY category
            ORDER BY score DESC
            LIMIT 5
            `,
            [req.user.id, req.user.id]
        );

        const preferredCategories = (categoryPrefs || []).map((r) => r.category).filter(Boolean);

        let rows;
        if (preferredCategories.length > 0) {
            const [interacted] = await pool.execute(
                `
                SELECT DISTINCT p.id
                FROM posts p
                LEFT JOIN reactions r ON r.post_id = p.id AND r.user_id = ?
                LEFT JOIN comments c ON c.post_id = p.id AND c.user_id = ?
                WHERE r.id IS NOT NULL OR c.id IS NOT NULL
                `,
                [req.user.id, req.user.id]
            );
            const interactedIds = interacted.map((r) => Number(r.id)).filter(Boolean);
            const excludeClause = interactedIds.length ? `AND p.id NOT IN (${interactedIds.map(() => '?').join(',')})` : '';
            const catParams = [];
            const catClauses = preferredCategories.map(() => {
                return `p.category = ? OR p.category LIKE ? OR p.category LIKE ? OR p.category LIKE ?`;
            }).join(' OR ');
            for (const cat of preferredCategories) {
                catParams.push(cat, `${cat},%`, `%,${cat}`, `%,${cat},%`);
            }
            [rows] = await pool.execute(
                `
                SELECT
                    p.*,
                    u.username as author_username,
                    u.display_name as author_display_name,
                    ${POST_COUNT_SELECT},
                    (
                        (COALESCE(p.reaction_count, 0) * 4.0)
                        + (COALESCE(p.comment_count, 0) * 3.0)
                        + (COALESCE(p.view_count, 0) * 1.0)
                    ) as recommendation_score
                FROM posts p
                LEFT JOIN users u ON p.author_id = u.id
                ${POST_COUNT_JOINS}
                WHERE ${publishedWhere}
                  AND (${catClauses})
                  ${excludeClause}
                ORDER BY recommendation_score DESC, p.published_at DESC
                LIMIT ?
                `,
                [...catParams, ...interactedIds, limit]
            );
        } else {
            [rows] = await pool.execute(
                `
                SELECT
                    p.*,
                    u.username as author_username,
                    u.display_name as author_display_name,
                    ${POST_COUNT_SELECT}
                FROM posts p
                LEFT JOIN users u ON p.author_id = u.id
                ${POST_COUNT_JOINS}
                WHERE ${publishedWhere}
                ORDER BY p.reaction_count DESC, p.view_count DESC, p.published_at DESC
                LIMIT ?
                `,
                [limit]
            );
        }

        // Small catalogs: if personalized results are empty/thin, backfill with popular posts.
        const picked = Array.isArray(rows) ? rows.slice() : [];
        if (picked.length < limit) {
            const excludeIds = picked.map((r) => Number(r.id)).filter(Boolean);
            const excludeClause = excludeIds.length
                ? `AND p.id NOT IN (${excludeIds.map(() => '?').join(',')})`
                : '';
            const [fillRows] = await pool.execute(
                `
                SELECT
                    p.*,
                    u.username as author_username,
                    u.display_name as author_display_name,
                    ${POST_COUNT_SELECT}
                FROM posts p
                LEFT JOIN users u ON p.author_id = u.id
                ${POST_COUNT_JOINS}
                WHERE ${publishedWhere}
                  ${excludeClause}
                ORDER BY p.reaction_count DESC, p.view_count DESC, p.published_at DESC
                LIMIT ?
                `,
                [...excludeIds, limit - picked.length]
            );
            rows = picked.concat(fillRows || []);
        }

        await attachCoauthorsToPosts(rows);
        res.json({ posts: rows });
    } catch (error) {
        console.error('Get recommended posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get categories
router.get('/categories/list', postListLimiter, async (req, res) => {
    try {
        const [categories] = await pool.execute(`
            SELECT c.name as category, COUNT(p.id) as post_count
            FROM post_categories c
            LEFT JOIN posts p ON (
                p.category = c.name OR 
                p.category LIKE CONCAT(c.name, ',%') OR 
                p.category LIKE CONCAT('%,', c.name) OR 
                p.category LIKE CONCAT('%,', c.name, ',%')
            ) AND p.status = 'published'
            GROUP BY c.id, c.name
            ORDER BY post_count DESC, c.name ASC
        `);

        res.json({ categories });

    } catch (error) {
        console.error('Get categories error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get categories for authenticated editors (contributor/admin).
// Merges categories from both posts and post_categories so editor dropdowns
// stay in sync with the admin Categories panel.
router.get('/categories/editor', authenticateToken, postAuthorReadLimiter, async (req, res) => {
    try {
        const [fromPosts] = await pool.execute(`
            SELECT category AS name, COUNT(*) AS post_count
            FROM posts
            WHERE category IS NOT NULL AND category != ''
            GROUP BY category
        `);

        let fromTable = [];
        try {
            const [rows] = await pool.execute('SELECT name FROM post_categories');
            fromTable = rows || [];
        } catch (_) {}

        // posts.category can hold a comma-separated list (multi-category posts),
        // so split each row into individual category names and tally counts.
        const byName = new Map();
        (fromPosts || []).forEach((row) => {
            const count = Number(row.post_count) || 0;
            splitCategories(row.name, Infinity).forEach((name) => {
                const existing = byName.get(name);
                if (existing) existing.post_count += count;
                else byName.set(name, { name, post_count: count });
            });
        });

        (fromTable || []).forEach((row) => {
            if (!byName.has(row.name)) {
                byName.set(row.name, { name: row.name, post_count: 0 });
            }
        });

        const categories = Array.from(byName.values()).sort((a, b) => {
            const countDiff = (Number(b.post_count) || 0) - (Number(a.post_count) || 0);
            if (countDiff !== 0) return countDiff;
            return String(a.name || '').localeCompare(String(b.name || ''));
        });

        res.json({ categories });
    } catch (error) {
        console.error('Get editor categories error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get single post by ID (public with admin override) — rate limited and deduped to prevent viewbotting
router.get('/id/:id', postViewLimiter, optionalAuth, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }

        const isAdmin = req.user && req.user.is_admin;
        const isNumeric = /^\d+$/.test(String(id));
        let whereClause = isNumeric ? 'WHERE p.id = ?' : 'WHERE p.slug = ?';
        let params = [id];

        if (!isAdmin) {
            whereClause += " AND (p.status = 'published' OR (p.status = 'scheduled' AND p.published_at <= NOW()))";
        }

        const userData = req.user ? {
            id: req.user.id,
            username: req.user.username,
            first_name: req.user.first_name,
            last_name: req.user.last_name,
            is_admin: req.user.is_admin,
        } : null;

        let hit = false;
        let post;
        if (isAdmin) {
            post = await fetchPostWithCounts(whereClause, params);
            if (!post) return res.status(404).json({ message: 'Post not found' });
            await attachPostPublicExtras(post, req);
            post.content = preparePostContentForDisplay(post.content);
        } else {
            const postId = isNumeric ? Number(id) : null;
            let resolvedId = postId;
            if (!resolvedId) {
                const row = await fetchPostWithCounts(whereClause, params);
                if (!row) return res.status(404).json({ message: 'Post not found' });
                resolvedId = Number(row.id);
            }
            const postVer = await getPostVersion(resolvedId);
            const cacheKey = detailCacheKey(resolvedId, postVer);
            const loaded = await getOrLoad(cacheKey, TTL_DETAIL, () => loadPostDetailBundle(whereClause, params));
            hit = loaded.hit;
            if (!loaded.value) return res.status(404).json({ message: 'Post not found' });
            post = await enrichPostDetailLive(loaded.value, req);
        }

        setPublicCacheHeaders(res, hit);
        res.json({ post, user: userData });

    } catch (error) {
        console.error('Get post by ID error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// ——— Author/contributor routes (must be before /:slug so "author" is not matched as slug) ———
// Check author/contributor permissions for post creation (for frontend UI)
router.get('/author/permissions', authenticateToken, postAuthorReadLimiter, async (req, res) => {
    try {
        // Admins can always create and publish posts
        if (req.user && req.user.is_admin) {
            return res.json({ canCreate: true, canPublish: true, reason: 'admin' });
        }

        const [rows] = await pool.execute(`
            SELECT p.name
            FROM permissions p
            JOIN role_permissions rp ON p.id = rp.permission_id
            JOIN user_roles ur ON rp.role_id = ur.role_id
            WHERE ur.user_id = ? AND p.name IN ('posts.create', 'posts.publish')
        `, [req.user.id]);

        const names = new Set((rows || []).map((row) => row.name));
        res.json({
            canCreate: names.has('posts.create'),
            canPublish: names.has('posts.publish'),
        });
    } catch (error) {
        console.error('Author permissions check error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Upload an image used inside rich post content (Quill editor embeds).
router.post(
    '/content-image',
    authenticateToken,
    requireVerified,
    requirePermission('posts.create'),
    contentImageUploadLimiter,
    singleImageUpload,
    requireImageMagicBytes,
    async (req, res) => {
    try {
        const optimizedName = await optimizeImage(req.file.buffer, 'uploads', 'post-content', 'content');
        return res.status(201).json({ url: `/uploads/${optimizedName}` });
    } catch (error) {
        if (error && (error.status === 400 || error.code === 'INVALID_IMAGE_MAGIC')) {
            const u = jsonForUploadError(error);
            return res.status(u.status).json({ message: u.message });
        }
        console.error('Upload content image error:', error);
        return res.status(500).json({ message: 'Failed to upload image' });
    }
});

/**
 * Import a PDF as a draft blog post (editable text + embedded images → Quill delta).
 * Available to contributors with posts.create and admins.
 */
router.post(
    '/import-pdf',
    authenticateToken,
    requireVerified,
    requirePostAuthoringAccess,
    pdfImportLimiter,
    singlePdfUpload,
    requirePdfMagicBytes,
    async (req, res) => {
        try {

            let parsed;
            try {
                parsed = await pdfToBlogContent(req.file.buffer, {
                    filename: req.file.originalname,
                });
            } catch (parseErr) {
                const status = parseErr && parseErr.status ? parseErr.status : 400;
                return res.status(status).json({
                    message: (parseErr && parseErr.message) || 'Failed to parse PDF',
                });
            }

            const titleOverride = typeof req.body.title === 'string' ? req.body.title.trim() : '';
            const title = (titleOverride || parsed.title || 'Imported PDF').slice(0, 100);
            const categoryRaw = typeof req.body.category === 'string' && req.body.category.trim()
                ? req.body.category.trim()
                : 'General';
            const normalizedCategory = normalizeCategoryValue(categoryRaw);

            const imageUrls = [];
            for (const img of parsed.images) {
                try {
                    const optimizedName = await optimizeImage(img.buffer, 'uploads', 'pdf-img', {
                        maxWidth: 1600,
                        preserveFormat: true,
                        quality: 92,
                    });
                    imageUrls.push(`/uploads/${optimizedName}`);
                } catch (imgErr) {
                    console.warn('PDF import image optimize failed:', imgErr && imgErr.message);
                    imageUrls.push('');
                }
            }

            const markdown = applyImageUrls(parsed.markdown, imageUrls);
            // Store as Quill delta so the editor/preview/public page share the same structure
            // (HTML paste into Quill is lossy for headings, lists, and images).
            const delta = markdownToQuillDelta(markdown);
            const safeContent = preparePostContentForStorage(JSON.stringify(delta));
            if (!safeContent) {
                return res.status(400).json({ message: 'PDF produced empty content after conversion.' });
            }

            const excerpt = (typeof req.body.excerpt === 'string' && req.body.excerpt.trim()
                ? req.body.excerpt.trim()
                : parsed.excerpt).slice(0, 300);

            // Do not auto-pick a cover from PDF images — author sets featured image manually.
            const featuredImage = null;

            const slug = await uniquePostSlug(slugifyTitle(title));

            const [result] = await pool.execute(`
                INSERT INTO posts (title, slug, content, excerpt, featured_image, author_id, status, category, tags, published_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
                title,
                slug,
                safeContent,
                excerpt ?? null,
                featuredImage,
                req.user.id,
                'draft',
                normalizedCategory,
                JSON.stringify([]),
                null,
            ]);

            await persistCategories(pool, normalizedCategory);
            await logUserActivity(req.user.id, 'post_created', `Imported PDF as draft: "${title}"`, req);
            if (req.user.is_admin) {
                await logStaffAction(req.user.id, 'post_created', `Imported PDF as draft: "${title}"`, null, result.insertId, req);
            }

            schedulePostCacheInvalidate(result.insertId, slug);

            return res.status(201).json({
                message: 'PDF imported as an editable draft (experimental — review formatting before publishing).',
                postId: result.insertId,
                slug,
                title,
                status: 'draft',
                imageCount: imageUrls.filter(Boolean).length,
                totalPages: parsed.totalPages,
                mode: parsed.mode || 'editable',
            });
        } catch (error) {
            console.error('Import PDF error:', error);
            return res.status(500).json({ message: 'Failed to import PDF' });
        }
    }
);

/**
 * Re-import a PDF into an existing draft/scheduled post (replace Quill content).
 */
router.post(
    '/:id/reimport-pdf',
    authenticateToken,
    requireVerified,
    requirePostAuthoringAccess,
    pdfImportLimiter,
    singlePdfUpload,
    requirePdfMagicBytes,
    async (req, res) => {
        try {
            let { id } = req.params;
            if (id && isNaN(id)) {
                const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
                if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
                id = pRes[0].id;
            }

            const [posts] = await pool.execute(
                'SELECT id, title, slug, author_id, status FROM posts WHERE id = ?',
                [id]
            );
            if (!posts.length) {
                return res.status(404).json({ message: 'Post not found' });
            }
            const post = posts[0];

            if (!req.user.is_admin) {
                const canEdit = await hasPermission(req.user.id, 'posts.edit');
                if (!canEdit) {
                    return res.status(403).json({ message: "Permission 'posts.edit' required." });
                }
            }

            let allowed = canManagePost(req.user, post);
            if (!allowed) {
                const [coauthors] = await pool.execute(
                    "SELECT id FROM post_coauthors WHERE post_id = ? AND user_id = ? AND status = 'accepted'",
                    [id, req.user.id]
                );
                allowed = coauthors.length > 0;
            }
            if (!allowed) {
                return res.status(403).json({ message: 'You are not allowed to edit this post' });
            }

            if (!req.user.is_admin && post.status === 'published') {
                return res.status(403).json({ message: 'Re-import is only available for drafts and scheduled posts' });
            }

            const result = await reimportPdfIntoPost(id, req.file.buffer, req.file.originalname);
            await logUserActivity(req.user.id, 'post_updated', `Re-imported PDF into post: "${result.title}"`, req);
            if (req.user.is_admin) {
                await logStaffAction(req.user.id, 'post_updated', `Re-imported PDF into post #${id}`, null, id, req);
            }
            schedulePostCacheInvalidate(id, result.slug);

            return res.json({
                message: 'PDF re-imported. Review formatting before publishing.',
                ...result,
            });
        } catch (error) {
            const status = error && error.status ? error.status : 500;
            if (status >= 500) console.error('Re-import PDF error:', error);
            return res.status(status).json({ message: (error && error.message) || 'Failed to re-import PDF' });
        }
    }
);

const GRAMMAR_FIELD_IDS = new Set(['title', 'excerpt', 'content']);

async function requirePostAuthoringAccess(req, res, next) {
    if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
    }
    try {
        const allowed = await hasPermission(req.user.id, 'posts.create')
            || await hasPermission(req.user.id, 'posts.edit')
            || await hasPermission(req.user.id, 'admin.access');
        if (!allowed) {
            return res.status(403).json({
                message: "Permission 'posts.create', 'posts.edit', or 'admin.access' required",
            });
        }
        next();
    } catch (error) {
        console.error('Post authoring access check error:', error);
        return res.status(500).json({ message: 'Error checking permissions' });
    }
}

// Spell/grammar check for contributor editor (proxies LanguageTool).
router.post(
    '/grammar-check',
    authenticateToken,
    requireVerified,
    requirePostAuthoringAccess,
    grammarCheckLimiter,
    async (req, res) => {
        try {
            const fields = Array.isArray(req.body && req.body.fields) ? req.body.fields : [];
            if (!fields.length) {
                return res.status(400).json({ message: 'No text provided for grammar check.' });
            }
            if (fields.length > 3) {
                return res.status(400).json({ message: 'Too many fields in grammar check request.' });
            }

            const language = req.body && req.body.language ? String(req.body.language) : 'en-US';
            const results = [];
            let truncated = false;

            for (const field of fields) {
                const id = field && field.id ? String(field.id) : '';
                if (!GRAMMAR_FIELD_IDS.has(id)) {
                    return res.status(400).json({ message: `Unsupported grammar check field: ${id || '(empty)'}` });
                }
                const text = field && field.text != null ? String(field.text) : '';
                if (!text.trim()) continue;

                const checked = await checkGrammar(text, { language });
                if (checked.truncated) truncated = true;
                results.push({
                    id,
                    matches: checked.matches,
                    checkedLength: checked.checkedLength,
                    originalLength: checked.originalLength,
                });
            }

            return res.json({ results, truncated, language });
        } catch (error) {
            console.error('Grammar check error:', error);
            const status = error.status && error.status >= 400 && error.status < 600
                ? error.status
                : 502;
            return res.status(status).json({
                message: error.message || 'Grammar check service unavailable. Please try again later.',
            });
        }
    }
);

// Get current user's posts (for contributor panel)
router.get('/author/mine', authenticateToken, postAuthorReadLimiter, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const requestedLimit = parseInt(req.query.limit, 10) || 50;
        const limit = Math.min(Math.max(requestedLimit, 1), 100);
        const offset = (page - 1) * limit;

        // Include posts the user authored AND posts where they are an accepted
        // co-author, so co-authored posts are editable from the contributor panel.
        let total = 0;
        let posts = [];
        try {
            const [countRows] = await pool.execute(`
                SELECT COUNT(*) AS total FROM (
                    SELECT p.id FROM posts p WHERE p.author_id = ?
                    UNION
                    SELECT p.id FROM posts p
                    JOIN post_coauthors c ON c.post_id = p.id
                    WHERE c.user_id = ? AND c.status = 'accepted' AND p.author_id <> ?
                ) combined
            `, [req.user.id, req.user.id, req.user.id]);
            total = countRows[0]?.total || 0;

            [posts] = await pool.execute(`
                SELECT id, title, slug, status, category, created_at, updated_at, published_at,
                       view_count, comment_count, reaction_count, is_coauthor
                FROM (
                    SELECT p.id, p.title, p.slug, p.status, p.category, p.created_at, p.updated_at, p.published_at,
                           COALESCE(p.view_count, 0) AS view_count,
                           COALESCE(p.comment_count, 0) AS comment_count,
                           COALESCE(p.reaction_count, 0) AS reaction_count,
                           0 AS is_coauthor
                    FROM posts p WHERE p.author_id = ?
                    UNION ALL
                    SELECT p.id, p.title, p.slug, p.status, p.category, p.created_at, p.updated_at, p.published_at,
                           COALESCE(p.view_count, 0) AS view_count,
                           COALESCE(p.comment_count, 0) AS comment_count,
                           COALESCE(p.reaction_count, 0) AS reaction_count,
                           1 AS is_coauthor
                    FROM posts p
                    JOIN post_coauthors c ON c.post_id = p.id
                    WHERE c.user_id = ? AND c.status = 'accepted' AND p.author_id <> ?
                ) combined
                ORDER BY created_at DESC
                LIMIT ? OFFSET ?
            `, [req.user.id, req.user.id, req.user.id, limit, offset]);
        } catch (unionErr) {
            // Fallback for installs without the post_coauthors table: author-only.
            const [countRows] = await pool.execute(
                'SELECT COUNT(*) AS total FROM posts WHERE author_id = ?',
                [req.user.id]
            );
            total = countRows[0]?.total || 0;
            try {
                [posts] = await pool.execute(`
                    SELECT id, title, slug, status, category, created_at, updated_at, published_at,
                           COALESCE(view_count, 0) AS view_count,
                           COALESCE(comment_count, 0) AS comment_count,
                           COALESCE(reaction_count, 0) AS reaction_count
                    FROM posts
                    WHERE author_id = ?
                    ORDER BY created_at DESC
                    LIMIT ? OFFSET ?
                `, [req.user.id, limit, offset]);
            } catch (countColErr) {
                [posts] = await pool.execute(`
                    SELECT id, title, slug, status, category, created_at, updated_at, published_at,
                           COALESCE(view_count, 0) AS view_count,
                           0 AS comment_count, 0 AS reaction_count
                    FROM posts
                    WHERE author_id = ?
                    ORDER BY created_at DESC
                    LIMIT ? OFFSET ?
                `, [req.user.id, limit, offset]);
            }
        }

        let stats = {
            postCount: total,
            views: posts.reduce((n, p) => n + (Number(p.view_count) || 0), 0),
            comments: posts.reduce((n, p) => n + (Number(p.comment_count) || 0), 0),
            reactions: posts.reduce((n, p) => n + (Number(p.reaction_count) || 0), 0),
            scopedToPage: true
        };
        try {
            const [statRows] = await pool.execute(`
                SELECT
                    COUNT(*) AS post_count,
                    COALESCE(SUM(view_count), 0) AS views,
                    COALESCE(SUM(comment_count), 0) AS comments,
                    COALESCE(SUM(reaction_count), 0) AS reactions
                FROM (
                    SELECT p.id, COALESCE(p.view_count, 0) AS view_count,
                           COALESCE(p.comment_count, 0) AS comment_count,
                           COALESCE(p.reaction_count, 0) AS reaction_count
                    FROM posts p WHERE p.author_id = ?
                    UNION
                    SELECT p.id, COALESCE(p.view_count, 0) AS view_count,
                           COALESCE(p.comment_count, 0) AS comment_count,
                           COALESCE(p.reaction_count, 0) AS reaction_count
                    FROM posts p
                    JOIN post_coauthors c ON c.post_id = p.id
                    WHERE c.user_id = ? AND c.status = 'accepted' AND p.author_id <> ?
                ) combined
            `, [req.user.id, req.user.id, req.user.id]);
            const row = statRows[0] || {};
            stats = {
                postCount: Number(row.post_count) || Number(total) || 0,
                views: Number(row.views) || 0,
                comments: Number(row.comments) || 0,
                reactions: Number(row.reactions) || 0,
                scopedToPage: false
            };
        } catch (_) {
            // Keep page-scoped stats if aggregate query fails (missing columns/table).
        }

        // Normalize numeric fields for clients (drivers may return BIGINT as strings).
        stats = {
            postCount: Number(stats.postCount) || 0,
            views: Number(stats.views) || 0,
            comments: Number(stats.comments) || 0,
            reactions: Number(stats.reactions) || 0,
            scopedToPage: !!stats.scopedToPage
        };
        posts = (posts || []).map((p) => ({
            ...p,
            view_count: Number(p.view_count) || 0,
            comment_count: Number(p.comment_count) || 0,
            reaction_count: Number(p.reaction_count) || 0,
            is_coauthor: Number(p.is_coauthor) || 0
        }));

        res.json({
            posts,
            stats,
            pagination: {
                currentPage: page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
                hasNext: offset + posts.length < total,
                hasPrev: page > 1
            }
        });
    } catch (error) {
        console.error('Get own posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get potential co-authors (users with contributor or admin roles)
router.get('/author/list-potential-coauthors', authenticateToken, requirePermission('posts.create'), postAuthorReadLimiter, async (req, res) => {
    try {
        const [users] = await pool.execute(`
            SELECT DISTINCT u.id, u.username, u.display_name
            FROM users u
            JOIN user_roles ur ON u.id = ur.user_id
            JOIN roles r ON ur.role_id = r.id
            WHERE r.name IN ('contributor', 'admin')
            AND u.is_banned = FALSE
            AND u.is_deactivated = FALSE
            ORDER BY u.username ASC
        `);

        res.json({ users });
    } catch (error) {
        console.error('List potential co-authors error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get single post by ID for editing (author or admin only)
// Two paths so both /author/post/:id and /author/edit/:id work (avoids any route conflicts)
const getAuthorPostForEdit = async (req, res) => {
    try {
        const id = req.params.id;
        if (!id) {
            return res.status(400).json({ message: 'Post ID required' });
        }
        const [posts] = await pool.execute(
            'SELECT id, title, slug, content, excerpt, featured_image, status, category, tags, published_at, author_id FROM posts WHERE id = ?',
            [id]
        );
        if (posts.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }
        const post = posts[0];
        const isAdmin = req.user && req.user.is_admin;
        if (Number(post.author_id) !== Number(req.user.id) && !isAdmin) {
            const [coauthors] = await pool.execute(
                "SELECT id FROM post_coauthors WHERE post_id = ? AND user_id = ? AND status = 'accepted'",
                [id, req.user.id]
            );
            if (!coauthors.length) {
                return res.status(403).json({ message: 'Not authorized to edit this post' });
            }
        }
        if (post.tags && typeof post.tags === 'string') {
            try {
                post.tags = JSON.parse(post.tags);
            } catch (e) {
                post.tags = [];
            }
        }
        res.json({ post });
    } catch (error) {
        console.error('Get author post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
};
router.get('/author/edit/:id', authenticateToken, postAuthorReadLimiter, getAuthorPostForEdit);
router.get('/author/post/:id', authenticateToken, postAuthorReadLimiter, getAuthorPostForEdit);
// Single-segment path so it never matches /:slug (contributor panel "Edit" loads this post)
router.get('/contributor-editor/:id', authenticateToken, postAuthorReadLimiter, getAuthorPostForEdit);

// Get single post by slug (public) — rate limited and deduped to prevent viewbotting
router.get('/:slug', postViewLimiter, optionalAuth, async (req, res) => {
    try {
        const { slug } = req.params;
        const whereClause = "WHERE p.slug = ? AND p.status = 'published'";
        const params = [slug];

        const listVer = await getListVersion();
        const cacheKey = listCacheKey(`detail-slug:${slug}`, listVer);
        const { value, hit } = await getOrLoad(cacheKey, TTL_DETAIL, () => loadPostDetailBundle(whereClause, params));
        if (!value) {
            return res.status(404).json({ message: 'Post not found' });
        }

        const post = await enrichPostDetailLive(value, req);
        setPublicCacheHeaders(res, hit);
        res.json({ post });

    } catch (error) {
        console.error('Get post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Create post (admin only)
router.post('/', authenticateToken, requireAdmin, postWriteLimiter, flexibleUpload, postValidators, async (req, res) => {
    try {
        
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return sendValidationError(res, errors);
        }

        const { title, content, excerpt, category, tags, status = 'draft' } = req.body;
        const normalizedCategory = normalizeCategoryValue(category);
        const safeContent = preparePostContentForStorage(content);
        
        const slug = await uniquePostSlug(slugifyTitle(title));

        let featuredImage = null;
        if (req.file) {
            try {
                const optimizedName = await optimizeImage(req.file.buffer, 'uploads', 'post', 'content');
                featuredImage = `/uploads/${optimizedName}`;
            } catch (err) {
                console.error('Image optimization failed during post creation:', err);
                return res.status(400).json({
                    message: 'Featured image could not be processed. Use a JPG, PNG, GIF, or WebP under 5MB.',
                });
            }
        }
        
        let publishedAt = null;
        if (status === 'published') publishedAt = new Date();
        else if (status === 'scheduled' && req.body.published_at) publishedAt = new Date(req.body.published_at);

        const [result] = await pool.execute(`
            INSERT INTO posts (title, slug, content, excerpt, featured_image, author_id, status, category, tags, published_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            title, 
            slug, 
            safeContent, 
            excerpt ?? null, 
            featuredImage, 
            req.user.id, 
            status, 
            normalizedCategory, 
            JSON.stringify(tags || []),
            publishedAt
        ]);

        await persistCategories(pool, normalizedCategory);

        await applyPostPublishDelta(req.user.id, null, status);

        // Log post creation activity
        await logUserActivity(req.user.id, 'post_created', `Created post: "${title}"`, req);

        // Log staff action (since this requires admin access)
        await logStaffAction(req.user.id, 'post_created', `Created post: "${title}"`, null, result.insertId, req);

        schedulePostCacheInvalidate(result.insertId, slug);

        res.status(201).json({
            message: 'Post created successfully',
            postId: result.insertId,
            slug
        });

    } catch (error) {
        console.error('Create post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});


// Helper to check if a user can manage (edit/archive) a post
function canManagePost(user, post) {
    if (!user || !post) return false;
    if (user.is_admin) return true;
    return Number(user.id) === Number(post.author_id);
}

const STAFF_DISABLED_MESSAGE = 'This post was disabled by staff and cannot be republished. Contact an administrator.';

function postIsStaffDisabled(post) {
    const value = post && post.staff_disabled;
    return value === true || value === 1 || value === '1';
}

/** Staff lock can be lifted only by an admin who can edit posts, not by the author. */
async function userCanModerateStaffDisabledPost(user) {
    if (!user || !user.is_admin) return false;
    if (await hasPermission(user.id, 'admin.superuser')) return true;
    return hasPermission(user.id, 'posts.edit');
}

const { resolvePublishedAtOnEdit } = require('../lib/resolve-published-at');

// Update post (admin only)
router.put('/:id', authenticateToken, requireAdmin, requirePermission('posts.edit'), postWriteLimiter, flexibleUpload, postValidators, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return sendValidationError(res, errors);
        }

        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const { title, content, excerpt, category, tags, status } = req.body;
        const normalizedCategory = normalizeCategoryValue(category);
        const safeContent = preparePostContentForStorage(content);

        // Check if post exists
        const [posts] = await pool.execute(
            'SELECT id, title, slug, content, excerpt, featured_image, author_id, status, category, tags, published_at, created_at, updated_at, view_count, staff_disabled FROM posts WHERE id = ?',
            [id]
        );

        if (posts.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        const post = posts[0];
        await persistCategories(pool, normalizedCategory);

        let slug = post.slug;
        if (title !== post.title) {
            slug = await uniquePostSlug(slugifyTitle(title), id);
        }

        // Handle featured image logic
        let featuredImage = post.featured_image;
        
        if (req.file) {
            try {
                const optimizedName = await optimizeImage(req.file.buffer, 'uploads', 'post', 'content');
                featuredImage = `/uploads/${optimizedName}`;
            } catch (err) {
                console.error('Image optimization failed during admin post update:', err);
                return res.status(400).json({
                    message: 'Featured image could not be processed. Use a JPG, PNG, GIF, or WebP under 5MB.',
                });
            }
        } else if (req.body.removeImage === 'true') {
            // Image should be removed
            featuredImage = null;
        }
        // If neither new file nor removeImage flag, keep existing image

        const nextPublishedAt = resolvePublishedAtOnEdit(post, status, req.body.published_at);
        const requestedStatus = status || post.status;
        const nextStaffDisabled = postIsStaffDisabled(post) && requestedStatus === 'archived' ? 1 : 0;

        await recordPostRevision(pool, {
            previous: post,
            editorId: req.user.id,
            next: {
                title,
                slug,
                content: safeContent,
                excerpt,
                featured_image: featuredImage,
                status,
                category: normalizedCategory,
                tags: tags || [],
                published_at: nextPublishedAt,
            },
        });

        // Update post (published_at preserved once set; updated_at always bumps)
        await pool.execute(`
            UPDATE posts 
            SET title = ?, slug = ?, content = ?, excerpt = ?, featured_image = ?, 
                status = ?, category = ?, tags = ?, published_at = ?, staff_disabled = ?, updated_at = NOW()
            WHERE id = ?
        `, [
            title, 
            slug, 
            safeContent, 
            excerpt, 
            featuredImage, 
            status, 
            normalizedCategory, 
            JSON.stringify(tags || []),
            nextPublishedAt,
            nextStaffDisabled,
            id
        ]);

        await applyPostPublishDelta(post.author_id, post.status, status);

        // Log post editing activity
        await logUserActivity(req.user.id, 'post_edited', `Edited post: "${title}"`, req);

        // Log staff action (since this requires admin access)
        await logStaffAction(req.user.id, 'post_edited', `Edited post: "${title}"`, null, id, req);

        schedulePostCacheInvalidate(id, slug);

        res.json({ message: 'Post updated successfully', postId: Number(id), slug });

    } catch (error) {
        console.error('Update post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Disable/enable post (admin only)
router.patch('/:id/disable', authenticateToken, requireAdmin, requirePermission('posts.edit'), postAdminMutateLimiter, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const { disabled } = req.body;

        const [posts] = await pool.execute('SELECT author_id, status, slug FROM posts WHERE id = ?', [id]);
        
        if (posts.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        // Use archived (not draft) so authors cannot quietly republish a staff-disabled post.
        // staff_disabled distinguishes this from an author archiving their own post.
        const newStatus = disabled ? 'archived' : 'published';
        const staffDisabled = disabled ? 1 : 0;
        await pool.execute(
            'UPDATE posts SET status = ?, staff_disabled = ? WHERE id = ?',
            [newStatus, staffDisabled, id]
        );

        await applyPostPublishDelta(posts[0].author_id, posts[0].status, newStatus);

        // Log staff action
        await logStaffAction(req.user.id, disabled ? 'post_disabled' : 'post_enabled', `Post ${disabled ? 'disabled' : 'enabled'} by admin`, posts[0].author_id, id, req);

        schedulePostCacheInvalidate(id, posts[0].slug);

        res.json({ message: `Post ${disabled ? 'disabled' : 'enabled'} successfully` });

    } catch (error) {
        console.error('Disable post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update post as author (author or admin can edit)
router.put('/:id/author', authenticateToken, postWriteLimiter, flexibleUpload, postValidators, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return sendValidationError(res, errors);
        }

        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const { title, content, excerpt, category, tags, status } = req.body;
        const normalizedCategory = normalizeCategoryValue(category);
        const safeContent = preparePostContentForStorage(content);

        // Check if post exists
        const [posts] = await pool.execute(
            'SELECT id, title, slug, content, excerpt, featured_image, author_id, status, category, tags, published_at, created_at, updated_at, view_count, staff_disabled FROM posts WHERE id = ?',
            [id]
        );

        if (posts.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        const post = posts[0];

        if (postIsStaffDisabled(post) && !(await userCanModerateStaffDisabledPost(req.user))) {
            return res.status(403).json({ message: STAFF_DISABLED_MESSAGE });
        }

        const canEdit = await hasPermission(req.user.id, 'posts.edit')
            || await hasPermission(req.user.id, 'admin.superuser');
        if (!canEdit) {
            return res.status(403).json({ message: "Permission 'posts.edit' required." });
        }

        let isCoauthor = false;
        if (!canManagePost(req.user, post)) {
            const [coauthors] = await pool.execute(
                "SELECT id FROM post_coauthors WHERE post_id = ? AND user_id = ? AND status = 'accepted'",
                [id, req.user.id]
            );
            
            if (coauthors.length > 0) {
                isCoauthor = true;
            } else {
                return res.status(403).json({ message: 'You are not allowed to edit this post' });
            }
        }

        let slug = post.slug;
        if (title !== post.title) {
            slug = await uniquePostSlug(slugifyTitle(title), id);
        }

        // Handle featured image logic
        let featuredImage = post.featured_image;
        
        if (req.file) {
            try {
                const optimizedName = await optimizeImage(req.file.buffer, 'uploads', 'post', 'content');
                featuredImage = `/uploads/${optimizedName}`;
            } catch (err) {
                console.error('Image optimization failed during post update:', err);
                return res.status(400).json({
                    message: 'Featured image could not be processed. Use a JPG, PNG, GIF, or WebP under 5MB.',
                });
            }
        } else if (req.body.removeImage === 'true') {
            featuredImage = null;
        }

        let finalStatus = status || post.status;
        let finalPublishedAt = resolvePublishedAtOnEdit(post, finalStatus, req.body.published_at);
        
        if (isCoauthor) {
            finalStatus = post.status;
            finalPublishedAt = post.published_at;
        } else if (!req.user.is_admin && post.status === 'archived'
            && (finalStatus === 'published' || finalStatus === 'scheduled' || finalStatus === 'draft')) {
            return res.status(403).json({
                message: 'This post was disabled by staff and cannot be republished. Contact an administrator.',
            });
        } else if ((finalStatus === 'published' || finalStatus === 'scheduled') && (post.status !== 'published' && post.status !== 'scheduled')) {
            // Require posts.publish explicitly — admin.access alone is not enough
            const canPublish = await hasPermission(req.user.id, 'posts.publish');
            if (!canPublish) {
                return res.status(403).json({ message: "Permission 'posts.publish' required to publish or schedule posts." });
            }
        }

        const nextStaffDisabled = postIsStaffDisabled(post) && finalStatus === 'archived' ? 1 : 0;

        await recordPostRevision(pool, {
            previous: post,
            editorId: req.user.id,
            next: {
                title,
                slug,
                content: safeContent,
                excerpt,
                featured_image: featuredImage,
                status: finalStatus,
                category: normalizedCategory,
                tags: tags || [],
                published_at: finalPublishedAt,
            },
        });

        await pool.execute(`
            UPDATE posts 
            SET title = ?, slug = ?, content = ?, excerpt = ?, featured_image = ?, 
                status = ?, category = ?, tags = ?, published_at = ?, staff_disabled = ?, updated_at = NOW()
            WHERE id = ?
        `, [
            title, 
            slug, 
            safeContent, 
            excerpt, 
            featuredImage, 
            finalStatus, 
            normalizedCategory, 
            JSON.stringify(tags || []),
            finalPublishedAt,
            nextStaffDisabled,
            id
        ]);

        await persistCategories(pool, normalizedCategory);

        await logUserActivity(req.user.id, 'post_edited', `Edited ${isCoauthor ? 'co-authored' : 'own'} post: "${title}"`, req);

        if (req.user.is_admin) {
            await logStaffAction(req.user.id, 'post_edited', `Edited post as admin via author endpoint: "${title}"`, post.author_id, id, req);
        }

        schedulePostCacheInvalidate(id, slug);

        res.json({ message: 'Post updated successfully', postId: Number(id), slug });
    } catch (error) {
        console.error('Author update post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Create post as author/contributor (requires posts.create permission)
router.post('/author', authenticateToken, requireVerified, requirePermission('posts.create'), postWriteLimiter, flexibleUpload, postValidators, async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return sendValidationError(res, errors);
        }

        const { title, content, excerpt, category, tags, status = 'draft' } = req.body;
        const normalizedCategory = normalizeCategoryValue(category);
        const safeContent = preparePostContentForStorage(content);

        const slug = await uniquePostSlug(slugifyTitle(title));

        let featuredImage = null;
        if (req.file) {
            try {
                const optimizedName = await optimizeImage(req.file.buffer, 'uploads', 'post', 'content');
                featuredImage = `/uploads/${optimizedName}`;
            } catch (err) {
                console.error('Image optimization failed during contributor post creation:', err);
                return res.status(400).json({
                    message: 'Featured image could not be processed. Use a JPG, PNG, GIF, or WebP under 5MB.',
                });
            }
        }
        let publishedAt = null;
        if (status === 'published' || status === 'scheduled') {
            const canPublish = await hasPermission(req.user.id, 'posts.publish');
            if (!canPublish) {
                return res.status(403).json({ message: "Permission 'posts.publish' required to publish or schedule posts." });
            }
            if (status === 'published') {
                publishedAt = new Date();
            } else if (status === 'scheduled' && req.body.published_at) {
                publishedAt = new Date(req.body.published_at);
            }
        }

        const [result] = await pool.execute(`
            INSERT INTO posts (title, slug, content, excerpt, featured_image, author_id, status, category, tags, published_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            title,
            slug,
            safeContent,
            excerpt ?? null,
            featuredImage,
            req.user.id,
            status,
            normalizedCategory,
            JSON.stringify(tags || []),
            publishedAt
        ]);

        await persistCategories(pool, normalizedCategory);

        await logUserActivity(req.user.id, 'post_created', `Created post as contributor: "${title}"`, req);

        schedulePostCacheInvalidate(result.insertId, slug);

        res.status(201).json({
            message: 'Post created successfully',
            postId: result.insertId,
            slug
        });
    } catch (error) {
        console.error('Author create post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Author, accepted coauthor, or admin may view revision history.
 */
async function userCanAccessPostRevisions(user, postId) {
    if (!user || !postId) return false;
    if (user.is_admin) return true;
    const [posts] = await pool.execute('SELECT id, author_id FROM posts WHERE id = ?', [postId]);
    if (!posts.length) return false;
    if (canManagePost(user, posts[0])) return true;
    try {
        const [co] = await pool.execute(
            "SELECT id FROM post_coauthors WHERE post_id = ? AND user_id = ? AND status = 'accepted'",
            [postId, user.id]
        );
        return co.length > 0;
    } catch (_) {
        return false;
    }
}

// Revision history for collaborative editing (3Z0-29)
router.get('/:id/revisions', authenticateToken, postAuthorReadLimiter, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        if (!(await userCanAccessPostRevisions(req.user, id))) {
            return res.status(403).json({ message: 'You are not allowed to view revisions for this post' });
        }
        const revisions = await listPostRevisions(pool, id, { limit: 50 });
        res.json({ revisions });
    } catch (error) {
        console.error('List post revisions error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

router.get('/:id/revisions/:revisionId', authenticateToken, postAuthorReadLimiter, async (req, res) => {
    try {
        let { id, revisionId } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        if (!(await userCanAccessPostRevisions(req.user, id))) {
            return res.status(403).json({ message: 'You are not allowed to view revisions for this post' });
        }
        const revision = await getPostRevision(pool, id, revisionId);
        if (!revision) return res.status(404).json({ message: 'Revision not found' });
        const diff = await getRevisionDiff(pool, id, revisionId);
        res.json({
            revision: {
                id: revision.id,
                post_id: revision.post_id,
                editor_id: revision.editor_id,
                revision_number: revision.revision_number,
                title: revision.title,
                slug: revision.slug,
                content: revision.content,
                content_html: preparePostContentForDisplay(revision.content),
                excerpt: revision.excerpt,
                featured_image: revision.featured_image,
                status: revision.status,
                category: revision.category,
                tags: revision.tags,
                published_at: revision.published_at,
                changed_fields: revision.changed_fields,
                event_type: revision.event_type || 'edit',
                event_meta: revision.event_meta || null,
                created_at: revision.created_at,
                editor_username: revision.editor_username,
                editor_display_name: revision.editor_display_name,
            },
            diff: diff ? {
                compare_to: diff.compare_to,
                fields: diff.fields,
            } : null,
        });
    } catch (error) {
        console.error('Get post revision error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Restore a revision snapshot onto the live post.
 * Saves a new revision of the current state first, then applies the snapshot.
 */
router.post('/:id/revisions/:revisionId/restore', authenticateToken, postWriteLimiter, async (req, res) => {
    try {
        let { id, revisionId } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }

        if (!(await userCanAccessPostRevisions(req.user, id))) {
            return res.status(403).json({ message: 'You are not allowed to restore revisions for this post' });
        }

        const canEdit = await hasPermission(req.user.id, 'posts.edit')
            || await hasPermission(req.user.id, 'admin.superuser');
        if (!canEdit) {
            return res.status(403).json({ message: "Permission 'posts.edit' required." });
        }

        const [posts] = await pool.execute(
            'SELECT id, title, slug, content, excerpt, featured_image, author_id, status, category, tags, published_at, staff_disabled FROM posts WHERE id = ?',
            [id]
        );
        if (!posts.length) return res.status(404).json({ message: 'Post not found' });
        const post = posts[0];

        if (postIsStaffDisabled(post) && !(await userCanModerateStaffDisabledPost(req.user))) {
            return res.status(403).json({ message: STAFF_DISABLED_MESSAGE });
        }

        let isCoauthor = false;
        if (!canManagePost(req.user, post)) {
            const [co] = await pool.execute(
                "SELECT id FROM post_coauthors WHERE post_id = ? AND user_id = ? AND status = 'accepted'",
                [id, req.user.id]
            );
            if (!co.length) {
                return res.status(403).json({ message: 'You are not allowed to restore this post' });
            }
            isCoauthor = true;
        }

        const revision = await getPostRevision(pool, id, revisionId);
        if (!revision) return res.status(404).json({ message: 'Revision not found' });

        let nextStatus = revision.status || post.status;
        let nextPublishedAt = revision.published_at || post.published_at;
        if (isCoauthor) {
            nextStatus = post.status;
            nextPublishedAt = post.published_at;
        }
        const nextStaffDisabled = postIsStaffDisabled(post) && nextStatus === 'archived' ? 1 : 0;

        const nextTags = Array.isArray(revision.tags) ? revision.tags : [];
        const nextPayload = {
            title: revision.title || post.title,
            slug: revision.slug || post.slug,
            content: preparePostContentForStorage(revision.content || ''),
            excerpt: revision.excerpt || '',
            featured_image: revision.featured_image,
            status: nextStatus,
            category: revision.category || post.category,
            tags: nextTags,
            published_at: nextPublishedAt,
        };

        await recordPostRevision(pool, {
            previous: post,
            editorId: req.user.id,
            next: nextPayload,
            eventType: 'restore',
            eventMeta: {
                restored_from_revision_id: revision.id,
                restored_from_revision_number: revision.revision_number,
            },
            force: true,
        });

        await pool.execute(`
            UPDATE posts
            SET title = ?, slug = ?, content = ?, excerpt = ?, featured_image = ?,
                status = ?, category = ?, tags = ?, published_at = ?, staff_disabled = ?
            WHERE id = ?
        `, [
            nextPayload.title,
            nextPayload.slug,
            nextPayload.content,
            nextPayload.excerpt,
            nextPayload.featured_image,
            nextPayload.status,
            nextPayload.category,
            JSON.stringify(nextTags),
            nextPayload.published_at,
            nextStaffDisabled,
            id,
        ]);

        await logUserActivity(
            req.user.id,
            'post_edited',
            `Restored post "${nextPayload.title}" from revision ${revision.revision_number}`,
            req
        );
        if (req.user.is_admin) {
            await logStaffAction(
                req.user.id,
                'post_edited',
                `Restored post from revision ${revision.revision_number}: "${nextPayload.title}"`,
                post.author_id,
                id,
                req
            );
        }

        schedulePostCacheInvalidate(id, nextPayload.slug);

        res.json({
            message: `Restored revision ${revision.revision_number}`,
            post: {
                id: Number(id),
                title: nextPayload.title,
                slug: nextPayload.slug,
                content: preparePostContentForDisplay(nextPayload.content),
                content_raw: nextPayload.content,
                excerpt: nextPayload.excerpt,
                featured_image: nextPayload.featured_image,
                status: nextPayload.status,
                category: nextPayload.category,
                tags: nextTags,
                published_at: nextPayload.published_at,
                author_id: post.author_id,
            },
            restored_revision_number: revision.revision_number,
        });
    } catch (error) {
        console.error('Restore post revision error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get co-authors for a post (all statuses for author/admin, only accepted for others)
router.get('/:id/coauthors', postListLimiter, optionalAuth, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const [posts] = await pool.execute('SELECT author_id FROM posts WHERE id = ?', [id]);
        if (posts.length === 0) return res.status(404).json({ message: 'Post not found' });

        const isAdmin = req.user && req.user.is_admin;
        const isAuthor = req.user && parseInt(req.user.id) === parseInt(posts[0].author_id);
        
        let query = `
            SELECT c.id as coauthor_id, c.status, u.id as user_id, u.username, u.display_name, u.profile_picture 
            FROM post_coauthors c 
            JOIN users u ON c.user_id = u.id 
            WHERE c.post_id = ?
        `;
        
        if (!isAdmin && !isAuthor) {
            query += " AND c.status = 'accepted'";
        }

        const [coauthors] = await pool.execute(query, [id]);
        res.json({ coauthors });
    } catch (error) {
        console.error('Get coauthors error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Add co-author to a post (Sends Invitation)
router.post('/:id/coauthors', authenticateToken, postCoauthorLimiter, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const { username } = req.body;
        
        const [posts] = await pool.execute('SELECT id, title, slug, author_id FROM posts WHERE id = ?', [id]);
        if (posts.length === 0) return res.status(404).json({ message: 'Post not found' });
        
        const post = posts[0];
        if (!canManagePost(req.user, post)) {
            return res.status(403).json({ message: 'Only the author can add coauthors' });
        }
        
        const targetUser = await findPublicUserByUsername(pool, username);
        if (!targetUser) return res.status(404).json({ message: 'User not found' });
        const targetUserId = targetUser.id;
        
        if (targetUserId === post.author_id) {
            return res.status(400).json({ message: 'Cannot add author as coauthor' });
        }

        // Check if already invited or added
        const [existing] = await pool.execute(
            'SELECT status FROM post_coauthors WHERE post_id = ? AND user_id = ?',
            [id, targetUserId]
        );

        if (existing.length > 0) {
            if (existing[0].status === 'accepted') return res.status(400).json({ message: 'User is already a co-author' });
            if (existing[0].status === 'pending') return res.status(400).json({ message: 'Invitation already sent' });
        }
        
        const [result] = await pool.execute(
            "INSERT INTO post_coauthors (post_id, user_id, added_by, status) VALUES (?, ?, ?, 'pending')",
            [id, targetUserId, req.user.id]
        );

        const invitationId = result.insertId;

        await recordPostActivityEvent(pool, {
            postId: id,
            editorId: req.user.id,
            eventType: 'coauthor_invited',
            eventMeta: {
                user_id: targetUserId,
                username: targetUser.username || username,
                display_name: targetUser.display_name || null,
                invitation_id: invitationId,
                status: 'pending',
            },
            changedFields: ['coauthors'],
        });

        // Send notification using utility
        const inviterName = safeNameForNotification(req.user.display_name, req.user.username);
        const safePostTitle = sanitizeText(String(post.title || '')).slice(0, 200);
        await createNotification({
            userId: targetUserId,
            fromUserId: req.user.id,
            type: 'coauthor_invite',
            title: 'Co-author Invitation',
            message: `${inviterName} invited you to be a co-author on "${safePostTitle}"`,
            data: { invitation_id: invitationId, post_id: id, post_title: safePostTitle },
            actionUrl: `${process.env.BASE_URL || ''}/blogs/${post.slug}`,
        });

        res.status(201).json({ message: 'Invitation sent successfully', invitationId });
    } catch (error) {
        console.error('Add coauthor error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Accept co-author invitation
// :id is always a post_coauthors row id (integer). We never resolve via post slug
// here — that would conflate invitation id with post id and break authorization.
router.post('/coauthor-invitation/:id/accept', authenticateToken, postCoauthorLimiter, async (req, res) => {
    try {
        const invitationId = Number(req.params.id);
        if (!Number.isInteger(invitationId) || invitationId <= 0) {
            return res.status(400).json({ message: 'Invalid invitation id' });
        }

        const [invitations] = await pool.execute(`
            SELECT c.*, p.title, p.slug, p.author_id
            FROM post_coauthors c
            JOIN posts p ON c.post_id = p.id
            WHERE c.id = ? AND c.user_id = ? AND c.status = 'pending'
        `, [invitationId, req.user.id]);

        if (invitations.length === 0) {
            return res.status(404).json({ message: 'Invitation not found or unauthorized' });
        }

        const invitation = invitations[0];

        await pool.execute("UPDATE post_coauthors SET status = 'accepted' WHERE id = ?", [invitationId]);

        await recordPostActivityEvent(pool, {
            postId: invitation.post_id,
            editorId: req.user.id,
            eventType: 'coauthor_accepted',
            eventMeta: {
                user_id: req.user.id,
                username: req.user.username || null,
                display_name: req.user.display_name || null,
                invitation_id: invitationId,
                status: 'accepted',
            },
            changedFields: ['coauthors'],
        });

        await markCoauthorInviteNotificationRead(req.user.id, invitationId, 'accepted');

        // Notify original author using utility
        const accepterName = safeNameForNotification(req.user.display_name, req.user.username);
        const safeInviteTitle = sanitizeText(String(invitation.title || '')).slice(0, 200);
        await createNotification({
            userId: invitation.author_id,
            fromUserId: req.user.id,
            type: 'system',
            title: 'Invitation Accepted',
            message: `${accepterName} accepted your co-author invitation for "${safeInviteTitle}"`,
            data: { post_id: invitation.post_id },
            actionUrl: `${process.env.BASE_URL || ''}/blogs/${invitation.slug}`,
        });

        res.json({ message: 'Invitation accepted successfully' });
    } catch (error) {
        console.error('Accept coauthor error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Reject co-author invitation (see note on /accept: :id is an invitation id, not a post)
router.post('/coauthor-invitation/:id/reject', authenticateToken, postCoauthorLimiter, async (req, res) => {
    try {
        const invitationId = Number(req.params.id);
        if (!Number.isInteger(invitationId) || invitationId <= 0) {
            return res.status(400).json({ message: 'Invalid invitation id' });
        }

        const [invitations] = await pool.execute(`
            SELECT c.* FROM post_coauthors c
            WHERE c.id = ? AND c.user_id = ? AND c.status = 'pending'
        `, [invitationId, req.user.id]);

        if (invitations.length === 0) {
            return res.status(404).json({ message: 'Invitation not found or unauthorized' });
        }

        await pool.execute('DELETE FROM post_coauthors WHERE id = ?', [invitationId]);

        await recordPostActivityEvent(pool, {
            postId: invitations[0].post_id,
            editorId: req.user.id,
            eventType: 'coauthor_rejected',
            eventMeta: {
                user_id: req.user.id,
                username: req.user.username || null,
                invitation_id: invitationId,
                status: 'rejected',
            },
            changedFields: ['coauthors'],
        });

        await markCoauthorInviteNotificationRead(req.user.id, invitationId, 'rejected');

        res.json({ message: 'Invitation rejected' });
    } catch (error) {
        console.error('Reject coauthor error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Remove co-author
router.delete('/:id/coauthors/:userId', authenticateToken, postCoauthorLimiter, async (req, res) => {
    try {
        let { id, userId } = req.params;
        // Match the rest of the post API: resolve slug → post id for consistency.
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }

        const [posts] = await pool.execute('SELECT author_id, title, slug FROM posts WHERE id = ?', [id]);
        if (posts.length === 0) return res.status(404).json({ message: 'Post not found' });
        
        if (!canManagePost(req.user, posts[0])) {
            return res.status(403).json({ message: 'Only the author can remove coauthors' });
        }
        
        const [removedUsers] = await pool.execute(
            'SELECT id, username, display_name FROM users WHERE id = ? LIMIT 1',
            [userId]
        );
        const removedUser = removedUsers[0] || null;

        await pool.execute('DELETE FROM post_coauthors WHERE post_id = ? AND user_id = ?', [id, userId]);

        await recordPostActivityEvent(pool, {
            postId: id,
            editorId: req.user.id,
            eventType: 'coauthor_removed',
            eventMeta: {
                user_id: Number(userId),
                username: removedUser ? removedUser.username : null,
                display_name: removedUser ? removedUser.display_name : null,
                status: 'removed',
            },
            changedFields: ['coauthors'],
        });

        // Notify the removed co-author
        const removerName = safeNameForNotification(req.user.display_name, req.user.username);
        const safeTitle = sanitizeText(String(posts[0].title || '')).slice(0, 200);
        await createNotification({
            userId,
            fromUserId: req.user.id,
            type: 'coauthor_removed',
            title: 'Co-author Removed',
            message: `${removerName} removed you as a co-author from "${safeTitle}"`,
            data: { post_id: id, post_title: safeTitle, post_slug: posts[0].slug },
            actionUrl: `${process.env.BASE_URL || ''}/blogs/${posts[0].slug}`,
        });
        
        res.json({ message: 'Co-author removed successfully' });
    } catch (error) {
        console.error('Remove coauthor error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Archive/unarchive post as author (author or admin)
router.patch('/:id/archive', authenticateToken, postWriteLimiter, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const { archived } = req.body;

        const [posts] = await pool.execute('SELECT id, title, slug, excerpt, featured_image, author_id, status, category, tags, published_at, created_at, updated_at, staff_disabled FROM posts WHERE id = ?', [id]);

        if (posts.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        const post = posts[0];

        if (!canManagePost(req.user, post)) {
            return res.status(403).json({ message: 'You are not allowed to archive this post' });
        }

        if (Number(req.user.id) !== Number(post.author_id)) {
            const staffEdit = await hasPermission(req.user.id, 'posts.edit')
                || await hasPermission(req.user.id, 'admin.superuser');
            if (!staffEdit) {
                return res.status(403).json({ message: "Permission 'posts.edit' required." });
            }
        }

        if (!archived && postIsStaffDisabled(post) && !(await userCanModerateStaffDisabledPost(req.user))) {
            return res.status(403).json({ message: STAFF_DISABLED_MESSAGE });
        }

        const newStatus = archived ? 'archived' : 'draft';
        const oldStatus = post.status;
        const clearStaffLock = !archived && postIsStaffDisabled(post);

        await pool.execute(
            clearStaffLock
                ? 'UPDATE posts SET status = ?, staff_disabled = 0 WHERE id = ?'
                : 'UPDATE posts SET status = ? WHERE id = ?',
            [newStatus, id]
        );

        await applyPostPublishDelta(post.author_id, oldStatus, newStatus);

        await logUserActivity(
            req.user.id,
            archived ? 'post_archived' : 'post_unarchived',
            `${archived ? 'Archived' : 'Unarchived'} post ID: ${id}`,
            req
        );

        if (req.user.is_admin) {
            await logStaffAction(
                req.user.id,
                archived ? 'post_archived' : 'post_unarchived',
                `${archived ? 'Archived' : 'Unarchived'} post ID as admin via author endpoint: ${id}`,
                post.author_id,
                id,
                req
            );
        }

        schedulePostCacheInvalidate(id, post.slug);

        res.json({ message: `Post ${archived ? 'archived' : 'unarchived'} successfully` });
    } catch (error) {
        console.error('Archive post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete post (admin only)
router.delete('/:id', authenticateToken, requireAdmin, requirePermission('posts.delete'), postAdminMutateLimiter, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }

        const [toDelete] = await pool.execute(
            'SELECT id, author_id, status, slug FROM posts WHERE id = ?',
            [id]
        );
        if (toDelete.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        const [result] = await pool.execute(
            'DELETE FROM posts WHERE id = ?',
            [id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        await applyPostPublishDelta(toDelete[0].author_id, toDelete[0].status, 'archived');

        // Log post deletion activity
        await logUserActivity(req.user.id, 'post_deleted', `Deleted post ID: ${id}`, req);

        // Log staff action (since this requires admin access)
        await logStaffAction(req.user.id, 'post_deleted', `Deleted post ID: ${id}`, null, id, req);

        schedulePostCacheInvalidate(id, toDelete[0].slug);

        res.json({ message: 'Post deleted successfully' });

    } catch (error) {
        console.error('Delete post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Add reaction to post
router.post('/:id/reactions', reactionLimiter, authenticateToken, blockIfMuted, [
    body('reactionType').isIn(['like', 'love', 'laugh', 'wow', 'sad', 'angry', 'fire', 'sick', 'thumbs_down']).withMessage('Invalid reaction type')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return sendValidationError(res, errors);
        }

        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const { reactionType } = req.body;

        // Check if post exists
        const [posts] = await pool.execute(
            "SELECT id, author_id FROM posts WHERE id = ? AND status = 'published'",
            [id]
        );

        if (posts.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        if (await isSeparated(pool, req.user.id, posts[0].author_id)) {
            return res.status(403).json({ message: 'You cannot react to this post' });
        }

        // Check if this specific reaction already exists
        const [existingReactions] = await pool.execute(
            'SELECT id FROM reactions WHERE user_id = ? AND post_id = ? AND reaction_type = ?',
            [req.user.id, id, reactionType]
        );

        if (existingReactions.length > 0) {
            // Remove the existing reaction (toggle off)
            await pool.execute(
                'DELETE FROM reactions WHERE user_id = ? AND post_id = ? AND reaction_type = ?',
                [req.user.id, id, reactionType]
            );
            await adjustPostReactionCount(id, -1);

            // Log reaction removal activity
            await logUserActivity(req.user.id, 'post_reaction_removed', `Removed ${reactionType} reaction from post ID: ${id}`, req);

            schedulePostCacheInvalidate(id);
            res.json({ message: 'Reaction removed successfully', action: 'removed' });
        } else {
            // Add new reaction (toggle on)
            try {
                await pool.execute(
                    IS_POSTGRES
                        ? 'INSERT INTO reactions (user_id, post_id, reaction_type) VALUES (?, ?, ?) RETURNING post_id'
                        : 'INSERT INTO reactions (user_id, post_id, reaction_type) VALUES (?, ?, ?)',
                    [req.user.id, id, reactionType]
                );
                await adjustPostReactionCount(id, 1);

                // Log reaction addition activity
                await logUserActivity(req.user.id, 'post_reaction_added', `Added ${reactionType} reaction to post ID: ${id}`, req);

                schedulePostCacheInvalidate(id);
                res.json({ message: 'Reaction added successfully', action: 'added' });
            } catch (insertError) {
                const isDuplicate =
                    insertError &&
                    (
                        insertError.code === '23505' || // PostgreSQL unique_violation
                        insertError.code === 'ER_DUP_ENTRY' // MySQL duplicate entry
                    );
                if (!isDuplicate) throw insertError;

                // Another request inserted first; treat as a normal toggle-off.
                await pool.execute(
                    'DELETE FROM reactions WHERE user_id = ? AND post_id = ? AND reaction_type = ?',
                    [req.user.id, id, reactionType]
                );
                await adjustPostReactionCount(id, -1);
                schedulePostCacheInvalidate(id);
                res.json({ message: 'Reaction removed successfully', action: 'removed' });
            }
        }

    } catch (error) {
        console.error('Add reaction error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Remove reaction from post
router.delete('/:id/reactions', reactionLimiter, authenticateToken, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }

        const [result] = await pool.execute(
            'DELETE FROM reactions WHERE user_id = ? AND post_id = ?',
            [req.user.id, id]
        );

        const removed = result.affectedRows ?? result.rowCount ?? 0;
        if (!removed) {
            return res.status(404).json({ message: 'Reaction not found' });
        }
        await adjustPostReactionCount(id, -removed);

        // Log reaction removal activity
        await logUserActivity(req.user.id, 'post_reaction_removed', `Removed reaction from post ID: ${id}`, req);

        schedulePostCacheInvalidate(id);
        res.json({ message: 'Reaction removed successfully' });

    } catch (error) {
        console.error('Remove reaction error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Toggle comment lock on a post (author or admin)
router.patch('/:id/lock-comments', authenticateToken, postWriteLimiter, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const { locked } = req.body;
        if (typeof locked !== 'boolean') {
            return res.status(400).json({ message: 'locked must be a boolean' });
        }

        const [posts] = await pool.execute('SELECT id, author_id FROM posts WHERE id = ?', [id]);
        if (posts.length === 0) return res.status(404).json({ message: 'Post not found' });

        const post = posts[0];
        // Authorization: post author, an accepted co-author, or staff with
        // panel access (admin.access). NOTE: do NOT use the broad `posts.edit`
        // permission here — contributors hold it and could otherwise lock
        // comments on any post they don't own.
        const isAuthor = Number(req.user.id) === Number(post.author_id);
        let allowed = isAuthor || req.user.is_admin || await hasPermission(req.user.id, 'admin.access');
        if (!allowed) {
            const [coauthors] = await pool.execute(
                "SELECT id FROM post_coauthors WHERE post_id = ? AND user_id = ? AND status = 'accepted'",
                [id, req.user.id]
            );
            allowed = coauthors.length > 0;
        }
        if (!allowed) {
            return res.status(403).json({ message: 'Only the post author or admins can lock comments' });
        }

        await pool.execute('UPDATE posts SET comments_locked = ? WHERE id = ?', [locked ? 1 : 0, id]);
        await logUserActivity(req.user.id, locked ? 'comments_locked' : 'comments_unlocked', `${locked ? 'Locked' : 'Unlocked'} comments on post ID: ${id}`, req);

        schedulePostCacheInvalidate(id);

        res.json({ message: `Comments ${locked ? 'locked' : 'unlocked'} successfully`, comments_locked: locked });
    } catch (error) {
        console.error('Toggle comment lock error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Add comment to post
router.post('/:id/comments', commentCreateLimiter, authenticateToken, blockIfMuted, [
    body('content').notEmpty().withMessage('Comment content is required').isLength({ max: 1000 }).withMessage('Comment must be less than 1000 characters')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return sendValidationError(res, errors);
        }

        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const { content, parentId, mentions = [] } = req.body;
        const safeContent = typeof content === 'string' ? sanitize(content) : '';

        // Check if post exists and get author info
        const [posts] = await pool.execute(
            "SELECT id, slug, author_id, comments_locked FROM posts WHERE id = ? AND status = 'published'",
            [id]
        );

        if (posts.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        // Check if comments are locked
        if (posts[0].comments_locked) {
            return res.status(403).json({ message: 'Comments are locked on this post' });
        }

        const postAuthorId = posts[0].author_id;

        if (await isSeparated(pool, req.user.id, postAuthorId)) {
            return res.status(403).json({ message: 'You cannot comment on this post' });
        }

        // If parentId is provided, verify the parent comment belongs to THIS post.
        // Otherwise a client could stitch replies across posts, breaking moderation/threading.
        let verifiedParentId = null;
        if (parentId !== undefined && parentId !== null && parentId !== '') {
            const numericParent = Number(parentId);
            if (!Number.isInteger(numericParent) || numericParent <= 0) {
                return res.status(400).json({ message: 'Invalid parent comment id' });
            }
            const [parentRows] = await pool.execute(
                'SELECT id FROM comments WHERE id = ? AND post_id = ?',
                [numericParent, id]
            );
            if (parentRows.length === 0) {
                return res.status(400).json({ message: 'Parent comment not found on this post' });
            }
            verifiedParentId = numericParent;
        }

        let isApproved = true;
        let isHidden = false;

        if (containsBadWords(safeContent)) {
            isApproved = false;
            isHidden = true;
        } else {
            try {
                const [mod] = await pool.execute('SELECT value FROM site_settings WHERE `key` = ?', ['comment_moderation']);
                if (mod && mod[0] && String(mod[0].value).toLowerCase() === 'manual_approve') isApproved = false;
            } catch (_) {}
        }

        const [result] = await pool.execute(
            'INSERT INTO comments (post_id, user_id, parent_id, content, is_approved, is_hidden) VALUES (?, ?, ?, ?, ?, ?)',
            [id, req.user.id, verifiedParentId, safeContent, isApproved ? 1 : 0, isHidden ? 1 : 0]
        );

        const commentId = result.insertId;
        if (verifiedParentId) {
            await incrementCommentReplyCount(verifiedParentId);
        }
        if (isApproved) {
            await adjustPostCommentCount(id, 1);
        }

        // Notify post author about the new comment (if not commenting on own post)
        if (postAuthorId && postAuthorId !== req.user.id) {
            const commenterName = safeNameForNotification(req.user.first_name, req.user.display_name, req.user.username);
            await createNotification({
                userId: postAuthorId,
                fromUserId: req.user.id,
                type: 'comment',
                title: 'New Comment',
                message: `${commenterName} commented on your post`,
                data: { related_id: id },
                actionUrl: `${process.env.BASE_URL || ''}/blogs/${posts[0].slug}`
            });
        }

        // Create notifications for mentioned users
        if (mentions && mentions.length > 0) {
            for (const username of mentions) {
                try {
                    // Get the mentioned user's ID
                    const mentionedUser = await findPublicUserByUsername(pool, username);

                    if (mentionedUser) {
                        const mentionedUserId = mentionedUser.id;
                        
                        // Don't notify the commenter about their own mention
                        if (mentionedUserId !== req.user.id) {
                            const mentionerName = safeNameForNotification(req.user.first_name, req.user.display_name, req.user.username);
                            await createNotification({
                                userId: mentionedUserId,
                                fromUserId: req.user.id,
                                type: 'mention',
                                title: 'You were mentioned',
                                message: `${mentionerName} mentioned you in a comment`,
                                data: { related_id: Number(id) || null },
                                actionUrl: `${process.env.BASE_URL || ''}/blogs/${posts[0].slug}`
                            });
                        }
                    }
                } catch (error) {
                    console.error('Error creating mention notification:', error);
                }
            }
        }

        // Log comment creation activity
        await logUserActivity(req.user.id, 'comment_created', `Commented on post ID: ${id}`, req);

        schedulePostCacheInvalidate(id, posts[0].slug);

        res.status(201).json({
            message: 'Comment added successfully',
            commentId: result.insertId
        });

    } catch (error) {
        console.error('Add comment error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get reactions for a post
router.get('/:id/reactions', postListLimiter, optionalAuth, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }

        const postVer = await getPostVersion(id);
        const cacheKey = reactionsCacheKey(id, postVer);
        const { value: cached, hit } = await getOrLoad(cacheKey, TTL_DETAIL, async () => {
            const [reactions] = await pool.execute(`
            SELECT reaction_type, COUNT(*) as count
            FROM reactions
            WHERE post_id = ?${mutedFilterSql('reactions.user_id', null)}
            GROUP BY reaction_type
        `, [id]);

            const reactionCounts = {
                like: 0, love: 0, laugh: 0, wow: 0, sad: 0, angry: 0, fire: 0, sick: 0, thumbs_down: 0,
            };
            reactions.forEach((reaction) => {
                reactionCounts[reaction.reaction_type] = reaction.count;
            });
            return { reactions: reactionCounts };
        });

        let userReactions = [];
        if (req.user) {
            const [userReactionData] = await pool.execute(
                'SELECT reaction_type FROM reactions WHERE user_id = ? AND post_id = ?',
                [req.user.id, id]
            );
            userReactions = userReactionData.map((reaction) => reaction.reaction_type);
        }

        setPublicCacheHeaders(res, hit);
        res.json({
            reactions: (cached && cached.reactions) || {
                like: 0, love: 0, laugh: 0, wow: 0, sad: 0, angry: 0, fire: 0, sick: 0, thumbs_down: 0,
            },
            userReactions,
        });

    } catch (error) {
        console.error('Get reactions error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get comments for a post (paginated by top-level; include current user's own pending so they see their reply)
router.get('/:id/comments', postListLimiter, optionalAuth, async (req, res) => {
    try {
        let { id } = req.params;
        if (id && isNaN(id)) {
            const [pRes] = await pool.execute('SELECT id FROM posts WHERE slug = ?', [id]);
            if (pRes.length === 0) return res.status(404).json({ message: 'Post not found' });
            id = pRes[0].id;
        }
        const userId = req.user ? req.user.id : null;
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);
        const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
        const sort = req.query.sort || 'newest'; // newest, oldest, replies, top_voted

        if (!userId) {
            const postVer = await getPostVersion(id);
            const cacheKey = commentsCacheKey(id, postVer, sort, limit, offset);
            const { value, hit } = await getOrLoad(
                cacheKey,
                TTL_DETAIL,
                () => loadGuestCommentsPage(id, sort, limit, offset)
            );
            setPublicCacheHeaders(res, hit);
            return res.json(value || { comments: [], total: 0, hasMore: false });
        }

        // Determine ORDER BY clause based on sort parameter
        let orderClause;
        switch (sort) {
            case 'newest':
                orderClause = 'c.created_at DESC';
                break;
            case 'replies':
                orderClause = 'COALESCE(c.reply_count, 0) DESC, c.created_at DESC';
                break;
            case 'top_voted':
                orderClause = '(COALESCE(c.upvote_count, 0) - COALESCE(c.downvote_count, 0)) DESC, c.created_at DESC';
                break;
            case 'most_upvoted':
                orderClause = 'COALESCE(c.upvote_count, 0) DESC, c.created_at DESC';
                break;
            case 'most_downvoted':
                orderClause = 'COALESCE(c.downvote_count, 0) DESC, c.created_at DESC';
                break;
            default: // 'oldest'
                orderClause = 'c.created_at ASC';
        }

        const baseWhere = (userId
            ? 'c.post_id = ? AND (c.is_hidden = FALSE OR c.user_id = ?) AND (c.is_approved = TRUE OR c.user_id = ?) AND (c.parent_id IS NULL OR c.parent_id = 0)'
            : 'c.post_id = ? AND c.is_approved = TRUE AND c.is_hidden = FALSE AND (c.parent_id IS NULL OR c.parent_id = 0)')
            + mutedFilterSql('c.user_id', userId);
        const countParams = userId ? [id, userId, userId] : [id];

        const [totalResult] = await pool.execute(
            `SELECT COUNT(*) as total FROM comments c WHERE ${baseWhere}`,
            countParams
        );
        const total = Number(totalResult[0]?.total ?? 0);

        const topLevelQuery = `
            SELECT c.*, u.username, u.first_name, u.last_name, u.profile_picture as avatar,
                COALESCE(c.upvote_count, 0) AS upvotes,
                COALESCE(c.downvote_count, 0) AS downvotes
            FROM comments c
            LEFT JOIN users u ON c.user_id = u.id
            WHERE ${baseWhere}
            ORDER BY ${orderClause}
            LIMIT ? OFFSET ?
        `;
        const topLevelParams = [...countParams, limit, offset];
        const [topLevel] = await pool.execute(topLevelQuery, topLevelParams);

        if (topLevel.length === 0) {
            return res.json({ comments: [], total, hasMore: offset + limit < total });
        }

        const topLevelIds = topLevel.map(c => c.id);
        const placeholders = topLevelIds.map(() => '?').join(',');
        const replyWhere = (userId
            ? `c.parent_id IN (${placeholders}) AND (c.is_hidden = FALSE OR c.user_id = ?) AND (c.is_approved = TRUE OR c.user_id = ?)`
            : `c.parent_id IN (${placeholders}) AND c.is_approved = TRUE AND c.is_hidden = FALSE`)
            + mutedFilterSql('c.user_id', userId);
        const replyParams = userId ? [...topLevelIds, userId, userId] : topLevelIds;
        const [replies] = await pool.execute(
            `SELECT c.*, u.username, u.first_name, u.last_name, u.profile_picture as avatar,
                COALESCE(c.upvote_count, 0) AS upvotes,
                COALESCE(c.downvote_count, 0) AS downvotes
             FROM comments c
             LEFT JOIN users u ON c.user_id = u.id
             WHERE ${replyWhere}
             ORDER BY c.parent_id, c.created_at ASC`,
            replyParams
        );

        const allComments = [...topLevel, ...replies];

        // Attach current user's vote to each comment
        if (userId && allComments.length > 0) {
            const allIds = allComments.map(c => c.id);
            const votePlaceholders = allIds.map(() => '?').join(',');
            const [userVotes] = await pool.execute(
                `SELECT comment_id, vote_type FROM comment_votes WHERE user_id = ? AND comment_id IN (${votePlaceholders})`,
                [userId, ...allIds]
            );
            const voteMap = new Map();
            userVotes.forEach((v) => {
                voteMap.set(Number(v.comment_id), v.vote_type);
            });
            allComments.forEach((c) => {
                c.user_vote = voteMap.get(Number(c.id)) || null;
            });
        } else {
            allComments.forEach(c => { c.user_vote = null; });
        }

        const repliesByParent = {};
        replies.forEach(r => {
            if (!repliesByParent[r.parent_id]) repliesByParent[r.parent_id] = [];
            repliesByParent[r.parent_id].push(r);
        });
        const comments = [];
        topLevel.forEach(t => {
            comments.push(normalizeUserContentRow(t));
            (repliesByParent[t.id] || []).forEach(r => comments.push(normalizeUserContentRow(r)));
        });

        res.json({ comments, total, hasMore: offset + limit < total });
    } catch (error) {
        console.error('Get comments error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

module.exports = router; 