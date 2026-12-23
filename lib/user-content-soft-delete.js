/**
 * Soft-delete for user-removed and staff-removed comments / wall messages.
 * Rows stay for thread structure; clients show a deletion label.
 */

const DELETED_BY_USER_LABEL = 'Deleted by user';
const REMOVED_BY_MODERATOR_LABEL = 'Removed by moderator';

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isContentEffectivelyEmpty(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return true;
    const stripped = raw.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim();
    return stripped === '';
}

/**
 * @param {object} row
 * @returns {boolean}
 */
function contentFieldEmpty(row) {
    if (!row) return false;
    if ('content' in row) return isContentEffectivelyEmpty(row.content);
    if ('message' in row) return isContentEffectivelyEmpty(row.message);
    return false;
}

function hasModeratorDeletion(row) {
    if (!row) return false;
    if (row.deleted_by_moderator === true) return true;
    const at = row.deleted_by_moderator_at;
    return at != null && at !== '';
}

function hasUserDeletion(row) {
    if (!row) return false;
    if (row.deleted_by_user === true) return true;
    const at = row.deleted_by_user_at;
    return at != null && at !== '';
}

/** @deprecated Use isContentDeleted */
function isDeletedByUser(row) {
    return isContentDeleted(row);
}

function isContentDeleted(row) {
    if (!row) return false;
    if (hasModeratorDeletion(row) || hasUserDeletion(row)) return true;
    return row.id != null && contentFieldEmpty(row);
}

/**
 * @param {object} row
 * @returns {string}
 */
function getDeletionLabel(row) {
    if (!row) return DELETED_BY_USER_LABEL;
    if (row.deletion_label) return String(row.deletion_label);
    if (hasModeratorDeletion(row)) return REMOVED_BY_MODERATOR_LABEL;
    return DELETED_BY_USER_LABEL;
}

/**
 * Normalize a comment or wall row for API responses.
 * @param {object} row
 * @returns {object}
 */
function normalizeUserContentRow(row) {
    if (!row) return row;
    const base = { ...row };
    const byModerator = hasModeratorDeletion(base);
    const byUser = hasUserDeletion(base);
    const legacyUser = !byModerator && !byUser && base.id != null && contentFieldEmpty(base);

    if (!byModerator && !byUser && !legacyUser) {
        return base;
    }

    const out = { ...base };
    if ('content' in out) out.content = '';
    if ('message' in out) out.message = '';
    out.deleted_by_moderator = byModerator;
    out.deleted_by_user = byModerator ? false : true;
    out.deletion_label = getDeletionLabel(out);
    return out;
}

/** @deprecated Use normalizeUserContentRow */
function maskDeletedContentForApi(row) {
    return normalizeUserContentRow(row);
}

/**
 * @param {import('../config/database')} pool
 * @param {'comments' | 'wall_messages'} table
 * @param {number|string} id
 */
async function softDeleteByUser(pool, table, id) {
    const contentCol = table === 'comments' ? 'content' : 'message';
    await pool.execute(
        `UPDATE ${table} SET ${contentCol} = '', deleted_by_user_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [id]
    );
}

/**
 * @param {import('../config/database')} pool
 * @param {'comments' | 'wall_messages'} table
 * @param {number|string} id
 */
async function softDeleteByModerator(pool, table, id) {
    const contentCol = table === 'comments' ? 'content' : 'message';
    await pool.execute(
        `UPDATE ${table} SET ${contentCol} = '', deleted_by_moderator_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [id]
    );
}

module.exports = {
    DELETED_BY_USER_LABEL,
    REMOVED_BY_MODERATOR_LABEL,
    isContentEffectivelyEmpty,
    contentFieldEmpty,
    hasModeratorDeletion,
    hasUserDeletion,
    isDeletedByUser,
    isContentDeleted,
    getDeletionLabel,
    normalizeUserContentRow,
    maskDeletedContentForApi,
    softDeleteByUser,
    softDeleteByModerator
};
