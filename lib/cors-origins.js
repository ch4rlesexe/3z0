'use strict';

/**
 * Resolve the browser-origin allow-list used by the CORS middleware.
 *
 * Order of precedence:
 *   1. CORS_ALLOWED_ORIGINS (comma-separated) when set.
 *   2. Development: localhost / 127.0.0.1 on port 3000.
 *   3. Production: the origin of BASE_URL plus its www / non-www counterpart,
 *      so self-hosted forks work without extra configuration.
 *   4. Production with no usable BASE_URL: the reference deployment hosts.
 */

const REFERENCE_PRODUCTION_ORIGINS = ['https://3z0.org', 'https://www.3z0.org'];
const DEVELOPMENT_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

function originsFromBaseUrl(baseUrl) {
    const raw = String(baseUrl || '').trim();
    if (!raw) return [];
    let parsed;
    try {
        parsed = new URL(raw);
    } catch (_) {
        return [];
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return [];
    const out = [parsed.origin];
    const host = parsed.hostname;
    // Only add a www/apex counterpart for real hostnames (not IPs or localhost).
    const isIp = /^[0-9.]+$/.test(host) || host.includes(':');
    if (!isIp && host !== 'localhost' && host.includes('.')) {
        const counterpart = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
        const port = parsed.port ? `:${parsed.port}` : '';
        out.push(`${parsed.protocol}//${counterpart}${port}`);
    }
    return out;
}

function resolveCorsAllowedOrigins(env = process.env, isProduction = env.NODE_ENV === 'production') {
    const fromEnv = String(env.CORS_ALLOWED_ORIGINS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    if (fromEnv.length) return fromEnv;
    if (!isProduction) return DEVELOPMENT_ORIGINS.slice();
    const fromBase = originsFromBaseUrl(env.BASE_URL);
    return fromBase.length ? fromBase : REFERENCE_PRODUCTION_ORIGINS.slice();
}

module.exports = { resolveCorsAllowedOrigins, originsFromBaseUrl };
