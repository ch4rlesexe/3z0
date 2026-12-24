/**
 * The only writers of a user's ban state.
 *
 * `is_banned` / `is_deactivated` / `is_archived` and their expiry dates are the
 * source of truth; `account_status` is always derived from them. Writing it by
 * hand is how an unbanned account used to stay locked out.
 */
const pool = require('../config/database');
const { bumpAndInvalidateUserSessions, invalidateUserSessions } = require('./session-invalidate');

const DERIVED_ACCOUNT_STATUS = `CASE
    WHEN COALESCE(is_archived, 0) = 1 THEN 'archived'
    WHEN COALESCE(is_banned, 0) = 1 AND ban_expires_at IS NOT NULL THEN 'temporarily_banned'
    WHEN COALESCE(is_banned, 0) = 1 THEN 'banned'
    WHEN COALESCE(is_deactivated, 0) = 1 THEN 'deactivated'
    ELSE 'active'
END`;

/** Bring `account_status` back in line with the flags. */
async function syncAccountStatus(userId, db = pool) {
    await db.execute(`UPDATE users SET account_status = ${DERIVED_ACCOUNT_STATUS} WHERE id = ?`, [userId]);
}

/**
 * @param {number|string} userId
 * @param {{ reason?: string|null, expiresAt?: Date|null }} [options] no `expiresAt` means permanent
 * @returns {Promise<boolean>} false when the user does not exist
 */
async function applyBan(userId, { reason = null, expiresAt = null } = {}) {
    const [result] = await pool.execute(
        'UPDATE users SET is_banned = 1, ban_reason = ?, ban_expires_at = ? WHERE id = ?',
        [reason || null, expiresAt || null, userId]
    );
    if (!result.affectedRows) return false;
    await syncAccountStatus(userId);
    await bumpAndInvalidateUserSessions(userId);
    return true;
}

/** Lift a ban however it was applied. @returns {Promise<boolean>} false when the user does not exist */
async function liftBan(userId) {
    const [result] = await pool.execute(
        'UPDATE users SET is_banned = 0, ban_reason = NULL, ban_expires_at = NULL WHERE id = ?',
        [userId]
    );
    if (!result.affectedRows) return false;
    await syncAccountStatus(userId);
    invalidateUserSessions(userId);
    return true;
}

/**
 * Clear temporary bans and deactivations whose end date has passed. Sign-in
 * already ignores them (see account-status.js); this makes the stored state,
 * public listings and the admin panel agree.
 *
 * @param {{ userId?: number|string, limit?: number }} [options] restrict to one user
 * @returns {Promise<number>} how many accounts changed
 */
async function liftExpiredRestrictions({ userId, limit = 500 } = {}) {
    const now = new Date();
    const onlyUser = userId ? ' AND id = ?' : '';
    const safeLimit = Math.max(1, Math.min(1000, Math.trunc(limit)));
    const [rows] = await pool.execute(
        `SELECT id FROM users
         WHERE ((is_banned = 1 AND ban_expires_at IS NOT NULL AND ban_expires_at <= ?)
             OR (is_deactivated = 1 AND COALESCE(is_archived, 0) = 0
                 AND deactivation_expires_at IS NOT NULL AND deactivation_expires_at <= ?))${onlyUser}
         LIMIT ${safeLimit}`,
        userId ? [now, now, userId] : [now, now]
    );

    let changed = 0;
    for (const { id } of rows) {
        // Repeat the date condition: a ban extended since the SELECT must stay.
        const [unbanned] = await pool.execute(
            `UPDATE users SET is_banned = 0, ban_reason = NULL, ban_expires_at = NULL
             WHERE id = ? AND is_banned = 1 AND ban_expires_at IS NOT NULL AND ban_expires_at <= ?`,
            [id, now]
        );
        const [reactivated] = await pool.execute(
            `UPDATE users SET is_deactivated = 0, deactivation_reason = NULL, deactivation_expires_at = NULL
             WHERE id = ? AND is_deactivated = 1 AND COALESCE(is_archived, 0) = 0
               AND deactivation_expires_at IS NOT NULL AND deactivation_expires_at <= ?`,
            [id, now]
        );
        if (!unbanned.affectedRows && !reactivated.affectedRows) continue;
        await syncAccountStatus(id);
        invalidateUserSessions(id);
        changed += 1;
    }
    return changed;
}

/**
 * Accounts whose ban was lifted before account_status was derived kept
 * `account_status = 'banned'` with `is_banned = 0`: active in the admin panel,
 * refused at sign-in. The flag is what staff saw and changed, so it wins.
 */
async function repairStaleBanStatuses() {
    const [result] = await pool.execute(
        `UPDATE users SET account_status = ${DERIVED_ACCOUNT_STATUS}
         WHERE COALESCE(is_banned, 0) = 0 AND account_status IN ('banned', 'temporarily_banned')`
    );
    return Number(result.affectedRows) || 0;
}

module.exports = {
    repairStaleBanStatuses,
    syncAccountStatus,
    applyBan,
    liftBan,
    liftExpiredRestrictions,
};
