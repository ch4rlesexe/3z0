/**
 * Admin Routes Module
 * 
 * Handles all administrative endpoints for managing the platform:
 * - User management (ban, unban, deactivate, etc.)
 * - Post management and moderation
 * - Comment moderation
 * - Wall message moderation
 * - Role and permission management
 * - Analytics and reporting
 * - Punishment history management
 * 
 * All routes require admin authentication and appropriate permissions.
 * 
 * @module routes/admin
 * @requires express
 * @requires express-validator
 *
 * Monolith reduction: keep thin route handlers here; extract reusable logic to lib/*
 * (see existing lib/admin-terminal-rbac, admin-mfa-disable, post-counts, analytics-cache).
 * The staff panel that calls these is frontend/src/admin.
 */

const express = require('express');
const { body, validationResult } = require('express-validator');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createIpLimiter } = require('../lib/route-rate-limits');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { optimizeImage } = require('../utils/image-optimizer');
const pool = require('../config/database');
const { authenticateToken, requireAdmin, requireAdminAccess, requirePermission } = require('../middleware/auth');
const { sendContactReplyEmail, sendAdminMfaDisableCodeEmail } = require('../config/email');
const { CHECK_SPAM_FOLDER_HINT } = require('../lib/email-user-hints');
const {
    ADMIN_MFA_DISABLE_TTL_MS,
    ADMIN_MFA_DISABLE_CODE_LENGTH,
    hashEmailChangeCode,
    generateEmailChangeCode,
    verifyEmailChangeCode,
    ensureAdminMfaDisableColumns,
    mfaDisableHeldUntil,
    clearAdminMfaDisablePending,
} = require('../lib/admin-mfa-disable');
const { clearUserTotp } = require('./two-factor');
const { logStaffAction } = require('../utils/activityLogger');
const { POST_COUNT_JOINS, POST_COUNT_SELECT } = require('../lib/post-aggregates');
const { toListPosts } = require('../lib/post-list');
const { invalidateUserSessions, bumpAndInvalidateUserSessions } = require('../lib/session-invalidate');
const { maskEmail, sendSecurityAlert } = require('../lib/security-alerts');
const {
    commentCountsOnPost,
    adjustPostCommentCount,
    syncPostCommentCount,
    syncPostCountsForPosts,
} = require('../lib/post-counts');
const {
    fetchAdminAnalyticsDashboardData,
} = require('./analytics');
const {
    getCachedDashboard,
    setCachedDashboard,
    invalidateDashboardCache,
} = require('../lib/analytics-cache');
const { invalidatePostPublic, bumpListVersion } = require('../lib/post-public-cache');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { sanitize, sanitizeText, decodeHtmlEntities } = require('../lib/sanitize');
const { validatePasswordStrength } = require('../lib/password-strength');

const BIO_MAX_LENGTH = 500;
const { isDuplicateKeyError, getDriver, isPostgres } = require('../lib/db-dialect');
const { jsonForUploadError } = require('../lib/upload-error');
const { requireImageMagicBytes } = require('../lib/upload-magic');
const {
    archiveUserAccount,
    unarchiveUserAccount,
    isActiveUsernameTaken,
    userIsArchived,
    isArchivedUsernameSlot
} = require('../lib/user-archive');
const { sanitizeSocialLinksInput, parseSocialLinksField } = require('../lib/social-links');
const { normalizeUploadPath, normalizeUsername, isSafeUsername } = require('../lib/user-lookup');
const { userHasPermission } = require('../lib/permissions');
const { withTransaction } = require('../lib/db-transaction');
const { isTruthyFlag } = require('../lib/account-status');
const { executeAdminCommand } = require('../lib/admin-terminal-commands');
const { logPunishmentHistory } = require('../lib/log-punishment-history');
const { sha256Hex } = require('../lib/sha256-hex');
const { notifyCommentsApproved } = require('../lib/comment-notifications');
const { applyBan, liftBan, syncAccountStatus } = require('../lib/account-restrictions');
const { parseIdList, requireNumericParams } = require('../lib/param-guards');
const {
    PRIVILEGED_PERMISSIONS,
    PROTECTED_ROLE_NAMES,
    ensureCanActOnUser,
    ensureCanAssignRole,
    ensureCanGrantRole,
    permissionsBeyondRequester,
    isUserPrivileged,
} = require('../lib/admin-moderation-guards');
const {
    SECRET_SETTING_KEYS,
    EDITABLE_SETTING_KEYS,
    isSecretSettingKey,
    maskSecretValue,
} = require('../lib/admin-site-settings-keys');
const {
    DEFAULT_THEME_ID,
    listThemes,
    isValidThemeId,
    normalizeThemeId,
} = require('../lib/site-themes');

const router = express.Router();
requireNumericParams(router, ['id', 'roleId']);

router.use(methodRateLimit(
    createIpLimiter('rte-admin-read', 90, 350),
    createIpLimiter('rte-admin-write', 45, 180)
));

/** SMALLINT user flags — Postgres rejects boolean params in COALESCE with smallint columns. */
function toDbFlag(value) {
    if (value === undefined || value === null) return null;
    return value ? 1 : 0;
}

/** PostgreSQL lowercases unquoted column aliases; mysql2 often preserves casing. */
function normalizeUserActivitySummaryRow(row) {
    if (!row || typeof row !== 'object') return {};
    const n = (v) => (v == null || v === '' ? 0 : Number(v));
    return {
        totalUsers: n(row.totalUsers ?? row.totalusers),
        activeAuthors: n(row.activeAuthors ?? row.activeauthors),
        activeCommenters: n(row.activeCommenters ?? row.activecommenters),
        activeReactors: n(row.activeReactors ?? row.activereactors),
        activeViewers: n(row.activeViewers ?? row.activeviewers),
    };
}

/** Admin analytics overview cards — PostgreSQL folds unquoted aliases to lowercase. */
function normalizeAnalyticsSummaryRow(row) {
    if (!row || typeof row !== 'object') return {};
    const n = (v) => (v == null || v === '' ? 0 : Number(v));
    return {
        totalPosts: n(row.totalPosts ?? row.totalposts),
        totalUsers: n(row.totalUsers ?? row.totalusers),
        totalComments: n(row.totalComments ?? row.totalcomments),
        totalReactions: n(row.totalReactions ?? row.totalreactions),
        todayViews: n(row.todayViews ?? row.todayviews),
        todayVisitors: n(row.todayVisitors ?? row.todayvisitors),
    };
}

/**
 * Multer upload config for admin-uploaded user profile pictures.
 * - Stores to /uploads with a server-generated random filename (prevents
 *   path traversal via user-controlled filenames).
 * - Hard 5 MB cap prevents disk-fill / DoS.
 * - fileFilter rejects anything that is not an image mimetype AND not an
 *   allowed image extension.
 */
const ADMIN_PROFILE_PIC_ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
const adminProfileUploadLimiter = createLimiter({
    prefix: 'rte-admin-profile-upload',
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => (req.user && req.user.id) ? `admin:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many profile picture uploads. Please wait a few minutes.' },
});

const adminProfilePictureUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        const okMime = /^image\/(jpeg|jpg|png|gif|webp)$/.test(file.mimetype || '');
        const okExt = ADMIN_PROFILE_PIC_ALLOWED_EXTS.has(ext);
        if (!okMime || !okExt) {
            return cb(new Error('Only JPEG, PNG, GIF, and WebP images are allowed.'));
        }
        cb(null, true);
    }
});

function isSafeNameField(value, { min = 1, max = 80 } = {}) {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (trimmed.length < min || trimmed.length > max) return false;
    if (/[<>]/.test(trimmed)) return false;
    if (/&(?:#\d+|#x[0-9a-f]+|lt|gt);?/i.test(trimmed)) return false;
    if (/(?:javascript:|on\w+\s*=)/i.test(trimmed)) return false;
    return /^[\p{L}\p{N} ._'-]+$/u.test(trimmed);
}

async function getWriterRoleId() {
    const [rows] = await pool.execute('SELECT id FROM roles WHERE name = ?', ['contributor']);
    if (!rows.length) {
        throw new Error('Contributor role not found. Create a "contributor" role in Roles first.');
    }
    return rows[0].id;
}

// Check if user has admin access permission and return their permission names
router.get('/check-admin', authenticateToken, async (req, res) => {
    try {
        const [adminAccess] = await pool.execute(`
            SELECT DISTINCT p.name 
            FROM permissions p
            JOIN role_permissions rp ON p.id = rp.permission_id
            JOIN user_roles ur ON rp.role_id = ur.role_id
            WHERE ur.user_id = ? AND p.name = 'admin.access'
        `, [req.user.id]);

        const [adminRoles] = await pool.execute(`
            SELECT r.name 
            FROM roles r
            JOIN user_roles ur ON r.id = ur.role_id
            WHERE ur.user_id = ? AND r.name = 'admin'
        `, [req.user.id]);

        const isAdmin = adminAccess.length > 0;

        let permissions = [];
        if (isAdmin) {
            const [allPerms] = await pool.execute(`
                SELECT DISTINCT p.name 
                FROM permissions p
                JOIN role_permissions rp ON p.id = rp.permission_id
                JOIN user_roles ur ON rp.role_id = ur.role_id
                WHERE ur.user_id = ?
            `, [req.user.id]);
            permissions = (allPerms || []).map(p => p.name);
        }

        res.json({ isAdmin, permissions });
    } catch (error) {
        console.error('Check admin error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Apply admin middleware to all other routes
router.use(authenticateToken, requireAdminAccess);

router.get('/my-ip', (req, res) => {
    res.json({ ip: req.ip || req.connection.remoteAddress });
});

function maskInviteCode(code) {
    const c = String(code || '');
    if (c.length <= 8) return '••••••••';
    return `${c.slice(0, 4)}…${c.slice(-4)}`;
}

const testEmailLimiter = createLimiter({
    prefix: 'rte-admin-test-email',
    windowMs: 15 * 60 * 1000,
    max: 3,
    keyGenerator: (req) => (req.user && req.user.id ? `user:${req.user.id}` : `ip:${req.ip}`),
    message: { message: 'Too many test emails. Try again later.' },
});

const adminExportLimiter = createLimiter({
    prefix: 'rte-admin-export',
    windowMs: 60 * 60 * 1000,
    max: 8,
    keyGenerator: (req) => (req.user && req.user.id) ? `admin:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many export requests. Please wait before exporting again.' },
});

const adminBulkLimiter = createLimiter({
    prefix: 'rte-admin-bulk',
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyGenerator: (req) => (req.user && req.user.id) ? `admin:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many bulk actions. Please slow down.' },
});

const adminSettingsWriteLimiter = createLimiter({
    prefix: 'rte-admin-settings-write',
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => (req.user && req.user.id) ? `admin:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many settings changes. Please slow down.' },
});

const adminHeavyReadLimiter = createLimiter({
    prefix: 'rte-admin-heavy-read',
    windowMs: 60 * 1000,
    max: 25,
    keyGenerator: (req) => (req.user && req.user.id) ? `admin:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many requests. Please slow down.' },
});

const adminModerationWriteLimiter = createLimiter({
    prefix: 'rte-admin-moderation-write',
    windowMs: 15 * 60 * 1000,
    max: 40,
    keyGenerator: (req) => (req.user && req.user.id) ? `admin:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many moderation actions. Please slow down.' },
});
// List contributor invite codes
router.get('/contributor-codes', requirePermission('contributors.manage'), async (req, res) => {
    try {
        let rows;
        try {
            [rows] = await pool.execute(
                `SELECT cic.id, cic.code, cic.max_uses, cic.used_count, cic.expires_at, cic.created_by, cic.note, cic.created_at,
                        u.username AS redeemer_username, u.display_name AS redeemer_display_name, cir.redeemed_at
                 FROM contributor_invite_codes cic
                 LEFT JOIN contributor_invite_redemptions cir ON cir.invite_code_id = cic.id
                 LEFT JOIN users u ON u.id = cir.user_id
                 ORDER BY cic.created_at DESC, cir.redeemed_at ASC`
            );
        } catch (joinErr) {
            if (!/contributor_invite_redemptions|does not exist|ER_NO_SUCH_TABLE|42P01/i.test(String(joinErr.message || joinErr))) {
                throw joinErr;
            }
            [rows] = await pool.execute(
                `SELECT id, code, max_uses, used_count, expires_at, created_by, note, created_at
                 FROM contributor_invite_codes
                 ORDER BY created_at DESC`
            );
        }

        const byId = new Map();
        for (const row of rows || []) {
            if (!byId.has(row.id)) {
                byId.set(row.id, {
                    id: row.id,
                    code_masked: maskInviteCode(row.code),
                    max_uses: row.max_uses,
                    used_count: row.used_count,
                    expires_at: row.expires_at,
                    created_by: row.created_by,
                    note: row.note,
                    created_at: row.created_at,
                    redeemers: [],
                });
            }
            if (row.redeemer_username) {
                byId.get(row.id).redeemers.push({
                    username: row.redeemer_username,
                    display_name: row.redeemer_display_name,
                    redeemed_at: row.redeemed_at,
                });
            }
        }

        res.json({ codes: Array.from(byId.values()) });
    } catch (error) {
        console.error('List contributor codes error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Create a new contributor invite code
router.post(
    '/contributor-codes',
    adminModerationWriteLimiter,
    requirePermission('contributors.manage'),
    [
        body('max_uses').optional().isInt({ min: 1 }).withMessage('max_uses must be >= 1'),
        body('expires_at').optional().isISO8601().withMessage('expires_at must be a valid ISO datetime'),
        body('note').optional().isString().isLength({ max: 255 })
    ],
    async (req, res) => {
        try {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                return res.status(400).json({ errors: errors.array() });
            }

            const { max_uses = 1, expires_at = null, note = null } = req.body;

            const code = crypto.randomBytes(8).toString('hex');
            const expires =
                expires_at != null
                    ? new Date(expires_at).toISOString().slice(0, 19).replace('T', ' ')
                    : null;

            await pool.execute(
                `INSERT INTO contributor_invite_codes
                 (code, max_uses, used_count, expires_at, created_by, note, created_at)
                 VALUES (?, ?, 0, ?, ?, ?, NOW())`,
                [code, max_uses, expires, req.user.id, note]
            );

            await logStaffAction(
                req.user.id,
                'contributor_code_created',
                'Created contributor invite code',
                null,
                null,
                req,
                { code_masked: maskInviteCode(code), max_uses, expires_at }
            );

            res.status(201).json({ code, code_masked: maskInviteCode(code), max_uses, expires_at });
        } catch (error) {
            console.error('Create contributor code error:', error);
            res.status(500).json({ message: 'Server error' });
        }
    }
);

/**
 * Terminal command execution endpoint.
 *
 * Additional gate: requires either the dedicated `admin.terminal` permission
 * or the legacy is_admin flag. admin.access alone is NOT enough — the terminal
 * can delete users, reset passwords, change settings, etc. Input is a string
 * length-capped and stripped of control chars before being parsed by the
 * pure-JS command router.
 */
const adminTerminalLimiter = createLimiter({
    prefix: 'rte-admin-terminal',
    windowMs: 5 * 60 * 1000,
    max: 60,
    skipSuccessfulRequests: false,
    skipFailedRequests: false
});

router.post('/terminal/execute', adminTerminalLimiter, async (req, res) => {
    try {
        const { command } = req.body || {};

        if (!command || typeof command !== 'string') {
            return res.status(400).json({ success: false, message: 'Command must be a non-empty string.' });
        }

        const allowed = await userHasPermission(req.user && req.user.id, 'admin.terminal');
        if (!allowed) {
            return res.status(403).json({ success: false, message: 'Permission admin.terminal required to use the terminal.' });
        }

        // Cap command length and strip ASCII control chars that could mess up log output.
        let safeCommand = command;
        if (safeCommand.length > 4000) {
            return res.status(400).json({ success: false, message: 'Command too long (max 4000 chars).' });
        }
        safeCommand = safeCommand.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');

        const result = await executeAdminCommand(safeCommand, req);
        res.json(result);
    } catch (error) {
        console.error('Admin terminal command error:', error);
        res.status(500).json({ success: false, message: 'Internal server error while executing command.' });
    }
});

// Get dashboard statistics
router.get('/dashboard', adminHeavyReadLimiter, async (req, res) => {
    try {
        const isPostgres = getDriver() === 'postgres';
        const flagTrue = (column) => (
            isPostgres
                ? `CAST(${column} AS TEXT) IN ('1','t','true')`
                : `CAST(${column} AS CHAR) IN ('1','true')`
        );
        const flagFalse = (column) => (
            isPostgres
                ? `CAST(${column} AS TEXT) IN ('0','f','false') OR ${column} IS NULL`
                : `CAST(${column} AS CHAR) IN ('0','false') OR ${column} IS NULL`
        );

        // Get total posts
        const [postStats] = await pool.execute(`
            SELECT 
                COUNT(*) as total_posts,
                COUNT(CASE WHEN status = 'published' THEN 1 END) as published_posts,
                COUNT(CASE WHEN status = 'draft' THEN 1 END) as draft_posts,
                SUM(view_count) as total_views
            FROM posts
        `);

        // Get total users
        const [userStats] = await pool.execute(`
            SELECT 
                COUNT(*) as total_users,
                COUNT(CASE WHEN ${flagTrue('email_verified')} THEN 1 END) as verified_users,
                COUNT(CASE WHEN ${flagTrue('is_admin')} THEN 1 END) as admin_users,
                COUNT(CASE WHEN ${flagTrue('is_banned')} THEN 1 END) as banned_users,
                COUNT(CASE WHEN ${flagFalse('is_deactivated')} THEN 1 END) as active_users
            FROM users
        `);

        // Get total reactions and comments
        const [engagementStats] = await pool.execute(`
            SELECT 
                (SELECT COUNT(*) FROM reactions) as total_reactions,
                (SELECT COUNT(*) FROM comments WHERE ${flagTrue('is_approved')}) as total_comments,
                (SELECT COUNT(*) FROM comments WHERE ${flagTrue('is_hidden')}) as hidden_comments
        `);

        // Get total page views
        const [viewStats] = await pool.execute(`
            SELECT 
                COUNT(*) as total_page_views,
                COUNT(DISTINCT user_id) as unique_viewers,
                COUNT(DISTINCT session_id) as unique_sessions
            FROM page_views
        `);

        // Get recent posts
        const [recentPosts] = await pool.execute(`
            SELECT 
                p.id, p.title, p.status, p.created_at, p.view_count,
                u.username as author
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            ORDER BY p.created_at DESC
            LIMIT 5
        `);

        // Get recent comments
        const [recentComments] = await pool.execute(`
            SELECT 
                c.id, c.content, c.created_at, c.is_approved,
                u.username as author,
                p.title as post_title
            FROM comments c
            LEFT JOIN users u ON c.user_id = u.id
            LEFT JOIN posts p ON c.post_id = p.id
            ORDER BY c.created_at DESC
            LIMIT 5
        `);

        // Get recent users
        const [recentUsers] = await pool.execute(`
            SELECT 
                id, username, email, created_at, email_verified, is_admin
            FROM users
            ORDER BY created_at DESC
            LIMIT 5
        `);

        // Get recent activity (combine posts and comments)
        const [recentActivity] = await pool.execute(`
            SELECT 
                'post' as type,
                p.id,
                p.title as content,
                p.created_at,
                u.username as author,
                p.status
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            UNION ALL
            SELECT 
                'comment' as type,
                c.id,
                SUBSTRING(c.content, 1, 50) as content,
                c.created_at,
                u.username as author,
                CASE WHEN c.is_approved = 1 THEN 'approved' ELSE 'pending' END as status
            FROM comments c
            LEFT JOIN users u ON c.user_id = u.id
            ORDER BY created_at DESC
            LIMIT 10
        `);

        // Quick stats for dashboard (pending comments, new users today, open contact requests, draft posts)
        const utcDayStart = new Date();
        utcDayStart.setUTCHours(0, 0, 0, 0);
        const utcDayEnd = new Date(utcDayStart);
        utcDayEnd.setUTCDate(utcDayEnd.getUTCDate() + 1);
        const [pendingCommentsCount] = await pool.execute(
            `SELECT COUNT(*) as c FROM comments WHERE ${flagFalse('is_approved')}`
        );
        const [newUsersToday] = await pool.execute(
            'SELECT COUNT(*) as c FROM users WHERE created_at >= ? AND created_at < ?',
            [utcDayStart, utcDayEnd]
        );
        const [openContactRequests] = await pool.execute(
            "SELECT COUNT(*) as c FROM contact_requests WHERE status = 'open'"
        ).catch(() => [{ c: 0 }]);

        res.json({
            stats: {
                totalPosts: postStats[0].total_posts,
                publishedPosts: postStats[0].published_posts,
                draftPosts: postStats[0].draft_posts,
                totalPostViews: postStats[0].total_views,
                totalUsers: userStats[0].total_users,
                verifiedUsers: userStats[0].verified_users,
                adminUsers: userStats[0].admin_users,
                bannedUsers: userStats[0].banned_users,
                activeUsers: userStats[0].active_users,
                totalComments: engagementStats[0].total_comments,
                hiddenComments: engagementStats[0].hidden_comments,
                totalReactions: engagementStats[0].total_reactions,
                totalViews: viewStats[0].total_page_views,
                uniqueViewers: viewStats[0].unique_viewers,
                uniqueSessions: viewStats[0].unique_sessions
            },
            quickStats: {
                pendingCommentsCount: pendingCommentsCount[0].c,
                newUsersToday: newUsersToday[0].c,
                openContactRequestsCount: openContactRequests[0].c
            },
            recentPosts,
            recentComments,
            recentUsers,
            recentActivity
        });

    } catch (error) {
        console.error('Dashboard error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get all posts (admin view)
router.get('/posts', requirePermission('posts.view'), adminHeavyReadLimiter, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;
        const status = req.query.status;
        const category = req.query.category;
        const search = (req.query.search || '').trim();
        const authorId = req.query.authorId;

        let whereClause = 'WHERE 1=1';
        let params = [];

        if (status) {
            whereClause += ' AND p.status = ?';
            params.push(status);
        }

        if (category) {
            whereClause += ' AND p.category = ?';
            params.push(category);
        }

        if (search) {
            whereClause += ' AND (p.title LIKE ? OR p.slug LIKE ? OR p.content LIKE ?)';
            const searchTerm = `%${search}%`;
            params.push(searchTerm, searchTerm, searchTerm);
        }

        if (authorId) {
            whereClause += ' AND p.author_id = ?';
            params.push(authorId);
        }

        // Get featured IDs from settings so admins can curate homepage picks.
        let featuredIds = [];
        try {
            const [settingRows] = await pool.execute("SELECT value FROM site_settings WHERE `key` = 'featured_post_ids' LIMIT 1");
            if (settingRows && settingRows[0] && settingRows[0].value) {
                const parsed = JSON.parse(settingRows[0].value);
                if (Array.isArray(parsed)) {
                    featuredIds = parsed.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
                }
            }
        } catch (_) { }

        // Get posts with author info
        const [posts] = await pool.execute(`
            SELECT 
                p.*,
                u.username as author_username,
                u.first_name as author_first_name,
                u.last_name as author_last_name,
                ${POST_COUNT_SELECT}
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            ${POST_COUNT_JOINS}
            ${whereClause}
            ORDER BY p.created_at DESC
            LIMIT ? OFFSET ?
        `, [...params, limit, offset]);

        // Get total count
        const [countResult] = await pool.execute(`
            SELECT COUNT(*) as total
            FROM posts p
            ${whereClause}
        `, params);

        const totalPosts = countResult[0].total;
        const totalPages = Math.ceil(totalPosts / limit);
        const featuredIdSet = new Set(featuredIds);
        const postsWithFeaturedFlag = toListPosts(posts).map((post) => ({
            ...post,
            is_featured: featuredIdSet.has(Number(post.id))
        }));

        res.json({
            posts: postsWithFeaturedFlag,
            pagination: {
                currentPage: page,
                totalPages,
                totalPosts,
                hasNext: page < totalPages,
                hasPrev: page > 1
            }
        });

    } catch (error) {
        console.error('Get admin posts error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Toggle whether a post is featured on homepage.
router.patch('/posts/:id/featured', requirePermission('posts.edit'), adminModerationWriteLimiter, async (req, res) => {
    const postId = Number(req.params.id);
    if (!Number.isInteger(postId) || postId <= 0) {
        return res.status(400).json({ message: 'Invalid post ID' });
    }
    const featured = !!req.body?.featured;

    try {
        const nextIds = await withTransaction(async (conn) => {
            const [postRows] = await conn.execute('SELECT id FROM posts WHERE id = ?', [postId]);
            if (!postRows.length) return null;

            const lockSql = isPostgres()
                ? "SELECT id, value FROM site_settings WHERE key = 'featured_post_ids' LIMIT 1 FOR UPDATE"
                : "SELECT id, value FROM site_settings WHERE `key` = 'featured_post_ids' LIMIT 1 FOR UPDATE";
            const [settingRows] = await conn.execute(lockSql);

            let featuredIds = [];
            if (settingRows[0] && settingRows[0].value) {
                try {
                    const parsed = JSON.parse(settingRows[0].value);
                    if (Array.isArray(parsed)) {
                        featuredIds = parsed.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
                    }
                } catch (_) { /* ignore bad JSON */ }
            }

            const set = new Set(featuredIds);
            if (featured) set.add(postId);
            else set.delete(postId);
            const ids = Array.from(set).slice(0, 50);
            const serialized = JSON.stringify(ids);

            if (settingRows[0]) {
                await conn.execute('UPDATE site_settings SET value = ? WHERE id = ?', [serialized, settingRows[0].id]);
            } else if (isPostgres()) {
                await conn.execute(
                    'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
                    ['featured_post_ids', serialized]
                );
            } else {
                await conn.execute(
                    'INSERT INTO site_settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
                    ['featured_post_ids', serialized]
                );
            }
            return ids;
        });
        if (!nextIds) {
            return res.status(404).json({ message: 'Post not found' });
        }

        try {
            await bumpListVersion();
        } catch (cacheErr) {
            console.warn('Featured toggle cache bump failed:', cacheErr && cacheErr.message ? cacheErr.message : cacheErr);
        }

        res.json({ success: true, featured: featured && nextIds.includes(postId), featured_post_ids: nextIds });
    } catch (error) {
        console.error('Toggle featured post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Toggle comment lock on a post (admin version)
router.patch('/posts/:id/lock-comments', adminModerationWriteLimiter, requirePermission('posts.edit'), async (req, res) => {
    try {
        const postId = Number(req.params.id);
        if (!Number.isInteger(postId) || postId <= 0) {
            return res.status(400).json({ message: 'Invalid post ID' });
        }
        const { locked } = req.body;
        if (typeof locked !== 'boolean') {
            return res.status(400).json({ message: 'locked must be a boolean' });
        }

        const [posts] = await pool.execute('SELECT id, slug FROM posts WHERE id = ?', [postId]);
        if (posts.length === 0) return res.status(404).json({ message: 'Post not found' });

        await pool.execute('UPDATE posts SET comments_locked = ? WHERE id = ?', [locked ? 1 : 0, postId]);
        await logStaffAction(
            req.user.id,
            locked ? 'comments_locked' : 'comments_unlocked',
            `${locked ? 'Locked' : 'Unlocked'} comments on post ID: ${postId} as admin`,
            null,
            postId,
            req
        );

        void invalidatePostPublic(postId, { slug: posts[0].slug }).catch(() => {});

        res.json({ message: `Comments ${locked ? 'locked' : 'unlocked'} successfully`, comments_locked: locked });
    } catch (error) {
        console.error('Toggle admin comment lock error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get single post (admin view)
router.get('/posts/:id', requirePermission('posts.view'), adminHeavyReadLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        const [posts] = await pool.execute(`
            SELECT 
                p.*,
                u.username as author_username,
                u.first_name as author_first_name,
                u.last_name as author_last_name,
                u.profile_picture as author_profile_picture
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            WHERE p.id = ?
        `, [id]);

        if (posts.length === 0) {
            return res.status(404).json({ message: 'Post not found' });
        }

        res.json({ post: posts[0] });

    } catch (error) {
        console.error('Get admin post error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get all users (admin view)
router.get('/users', requirePermission('users.view'), adminHeavyReadLimiter, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;
        const search = (req.query.search || '').trim();
        const role = req.query.role;
        const status = req.query.status;
        const verified = req.query.verified;
        const sort = String(req.query.sort || 'newest');
        const sortMap = {
            newest: 'u.created_at DESC',
            oldest: 'u.created_at ASC',
            most_followers: 'follower_count DESC, u.created_at DESC',
            most_following: 'following_count DESC, u.created_at DESC',
            most_posts: 'post_count DESC, u.created_at DESC'
        };
        const orderBy = sortMap[sort] || sortMap.newest;

        let whereClause = 'WHERE 1=1';
        let params = [];

        // Search filter: username, email, first_name, last_name, display_name
        if (search) {
            whereClause += ' AND (u.username LIKE ? OR u.email LIKE ? OR u.first_name LIKE ? OR u.last_name LIKE ? OR u.display_name LIKE ?)';
            const searchTerm = `%${search}%`;
            params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
        }

        // Role filter
        if (role) {
            whereClause += ' AND EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role_id = ?)';
            params.push(role);
        }

        // Status filter
        if (status) {
            if (status === 'active') {
                whereClause += ' AND u.is_banned = 0 AND u.is_deactivated = 0 AND COALESCE(u.is_archived, 0) = 0';
            } else if (status === 'banned') {
                whereClause += ' AND u.is_banned = 1';
            } else if (status === 'deactivated') {
                whereClause += ' AND u.is_deactivated = 1 AND COALESCE(u.is_archived, 0) = 0';
            } else if (status === 'archived') {
                whereClause += ' AND COALESCE(u.is_archived, 0) = 1';
            }
        }

        // Verification filter
        if (verified === 'verified') {
            whereClause += ' AND u.is_verified = 1';
        } else if (verified === 'unverified') {
            whereClause += ' AND (u.is_verified = 0 OR u.is_verified IS NULL)';
        }

        // Get users with summary stats.
        const [users] = await pool.execute(`
            SELECT 
                u.*,
                (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) as post_count,
                (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) as follower_count,
                (SELECT COUNT(*) FROM follows f WHERE f.follower_id = u.id) as following_count
            FROM users u
            ${whereClause}
            ORDER BY ${orderBy}
            LIMIT ? OFFSET ?
        `, [...params, limit, offset]);

        const userIds = users.map((u) => u.id);
        if (userIds.length > 0) {
            const rolePlaceholders = userIds.map(() => '?').join(',');
            const [allUserRoles] = await pool.execute(`
                SELECT ur.user_id, r.id, r.name, r.color, r.is_system_role
                FROM user_roles ur
                JOIN roles r ON ur.role_id = r.id
                WHERE ur.user_id IN (${rolePlaceholders})
                ORDER BY r.is_system_role DESC, r.name
            `, userIds);
            const rolesByUserId = new Map();
            for (const row of allUserRoles) {
                const uid = row.user_id;
                if (!rolesByUserId.has(uid)) rolesByUserId.set(uid, []);
                rolesByUserId.get(uid).push({
                    id: row.id,
                    name: row.name,
                    color: row.color,
                    is_system_role: row.is_system_role,
                });
            }
            for (const user of users) {
                user.roles = rolesByUserId.get(user.id) || [];
            }
        } else {
            for (const user of users) {
                user.roles = [];
            }
        }

        // Get total count
        const [countResult] = await pool.execute(`
            SELECT COUNT(*) as total
            FROM users u
            ${whereClause}
        `, params);

        const totalUsers = countResult[0].total;
        const totalPages = Math.ceil(totalUsers / limit);

        // Strip secrets/tokens from the admin response. reset_token and verification_token
        // are one-time secrets; OAuth IDs are PII/linkage markers that the admin UI has
        // no business displaying.
        const STRIP_FIELDS = [
            'password', 'reset_token', 'reset_token_expires',
            'verification_token', 'email_verification_token',
            'google_id', 'github_id', 'twitter_id',
            'two_factor_secret', 'two_factor_recovery_codes',
            'totp_secret', 'totp_backup_codes',
            'admin_mfa_disable_code_hash', 'admin_mfa_disable_expires', 'admin_mfa_disable_requested_by',
        ];
        users.forEach(user => {
            for (const f of STRIP_FIELDS) delete user[f];
            user.totp_enabled = !!(user.totp_enabled === true || Number(user.totp_enabled) === 1);
            if (typeof user.username === 'string') user.username = sanitize(user.username);
            if (typeof user.display_name === 'string') user.display_name = sanitize(user.display_name);
            if (typeof user.first_name === 'string') user.first_name = sanitize(user.first_name);
            if (typeof user.last_name === 'string') user.last_name = sanitize(user.last_name);
            if (typeof user.bio === 'string') user.bio = decodeHtmlEntities(sanitizeText(user.bio));
            if (typeof user.email === 'string') user.email = sanitize(user.email);
            if (typeof user.ban_reason === 'string') user.ban_reason = sanitize(user.ban_reason);
            if (typeof user.deactivation_reason === 'string') user.deactivation_reason = sanitize(user.deactivation_reason);
            if (Array.isArray(user.roles)) {
                user.roles = user.roles.map((role) => ({
                    ...role,
                    name: typeof role.name === 'string' ? sanitize(role.name) : role.name
                }));
            }
        });

        res.json({
            users,
            pagination: {
                currentPage: page,
                totalPages,
                totalUsers,
                hasNext: page < totalPages,
                hasPrev: page > 1
            }
        });

    } catch (error) {
        console.error('Get users error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get single user by ID (admin view)
router.get('/users/:id', requirePermission('users.view'), adminHeavyReadLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        // Get user details
        const [users] = await pool.execute(`
            SELECT 
                u.*,
                COUNT(p.id) as post_count
            FROM users u
            LEFT JOIN posts p ON u.id = p.author_id
            WHERE u.id = ?
            GROUP BY u.id
        `, [id]);

        if (users.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const user = users[0];

        // Get user roles
        const [userRoles] = await pool.execute(`
            SELECT r.id, r.name, r.color, r.is_system_role
            FROM user_roles ur
            JOIN roles r ON ur.role_id = r.id
            WHERE ur.user_id = ?
            ORDER BY r.is_system_role DESC, r.name
        `, [id]);

        user.roles = userRoles;

        // Strip tokens/secrets/OAuth linkage fields (see /users list endpoint).
        const STRIP_FIELDS = [
            'password', 'reset_token', 'reset_token_expires',
            'verification_token', 'email_verification_token',
            'google_id', 'github_id', 'twitter_id',
            'two_factor_secret', 'two_factor_recovery_codes',
            'totp_secret', 'totp_backup_codes',
            'admin_mfa_disable_code_hash', 'admin_mfa_disable_expires', 'admin_mfa_disable_requested_by',
        ];
        user.totp_enabled = !!(user.totp_enabled === true || Number(user.totp_enabled) === 1);
        user.admin_mfa_disable_pending = !!(user.admin_mfa_disable_expires
            && new Date(user.admin_mfa_disable_expires).getTime() > Date.now());
        for (const f of STRIP_FIELDS) delete user[f];
        if (typeof user.username === 'string') user.username = sanitize(user.username);
        if (typeof user.display_name === 'string') user.display_name = sanitize(user.display_name);
        if (typeof user.first_name === 'string') user.first_name = sanitize(user.first_name);
        if (typeof user.last_name === 'string') user.last_name = sanitize(user.last_name);
        if (typeof user.bio === 'string') user.bio = decodeHtmlEntities(sanitizeText(user.bio));
        if (typeof user.email === 'string') user.email = sanitize(user.email);
        if (typeof user.ban_reason === 'string') user.ban_reason = sanitize(user.ban_reason);
        if (typeof user.deactivation_reason === 'string') user.deactivation_reason = sanitize(user.deactivation_reason);
        const socialLinks = parseSocialLinksField(user.social_links);
        user.website = socialLinks.website || '';
        user.location = socialLinks.location || '';
        if (Array.isArray(user.roles)) {
            user.roles = user.roles.map((role) => ({
                ...role,
                name: typeof role.name === 'string' ? sanitize(role.name) : role.name
            }));
        }

        res.json({ user });

    } catch (error) {
        console.error('Get user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get all comments (admin view)
router.get('/comments', requirePermission('comments.view'), adminHeavyReadLimiter, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;
        const status = req.query.status; // approved, pending, hidden, all
        const postId = req.query.postId;
        const userId = req.query.userId; // filter by specific user
        const search = (req.query.search || '').trim();

        let whereClause = 'WHERE 1=1';
        let params = [];

        if (status === 'approved') {
            whereClause += ' AND c.is_approved = TRUE AND c.is_hidden = FALSE';
        } else if (status === 'pending') {
            whereClause += ' AND c.is_approved = FALSE';
        } else if (status === 'hidden') {
            whereClause += ' AND c.is_hidden = TRUE';
        }

        if (postId) {
            if (postId.includes(',')) {
                // Multiple posts selected
                const postIds = postId.split(',').map(id => id.trim());
                whereClause += ` AND c.post_id IN (${postIds.map(() => '?').join(',')})`;
                params.push(...postIds);
            } else {
                whereClause += ' AND c.post_id = ?';
                params.push(postId);
            }
        }

        if (userId) {
            if (userId.includes(',')) {
                // Multiple users selected
                const userIds = userId.split(',').map(id => id.trim());
                whereClause += ` AND c.user_id IN (${userIds.map(() => '?').join(',')})`;
                params.push(...userIds);
            } else {
                whereClause += ' AND c.user_id = ?';
                params.push(userId);
            }
        }

        // Add search functionality: comment content, author username/display_name, post title
        if (search) {
            whereClause += ' AND (c.content LIKE ? OR u.username LIKE ? OR u.display_name LIKE ? OR p.title LIKE ?)';
            const searchPattern = `%${search}%`;
            params.push(searchPattern, searchPattern, searchPattern, searchPattern);
        }

        // Always join users and posts tables for proper search functionality
        const baseQuery = 'FROM comments c LEFT JOIN users u ON c.user_id = u.id LEFT JOIN posts p ON c.post_id = p.id';

        // Get comments with user and post info
        const [comments] = await pool.execute(`
            SELECT 
                c.*,
                u.username,
                u.first_name,
                u.last_name,
                u.profile_picture,
                p.title as post_title,
                p.slug as post_slug,
                (SELECT COUNT(*) FROM comments r WHERE r.parent_id = c.id) as reply_count
            ${baseQuery}
            ${whereClause}
            ORDER BY c.created_at DESC
            LIMIT ? OFFSET ?
        `, [...params, limit, offset]);

        // Get total count
        const countQuery = `SELECT COUNT(*) as total ${baseQuery} ${whereClause}`;
        const [countResult] = await pool.execute(countQuery, params);

        const totalComments = countResult[0].total;
        const totalPages = Math.ceil(totalComments / limit);

        res.json({
            comments,
            pagination: {
                currentPage: page,
                totalPages,
                totalComments,
                hasNext: page < totalPages,
                hasPrev: page > 1
            }
        });

    } catch (error) {
        console.error('Get comments error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Get replies for a specific comment (admin view).
 * Consumed by the admin-panel comments UI to lazy-load threaded replies
 * when a moderator expands a top-level comment. Returns the same row
 * shape as the main /comments endpoint so the client renderer can reuse
 * its template.
 */
router.get('/comments/:id/replies', requirePermission('comments.view'), async (req, res) => {
    try {
        const parentId = parseInt(req.params.id, 10);
        if (!Number.isFinite(parentId) || parentId <= 0) {
            return res.status(400).json({ message: 'Invalid comment id' });
        }

        const [replies] = await pool.execute(`
            SELECT
                c.*,
                u.username,
                u.first_name,
                u.last_name,
                u.profile_picture,
                p.title as post_title,
                p.slug as post_slug
            FROM comments c
            LEFT JOIN users u ON c.user_id = u.id
            LEFT JOIN posts p ON c.post_id = p.id
            WHERE c.parent_id = ?
            ORDER BY c.created_at ASC
            LIMIT 500
        `, [parentId]);

        res.json({ replies });
    } catch (error) {
        console.error('Get comment replies error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Approve/Reject comment
router.put('/comments/:id/approve', requirePermission('comments.approve'), [
    body('isApproved').isBoolean().withMessage('isApproved must be a boolean')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { isApproved } = req.body;

        // Get comment details for logging
        const [comments] = await pool.execute(
            'SELECT user_id, post_id, is_approved FROM comments WHERE id = ?',
            [id]
        );

        if (comments.length === 0) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        const commentUserId = comments[0].user_id;

        const [result] = await pool.execute(
            'UPDATE comments SET is_approved = ? WHERE id = ?',
            [toDbFlag(isApproved), id]
        );
        await syncPostCommentCount(comments[0].post_id);
        if (isApproved && !isTruthyFlag(comments[0].is_approved)) {
            await notifyCommentsApproved([id]);
        }
        // Drop the cached public thread so the change shows at once.
        void invalidatePostPublic(comments[0].post_id, {}).catch(() => {});

        // Log staff action
        await logStaffAction(
            req.user.id,
            isApproved ? 'comment_approved' : 'comment_rejected',
            `Comment ${isApproved ? 'approved' : 'rejected'}`,
            commentUserId,
            id,
            req
        );

        res.json({ message: `Comment ${isApproved ? 'approved' : 'rejected'} successfully` });

    } catch (error) {
        console.error('Approve comment error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete comment
router.delete('/comments/:id', requirePermission('comments.delete'), async (req, res) => {
    try {
        const { id } = req.params;

        // Get comment details for logging
        const [comments] = await pool.execute(
            'SELECT user_id, post_id, is_approved, deleted_by_user_at, deleted_by_moderator_at FROM comments WHERE id = ?',
            [id]
        );

        if (comments.length === 0) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        const comment = comments[0];
        const commentUserId = comment.user_id;

        if (commentCountsOnPost(comment)) {
            await adjustPostCommentCount(comment.post_id, -1);
        }

        const { softDeleteByModerator } = require('../lib/user-content-soft-delete');
        await softDeleteByModerator(pool, 'comments', id);
        void invalidatePostPublic(comment.post_id, {}).catch(() => {});

        // Log staff action
        await logStaffAction(
            req.user.id,
            'comment_deleted_by_moderator',
            'Comment removed by staff (soft delete)',
            commentUserId,
            id,
            req
        );

        res.json({ message: 'Comment deleted successfully' });

    } catch (error) {
        console.error('Delete comment error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Toggle comment visibility
router.patch('/comments/:id/visibility', requirePermission('comments.edit'), [
    body('is_hidden').isBoolean().withMessage('is_hidden must be a boolean')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { is_hidden } = req.body;

        const [found] = await pool.execute('SELECT user_id, post_id FROM comments WHERE id = ?', [id]);
        if (found.length === 0) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        // Update comment visibility (smallint column: Postgres rejects a boolean here)
        await pool.execute(
            'UPDATE comments SET is_hidden = ? WHERE id = ?',
            [toDbFlag(is_hidden), id]
        );

        await logStaffAction(
            req.user.id,
            is_hidden ? 'comment_hidden' : 'comment_shown',
            `Comment ${is_hidden ? 'hidden' : 'shown'} by admin`,
            found[0].user_id,
            id,
            req
        );
        void invalidatePostPublic(found[0].post_id, {}).catch(() => {});

        res.json({ message: `Comment ${is_hidden ? 'hidden' : 'shown'} successfully` });

    } catch (error) {
        console.error('Toggle comment visibility error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Promote/demote user to/from legacy is_admin. Only super-admins can toggle the
// admin flag — prevents a moderator with admin.access from granting themselves
// full super-user capability.
router.put('/users/:id/role', adminModerationWriteLimiter, [
    body('isAdmin').isBoolean().withMessage('isAdmin must be a boolean')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { isAdmin } = req.body;

        // Prevent admin from removing their own admin status
        if (parseInt(id) === req.user.id && !isAdmin) {
            return res.status(400).json({ message: 'Cannot remove your own admin status' });
        }

        const isSuper = await userHasPermission(req.user.id, 'admin.superuser');
        if (!isSuper) {
            return res.status(403).json({ message: 'Only a super-admin may change the admin flag.' });
        }

        if (!isAdmin) {
            const [flagCnt] = await pool.execute(
                `SELECT COUNT(DISTINCT ur.user_id) AS cnt
                 FROM user_roles ur
                 INNER JOIN role_permissions rp ON rp.role_id = ur.role_id
                 INNER JOIN permissions p ON p.id = rp.permission_id
                 WHERE p.name = 'admin.access'`
            );
            if ((flagCnt[0].cnt || 0) <= 1) {
                return res.status(400).json({ message: 'Refusing to demote the last remaining admin.' });
            }
        }

        const [result] = await pool.execute(
            'UPDATE users SET is_admin = ? WHERE id = ?',
            [toDbFlag(isAdmin), id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Log staff action for admin status change
        await logStaffAction(req.user.id, isAdmin ? 'user_promoted_admin' : 'user_removed_admin', `User ${isAdmin ? 'promoted to admin' : 'removed from admin'}`, id, null, req);
        await logAudit(req.user.id, isAdmin ? 'user_promoted_admin' : 'user_removed_admin', 'user', id, null, req);

        res.json({ message: `User ${isAdmin ? 'promoted to admin' : 'removed from admin'} successfully` });

    } catch (error) {
        console.error('Update user role error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Toggle user wall locking as admin
router.patch('/users/:id/wall-lock', authenticateToken, requirePermission('users.manage'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { locked } = req.body;
        if (typeof locked !== 'boolean') {
            return res.status(400).json({ message: 'locked must be a boolean' });
        }

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status).json({ message: guard.message });

        const [users] = await pool.execute('SELECT id FROM users WHERE id = ?', [id]);
        if (users.length === 0) return res.status(404).json({ message: 'User not found' });

        await pool.execute('UPDATE users SET wall_locked = ?, updated_at = NOW() WHERE id = ?', [locked ? 1 : 0, id]);
        await logStaffAction(req.user.id, locked ? 'wall_locked' : 'wall_unlocked', `${locked ? 'Locked' : 'Unlocked'} user's profile wall`, id, null, req);

        res.json({ message: `Wall ${locked ? 'locked' : 'unlocked'} successfully`, wall_locked: locked });
    } catch (error) {
        console.error('Admin toggle wall lock error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Deactivate user account (instead of delete)
router.patch('/users/:id/deactivate', authenticateToken, requirePermission('users.manage'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { reason } = req.body;

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        // Deactivate user account
        await pool.execute(`
            UPDATE users 
            SET is_deactivated = ?,
                deactivated_at = NOW(), 
                deactivation_reason = ?,
                deactivation_expires_at = NULL
            WHERE id = ?
        `, [toDbFlag(true), reason || 'Account deactivated by admin', id]);
        await syncAccountStatus(id);
        await bumpAndInvalidateUserSessions(id);

        // Log staff action for user deactivation
        await logStaffAction(req.user.id, 'user_deactivated', `User account deactivated: ${reason || 'Account deactivated by admin'}`, id, null, req);

        res.json({ message: 'User account deactivated successfully' });
    } catch (error) {
        console.error('Deactivate user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Reactivate user account
router.patch('/users/:id/reactivate', authenticateToken, requirePermission('users.manage'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        // Reactivate user account
        await pool.execute(`
            UPDATE users 
            SET is_deactivated = ?,
                deactivated_at = NULL, 
                deactivation_reason = NULL,
                deactivation_expires_at = NULL
            WHERE id = ?
        `, [toDbFlag(false), id]);
        await syncAccountStatus(id);
        invalidateUserSessions(id);

        // Log staff action for user reactivation
        await logStaffAction(req.user.id, 'user_reactivated', 'User account reactivated', id, null, req);

        res.json({ message: 'User account reactivated successfully' });
    } catch (error) {
        console.error('Reactivate user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update user information (admin can edit all fields)
router.put('/users/:id', authenticateToken, requirePermission('users.manage'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const {
            username, email, first_name, last_name, display_name, bio,
            social_links, website, location, is_banned, ban_reason, status,
            is_deactivated, deactivation_reason, is_verified, ban_duration_hours
        } = req.body;
        const safeUsername = username != null ? normalizeUsername(sanitize(String(username).trim())) : null;
        const safeEmail = email != null ? String(email).trim().toLowerCase() : null;
        const safeFirstName = first_name != null ? sanitize(String(first_name).trim()) : null;
        const safeLastName = last_name != null ? sanitize(String(last_name).trim()) : null;
        const safeDisplayName = display_name != null ? sanitize(String(display_name).trim()) : null;
        const safeBio = bio != null ? sanitizeText(String(bio).trim()).slice(0, BIO_MAX_LENGTH) : null;
        if (bio != null && sanitizeText(String(bio).trim()).length > BIO_MAX_LENGTH) {
            return res.status(400).json({ message: `Bio must be ${BIO_MAX_LENGTH} characters or fewer` });
        }
        const safeBanReason = ban_reason != null ? sanitize(String(ban_reason).trim()) : null;
        const safeDeactivationReason = deactivation_reason != null ? sanitize(String(deactivation_reason).trim()) : null;

        const guard = await ensureCanActOnUser(req, id, { allowSelf: true });
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        // Archive: hide profile and release username for reuse.
        if (status === 'archived') {
            if (parseInt(id, 10) === req.user.id) {
                return res.status(400).json({ message: 'Cannot archive your own account.' });
            }
            const [archiveTarget] = await pool.execute(
                'SELECT is_archived FROM users WHERE id = ?',
                [id]
            );
            if (!archiveTarget.length) {
                return res.status(404).json({ message: 'User not found' });
            }
            if (await userHasPermission(id, 'admin.access')) {
                return res.status(400).json({ message: 'Cannot archive an admin account.' });
            }
            if (userIsArchived(archiveTarget[0])) {
                return res.json({ message: 'User is already archived.' });
            }
            const result = await archiveUserAccount(pool, id);
            invalidateUserSessions(id);
            await logStaffAction(
                req.user.id,
                'user_archived',
                `Archived user; released username "${result.released_username}"`,
                id,
                null,
                req
            );
            return res.json({
                message: 'User archived. Their profile is hidden and the username is available again.',
                ...result
            });
        }

        const [archiveState] = await pool.execute(
            'SELECT is_archived FROM users WHERE id = ?',
            [id]
        );
        const wasArchived = userIsArchived(archiveState[0]);
        if (wasArchived) {
            try {
                await unarchiveUserAccount(pool, id);
                await logStaffAction(
                    req.user.id,
                    'user_unarchived',
                    'Restored archived user account and username',
                    id,
                    null,
                    req
                );
            } catch (err) {
                if (err.code === 'USERNAME_TAKEN') {
                    return res.status(409).json({
                        message: 'Cannot restore user: original username is already taken by another account.'
                    });
                }
                throw err;
            }
        }

        // Validate ban duration bounds (was unbounded).
        if (ban_duration_hours != null) {
            const hrs = Number(ban_duration_hours);
            if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24 * 365 * 5) {
                return res.status(400).json({ message: 'ban_duration_hours must be a positive number (max 5 years).' });
            }
        }

        // Check if username is already taken (if changing username)
        if (safeUsername) {
            if (!isSafeUsername(safeUsername)) {
                return res.status(400).json({ message: 'Username may only contain letters, numbers, and underscores (3-30 chars).' });
            }
            if (isArchivedUsernameSlot(safeUsername)) {
                return res.status(400).json({ message: 'That username is reserved.' });
            }
            const taken = await isActiveUsernameTaken(pool, safeUsername, id);
            if (taken) {
                return res.status(400).json({ message: 'Username already taken' });
            }
        }

        // Check if email is already taken (if changing email)
        if (safeEmail) {
            const [existingUser] = await pool.execute(
                'SELECT id FROM users WHERE email = ? AND id != ?',
                [safeEmail, id]
            );

            if (existingUser.length > 0) {
                return res.status(400).json({ message: 'Email already taken' });
            }
        }
        if (safeDisplayName && !isSafeNameField(safeDisplayName, { min: 2, max: 80 })) {
            return res.status(400).json({ message: 'Display name contains invalid characters or is too short (min 2).' });
        }
        if (safeFirstName && !isSafeNameField(safeFirstName, { min: 1, max: 50 })) {
            return res.status(400).json({ message: 'First name contains invalid characters.' });
        }
        if (safeLastName && !isSafeNameField(safeLastName, { min: 1, max: 50 })) {
            return res.status(400).json({ message: 'Last name contains invalid characters.' });
        }

        let mergedSocialLinksJson = null;
        if (social_links !== undefined || website !== undefined || location !== undefined) {
            const [linkRow] = await pool.execute('SELECT social_links FROM users WHERE id = ?', [id]);
            const base = parseSocialLinksField(linkRow[0]?.social_links);
            if (social_links && typeof social_links === 'object' && !Array.isArray(social_links)) {
                Object.assign(base, social_links);
            }
            if (website !== undefined) base.website = website;
            if (location !== undefined) base.location = location;
            const { clean, error: socialErr } = sanitizeSocialLinksInput(base);
            if (socialErr) {
                return res.status(400).json({ message: socialErr });
            }
            mergedSocialLinksJson = JSON.stringify(clean);
        }

        // Get current user state for comparison
        const [currentUser] = await pool.execute(
            'SELECT username, email, is_banned, is_deactivated, ban_reason, ban_expires_at FROM users WHERE id = ?',
            [id]
        );
        if (!currentUser.length) {
            return res.status(404).json({ message: 'User not found' });
        }

        const wasBanned = isTruthyFlag(currentUser[0].is_banned);
        const wasDeactivated = isTruthyFlag(currentUser[0].is_deactivated);

        // `status` is what the form shows; `is_banned` is the older field. Either may ask.
        const banRequested = status === 'banned' || status === 'temp_banned' || isTruthyFlag(is_banned);
        const unbanRequested = !banRequested && (status === 'active' || is_banned === false);

        let banExpiresAt = null;
        if (banRequested && ban_duration_hours) {
            banExpiresAt = new Date(Date.now() + (ban_duration_hours * 60 * 60 * 1000));
        } else if (banRequested && status !== 'banned' && wasBanned) {
            // Saving other fields of a temporarily banned user keeps the end date.
            banExpiresAt = currentUser[0].ban_expires_at;
        }
        if (status === 'temp_banned' && !banExpiresAt) {
            return res.status(400).json({ message: 'A temporary ban needs a duration in hours.' });
        }

        // Calculate deactivation expiration
        let deactivationExpiresAt = null;
        if (is_deactivated && ban_duration_hours) {
            deactivationExpiresAt = new Date(Date.now() + (ban_duration_hours * 60 * 60 * 1000));
        }

        const emailChanged = !!safeEmail && safeEmail !== String(currentUser[0].email || '').toLowerCase();

        // Update user information
        await pool.execute(`
            UPDATE users SET
                username = COALESCE(?, username),
                email = COALESCE(?, email),
                first_name = COALESCE(?, first_name),
                last_name = COALESCE(?, last_name),
                display_name = COALESCE(?, display_name),
                bio = COALESCE(?, bio),
                social_links = COALESCE(?, social_links),
                is_deactivated = COALESCE(?, is_deactivated),
                deactivation_reason = COALESCE(?, deactivation_reason),
                deactivation_expires_at = COALESCE(?, deactivation_expires_at),
                is_verified = COALESCE(?, is_verified),
                staff_email_changed_at = COALESCE(?, staff_email_changed_at),
                updated_at = NOW()
            WHERE id = ?
        `, [
            safeUsername, safeEmail, safeFirstName, safeLastName, safeDisplayName, safeBio,
            mergedSocialLinksJson,
            is_deactivated !== undefined ? toDbFlag(is_deactivated) : null, safeDeactivationReason, deactivationExpiresAt,
            is_verified !== undefined ? toDbFlag(is_verified) : null,
            emailChanged ? new Date() : null,
            id
        ]);

        if (emailChanged) {
            void sendSecurityAlert('email_changed_by_staff', {
                to: currentUser[0].email,
                username: currentUser[0].username,
                details: { 'New address': maskEmail(safeEmail) },
            });
        }

        // Log punishment actions
        if (banRequested) {
            await applyBan(id, {
                reason: safeBanReason != null ? safeBanReason : currentUser[0].ban_reason,
                expiresAt: banExpiresAt
            });
            if (!wasBanned) {
                const actionType = banExpiresAt ? 'temp_ban' : 'ban';
                await logPunishmentAction(id, req.user.id, actionType, safeBanReason, ban_duration_hours, {
                    ban_expires_at: banExpiresAt
                });
            }
        } else if (unbanRequested) {
            await liftBan(id);
            if (wasBanned) {
                await logPunishmentAction(id, req.user.id, 'unban', 'User unbanned by admin', null);
            }
        }

        if (is_deactivated === true && !wasDeactivated) {
            const actionType = ban_duration_hours ? 'temp_deactivate' : 'deactivate';
            await logPunishmentAction(id, req.user.id, actionType, safeDeactivationReason, ban_duration_hours, {
                deactivation_expires_at: deactivationExpiresAt
            });
            await bumpAndInvalidateUserSessions(id);
        } else if (is_deactivated === false && wasDeactivated) {
            await logPunishmentAction(id, req.user.id, 'reactivate', 'User reactivated by admin', null);
            invalidateUserSessions(id);
        }

        // Clear reason and end date once reactivated
        if (is_deactivated === false) {
            await pool.execute('UPDATE users SET deactivation_reason = NULL, deactivation_expires_at = NULL WHERE id = ?', [id]);
        } else if (status === 'deactivated' && !ban_duration_hours) {
            // Explicitly permanent deactivation
            await pool.execute('UPDATE users SET deactivation_expires_at = NULL WHERE id = ?', [id]);
        }

        await syncAccountStatus(id);

        // Log staff action for user update
        await logStaffAction(
            req.user.id,
            'user_updated',
            'User information updated by staff',
            id,
            null,
            req
        );

        res.json({ message: 'User information updated successfully' });
    } catch (error) {
        console.error('Update user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Reset a user's password (admin action)
router.post('/users/:id/reset-password', authenticateToken, requirePermission('users.manage'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const rawPassword = req.body?.new_password;
        const newPassword = typeof rawPassword === 'string' ? rawPassword.trim() : '';

        const guard = await ensureCanActOnUser(req, id, { allowSelf: true });
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        const [users] = await pool.execute('SELECT id, username, email FROM users WHERE id = ?', [id]);
        if (users.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const pwCheck = validatePasswordStrength(newPassword, {
            username: users[0].username,
            email: users[0].email,
        });
        if (!pwCheck.ok) {
            return res.status(400).json({ message: pwCheck.reason || 'Password does not meet requirements.' });
        }

        const hashedPassword = await bcrypt.hash(newPassword, 12);
        // Rotate token_version to invalidate all existing sessions.
        try {
            await pool.execute(
                'UPDATE users SET password = ?, reset_token = NULL, reset_token_expires = NULL, token_version = COALESCE(token_version, 0) + 1, updated_at = NOW() WHERE id = ?',
                [hashedPassword, id]
            );
        } catch (_) {
            await pool.execute(
                'UPDATE users SET password = ?, reset_token = NULL, reset_token_expires = NULL, updated_at = NOW() WHERE id = ?',
                [hashedPassword, id]
            );
        }
        invalidateUserSessions(id);
        void sendSecurityAlert('password_changed_by_staff', { to: users[0].email, username: users[0].username });

        await logStaffAction(
            req.user.id,
            'password_reset_admin',
            `Password reset from users panel for ${users[0].username} (${id})`,
            id,
            null,
            req
        );

        res.json({ message: 'Password reset successfully.' });
    } catch (error) {
        console.error('Admin reset password error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Upload user profile picture.
// NOTE: multer runs BEFORE the handler — use a wrapper so multer errors
// (wrong mimetype / too large) return JSON rather than the default HTML 500.
router.post('/users/:id/profile-picture', authenticateToken, requirePermission('users.manage'), adminProfileUploadLimiter, (req, res, next) => {
    adminProfilePictureUpload.single('profile_picture')(req, res, (err) => {
        if (err instanceof multer.MulterError) {
            if (err.code === 'LIMIT_FILE_SIZE') {
                return res.status(400).json({ message: 'File too large. Maximum size is 5MB.' });
            }
            const u = jsonForUploadError(err);
            return res.status(u.status).json({ message: u.message });
        }
        if (err) {
            const u = jsonForUploadError(err);
            return res.status(u.status).json({ message: u.message });
        }
        next();
    });
}, requireImageMagicBytes, async (req, res) => {
    try {
        const { id } = req.params;

        const guard = await ensureCanActOnUser(req, id, { allowSelf: true });
        if (!guard.ok) {
            return res.status(guard.status || 403).json({ message: guard.message });
        }

        const [existingRows] = await pool.execute(
            'SELECT profile_picture FROM users WHERE id = ?',
            [id]
        );
        const oldPic = existingRows[0] && existingRows[0].profile_picture;

        const optimizedName = await optimizeImage(req.file.buffer, 'uploads', 'profile_picture', 'avatar');
        const imagePath = `/uploads/${optimizedName}`;

        try {
            await pool.execute(
                'UPDATE users SET profile_picture = ?, avatar = ? WHERE id = ?',
                [imagePath, imagePath, id]
            );

            if (oldPic) {
                const oldRel = String(oldPic).replace(/^\//, '');
                const resolvedPath = path.resolve(oldRel);
                const uploadsDir = path.resolve('uploads');
                if (resolvedPath.startsWith(uploadsDir + path.sep) && fs.existsSync(resolvedPath)) {
                    fs.unlinkSync(resolvedPath);
                }
            }

            await logStaffAction(req.user.id, 'user_profile_picture_uploaded', `Uploaded profile picture for user ID: ${id}`, id, null, req);

            res.json({
                message: 'Profile picture updated successfully',
                profile_picture: imagePath
            });
        } catch (dbError) {
            console.error('Database update error:', dbError);
            res.status(500).json({ message: 'Failed to update profile picture in database' });
        }

    } catch (error) {
        if (error && (error.status === 400 || error.code === 'INVALID_IMAGE_MAGIC')) {
            const u = jsonForUploadError(error);
            return res.status(u.status).json({ message: u.message });
        }
        console.error('Profile picture upload error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

const adminMfaDisableRequestLimiter = createLimiter({
    prefix: 'rte-admin-mfa-disable-req',
    windowMs: 15 * 60 * 1000,
    max: 12,
    keyGenerator: (req) => (req.user && req.user.id) ? `admin:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many MFA disable code requests. Please wait and try again.' },
});

const adminMfaDisableConfirmLimiter = createLimiter({
    prefix: 'rte-admin-mfa-disable-confirm',
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => (req.user && req.user.id) ? `admin:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many MFA disable attempts. Please wait and try again.' },
});

function userHasTotpEnabled(userRow) {
    return !!(userRow && (userRow.totp_enabled === true || Number(userRow.totp_enabled) === 1));
}

// Request MFA disable: email a verification code to the user's inbox
router.post('/users/:id/mfa-disable/request', authenticateToken, requirePermission('users.manage'), adminMfaDisableRequestLimiter, async (req, res) => {
    try {
        const targetId = parseInt(req.params.id, 10);
        if (!Number.isFinite(targetId)) {
            return res.status(400).json({ message: 'Invalid user id' });
        }

        const guard = await ensureCanActOnUser(req, targetId, { allowSelf: false });
        if (!guard.ok) {
            return res.status(guard.status || 403).json({ message: guard.message });
        }

        await ensureAdminMfaDisableColumns(pool, isPostgres());

        const [users] = await pool.execute(
            'SELECT id, username, email, totp_enabled, staff_email_changed_at FROM users WHERE id = ?',
            [targetId]
        );
        if (!users.length) {
            return res.status(404).json({ message: 'User not found' });
        }
        const target = users[0];
        if (!userHasTotpEnabled(target)) {
            return res.status(400).json({ message: 'Two-factor authentication is not enabled for this user.' });
        }
        const email = String(target.email || '').trim();
        if (!email) {
            return res.status(400).json({ message: 'User has no email address on file.' });
        }
        const heldUntil = mfaDisableHeldUntil(target.staff_email_changed_at);
        if (heldUntil) {
            return res.status(409).json({
                message: `Staff changed this account's email address recently, so a code sent there would not prove the owner agrees. Try again after ${heldUntil.toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
            });
        }

        const code = generateEmailChangeCode();
        const codeHash = hashEmailChangeCode(code);
        const expiresAt = new Date(Date.now() + ADMIN_MFA_DISABLE_TTL_MS);

        await pool.execute(
            `UPDATE users SET
                admin_mfa_disable_code_hash = ?,
                admin_mfa_disable_expires = ?,
                admin_mfa_disable_requested_by = ?
             WHERE id = ?`,
            [codeHash, expiresAt, req.user.id, targetId]
        );

        const sent = await sendAdminMfaDisableCodeEmail(email, target.username, code);
        if (!sent) {
            await clearAdminMfaDisablePending(pool, targetId);
            return res.status(503).json({ message: 'Could not send verification email. Please try again later.' });
        }

        await logStaffAction(
            req.user.id,
            'mfa_disable_code_sent',
            'MFA disable verification code emailed to user',
            targetId,
            null,
            req
        );

        res.json({
            message: `Verification code sent to the user's email. ${CHECK_SPAM_FOLDER_HINT}`,
            expires_in_seconds: Math.floor(ADMIN_MFA_DISABLE_TTL_MS / 1000),
        });
    } catch (error) {
        console.error('Admin MFA disable request error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Confirm MFA disable with the code the user received by email
router.post('/users/:id/mfa-disable/confirm', authenticateToken, requirePermission('users.manage'), adminMfaDisableConfirmLimiter, [
    body('code')
        .isString()
        .trim()
        .isLength({ min: ADMIN_MFA_DISABLE_CODE_LENGTH, max: ADMIN_MFA_DISABLE_CODE_LENGTH })
        .matches(/^\d+$/)
        .withMessage('Verification code must be 6 digits'),
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            const first = errors.array()[0];
            return res.status(400).json({ message: first.msg || 'Invalid code' });
        }

        const targetId = parseInt(req.params.id, 10);
        if (!Number.isFinite(targetId)) {
            return res.status(400).json({ message: 'Invalid user id' });
        }

        const guard = await ensureCanActOnUser(req, targetId, { allowSelf: false });
        if (!guard.ok) {
            return res.status(guard.status || 403).json({ message: guard.message });
        }

        await ensureAdminMfaDisableColumns(pool, isPostgres());

        const code = String(req.body.code || '').trim();
        const [users] = await pool.execute(
            `SELECT id, username, totp_enabled, admin_mfa_disable_code_hash, admin_mfa_disable_expires, admin_mfa_disable_requested_by
             FROM users WHERE id = ?`,
            [targetId]
        );
        if (!users.length) {
            return res.status(404).json({ message: 'User not found' });
        }
        const target = users[0];
        if (!userHasTotpEnabled(target)) {
            await clearAdminMfaDisablePending(pool, targetId);
            return res.status(400).json({ message: 'Two-factor authentication is not enabled for this user.' });
        }

        const expiresAt = target.admin_mfa_disable_expires
            ? new Date(target.admin_mfa_disable_expires).getTime()
            : 0;
        if (!target.admin_mfa_disable_code_hash || !expiresAt || expiresAt <= Date.now()) {
            return res.status(400).json({ message: 'No valid verification code. Send a new code to the user first.' });
        }

        if (!verifyEmailChangeCode(target.admin_mfa_disable_code_hash, code)) {
            return res.status(400).json({ message: 'Invalid verification code.' });
        }

        await clearUserTotp(targetId);
        await clearAdminMfaDisablePending(pool, targetId);
        void sendSecurityAlert('two_factor_disabled_by_staff', { userId: targetId });

        const { logSecurityEvent } = require('../lib/security-log');
        logSecurityEvent('mfa.admin_disabled', req, { targetUserId: targetId, staffId: req.user.id });

        await logStaffAction(
            req.user.id,
            'mfa_disabled_by_staff',
            'Two-factor authentication disabled for user after email verification',
            targetId,
            null,
            req
        );

        res.json({ message: 'Two-factor authentication has been disabled for this user.' });
    } catch (error) {
        console.error('Admin MFA disable confirm error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Manual email verification for admin
router.post('/users/:id/verify-email', authenticateToken, requirePermission('users.manage'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        // Privilege guard: low-priv admins cannot force-verify a privileged user.
        const guard = await ensureCanActOnUser(req, id, { allowSelf: true });
        if (!guard.ok) {
            return res.status(guard.status || 403).json({ message: guard.message });
        }

        // Update user verification status
        let result;
        try {
            [result] = await pool.execute(
                'UPDATE users SET is_verified = TRUE, email_verified = TRUE, verification_token = NULL, verification_token_hash = NULL, verification_token_expires = NULL WHERE id = ?',
                [id]
            );
        } catch (_) {
            [result] = await pool.execute(
                'UPDATE users SET is_verified = TRUE, email_verified = TRUE, verification_token = NULL WHERE id = ?',
                [id]
            );
        }

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Assign "user" role by default if user doesn't have any roles
        const [existingRoles] = await pool.execute(
            'SELECT COUNT(*) as role_count FROM user_roles WHERE user_id = ?',
            [id]
        );

        if (existingRoles[0].role_count === 0) {
            // Get the "user" role ID
            const [userRole] = await pool.execute(
                'SELECT id FROM roles WHERE name = ?',
                ['user']
            );

            if (userRole.length > 0) {
                await pool.execute(
                    'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)',
                    [id, userRole[0].id]
                );
                console.log(`Assigned "user" role to user ${id}`);
            }
        }

        // Log staff action for email verification
        await logStaffAction(
            req.user.id,
            'email_verified',
            'User email verified by staff',
            id,
            null,
            req
        );

        res.json({ message: 'User email verified successfully' });

    } catch (error) {
        console.error('Manual verification error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get all permissions
router.get('/permissions', async (req, res) => {
    try {
        const [permissions] = await pool.execute(`
            SELECT id, name, description
            FROM permissions
            ORDER BY name
        `);

        res.json({ permissions });

    } catch (error) {
        console.error('Get permissions error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get role permissions
router.get('/roles/:id/permissions', async (req, res) => {
    try {
        const { id } = req.params;

        const [permissions] = await pool.execute(`
            SELECT p.id, p.name, p.description
            FROM permissions p
            JOIN role_permissions rp ON p.id = rp.permission_id
            WHERE rp.role_id = ?
            ORDER BY p.name
        `, [id]);

        res.json({ permissions });

    } catch (error) {
        console.error('Get role permissions error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get user session time analytics
router.get('/users/:id/session-time', requirePermission('users.view'), async (req, res) => {
    try {
        const userId = req.params.id;

        const [sessionData] = await pool.execute(`
            SELECT 
                DATE(start_time) as date,
                SUM(
                    EXTRACT(
                        EPOCH FROM (
                            CASE
                                WHEN end_time IS NOT NULL THEN end_time
                                ELSE NOW()
                            END - start_time
                        )
                    ) / 60
                ) as total_minutes,
                COUNT(*) as session_count
            FROM user_session_time 
            WHERE user_id = ?
            GROUP BY DATE(start_time)
            ORDER BY date DESC
            LIMIT 30
        `, [userId]);

        res.json({ sessionData });
    } catch (error) {
        console.error('Error fetching user session time:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update role permissions
router.put('/roles/:id/permissions', authenticateToken, requireAdmin, requirePermission('roles.manage'), adminSettingsWriteLimiter, [
    body('permissions').isArray().withMessage('Permissions must be an array')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const permissionIds = parseIdList(req.body.permissions);
        if (!permissionIds) {
            return res.status(400).json({ message: 'Permissions must be a list of permission ids.' });
        }

        // Check if role exists
        const [roles] = await pool.execute(
            'SELECT id, name, description, color, is_system_role FROM roles WHERE id = ?',
            [id]
        );

        if (roles.length === 0) {
            return res.status(404).json({ message: 'Role not found' });
        }

        let requestedNames = [];
        if (permissionIds.length > 0) {
            const placeholders = permissionIds.map(() => '?').join(',');
            const [permRows] = await pool.execute(
                `SELECT name FROM permissions WHERE id IN (${placeholders})`,
                permissionIds
            );
            if (permRows.length !== permissionIds.length) {
                return res.status(400).json({ message: 'One or more permissions do not exist.' });
            }
            requestedNames = permRows.map(r => r.name);
        }

        // Privilege escalation guard:
        //   A non-superuser admin must not be able to (a) modify a privileged role's
        //   permissions, (b) add privileged permissions to ANY role, or (c) add any
        //   permission they do not hold. Otherwise they could raise themselves, or
        //   everyone, through an edited low-privilege role.
        const isSuper = await userHasPermission(req.user.id, 'admin.superuser');

        if (!isSuper) {
            // Load existing role permissions and the names of the submitted permission IDs.
            const [existingPermRows] = await pool.execute(
                `SELECT p.name
                 FROM permissions p
                 JOIN role_permissions rp ON p.id = rp.permission_id
                 WHERE rp.role_id = ?`,
                [id]
            );
            const existingPrivileged = existingPermRows
                .map(r => r.name)
                .some(n => PRIVILEGED_PERMISSIONS.has(n));

            const existingRoleIsProtectedByName = PROTECTED_ROLE_NAMES.has(
                (roles[0].name || '').toLowerCase()
            );

            if (existingPrivileged || existingRoleIsProtectedByName) {
                return res.status(403).json({
                    message: `Role '${roles[0].name}' is privileged; only a super-admin may edit its permissions.`
                });
            }

            const requestingPrivileged = requestedNames.some(n => PRIVILEGED_PERMISSIONS.has(n));
            if (requestingPrivileged) {
                return res.status(403).json({
                    message: 'Only a super-admin may grant privileged permissions to a role.'
                });
            }

            // What the role already has may stay: saving an unrelated change must not fail.
            const alreadyGranted = new Set(existingPermRows.map(r => r.name));
            const beyond = await permissionsBeyondRequester(
                req,
                requestedNames.filter(n => !alreadyGranted.has(n))
            );
            if (beyond.length > 0) {
                return res.status(403).json({
                    message: `You cannot grant permissions you do not have: ${beyond.join(', ')}.`
                });
            }
        }

        // All or nothing: a failure halfway must not leave the role without permissions.
        await withTransaction(async (conn) => {
            await conn.execute('DELETE FROM role_permissions WHERE role_id = ?', [id]);
            for (const permissionId of permissionIds) {
                await conn.execute(
                    'INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
                    [id, permissionId]
                );
            }
        });

        // Log staff action for role permissions update
        await logStaffAction(req.user.id, 'role_permissions_updated', `Updated permissions for role: ${roles[0].name}`, null, id, req);

        res.json({ message: 'Role permissions updated successfully' });
    } catch (error) {
        console.error('Update role permissions error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get user roles
router.get('/users/:id/roles', requirePermission('users.view'), async (req, res) => {
    try {
        const { id } = req.params;

        const [userRoles] = await pool.execute(`
            SELECT r.id, r.name, r.color, r.is_system_role, r.description
            FROM user_roles ur
            JOIN roles r ON ur.role_id = r.id
            WHERE ur.user_id = ?
            ORDER BY r.is_system_role DESC, r.name
        `, [id]);

        res.json({ roles: userRoles });

    } catch (error) {
        console.error('Get user roles error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Add role to user (guarded against privilege escalation — see ensureCanAssignRole)
router.post('/users/:id/roles', requirePermission('users.manage_roles'), adminModerationWriteLimiter, [
    body('roleId').isInt().withMessage('Role ID must be an integer')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { roleId } = req.body;

        // Check if user exists
        const [users] = await pool.execute('SELECT id FROM users WHERE id = ?', [id]);
        if (users.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Check if role exists
        const [roles] = await pool.execute('SELECT id FROM roles WHERE id = ?', [roleId]);
        if (roles.length === 0) {
            return res.status(404).json({ message: 'Role not found' });
        }

        // Privilege guard: low-priv admins can't grant roles that contain
        // admin/superuser permissions.
        const roleGuard = await ensureCanGrantRole(req, roleId, id);
        if (!roleGuard.ok) {
            return res.status(roleGuard.status || 403).json({ message: roleGuard.message });
        }

        // If the target is already a privileged user, require super-admin too.
        const actGuard = await ensureCanActOnUser(req, id, { allowSelf: true });
        if (!actGuard.ok) {
            return res.status(actGuard.status || 403).json({ message: actGuard.message });
        }

        // Check if user already has this role
        const [existingRoles] = await pool.execute(
            'SELECT id FROM user_roles WHERE user_id = ? AND role_id = ?',
            [id, roleId]
        );

        if (existingRoles.length > 0) {
            return res.status(400).json({ message: 'User already has this role' });
        }

        // Add role to user
        await pool.execute(
            'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)',
            [id, roleId]
        );
        await bumpAndInvalidateUserSessions(id);

        // Log staff action for role addition (include role name for better audit trail)
        await logStaffAction(req.user.id, 'user_role_added', `Role '${roleGuard.role ? roleGuard.role.name : roleId}' added to user ${id}`, id, roleId, req);

        res.json({ message: 'Role added to user successfully' });

    } catch (error) {
        console.error('Add user role error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Remove role from user
router.delete('/users/:id/roles/:roleId', requirePermission('users.manage_roles'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id, roleId } = req.params;

        const roleGuard = await ensureCanAssignRole(req, roleId);
        if (!roleGuard.ok) {
            return res.status(roleGuard.status || 403).json({ message: roleGuard.message });
        }
        const actGuard = await ensureCanActOnUser(req, id, { allowSelf: true });
        if (!actGuard.ok) {
            return res.status(actGuard.status || 403).json({ message: actGuard.message });
        }

        const [result] = await pool.execute(
            'DELETE FROM user_roles WHERE user_id = ? AND role_id = ?',
            [id, roleId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'User role not found' });
        }
        await bumpAndInvalidateUserSessions(id);

        // Log staff action for role removal
        await logStaffAction(req.user.id, 'user_role_removed', `Role '${roleGuard.role ? roleGuard.role.name : roleId}' removed from user ${id}`, id, roleId, req);

        res.json({ message: 'Role removed from user successfully' });

    } catch (error) {
        console.error('Remove user role error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Helper function to get all permissions for a role (including inherited)
async function getAllRolePermissions(roleId) {
    const allPermissions = new Set();

    // Recursive function to get permissions from role and its parents
    async function getPermissionsRecursive(currentRoleId) {
        // Get direct permissions for this role
        const [directPermissions] = await pool.execute(`
            SELECT DISTINCT p.id, p.name, p.description, p.category
            FROM permissions p
            JOIN role_permissions rp ON p.id = rp.permission_id
            WHERE rp.role_id = ?
        `, [currentRoleId]);

        // Add direct permissions
        directPermissions.forEach(perm => allPermissions.add(perm));

        // Get parent roles from inheritance table
        const [parentRoles] = await pool.execute(
            'SELECT parent_role_id FROM role_inheritance WHERE child_role_id = ?',
            [currentRoleId]
        );

        // If there are parent roles, get their permissions recursively
        for (const parentRole of parentRoles) {
            await getPermissionsRecursive(parentRole.parent_role_id);
        }
    }

    await getPermissionsRecursive(roleId);
    return Array.from(allPermissions);
}

// Get all permissions for a role (including inherited)
router.get('/roles/:id/all-permissions', async (req, res) => {
    try {
        const { id } = req.params;

        // Check if role exists
        const [roles] = await pool.execute('SELECT id FROM roles WHERE id = ?', [id]);
        if (roles.length === 0) {
            return res.status(404).json({ message: 'Role not found' });
        }

        const allPermissions = await getAllRolePermissions(id);

        res.json({ permissions: allPermissions });
    } catch (error) {
        console.error('Get all role permissions error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get all roles
router.get('/roles', authenticateToken, requireAdmin, async (req, res) => {
    try {
        // Try the full query first
        const [roles] = await pool.execute(`
            SELECT 
                r.id, r.name, r.description, 
                ${/* Robustly handle potential missing columns */ ''}
                (SELECT r.color) as color, 
                (SELECT r.is_system_role) as is_system_role,
                r.created_at,
                COUNT(DISTINCT ur.user_id) as user_count
            FROM roles r
            LEFT JOIN user_roles ur ON r.id = ur.role_id
            GROUP BY r.id
            ORDER BY r.name
        `).catch(async (e) => {
            // Fallback for very old schemas
            return await pool.execute('SELECT id, name, description, created_at FROM roles ORDER BY name');
        });

        res.json({ roles });

    } catch (error) {
        console.error('Get roles error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get single role
router.get('/roles/:id', async (req, res) => {
    try {
        const { id } = req.params;

        const [roles] = await pool.execute(
            'SELECT id, name, description, color, is_system_role FROM roles WHERE id = ?',
            [id]
        );

        if (roles.length === 0) {
            return res.status(404).json({ message: 'Role not found' });
        }

        res.json({ role: roles[0] });

    } catch (error) {
        console.error('Get role error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Create new role
router.post('/roles', requirePermission('roles.manage'), adminSettingsWriteLimiter, [
    body('name').notEmpty().withMessage('Role name is required'),
    body('description').optional().isString(),
    body('color').optional().isString(),
    body('inheritsFrom').optional().isArray().withMessage('Inherits from must be an array of role IDs')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { name, description, color } = req.body;
        const inheritsFrom = parseIdList(req.body.inheritsFrom ?? []);
        if (!inheritsFrom) {
            return res.status(400).json({ message: 'Inherits from must be an array of role IDs' });
        }

        // Check if role name already exists
        const [existingRoles] = await pool.execute(
            'SELECT id FROM roles WHERE name = ?',
            [name]
        );

        if (existingRoles.length > 0) {
            return res.status(400).json({ message: 'Role name already exists' });
        }

        // Validate parent roles if provided
        if (inheritsFrom && inheritsFrom.length > 0) {
            const placeholders = inheritsFrom.map(() => '?').join(',');
            const [parentRoles] = await pool.execute(
                `SELECT id FROM roles WHERE id IN (${placeholders})`,
                inheritsFrom
            );
            if (parentRoles.length !== inheritsFrom.length) {
                return res.status(400).json({ message: 'One or more parent roles not found' });
            }
        }

        const [result] = await pool.execute(
            'INSERT INTO roles (name, description, color, is_system_role) VALUES (?, ?, ?, FALSE)',
            [name, description || null, color || '#2563eb']
        );

        const newRoleId = result.insertId;

        // Handle multiple inheritance
        if (inheritsFrom && inheritsFrom.length > 0) {
            for (const parentRoleId of inheritsFrom) {
                await pool.execute(
                    'INSERT INTO role_inheritance (child_role_id, parent_role_id) VALUES (?, ?)',
                    [newRoleId, parentRoleId]
                );
            }
        }

        res.json({
            message: 'Role created successfully',
            roleId: newRoleId
        });

    } catch (error) {
        console.error('Create role error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update role
router.put('/roles/:id', requirePermission('roles.manage'), adminSettingsWriteLimiter, [
    body('name').optional().notEmpty().withMessage('Role name cannot be empty'),
    body('description').optional().isString(),
    body('color').optional().isString(),
    body('inheritsFrom').optional().isArray().withMessage('Inherits from must be an array of role IDs')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { name, description, color } = req.body;
        const inheritsFrom = parseIdList(req.body.inheritsFrom ?? []);
        if (!inheritsFrom) {
            return res.status(400).json({ message: 'Inherits from must be an array of role IDs' });
        }

        // Check if role exists and is not a system role
        const [roles] = await pool.execute(
            'SELECT is_system_role FROM roles WHERE id = ?',
            [id]
        );

        if (roles.length === 0) {
            return res.status(404).json({ message: 'Role not found' });
        }

        if (roles[0].is_system_role) {
            return res.status(400).json({ message: 'Cannot modify system roles' });
        }

        // Check if new name conflicts with existing roles
        if (name) {
            const [existingRoles] = await pool.execute(
                'SELECT id FROM roles WHERE name = ? AND id != ?',
                [name, id]
            );

            if (existingRoles.length > 0) {
                return res.status(400).json({ message: 'Role name already exists' });
            }
        }

        // Validate parent roles if provided
        if (inheritsFrom && inheritsFrom.length > 0) {
            const placeholders = inheritsFrom.map(() => '?').join(',');
            const [parentRoles] = await pool.execute(
                `SELECT id FROM roles WHERE id IN (${placeholders})`,
                inheritsFrom
            );
            if (parentRoles.length !== inheritsFrom.length) {
                return res.status(400).json({ message: 'One or more parent roles not found' });
            }
        }

        // Update role metadata
        await pool.execute(
            'UPDATE roles SET name = COALESCE(?, name), description = COALESCE(?, description), color = COALESCE(?, color) WHERE id = ?',
            [name, description, color, id]
        );

        // Update inheritance relationships
        // First, remove existing inheritance relationships
        await pool.execute(
            'DELETE FROM role_inheritance WHERE child_role_id = ?',
            [id]
        );

        // Then add new inheritance relationships
        if (inheritsFrom && inheritsFrom.length > 0) {
            for (const parentRoleId of inheritsFrom) {
                await pool.execute(
                    'INSERT INTO role_inheritance (child_role_id, parent_role_id) VALUES (?, ?)',
                    [id, parentRoleId]
                );
            }
        }

        // Log staff action for role update
        await logStaffAction(req.user.id, 'role_updated', `Role updated: ${name}`, null, id, req);

        res.json({ message: 'Role updated successfully' });

    } catch (error) {
        console.error('Update role error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete role
router.delete('/roles/:id', requirePermission('roles.manage'), adminSettingsWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        // Check if role exists and is not a system role. Also fetch name so audit
        // logs have a meaningful label even after the row is gone.
        const [roles] = await pool.execute(
            'SELECT id, name, is_system_role FROM roles WHERE id = ?',
            [id]
        );

        if (roles.length === 0) {
            return res.status(404).json({ message: 'Role not found' });
        }

        if (roles[0].is_system_role) {
            return res.status(400).json({ message: 'Cannot delete system roles' });
        }

        // Privilege-escalation guard: privileged roles can only be deleted by super-admins.
        const roleGuard = await ensureCanAssignRole(req, id);
        if (!roleGuard.ok) {
            return res.status(roleGuard.status || 403).json({ message: roleGuard.message });
        }

        // Check if role is assigned to any users
        const [userRoles] = await pool.execute(
            'SELECT COUNT(*) as count FROM user_roles WHERE role_id = ?',
            [id]
        );

        if (userRoles[0].count > 0) {
            return res.status(400).json({ message: 'Cannot delete role that is assigned to users' });
        }

        const [result] = await pool.execute(
            'DELETE FROM roles WHERE id = ?',
            [id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Role not found' });
        }

        // Log staff action for role deletion
        await logStaffAction(req.user.id, 'role_deleted', `Role deleted: ${roles[0].name}`, null, id, req);

        res.json({ message: 'Role deleted successfully' });

    } catch (error) {
        console.error('Delete role error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Verify user email
router.patch('/users/:id/verify', requirePermission('users.verify'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        const guard = await ensureCanActOnUser(req, id, { allowSelf: true });
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        let result;
        try {
            [result] = await pool.execute(
                'UPDATE users SET email_verified = TRUE, is_verified = TRUE, verification_token = NULL, verification_token_hash = NULL, verification_token_expires = NULL WHERE id = ?',
                [id]
            );
        } catch (_) {
            [result] = await pool.execute(
                'UPDATE users SET email_verified = TRUE, is_verified = TRUE, verification_token = NULL WHERE id = ?',
                [id]
            );
        }

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Log staff action for email verification
        await logStaffAction(req.user.id, 'email_verified', 'User email verified by admin', id, null, req);

        res.json({ message: 'User email verified successfully' });

    } catch (error) {
        console.error('Verify user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update user status (ban/unban)
router.put('/users/:id/status', requirePermission('users.ban'), adminModerationWriteLimiter, [
    body('isBanned').isBoolean().withMessage('isBanned must be a boolean'),
    body('banReason').optional().isString().withMessage('banReason must be a string')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { isBanned, banReason } = req.body;

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        // isBoolean() also accepts 'false' and '0' as text.
        const ban = isBanned === true || isBanned === 'true' || String(isBanned) === '1';
        const found = ban ? await applyBan(id, { reason: banReason }) : await liftBan(id);
        if (!found) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Log staff action for user ban/unban
        await logStaffAction(req.user.id, ban ? 'user_banned' : 'user_unbanned', `User ${ban ? 'banned' : 'unbanned'}`, id, null, req);

        res.json({ message: `User ${ban ? 'banned' : 'unbanned'} successfully` });

    } catch (error) {
        console.error('Update user status error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete user (soft delete by deactivating)
router.delete('/users/:id', requirePermission('users.delete'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        // Prevent admin from deleting themselves
        if (parseInt(id) === req.user.id) {
            return res.status(400).json({ message: 'Cannot delete your own account' });
        }

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        const [result] = await pool.execute(
            "UPDATE users SET is_deactivated = TRUE, deactivated_at = NOW(), deactivation_reason = 'Deleted by admin', deactivation_expires_at = NULL WHERE id = ?",
            [id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        await syncAccountStatus(id);
        await bumpAndInvalidateUserSessions(id);

        // Log staff action for user deletion
        await logStaffAction(req.user.id, 'user_deleted', 'User account deleted', id, null, req);

        res.json({ message: 'User deleted successfully' });

    } catch (error) {
        console.error('Delete user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// --- Contact requests (admin) ---
const requireContactManage = requirePermission('contact.manage');

router.get('/contact-requests', requireContactManage, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;
        const status = req.query.status; // 'open', 'closed', or omit for all
        const search = req.query.search;
        const category = String(req.query.category || '').trim();
        const assignment = String(req.query.assignment || '').trim().toLowerCase();

        let whereClause = 'WHERE 1=1';
        const params = [];

        if (status === 'open' || status === 'closed') {
            whereClause += ' AND cr.status = ?';
            params.push(status);
        }
        if (category) {
            whereClause += ' AND cr.category = ?';
            params.push(category);
        }
        if (search && search.trim()) {
            whereClause += ' AND (cr.name LIKE ? OR cr.email LIKE ? OR cr.subject LIKE ? OR cr.message LIKE ?)';
            const term = `%${search.trim()}%`;
            params.push(term, term, term, term);
        }
        if (assignment === 'mine') {
            whereClause += ' AND cr.assigned_to = ?';
            params.push(req.user.id);
        } else if (assignment === 'unassigned') {
            whereClause += ' AND cr.assigned_to IS NULL';
        } else if (assignment === 'assigned') {
            whereClause += ' AND cr.assigned_to IS NOT NULL';
        }

        const [requests] = await pool.execute(
            `SELECT cr.id, cr.name, cr.email, cr.subject, cr.message, cr.category, cr.status, cr.created_at, cr.assigned_to, cr.thread_token,
                    assignee.username as assigned_to_username, assignee.display_name as assigned_to_display_name,
                    (SELECT COUNT(*) FROM contact_request_responses WHERE contact_request_id = cr.id) as response_count
             FROM contact_requests cr
             LEFT JOIN users assignee ON cr.assigned_to = assignee.id
             ${whereClause}
             ORDER BY cr.created_at DESC
             LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        );

        const [countResult] = await pool.execute(
            `SELECT COUNT(*) as total FROM contact_requests cr ${whereClause}`,
            params
        );
        const total = countResult[0].total;
        const totalPages = Math.ceil(total / limit);

        res.json({
            requests,
            pagination: {
                currentPage: page,
                totalPages,
                total,
                hasNext: page < totalPages,
                hasPrev: page > 1
            }
        });
    } catch (error) {
        console.error('Get contact requests error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

router.get('/contact-requests/:id', requireContactManage, async (req, res) => {
    try {
        const { id } = req.params;
        const [requests] = await pool.execute(
            `SELECT cr.*, assignee.username as assigned_to_username, assignee.display_name as assigned_to_display_name
             FROM contact_requests cr
             LEFT JOIN users assignee ON cr.assigned_to = assignee.id
             WHERE cr.id = ?`,
            [id]
        );
        if (requests.length === 0) {
            return res.status(404).json({ message: 'Contact request not found' });
        }
        const [responses] = await pool.execute(
            `SELECT crr.*, u.username as responded_by_username, u.display_name as responded_by_display_name
             FROM contact_request_responses crr
             LEFT JOIN users u ON crr.responded_by = u.id
             WHERE crr.contact_request_id = ?
             ORDER BY crr.created_at ASC`,
            [id]
        );
        res.json({
            request: requests[0],
            responses
        });
    } catch (error) {
        console.error('Get contact request error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Only users with the contact.manage permission can be assigned to contact requests
router.get('/contact-requests-staff/list', requireContactManage, async (req, res) => {
    try {
        const [users] = await pool.execute(`
            SELECT s.id, s.username, s.display_name, s.email
            FROM (
                SELECT DISTINCT
                    u.id,
                    u.username,
                    u.display_name,
                    u.email,
                    COALESCE(u.display_name, u.username) AS sort_name
                FROM users u
                INNER JOIN user_roles ur ON u.id = ur.user_id
                INNER JOIN role_permissions rp ON ur.role_id = rp.role_id
                INNER JOIN permissions p ON rp.permission_id = p.id AND p.name = 'contact.manage'
                WHERE (u.is_banned = 0 OR u.is_banned IS NULL)
                  AND (u.is_deactivated = 0 OR u.is_deactivated IS NULL)
            ) s
            ORDER BY s.sort_name, s.username
        `);
        res.json({ staff: users });
    } catch (error) {
        console.error('Get contact staff list error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

router.patch('/contact-requests/:id/assign', requireContactManage, adminModerationWriteLimiter, [
    body('assignedTo').optional({ nullable: true }).isInt().withMessage('assignedTo must be a user id or null')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }
        const { id } = req.params;
        const assignedTo = req.body.assignedTo === undefined || req.body.assignedTo === null ? null : parseInt(req.body.assignedTo, 10);

        if (assignedTo !== null) {
            const [staff] = await pool.execute(
                `SELECT u.id FROM users u
                 JOIN user_roles ur ON u.id = ur.user_id
                 JOIN role_permissions rp ON ur.role_id = rp.role_id
                 JOIN permissions p ON rp.permission_id = p.id
                 WHERE p.name = 'contact.manage' AND u.id = ?`,
                [assignedTo]
            );
            if (staff.length === 0) {
                return res.status(400).json({ message: 'User does not have contact.manage permission' });
            }
        }

        const assignedAt = assignedTo !== null ? new Date() : null;
        const [result] = await pool.execute(
            'UPDATE contact_requests SET assigned_to = ?, assigned_at = ? WHERE id = ?',
            [assignedTo, assignedAt, id]
        );
        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Contact request not found' });
        }
        await logStaffAction(req.user.id, 'contact_request_assigned', `Assigned contact request to ${assignedTo || 'unassigned'}`, assignedTo, parseInt(id), req);
        res.json({ message: assignedTo ? 'Assigned successfully' : 'Unassigned successfully' });
    } catch (error) {
        console.error('Assign contact request error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

router.post('/contact-requests/:id/respond', adminModerationWriteLimiter, requireContactManage, [
    body('message').trim().notEmpty().withMessage('Response message is required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }
        const { id } = req.params;
        const { message } = req.body;

        const [existing] = await pool.execute('SELECT id, name, email, subject, thread_token FROM contact_requests WHERE id = ?', [id]);
        if (existing.length === 0) {
            return res.status(404).json({ message: 'Contact request not found' });
        }
        const reqRow = existing[0];

        await pool.execute(
            'INSERT INTO contact_request_responses (contact_request_id, responded_by, is_from_requester, message) VALUES (?, ?, 0, ?)',
            [id, req.user.id, message.trim()]
        );

        await logStaffAction(req.user.id, 'contact_request_responded', 'Responded to contact request', null, parseInt(id), req);

        if (reqRow.email) {
            // Check if requester has an account and notify them in-app
            try {
                const [users] = await pool.execute('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1', [String(reqRow.email).trim()]);
                if (users.length > 0) {
                    const userId = users[0].id;
                    const contactTitle = reqRow.subject.substring(0, 30) + (reqRow.subject.length > 30 ? '...' : '');
                    const notificationData = JSON.stringify({ thread_token: reqRow.thread_token || '' });
                    await pool.execute(
                        `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, created_at) 
                         VALUES (?, ?, 'system', ?, ?, ?, NOW())`,
                        [userId, req.user.id, 'Admin Reply: ' + contactTitle, 'An admin has replied to your contact request.', notificationData]
                    );
                }
            } catch (notifyErr) {
                console.error('Contact reply in-app notification failed:', notifyErr);
            }

            const baseUrl = canonicalBaseUrl();
            const threadUrl = baseUrl && reqRow.thread_token ? `${baseUrl}/contact/thread/${reqRow.thread_token}` : null;
            try {
                await sendContactReplyEmail(reqRow.email, reqRow.name || 'User', reqRow.subject, message.trim(), threadUrl);
            } catch (emailErr) {
                console.error('Contact reply email failed:', emailErr);
            }
        }

        res.json({ message: 'Response added successfully' });
    } catch (error) {
        console.error('Respond to contact request error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

router.patch('/contact-requests/:id/status', requireContactManage, adminModerationWriteLimiter, [
    body('status').isIn(['open', 'closed']).withMessage('Status must be open or closed')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }
        const { id } = req.params;
        const { status } = req.body;

        const [result] = await pool.execute(
            'UPDATE contact_requests SET status = ? WHERE id = ?',
            [status, id]
        );
        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Contact request not found' });
        }

        // Notify the user about the status change
        try {
            const [existing] = await pool.execute('SELECT email, subject, thread_token FROM contact_requests WHERE id = ?', [id]);
            if (existing.length > 0) {
                const reqRow = existing[0];
                const [users] = await pool.execute('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1', [String(reqRow.email).trim()]);
                if (users.length > 0) {
                    const userId = users[0].id;
                    const contactTitle = reqRow.subject.substring(0, 30) + (reqRow.subject.length > 30 ? '...' : '');
                    const notificationData = JSON.stringify({ thread_token: reqRow.thread_token || '' });
                    await pool.execute(
                        `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, created_at) 
                         VALUES (?, ?, 'system', ?, ?, ?, NOW())`,
                        [userId, req.user.id, 'Ticket Update: ' + contactTitle, `Your contact request has been marked as ${status}.`, notificationData]
                    );
                }
            }
        } catch (notifErr) {
            console.error('Status change notification failed:', notifErr);
        }

        await logStaffAction(req.user.id, 'contact_request_status', `Contact request marked as ${status}`, null, parseInt(id), req);
        res.json({ message: `Status updated to ${status}` });
    } catch (error) {
        console.error('Update contact request status error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/** Absolute site origin from BASE_URL. Never the request Host header. */
function canonicalBaseUrl() {
    const raw = (process.env.BASE_URL || '').trim();
    if (!raw) return null;
    try {
        const parsed = new URL(raw);
        if (!['http:', 'https:'].includes(parsed.protocol)) return null;
        return parsed.origin;
    } catch (_) {
        return null;
    }
}

async function postContactStaffReply(req, reqRow, message) {
    const trimmed = String(message || '').trim();
    if (!trimmed) return;
    await pool.execute(
        'INSERT INTO contact_request_responses (contact_request_id, responded_by, is_from_requester, message) VALUES (?, ?, 0, ?)',
        [reqRow.id, req.user.id, trimmed]
    );
    try {
        const [users] = await pool.execute(
            'SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1',
            [String(reqRow.email || '').trim()]
        );
        if (users.length > 0) {
            const contactTitle = String(reqRow.subject || 'Application').substring(0, 30);
            const notificationData = JSON.stringify({ thread_token: reqRow.thread_token || '' });
            await pool.execute(
                `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, created_at)
                 VALUES (?, ?, 'system', ?, ?, ?, NOW())`,
                [users[0].id, req.user.id, 'Admin Reply: ' + contactTitle, trimmed.slice(0, 240), notificationData]
            );
        }
    } catch (_) { /* ignore */ }
    if (reqRow.email) {
        const baseUrl = canonicalBaseUrl();
        const threadUrl = baseUrl && reqRow.thread_token ? `${baseUrl}/contact/thread/${reqRow.thread_token}` : null;
        try {
            await sendContactReplyEmail(reqRow.email, reqRow.name || 'User', reqRow.subject, trimmed, threadUrl);
        } catch (emailErr) {
            console.error('Contributor application reply email failed:', emailErr);
        }
    }
}

/**
 * Approve a contributor application ticket:
 * - If the requester has an account → grant contributor role
 * - Otherwise mint a 1-use invite code and email it
 * Then reply on the ticket and close it.
 */
router.post(
    '/contact-requests/:id/approve-contributor',
    adminModerationWriteLimiter,
    requireContactManage,
    requirePermission('contributors.manage'),
    async (req, res) => {
        try {
            const { id } = req.params;
            const [rows] = await pool.execute(
                `SELECT id, name, email, subject, category, status, thread_token, user_id
                 FROM contact_requests WHERE id = ?`,
                [id]
            );
            if (!rows.length) return res.status(404).json({ message: 'Contact request not found' });
            const ticket = rows[0];
            if (String(ticket.category || '') !== 'contributor') {
                return res.status(400).json({ message: 'This ticket is not a contributor application.' });
            }

            const { ensureContributorDefaultPermissions } = require('../lib/ensure-core-permissions');
            await ensureContributorDefaultPermissions(pool);
            const roleId = await getWriterRoleId();

            let targetUserId = ticket.user_id ? Number(ticket.user_id) : null;
            if (!targetUserId && ticket.email) {
                const [matched] = await pool.execute(
                    'SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1',
                    [String(ticket.email).trim()]
                );
                if (matched.length) targetUserId = matched[0].id;
            }

            let outcome = 'role_granted';
            let inviteCode = null;
            let replyMessage = '';

            if (targetUserId) {
                const [existing] = await pool.execute(
                    'SELECT id FROM user_roles WHERE user_id = ? AND role_id = ?',
                    [targetUserId, roleId]
                );
                if (!existing.length) {
                    await pool.execute(
                        'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)',
                        [targetUserId, roleId]
                    );
                    await bumpAndInvalidateUserSessions(targetUserId);
                }
                replyMessage =
                    'Welcome aboard — your contributor application was approved! ' +
                    'You now have contributor access. Head to /contributor to start drafting.';
                try {
                    await pool.execute(
                        `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, created_at)
                         VALUES (?, ?, 'system', ?, ?, ?, NOW())`,
                        [
                            targetUserId,
                            req.user.id,
                            'Contributor application approved',
                            'You can now write and publish posts on 3Z0.',
                            JSON.stringify({ url: '/contributor' }),
                        ]
                    );
                } catch (_) { /* ignore */ }
            } else {
                inviteCode = crypto.randomBytes(8).toString('hex');
                await pool.execute(
                    `INSERT INTO contributor_invite_codes
                     (code, max_uses, used_count, expires_at, created_by, note, created_at)
                     VALUES (?, 1, 0, NULL, ?, ?, NOW())`,
                    [inviteCode, req.user.id, `Approved from contact ticket #${ticket.id}`]
                );
                outcome = 'invite_created';
                const baseUrl = canonicalBaseUrl();
                replyMessage =
                    'Your contributor application was approved! Create or sign in to your 3Z0 account, ' +
                    `then redeem this invite code under Account → Contributor Access:\n\n${inviteCode}` +
                    (baseUrl ? `\n\nOr open: ${baseUrl}/account#contributor` : '');
                try {
                    const { sendTemplatedEmail } = require('../config/email');
                    await sendTemplatedEmail({
                        to: ticket.email,
                        subject: 'Your 3Z0 contributor invite',
                        title: 'Contributor Access Approved',
                        preheader: 'Your invite code is ready',
                        body: `
                            <h2>You're in</h2>
                            <p>Thanks for applying to contribute to 3Z0. Use this one-time invite code in Account → Contributor Access:</p>
                            <p style="font-size:1.25rem;font-weight:700;letter-spacing:0.04em;">${inviteCode}</p>
                            ${baseUrl ? `<div class="btn-wrapper"><a href="${baseUrl}/account#contributor" class="btn">Redeem invite</a></div>` : ''}
                        `,
                    });
                } catch (emailErr) {
                    console.error('Contributor invite email failed:', emailErr);
                }
            }

            await postContactStaffReply(req, ticket, replyMessage);
            await pool.execute(`UPDATE contact_requests SET status = 'closed' WHERE id = ?`, [ticket.id]);
            await logStaffAction(
                req.user.id,
                'contributor_application_approved',
                `Approved contributor application #${ticket.id} (${outcome})`,
                targetUserId,
                parseInt(ticket.id, 10),
                req,
                { outcome, code_masked: inviteCode ? maskInviteCode(inviteCode) : null }
            );

            res.json({
                message: outcome === 'role_granted'
                    ? 'Contributor role granted and ticket closed.'
                    : 'Invite code created, emailed, and ticket closed.',
                outcome,
                invite_code: inviteCode,
                user_id: targetUserId,
            });
        } catch (error) {
            console.error('Approve contributor application error:', error);
            res.status(500).json({ message: error.message || 'Server error' });
        }
    }
);

router.post(
    '/contact-requests/:id/reject-contributor',
    adminModerationWriteLimiter,
    requireContactManage,
    async (req, res) => {
        try {
            const { id } = req.params;
            const note = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
            const [rows] = await pool.execute(
                `SELECT id, name, email, subject, category, thread_token
                 FROM contact_requests WHERE id = ?`,
                [id]
            );
            if (!rows.length) return res.status(404).json({ message: 'Contact request not found' });
            const ticket = rows[0];
            if (String(ticket.category || '') !== 'contributor') {
                return res.status(400).json({ message: 'This ticket is not a contributor application.' });
            }

            const replyMessage = note ||
                'Thank you for your interest in contributing to 3Z0. After reviewing your application, ' +
                'we are not able to offer contributor access at this time. You are welcome to apply again later.';

            await postContactStaffReply(req, ticket, replyMessage);
            await pool.execute(`UPDATE contact_requests SET status = 'closed' WHERE id = ?`, [ticket.id]);
            await logStaffAction(
                req.user.id,
                'contributor_application_rejected',
                `Rejected contributor application #${ticket.id}`,
                null,
                parseInt(ticket.id, 10),
                req
            );
            res.json({ message: 'Application declined and ticket closed.' });
        } catch (error) {
            console.error('Reject contributor application error:', error);
            res.status(500).json({ message: 'Server error' });
        }
    }
);

// Get wall comments (admin only)
router.get('/wall-comments', requirePermission('comments.view'), async (req, res) => {
    try {
        const { filter = 'all', limit = 20, offset = 0, userId, page } = req.query;
        const search = (req.query.search || '').trim();

        // Support both offset and page parameters
        const pageNum = Math.max(parseInt(page) || 1, 1);
        const pageLimit = Math.min(Math.max(parseInt(limit) || 20, 1), 100);
        const pageOffset = offset ? parseInt(offset) : (pageNum - 1) * pageLimit;

        // Always join users tables for proper search functionality
        const baseQuery = 'FROM wall_messages wm LEFT JOIN users u ON wm.author_id = u.id LEFT JOIN users wo ON wm.user_id = wo.id';

        let whereClause = '';
        let params = [];

        if (filter === 'visible') {
            whereClause = 'WHERE wm.is_hidden = FALSE';
        } else if (filter === 'hidden') {
            whereClause = 'WHERE wm.is_hidden = TRUE';
        }

        if (userId) {
            if (userId.includes(',')) {
                // Multiple users selected
                const userIds = userId.split(',').map(id => id.trim());
                if (whereClause) {
                    whereClause += ` AND wm.user_id IN (${userIds.map(() => '?').join(',')})`;
                } else {
                    whereClause = `WHERE wm.user_id IN (${userIds.map(() => '?').join(',')})`;
                }
                params.push(...userIds);
            } else {
                if (whereClause) {
                    whereClause += ' AND wm.user_id = ?';
                } else {
                    whereClause = 'WHERE wm.user_id = ?';
                }
                params.push(userId);
            }
        }

        // Add search functionality
        if (search) {
            if (whereClause) {
                whereClause += ` AND (wm.message LIKE ? OR u.username LIKE ? OR wo.username LIKE ?)`;
            } else {
                whereClause = `WHERE (wm.message LIKE ? OR u.username LIKE ? OR wo.username LIKE ?)`;
            }
            const searchPattern = `%${search}%`;
            params.push(searchPattern, searchPattern, searchPattern);
        }

        // Get total count for pagination
        const countQuery = `SELECT COUNT(*) as total ${baseQuery} ${whereClause}`;
        const [countResult] = await pool.execute(countQuery, params);

        const totalComments = countResult[0].total;
        const totalPages = Math.ceil(totalComments / pageLimit);

        const [wallComments] = await pool.execute(`
            SELECT 
                wm.*,
                u.username,
                u.first_name,
                u.last_name,
                u.profile_picture,
                wo.username as wall_owner_name,
                wo.first_name as wall_owner_first_name,
                wo.last_name as wall_owner_last_name,
                (SELECT COUNT(*) FROM wall_messages wr WHERE wr.parent_id = wm.id) as reply_count
            ${baseQuery}
            ${whereClause}
            ORDER BY wm.created_at DESC
            LIMIT ? OFFSET ?
        `, [...params, pageLimit, pageOffset]);

        res.json({
            comments: wallComments,
            pagination: {
                currentPage: pageNum,
                totalPages,
                totalComments,
                limit: pageLimit,
                hasNext: pageNum < totalPages,
                hasPrev: pageNum > 1
            }
        });
    } catch (error) {
        console.error('Wall comments error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Analytics endpoint
router.get('/analytics', requirePermission('analytics.view'), adminHeavyReadLimiter, async (req, res) => {
    try {
        const { period = '30', type = 'overview' } = req.query;
        const periodDays = Math.min(Math.max(parseInt(period, 10) || 30, 1), 365);
        if (req.query.refresh === '1' || req.query.refresh === 'true') {
            await invalidateDashboardCache();
        }

        // UTC day boundaries so "today" is consistent across MySQL/Postgres and timezones.
        const utcDayStart = new Date();
        utcDayStart.setUTCHours(0, 0, 0, 0);
        const utcDayEnd = new Date(utcDayStart);
        utcDayEnd.setUTCDate(utcDayEnd.getUTCDate() + 1);

        // Get basic summary data
        const [summary] = await pool.execute(`
            SELECT 
                (SELECT COUNT(*) FROM posts) as totalPosts,
                (SELECT COUNT(*) FROM users) as totalUsers,
                (SELECT COUNT(*) FROM comments) as totalComments,
                (SELECT COUNT(*) FROM reactions) as totalReactions,
                (SELECT COUNT(*) FROM page_views WHERE created_at >= ? AND created_at < ?) as todayViews,
                (SELECT COUNT(DISTINCT user_id) FROM page_views WHERE created_at >= ? AND created_at < ? AND user_id IS NOT NULL) as todayVisitors
        `, [utcDayStart, utcDayEnd, utcDayStart, utcDayEnd]);

        // Get growth data for charts - using a more comprehensive approach
        // First, get all unique dates in the period
        const [allDates] = await pool.execute(`
            SELECT DISTINCT DATE(created_at) as date
            FROM (
                SELECT created_at FROM posts
                UNION ALL
                SELECT created_at FROM users
            ) as combined
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            ORDER BY date
        `, [periodDays]);

        // Get posts data grouped by date
        const [growthData] = await pool.execute(`
            SELECT 
                DATE(created_at) as date,
                COUNT(*) as posts
            FROM posts 
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY DATE(created_at)
        `, [periodDays]);

        // Get users data grouped by date
        const [userGrowthData] = await pool.execute(`
            SELECT 
                DATE(created_at) as date,
                COUNT(*) as users
            FROM users 
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY DATE(created_at)
        `, [periodDays]);

        // Create maps for easier lookup
        const postsMap = new Map();
        growthData.forEach(d => {
            const key = d.date instanceof Date ? d.date.toISOString().split('T')[0] : d.date;
            postsMap.set(key, d.posts);
        });

        const usersMap = new Map();
        userGrowthData.forEach(d => {
            const key = d.date instanceof Date ? d.date.toISOString().split('T')[0] : d.date;
            usersMap.set(key, d.users);
        });

        // Build arrays with matching dates; if no activity in period, use full date range
        let labels;
        if (allDates.length > 0) {
            labels = allDates.map(d => {
                const dateObj = d.date instanceof Date ? d.date : new Date(d.date);
                return dateObj.toISOString().split('T')[0];
            });
        } else {
            // Secure bound integer parsing to mitigate DoS
            let days = periodDays;
            if (days > 365) days = 365; // Clamp maximum iterations
            if (days < 1) days = 1;

            labels = [];
            for (let i = days - 1; i >= 0; i--) {
                const d = new Date();
                d.setDate(d.getDate() - i);
                labels.push(d.toISOString().split('T')[0]);
            }
        }

        const postsArray = labels.map(label => postsMap.get(label) || 0);
        const usersArray = labels.map(label => usersMap.get(label) || 0);

        // Same category universe as GET /api/admin/categories: distinct names from posts
        // plus every post_categories row (0 posts). "Uncategorized" only for null/empty category.
        let topCategories = [];
        try {
            const pickCat = (row) => String(row.category ?? row.Category ?? row.name ?? '').trim();
            const pickCount = (row) =>
                Number(row.post_count ?? row.postcount ?? row.Post_Count ?? row.count ?? 0) || 0;

            const [fromPosts] = await pool.execute(`
                SELECT TRIM(category) AS category, COUNT(*) AS post_count
                FROM posts
                WHERE category IS NOT NULL AND TRIM(category) != ''
                GROUP BY TRIM(category)
            `);
            let nameRows = [];
            try {
                const [rows] = await pool.execute('SELECT name AS category FROM post_categories');
                nameRows = rows || [];
            } catch (_) {
                /* post_categories missing */
            }

            const byName = new Map();
            for (const r of fromPosts || []) {
                const c = pickCat(r);
                if (!c) continue;
                byName.set(c, { category: c, post_count: pickCount(r) });
            }
            for (const r of nameRows) {
                const c = pickCat(r);
                if (!c) continue;
                if (!byName.has(c)) byName.set(c, { category: c, post_count: 0 });
            }

            const [emptyRow] = await pool.execute(`
                SELECT COUNT(*) AS post_count
                FROM posts
                WHERE category IS NULL OR TRIM(category) = ''
            `);
            const emptyN = pickCount(emptyRow?.[0] || {});
            if (emptyN > 0) {
                const unc = '(No category)';
                byName.set(unc, { category: unc, post_count: emptyN });
            }

            topCategories = Array.from(byName.values()).sort(
                (a, b) => b.post_count - a.post_count || String(a.category).localeCompare(String(b.category))
            );
        } catch (_) {
            topCategories = [];
        }
        if (!topCategories.length) {
            const [fallback] = await pool.execute(`
                SELECT 
                    TRIM(category) AS category,
                    COUNT(*) as post_count
                FROM posts
                WHERE status = 'published' AND category IS NOT NULL AND TRIM(category) != ''
                GROUP BY TRIM(category)
                ORDER BY post_count DESC
                LIMIT 15
            `);
            topCategories = (fallback || []).map((r) => ({
                category: r.category ?? r.Category,
                post_count: Number(r.post_count ?? r.postcount) || 0
            }));
        }

        // Get top posts by views
        const [topPosts] = await pool.execute(`
            SELECT 
                p.title,
                p.slug,
                p.view_count,
                p.category,
                u.username as author
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            WHERE p.status = 'published'
            ORDER BY p.view_count DESC
            LIMIT 30
        `);

        // Get recent activity (posts and comments)
        const [recentActivity] = await pool.execute(`
            SELECT 
                'post' as type,
                p.id,
                p.title as title,
                p.created_at,
                u.username as author
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            UNION ALL
            SELECT 
                'comment' as type,
                c.id,
                SUBSTRING(c.content, 1, 50) as title,
                c.created_at,
                u.username as author
            FROM comments c
            LEFT JOIN users u ON c.user_id = u.id
            ORDER BY created_at DESC
            LIMIT 10
        `);

        // Get page views over time
        const [pageViews] = await pool.execute(`
            SELECT 
                DATE(created_at) as date,
                COUNT(*) as views
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY DATE(created_at)
            ORDER BY date
        `, [periodDays]);

        const payload = {
            summary: normalizeAnalyticsSummaryRow(summary[0]),
            charts: {
                growth: {
                    labels: labels,
                    posts: postsArray,
                    users: usersArray
                },
                pageViews: {
                    labels: pageViews.map(d => {
                        const dateObj = d.date instanceof Date ? d.date : new Date(d.date);
                        return dateObj.toISOString().split('T')[0];
                    }),
                    views: pageViews.map(d => d.views)
                }
            },
            topCategories: topCategories || [],
            topPosts: topPosts || [],
            recentActivity: recentActivity || []
        };

        if (req.query.include_dashboard === '1' || req.query.include_dashboard === 'true') {
            let dashboard = await getCachedDashboard(periodDays);
            if (!dashboard) {
                dashboard = await fetchAdminAnalyticsDashboardData(pool, periodDays);
                await setCachedDashboard(periodDays, dashboard);
            }
            payload.dashboard = dashboard;
        }

        res.json(payload);

    } catch (error) {
        console.error('Analytics error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Wall comment management endpoints
router.patch('/wall-comments/:id/visibility', requirePermission('comments.edit'), adminModerationWriteLimiter, [
    body('is_hidden').isBoolean().withMessage('is_hidden must be a boolean')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { is_hidden } = req.body;

        // Get wall comment details for logging
        const [wallComments] = await pool.execute(
            'SELECT author_id FROM wall_messages WHERE id = ?',
            [id]
        );

        if (wallComments.length === 0) {
            return res.status(404).json({ message: 'Wall comment not found' });
        }

        const wallCommentUserId = wallComments[0].author_id;

        await pool.execute(
            'UPDATE wall_messages SET is_hidden = ? WHERE id = ?',
            [toDbFlag(is_hidden), id]
        );

        // Log staff action
        await logStaffAction(
            req.user.id,
            is_hidden ? 'wall_comment_hidden' : 'wall_comment_shown',
            `Wall comment ${is_hidden ? 'hidden' : 'shown'} by staff`,
            wallCommentUserId,
            id,
            req
        );

        res.json({ message: `Wall comment ${is_hidden ? 'hidden' : 'shown'} successfully` });

    } catch (error) {
        console.error('Toggle wall comment visibility error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

router.delete('/wall-comments/:id', requirePermission('comments.delete'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        // Get wall comment details for logging
        const [wallComments] = await pool.execute(
            'SELECT author_id FROM wall_messages WHERE id = ?',
            [id]
        );

        if (wallComments.length === 0) {
            return res.status(404).json({ message: 'Wall comment not found' });
        }

        const wallCommentUserId = wallComments[0].author_id;

        const { softDeleteByModerator } = require('../lib/user-content-soft-delete');
        await softDeleteByModerator(pool, 'wall_messages', id);

        // Log staff action
        await logStaffAction(
            req.user.id,
            'wall_comment_deleted_by_moderator',
            'Wall comment removed by staff (soft delete)',
            wallCommentUserId,
            id,
            req
        );

        res.json({ message: 'Wall comment deleted successfully' });

    } catch (error) {
        console.error('Delete wall comment error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// User activity endpoint
router.get('/user-activity', requirePermission('system.logs'), async (req, res) => {
    try {
        const { period = '30', type = 'overview' } = req.query;
        const periodNum = parseInt(period, 10) || 30;

        // Scalar subqueries only — avoid multi-table LEFT JOIN fan-out (can blow temp disk / RAM on large tables).
        const [summaryRows] = await pool.execute(`
            SELECT 
                (SELECT COUNT(*) FROM users) as totalUsers,
                (SELECT COUNT(DISTINCT author_id) FROM posts
                    WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND author_id IS NOT NULL) as activeAuthors,
                (SELECT COUNT(DISTINCT user_id) FROM comments
                    WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND user_id IS NOT NULL) as activeCommenters,
                (SELECT COUNT(DISTINCT user_id) FROM reactions
                    WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND user_id IS NOT NULL) as activeReactors,
                (SELECT COUNT(DISTINCT user_id) FROM page_views
                    WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND user_id IS NOT NULL) as activeViewers
        `, [periodNum, periodNum, periodNum, periodNum]);
        const summary = normalizeUserActivitySummaryRow(summaryRows[0]);
        summary.totalTimeSpent = 0;
        try {
            const timeSql = isPostgres()
                ? `SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(end_time, NOW()) - start_time)) / 60), 0) as total
                   FROM user_session_time
                   WHERE start_time >= DATE_SUB(NOW(), INTERVAL ? DAY)`
                : `SELECT COALESCE(SUM(TIMESTAMPDIFF(MINUTE, start_time, COALESCE(end_time, NOW()))), 0) as total
                   FROM user_session_time
                   WHERE start_time >= DATE_SUB(NOW(), INTERVAL ? DAY)`;
            const [timeRows] = await pool.execute(timeSql, [periodNum]);
            if (timeRows && timeRows[0]) summary.totalTimeSpent = Number(timeRows[0].total) || 0;
        } catch (_) { /* user_session_time may not exist */ }

        // Per-user counts pre-aggregated (one row per user per branch) — avoids users × posts × comments cross product.
        const [mostActive] = await pool.execute(`
            SELECT 
                u.id,
                u.username,
                u.profile_picture,
                agg.posts_count,
                agg.comments_count,
                agg.reactions_count,
                (agg.posts_count * 10 + agg.comments_count * 5 + agg.reactions_count * 2) AS activity_score
            FROM (
                SELECT uid,
                    SUM(CASE WHEN t = 'p' THEN n ELSE 0 END) AS posts_count,
                    SUM(CASE WHEN t = 'c' THEN n ELSE 0 END) AS comments_count,
                    SUM(CASE WHEN t = 'r' THEN n ELSE 0 END) AS reactions_count
                FROM (
                    SELECT author_id AS uid, 'p' AS t, COUNT(*) AS n
                    FROM posts
                    WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND author_id IS NOT NULL
                    GROUP BY author_id
                    UNION ALL
                    SELECT user_id AS uid, 'c' AS t, COUNT(*) AS n
                    FROM comments
                    WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND user_id IS NOT NULL
                    GROUP BY user_id
                    UNION ALL
                    SELECT user_id AS uid, 'r' AS t, COUNT(*) AS n
                    FROM reactions
                    WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND user_id IS NOT NULL
                    GROUP BY user_id
                ) per_kind
                GROUP BY uid
            ) agg
            INNER JOIN users u ON u.id = agg.uid
            WHERE (agg.posts_count * 10 + agg.comments_count * 5 + agg.reactions_count * 2) > 0
            ORDER BY (agg.posts_count * 10 + agg.comments_count * 5 + agg.reactions_count * 2) DESC
            LIMIT 10
        `, [periodNum, periodNum, periodNum]);

        // Get activity trends
        const [trends] = await pool.execute(`
            SELECT 
                DATE(created_at) as date,
                COUNT(DISTINCT CASE WHEN type = 'post' THEN user_id END) as posts,
                COUNT(DISTINCT CASE WHEN type = 'comment' THEN user_id END) as comments,
                COUNT(DISTINCT CASE WHEN type = 'reaction' THEN user_id END) as reactions
            FROM (
                SELECT author_id as user_id, created_at, 'post' as type FROM posts WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                UNION ALL
                SELECT user_id, created_at, 'comment' as type FROM comments WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                UNION ALL
                SELECT user_id, created_at, 'reaction' as type FROM reactions WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            ) activity
            GROUP BY DATE(created_at)
            ORDER BY date
        `, [periodNum, periodNum, periodNum]);

        res.json({
            summary,
            charts: {
                trends: {
                    labels: trends.map(t => t.date),
                    posts: trends.map(t => t.posts),
                    comments: trends.map(t => t.comments),
                    reactions: trends.map(t => t.reactions)
                },
                mostActive: mostActive
            }
        });

    } catch (error) {
        console.error('User activity error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get punishment history for a specific user
router.get('/users/:id/punishment-history', requirePermission('users.view'), async (req, res) => {
    try {
        const { id } = req.params;
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;

        // Get punishment history
        const [punishments] = await pool.execute(`
            SELECT 
                ph.*,
                admin.username as admin_username,
                admin.display_name as admin_display_name,
                u.username as user_username,
                u.display_name as user_display_name
            FROM punishment_history ph
            LEFT JOIN users admin ON ph.admin_id = admin.id
            LEFT JOIN users u ON ph.user_id = u.id
            WHERE ph.user_id = ?
            ORDER BY ph.created_at DESC
            LIMIT ? OFFSET ?
        `, [id, limit, offset]);

        // Get total count
        const [countResult] = await pool.execute(
            'SELECT COUNT(*) as total FROM punishment_history WHERE user_id = ?',
            [id]
        );

        const totalPunishments = countResult[0].total;
        const totalPages = Math.ceil(totalPunishments / limit);

        res.json({
            punishments,
            pagination: {
                currentPage: page,
                totalPages,
                totalPunishments,
                hasNext: page < totalPages,
                hasPrev: page > 1
            }
        });

    } catch (error) {
        console.error('Get punishment history error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get user activity log
router.get('/users/:id/activity-log', requirePermission('users.view'), async (req, res) => {
    try {
        const { id } = req.params;
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;

        // Get activity log
        const [activities] = await pool.execute(`
            SELECT 
                ual.*,
                u.username,
                u.display_name
            FROM user_activity_log ual
            LEFT JOIN users u ON ual.user_id = u.id
            WHERE ual.user_id = ?
            ORDER BY ual.created_at DESC
            LIMIT ? OFFSET ?
        `, [id, limit, offset]);

        // Get total count
        const [countResult] = await pool.execute(
            'SELECT COUNT(*) as total FROM user_activity_log WHERE user_id = ?',
            [id]
        );

        const totalActivities = countResult[0].total;
        const totalPages = Math.ceil(totalActivities / limit);

        res.json({
            activities,
            pagination: {
                currentPage: page,
                totalPages,
                totalActivities,
                hasNext: page < totalPages,
                hasPrev: page > 1
            }
        });

    } catch (error) {
        console.error('Get activity log error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get all punishment history (admin overview)
router.get('/punishment-history', requirePermission('system.logs'), async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;
        const userId = req.query.userId;
        const actionType = req.query.actionType;

        let whereClause = 'WHERE 1=1';
        let params = [];

        if (userId) {
            whereClause += ' AND ph.user_id = ?';
            params.push(userId);
        }

        if (actionType) {
            whereClause += ' AND ph.action_type = ?';
            params.push(actionType);
        }

        // Get punishment history
        const [punishments] = await pool.execute(`
            SELECT 
                ph.*,
                admin.username as admin_username,
                admin.display_name as admin_display_name,
                u.username as user_username,
                u.display_name as user_display_name
            FROM punishment_history ph
            LEFT JOIN users admin ON ph.admin_id = admin.id
            LEFT JOIN users u ON ph.user_id = u.id
            ${whereClause}
            ORDER BY ph.created_at DESC
            LIMIT ? OFFSET ?
        `, [...params, limit, offset]);

        // Get total count
        const [countResult] = await pool.execute(`
            SELECT COUNT(*) as total 
            FROM punishment_history ph
            ${whereClause}
        `, params);

        const totalPunishments = countResult[0].total;
        const totalPages = Math.ceil(totalPunishments / limit);

        res.json({
            punishments,
            pagination: {
                currentPage: page,
                totalPages,
                totalPunishments,
                hasNext: page < totalPages,
                hasPrev: page > 1
            }
        });

    } catch (error) {
        console.error('Get all punishment history error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Log punishment action
async function logPunishmentAction(userId, adminId, actionType, reason, durationHours = null, metadata = null) {
    try {
        let expiresAt = null;
        if (durationHours) {
            expiresAt = new Date(Date.now() + (durationHours * 60 * 60 * 1000));
        }

        await pool.execute(`
            INSERT INTO punishment_history 
            (user_id, admin_id, action_type, reason, duration_hours, expires_at, metadata)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [userId, adminId, actionType, reason, durationHours, expiresAt, JSON.stringify(metadata)]);

        console.log(`Logged punishment: ${actionType} for user ${userId} by admin ${adminId}`);
    } catch (error) {
        console.error('Error logging punishment action:', error);
    }
}

// Log to audit_log (security / admin actions). Use for role changes, failed logins, etc.
async function logAudit(userId, action, entityType = null, entityId = null, details = null, req = null) {
    try {
        const ip = req ? req.ip || req.connection?.remoteAddress : null;
        const ua = (req && req.get('User-Agent')) || null;
        await pool.execute(
            `INSERT INTO audit_log (user_id, action, entity_type, entity_id, details, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [userId, action, entityType, entityId ? String(entityId) : null, details ? JSON.stringify(details) : null, ip, ua]
        );
    } catch (e) {
        console.error('Audit log error:', e);
    }
}

// Get staff actions log
router.get('/staff-actions', requirePermission('system.logs'), async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;
        const staffId = req.query.staff_id;
        const actionType = req.query.action_type;
        const targetUserId = req.query.targetUserId;
        const showActionsByUser = req.query.showActionsByUser; // New parameter to show actions performed BY the user

        let whereClause = 'WHERE 1=1';
        let params = [];

        if (staffId) {
            whereClause += ' AND sal.staff_id = ?';
            params.push(staffId);
        }

        if (actionType) {
            whereClause += ' AND sal.action_type = ?';
            params.push(actionType);
        }

        if (targetUserId) {
            if (showActionsByUser) {
                // Show actions performed BY this user (staff_id matches)
                whereClause += ' AND sal.staff_id = ?';
            } else {
                // Show actions performed ON this user (target_user_id matches)
                whereClause += ' AND sal.target_user_id = ?';
            }
            params.push(targetUserId);
        }

        // Get staff actions with staff and target user info
        const [actions] = await pool.execute(`
            SELECT 
                sal.*,
                staff.username as staff_username,
                staff.display_name as staff_display_name,
                target.username as target_username,
                target.display_name as target_display_name
            FROM staff_actions_log sal
            LEFT JOIN users staff ON sal.staff_id = staff.id
            LEFT JOIN users target ON sal.target_user_id = target.id
            ${whereClause}
            ORDER BY sal.created_at DESC
            LIMIT ? OFFSET ?
        `, [...params, limit, offset]);

        // Get total count
        const [countResult] = await pool.execute(`
            SELECT COUNT(*) as total
            FROM staff_actions_log sal
            ${whereClause}
        `, params);

        const totalActions = countResult[0].total;
        const totalPages = Math.ceil(totalActions / limit);

        res.json({
            actions,
            pagination: {
                currentPage: page,
                totalPages,
                totalActions,
                hasNext: page < totalPages,
                hasPrev: page > 1
            }
        });

    } catch (error) {
        console.error('Get staff actions error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Issue warning to user
router.post('/users/:id/warn', authenticateToken, requirePermission('users.ban'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { reason } = req.body;

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        // Log punishment history
        await logPunishmentHistory(parseInt(id), req.user.id, 'warning', { reason }, req);

        // Send notification to the warned user
        try {
            await pool.execute(`
                INSERT INTO notifications (user_id, from_user_id, type, title, message, created_at)
                VALUES (?, ?, ?, ?, ?, NOW())
            `, [parseInt(id), req.user.id, 'warning', 'Warning Issued', `You have received a warning: ${reason}`]);
        } catch (notificationError) {
            console.error('Error sending warning notification:', notificationError);
        }

        // Log staff action
        await logStaffAction(req.user.id, 'warning', `Issued warning to user ${id}`, parseInt(id), null, req, {
            reason
        });

        res.json({ success: true });
    } catch (error) {
        console.error('Issue warning error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Apply temporary ban
router.post('/users/:id/temp-ban', authenticateToken, requirePermission('users.ban'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { reason, duration_hours } = req.body;

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        // Bound duration — previously unbounded (year 99999 bans were possible).
        const hrs = Number(duration_hours);
        if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24 * 365 * 5) {
            return res.status(400).json({ message: 'duration_hours must be a positive number (max 5 years).' });
        }

        const banExpiresAt = new Date(Date.now() + hrs * 60 * 60 * 1000);
        if (!(await applyBan(id, { reason, expiresAt: banExpiresAt }))) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Log punishment history
        await logPunishmentHistory(parseInt(id), req.user.id, 'temp_ban', {
            reason,
            duration_hours,
            expires_at: banExpiresAt.toISOString()
        }, req);

        // Log staff action
        await logStaffAction(req.user.id, 'temp_ban', `Issued temporary ban to user ${id}`, parseInt(id), null, req, {
            reason,
            duration_hours,
            expires_at: banExpiresAt.toISOString()
        });

        res.json({ success: true });
    } catch (error) {
        console.error('Apply temp ban error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Apply permanent ban
router.post('/users/:id/ban', authenticateToken, requirePermission('users.ban'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { reason } = req.body;

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        if (!(await applyBan(id, { reason }))) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Log punishment history
        await logPunishmentHistory(parseInt(id), req.user.id, 'ban', { reason }, req);

        // Log staff action
        await logStaffAction(req.user.id, 'ban', `Issued permanent ban to user ${id}`, parseInt(id), null, req, {
            reason
        });

        res.json({ success: true });
    } catch (error) {
        console.error('Apply ban error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Unban user
router.post('/users/:id/unban', authenticateToken, requirePermission('users.ban'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        if (!(await liftBan(id))) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Log punishment history
        await logPunishmentHistory(parseInt(id), req.user.id, 'unban', {}, req);

        // Log staff action
        await logStaffAction(req.user.id, 'unban', `Unbanned user ${id}`, parseInt(id), null, req);

        res.json({ success: true });
    } catch (error) {
        console.error('Unban error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Mute a user (timed posting restriction / silence). The user can still log in
// and browse, but cannot post comments, wall messages, replies, reactions, or
// votes until the mute expires (or is lifted). Omitting duration_hours mutes
// the user indefinitely.
router.post('/users/:id/mute', authenticateToken, requirePermission('users.ban'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { reason, duration_hours } = req.body || {};

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        let muteExpiresAt = null;
        let durationHours = null;
        if (duration_hours !== undefined && duration_hours !== null && String(duration_hours).trim() !== '') {
            const hrs = Number(duration_hours);
            if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24 * 365 * 5) {
                return res.status(400).json({ message: 'duration_hours must be a positive number (max 5 years).' });
            }
            durationHours = hrs;
            muteExpiresAt = new Date(Date.now() + hrs * 60 * 60 * 1000);
        }

        const safeReason = (typeof reason === 'string' ? reason : '').slice(0, 255) || null;

        await pool.execute(
            'UPDATE users SET is_muted = 1, mute_expires_at = ?, mute_reason = ? WHERE id = ?',
            [muteExpiresAt, safeReason, id]
        );

        await logPunishmentHistory(parseInt(id), req.user.id, 'mute', {
            reason: safeReason,
            duration_hours: durationHours,
            expires_at: muteExpiresAt ? muteExpiresAt.toISOString() : null
        }, req);

        try {
            const expiryText = muteExpiresAt
                ? ` until ${muteExpiresAt.toLocaleString()}`
                : ' indefinitely';
            await pool.execute(`
                INSERT INTO notifications (user_id, from_user_id, type, title, message, created_at)
                VALUES (?, ?, ?, ?, ?, NOW())
            `, [parseInt(id), req.user.id, 'mute', 'You have been muted',
                `You have been muted${expiryText}${safeReason ? `: ${safeReason}` : '.'} While muted you cannot post comments, wall messages, or reactions.`]);
        } catch (notificationError) {
            console.error('Error sending mute notification:', notificationError);
        }

        await logStaffAction(req.user.id, 'mute', `Muted user ${id}`, parseInt(id), null, req, {
            reason: safeReason,
            duration_hours: durationHours,
            expires_at: muteExpiresAt ? muteExpiresAt.toISOString() : null
        });

        res.json({ success: true });
    } catch (error) {
        console.error('Mute user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Unmute a user (lift posting restriction)
router.post('/users/:id/unmute', authenticateToken, requirePermission('users.ban'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        await pool.execute(
            'UPDATE users SET is_muted = 0, mute_expires_at = NULL, mute_reason = NULL WHERE id = ?',
            [id]
        );

        await logPunishmentHistory(parseInt(id), req.user.id, 'unmute', {}, req);

        await logStaffAction(req.user.id, 'unmute', `Unmuted user ${id}`, parseInt(id), null, req);

        res.json({ success: true });
    } catch (error) {
        console.error('Unmute user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Clear all warnings
router.post('/users/:id/clear-warnings', authenticateToken, requirePermission('users.ban'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        const guard = await ensureCanActOnUser(req, id, { allowSelf: true });
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        // Clear all warnings for the user
        await pool.execute(`
            DELETE FROM punishment_history 
            WHERE user_id = ? AND action_type = 'warning'
        `, [parseInt(id)]);

        // Log staff action
        await logStaffAction(req.user.id, 'clear_warnings', `Cleared warnings for user ${id}`, parseInt(id), null, req);

        res.json({ success: true });
    } catch (error) {
        console.error('Clear warnings error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Hide all user content (posts, comments, wall comments)
router.post('/users/:id/hide-content', authenticateToken, requirePermission('users.ban'), adminModerationWriteLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const userId = parseInt(id);

        const guard = await ensureCanActOnUser(req, id);
        if (!guard.ok) return res.status(guard.status || 403).json({ message: guard.message });

        // Hide all posts from this user.
        // Keep status_before_disable before status: MySQL evaluates SET assignments left-to-right.
        await pool.execute(`
            UPDATE posts SET status_before_disable = CASE WHEN staff_disabled = 1 THEN status_before_disable ELSE status END,
                 status = 'draft', staff_disabled = 1
            WHERE author_id = ?
        `, [userId]);

        // Hide all comments from this user
        await pool.execute(`
            UPDATE comments SET is_hidden = 1 WHERE user_id = ?
        `, [userId]);

        // Hide all wall messages from this user
        await pool.execute(`
            UPDATE wall_messages SET is_hidden = 1 WHERE author_id = ?
        `, [userId]);

        // Log staff action
        await logStaffAction(req.user.id, 'hide_user_content', `Hid all content from user ${id}`, userId, null, req);

        res.json({ success: true });
    } catch (error) {
        console.error('Hide user content error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// ----- Settings -----
// Return site settings. Secret-looking keys (passwords, tokens, etc.) are
// masked so that the admin UI never displays or re-POSTs live secrets.
router.get('/settings', async (req, res) => {
    try {
        const [rows] = await pool.execute('SELECT `key`, value FROM site_settings');
        const settings = {};
        const secretKeys = [];

        // Start with .env defaults as the base layer for email settings
        const envDefaults = {
            email_host: process.env.EMAIL_HOST || '',
            email_port: process.env.EMAIL_PORT || '587',
            email_user: process.env.EMAIL_USER || '',
            email_from_name: process.env.EMAIL_FROM_NAME || '',
            email_from_address: process.env.EMAIL_FROM_ADDRESS || process.env.EMAIL_USER || '',
            email_secure: process.env.EMAIL_SECURE === 'true' ? '1' : '0',
        };
        // Pre-populate with .env defaults
        for (const [k, v] of Object.entries(envDefaults)) {
            settings[k] = v;
        }
        // Show masked indicator for email_pass from .env
        if (process.env.EMAIL_PASS) {
            settings.email_pass = '••••••••';
            secretKeys.push('email_pass');
        }

        // DB values override .env defaults
        rows.forEach(r => {
            if (isSecretSettingKey(r.key)) {
                // Only override .env with DB if DB has an actual value
                if (r.value && r.value.length > 0) {
                    settings[r.key] = maskSecretValue(r.value);
                    if (!secretKeys.includes(r.key)) secretKeys.push(r.key);
                }
            } else {
                settings[r.key] = r.value;
            }
        });

        // Indicate whether email is coming from .env or DB
        const emailSource = rows.some(r => r.key === 'email_host' && r.value) ? 'database' : 'env';
        if (!settings.site_theme) settings.site_theme = DEFAULT_THEME_ID;
        else settings.site_theme = normalizeThemeId(settings.site_theme);
        res.json({
            settings,
            secretKeys,
            editableKeys: Array.from(EDITABLE_SETTING_KEYS),
            emailSource,
            availableThemes: listThemes(),
            defaultThemeId: DEFAULT_THEME_ID
        });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

// Update site settings. Only allow-listed keys may be written through this
// endpoint, preventing mass-assignment of arbitrary (and especially secret)
// configuration values. Operators managing email credentials etc. must do
// so through environment variables or a dedicated `admin.superuser` flow.
router.put('/settings', adminSettingsWriteLimiter, [
    body('settings').isObject().withMessage('settings must be an object')
], async (req, res) => {
    try {
        const canManageSettings = await userHasPermission(req.user.id, 'settings.manage')
            || await userHasPermission(req.user.id, 'admin.superuser');
        if (!canManageSettings) {
            return res.status(403).json({ message: 'Permission settings.manage required.' });
        }

        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
        const { settings } = req.body;
        const canManageSecrets = await userHasPermission(req.user.id, 'settings.manage_secret')
            || await userHasPermission(req.user.id, 'admin.superuser');

        const rejected = [];
        const applied = [];
        for (const [k, v] of Object.entries(settings)) {
            if (!EDITABLE_SETTING_KEYS.has(k)) {
                rejected.push(k);
                continue;
            }
            // Secret keys (like email_pass) are editable but only if the
            // admin sends an actual new value (not the masked placeholder).
            if (isSecretSettingKey(k)) {
                if (!canManageSecrets) {
                    rejected.push(k);
                    continue;
                }
                if (process.env.NODE_ENV === 'production' && k === 'email_pass') {
                    rejected.push(k);
                    continue;
                }
                // Blank or a mask placeholder means "keep the stored secret".
                if (!v || /^[•*]+$/.test(String(v).trim())) {
                    continue;
                }
            }
            let value = v == null ? '' : String(v);
            if (k === 'site_theme') {
                if (!isValidThemeId(value)) {
                    rejected.push(k);
                    continue;
                }
            }
            if (value.length > 8000) {
                rejected.push(k);
                continue;
            }
            await pool.execute(
                'INSERT INTO site_settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
                [k, value]
            );
            applied.push(k);
        }

        await logAudit(req.user.id, 'settings_updated', null, null, { applied, rejected }, req);
        const emailKeys = applied.filter(k => k.startsWith('email_'));
        if (emailKeys.length > 0) {
            try { require('../config/email').invalidateEmailCache(); } catch (_) {}
        }
        if (applied.length > 0) {
            try { await require('../lib/shared-site-settings-cache').invalidateSiteSettingsCache(); } catch (_) {}
        }
        try {
            const { logSecurityEvent } = require('../lib/security-log');
            logSecurityEvent('admin.settings_updated', req, {
                userId: req.user.id,
                appliedCount: applied.length,
                keys: applied.slice(0, 40)
            });
        } catch (_) { /* ignore */ }
        res.json({ message: 'Settings updated', applied, rejected });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

// ----- Announcements -----
router.get('/announcements', async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT a.*, u.username as created_by_username
            FROM announcements a
            LEFT JOIN users u ON a.created_by = u.id
            ORDER BY a.created_at DESC
        `);
        res.json({ announcements: rows });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

router.post('/announcements', requirePermission('announcements.manage'), adminSettingsWriteLimiter, [
    body('title').notEmpty(),
    body('message').notEmpty(),
    body('target_roles').optional().isArray(),
    body('starts_at').optional(),
    body('ends_at').optional()
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
        const { title, message, target_roles, starts_at, ends_at } = req.body;

        // Sanitize broadcast message
        const sanitizedTitle = sanitize(title.trim());
        const sanitizedMessage = sanitize(message.trim());

        const [r] = await pool.execute(
            'INSERT INTO announcements (title, message, target_roles, starts_at, ends_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
            [sanitizedTitle, sanitizedMessage, target_roles ? JSON.stringify(target_roles) : null, starts_at || null, ends_at || null, req.user.id]
        );
        await logAudit(req.user.id, 'announcement_created', 'announcement', r.insertId, null, req);
        res.json({ id: r.insertId, message: 'Announcement created' });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

router.patch('/announcements/:id', requirePermission('announcements.manage'), adminSettingsWriteLimiter, [
    body('title').optional().notEmpty(),
    body('message').optional().notEmpty(),
    body('starts_at').optional(),
    body('ends_at').optional()
], async (req, res) => {
    try {
        const { id } = req.params;
        const { title, message, starts_at, ends_at } = req.body;
        const updates = [];
        const params = [];
        if (title !== undefined) { updates.push('title = ?'); params.push(sanitize(title.trim())); }
        if (message !== undefined) { updates.push('message = ?'); params.push(sanitize(message.trim())); }
        if (starts_at !== undefined) { updates.push('starts_at = ?'); params.push(starts_at || null); }
        if (ends_at !== undefined) { updates.push('ends_at = ?'); params.push(ends_at || null); }
        if (updates.length === 0) return res.status(400).json({ message: 'No fields to update' });
        params.push(id);
        await pool.execute(`UPDATE announcements SET ${updates.join(', ')} WHERE id = ?`, params);
        await logAudit(req.user.id, 'announcement_updated', 'announcement', id, null, req);
        res.json({ message: 'Announcement updated' });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

router.delete('/announcements/:id', requirePermission('announcements.manage'), adminSettingsWriteLimiter, async (req, res) => {
    try {
        await pool.execute('DELETE FROM announcements WHERE id = ?', [req.params.id]);
        await logAudit(req.user.id, 'announcement_deleted', 'announcement', req.params.id, null, req);
        res.json({ message: 'Announcement deleted' });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

// ----- Audit log -----
router.get('/audit-log', requirePermission('system.logs'), async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(parseInt(req.query.limit) || 50, 100);
        const offset = (page - 1) * limit;
        const action = req.query.action;
        const userId = req.query.userId;
        let where = 'WHERE 1=1';
        const params = [];
        if (action) { where += ' AND action = ?'; params.push(action); }
        if (userId) { where += ' AND user_id = ?'; params.push(userId); }
        const [rows] = await pool.execute(`
            SELECT al.*, u.username FROM audit_log al
            LEFT JOIN users u ON al.user_id = u.id
            ${where}
            ORDER BY al.created_at DESC
            LIMIT ? OFFSET ?
        `, [...params, limit, offset]);
        const [count] = await pool.execute(`SELECT COUNT(*) as total FROM audit_log al ${where}`, params);
        res.json({
            items: rows,
            pagination: { page, limit, total: count[0].total, totalPages: Math.ceil(count[0].total / limit) }
        });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

// ----- Moderation queue -----
router.get('/moderation-queue', requirePermission('comments.view'), async (req, res) => {
    try {
        const [pendingComments] = await pool.execute(`
            SELECT c.id, c.content, c.created_at, c.post_id, u.username, p.title as post_title
            FROM comments c
            LEFT JOIN users u ON c.user_id = u.id
            LEFT JOIN posts p ON c.post_id = p.id
            WHERE c.is_approved = FALSE
            ORDER BY c.created_at DESC
            LIMIT 50
        `);
        const [pendingCount] = await pool.execute('SELECT COUNT(*) as c FROM comments WHERE is_approved = FALSE');
        res.json({
            pendingComments,
            pendingCommentsCount: pendingCount[0].c
        });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

// ----- Export ----- 
router.get('/export/users', requirePermission('users.manage'), adminExportLimiter, async (req, res) => {
    try {
        // if user base grows large, implement pagination
        const [rows] = await pool.execute(`
            SELECT id, username, email, first_name, last_name, display_name, created_at, email_verified, is_banned, is_deactivated
            FROM users ORDER BY id
        `);
        const csv = ['id,username,email,first_name,last_name,display_name,created_at,email_verified,is_banned,is_deactivated'].concat(
            rows.map(r => [r.id, r.username, r.email, r.first_name || '', r.last_name || '', r.display_name || '', r.created_at, r.email_verified ? 1 : 0, r.is_banned ? 1 : 0, r.is_deactivated ? 1 : 0].map(v => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`).join(','))
        ).join('\n');
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=users-export.csv');
        res.send(csv);
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

/** Newsletter opt-in list (preference flag only — no built-in mailer). */
router.get('/export/newsletter', requirePermission('users.export'), adminExportLimiter, async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT id, username, email, display_name, created_at
            FROM users
            WHERE newsletter_subscribed = 1
              AND COALESCE(is_banned, 0) = 0
              AND COALESCE(is_deactivated, 0) = 0
            ORDER BY id
        `);
        const csv = ['id,username,email,display_name,created_at'].concat(
            rows.map((r) => [r.id, r.username, r.email, r.display_name || '', r.created_at]
                .map((v) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`)
                .join(','))
        ).join('\n');
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=newsletter-subscribers.csv');
        res.send(csv);
    } catch (e) {
        console.error('Newsletter export error:', e);
        res.status(500).json({ message: 'Server error' });
    }
});

router.get('/export/posts', requirePermission('posts.view'), adminExportLimiter, async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT p.id, p.title, p.slug, p.status, p.category, p.view_count, p.created_at, u.username as author
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            ORDER BY p.id
        `);
        const csv = ['id,title,slug,status,category,view_count,created_at,author'].concat(
            rows.map(r => [r.id, r.title, r.slug, r.status, r.category || '', r.view_count, r.created_at, r.author || ''].map(v => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`).join(','))
        ).join('\n');
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=posts-export.csv');
        res.send(csv);
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

router.get('/export/comments', requirePermission('comments.view'), adminExportLimiter, async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT c.id, c.content, c.is_approved, c.created_at, u.username, p.title as post_title
            FROM comments c
            LEFT JOIN users u ON c.user_id = u.id
            LEFT JOIN posts p ON c.post_id = p.id
            ORDER BY c.id
        `);
        const csv = ['id,content,is_approved,created_at,username,post_title'].concat(
            rows.map(r => [r.id, (r.content || ''), r.is_approved ? 1 : 0, r.created_at, r.username || '', r.post_title || ''].map(v => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`).join(','))
        ).join('\n');
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=comments-export.csv');
        res.send(csv);
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

// ----- Bulk comments -----
router.post('/comments/bulk', adminBulkLimiter, [
    body('action').isIn(['approve', 'reject', 'delete']),
    body('commentIds').isArray().withMessage('commentIds must be an array')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
        const { action, commentIds } = req.body;

        if (action === 'delete') {
            const canDelete = await userHasPermission(req.user.id, 'comments.delete')
                || await userHasPermission(req.user.id, 'admin.superuser');
            if (!canDelete) {
                return res.status(403).json({ message: "Permission 'comments.delete' required" });
            }
        } else {
            const canApprove = await userHasPermission(req.user.id, 'comments.approve')
                || await userHasPermission(req.user.id, 'admin.superuser');
            if (!canApprove) {
                return res.status(403).json({ message: "Permission 'comments.approve' required" });
            }
        }
        if (!commentIds.length) return res.status(400).json({ message: 'commentIds is empty' });
        
        // Safety precaution: forcibly map comment IDs as integers to prevent malformed string injections.
        const parsedIds = parseIdList(commentIds);
        if (!parsedIds) return res.status(400).json({ message: 'commentIds must be a list of comment ids' });
        
        const placeholders = parsedIds.map(() => '?').join(',');
        const [affectedPosts] = await pool.execute(
            `SELECT DISTINCT post_id FROM comments WHERE id IN (${placeholders})`,
            parsedIds
        );
        const postIds = affectedPosts.map((r) => r.post_id);

        if (action === 'delete') {
            await pool.execute(`DELETE FROM comments WHERE id IN (${placeholders})`, parsedIds);
        } else {
            const [waiting] = await pool.execute(
                `SELECT id FROM comments WHERE COALESCE(is_approved, 0) = 0 AND id IN (${placeholders})`,
                parsedIds
            );
            await pool.execute(
                `UPDATE comments SET is_approved = ? WHERE id IN (${placeholders})`,
                [toDbFlag(action === 'approve'), ...parsedIds]
            );
            if (action === 'approve') await notifyCommentsApproved(waiting.map((row) => row.id));
        }
        for (const postId of postIds) await syncPostCommentCount(postId);
        await syncPostCountsForPosts(postIds);
        postIds.forEach((pid) => { void invalidatePostPublic(pid, {}).catch(() => {}); });
        await logStaffAction(req.user.id, `comments_bulk_${action}`, `Bulk ${action}: ${commentIds.length} comments`, null, null, req);
        res.json({ message: `${commentIds.length} comments ${action}d` });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

// ----- Categories (from posts + post_categories) -----
router.get('/categories', async (req, res) => {
    try {
        const [fromPosts] = await pool.execute(`
            SELECT category as name, COUNT(*) as post_count
            FROM posts
            WHERE category IS NOT NULL AND category != ''
            GROUP BY category
        `);
        let fromTable = [];
        try {
            const [rows] = await pool.execute('SELECT name FROM post_categories');
            fromTable = rows || [];
        } catch (_) { }
        const byName = new Map(fromPosts.map(r => [r.name, { name: r.name, post_count: r.post_count }]));
        fromTable.forEach(r => {
            if (!byName.has(r.name)) byName.set(r.name, { name: r.name, post_count: 0 });
        });
        const categories = Array.from(byName.values()).sort((a, b) => (b.post_count || 0) - (a.post_count || 0));
        res.json({ categories });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

router.get('/categories/posts', async (req, res) => {
    try {
        const category = (req.query.category || '').trim();
        if (!category) return res.status(400).json({ message: 'category required' });
        const [posts] = await pool.execute(`
            SELECT p.id, p.title, p.slug, p.status, p.created_at, u.username as author
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            WHERE p.category = ?
            ORDER BY p.created_at DESC
        `, [category]);
        res.json({ posts });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

router.post('/categories', requirePermission('posts.categories'), adminSettingsWriteLimiter, [
    body('name').trim().notEmpty().withMessage('Name required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
        const name = req.body.name.trim();
        try {
            await pool.execute('INSERT INTO post_categories (name) VALUES (?)', [name]);
        } catch (e) {
            if (isDuplicateKeyError(e)) return res.status(400).json({ message: 'Category already exists' });
            throw e;
        }
        await logAudit(req.user.id, 'category_created', 'category', null, { name }, req);
        res.json({ message: 'Category created', name });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

router.put('/categories/rename', requirePermission('posts.categories'), adminSettingsWriteLimiter, [
    body('oldName').notEmpty(),
    body('newName').notEmpty()
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
        const { oldName, newName } = req.body;
        const [r] = await pool.execute('UPDATE posts SET category = ? WHERE category = ?', [newName, oldName]);
        try {
            await pool.execute('DELETE FROM post_categories WHERE name = ?', [oldName]);
            await pool.execute('INSERT IGNORE INTO post_categories (name) VALUES (?)', [newName]);
        } catch (_) { }
        await logAudit(req.user.id, 'category_renamed', 'posts', null, { oldName, newName, affected: r.affectedRows }, req);
        res.json({ message: 'Category renamed', affected: r.affectedRows });
    } catch (e) {
        res.status(500).json({ message: 'Server error' });
    }
});

// ----- Test Email -----
router.post('/test-email', testEmailLimiter, async (req, res) => {
    try {
        const { sendTestEmail, invalidateEmailCache, getEmailSettings } = require('../config/email');
        invalidateEmailCache();

        const [users] = await pool.execute('SELECT email FROM users WHERE id = ?', [req.user.id]);
        if (users.length === 0) {
            return res.status(400).json({ message: 'Could not find your email address' });
        }

        const destination = users[0].email;

        // Pre-check: are SMTP settings actually configured?
        const emailSettings = await getEmailSettings();
        if (!emailSettings.host || !emailSettings.user) {
            return res.status(400).json({
                message: 'SMTP is not configured. Set EMAIL_HOST and EMAIL_USER in .env, or fill in the SMTP fields above and save first.'
            });
        }

        const success = await sendTestEmail(destination);
        if (success) {
            res.json({ message: `Test email sent to ${destination}` });
        } else {
            res.status(400).json({ message: 'SMTP is not configured. Please fill in the SMTP fields or set values in .env' });
        }
    } catch (error) {
        console.error('Test email error:', error);
        // Return a meaningful error so the admin doesn't have to check server logs
        let hint = 'Failed to send test email.';
        if (error.code === 'ETIMEDOUT' || error.message?.includes('Greeting never received')) {
            hint += ' Connection timed out — check that EMAIL_HOST and EMAIL_PORT are correct and the mail server is reachable.';
        } else if (error.code === 'EAUTH' || error.message?.includes('Invalid login')) {
            hint += ' Authentication failed — check EMAIL_USER and EMAIL_PASS.';
        } else if (error.code === 'ESOCKET' || error.code === 'ECONNREFUSED') {
            hint += ' Could not connect — the mail server refused the connection. Check host/port and whether EMAIL_SECURE matches (port 465 = true, port 587 = false).';
        } else {
            hint += ` Error: ${error.message || 'Unknown'}`;
        }
        res.status(500).json({ message: hint });
    }
});

module.exports = router;