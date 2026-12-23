/**
 * Cloudflare Turnstile verification helper + Express middleware.
 *
 * Env:
 *   TURNSTILE_SITE_KEY    public key (sent to client, NOT a secret)
 *   TURNSTILE_SECRET_KEY  server-only key used to verify tokens
 *
 * If either is missing, `isCaptchaConfigured()` returns false and
 * `verifyCaptchaMiddleware` becomes a no-op so local dev and fresh
 * installs can still register users. In production, set both keys.
 *
 * Why Turnstile (vs reCAPTCHA):
 *  - No Google dependency / tracking
 *  - Privacy-friendly (no cookies, no fingerprinting used by default)
 *  - Free and generous quota
 *  - Simple, drop-in widget
 *
 * Easy to swap for hCaptcha: the verify endpoint contract is near-identical.
 */

const CAPTCHA_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 5000;

function isCaptchaConfigured() {
    return Boolean(
        (process.env.TURNSTILE_SITE_KEY || '').trim() &&
        (process.env.TURNSTILE_SECRET_KEY || '').trim()
    );
}

function getPublicSiteKey() {
    return (process.env.TURNSTILE_SITE_KEY || '').trim() || null;
}

/**
 * Verify a Turnstile token against Cloudflare. Returns { success, error }.
 * Never throws — network errors are logged and reported as { success:false }.
 *
 * @param {string} token       The `cf-turnstile-response` field from the client
 * @param {string} [remoteIp]  Client IP for CF-side heuristics (recommended)
 */
async function verifyCaptchaToken(token, remoteIp) {
    if (!isCaptchaConfigured()) {
        // Fail-open in dev only when not configured. This lets local
        // installs work out of the box; production MUST set the keys.
        return { success: true, skipped: true };
    }
    if (!token || typeof token !== 'string') {
        return { success: false, error: 'missing-token' };
    }

    const body = new URLSearchParams();
    body.set('secret', (process.env.TURNSTILE_SECRET_KEY || '').trim());
    body.set('response', token);
    if (remoteIp) body.set('remoteip', remoteIp);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
    try {
        const res = await fetch(CAPTCHA_VERIFY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
            signal: controller.signal
        });
        const json = await res.json().catch(() => ({}));
        if (json && json.success === true) return { success: true };
        return {
            success: false,
            error: (json && Array.isArray(json['error-codes']) && json['error-codes'][0]) || 'verify-failed'
        };
    } catch (err) {
        // Treat network errors as a soft failure: reject the submission,
        // but do not blame the user's input. Keeps logs useful.
        console.warn('Turnstile verify error:', err.message);
        return { success: false, error: 'network-error' };
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Express middleware. Expects `cf-turnstile-response` in req.body (or
 * `captcha_token` as a fallback). Rejects with 400 when verification fails.
 * Becomes a no-op if the server doesn't have Turnstile keys configured.
 */
function verifyCaptchaMiddleware(req, res, next) {
    if (!isCaptchaConfigured()) return next();

    const token = (req.body && (
        req.body['cf-turnstile-response'] ||
        req.body.captcha_token ||
        req.body.turnstile_token
    )) || '';

    // Best-effort IP extraction honoring trust proxy if set.
    const remoteIp = req.ip;

    verifyCaptchaToken(token, remoteIp).then(result => {
        if (result.success) return next();
        res.status(400).json({
            message: 'Captcha verification failed. Please refresh and try again.',
            captchaError: result.error || 'invalid'
        });
    }).catch(err => {
        // Belt-and-suspenders: verifyCaptchaToken never throws, but if
        // the promise chain misbehaves we still want a clean 500.
        console.error('Captcha middleware error:', err);
        res.status(500).json({ message: 'Captcha check failed.' });
    });
}

module.exports = {
    isCaptchaConfigured,
    getPublicSiteKey,
    verifyCaptchaToken,
    verifyCaptchaMiddleware
};
