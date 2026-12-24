/**
 * Resolve public-facing users by username (excludes inactive/archived).
 */
const { isAccountInactive } = require('./account-status');

/** Canonical username form: trimmed, all lowercase. */
function normalizeUsername(value) {
    return String(value || '').trim().toLowerCase();
}

function isSafeUsername(username) {
    return /^[a-z0-9_]{3,30}$/.test(username);
}

async function findPublicUserByUsername(pool, username) {
    const normalized = normalizeUsername(username);
    if (!normalized) return null;
    const [users] = await pool.execute(
        'SELECT id, is_banned, is_deactivated, ban_expires_at, deactivation_expires_at, is_archived, account_status, wall_locked FROM users WHERE LOWER(username) = ?',
        [normalized]
    );
    if (!users.length || isAccountInactive(users[0])) return null;
    return users[0];
}

/** Normalize stored upload paths to /uploads/filename form. */
function normalizeUploadPath(value) {
    if (value == null || value === '') return value;
    const s = String(value).trim();
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('/uploads/')) return s;
    if (s.startsWith('uploads/')) return `/${s}`;
    return `/uploads/${s.replace(/^\/+/, '')}`;
}

module.exports = {
    normalizeUsername,
    isSafeUsername,
    findPublicUserByUsername,
    normalizeUploadPath,
};
