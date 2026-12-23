/**
 * Batch vote count / user-vote lookups (wall + comments).
 */
const pool = require('../config/database');

/**
 * @param {number[]} messageIds
 * @returns {Promise<Map<number, { up: number, down: number }>>}
 */
async function fetchWallVoteCounts(messageIds) {
    const map = new Map();
    if (!messageIds.length) return map;
    const placeholders = messageIds.map(() => '?').join(',');
    const [rows] = await pool.execute(
        `SELECT wall_message_id AS id, vote_type, COUNT(*) AS cnt
         FROM wall_message_votes
         WHERE wall_message_id IN (${placeholders})
         GROUP BY wall_message_id, vote_type`,
        messageIds
    );
    for (const row of rows) {
        const id = Number(row.id);
        if (!map.has(id)) map.set(id, { up: 0, down: 0 });
        const bucket = map.get(id);
        if (row.vote_type === 'up') bucket.up = Number(row.cnt) || 0;
        else if (row.vote_type === 'down') bucket.down = Number(row.cnt) || 0;
    }
    return map;
}

/**
 * @param {number} userId
 * @param {number[]} messageIds
 * @returns {Promise<Map<number, string>>}
 */
async function fetchWallUserVotes(userId, messageIds) {
    const map = new Map();
    if (!userId || !messageIds.length) return map;
    const placeholders = messageIds.map(() => '?').join(',');
    const [rows] = await pool.execute(
        `SELECT wall_message_id AS id, vote_type
         FROM wall_message_votes
         WHERE user_id = ? AND wall_message_id IN (${placeholders})`,
        [userId, ...messageIds]
    );
    for (const row of rows) {
        map.set(Number(row.id), row.vote_type);
    }
    return map;
}

function applyWallVoteFields(rows, voteCounts, userVotes) {
    for (const row of rows) {
        const id = Number(row.id);
        const counts = voteCounts.get(id) || { up: 0, down: 0 };
        row.upvotes = counts.up;
        row.downvotes = counts.down;
        row.user_vote = userVotes.has(id) ? userVotes.get(id) : null;
    }
}

/**
 * @param {number[]} commentIds
 * @returns {Promise<Map<number, { up: number, down: number }>>}
 */
async function fetchCommentVoteCounts(commentIds) {
    const map = new Map();
    if (!commentIds.length) return map;
    const placeholders = commentIds.map(() => '?').join(',');
    const [rows] = await pool.execute(
        `SELECT comment_id AS id, vote_type, COUNT(*) AS cnt
         FROM comment_votes
         WHERE comment_id IN (${placeholders})
         GROUP BY comment_id, vote_type`,
        commentIds
    );
    for (const row of rows) {
        const id = Number(row.id);
        if (!map.has(id)) map.set(id, { up: 0, down: 0 });
        const bucket = map.get(id);
        if (row.vote_type === 'up') bucket.up = Number(row.cnt) || 0;
        else if (row.vote_type === 'down') bucket.down = Number(row.cnt) || 0;
    }
    return map;
}

function applyCommentVoteFields(rows, voteCounts) {
    for (const row of rows) {
        const id = Number(row.id);
        const counts = voteCounts.get(id) || { up: 0, down: 0 };
        row.upvotes = counts.up;
        row.downvotes = counts.down;
    }
}

module.exports = {
    fetchWallVoteCounts,
    fetchWallUserVotes,
    applyWallVoteFields,
    fetchCommentVoteCounts,
    applyCommentVoteFields,
};
