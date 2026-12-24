/**
 * Shared account state checks (banned, deactivated, archived).
 *
 * Callers must select `ban_expires_at` and `deactivation_expires_at` along with
 * the flags: a restriction whose end date has passed no longer applies.
 */
const { userIsArchived } = require('./user-archive');

const BANNED_STATUSES = ['banned', 'temporarily_banned'];

function isTruthyFlag(value) {
    return value === true || Number(value) === 1;
}

function statusOf(row) {
    return String(row.account_status || '').toLowerCase();
}

function hasPassed(value) {
    if (value == null || value === '') return false;
    const at = new Date(value).getTime();
    return Number.isFinite(at) && at <= Date.now();
}

/** Banned right now: a temporary ban stops counting once it expires. */
function isBanActive(row) {
    if (!row) return false;
    if (!isTruthyFlag(row.is_banned) && !BANNED_STATUSES.includes(statusOf(row))) return false;
    return !hasPassed(row.ban_expires_at);
}

function isDeactivationActive(row) {
    if (!row) return false;
    if (!isTruthyFlag(row.is_deactivated) && statusOf(row) !== 'deactivated') return false;
    return !hasPassed(row.deactivation_expires_at);
}

function isArchived(row) {
    return userIsArchived(row) || statusOf(row) === 'archived';
}

/** True when a stored ban or deactivation has run out but was not cleared yet. */
function hasExpiredRestriction(row) {
    if (!row || isArchived(row)) return false;
    return (isTruthyFlag(row.is_banned) && !isBanActive(row))
        || (isTruthyFlag(row.is_deactivated) && !isDeactivationActive(row));
}

/** User should not appear publicly or receive social interaction. */
function isAccountInactive(row) {
    if (!row) return true;
    return isBanActive(row) || isArchived(row) || isDeactivationActive(row);
}

/** Message for login/OAuth when credentials are valid but sign-in is blocked. */
function getLoginBlockMessage(row) {
    if (!row) return null;
    if (isBanActive(row)) {
        if (row.ban_expires_at) {
            const until = new Date(row.ban_expires_at).toISOString().slice(0, 16).replace('T', ' ');
            return `Your account is temporarily banned until ${until} UTC.`;
        }
        if (statusOf(row) === 'temporarily_banned') {
            return 'Your account has been temporarily banned.';
        }
        return 'Your account has been banned. Please contact support.';
    }
    if (isArchived(row)) {
        return 'This account is no longer active.';
    }
    if (isDeactivationActive(row)) {
        return 'Your account has been deactivated.';
    }
    return null;
}

module.exports = {
    isTruthyFlag,
    isBanActive,
    isDeactivationActive,
    isArchived,
    hasExpiredRestriction,
    isAccountInactive,
    getLoginBlockMessage,
};
