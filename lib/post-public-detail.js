/**
 * Shared loader for public post detail responses (comments, reactions, related, coauthors, views).
 */
const pool = require('../config/database');
const { getViewerKey, recordPostViewIfNew } = require('./post-views');
const { normalizeUploadUrl } = require('./safe-url');
const { POST_COUNT_JOINS, POST_COUNT_SELECT } = require('./post-aggregates');
const { contentToPlainText, preparePostContentForDisplay } = require('./quill-content');
const { readMinutes } = require('./post-list');
const { mutedFilterSql } = require('./user-mutes');
const { normalizeUserContentRow } = require('./user-content-soft-delete');

function parsePostTags(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw.filter(Boolean).map((t) => String(t).trim().toLowerCase()).filter(Boolean);
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) return parsed.filter(Boolean).map((t) => String(t).trim().toLowerCase()).filter(Boolean);
        } catch (_) {
            return raw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
        }
    }
    return [];
}

/**
 * Related posts: same category first, then tag overlap, then recent fill.
 */
async function fetchRelatedPosts(post, limit = 3) {
    if (!post || !post.id) return [];
    const max = Math.min(Math.max(Number(limit) || 3, 1), 6);
    const publishWhere = "(status = 'published' OR (status = 'scheduled' AND published_at <= NOW()))";
    const picked = [];
    const seen = new Set([Number(post.id)]);

    const [categoryRows] = await pool.execute(
        `SELECT id, title, slug, excerpt, featured_image, published_at, category, tags
         FROM posts
         WHERE ${publishWhere} AND category = ? AND id != ?
         ORDER BY published_at DESC
         LIMIT ?`,
        [post.category || 'General', post.id, max]
    );
    for (const row of categoryRows || []) {
        const id = Number(row.id);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        picked.push(row);
    }

    if (picked.length < max) {
        const tags = parsePostTags(post.tags);
        const [candidates] = await pool.execute(
            `SELECT id, title, slug, excerpt, featured_image, published_at, category, tags
             FROM posts
             WHERE ${publishWhere} AND id != ?
             ORDER BY published_at DESC
             LIMIT 40`,
            [post.id]
        );
        const scored = (candidates || [])
            .filter((row) => !seen.has(Number(row.id)))
            .map((row) => {
                const rowTags = parsePostTags(row.tags);
                const overlap = tags.length
                    ? rowTags.filter((t) => tags.includes(t)).length
                    : 0;
                const sameCategory = row.category && post.category && row.category === post.category ? 1 : 0;
                return { row, score: overlap * 3 + sameCategory };
            })
            .filter((item) => item.score > 0 || tags.length === 0)
            .sort((a, b) => b.score - a.score || new Date(b.row.published_at) - new Date(a.row.published_at));

        for (const item of scored) {
            if (picked.length >= max) break;
            const id = Number(item.row.id);
            if (seen.has(id)) continue;
            seen.add(id);
            picked.push(item.row);
        }
    }

    if (picked.length < max) {
        const exclude = [...seen];
        const placeholders = exclude.map(() => '?').join(',');
        const [fill] = await pool.execute(
            `SELECT id, title, slug, excerpt, featured_image, published_at, category, tags
             FROM posts
             WHERE ${publishWhere} AND id NOT IN (${placeholders})
             ORDER BY published_at DESC
             LIMIT ?`,
            [...exclude, max - picked.length]
        );
        for (const row of fill || []) {
            const id = Number(row.id);
            if (!id || seen.has(id)) continue;
            seen.add(id);
            picked.push(row);
        }
    }

    return picked.slice(0, max).map((row) => {
        if (row.featured_image) {
            row.featured_image = normalizeUploadUrl(row.featured_image) || row.featured_image;
        }
        return row;
    });
}

async function attachPostPublicExtras(post, req, { recordView = true } = {}) {
    if (post && post.featured_image) {
        post.featured_image = normalizeUploadUrl(post.featured_image) || post.featured_image;
    }
    if (recordView) {
        try {
            const viewCount = await recordPostViewIfNew(getViewerKey(req), post.id);
            if (viewCount != null) post.view_count = viewCount;
        } catch (err) {
            console.error('View dedup error:', err);
        }
    }

    const userId = req.user && req.user.id;
    const tasks = [
        fetchRelatedPosts(post, 3),
        pool.execute(
            `SELECT u.id, u.username, u.display_name
             FROM post_coauthors pc
             JOIN users u ON pc.user_id = u.id
             WHERE pc.post_id = ? AND pc.status = 'accepted'`,
            [post.id]
        ),
    ];
    if (userId) {
        tasks.push(
            pool.execute(
                'SELECT reaction_type FROM reactions WHERE user_id = ? AND post_id = ?',
                [userId, post.id]
            )
        );
    }

    const results = await Promise.all(tasks);
    const relatedPosts = results[0];
    const coauthorData = results[1][0];
    const userReactions = userId
        ? results[2][0].map((reaction) => reaction.reaction_type)
        : [];

    post.user_reactions = userReactions;
    post.related_posts = relatedPosts;
    post.coauthors = coauthorData;
    return post;
}

/**
 * Attach accepted co-authors to one or many post list rows (batch query).
 */
async function attachCoauthorsToPosts(posts) {
    if (!Array.isArray(posts) || posts.length === 0) return posts;
    const ids = [...new Set(posts.map((p) => Number(p.id)).filter(Boolean))];
    if (ids.length === 0) return posts;

    const placeholders = ids.map(() => '?').join(',');
    const [rows] = await pool.execute(
        `SELECT c.post_id, u.id, u.username, u.display_name
         FROM post_coauthors c
         JOIN users u ON c.user_id = u.id
         WHERE c.post_id IN (${placeholders}) AND c.status = 'accepted'
         ORDER BY c.post_id ASC, u.username ASC`,
        ids
    );

    const byPost = new Map();
    for (const row of rows || []) {
        const postId = Number(row.post_id);
        if (!byPost.has(postId)) byPost.set(postId, []);
        byPost.get(postId).push({
            id: row.id,
            username: row.username,
            display_name: row.display_name,
        });
    }

    posts.forEach((post) => {
        post.coauthors = byPost.get(Number(post.id)) || [];
    });
    return posts;
}

/**
 * Fetch a single post row with aggregate counts (for public detail routes).
 */
async function fetchPostWithCounts(whereClause, params) {
    const [posts] = await pool.execute(
        `SELECT p.*,
            u.username AS author_username,
            u.display_name AS author_display_name,
            u.first_name AS author_first_name,
            u.last_name AS author_last_name,
            u.bio AS author_bio,
            u.profile_picture AS author_avatar,
            ${POST_COUNT_SELECT}
         FROM posts p
         LEFT JOIN users u ON p.author_id = u.id
         ${POST_COUNT_JOINS}
         ${whereClause}`,
        params
    );
    return posts[0] || null;
}

async function loadRelatedPostsAndCoauthors(post) {
    const [related_posts, coauthorRes] = await Promise.all([
        fetchRelatedPosts(post, 3),
        pool.execute(
            `SELECT u.id, u.username, u.display_name
             FROM post_coauthors pc
             JOIN users u ON pc.user_id = u.id
             WHERE pc.post_id = ? AND pc.status = 'accepted'`,
            [post.id]
        ),
    ]);
    return {
        related_posts,
        coauthors: coauthorRes[0],
    };
}

/**
 * Cacheable post detail bundle (no per-viewer fields).
 */
async function loadPostDetailBundle(whereClause, params) {
    const post = await fetchPostWithCounts(whereClause, params);
    if (!post) return null;
    if (post.featured_image) {
        post.featured_image = normalizeUploadUrl(post.featured_image) || post.featured_image;
    }
    const extras = await loadRelatedPostsAndCoauthors(post);
    post.related_posts = extras.related_posts;
    post.coauthors = extras.coauthors;
    post.user_reactions = [];
    post.read_minutes = readMinutes(contentToPlainText(post.content)); // the same number as on the post's card
    post.content = preparePostContentForDisplay(post.content);
    return post;
}

async function recordPostViewForRequest(post, req) {
    try {
        const viewCount = await recordPostViewIfNew(getViewerKey(req), post.id);
        if (viewCount != null) post.view_count = viewCount;
    } catch (err) {
        console.error('View dedup error:', err);
    }
}

async function attachUserReactionsToPost(post, userId) {
    if (!userId || !post) {
        post.user_reactions = [];
        return post;
    }
    const [rows] = await pool.execute(
        'SELECT reaction_type FROM reactions WHERE user_id = ? AND post_id = ?',
        [userId, post.id]
    );
    post.user_reactions = rows.map((r) => r.reaction_type);
    return post;
}

async function attachUserReactionsToPosts(posts, userId) {
    if (!userId || !Array.isArray(posts) || posts.length === 0) return posts;
    const postIds = posts.map((p) => p.id);
    const [reactions] = await pool.execute(
        `SELECT post_id, reaction_type
         FROM reactions
         WHERE user_id = ? AND post_id IN (${postIds.map(() => '?').join(',')})`,
        [userId, ...postIds]
    );
    const byPost = {};
    reactions.forEach((reaction) => {
        if (!byPost[reaction.post_id]) byPost[reaction.post_id] = [];
        byPost[reaction.post_id].push(reaction.reaction_type);
    });
    posts.forEach((post) => {
        post.user_reactions = byPost[post.id] || [];
    });
    return posts;
}

async function enrichPostDetailLive(post, req) {
    const live = { ...post };
    if (live.featured_image) {
        live.featured_image = normalizeUploadUrl(live.featured_image) || live.featured_image;
    }
    await recordPostViewForRequest(live, req);
    if (req.user && req.user.id) {
        await attachUserReactionsToPost(live, req.user.id);
    } else {
        live.user_reactions = [];
    }
    return live;
}

function guestCommentsOrderClause(sort) {
    switch (sort) {
        case 'newest':
            return 'c.created_at DESC';
        case 'replies':
            return 'COALESCE(c.reply_count, 0) DESC, c.created_at DESC';
        case 'top_voted':
            return '(COALESCE(c.upvote_count, 0) - COALESCE(c.downvote_count, 0)) DESC, c.created_at DESC';
        case 'most_upvoted':
            return 'COALESCE(c.upvote_count, 0) DESC, c.created_at DESC';
        case 'most_downvoted':
            return 'COALESCE(c.downvote_count, 0) DESC, c.created_at DESC';
        default:
            return 'c.created_at ASC';
    }
}

async function loadGuestCommentsPage(postId, sort, limit, offset) {
    const orderClause = guestCommentsOrderClause(sort);
    const baseWhere = 'c.post_id = ? AND c.is_approved = TRUE AND c.is_hidden = FALSE AND (c.parent_id IS NULL OR c.parent_id = 0)'
        + mutedFilterSql('c.user_id', null);

    const [totalResult] = await pool.execute(
        `SELECT COUNT(*) as total FROM comments c WHERE ${baseWhere}`,
        [postId]
    );
    const total = Number(totalResult[0]?.total ?? 0);

    const [topLevel] = await pool.execute(
        `SELECT c.*, u.username, u.first_name, u.last_name, u.profile_picture as avatar,
            COALESCE(c.upvote_count, 0) AS upvotes,
            COALESCE(c.downvote_count, 0) AS downvotes
         FROM comments c
         LEFT JOIN users u ON c.user_id = u.id
         WHERE ${baseWhere}
         ORDER BY ${orderClause}
         LIMIT ? OFFSET ?`,
        [postId, limit, offset]
    );

    if (topLevel.length === 0) {
        return { comments: [], total, hasMore: offset + limit < total };
    }

    const topLevelIds = topLevel.map((c) => c.id);
    const placeholders = topLevelIds.map(() => '?').join(',');
    const replyWhere = `c.parent_id IN (${placeholders}) AND c.is_approved = TRUE AND c.is_hidden = FALSE`
        + mutedFilterSql('c.user_id', null);
    const [replies] = await pool.execute(
        `SELECT c.*, u.username, u.first_name, u.last_name, u.profile_picture as avatar,
            COALESCE(c.upvote_count, 0) AS upvotes,
            COALESCE(c.downvote_count, 0) AS downvotes
         FROM comments c
         LEFT JOIN users u ON c.user_id = u.id
         WHERE ${replyWhere}
         ORDER BY c.parent_id, c.created_at ASC`,
        topLevelIds
    );

    const repliesByParent = {};
    replies.forEach((r) => {
        if (!repliesByParent[r.parent_id]) repliesByParent[r.parent_id] = [];
        repliesByParent[r.parent_id].push(r);
    });

    const comments = [];
    topLevel.forEach((t) => {
        const top = normalizeUserContentRow({ ...t, user_vote: null });
        comments.push(top);
        (repliesByParent[t.id] || []).forEach((r) => {
            comments.push(normalizeUserContentRow({ ...r, user_vote: null }));
        });
    });

    return { comments, total, hasMore: offset + limit < total };
}

module.exports = {
    attachPostPublicExtras,
    attachCoauthorsToPosts,
    fetchPostWithCounts,
    fetchRelatedPosts,
    loadPostDetailBundle,
    enrichPostDetailLive,
    recordPostViewForRequest,
    attachUserReactionsToPosts,
    loadGuestCommentsPage,
    POST_COUNT_JOINS,
    POST_COUNT_SELECT,
};
