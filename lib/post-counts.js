/**
 * Denormalized reaction_count / comment_count on posts (O(1) reads at scale).
 */
const pool = require('../config/database');
const { isContentDeleted } = require('./user-content-soft-delete');

function isMissingColumnError(err) {
    const msg = String(err.message || err);
    return (
        msg.includes('Unknown column')
        || msg.includes('does not exist')
        || err.code === '42703'
    );
}

async function execIgnoreMissingColumn(sql, params, conn) {
    const runner = conn || pool;
    try {
        await runner.execute(sql, params);
        return true;
    } catch (err) {
        if (isMissingColumnError(err)) return false;
        throw err;
    }
}

function isApprovedFlag(value) {
    return value === true || value === 1 || value === '1';
}

/**
 * Whether a comment row contributes to posts.comment_count.
 * @param {object} row
 */
function commentCountsOnPost(row) {
    if (!row || !isApprovedFlag(row.is_approved)) return false;
    return !isContentDeleted(row);
}

/**
 * @param {number} postId
 * @param {number} delta
 * @param {object} [conn]
 */
async function adjustPostReactionCount(postId, delta, conn) {
    const n = Number(delta);
    if (!postId || !n) return;
    await execIgnoreMissingColumn(
        'UPDATE posts SET reaction_count = GREATEST(0, COALESCE(reaction_count, 0) + ?) WHERE id = ?',
        [n, postId],
        conn
    );
}

/**
 * @param {number} postId
 * @param {number} delta
 * @param {object} [conn]
 */
async function adjustPostCommentCount(postId, delta, conn) {
    const n = Number(delta);
    if (!postId || !n) return;
    await execIgnoreMissingColumn(
        'UPDATE posts SET comment_count = GREATEST(0, COALESCE(comment_count, 0) + ?) WHERE id = ?',
        [n, postId],
        conn
    );
}

/**
 * Reconcile comment_count from source rows (bulk admin / migration).
 * @param {number} postId
 * @param {object} [conn]
 */
async function syncPostCommentCount(postId, conn) {
    if (!postId) return;
    const { COMMENT_COUNT_SQL } = require('./post-aggregates');
    await execIgnoreMissingColumn(
        `UPDATE posts SET comment_count = ${COMMENT_COUNT_SQL.replace(/p\.id/g, '?')} WHERE id = ?`,
        [postId, postId],
        conn
    );
}

/**
 * @param {number} postId
 * @param {object} [conn]
 */
async function syncPostReactionCount(postId, conn) {
    if (!postId) return;
    const { REACTION_COUNT_SQL } = require('./post-aggregates');
    await execIgnoreMissingColumn(
        `UPDATE posts SET reaction_count = ${REACTION_COUNT_SQL.replace(/p\.id/g, '?')} WHERE id = ?`,
        [postId, postId],
        conn
    );
}

/**
 * Backfill denormalized counts for all posts (sorting + admin dashboards).
 * Runs on every boot, so it is one set-based UPDATE that only touches drifted rows
 * rather than two round-trips per post.
 * @returns {Promise<number>} number of posts whose counts were corrected
 */
async function backfillAllPostCounts(conn) {
    const runner = conn || pool;
    const { REACTION_COUNT_SQL, COMMENT_COUNT_SQL } = require('./post-aggregates');
    try {
        const [result] = await runner.execute(
            `UPDATE posts p
             SET reaction_count = ${REACTION_COUNT_SQL},
                 comment_count = ${COMMENT_COUNT_SQL}
             WHERE COALESCE(p.reaction_count, -1) <> ${REACTION_COUNT_SQL}
                OR COALESCE(p.comment_count, -1) <> ${COMMENT_COUNT_SQL}`
        );
        return Number((result && (result.affectedRows ?? result.rowCount)) || 0);
    } catch (err) {
        if (isMissingColumnError(err)) return 0;
        throw err;
    }
}

/**
 * @param {number[]} postIds
 */
async function syncPostCountsForPosts(postIds) {
    const ids = [...new Set((postIds || []).map((id) => Number(id)).filter((id) => id > 0))];
    for (const postId of ids) {
        await syncPostReactionCount(postId);
        await syncPostCommentCount(postId);
    }
}

module.exports = {
    commentCountsOnPost,
    adjustPostReactionCount,
    adjustPostCommentCount,
    syncPostCommentCount,
    syncPostReactionCount,
    syncPostCountsForPosts,
    backfillAllPostCounts,
};
