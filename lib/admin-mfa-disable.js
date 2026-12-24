/**
 * Admin-initiated MFA disable: verification code emailed to the user.
 */
const {
    hashEmailChangeCode,
    generateEmailChangeCode,
    verifyEmailChangeCode,
    EMAIL_CHANGE_CODE_LENGTH,
} = require('./email-change');

const ADMIN_MFA_DISABLE_TTL_MS = 15 * 60 * 1000;

/**
 * The code only proves the owner agrees while the address is the owner's. After staff change
 * the address, wait long enough for the alert sent to the old one to be noticed.
 */
const STAFF_EMAIL_CHANGE_HOLD_MS = 7 * 24 * 60 * 60 * 1000;

/** @returns {Date | null} when staff may ask for a code again, or null if they may now */
function mfaDisableHeldUntil(staffEmailChangedAt) {
    if (!staffEmailChangedAt) return null;
    const until = new Date(new Date(staffEmailChangedAt).getTime() + STAFF_EMAIL_CHANGE_HOLD_MS);
    return until.getTime() > Date.now() ? until : null;
}

const POSTGRES_PATCHES = [
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_mfa_disable_code_hash VARCHAR(64) NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_mfa_disable_expires TIMESTAMP NULL',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_mfa_disable_requested_by INT NULL',
];

const MYSQL_PATCHES = [
    'ALTER TABLE users ADD COLUMN admin_mfa_disable_code_hash VARCHAR(64) NULL',
    'ALTER TABLE users ADD COLUMN admin_mfa_disable_expires DATETIME NULL',
    'ALTER TABLE users ADD COLUMN admin_mfa_disable_requested_by INT NULL',
];

function isDuplicateColumnError(error) {
    if (!error) return false;
    return error.code === 'ER_DUP_FIELDNAME' || error.errno === 1060;
}

async function ensureAdminMfaDisableColumns(pool, isPostgres) {
    const patches = isPostgres ? POSTGRES_PATCHES : MYSQL_PATCHES;
    for (const sql of patches) {
        try {
            await pool.execute(sql);
        } catch (error) {
            if (!isPostgres && isDuplicateColumnError(error)) continue;
            console.warn('ensureAdminMfaDisableColumns:', error.message || error);
        }
    }
}

async function clearAdminMfaDisablePending(pool, userId) {
    await pool.execute(
        `UPDATE users SET
            admin_mfa_disable_code_hash = NULL,
            admin_mfa_disable_expires = NULL,
            admin_mfa_disable_requested_by = NULL
         WHERE id = ?`,
        [userId]
    );
}

module.exports = {
    ADMIN_MFA_DISABLE_TTL_MS,
    STAFF_EMAIL_CHANGE_HOLD_MS,
    mfaDisableHeldUntil,
    ADMIN_MFA_DISABLE_CODE_LENGTH: EMAIL_CHANGE_CODE_LENGTH,
    hashEmailChangeCode,
    generateEmailChangeCode,
    verifyEmailChangeCode,
    ensureAdminMfaDisableColumns,
    clearAdminMfaDisablePending,
};
