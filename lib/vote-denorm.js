/**
 * Maintain denormalized vote/reply counters on wall_messages and comments.
 */
const pool = require('../config/database');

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

function voteDelta(fromType, toType) {
    let up = 0;
    let down = 0;
    if (fromType === 'up') up -= 1;
    if (fromType === 'down') down -= 1;
    if (toType === 'up') up += 1;
    if (toType === 'down') down += 1;
    return { up, down };
}

async function adjustWallVoteCounts(messageId, fromType, toType, conn) {
    const { up, down } = voteDelta(fromType, toType);
    if (!up && !down) return;
    await execIgnoreMissingColumn(
        'UPDATE wall_messages SET upvote_count = GREATEST(0, COALESCE(upvote_count, 0) + ?), downvote_count = GREATEST(0, COALESCE(downvote_count, 0) + ?) WHERE id = ?',
        [up, down, messageId],
        conn
    );
}

async function adjustCommentVoteCounts(commentId, fromType, toType, conn) {
    const { up, down } = voteDelta(fromType, toType);
    if (!up && !down) return;
    await execIgnoreMissingColumn(
        'UPDATE comments SET upvote_count = GREATEST(0, COALESCE(upvote_count, 0) + ?), downvote_count = GREATEST(0, COALESCE(downvote_count, 0) + ?) WHERE id = ?',
        [up, down, commentId],
        conn
    );
}

async function incrementWallReplyCount(parentId, conn) {
    if (!parentId) return;
    await execIgnoreMissingColumn(
        'UPDATE wall_messages SET reply_count = COALESCE(reply_count, 0) + 1 WHERE id = ?',
        [parentId],
        conn
    );
}

async function decrementWallReplyCount(parentId, conn) {
    if (!parentId) return;
    await execIgnoreMissingColumn(
        'UPDATE wall_messages SET reply_count = GREATEST(0, COALESCE(reply_count, 0) - 1) WHERE id = ?',
        [parentId],
        conn
    );
}

async function incrementCommentReplyCount(parentId, conn) {
    if (!parentId) return;
    await execIgnoreMissingColumn(
        'UPDATE comments SET reply_count = COALESCE(reply_count, 0) + 1 WHERE id = ?',
        [parentId],
        conn
    );
}

async function decrementCommentReplyCount(parentId, conn) {
    if (!parentId) return;
    await execIgnoreMissingColumn(
        'UPDATE comments SET reply_count = GREATEST(0, COALESCE(reply_count, 0) - 1) WHERE id = ?',
        [parentId],
        conn
    );
}

module.exports = {
    adjustWallVoteCounts,
    adjustCommentVoteCounts,
    incrementWallReplyCount,
    decrementWallReplyCount,
    incrementCommentReplyCount,
    decrementCommentReplyCount,
};
