/**
 * Idempotent denormalized post count columns.
 */
const { getDriver } = require('./db-dialect');

const POSTGRES_PATCHES = [
    'ALTER TABLE posts ADD COLUMN IF NOT EXISTS reaction_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE posts ADD COLUMN IF NOT EXISTS comment_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE posts ADD COLUMN IF NOT EXISTS comments_locked SMALLINT NOT NULL DEFAULT 0',
    'ALTER TABLE posts ADD COLUMN IF NOT EXISTS staff_disabled SMALLINT NOT NULL DEFAULT 0',
    'ALTER TABLE posts ADD COLUMN IF NOT EXISTS status_before_disable VARCHAR(20) NULL',
    'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS upvote_count INT NOT NULL DEFAULT 0',
    'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS downvote_count INT NOT NULL DEFAULT 0',
    'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS reply_count INT NOT NULL DEFAULT 0',
    'ALTER TABLE comments ADD COLUMN IF NOT EXISTS upvote_count INT NOT NULL DEFAULT 0',
    'ALTER TABLE comments ADD COLUMN IF NOT EXISTS downvote_count INT NOT NULL DEFAULT 0',
    'ALTER TABLE comments ADD COLUMN IF NOT EXISTS reply_count INT NOT NULL DEFAULT 0',
];

const MYSQL_PATCHES = [
    { table: 'posts', column: 'reaction_count', type: 'INT NOT NULL DEFAULT 0' },
    { table: 'posts', column: 'comment_count', type: 'INT NOT NULL DEFAULT 0' },
    { table: 'posts', column: 'comments_locked', type: 'BOOLEAN DEFAULT FALSE' },
    { table: 'posts', column: 'staff_disabled', type: 'TINYINT(1) NOT NULL DEFAULT 0' },
    { table: 'posts', column: 'status_before_disable', type: 'VARCHAR(20) NULL' },
    { table: 'wall_messages', column: 'upvote_count', type: 'INT NOT NULL DEFAULT 0' },
    { table: 'wall_messages', column: 'downvote_count', type: 'INT NOT NULL DEFAULT 0' },
    { table: 'wall_messages', column: 'reply_count', type: 'INT NOT NULL DEFAULT 0' },
    { table: 'comments', column: 'upvote_count', type: 'INT NOT NULL DEFAULT 0' },
    { table: 'comments', column: 'downvote_count', type: 'INT NOT NULL DEFAULT 0' },
    { table: 'comments', column: 'reply_count', type: 'INT NOT NULL DEFAULT 0' },
];

function isDuplicateColumnError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060;
}

/**
 * @param {(sql: string, params?: unknown[]) => Promise<unknown>} runQuery
 */
async function ensurePostCountSchemaColumns(runQuery) {
    if (getDriver() === 'postgres') {
        for (const sql of POSTGRES_PATCHES) {
            try {
                await runQuery(sql);
            } catch (error) {
                console.warn('ensurePostCountSchemaColumns:', error.message || error);
            }
        }
        return;
    }

    for (const { table, column, type } of MYSQL_PATCHES) {
        try {
            await runQuery(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
        } catch (error) {
            if (isDuplicateColumnError(error)) continue;
            console.warn(`ensurePostCountSchemaColumns ${table}.${column}:`, error.message || error);
        }
    }
}

module.exports = { ensurePostCountSchemaColumns };
