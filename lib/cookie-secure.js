/**
 * Shared `Secure` attribute for httpOnly cookies (Express session + `authToken` JWT).
 * Must stay in sync with the session `cookie.secure` logic in `server.js`.
 *
 * - SESSION_COOKIE_SECURE=true  → always Secure
 * - SESSION_COOKIE_SECURE=false → never Secure
 * - unset → Secure in production unless SESSION_COOKIE_SECURE=false
 */
function isSecureCookie() {
    return (
        process.env.SESSION_COOKIE_SECURE === 'true'
        || (process.env.NODE_ENV === 'production' && process.env.SESSION_COOKIE_SECURE !== 'false')
    );
}

module.exports = { isSecureCookie };
