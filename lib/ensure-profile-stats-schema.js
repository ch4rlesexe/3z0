/**
 * Idempotent denormalized profile stat columns on users.
 */
const { getDriver } = require('./db-dialect');

const POSTGRES_PATCHES = [
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS posts_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS wall_messages_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS followers_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS following_count INTEGER NOT NULL DEFAULT 0',
];

const MYSQL_PATCHES = [
    { column: 'posts_count', type: 'INT NOT NULL DEFAULT 0' },
    { column: 'wall_messages_count', type: 'INT NOT NULL DEFAULT 0' },
    { column: 'followers_count', type: 'INT NOT NULL DEFAULT 0' },
    { column: 'following_count', type: 'INT NOT NULL DEFAULT 0' },
];

function isDuplicateColumnError(error) {
    return error && (error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060);
}

async function ensureProfileStatsSchemaColumns(runQuery) {
    if (getDriver() === 'postgres') {
        for (const sql of POSTGRES_PATCHES) {
            try {
                await runQuery(sql);
            } catch (error) {
                console.warn('ensureProfileStatsSchemaColumns:', error.message || error);
            }
        }
        return;
    }
    for (const { column, type } of MYSQL_PATCHES) {
        try {
            await runQuery(`ALTER TABLE users ADD COLUMN ${column} ${type}`);
        } catch (error) {
            if (isDuplicateColumnError(error)) continue;
            console.warn(`ensureProfileStatsSchemaColumns users.${column}:`, error.message || error);
        }
    }
}

module.exports = { ensureProfileStatsSchemaColumns };
