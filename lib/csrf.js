/**
 * Session-bound CSRF tokens for cookie-authenticated mutations.
 * Complements (and eventually can replace) the X-Requested-With gate.
 */
const crypto = require('crypto');

const CSRF_HEADER = 'x-csrf-token';
const CSRF_SESSION_KEY = 'csrfToken';

function ensureCsrfToken(req) {
    if (!req || !req.session) return null;
    if (!req.session[CSRF_SESSION_KEY]) {
        req.session[CSRF_SESSION_KEY] = crypto.randomBytes(32).toString('hex');
    }
    return req.session[CSRF_SESSION_KEY];
}

function readCsrfHeader(req) {
    const h = req && req.headers ? req.headers[CSRF_HEADER] : null;
    return h ? String(h).trim() : '';
}

function csrfTokensMatch(req) {
    const expected = req && req.session && req.session[CSRF_SESSION_KEY]
        ? String(req.session[CSRF_SESSION_KEY])
        : '';
    const provided = readCsrfHeader(req);
    if (!expected || !provided || expected.length !== provided.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
    } catch (_) {
        return false;
    }
}

/**
 * Accept a valid session CSRF token, or legacy X-Requested-With (same-origin).
 * Prefer sending both from first-party clients. XRW-only remains until all
 * front-end fetch sites use /js/csrf.js (CORS + SameSite=strict still apply).
 */
function csrfOrXrwOk(req) {
    if (csrfTokensMatch(req)) return true;
    const xrw = req.headers && req.headers['x-requested-with'];
    return xrw === 'XMLHttpRequest';
}

module.exports = {
    CSRF_HEADER,
    CSRF_SESSION_KEY,
    ensureCsrfToken,
    readCsrfHeader,
    csrfTokensMatch,
    csrfOrXrwOk,
};
