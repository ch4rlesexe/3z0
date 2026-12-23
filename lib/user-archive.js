/**
 * Archive user accounts: hide public profiles and release usernames for reuse.
 * Archived rows keep historical data; username moves to a reserved `_arch_{id}` slot.
 */
const { userHasAdminAccess } = require('./permissions');

function archivedUsernameSlot(userId) {
    return `_arch_${userId}`;
}

function isArchivedUsernameSlot(username) {
    return /^_arch_\d+$/i.test(String(username || '').trim());
}

/**
 * @param {import('../config/database')} pool
 */
async function archiveUserAccount(pool, userId) {
    const [rows] = await pool.execute(
        'SELECT id, username, is_archived, is_admin FROM users WHERE id = ?',
        [userId]
    );
    if (!rows.length) {
        const err = new Error('USER_NOT_FOUND');
        err.code = 'USER_NOT_FOUND';
        throw err;
    }
    const user = rows[0];
    if (user.is_archived === true || Number(user.is_archived) === 1) {
        return { already: true, username: user.username };
    }
    if (await userHasAdminAccess(userId)) {
        const err = new Error('CANNOT_ARCHIVE_ADMIN');
        err.code = 'CANNOT_ARCHIVE_ADMIN';
        throw err;
    }

    const slot = archivedUsernameSlot(userId);
    await pool.execute(
        `UPDATE users SET
            archived_username = username,
            username = ?,
            is_archived = 1,
            is_deactivated = 1,
            account_status = 'archived',
            archived_at = NOW(),
            updated_at = NOW(),
            token_version = COALESCE(token_version, 0) + 1
         WHERE id = ?`,
        [slot, userId]
    );

    return {
        username: slot,
        archived_username: user.username,
        released_username: user.username
    };
}

/**
 * @param {import('../config/database')} pool
 */
async function unarchiveUserAccount(pool, userId) {
    const [rows] = await pool.execute(
        'SELECT id, username, archived_username, is_archived FROM users WHERE id = ?',
        [userId]
    );
    if (!rows.length) {
        const err = new Error('USER_NOT_FOUND');
        err.code = 'USER_NOT_FOUND';
        throw err;
    }
    const user = rows[0];
    if (!(user.is_archived === true || Number(user.is_archived) === 1)) {
        return { already: true, username: user.username };
    }

    const restore = String(user.archived_username || '').trim();
    if (!restore) {
        const err = new Error('NO_ARCHIVED_USERNAME');
        err.code = 'NO_ARCHIVED_USERNAME';
        throw err;
    }

    const taken = await isActiveUsernameTaken(pool, restore, userId);
    if (taken) {
        const err = new Error('USERNAME_TAKEN');
        err.code = 'USERNAME_TAKEN';
        throw err;
    }

    await pool.execute(
        `UPDATE users SET
            username = ?,
            archived_username = NULL,
            is_archived = 0,
            is_deactivated = 0,
            account_status = 'active',
            archived_at = NULL,
            updated_at = NOW()
         WHERE id = ?`,
        [restore, userId]
    );

    return { username: restore };
}

/**
 * Username available for registration / profile URLs (archived accounts use `_arch_{id}` slots).
 * @param {import('../config/database')} pool
 */
async function isActiveUsernameTaken(pool, username, excludeUserId = null) {
    const normalized = String(username || '').trim().toLowerCase();
    let sql = 'SELECT id FROM users WHERE LOWER(username) = ? AND COALESCE(is_archived, 0) = 0';
    const params = [normalized];
    if (excludeUserId != null) {
        sql += ' AND id != ?';
        params.push(excludeUserId);
    }
    const [rows] = await pool.execute(sql, params);
    return rows.length > 0;
}

function userIsArchived(userRow) {
    if (!userRow) return false;
    return userRow.is_archived === true || Number(userRow.is_archived) === 1;
}

module.exports = {
    archivedUsernameSlot,
    isArchivedUsernameSlot,
    archiveUserAccount,
    unarchiveUserAccount,
    isActiveUsernameTaken,
    userIsArchived,
};
