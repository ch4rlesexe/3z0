/**
 * Idempotent soft-delete columns for comments and wall_messages.
 * Runs on server startup so moderator/user deletes work without a manual migration.
 */
const { getDriver } = require('./db-dialect');

const POSTGRES_PATCHES = [
    'ALTER TABLE comments ADD COLUMN IF NOT EXISTS deleted_by_user_at TIMESTAMP NULL',
    'ALTER TABLE comments ADD COLUMN IF NOT EXISTS deleted_by_moderator_at TIMESTAMP NULL',
    'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS deleted_by_user_at TIMESTAMP NULL',
    'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS deleted_by_moderator_at TIMESTAMP NULL',
];

const MYSQL_PATCHES = [
    { table: 'comments', column: 'deleted_by_user_at', type: 'TIMESTAMP NULL' },
    { table: 'comments', column: 'deleted_by_moderator_at', type: 'TIMESTAMP NULL' },
    { table: 'wall_messages', column: 'deleted_by_user_at', type: 'TIMESTAMP NULL' },
    { table: 'wall_messages', column: 'deleted_by_moderator_at', type: 'TIMESTAMP NULL' },
];

function isDuplicateColumnError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060;
}

/**
 * @param {(sql: string) => Promise<unknown>} runQuery
 */
async function ensureSoftDeleteSchemaColumns(runQuery) {
    if (getDriver() === 'postgres') {
        for (const sql of POSTGRES_PATCHES) {
            try {
                await runQuery(sql);
            } catch (error) {
                console.warn('ensureSoftDeleteSchemaColumns:', error.message || error);
            }
        }
        return;
    }

    for (const { table, column, type } of MYSQL_PATCHES) {
        try {
            await runQuery(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
        } catch (error) {
            if (isDuplicateColumnError(error)) continue;
            console.warn(`ensureSoftDeleteSchemaColumns ${table}.${column}:`, error.message || error);
        }
    }
}

module.exports = { ensureSoftDeleteSchemaColumns };
