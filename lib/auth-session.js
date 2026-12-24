/**
 * Signed-in devices, and the only place that issues the `authToken` cookie.
 *
 * Each sign-in gets a row in `auth_sessions`, and its token names that row (`sid`).
 * Deleting the row signs that one device out. `users.token_version` (`tv`) still
 * signs out every device at once; rows from an older version no longer count.
 * Tokens from before this table have no `sid`: they work until they expire.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { getDriver } = require('./db-dialect');
const { isSecureCookie } = require('./cookie-secure');
const { tokenVersionOk } = require('./token-version');
const { bumpAndInvalidateUserSessions } = require('./session-invalidate');
const { publishInvalidate, onInvalidate } = require('./cache-invalidate-bus');
const { describeUserAgent } = require('./describe-user-agent');
const { sendSecurityAlert } = require('./security-alerts');
const { logSecurityEvent } = require('./security-log');
const { logUserActivity } = require('../utils/activityLogger');

const COOKIE = 'authToken';
const REMEMBERED_FOR = '30d';
const DEVICE_COOKIE = 'known_device';
const DEVICE_COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;
const DEVICE_COOKIE_ACCOUNTS = 5;

const METHOD_LABELS = { google: 'Google', github: 'GitHub' };

/** Times are Unix seconds, so they do not depend on the database's time zone. */
async function ensureAuthSessionsSchema(exec) {
    const isPg = getDriver() === 'postgres';
    await exec(`CREATE TABLE IF NOT EXISTS auth_sessions (
        id CHAR(32) NOT NULL PRIMARY KEY,
        user_id INT NOT NULL,
        token_version INT NOT NULL DEFAULT 0,
        method VARCHAR(20) NOT NULL,
        remember SMALLINT NOT NULL DEFAULT 0,
        ip_address VARCHAR(64) NULL,
        user_agent VARCHAR(255) NULL,
        created_at BIGINT NOT NULL,
        last_seen_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ${isPg ? '' : ', INDEX idx_auth_sessions_user (user_id)'}
    )`);
    if (isPg) await exec('CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id)');
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

// ─── Tokens and cookies ─────────────────────────────────────────────────────

const cookieOptions = () => ({ httpOnly: true, secure: isSecureCookie(), sameSite: 'strict', path: '/' });

function clearAuthCookie(res) {
    res.clearCookie(COOKIE, cookieOptions());
}

function readToken(req) {
    const header = req.headers && req.headers.authorization;
    const token = (req.cookies && req.cookies[COOKIE]) || (header && header.startsWith('Bearer ') ? header.slice(7) : null);
    if (!token) return null;
    try {
        const claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
        return claims.userId ? claims : null;
    } catch (_) {
        return null;
    }
}

function setAuthCookie(res, { user, tokenVersion, sid, remember }) {
    // Identifiers only. Email and roles are read from the database on each request.
    const claims = { id: user.id, userId: user.id, username: user.username, tv: tokenVersion };
    if (sid) claims.sid = sid;
    if (remember) claims.rm = true;
    const token = jwt.sign(claims, process.env.JWT_SECRET, {
        algorithm: 'HS256',
        expiresIn: remember ? REMEMBERED_FOR : (process.env.JWT_EXPIRY || '24h'),
    });
    res.cookie(COOKIE, token, { ...cookieOptions(), maxAge: jwt.decode(token).exp * 1000 - Date.now() });
    return jwt.decode(token).exp;
}

async function currentTokenVersion(userId) {
    const [rows] = await pool.execute('SELECT token_version FROM users WHERE id = ?', [userId]);
    return Number((rows[0] && rows[0].token_version) || 0);
}

// ─── Is this session still good? ────────────────────────────────────────────

const SEEN_TTL_MS = 30 * 1000;
const SEEN_MAX = 10_000;
const TOUCH_AFTER_S = 5 * 60;
/** @type {Map<string, number>} session id -> until when it is known to be active */
const seen = new Map();

onInvalidate((msg) => {
    if (msg && msg.type === 'auth-session' && msg.sid) seen.delete(msg.sid);
});

async function forgetSession(sid) {
    seen.delete(sid);
    await publishInvalidate({ type: 'auth-session', sid });
}

/** False once a device has been signed out. Call after `tokenVersionOk`. */
async function isSessionActive(claims, req) {
    if (!claims.sid) return true;
    const sid = String(claims.sid);
    if (seen.get(sid) > Date.now()) return true;

    const [rows] = await pool.execute(
        'SELECT last_seen_at FROM auth_sessions WHERE id = ? AND user_id = ?',
        [sid, claims.userId]
    );
    if (!rows.length) return false;

    if (seen.size >= SEEN_MAX) seen.delete(seen.keys().next().value);
    seen.set(sid, Date.now() + SEEN_TTL_MS);
    if (nowSeconds() - Number(rows[0].last_seen_at) >= TOUCH_AFTER_S) {
        pool.execute(
            'UPDATE auth_sessions SET last_seen_at = ?, ip_address = ? WHERE id = ?',
            [nowSeconds(), (req && req.ip) || null, sid]
        ).catch((err) => console.warn('Session last-seen update failed:', err.message));
    }
    return true;
}

// ─── Starting and ending sessions ───────────────────────────────────────────

async function insertSession(req, { sid, userId, tokenVersion, method, remember, expiresAt }) {
    const now = nowSeconds();
    await pool.execute(
        `INSERT INTO auth_sessions
            (id, user_id, token_version, method, remember, ip_address, user_agent, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            sid, userId, tokenVersion, method, remember ? 1 : 0, req.ip || null,
            (req.get('User-Agent') || '').slice(0, 255) || null, now, now, expiresAt,
        ]
    );
}

/** A new row and cookie. If the row cannot be saved, sign-in still works; the device is just not listed. */
async function openSession(req, res, user, { method, remember }) {
    const tokenVersion = await currentTokenVersion(user.id);
    const sid = crypto.randomBytes(16).toString('hex');
    const expiresAt = setAuthCookie(res, { user, tokenVersion, sid, remember });
    try {
        await insertSession(req, { sid, userId: user.id, tokenVersion, method, remember, expiresAt });
        return sid;
    } catch (err) {
        console.error('Could not save the session:', err.message);
        setAuthCookie(res, { user, tokenVersion, sid: null, remember });
        return null;
    }
}

/**
 * Keeps this browser signed in with a fresh cookie, after a change that signed out
 * every device (new password, new email) or to extend the session.
 */
async function renewSession(req, res, user) {
    const claims = readToken(req) || {};
    const remember = !!claims.rm;
    if (!claims.sid) return openSession(req, res, user, { method: 'unknown', remember });
    const tokenVersion = await currentTokenVersion(user.id);
    const expiresAt = setAuthCookie(res, { user, tokenVersion, sid: claims.sid, remember });
    await pool.execute(
        'UPDATE auth_sessions SET token_version = ?, last_seen_at = ?, expires_at = ? WHERE id = ? AND user_id = ?',
        [tokenVersion, nowSeconds(), expiresAt, claims.sid, user.id]
    );
    return claims.sid;
}

/** Signs one device out. @returns {Promise<boolean>} whether that session existed */
async function revokeSession(userId, sid) {
    const [result] = await pool.execute('DELETE FROM auth_sessions WHERE id = ? AND user_id = ?', [sid, userId]);
    await forgetSession(sid);
    return Number(result.affectedRows ?? result.rowCount ?? 0) > 0;
}

/** Signs out every device except the one asking. */
async function revokeOtherSessions(req, res, user) {
    await bumpAndInvalidateUserSessions(user.id);
    const sid = await renewSession(req, res, user);
    await pool.execute('DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?', [user.id, sid || '']);
}

/** Sign out of this browser. Other devices stay signed in. */
async function endSession(req, res) {
    clearAuthCookie(res);
    const claims = readToken(req);
    if (!claims) return;
    if (claims.sid) {
        await revokeSession(claims.userId, String(claims.sid));
        return;
    }
    // A token without a session can only be ended by ending all of them; skip that if it is already dead.
    if (tokenVersionOk({ token_version: await currentTokenVersion(claims.userId) }, claims)) {
        await bumpAndInvalidateUserSessions(claims.userId);
    }
}

async function listSessions(userId, currentSid) {
    const [rows] = await pool.execute(
        `SELECT s.id, s.method, s.remember, s.ip_address, s.user_agent, s.created_at, s.last_seen_at
         FROM auth_sessions s JOIN users u ON u.id = s.user_id
         WHERE s.user_id = ? AND s.expires_at > ? AND s.token_version = COALESCE(u.token_version, 0)
         ORDER BY s.last_seen_at DESC, s.created_at DESC`,
        [userId, nowSeconds()]
    );
    const iso = (seconds) => new Date(Number(seconds) * 1000).toISOString();
    const devices = rows.map((row) => ({
        id: row.id,
        current: row.id === currentSid,
        device: describeUserAgent(row.user_agent),
        method: METHOD_LABELS[row.method] || (row.method === 'password' ? 'Password' : null),
        remember: !!Number(row.remember),
        ip: row.ip_address,
        createdAt: iso(row.created_at),
        lastSeenAt: iso(row.last_seen_at),
    }));
    return [...devices.filter((d) => d.current), ...devices.filter((d) => !d.current)];
}

async function pruneSessions() {
    const [result] = await pool.execute(
        `DELETE FROM auth_sessions
         WHERE expires_at < ?
            OR token_version <> (SELECT COALESCE(u.token_version, 0) FROM users u WHERE u.id = auth_sessions.user_id)`,
        [nowSeconds()]
    );
    return Number(result.affectedRows ?? result.rowCount ?? 0);
}

// ─── Signing in ─────────────────────────────────────────────────────────────

const deviceTag = (userId) => crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update(`known-device:${userId}`)
    .digest('base64url')
    .slice(0, 22);

/** Marks the browser as one this account has used. @returns {boolean} whether it already was */
function rememberDevice(req, res, userId) {
    const tag = deviceTag(userId);
    const tags = String((req.cookies && req.cookies[DEVICE_COOKIE]) || '').split('.').filter(Boolean);
    res.cookie(DEVICE_COOKIE, [tag, ...tags.filter((t) => t !== tag)].slice(0, DEVICE_COOKIE_ACCOUNTS).join('.'), {
        ...cookieOptions(),
        sameSite: 'lax', // sign-ins also arrive from Google and GitHub
        path: '/api/auth',
        maxAge: DEVICE_COOKIE_MAX_AGE_MS,
    });
    return tags.includes(tag);
}

/** Whether a sign-in from a browser without the device cookie is still expected: a brand-new account, or a known IP address. */
async function isExpectedSignIn(userId, ip) {
    const [users] = await pool.execute('SELECT created_at FROM users WHERE id = ?', [userId]);
    const [logins] = await pool.execute(
        "SELECT DISTINCT ip_address FROM audit_log WHERE user_id = ? AND action = 'login_success'",
        [userId]
    );
    if (logins.length) return logins.some((row) => row.ip_address && row.ip_address === ip);
    const createdAt = users[0] && users[0].created_at ? new Date(users[0].created_at).getTime() : 0;
    return Date.now() - createdAt < 24 * 60 * 60 * 1000;
}

async function alertOnNewDevice(req, user, method) {
    try {
        if (await isExpectedSignIn(user.id, req.ip || null)) return;
    } catch (err) {
        console.warn('Could not check earlier sign-ins:', err.message);
    }
    void sendSecurityAlert('new_sign_in', {
        userId: user.id,
        req,
        details: METHOD_LABELS[method] ? { 'Signed in with': METHOD_LABELS[method] } : {},
    });
}

/**
 * Everything a completed sign-in does: cookie, device list, new-device alert and logs.
 * Call it once every check (password, provider, two-factor, bans) has passed.
 * @param {{ method: 'password' | 'google' | 'github', remember?: boolean, mfa?: boolean }} options
 */
async function completeSignIn(req, res, user, { method, remember = false, mfa = false }) {
    // Signing in again in the same browser replaces its old session.
    const previous = readToken(req);
    if (previous && previous.sid) {
        await revokeSession(previous.userId, String(previous.sid)).catch(() => {});
    }

    if (!rememberDevice(req, res, user.id)) await alertOnNewDevice(req, user, method);
    await openSession(req, res, user, { method, remember });

    const provider = METHOD_LABELS[method];
    try {
        await pool.execute(
            'UPDATE users SET last_login_at = NOW(), login_count = COALESCE(login_count, 0) + 1 WHERE id = ?',
            [user.id]
        );
    } catch (_) { /* older databases lack these columns */ }
    await logUserActivity(
        user.id,
        provider ? 'oauth_login' : 'login',
        provider ? `Signed in via ${provider}${mfa ? ' (MFA)' : ''}` : 'User logged in successfully',
        req
    );
    try {
        await pool.execute(
            'INSERT INTO audit_log (user_id, action, entity_type, details, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
            [
                user.id, 'login_success', 'auth',
                provider ? JSON.stringify({ method: 'oauth', provider: method, ...(mfa ? { mfa } : {}) }) : null,
                req.ip || null, req.get('User-Agent') || null,
            ]
        );
    } catch (_) { /* audit_log may not exist */ }
    logSecurityEvent(provider ? 'auth.oauth_login_success' : 'auth.login_success', req, {
        userId: user.id,
        ...(provider ? { provider: method } : {}),
        ...(mfa ? { mfa } : {}),
    });
}

module.exports = {
    ensureAuthSessionsSchema,
    completeSignIn,
    renewSession,
    endSession,
    listSessions,
    revokeSession,
    revokeOtherSessions,
    isSessionActive,
    pruneSessions,
    clearAuthCookie,
};
