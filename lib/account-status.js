/**
 * Shared account state checks (banned, deactivated, archived).
 */
const { userIsArchived } = require('./user-archive');

function isTruthyFlag(value) {
    return value === true || Number(value) === 1;
}

/** User should not appear publicly or receive social interaction. */
function isAccountInactive(row) {
    if (!row) return true;
    if (isTruthyFlag(row.is_banned)) return true;
    if (isTruthyFlag(row.is_deactivated)) return true;
    if (userIsArchived(row)) return true;
    const status = String(row.account_status || '').toLowerCase();
    return ['banned', 'temporarily_banned', 'deactivated', 'archived'].includes(status);
}

/** Message for login/OAuth when credentials are valid but sign-in is blocked. */
function getLoginBlockMessage(row) {
    if (!row) return null;
    if (isTruthyFlag(row.is_banned)) {
        return 'Your account has been banned. Please contact support.';
    }
    const status = String(row.account_status || '').toLowerCase();
    if (status === 'temporarily_banned') {
        return 'Your account has been temporarily banned.';
    }
    if (userIsArchived(row) || status === 'archived') {
        return 'This account is no longer active.';
    }
    if (isTruthyFlag(row.is_deactivated) || status === 'deactivated') {
        return 'Your account has been deactivated.';
    }
    if (status === 'banned') {
        return 'Your account has been banned. Please contact support.';
    }
    return null;
}

module.exports = {
    isTruthyFlag,
    isAccountInactive,
    getLoginBlockMessage,
};
