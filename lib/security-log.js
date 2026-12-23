/**
 * Structured security / audit events on stdout (JSON lines).
 *
 * Intended for log aggregators (Datadog, CloudWatch, ELK): one JSON object
 * per line, stable keys, no stack traces unless `err` is passed.
 *
 * Never log secrets, full session tokens, or passwords. Prefer user ids and
 * coarse identifiers (e.g. email domain only).
 */

/**
 * @param {string} event  Dot-separated name, e.g. `auth.login_failed`
 * @param {import('express').Request|null} req
 * @param {object} [extra]  Additional safe fields (userId, reason, limiter, …)
 */
function logSecurityEvent(event, req, extra = {}) {
    const payload = {
        ts: new Date().toISOString(),
        channel: 'security',
        event,
        ...extra
    };

    if (req) {
        payload.ip = req.ip || req.socket?.remoteAddress || null;
        payload.path = typeof req.originalUrl === 'string' ? req.originalUrl.split('?')[0] : null;
        payload.method = req.method || null;
        const ua = req.get && req.get('User-Agent');
        if (ua) payload.userAgent = String(ua).slice(0, 200);
    }

    try {
        console.log(JSON.stringify(payload));
    } catch (_) {
        console.log(JSON.stringify({ ts: payload.ts, channel: 'security', event, note: 'serialize_failed' }));
    }
}

/** Safe hint for login failures without confirming the full address in logs. */
function emailDomainHint(email) {
    if (!email || typeof email !== 'string') return null;
    const i = email.indexOf('@');
    if (i < 1) return null;
    return email.slice(i + 1).toLowerCase().slice(0, 120);
}

module.exports = { logSecurityEvent, emailDomainHint };
