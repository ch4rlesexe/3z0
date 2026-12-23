/**
 * Post view deduplication and view_count updates (one view per IP per post per day).
 */
const crypto = require('crypto');
const pool = require('../config/database');
const { getDriver } = require('./db-dialect');
const { isDuplicateKeyError } = require('./db-dialect');

function getViewerKey(req) {
    const clientIp = req.ip || req.socket?.remoteAddress || '0.0.0.0';
    const salt = (process.env.VIEW_SALT || '').trim();
    // SEC-004: Defense-in-depth — never use a predictable fallback in production.
    // server.js blocks startup with the hardcoded salt, but a worker or test
    // process could bypass that guard.
    if (!salt && process.env.NODE_ENV === 'production') {
        throw new Error('VIEW_SALT must be set in production');
    }
    return crypto
        .createHash('sha256')
        .update(clientIp + (salt || '3z0-view-dedup'))
        .digest('hex')
        .slice(0, 32);
}

/** mysql2 / pg wrapper both expose INSERT results as { affectedRows, insertId }. */
function insertCountedAsNew(result) {
    return !!(result && Number(result.affectedRows) === 1);
}

/**
 * @returns {Promise<number|null>} Current view_count after optional increment, or null on error.
 */
async function recordPostViewIfNew(viewerKey, postId) {
    const isPg = getDriver() === 'postgres';
    let counted = false;

    try {
        if (isPg) {
            // RETURNING is required so the pg wrapper can report affectedRows correctly
            // when DO NOTHING wins (rowCount 0) vs a real insert (rowCount 1).
            const insertSql = `
                INSERT INTO post_view_dedup (ip_hash, post_id, view_date, viewed_at)
                VALUES (?, ?, CURRENT_DATE, NOW())
                ON CONFLICT (post_id, ip_hash, view_date) DO NOTHING
                RETURNING id
            `;
            const [result] = await pool.execute(insertSql, [viewerKey, postId]);
            counted = insertCountedAsNew(result);
        } else {
            const [result] = await pool.execute(
                `INSERT INTO post_view_dedup (ip_hash, post_id, view_date, viewed_at)
                 VALUES (?, ?, CURDATE(), NOW())
                 ON DUPLICATE KEY UPDATE view_date = view_date`,
                [viewerKey, postId]
            );
            counted = insertCountedAsNew(result);
        }
    } catch (err) {
        if (isMissingViewDateColumn(err) || isMissingConflictTarget(err)) {
            return recordPostViewLegacy(viewerKey, postId);
        }
        if (!isDuplicateKeyError(err)) {
            throw err;
        }
    }

    if (counted) {
        await pool.execute('UPDATE posts SET view_count = view_count + 1 WHERE id = ?', [postId]);
    }

    const [rows] = await pool.execute('SELECT view_count FROM posts WHERE id = ?', [postId]);
    return rows[0] ? Number(rows[0].view_count) : null;
}

function isMissingViewDateColumn(err) {
    const msg = String(err.message || err);
    return msg.includes('view_date') && (msg.includes('Unknown column') || msg.includes('does not exist'));
}

/** Postgres: ON CONFLICT columns don't match an existing unique index yet. */
function isMissingConflictTarget(err) {
    if (!err) return false;
    if (err.code === '42P10') return true;
    const msg = String(err.message || err).toLowerCase();
    return msg.includes('no unique or exclusion constraint matching the on conflict specification');
}

/** Fallback when view_date column / unique key not migrated yet. */
async function recordPostViewLegacy(viewerKey, postId) {
    const [existing] = await pool.execute(
        `SELECT 1 FROM post_view_dedup WHERE ip_hash = ? AND post_id = ? AND viewed_at > NOW() - INTERVAL 24 HOUR LIMIT 1`,
        [viewerKey, postId]
    );
    if (existing.length > 0) {
        const [rows] = await pool.execute('SELECT view_count FROM posts WHERE id = ?', [postId]);
        return rows[0] ? Number(rows[0].view_count) : null;
    }
    try {
        await pool.execute(
            `INSERT INTO post_view_dedup (ip_hash, post_id, viewed_at) VALUES (?, ?, NOW())`,
            [viewerKey, postId]
        );
        await pool.execute('UPDATE posts SET view_count = view_count + 1 WHERE id = ?', [postId]);
    } catch (err) {
        if (!isDuplicateKeyError(err)) throw err;
    }
    const [rows] = await pool.execute('SELECT view_count FROM posts WHERE id = ?', [postId]);
    return rows[0] ? Number(rows[0].view_count) : null;
}

module.exports = {
    getViewerKey,
    recordPostViewIfNew,
    insertCountedAsNew,
};
