/**
 * Per-user ignore / block helpers (`user_mutes` table).
 *
 * A row (muter_id -> muted_id) means the muter has ignored that user.
 * Two users are "separated" if EITHER has ignored the other. When separated
 * they cannot interact and do not see each other's content.
 *
 * Staff posting bans use `users.is_muted` + `blockIfMuted` — not this table.
 */

/**
 * Returns a SQL fragment that excludes rows authored by users the viewer is
 * separated from. Safe to concatenate into a WHERE clause. Returns '' when
 * there is no authenticated viewer.
 *
 * @param {string} authorExpr - Trusted column reference (e.g. 'wm.author_id').
 * @param {number} viewerId   - Authenticated viewer's user id.
 */
function mutedFilterSql(authorExpr, viewerId) {
    const id = Number(viewerId);
    if (!Number.isInteger(id) || id <= 0) return '';
    return ` AND NOT EXISTS (
        SELECT 1 FROM user_mutes um
        WHERE (um.muter_id = ${id} AND um.muted_id = ${authorExpr})
           OR (um.muted_id = ${id} AND um.muter_id = ${authorExpr})
    )`;
}

/**
 * True if either user has ignored the other. Used for write-side enforcement.
 * Fails open (returns false) if the table is missing so core interactions are
 * never broken by a mid-migration database.
 */
async function isSeparated(pool, userA, userB) {
    const a = Number(userA);
    const b = Number(userB);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || b <= 0 || a === b) {
        return false;
    }
    try {
        const [rows] = await pool.execute(
            `SELECT 1 FROM user_mutes
             WHERE (muter_id = ? AND muted_id = ?)
                OR (muter_id = ? AND muted_id = ?)
             LIMIT 1`,
            [a, b, b, a]
        );
        return rows.length > 0;
    } catch (_) {
        return false;
    }
}

/**
 * Directional check: has `muterId` ignored `mutedId`?
 */
async function isMuting(pool, muterId, mutedId) {
    const a = Number(muterId);
    const b = Number(mutedId);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || b <= 0) {
        return false;
    }
    try {
        const [rows] = await pool.execute(
            'SELECT 1 FROM user_mutes WHERE muter_id = ? AND muted_id = ? LIMIT 1',
            [a, b]
        );
        return rows.length > 0;
    } catch (_) {
        return false;
    }
}

module.exports = { mutedFilterSql, isSeparated, isMuting };
