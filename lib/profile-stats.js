/**
 * Denormalized profile counters on users (followers, posts, wall messages).
 */
const pool = require('../config/database');

function isMissingColumnError(err) {
    const msg = String(err.message || err);
    return msg.includes('Unknown column') || msg.includes('does not exist') || err.code === '42703';
}

async function execIgnoreMissing(sql, params) {
    try {
        await pool.execute(sql, params);
        return true;
    } catch (err) {
        if (isMissingColumnError(err)) return false;
        throw err;
    }
}

async function adjustUserStat(userId, column, delta) {
    const n = Number(delta);
    if (!userId || !n || !column) return;
    const allowed = ['posts_count', 'wall_messages_count', 'followers_count', 'following_count'];
    if (!allowed.includes(column)) return;
    await execIgnoreMissing(
        `UPDATE users SET ${column} = GREATEST(0, COALESCE(${column}, 0) + ?) WHERE id = ?`,
        [n, userId]
    );
}

async function syncUserProfileStats(userId) {
    if (!userId) return;
    await execIgnoreMissing(
        `UPDATE users SET
            posts_count = (SELECT COUNT(*) FROM posts WHERE author_id = ? AND status = 'published'),
            wall_messages_count = (SELECT COUNT(*) FROM wall_messages WHERE user_id = ?
                AND deleted_by_user_at IS NULL AND deleted_by_moderator_at IS NULL),
            followers_count = (SELECT COUNT(*) FROM follows WHERE following_id = ?),
            following_count = (SELECT COUNT(*) FROM follows WHERE follower_id = ?)
         WHERE id = ?`,
        [userId, userId, userId, userId, userId]
    );
}

async function applyPostPublishDelta(authorId, oldStatus, newStatus) {
    if (!authorId || !newStatus) return;
    const was = oldStatus === 'published';
    const now = newStatus === 'published';
    if (!was && now) await adjustUserStat(authorId, 'posts_count', 1);
    else if (was && !now) await adjustUserStat(authorId, 'posts_count', -1);
}

module.exports = {
    adjustUserStat,
    syncUserProfileStats,
    applyPostPublishDelta,
};
