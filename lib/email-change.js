/**
 * Pending email change — verify new address before updating users.email.
 */
const crypto = require('crypto');

const PENDING_EMAIL_TTL_MS = 15 * 60 * 1000; // 15 minutes
const EMAIL_CHANGE_CODE_LENGTH = 6;

function hashEmailChangeCode(code) {
    return crypto.createHash('sha256').update(String(code || '').trim(), 'utf8').digest('hex');
}

function generateEmailChangeCode() {
    return String(crypto.randomInt(100000, 1000000));
}

function verifyEmailChangeCode(storedHash, code) {
    if (!storedHash || !code) return false;
    const computed = hashEmailChangeCode(code);
    try {
        const a = Buffer.from(String(storedHash), 'hex');
        const b = Buffer.from(computed, 'hex');
        if (a.length !== b.length) return false;
        return crypto.timingSafeEqual(a, b);
    } catch (_) {
        return false;
    }
}

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function isValidEmailFormat(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const POSTGRES_PATCHES = [
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email VARCHAR(255) NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email_code_hash VARCHAR(64) NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_email_expires TIMESTAMP NULL',
];

const MYSQL_PATCHES = [
    'ALTER TABLE users ADD COLUMN pending_email VARCHAR(255) NULL',
    'ALTER TABLE users ADD COLUMN pending_email_code_hash VARCHAR(64) NULL',
    'ALTER TABLE users ADD COLUMN pending_email_expires DATETIME NULL',
];

function isDuplicateColumnError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060;
}

async function ensurePendingEmailColumns(pool, isPostgres) {
    const patches = isPostgres ? POSTGRES_PATCHES : MYSQL_PATCHES;
    for (const sql of patches) {
        try {
            await pool.execute(sql);
        } catch (error) {
            if (!isPostgres && isDuplicateColumnError(error)) continue;
            console.warn('ensurePendingEmailColumns:', error.message || error);
        }
    }
}

module.exports = {
    PENDING_EMAIL_TTL_MS,
    EMAIL_CHANGE_CODE_LENGTH,
    hashEmailChangeCode,
    generateEmailChangeCode,
    verifyEmailChangeCode,
    normalizeEmail,
    isValidEmailFormat,
    ensurePendingEmailColumns,
};
