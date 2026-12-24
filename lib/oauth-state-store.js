/**
 * OAuth `state` for Google and GitHub, kept in its own short-lived cookie.
 *
 * Without `state`, anyone can hand a visitor a callback link that signs them in
 * to the attacker's account. The app's session cookie cannot carry it: it is
 * SameSite=Strict, so the browser leaves it out when the provider sends the
 * visitor back. This cookie is Lax, signed, and only sent to /api/auth. It also
 * remembers where the visitor wanted to go.
 *
 * Implements passport-oauth2's state store interface; both methods must keep
 * three parameters, because the library picks the call by their number.
 */
const crypto = require('crypto');
const { isSecureCookie } = require('./cookie-secure');
const { sanitizeOAuthRelativeNext } = require('./oauth-sso');

const MAX_AGE_MS = 10 * 60 * 1000;

function sign(payload) {
    const secret = process.env.SESSION_SECRET || process.env.JWT_SECRET;
    return crypto.createHmac('sha256', secret).update(`oauth-state:${payload}`).digest('base64url');
}

function sameText(a, b) {
    const left = Buffer.from(String(a));
    const right = Buffer.from(String(b));
    return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function seal(value) {
    const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${payload}.${sign(payload)}`;
}

function unseal(raw) {
    const [payload, signature, extra] = String(raw || '').split('.');
    if (!payload || !signature || extra !== undefined || !sameText(signature, sign(payload))) return null;
    try {
        return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch (_) {
        return null;
    }
}

class OAuthStateStore {
    /** @param {'google'|'github'} provider */
    constructor(provider) {
        this.provider = provider;
        this.cookieName = `oauth_state_${provider}`;
    }

    cookieOptions() {
        return { httpOnly: true, secure: isSecureCookie(), sameSite: 'lax', path: '/api/auth' };
    }

    store(req, meta, callback) {
        const state = crypto.randomBytes(24).toString('base64url');
        const value = seal({
            provider: this.provider,
            state,
            next: sanitizeOAuthRelativeNext(req.query && req.query.next),
            expires: Date.now() + MAX_AGE_MS,
        });
        req.res.cookie(this.cookieName, value, { ...this.cookieOptions(), maxAge: MAX_AGE_MS });
        callback(null, state);
    }

    verify(req, providedState, callback) {
        const saved = unseal(req.cookies && req.cookies[this.cookieName]);
        req.res.clearCookie(this.cookieName, this.cookieOptions());
        const valid = !!saved
            && saved.provider === this.provider
            && saved.expires > Date.now()
            && typeof providedState === 'string'
            && sameText(providedState, saved.state);
        if (!valid) return callback(null, false, { code: 'oauth_state' });
        req.oauthNext = sanitizeOAuthRelativeNext(saved.next);
        return callback(null, true, saved.state);
    }
}

module.exports = { OAuthStateStore };
