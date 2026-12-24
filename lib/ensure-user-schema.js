/**
 * Idempotent user-table column patches for PostgreSQL upgrades.
 * Safe to run on every startup and from init-database-postgres.js.
 */
const { getDriver } = require('./db-dialect');

const POSTGRES_PATCHES = [
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS newsletter_subscribed SMALLINT NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_token_hash VARCHAR(64)',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_token_expires TIMESTAMP NULL',
    'CREATE INDEX IF NOT EXISTS idx_users_verification_token_hash ON users (verification_token_hash)',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS is_archived SMALLINT NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS archived_username VARCHAR(50) NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email VARCHAR(255) NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email_code_hash VARCHAR(64) NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email_expires TIMESTAMP NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS is_muted SMALLINT NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS mute_expires_at TIMESTAMP NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS mute_reason VARCHAR(255) NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS wall_locked SMALLINT NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_email_changed_at TIMESTAMP NULL',
];

const MYSQL_PATCHES = [
    'ALTER TABLE users ADD COLUMN is_archived TINYINT(1) NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN archived_username VARCHAR(50) NULL',
    'ALTER TABLE users ADD COLUMN archived_at DATETIME NULL',
    'ALTER TABLE users ADD COLUMN pending_email VARCHAR(255) NULL',
    'ALTER TABLE users ADD COLUMN pending_email_code_hash VARCHAR(64) NULL',
    'ALTER TABLE users ADD COLUMN pending_email_expires DATETIME NULL',
    'ALTER TABLE users ADD COLUMN is_muted TINYINT(1) NOT NULL DEFAULT 0',
    'ALTER TABLE users ADD COLUMN mute_expires_at DATETIME NULL',
    'ALTER TABLE users ADD COLUMN mute_reason VARCHAR(255) NULL',
    'ALTER TABLE users ADD COLUMN wall_locked BOOLEAN DEFAULT FALSE',
    'ALTER TABLE users ADD COLUMN staff_email_changed_at DATETIME NULL',
];

function isDuplicateColumnError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060;
}

/**
 * @param {(sql: string) => Promise<unknown>} runQuery
 */
async function ensureUserSchemaColumns(runQuery) {
    const patches = getDriver() === 'postgres' ? POSTGRES_PATCHES : MYSQL_PATCHES;

    for (const sql of patches) {
        try {
            await runQuery(sql);
        } catch (error) {
            if (getDriver() !== 'postgres' && isDuplicateColumnError(error)) continue;
            console.warn('ensureUserSchemaColumns:', error.message || error);
        }
    }
}

module.exports = { ensureUserSchemaColumns };
