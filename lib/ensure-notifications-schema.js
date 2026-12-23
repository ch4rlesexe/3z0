/**
 * Idempotent notifications column patches.
 * Safe to run on every startup.
 */
const { getDriver } = require('./db-dialect');

const POSTGRES_PATCHES = [
    'ALTER TABLE notifications ADD COLUMN IF NOT EXISTS related_post_id INT NULL',
    'CREATE INDEX IF NOT EXISTS idx_notifications_related_post ON notifications (related_post_id)',
];

const MYSQL_PATCHES = [
    'ALTER TABLE notifications ADD COLUMN related_post_id INT NULL',
    'CREATE INDEX idx_notifications_related_post ON notifications (related_post_id)',
];

function isDuplicateColumnError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060;
}

function isDuplicateIndexError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_KEYNAME' || error.errno === 1061;
}

/**
 * @param {(sql: string) => Promise<unknown>} runQuery
 */
async function ensureNotificationsSchemaColumns(runQuery) {
    const patches = getDriver() === 'postgres' ? POSTGRES_PATCHES : MYSQL_PATCHES;

    for (const sql of patches) {
        try {
            await runQuery(sql);
        } catch (error) {
            if (getDriver() !== 'postgres') {
                if (isDuplicateColumnError(error) || isDuplicateIndexError(error)) continue;
            }
            console.warn('ensureNotificationsSchemaColumns:', error.message || error);
        }
    }
}

module.exports = { ensureNotificationsSchemaColumns };
