/**
 * Idempotent contact_requests column patches (category).
 */
const { getDriver } = require('./db-dialect');

const POSTGRES_PATCHES = [
    'ALTER TABLE contact_requests ADD COLUMN IF NOT EXISTS category VARCHAR(50) NULL',
    'ALTER TABLE contact_requests ADD COLUMN IF NOT EXISTS user_id INT NULL REFERENCES users(id) ON DELETE SET NULL',
    'CREATE INDEX IF NOT EXISTS idx_contact_requests_category ON contact_requests (category)',
    'CREATE INDEX IF NOT EXISTS idx_contact_requests_user_id ON contact_requests (user_id)',
];

const MYSQL_PATCHES = [
    'ALTER TABLE contact_requests ADD COLUMN category VARCHAR(50) NULL',
    'ALTER TABLE contact_requests ADD COLUMN user_id INT NULL',
    'CREATE INDEX idx_contact_requests_category ON contact_requests (category)',
    'CREATE INDEX idx_contact_requests_user_id ON contact_requests (user_id)',
];

function isDuplicateColumnError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060;
}

function isDuplicateIndexError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_KEYNAME' || error.errno === 1061;
}

async function ensureContactSchemaColumns(runQuery) {
    const patches = getDriver() === 'postgres' ? POSTGRES_PATCHES : MYSQL_PATCHES;

    for (const sql of patches) {
        try {
            await runQuery(sql);
        } catch (error) {
            if (getDriver() !== 'postgres') {
                if (isDuplicateColumnError(error) || isDuplicateIndexError(error)) continue;
            }
            console.warn('ensureContactSchemaColumns:', error.message || error);
        }
    }

    const backfillSql = getDriver() === 'postgres'
        ? `UPDATE contact_requests cr SET user_id = u.id
           FROM users u
           WHERE cr.user_id IS NULL AND LOWER(TRIM(cr.email)) = LOWER(TRIM(u.email))`
        : `UPDATE contact_requests cr
           INNER JOIN users u ON LOWER(TRIM(cr.email)) = LOWER(TRIM(u.email))
           SET cr.user_id = u.id
           WHERE cr.user_id IS NULL`;
    try {
        await runQuery(backfillSql);
    } catch (error) {
        if (!String(error.message || error).includes('user_id')) {
            console.warn('ensureContactSchemaColumns backfill:', error.message || error);
        }
    }
}

module.exports = { ensureContactSchemaColumns };
