/**
 * Main Server File
 * 
 * Express.js application server for the 3Z0 Blog Platform.
 * Configures middleware, routes, security, file uploads, and serves static files.
 * 
 * @module server
 * @requires express
 * @requires express-session
 * @requires cors
 * @requires helmet
 * @requires express-rate-limit
 * @requires jsonwebtoken
 * @requires dotenv
 */

const express = require('express');
let compression;
try {
    compression = require('compression');
} catch (_) {
    compression = null;
}
const cors = require('cors');
const helmet = require('helmet');
const { createLimiter, isRateLimitEnabled } = require('./lib/rate-limit');
const {
    createIpLimiter,
    createAnalyticsIngestIpLimiter,
    methodRateLimit,
} = require('./lib/route-rate-limits');
const { skipPublicAnalyticsIngest } = require('./lib/analytics-ingest');
const path = require('path');
const { injectAssetVersion } = require('./lib/asset-version');
const fs = require('fs');
const crypto = require('crypto');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const { validatePasswordStrength } = require('./lib/password-strength');
const { safeJsonForHtml } = require('./lib/safe-json-html');
require('dotenv').config();

process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection]', reason);
    if (process.env.NODE_ENV === 'production') {
        process.exit(1);
    }
});
process.on('uncaughtException', (err) => {
    console.error('[uncaughtException]', err);
    if (process.env.NODE_ENV === 'production') {
        process.exit(1);
    }
});

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const passport = require('passport');
require('./config/passport');
const { isAccountInactive } = require('./lib/account-status');

const pool = require('./config/database');
const {
    getTwoFactorSettings,
    getIpLockSettings,
    isMaintenanceMode,
    refreshSiteSettingsBundle
} = require('./lib/shared-site-settings-cache');
const { logSecurityEvent } = require('./lib/security-log');
const { isRedisEnabled, getRedisClient } = require('./config/redis');
const { isDuplicateKeyError, getDriver } = require('./lib/db-dialect');
const { tokenVersionOk: isAdminTokenVersionValid } = require('./lib/token-version');
const { tryAcquireSetupLock, releaseSetupLock } = require('./lib/setup-lock');
const { ensureUserSchemaColumns } = require('./lib/ensure-user-schema');
const { ensureSoftDeleteSchemaColumns } = require('./lib/ensure-soft-delete-schema');
const { ensurePostCountSchemaColumns } = require('./lib/ensure-post-count-schema');
const { backfillAllPostCounts } = require('./lib/post-counts');
const { ensurePostRevisionsSchema } = require('./lib/post-revisions');
const { ensureProfileStatsSchemaColumns } = require('./lib/ensure-profile-stats-schema');
const { ensureNotificationsSchemaColumns } = require('./lib/ensure-notifications-schema');
const { ensureCorePermissions } = require('./lib/ensure-core-permissions');
const { ensureMutesSchema } = require('./lib/ensure-mutes-schema');
const { ensureContactSchemaColumns } = require('./lib/ensure-contact-schema');
const { isContactRateLimitDisabled, skipIfContactRateLimitDisabled } = require('./lib/contact-rate-limit');
const { initSessionStore, sessionMiddleware } = require('./lib/session-store');
const { startAnalyticsFlushLoop } = require('./lib/analytics-queue');
const { sanitize } = require('./lib/sanitize');
const { preparePostContentForDisplay } = require('./lib/quill-content');
const { resolveFeaturedImageUrl } = require('./lib/safe-url');
const { closeDatabase } = require('./config/database');
const { closeRedis } = require('./config/redis');
const { applyPublicHtmlSeo, seoPlainSnippet, stripTrailingSlashes } = require('./lib/html-seo');
const { rewritePublicHtmlLinks, publicHtmlRedirectMiddleware } = require('./lib/public-clean-urls');
const { setPublicStaticCacheHeaders } = require('./lib/static-cache-headers');
const { getListVersion, getOrLoad, ssrCacheKey, TTL_DETAIL } = require('./lib/post-public-cache');
const { recordPostViewForRequest } = require('./lib/post-public-detail');
const { readerShellReady, sendReaderShell } = require('./lib/reader-shell');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const TRUST_PROXY_ENABLED = process.env.TRUST_PROXY === 'true';
const ENFORCE_HTTPS = process.env.NODE_ENV !== 'test' && process.env.ENFORCE_HTTPS === 'true';

/**
 * Constant-time string comparison to prevent timing side-channels on secrets.
 * Both inputs are SHA-256 hashed first so the comparison always operates on
 * fixed-length 32-byte buffers — no information leaks via length mismatches.
 */
function timingSafeCompare(a, b) {
    const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
    const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
    return crypto.timingSafeEqual(hashA, hashB);
}
const LEGACY_ADMIN_BASE_PATH = '/admin';

function normalizeAdminBasePath(raw) {
    const fallback = '/admin';
    const value = String(raw || fallback).trim();
    if (!value) return fallback;
    // Strip slashes and reject anything that isn't a simple URL-safe segment
    const stripped = value.replace(/^\/+/, '').replace(/\/+$/, '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!stripped) return fallback;
    const normalized = `/${stripped}`;
    if (normalized === '/api' || normalized.startsWith('/api/')) return fallback;
    return normalized;
}

const ADMIN_BASE_PATH = normalizeAdminBasePath(process.env.ADMIN_BASE_PATH);

function isAdminUiPath(pathname) {
    const p = String(pathname || '').toLowerCase();
    const base = String(ADMIN_BASE_PATH || '/admin').toLowerCase().replace(/\/+$/, '') || '/admin';
    return p === base || p.startsWith(`${base}/`);
}

/** Case-insensitive match for legacy /admin and /api/admin prefixes (Windows FS). */
function isLegacyAdminPath(pathname) {
    const p = String(pathname || '').toLowerCase();
    return p === '/admin' || p.startsWith('/admin/') || p === '/api/admin' || p.startsWith('/api/admin/');
}

// Warn loudly if operator enables HTTPS redirect without trust-proxy: every proxied
// request would look insecure (req.secure = false) and get redirect-looped.
if (ENFORCE_HTTPS && !TRUST_PROXY_ENABLED) {
    console.warn('⚠️  ENFORCE_HTTPS is true but TRUST_PROXY is not. If you are behind a reverse proxy, set TRUST_PROXY=true or requests will redirect-loop.');
}

/**
 * Route Modules
 * Import all API route handlers for modular organization
 */
const authRoutes = require('./routes/auth');
const postRoutes = require('./routes/posts');
const adminRoutes = require('./routes/admin');
const userRoutes = require('./routes/users');
const { router: analyticsRoutes, adminRouter: analyticsAdminRoutes } = require('./routes/analytics');
const notificationRoutes = require('./routes/notifications');
const followsRoutes = require('./routes/follows');
const ignoreRoutes = require('./routes/ignore');
const commentRoutes = require('./routes/comments');
const { router: twoFactorRoutes } = require('./routes/two-factor');
const contactRoutes = require('./routes/contact');

/**
 * Express Application Instance
 * Main application object that handles all HTTP requests
 */
const app = express();

if (compression) {
    app.use(compression({ threshold: 1024 }));
}

/**
 * Ensure critical indexes used by contributor panel queries exist.
 * This runs once at startup and safely ignores duplicate-index errors.
 */
async function ensureContributorPerformanceIndexes() {
    const isPostgres = getDriver() === 'postgres';
    const indexStatements = isPostgres
        ? [
            'CREATE INDEX IF NOT EXISTS idx_posts_author_created ON posts (author_id, created_at)',
            'CREATE INDEX IF NOT EXISTS idx_posts_status_category ON posts (status, category)',
            'CREATE INDEX IF NOT EXISTS idx_posts_status_published ON posts (status, published_at)',
            'CREATE INDEX IF NOT EXISTS idx_punishment_user_action_created ON punishment_history (user_id, action_type, created_at)'
        ]
        : [
            'ALTER TABLE posts ADD INDEX idx_posts_author_created (author_id, created_at)',
            'ALTER TABLE posts ADD INDEX idx_posts_status_category (status, category)',
            'ALTER TABLE posts ADD INDEX idx_posts_status_published (status, published_at)',
            'ALTER TABLE punishment_history ADD INDEX idx_punishment_user_action_created (user_id, action_type, created_at)'
        ];

    for (const sql of indexStatements) {
        try {
            await pool.execute(sql);
        } catch (error) {
            // ER_DUP_KEYNAME (1061) => index already exists
            if (error && (error.errno === 1061 || error.code === 'ER_DUP_KEYNAME')) {
                continue;
            }
            // PostgreSQL duplicate object
            if (error && error.code === '42P07') {
                continue;
            }
            // Non-fatal: keep server up, but surface details for troubleshooting.
            console.warn('Performance index setup warning:', error.message);
        }
    }
}

// Only trust proxy headers when explicitly enabled for a known reverse proxy.
app.set('trust proxy', TRUST_PROXY_ENABLED ? 1 : false);

/**
 * Liveness — does not touch MySQL or Redis so orchestrators can detect a hung
 * process vs a dead database. Always public; no secrets in the body.
 * @route GET /health
 */
const probeLimiter = createIpLimiter('probe-health', 120, 600);
app.get('/health', probeLimiter, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
        status: 'ok',
        service: '3z0',
        uptime_s: Math.round(process.uptime()),
        ts: new Date().toISOString()
    });
});

/**
 * Readiness — verifies DB (and Redis when configured).
 *
 * If READINESS_TOKEN is set in the environment, callers must pass the same
 * value as either `?token=` or `Authorization: Bearer <token>`. Use that in
 * production if you do not want dependency status visible to anonymous clients.
 * When the token is **not** set, the response still reports ok/database/redis
 * booleans but omits `databaseError` / `redisError` so unauthenticated callers
 * cannot scrape connection diagnostics. Those fields appear only after a
 * successful token match. Load balancers that only need TCP can use GET /health.
 *
 * @route GET /ready
 */
const readyLimiter = createIpLimiter('probe-ready', 60, 300);
app.get('/ready', readyLimiter, async (req, res) => {
    const tok = (process.env.READINESS_TOKEN || '').trim();
    let exposeDependencyErrors = false;
    if (tok) {
        const q = (req.query && String(req.query.token || '')) || '';
        const auth = req.headers.authorization || '';
        const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        if (!timingSafeCompare(q, tok) && !timingSafeCompare(bearer, tok)) {
            return res.status(401).set('Cache-Control', 'no-store').json({ ok: false, error: 'readiness_token_required' });
        }
        exposeDependencyErrors = true;
    }

    const checks = { database: false, redis: 'skipped' };
    try {
        await pool.execute('SELECT 1');
        checks.database = true;
    } catch (e) {
        checks.database = false;
        if (exposeDependencyErrors) {
            checks.databaseError = (e && e.message) ? String(e.message).slice(0, 120) : 'error';
        }
    }

    if (isRedisEnabled()) {
        try {
            const r = getRedisClient();
            if (!r) {
                checks.redis = false;
                if (exposeDependencyErrors) {
                    checks.redisError = 'client_unavailable';
                }
            } else if (await r.ping() === 'PONG') {
                checks.redis = true;
            } else {
                checks.redis = false;
            }
        } catch (e) {
            checks.redis = false;
            if (exposeDependencyErrors) {
                checks.redisError = (e && e.message) ? String(e.message).slice(0, 120) : 'error';
            }
        }
    }

    const ok = checks.database === true && (checks.redis === true || checks.redis === 'skipped');
    res.status(ok ? 200 : 503)
        .set('Cache-Control', 'no-store')
        .json({ ok, checks, ts: new Date().toISOString() });
});

/**
 * Hard per-IP ceiling on all traffic (except health/ready probes).
 * Stacks with route-specific limiters; stops runaway floods from exhausting the process.
 */
const globalHardCapLimiter = createIpLimiter(
    'global-hard-cap',
    IS_PRODUCTION ? 900 : 4000,
    IS_PRODUCTION ? 900 : 4000
);
const htmlPageLimiter = createIpLimiter('html-pages', 180, 700);
const staticAssetLimiter = createIpLimiter('static-asset', 500, 2000);
const uploadServeLimiter = createIpLimiter('uploads-serve', 120, 500);
const tokenBridgeLimiter = createIpLimiter('token-bridge', 30, 120);
const profileRedirectLimiter = createIpLimiter('profile-redirect', 60, 240);

app.use((req, res, next) => {
    const p = req.path || '';
    if (p === '/health' || p === '/ready') return next();
    return globalHardCapLimiter(req, res, next);
});

/** Early rate limits for public GET/HEAD (covers routes registered before later middleware). */
app.use((req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) return next();
    const p = req.path || '';
    if (p.startsWith('/api/') || p === '/health' || p === '/ready') return next();
    if (p.startsWith('/uploads/')) return uploadServeLimiter(req, res, next);
    if (/\.[a-z0-9]{2,8}$/i.test(p)) return staticAssetLimiter(req, res, next);
    return htmlPageLimiter(req, res, next);
});

// Configure EJS view engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

if (process.env.NODE_ENV !== 'test') {
    const redactUrlForLog = (url) => String(url || '')
        .replace(/\/api\/auth\/reset-password\/[^/?#\s]+/gi, '/api/auth/reset-password/[redacted]')
        .replace(/\/api\/auth\/reactivate\/[^/?#\s]+/gi, '/api/auth/reactivate/[redacted]')
        .replace(/\/auth\/reset-password\/[^/?#\s]+/gi, '/auth/reset-password/[redacted]');
    morgan.token('url-redacted', (req) => redactUrlForLog(req.originalUrl || req.url));
    app.use(morgan(':method :url-redacted :status :res[content-length] - :response-time ms'));
}

/**
 * Server Port Configuration
 * Uses environment variable PORT or defaults to 3000 for development
 */
const PORT = process.env.PORT || 3000;

// Require JWT_SECRET in ALL environments — never allow unsigned tokens
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    console.error('FATAL: JWT_SECRET must be set in .env and be at least 32 characters.');
    process.exit(1);
}

if (IS_PRODUCTION) {
    if (!isRateLimitEnabled()) {
        console.error('FATAL: RATE_LIMIT_ENABLED must not be false in production.');
        process.exit(1);
    }
    const viewSalt = String(process.env.VIEW_SALT || '').trim();
    if (!viewSalt || viewSalt === '3z0-view-dedup') {
        console.error('FATAL: Set a unique VIEW_SALT (at least 16 characters) in production.');
        process.exit(1);
    }
}

// Require SESSION_SECRET in production; generate a random one for dev with a loud warning
if (process.env.NODE_ENV === 'production') {
    if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
        console.error('FATAL: SESSION_SECRET must be set and at least 32 characters in production.');
        process.exit(1);
    }
}
if (!process.env.SESSION_SECRET) {
    process.env.SESSION_SECRET = crypto.randomBytes(48).toString('hex');
    console.warn('⚠️  WARNING: SESSION_SECRET not set — using random value. Sessions will not persist across restarts. Set SESSION_SECRET in .env.');
}

/**
 * Security Middleware - Helmet with per-request CSP nonces
 *
 * Strategy:
 * - Every HTML response is served through sendHtml() (below) which rewrites
 *   <script> and <style> tags to include a per-request nonce attribute.
 * - script-src uses 'nonce-<value>' plus explicit https origins (CDNs,
 *   challenges.cloudflare.com for Turnstile). We intentionally omit
 *   'strict-dynamic': Turnstile propagates a page nonce into nested challenge
 *   frames as script-src 'nonce-…' 'unsafe-eval' only, which blocks their own
 *   about:srcdoc inline scripts unless we avoid that propagation (see signup /
 *   login: api.js is loaded without a nonce so it is allowed by host instead).
 * - 'unsafe-inline' is DROPPED from script-src / style-src — injected <script>
 *   tags without a valid nonce will not execute.
 * - script-src-attr is 'none' — pages use delegated data-action handlers
 *   (blog-post-actions.js, admin-actions.js, delegated-actions.js).
 */
app.use((req, res, next) => {
    res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
    next();
});

const nonceDirective = (req, res) => `'nonce-${res.locals.cspNonce}'`;

// Cloudflare Turnstile ships its widget + iframe from challenges.cloudflare.com.
// Only loaded on /signup (via a runtime fetch) but CSP is set globally, so the
// hosts must be allowed whenever captcha is enabled. We add them unconditionally
// — they are well-known Cloudflare endpoints and pose no additional risk.
const TURNSTILE_HOST = 'https://challenges.cloudflare.com';

const cspDirectives = {
    defaultSrc: ["'self'"],
    styleSrc: ["'self'", nonceDirective, "https://cdnjs.cloudflare.com", "https://cdn.quilljs.com", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com", ...(IS_PRODUCTION ? [] : ["'unsafe-inline'"])],
    styleSrcElem: ["'self'", nonceDirective, "https://cdnjs.cloudflare.com", "https://cdn.quilljs.com", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com", ...(IS_PRODUCTION ? [] : ["'unsafe-inline'"])],
    // Block inline style="" attributes; use classes + CSSOM (data-color via image-fallback.js)
    styleSrcAttr: ["'none'"],
    scriptSrc: ["'self'", nonceDirective, "https://cdn.quilljs.com", "https://cdn.jsdelivr.net", TURNSTILE_HOST],
    scriptSrcElem: ["'self'", nonceDirective, "https://cdn.quilljs.com", "https://cdn.jsdelivr.net", TURNSTILE_HOST],
    workerSrc: ["'self'", 'blob:', TURNSTILE_HOST],
    // Block inline on* handlers; use delegated data-action listeners instead
    scriptSrcAttr: ["'none'"],
    fontSrc: ["'self'", "https://cdnjs.cloudflare.com", "https://fonts.gstatic.com"],
    imgSrc: ["'self'", "data:", "https:"],
    connectSrc: ["'self'", TURNSTILE_HOST, "https://ipapi.co", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com", "https://cdn.quilljs.com"],
    // Turnstile renders its challenge inside an iframe it injects. Without
    // allowing its host in frame-src/child-src the widget silently fails.
    frameSrc: ["'self'", TURNSTILE_HOST],
    childSrc: ["'self'", TURNSTILE_HOST],
    // The site is never framed (no embeds, no same-origin iframes). Locking
    // this to 'none' is the strongest clickjacking defense and also supersedes
    // the X-Frame-Options header for modern browsers.
    frameAncestors: ["'none'"],
    objectSrc: ["'none'"],
    manifestSrc: ["'none'"],
    mediaSrc: ["'self'", "blob:", "https:"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    // CSP violation reports feed a lightweight endpoint that logs (and
    // rate-limits) the reports. Helps detect injection attempts in prod.
    reportUri: ['/api/security/csp-report']
};
if (IS_PRODUCTION) {
    // Only upgrade if we aren't on localhost, otherwise dev environments get stuck in SSL errors.
    app.use((req, res, next) => {
        const host = req.get('host') || '';
        const isLocal = host.includes('localhost') || host.includes('127.0.0.1') || host.includes('::1');
        if (!isLocal) {
            res.setHeader('Content-Security-Policy', 'upgrade-insecure-requests');
        }
        next();
    });
}

app.use(helmet({
    contentSecurityPolicy: { directives: cspDirectives },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    // In production, send HSTS (1 year). 
    // WE STRICLY DISABLE this for localhost/127.0.0.1 to prevent dev lockout.
    hsts: IS_PRODUCTION
        ? {
            maxAge: 31536000,
            includeSubDomains: true,
            preload: true,
            // Skip HSTS header if host is localhost
            setIf: (req) => {
                const host = req.get('host') || '';
                return !host.includes('localhost') && !host.includes('127.0.0.1') && !host.includes('::1');
            }
        }
        : false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    permittedCrossDomainPolicies: { permittedPolicies: 'none' }
}));

// Restrict unused browser features to minimize attack surface.
app.use((req, res, next) => {
    // xr-spatial-tracking defaults to self-only; Turnstile probes WebXR inside
    // challenges.cloudflare.com iframes and logs violations without this allowlist.
    res.setHeader(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=(), payment=(), usb=(), xr-spatial-tracking=(self "https://challenges.cloudflare.com")'
    );
    next();
});

/** Static HTML root; pages are served via lib/send-html (CSP nonce injection). */
const PUBLIC_DIR = path.join(__dirname, 'public');

if (ENFORCE_HTTPS) {
    app.use((req, res, next) => {
        if (req.secure) return next();
        // Prefer the configured canonical origin so a forged Host header can't
        // bounce users through 301 to an attacker-controlled hostname.
        let target;
        const configuredBase = (process.env.BASE_URL || '').trim();
        if (configuredBase) {
            try {
                const parsed = new URL(configuredBase);
                if (parsed.protocol === 'https:') {
                    target = `${parsed.origin}${req.originalUrl}`;
                }
            } catch (_) { /* fall through */ }
        }
        if (!target) {
            const host = req.get('host');
            target = `https://${host}${req.originalUrl}`;
        }
        // Set HSTS on the redirect itself so browsers learn the policy even
        // before reaching the secure version of the page.
        const host = req.get('host') || '';
        const isLocal = host.includes('localhost') || host.includes('127.0.0.1') || host.includes('::1');
        if (!isLocal) {
            res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
        }
        return res.redirect(302, target);
    });
}

/**
 * General API Rate Limiter
 * 
 * Prevents abuse by limiting requests per IP address.
 * Configuration is lenient for development but should be tightened for production.
 * 
 * @config windowMs: 60000 - Time window in milliseconds (1 minute)
 * @config max: Counts every response so scraping/DoS cannot bypass the limit via only 2xx traffic.
 */
const limiter = createLimiter({
    prefix: 'api-general',
    windowMs: 1 * 60 * 1000, // 1 minute
    max: IS_PRODUCTION ? 400 : 1200,
    message: 'Too many requests from this IP, please try again later.',
    skipSuccessfulRequests: false,
    skipFailedRequests: false
});

// Apply rate limiting to all API routes
app.use('/api/', limiter);

/** Method-aware edge caps (IP-keyed; stacks with global /api/ limiter). */
const edgeApiReadLimiter = createIpLimiter('edge-api-read', 280, 900);
const edgeApiWriteLimiter = createIpLimiter('edge-api-write', 100, 350, 60 * 1000, {
    skip: skipPublicAnalyticsIngest,
});
app.use('/api/', methodRateLimit(edgeApiReadLimiter, edgeApiWriteLimiter));

const edgePostsLimiter = methodRateLimit(
    createIpLimiter('edge-posts-read', 140, 500),
    createIpLimiter('edge-posts-write', 45, 180)
);
const edgeUsersLimiter = methodRateLimit(
    createIpLimiter('edge-users-read', 120, 450),
    createIpLimiter('edge-users-write', 50, 200)
);
const edgeAdminLimiter = methodRateLimit(
    createIpLimiter('edge-admin-read', 100, 400),
    createIpLimiter('edge-admin-write', 55, 220)
);
const edgeNotificationsLimiter = methodRateLimit(
    createIpLimiter('edge-notifications-read', 90, 350),
    createIpLimiter('edge-notifications-write', 40, 160)
);
const edgeCommentsLimiter = methodRateLimit(
    createIpLimiter('edge-comments-read', 80, 300),
    createIpLimiter('edge-comments-write', 45, 180)
);
const edgeFollowsLimiter = methodRateLimit(
    createIpLimiter('edge-follows-read', 70, 280),
    createIpLimiter('edge-follows-write', 25, 100)
);
const edgeAnnouncementsLimiter = createIpLimiter('edge-announcements', 60, 240);
const edgeTwoFaLimiter = methodRateLimit(
    createIpLimiter('edge-2fa-read', 40, 160),
    createIpLimiter('edge-2fa-write', 25, 100)
);
const edgeAnalyticsLimiter = methodRateLimit(
    createIpLimiter('edge-analytics-read', 50, 200),
    createAnalyticsIngestIpLimiter('edge-analytics-write', 120, 400)
);
const edgePublicConfigLimiter = createIpLimiter('edge-public-config', 45, 180);

app.use('/api/posts', edgePostsLimiter);
app.use('/api/users', edgeUsersLimiter);
app.use('/api/admin', edgeAdminLimiter);
app.use('/api/admin/analytics', edgeAdminLimiter);
app.use('/api/notifications', edgeNotificationsLimiter);
app.use('/api/comments', edgeCommentsLimiter);
app.use('/api/follows', edgeFollowsLimiter);
app.use('/api/ignore', edgeFollowsLimiter);
app.use('/api/announcements', edgeAnnouncementsLimiter);
app.use('/api/2fa', edgeTwoFaLimiter);
app.use('/api/analytics', edgeAnalyticsLimiter);
app.use('/api/auth', methodRateLimit(
    createIpLimiter('edge-auth-read', 80, 320),
    createIpLimiter('edge-auth-write', 40, 160)
));
app.use('/api/contact', methodRateLimit(
    createIpLimiter('edge-contact-read', 50, 200),
    createIpLimiter('edge-contact-write', 12, 50)
));
app.use('/api/setup', methodRateLimit(
    createIpLimiter('edge-setup-read', 30, 120),
    createIpLimiter('edge-setup-write', 10, 40)
));

/**
 * CORS Configuration (early so API routes receive parsed body and CORS headers)
 *
 * Uses an allow-list so we can support multiple production hostnames (apex +
 * www, legacy domain, etc.) without having to rewrite code. Reflect the
 * allowed origin back; same-origin and tools without an Origin header (curl,
 * server-to-server) are allowed through.
 */
const CORS_ALLOWED_ORIGINS = require('./lib/cors-origins').resolveCorsAllowedOrigins(process.env, IS_PRODUCTION);

app.use(cors({
    origin(origin, callback) {
        // No Origin header (same-origin navigation, server-to-server, curl) — allow.
        if (!origin) return callback(null, true);
        if (CORS_ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
        // Disallowed origin: let the request proceed but DO NOT set
        // Access-Control-Allow-Origin. The browser will block the response
        // from the cross-origin caller, same as a CORS rejection. We avoid
        // throwing so a malicious Origin header can't trigger 500s (DoS).
        return callback(null, false);
    },
    credentials: true
}));

app.use(cookieParser());

/**
 * Body Parsing Middleware (must run before API routes that read req.body)
 *
 * Default JSON/urlencoded payloads are capped at 256 KB, which is more than
 * enough for every non-upload endpoint (posts, comments, wall messages all
 * have stricter server-side length limits anyway). Anything larger should
 * either be uploaded as multipart/form-data or explicitly bumped per-route.
 */
const DEFAULT_JSON_LIMIT = '256kb';
const jsonBodyParser = express.json({ limit: DEFAULT_JSON_LIMIT });
const urlencodedBodyParser = express.urlencoded({ extended: true, limit: DEFAULT_JSON_LIMIT });
app.use((req, res, next) => {
    // Only API endpoints need parsed request bodies.
    if (!req.path.startsWith('/api/')) return next();
    // Skip body parsing for methods that should not carry request payloads.
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

    const pathOnly = req.originalUrl.split('?')[0];
    // These endpoints define route-specific parsers with custom limits/types.
    if (pathOnly === '/api/setup' || pathOnly === '/api/security/csp-report') {
        return next();
    }

    const contentType = req.headers['content-type'] || '';
    if (contentType.includes('multipart/form-data')) {
        return next();
    }
    // Some request paths (or client behaviors) may result in an already-consumed
    // stream by the time this middleware runs. Avoid hard-failing on re-parse.
    if (req.readable === false || req.readableEnded) {
        if (req.body == null) req.body = {};
        return next();
    }

    const parser = req.is('application/json')
        ? jsonBodyParser
        : req.is('application/x-www-form-urlencoded')
            ? urlencodedBodyParser
            : null;

    if (!parser) return next();

    parser(req, res, (err) => {
        if (err && err.type === 'entity.too.large') {
            return res.status(413).json({ message: 'Request body too large.' });
        }
        return next(err);
    });
});

const { ensureCsrfToken } = require('./lib/csrf');
const {
    createSendHtml,
    injectNonce,
    injectCspNonceMeta,
} = require('./lib/send-html');
/** @type {(req: import('express').Request, res: import('express').Response, relPath: string, statusCode?: number) => void} */
let sendHtml;
const { mountCsrfProtection } = require('./lib/csrf-http');
const {
    getSetupComplete,
    setSetupComplete,
    isSetupInProgress,
    setSetupInProgress,
    isFirstRunSetupAssetRequest,
    startingUpHtml,
    createSetupGateMiddleware,
    buildSetupStatusPayload,
} = require('./lib/setup-state');

/**
 * Authentication Endpoint Rate Limiters
 *
 * We keep a broad limiter for all /api/auth traffic, plus a much stricter
 * login limiter that counts EVERY attempt (success or failure) so it also
 * blunts username-enumeration and credential-stuffing runs that happen to
 * produce occasional valid logins. Route-level limiters in routes/auth.js
 * still provide account-scoped lockout.
 */
const authLimiter = createLimiter({
    prefix: 'edge-auth-broad',
    windowMs: 1 * 60 * 1000, // 1 minute
    max: IS_PRODUCTION ? 30 : 120,
    message: 'Too many authentication attempts, please try again later.',
    skipSuccessfulRequests: false,
    skipFailedRequests: false
});

const loginLimiter = createLimiter({
    prefix: 'edge-auth-login',
    windowMs: 10 * 60 * 1000, // 10 minutes
    max: IS_PRODUCTION ? 10 : 100,
    message: 'Too many login attempts from this address. Please try again later.',
    // Count EVERY attempt from this IP to prevent credential-stuffing.
    skipSuccessfulRequests: false,
    skipFailedRequests: false,
    handler: (req, res) => {
        res.set('Retry-After', '600');
        res.status(429).json({
            message: 'Too many login attempts. Please try again in a few minutes.',
            retryAfter: 600
        });
    }
});

const registerLimiter = createLimiter({
    prefix: 'edge-auth-register',
    windowMs: 60 * 60 * 1000, // 1 hour
    max: IS_PRODUCTION ? 5 : 50,
    message: 'Too many accounts created from this address. Please try again later.',
    skipSuccessfulRequests: false,
    skipFailedRequests: false
});

// Apply stricter limits to the specific dangerous endpoints BEFORE the general
// authLimiter attaches, so the per-endpoint caps always take priority.
app.use('/api/auth/login', loginLimiter);
app.use('/api/auth/register', registerLimiter);
app.use('/api/auth', authLimiter);

/**
 * Contact API Rate Limiters
 *
 * New tickets: 1 POST /api/contact per IP per 10 minutes (matched in routes/contact.js).
 * Other contact writes (thread replies, etc.) use a separate looser edge cap so users
 * can still reply shortly after submitting a request.
 */
const contactFormSubmitLimiter = createLimiter({
    prefix: 'edge-contact-form',
    windowMs: 10 * 60 * 1000,
    max: 1,
    message: 'Too many contact requests from this IP. Please try again later.',
    skipSuccessfulRequests: false,
        skipFailedRequests: false, // Count invalid payloads so probing cannot bypass the limiter
    handler: (req, res) => {
        res.set('Retry-After', '600');
        res.status(429).json({
            message: 'Only one contact request per address is allowed every 10 minutes. Please try again later.',
            retryAfter: 600,
        });
    },
});

const contactAuxWriteLimiter = createLimiter({
    prefix: 'edge-contact-write',
    windowMs: 15 * 60 * 1000,
    max: 8,
    message: 'Too many contact writes from this IP. Please try again later.',
    skipSuccessfulRequests: false,
    skipFailedRequests: false,
});

const contactReadLimiter = createLimiter({
    prefix: 'edge-contact-read',
    windowMs: 15 * 60 * 1000,
    max: 100, // GET thread / my-tickets; routes/contact.js adds per-route caps on top
    skipSuccessfulRequests: false,
    skipFailedRequests: false,
});

app.use('/api/contact', (req, res, next) => {
    if (isContactRateLimitDisabled()) return next();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        return contactReadLimiter(req, res, next);
    }
    const pathNoQuery = req.originalUrl.split('?')[0];
    const normalized = (pathNoQuery.replace(/\/+$/, '') || '/');
    if (normalized === '/api/contact') {
        return contactFormSubmitLimiter(req, res, next);
    }
    return contactAuxWriteLimiter(req, res, next);
}, contactRoutes);

/**
 * Session Configuration
 * 
 * Configures Express session middleware for server-side session management.
 * Aligns with session security standards: timeout, httpOnly, secure, SameSite.
 * 
 * @config secret: Session signing secret from environment variable
 * @config resave: false - Don't save session if unmodified
 * @config saveUninitialized: false - Don't create session until something stored
 * @config cookie.secure: from lib/cookie-secure.js (SESSION_COOKIE_SECURE + NODE_ENV)
 * @config cookie.httpOnly: true - Prevents client-side JavaScript access
 * @config cookie.sameSite: 'strict' - CSRF protection
 * @config cookie.maxAge: Session timeout (default 24 hours)
 */
app.use(sessionMiddleware);

// Initialize Passport
app.use(passport.initialize());
app.use(passport.session());

// CSRF after session so tokens are session-bound
mountCsrfProtection(app, { createIpLimiter });

/**
 * First-Run Setup Wizard
 *
 * Runs before page routes and express.static. Until a user has the admin role, browsers
 * are redirected to /setup (so GET / cannot serve index.html first).
 * State lives in lib/setup-state.js.
 */

/** Robust COUNT(*) read for mysql2 + pg (bigint / string / Row shape). */
function readAggregateCnt(rows) {
    if (!rows || !rows.length || !rows[0]) return 0;
    const row = rows[0];
    const raw = row.cnt != null ? row.cnt : (row.CNT != null ? row.CNT : Object.values(row)[0]);
    if (raw == null || raw === '') return 0;
    if (typeof raw === 'bigint') return Number(raw);
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
}

/**
 * First-run setup sets `users.is_admin` but must also attach the seeded `admin` RBAC role.
 * Uses explicit per-dialect SQL + resolved role id (avoids relying on INSERT IGNORE rewriting).
 */
async function ensureSetupAdminRoleAssigned(adminUserId) {
    const uid = Number(adminUserId);
    if (!uid || !Number.isFinite(uid)) return;
    try {
        const [roleRows] = await pool.execute(
            'SELECT id FROM roles WHERE name = ? LIMIT 1',
            ['admin']
        );
        const row0 = roleRows && roleRows[0];
        const rid = row0 && row0.id != null ? Number(row0.id) : NaN;
        if (!Number.isFinite(rid)) {
            console.error('Setup RBAC: no role named "admin" — run npm run init-db.');
            return;
        }
        if (getDriver() === 'postgres') {
            await pool.execute(
                `INSERT INTO user_roles (user_id, role_id, assigned_by)
                 VALUES (?, ?, ?) ON CONFLICT (user_id, role_id) DO NOTHING`,
                [uid, rid, uid]
            );
        } else {
            await pool.execute(
                'INSERT IGNORE INTO user_roles (user_id, role_id, assigned_by) VALUES (?, ?, ?)',
                [uid, rid, uid]
            );
        }
        const [check] = await pool.execute(
            'SELECT COUNT(*) AS cnt FROM user_roles WHERE user_id = ? AND role_id = ?',
            [uid, rid]
        );
        if (readAggregateCnt(check) < 1) {
            console.error(`Setup RBAC: user_id=${uid} is not linked to admin role_id=${rid} after insert.`);
        }
    } catch (e) {
        console.error('Setup RBAC: failed to assign admin role:', e && e.message ? e.message : e);
    }
}

async function checkSetupComplete() {
    try {
        const [rbacRows] = await pool.execute(
            `SELECT COUNT(*) AS cnt FROM user_roles ur JOIN roles r ON ur.role_id = r.id WHERE r.name = 'admin'`
        );
        const rbacCnt = readAggregateCnt(rbacRows);
        if (rbacCnt > 0) {
            setSetupComplete(true);
            console.log(`First-run check: rbac admin roles=${rbacCnt} → setup_complete=true`);
            return;
        }
        // CAST works across tinyint/smallint/boolean-ish admin flags. PG has no “SIGNED”.
        const legacySql = getDriver() === 'postgres'
            ? `SELECT COUNT(*) AS cnt FROM users WHERE COALESCE(CAST(is_admin AS INTEGER), 0) != 0`
            : `SELECT COUNT(*) AS cnt FROM users WHERE COALESCE(CAST(is_admin AS SIGNED INTEGER), 0) != 0`;
        const [legacyRows] = await pool.execute(legacySql);
        const legacyCnt = readAggregateCnt(legacyRows);
        setSetupComplete(legacyCnt > 0);
        console.log(
            `First-run check: rbac=0 legacy is_admin=${legacyCnt} DB=${getDriver()} → setup_complete=${getSetupComplete()}`
        );
    } catch (e) {
        console.error(
            'First-run setup DB check FAILED (treating as “no admins” → setup wizard):',
            e && e.message ? e.message : e
        );
        setSetupComplete(false);
    }
}

void checkSetupComplete();

/** Ensures idempotent schema patches before handling traffic (tests + production). */
const startupSchemaPromise = (async () => {
    try {
        await ensureUserSchemaColumns((sql) => pool.execute(sql));
        await ensureSoftDeleteSchemaColumns((sql) => pool.execute(sql));
        await ensurePostCountSchemaColumns((sql) => pool.execute(sql));
        try {
            const n = await backfillAllPostCounts();
            if (n > 0) console.log(`Post engagement counts backfilled for ${n} posts.`);
        } catch (err) {
            console.warn('Post count backfill skipped:', err.message || err);
        }
        await ensurePostRevisionsSchema((sql) => pool.execute(sql));
        await ensureProfileStatsSchemaColumns((sql) => pool.execute(sql));
        await ensureNotificationsSchemaColumns((sql) => pool.execute(sql));
        await ensureMutesSchema((sql) => pool.execute(sql));
        await ensureContactSchemaColumns((sql) => pool.execute(sql));
        await ensureCorePermissions(pool);
    } catch (error) {
        console.warn('Startup schema setup failed:', error.message || error);
    }
})();

if (process.env.NODE_ENV !== 'test') {
    startAnalyticsFlushLoop();
    try {
        // Load session-invalidate first so the peer Map-clear listener is registered.
        require('./lib/session-invalidate');
        const { startCacheInvalidateBus } = require('./lib/cache-invalidate-bus');
        startCacheInvalidateBus();
    } catch (err) {
        console.warn('Cache invalidate bus not started:', err && err.message ? err.message : err);
    }
}

/** Used by GET /setup and GET /setup.html so direct .html links respect setup state. */
function respondSetupWizardPage(req, res) {
    const state = getSetupComplete();
    if (state === true) return res.redirect(302, '/');
    if (state === null) {
        return res.status(503).type('html').send(startingUpHtml('Checking setup status…'));
    }
    if (sendReaderShell(req, res, 200, null, { noindex: true })) return;
    sendHtml(req, res, 'setup.html');
}

const setupStatusLimiter = createIpLimiter('edge-setup-status', 30, 120);
app.get('/api/setup/status', setupStatusLimiter, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(buildSetupStatusPayload());
});

app.get('/setup', htmlPageLimiter, respondSetupWizardPage);

app.use(publicHtmlRedirectMiddleware);

const setupLimiter = createLimiter({
    prefix: 'rte-setup',
    windowMs: 60 * 60 * 1000,
    max: 8,
    message: { message: 'Too many setup attempts. Please try again later.' },
});

app.post('/api/setup', setupLimiter, express.json({ limit: '32kb' }), async (req, res) => {
    if (getSetupComplete() === true) {
        return res.status(403).json({ message: 'Setup has already been completed.' });
    }

    const setupSecret = String(process.env.SETUP_SECRET || '').trim();
    const allowOpenSetup = process.env.ALLOW_OPEN_SETUP === 'true' && process.env.NODE_ENV !== 'production';

    if (process.env.NODE_ENV === 'production' && !setupSecret) {
        return res.status(503).json({ message: 'Server setup is not configured (SETUP_SECRET missing).' });
    }
    if (!setupSecret && !allowOpenSetup) {
        return res.status(503).json({
            message: 'SETUP_SECRET is required to complete setup. Set ALLOW_OPEN_SETUP=true only for local development.',
        });
    }
    if (setupSecret) {
        const provided = String(
            (req.body && req.body.setup_secret) || req.headers['x-setup-secret'] || ''
        ).trim();
        if (!timingSafeCompare(provided, setupSecret)) {
            return res.status(403).json({ message: 'Invalid setup secret.' });
        }
    }

    const { username, email, password, siteName, siteTagline } = req.body;

    const normalizedUsername = String(username || '').trim().toLowerCase();
    if (!normalizedUsername || normalizedUsername.length < 3 || !/^[a-z0-9_]+$/.test(normalizedUsername)) {
        return res.status(400).json({ message: 'Username must be 3+ characters (letters, numbers, underscores).' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ message: 'Valid email is required.' });
    }
    if (!password || password.length < 8) {
        return res.status(400).json({ message: 'Password must be at least 8 characters.' });
    }
    const pwCheck = validatePasswordStrength(password, { username: normalizedUsername, email });
    if (!pwCheck.ok) {
        return res.status(400).json({ message: pwCheck.reason });
    }

    if (isSetupInProgress()) {
        return res.status(429).json({ message: 'Setup is already in progress. Please wait a moment and try again.' });
    }

    setSetupInProgress(true);
    let setupLockHeld = false;
    try {
        setupLockHeld = await tryAcquireSetupLock();
        if (!setupLockHeld) {
            return res.status(429).json({ message: 'Setup is already in progress. Please wait a moment and try again.' });
        }

        const [adminNow] = await pool.execute(
            `SELECT COUNT(*) as cnt
             FROM users
             WHERE is_admin = TRUE`
        );
        if (readAggregateCnt(adminNow) > 0) {
            setSetupComplete(true);
            return res.status(403).json({ message: 'Setup has already been completed.' });
        }

        let rbacAdminCount = 0;
        try {
            const [rbacRows] = await pool.execute(
                `SELECT COUNT(*) as cnt FROM user_roles ur JOIN roles r ON ur.role_id = r.id WHERE r.name = 'admin'`
            );
            rbacAdminCount = rbacRows && rbacRows[0] ? Number(rbacRows[0].cnt) : 0;
        } catch (_) {
            /* roles tables missing on broken schema — fall through to INSERT guard */
        }
        if (rbacAdminCount > 0) {
            setSetupComplete(true);
            return res.status(403).json({ message: 'Setup has already been completed.' });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const [result] = await pool.execute(
            `INSERT INTO users (username, email, password, first_name, last_name, display_name, bio, is_admin, is_verified, email_verified)
             SELECT ?, ?, ?, 'Admin', 'User', ?, 'Platform administrator.', TRUE, TRUE, TRUE
             WHERE NOT EXISTS (SELECT 1 FROM users WHERE is_admin = TRUE)`,
            [normalizedUsername, email, hashedPassword, normalizedUsername]
        );
        // Prefer insertId (RETURNING * on Postgres). Fall back to affectedRows + lookup
        // so a half-applied shim can never mark setup complete without RBAC.
        let adminUserId = result && result.insertId ? Number(result.insertId) : 0;
        if (!adminUserId && result && Number(result.affectedRows) > 0) {
            const [adminRows] = await pool.execute(
                'SELECT id FROM users WHERE is_admin = TRUE ORDER BY id ASC LIMIT 1'
            );
            adminUserId = adminRows && adminRows[0] ? Number(adminRows[0].id) : 0;
        }
        if (!adminUserId) {
            setSetupComplete(true);
            return res.status(403).json({ message: 'Setup has already been completed.' });
        }

        await ensureSetupAdminRoleAssigned(adminUserId);

        if (siteName && siteName.trim()) {
            const upsertSql = getDriver() === 'postgres'
                ? `INSERT INTO site_settings (key, value) VALUES ('site_name', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
                : "INSERT INTO site_settings (`key`, value) VALUES ('site_name', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)";
            await pool.execute(upsertSql, [siteName.trim()]);
        }

        if (siteTagline && siteTagline.trim()) {
            const upsertSql = getDriver() === 'postgres'
                ? `INSERT INTO site_settings (key, value) VALUES ('site_tagline', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
                : "INSERT INTO site_settings (`key`, value) VALUES ('site_tagline', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)";
            await pool.execute(upsertSql, [siteTagline.trim()]);
        }

        let defaultPostContent = '';
        try {
            const sql = getDriver() === 'postgres'
                ? "SELECT value FROM site_settings WHERE key = 'default_blog_post'"
                : "SELECT value FROM site_settings WHERE `key` = 'default_blog_post'";
            const [settingsRows] = await pool.execute(sql);
            if (settingsRows && settingsRows.length > 0 && settingsRows[0].value) {
                defaultPostContent = settingsRows[0].value;
            }
        } catch (e) {
            console.error('Failed to load default_blog_post from site_settings:', e.message);
        }

        if (!defaultPostContent) {
            defaultPostContent = `<h2>Introducing your NEW Blog site!</h2><p>A place where innovative and thought-provoking content is born. This space is where ideas and conversations will live. To better the future of all and create an environment where we can all share ideas.</p><h3>--- Provided to you by Z0Group ---</h3><p>This platform will host tutorials, project breakdowns, insights, and tools and systems powering your new blog site.</p><p><br /></p><h2>Core Blog Features:</h2><ul><li>User Authentication</li><li>Blog Posts</li><li>Reactions</li><li>Comments System</li><li>Wall Messages</li><li>User Profiles</li><li>Follow System</li><li>Notifications</li></ul><p><br /></p><h2>Administrator Controls:</h2><ul><li>Dashboard</li><li>User/Post Management</li><li>Role-Based Access Control</li><li>Analytics</li><li>Punishment History</li><li>Activity Logging</li></ul><p><br /></p><h3>User Setting &amp; Profile Management:</h3><p>My Profile -&gt; Account settings -&gt; Profile -&gt; Change Picture or Banner Image (<em><u>Change Picture/Banner Image Update BIO and Name</u></em>)</p><p>Account settings -&gt; Security (<em><u>To Change Password</u></em>)</p><p>Account settings -&gt; Social Links (<em><u>Link your Socials or Custom Links</u></em>)</p><p>Account settings -&gt; Contributor Access (<em><u>enter provided code to become Contributor</u></em>)</p><p>Account settings -&gt; Danger Zone (<em><u>Disable or Delete Account</u></em>)</p><p><br /></p><h3>Contributer Tools:</h3><p>Contributor Panel -&gt; Write a New Post -&gt; Enter Details -&gt; Publish (<em><u>Edit Existing Posts</u></em>)</p><p><br /></p><h3>Admin Panel:</h3><p>Admin Panel -&gt; Dashboard (<em><u>Shows Analytics</u></em>)</p><p>Admin Panel -&gt; Posts (<em><u>Able to Edit or Remove Unwanted Posts</u></em>)</p><p>Admin Panel -&gt; Users (<em><u>Manage Users</u></em>)</p><p>Admin Panel -&gt; Comments (<em><u>Manage Comments</u></em>)</p><p>Admin Panel -&gt; Wall Comments (<em><u>Manage Wall Comments</u></em>)</p><p>Admin Panel -&gt; Contact Requests (<em><u>Manage Contact Form Submissions</u></em>)</p><p>Admin Panel -&gt; Analytics (<em><u>More Detailed Analytical View</u></em>)</p><p>Admin Panel -&gt; <em><u>User Activity</u></em></p><p>Admin Panel -&gt; Roles (<em><u>Manage and Edit Roles</u></em>)</p><p>Admin Panel -&gt; Moderation (<em><u>Approve Pending Comments</u></em>)</p><p>Admin Panel -&gt; Staff Actions (<em><u>A Log of staff actions</u></em>)</p><p>Admin Panel -&gt; Punishments (<em><u>Bans, warnings, or related actions</u></em>)</p><p>Admin Panel -&gt; Categories (<em><u>Change Categories Given</u></em>)</p><p>Admin Panel -&gt; <em><u>Announcements</u></em></p><p>Admin Panel -&gt; Audit Log (<em><u>Authentication and other Security Logs</u></em>)</p><p>Admin Panel -&gt; Settings (<em><u>Different Settings for Site and Email</u></em>)</p><p>Admin Panel -&gt; Contributor Codes (<em><u>Assign Contributor Codes</u></em>)</p><p>Admin Panel -&gt; Terminal (<em><u>Terminal style admin commands</u></em>)</p><p><br /></p><p>This blog site is fully operational and ready to make your own. Start by customizing your profile, after which try creating your own post. See where this takes you, and as you continue to build and bring more people to contribiute, the admin panel will help you manage it with ease.</p>`;
        }

        const title = 'Welcome to Your New Blog Site';
        const slug = 'welcome-to-your-new-blog-site';
        const excerpt = 'Welcome to your brand new blogging platform. Discover all the features and tools available to you.';

        await pool.execute(
            `INSERT INTO posts (title, slug, content, excerpt, author_id, status, category, published_at)
             VALUES (?, ?, ?, ?, ?, 'published', 'General', NOW())`,
            [title, slug, defaultPostContent, excerpt, adminUserId]
        );

        setSetupComplete(true);
        console.log(`Setup complete: admin user '${normalizedUsername}' created (id=${adminUserId}).`);
        res.json({ message: 'Setup complete! You can now log in.' });
    } catch (error) {
        console.error('Setup error:', error);
        if (isDuplicateKeyError(error)) {
            return res.status(409).json({ message: 'That username or email is already taken.' });
        }
        res.status(500).json({ message: 'Setup failed. Check server logs.' });
    } finally {
        if (setupLockHeld) {
            await releaseSetupLock();
        }
        setSetupInProgress(false);
    }
});

app.use(createSetupGateMiddleware());

/**
 * Route: Individual Blog Post Page
 * 
 * Serves the blog post via EJS for SEO-friendly server-side rendering.
 * Metadata is injected for OpenGraph and Twitter cards.
 */
function coerceBlogTagsForSeo(raw) {
    if (raw == null) return [];
    if (Array.isArray(raw)) return raw.filter(Boolean).map(String);
    if (typeof raw === 'object') {
        let asJson = raw;
        try {
            if (typeof asJson.toJSON === 'function') asJson = asJson.toJSON();
            if (Array.isArray(asJson)) return asJson.map(String).filter(Boolean);
        } catch (_) { /* ignore */ }
        return [];
    }
    if (typeof raw === 'string') {
        const s = raw.trim();
        if (!s) return [];
        if (s.startsWith('[')) {
            try {
                const p = JSON.parse(s);
                if (Array.isArray(p)) return p.map(String).filter(Boolean);
            } catch (_) { /* comma-separated fallback */ }
        }
        return s.split(',').map((x) => x.trim()).filter(Boolean);
    }
    return [];
}

const ssrBlogLimiter = createIpLimiter('ssr-blog', 90, 350);
app.get('/blogs/:slug', ssrBlogLimiter, async (req, res) => {
    try {
        const { slug } = req.params;
        const listVer = await getListVersion();
        const cacheKey = ssrCacheKey(slug, listVer);
        const { value: post, hit } = await getOrLoad(cacheKey, TTL_DETAIL, async () => {
            const [rows] = await pool.execute(`
            SELECT p.*, u.username as author_username, u.display_name as author_display_name, u.profile_picture as author_avatar
            FROM posts p
            JOIN users u ON p.author_id = u.id
            WHERE p.slug = ? AND p.status = 'published'
        `, [slug]);
            return rows[0] || null;
        });

        if (!post) {
            // If it's a number, it might be an old ID - but user specifically asked NOT to support/redirect them
            // so we just 404.
            return sendHtml(req, res, 'blog-post.html', 404);
        }

        // The reader shell loads the post from the API, which records the view.
        // Its head still gets this article's title, description, canonical,
        // Open Graph / Twitter tags and JSON-LD, so link previews and search
        // results match the old server-rendered page.
        if (readerShellReady()) {
            const shellBase = getPublicBaseUrl(req);
            const shellOrigin = stripTrailingSlashes(shellBase);
            const shellCanonical = `${shellOrigin}/blogs/${slug}`;
            const shellDescription = seoPlainSnippet(
                typeof post.excerpt === 'string' && post.excerpt.trim() ? post.excerpt : post.content,
                158
            );
            const shellImage = resolveFeaturedImageUrl(shellBase, post.featured_image);
            const shellAuthor = post.author_display_name || post.author_username || 'Contributor';
            const shellPublished = new Date(post.published_at || post.created_at || Date.now()).toISOString();
            const shellModified = post.updated_at ? new Date(post.updated_at).toISOString() : shellPublished;
            const shellAuthorPerson = { '@type': 'Person', name: shellAuthor };
            if (post.author_username) {
                shellAuthorPerson.url = `${shellOrigin}/user/${encodeURIComponent(post.author_username)}`;
            }
            return sendReaderShell(req, res, 200, {
                title: `${post.title || 'Blog post'} · 3Z0`,
                shareTitle: post.title || 'Blog post',
                description: shellDescription,
                canonicalUrl: shellCanonical,
                image: shellImage,
                type: 'article',
                author: shellAuthor,
                keywords: coerceBlogTagsForSeo(post.tags),
                publishedTime: shellPublished,
                modifiedTime: shellModified,
                section: post.category || undefined,
                jsonLd: {
                    '@context': 'https://schema.org',
                    '@type': 'BlogPosting',
                    headline: post.title || 'Blog post',
                    description: shellDescription || undefined,
                    url: shellCanonical,
                    datePublished: shellPublished,
                    dateModified: shellModified,
                    image: shellImage ? [shellImage] : undefined,
                    author: shellAuthorPerson,
                    publisher: {
                        '@type': 'Organization',
                        name: '3Z0',
                        logo: { '@type': 'ImageObject', url: `${shellOrigin}/assets/3z0.png` },
                    },
                    mainEntityOfPage: { '@type': 'WebPage', '@id': shellCanonical },
                },
            });
        }

        const livePost = { ...post };
        await recordPostViewForRequest(livePost, req);

        const baseUrl = getPublicBaseUrl(req);
        const displayFeaturedImage = resolveFeaturedImageUrl(baseUrl, livePost.featured_image, null);
        const safePost = {
            ...livePost,
            content: preparePostContentForDisplay(livePost.content),
            excerpt: typeof livePost.excerpt === 'string' ? sanitize(livePost.excerpt) : '',
            // Empty when missing — do not force the site logo into the article hero.
            featured_image: displayFeaturedImage,
        };
        const metaDescription = seoPlainSnippet(safePost.excerpt || safePost.content, 158);
        const keywordTags = coerceBlogTagsForSeo(post.tags);
        const canonicalUrl = `${stripTrailingSlashes(baseUrl)}/blogs/${slug}`;
        const ogImageAbsolute = resolveFeaturedImageUrl(baseUrl, post.featured_image);

        const originStripped = stripTrailingSlashes(baseUrl);
        const publishedIso =
            post.published_at || post.created_at
                ? new Date(post.published_at || post.created_at).toISOString()
                : new Date(post.created_at).toISOString();
        const modifiedIso = post.updated_at ? new Date(post.updated_at).toISOString() : publishedIso;

        const authorPerson = {
            '@type': 'Person',
            name: post.author_display_name || post.author_username || 'Contributor',
        };
        if (post.author_username) {
            authorPerson.url = `${originStripped}/user/${encodeURIComponent(post.author_username)}`;
        }

        const structuredArticle = {
            '@context': 'https://schema.org',
            '@type': 'BlogPosting',
            headline: post.title || 'Blog post',
            description: metaDescription || undefined,
            url: canonicalUrl,
            datePublished: publishedIso,
            dateModified: modifiedIso,
            image: ogImageAbsolute ? [ogImageAbsolute] : undefined,
            author: authorPerson,
            publisher: {
                '@type': 'Organization',
                name: '3Z0',
                logo: {
                    '@type': 'ImageObject',
                    url: `${originStripped}/assets/3z0.png`,
                },
            },
            mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
        };

        res.render(
            'blog-post',
            {
                post: safePost,
                baseUrl,
                metaDescription,
                keywordTags,
                canonicalUrl,
                ogImageAbsolute,
                structuredArticle,
                safeJsonLd: safeJsonForHtml(structuredArticle),
                publishedIso,
                modifiedIso,
            },
            (err, html) => {
                if (err) {
                    console.error('SSR Blog Post Render Error:', err);
                    return sendHtml(req, res, 'blog-post.html');
                }
                const nonce = res.locals.cspNonce || crypto.randomBytes(16).toString('base64');
                let body = injectCspNonceMeta(injectNonce(html, nonce), nonce);
                body = applyPublicHtmlSeo(body, baseUrl);
                res.set('Content-Type', 'text/html; charset=utf-8');
                res.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=3600');
                res.set('X-Cache', hit ? 'HIT' : 'MISS');
                res.send(body);
            }
        );
    } catch (error) {
        console.error('SSR Blog Post Error:', error);
        sendHtml(req, res, 'blog-post.html');
    }
});

/**
 * Route: Notifications Page
 * 
 * Serves the notifications HTML page for user notification management.
 * 
 * @route GET /notifications
 * @route GET /notifications.html
 */
app.get('/notifications', htmlPageLimiter, (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'notifications.html');
});

// /test-notifications endpoint removed for production hardening

/**
 * Legacy health URL — same contract as older monitors (DB ping only).
 * Prefer GET /health (liveness) + GET /ready (dependencies) for new setups.
 * @route GET /api/health
 */
const apiHealthLimiter = createIpLimiter('api-health', 60, 300);
app.get('/api/health', apiHealthLimiter, (req, res) => {
    pool.execute('SELECT 1')
        .then(() => res.set('Cache-Control', 'no-store').json({ status: 'ok', timestamp: new Date().toISOString() }))
        .catch((err) => {
            console.error('Health check DB error:', err);
            res.status(503).set('Cache-Control', 'no-store').json({ status: 'unhealthy', timestamp: new Date().toISOString() });
        });
});


/**
 * Ensure uploads directory exists (files are gitignored; 404s mean files are missing locally).
 */
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}
try {
    fs.accessSync(uploadsDir, fs.constants.W_OK);
} catch {
    console.error(
        `[uploads] Directory is not writable by this process: ${uploadsDir}. ` +
        'Profile pictures and post images will fail until ownership is fixed ' +
        '(e.g. sudo chown -R www-data:www-data uploads).'
    );
}
/**
 * Maintenance mode: return 503 for non-admin, non-asset routes when maintenance_mode is '1'.
 * Must run BEFORE express.static so HTML page requests are blocked.
 * Allows static assets (CSS/JS/images/fonts) and admin + auth APIs through.
 */
const SETTINGS_CACHE_MS = 60000;

function sendMaintenancePage(res) {
    const nonce = res.locals.cspNonce || crypto.randomBytes(16).toString('base64');
    return res.status(503).set('Retry-After', '60').type('html').send(
        `<!DOCTYPE html><html><head><title>Maintenance</title>` +
        `<style nonce="${nonce}">body{background:#0a0a0f;color:#f1f5f9;font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;}` +
        `.box{max-width:420px;padding:2rem;}.icon{font-size:3rem;margin-bottom:1rem;}h1{margin:0 0 0.5rem;}p{color:#94a3b8;}</style></head>` +
        `<body><div class="box"><div class="icon">&#128295;</div><h1>Under Maintenance</h1><p>We're making some improvements. Please check back shortly.</p></div></body></html>`
    );
}

function checkMaintenanceMode(req, res, next) {
    // Always allow: admin paths, auth API (so admin can log in), static assets, setup
    if (isAdminUiPath(req.path) || isLegacyAdminPath(req.path)) return next();
    if (req.path.startsWith('/api/auth')) return next();
    if (req.path.startsWith('/api/health')) return next();
    if (req.path === '/health' || req.path === '/ready') return next();
    if (req.path === '/robots.txt' || req.path === '/sitemap.xml') return next();
    if (req.path.startsWith('/api/settings')) return next();
    if (req.path === '/setup' || req.path === '/setup.html' || req.path === '/api/setup' || req.path === '/api/setup/status') return next();
    // Let static assets through so maintenance page can still load CSS/JS/images
    if (/\.(css|js|png|jpg|jpeg|gif|svg|ico|woff2?|ttf|eot|map)$/.test(req.path)) return next();
    if (req.path.startsWith('/assets/') || req.path.startsWith('/styling/') || req.path.startsWith('/js/')) return next();

    const now = Date.now();
    const ipLock = getIpLockSettings();
    if (!ipLock.at || now - ipLock.at > SETTINGS_CACHE_MS) {
        void refreshSiteSettingsBundle();
    }
    if (isMaintenanceMode()) return sendMaintenancePage(res);
    return next();
}
app.use(checkMaintenanceMode);

/**
 * Static File Serving
 * Serves static files with cache headers for assets and uploads.
 */
const cacheMaxAge = '1d';
const longCacheMaxAge = '30d';

app.use('/uploads', uploadServeLimiter, express.static(uploadsDir, {
    maxAge: longCacheMaxAge,
    setHeaders: (res, path) => {
        if (path.match(/\.(webp|jpg|jpeg|png|gif|svg)$/)) {
            res.setHeader('Cache-Control', 'public, max-age=2592000, must-revalidate');
        }
    }
}));

// Browsers always request /favicon.ico — serve PNG bytes (some proxies mishandle 302).
const FAVICON_SOURCE = path.join(PUBLIC_DIR, 'assets', '3z0.png');
const faviconLimiter = createIpLimiter('favicon', 120, 500);
app.get('/favicon.ico', faviconLimiter, (req, res) => {
    res.type('png');
    res.set('Cache-Control', 'public, max-age=604800');
    res.sendFile(FAVICON_SOURCE, (err) => {
        if (err && !res.writableEnded) res.status(404).end();
    });
});

/** Dynamic robots.txt so Sitemap stays aligned with configured BASE_URL. */
function buildRobotsTxt(req) {
    const origin = stripTrailingSlashes(getPublicBaseUrl(req));
    const adminPath = (ADMIN_BASE_PATH || '/admin').replace(/\/+$/, '') || '/admin';
    const lines = [
        'User-agent: *',
        'Allow: /',
        `Disallow: ${adminPath}`,
        'Disallow: /api/',
        'Disallow: /setup',
        'Disallow: /login',
        'Disallow: /signup',
        'Disallow: /forgot-password',
        'Disallow: /reset-password',
        'Disallow: /account',
        'Disallow: /notifications',
        'Disallow: /contact/thread/',
        '',
        `Sitemap: ${origin}/sitemap.xml`,
        ''
    ];
    return lines.join('\n');
}

app.get('/robots.txt', htmlPageLimiter, (req, res) => {
    res.type('text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buildRobotsTxt(req));
});

/**
 * Serve everything under /public as static, EXCEPT top-level .html pages
 * and the /admin tree (both must go through explicit routes so the nonce
 * injector runs). /admin client assets (.js/.css/etc.) still get served
 * statically via a dedicated mount below.
 *
 * Using public/ as the static root is an allowlist: only files that live
 * inside /public are reachable, so accidental exposure of .env, source,
 * or config is impossible from this middleware.
 */
const publicStatic = express.static(PUBLIC_DIR, {
    maxAge: '1h',
    index: false,
    // dotfiles blocked by default; leaving as default
    setHeaders: (res, filePath) => {
        setPublicStaticCacheHeaders(res, filePath);
    }
});

app.use((req, res, next) => {
    // HTML requests flow through sendHtml() so the CSP nonce is injected.
    // Legacy /foo.html URLs are redirected by publicHtmlRedirectMiddleware.
    // /admin is handled separately by admin-specific routes below.
    if (/\.html?$/i.test(req.path)) {
        if (isAdminUiPath(req.path) || isLegacyAdminPath(req.path)) return next();
        // Strip leading slash so sendHtml() resolves under /public and its
        // path-traversal guard applies. Only GET/HEAD receive HTML bodies.
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const relHtml = req.path.replace(/^\//, '');
        if (/^setup\.html$/i.test(relHtml)) return respondSetupWizardPage(req, res);
        return sendHtml(req, res, relHtml);
    }
    if (isAdminUiPath(req.path) || isLegacyAdminPath(req.path)) return next();
    publicStatic(req, res, next);
});

/**
 * Admin auth + /admin static MUST be registered before express.static(__dirname),
 * otherwise files under ./admin are served publicly from the project root.
 */
/**
 * Sanitize redirect URL to prevent open redirect attacks.
 */
function safeRedirectUrl(url) {
    if (typeof url !== 'string') return '/login';
    const trimmed = url.trim();
    // Reject:
    //  - anything not starting with '/'
    //  - protocol-relative URLs ('//evil.com')
    //  - backslash variants ('/\\evil.com') — browsers normalize '\\' to '/'
    //    so '/\\evil.com' becomes '//evil.com' and open-redirects.
    //  - control characters / whitespace-smuggling ('/%09//evil.com' after decode)
    if (!trimmed.startsWith('/')) return '/login';
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.startsWith('\\')) return '/login';
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) return '/login';
    return '/login?redirect=' + encodeURIComponent(trimmed);
}

function getPublicBaseUrl(req) {
    const configuredBase = (process.env.BASE_URL || '').trim();
    if (configuredBase) {
        try {
            const parsed = new URL(configuredBase);
            const isLocalHost = ['localhost', '127.0.0.1'].includes(parsed.hostname);
            if (!isLocalHost) {
                return parsed.origin;
            }
        } catch (_) {
            // Ignore malformed BASE_URL and fall back to request host below.
        }
    }
    return `${req.protocol}://${req.get('host')}`;
}

({ sendHtml } = createSendHtml({
    publicDir: PUBLIC_DIR,
    adminBasePath: ADMIN_BASE_PATH,
    ensureCsrfToken,
    getPublicBaseUrl,
    applyPublicHtmlSeo,
    injectAssetVersion,
    rewritePublicHtmlLinks,
}));

const ADMIN_JWT_VERIFY_OPTIONS = { algorithms: ['HS256'] };

const requireAdminAuth = async (req, res, next) => {
    const respondApi = (status, body) => {
        if (req.originalUrl.startsWith('/api/')) {
            return res.status(status).json(body);
        }
        if (req.path.startsWith('/api/')) {
            return res.status(status).json(body);
        }
        return null;
    };

    try {
        const bearerHeader = req.headers.authorization;
        const bearerToken = bearerHeader && bearerHeader.startsWith('Bearer ')
            ? bearerHeader.slice(7)
            : null;
        const token = req.cookies.authToken || bearerToken;

        if (!token) {
            const api = respondApi(401, { message: 'Authentication required' });
            if (api) return api;
            return res.redirect(safeRedirectUrl(req.originalUrl));
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET, ADMIN_JWT_VERIFY_OPTIONS);
        // token_version column is optional (added in a later migration). Fall back
        // to a query without it if the database hasn't been migrated yet — otherwise
        // EVERY admin request 500s and redirects to login, making the panel unreachable.
        let users;
        try {
            [users] = await pool.execute(
                'SELECT id, token_version, is_banned, is_deactivated, is_archived, account_status, totp_enabled, is_admin FROM users WHERE id = ?',
                [decoded.userId]
            );
        } catch (_) {
            try {
                [users] = await pool.execute(
                    'SELECT id, token_version, is_banned, is_deactivated, is_archived, account_status, is_admin FROM users WHERE id = ?',
                    [decoded.userId]
                );
            } catch (_) {
                try {
                    [users] = await pool.execute(
                        'SELECT id, token_version, is_banned, is_deactivated, is_admin FROM users WHERE id = ?',
                        [decoded.userId]
                    );
                } catch (_) {
                    [users] = await pool.execute(
                        'SELECT id, is_banned, is_deactivated, is_admin FROM users WHERE id = ?',
                        [decoded.userId]
                    );
                }
            }
        }

        if (users.length === 0) {
            const api = respondApi(401, { message: 'Invalid token' });
            if (api) return api;
            return res.redirect(safeRedirectUrl(req.originalUrl));
        }

        const user = users[0];

        if (!isAdminTokenVersionValid(user, decoded) || isAccountInactive(user)) {
            const api = respondApi(401, { message: 'Invalid token' });
            if (api) return api;
            return res.redirect(safeRedirectUrl(req.originalUrl));
        }

        const { userHasAdminAccess, attachAdminContext } = require('./lib/permissions');
        const hasPanelAccess = await userHasAdminAccess(user.id);
        if (!hasPanelAccess) {
            const api = respondApi(403, { message: 'Admin access required' });
            if (api) return api;
            return res.redirect('/?error=unauthorized');
        }
        await attachAdminContext(user);

        // 2FA enforcement for admins: if the admin-configurable
        // `require_2fa_admins` setting is on and this admin hasn't enrolled,
        // block access and send them to the account page to enroll.
        // API callers get a structured 403 so client JS can prompt.
        const tfa = getTwoFactorSettings();
        if ((tfa.requireAdmins || tfa.requireAll) && !user.totp_enabled) {
            const api = respondApi(403, {
                message: 'Two-factor authentication is required for administrators. Please enroll before continuing.',
                twoFactorEnrollmentRequired: true
            });
            if (api) return api;
            return res.redirect('/account?require2fa=1');
        }

        req.user = user;
        next();
    } catch (error) {
        console.error('Admin auth error:', error);
        const api = respondApi(401, { message: 'Authentication failed' });
        if (api) return api;
        return res.redirect(safeRedirectUrl(req.originalUrl));
    }
};

app.use((req, res, next) => {
    if (!isAdminUiPath(req.path) && !isLegacyAdminPath(req.path)) return next();

    const ipLock = getIpLockSettings();
    if (Date.now() - ipLock.at > SETTINGS_CACHE_MS) {
        void refreshSiteSettingsBundle();
    }

    if (!ipLock.enabled) return next();

    const clientIp = req.ip || req.connection.remoteAddress;
    const localhostIPs = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
    if (localhostIPs.includes(clientIp) || ipLock.allowlist.includes(clientIp)) return next();

    if (req.originalUrl.startsWith('/api/') || req.path.startsWith('/api/')) {
        return res.status(403).json({ message: 'Access denied. Your IP is not in the admin allowlist.' });
    }
    return res.status(403).type('html').send('<!DOCTYPE html><html><head><title>Forbidden</title></head><body><p>Access denied.</p></body></html>');
});

// Legacy /admin redirect removed as requested. 
// Admin panel is now exclusively served at ADMIN_BASE_PATH.
// When the operator has configured a custom admin path, block the legacy /admin
// path entirely so the public static middleware cannot serve admin HTML without auth.
if (ADMIN_BASE_PATH !== '/admin') {
    app.use('/admin', (req, res) => res.status(404).end());
}

app.use(ADMIN_BASE_PATH, requireAdminAuth);
app.use(`${ADMIN_BASE_PATH}/*`, requireAdminAuth);

/**
 * Admin HTML pages are served with CSP-nonce injection. Any request for an
 * .html file under /admin goes through sendHtml(); anything else (JS, CSS)
 * falls through to express.static(public/admin) below.
 */
const adminHtmlLimiter = createIpLimiter('admin-html', 120, 450);

// The React panel (frontend-2) when it is built; the legacy HTML pages otherwise.
const ADMIN_SHELL_OPTS = { adminBase: ADMIN_BASE_PATH };

app.get(ADMIN_BASE_PATH, adminHtmlLimiter, (req, res) => {
    if (sendReaderShell(req, res, 200, null, ADMIN_SHELL_OPTS)) return;
    sendHtml(req, res, 'admin/dashboard.html');
});

const escapedAdminBase = ADMIN_BASE_PATH.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const adminHtmlRegex = new RegExp(`^${escapedAdminBase}\\/[A-Za-z0-9_\\-\\/]+\\.html$`);
app.get(adminHtmlRegex, adminHtmlLimiter, (req, res) => {
    // sidebar.html is a fragment the legacy pages fetch, not a page.
    if (!/\/sidebar\.html$/i.test(req.path) && sendReaderShell(req, res, 200, null, ADMIN_SHELL_OPTS)) return;
    // remap custom admin base path to /public/admin/*.html
    const rel = req.path.replace(new RegExp(`^${escapedAdminBase}\\/`), 'admin/');
    sendHtml(req, res, rel);
});

// Clean panel URLs (…/posts, …/posts/edit/12) exist only in the React panel.
const adminCleanRegex = new RegExp(`^${escapedAdminBase}(?:\\/[A-Za-z0-9_-]+)+\\/?$`);
app.get(adminCleanRegex, adminHtmlLimiter, (req, res, next) => {
    if (req.path.startsWith(`${ADMIN_BASE_PATH}/api/`)) return next();
    if (sendReaderShell(req, res, 200, null, ADMIN_SHELL_OPTS)) return;
    next();
});

// Lets the reader menu link staff to the panel. Same gate as the panel itself.
app.get('/api/admin-ui/base-path', adminHtmlLimiter, requireAdminAuth, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ basePath: ADMIN_BASE_PATH.replace(/\/+$/, '') || '/admin' });
});

app.use(ADMIN_BASE_PATH, adminHtmlLimiter, express.static(path.join(PUBLIC_DIR, 'admin'), {
    index: false,
    setHeaders: (res, filePath) => {
        setPublicStaticCacheHeaders(res, filePath);
    }
}));

app.use(`${ADMIN_BASE_PATH}/api`, adminHtmlLimiter, requireAdminAuth);

/**
 * API Route Registration
 * 
 * Mounts all API route handlers at their respective paths.
 * All routes are prefixed with /api/ for clear API identification.
 */
app.use('/api/auth', authRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/users', userRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/admin/analytics', analyticsAdminRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/follows', followsRoutes);
app.use('/api/ignore', ignoreRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/2fa', twoFactorRoutes);
// Contact routes mounted above (contactFormSubmitLimiter + rte-contact-submit on POST /api/contact)
app.use('/api/announcements', require('./routes/announcements'));

/**
 * CSP violation report sink.
 *
 * Browsers POST here when they block a resource due to our CSP. We log at
 * warn level (bounded rate) so an extension or injection attempt leaves
 * a trail without flooding the console. Body is captured via raw parser
 * because modern reports use `application/reports+json` or
 * `application/csp-report`, neither of which the normal json middleware
 * decodes.
 */
const cspReportLimiter = createLimiter({
    prefix: 'csp-report',
    windowMs: 60 * 1000,
    max: 60, // per IP per minute
    standardHeaders: false,
    legacyHeaders: false,
    // No body on success to save bytes; a 204 is the spec-blessed response.
    handler: (_req, res) => res.status(429).end()
});
app.post('/api/security/csp-report',
    cspReportLimiter,
    express.raw({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' }),
    (req, res) => {
        try {
            const raw = req.body && req.body.length ? req.body.toString('utf8') : '';
            if (raw) {
                // Keep only the "effective-directive" + "blocked-uri" fields
                // to avoid logging noisy full payloads. Parse best-effort.
                let summary = raw.slice(0, 500);
                try {
                    const parsed = JSON.parse(raw);
                    const r = parsed['csp-report'] || (Array.isArray(parsed) && parsed[0] && parsed[0].body) || parsed;
                    if (r && typeof r === 'object') {
                        summary = JSON.stringify({
                            directive: r['effective-directive'] || r['violated-directive'] || r.effectiveDirective,
                            blocked: r['blocked-uri'] || r.blockedURL || r.blockedURI,
                            doc: r['document-uri'] || r.documentURL
                        });
                    }
                } catch (_) { /* leave summary as raw slice */ }
                logSecurityEvent('csp.violation_report', req, { summary });
            }
        } catch (err) {
            console.warn('[CSP] report parse error:', err.message);
        }
        res.status(204).end();
    }
);

// Public client config: exposes only values safe for the browser.
// Used by signup / 2FA pages to know whether to render captcha widget and
// which site key to use. Never include secrets here.
app.get('/api/config/public', edgePublicConfigLimiter, (req, res) => {
    const { getPublicSiteKey, isCaptchaConfigured } = require('./lib/captcha');
    const googleOn = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
    const githubOn = !!(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
    res.json({
        captcha: {
            enabled: isCaptchaConfigured(),
            provider: isCaptchaConfigured() ? 'turnstile' : null,
            siteKey: getPublicSiteKey()
        },
        oauth: {
            google: googleOn,
            github: githubOn,
            googleUrl: googleOn ? '/api/auth/google' : null,
            githubUrl: githubOn ? '/api/auth/github' : null
        },
        mfa: {
            totp: true,
            accountSetupPath: '/account#security'
        }
    });
});

// Public site settings (site name, tagline for SEO, contact status, theme) - no auth
// Prefer parameterized queries over MySQL-only backtick-quoted identifiers
app.get('/api/settings/public', edgePublicConfigLimiter, (req, res) => {
    const { DEFAULT_THEME_ID, normalizeThemeId } = require('./lib/site-themes');
    pool.execute(
        'SELECT key, value FROM site_settings WHERE key IN (?, ?, ?, ?)',
        ['site_name', 'site_tagline', 'contact_requests_open', 'site_theme']
    )
        .then(([rows]) => {
            const o = {
                site_name: '3Z0',
                site_tagline: 'Modern Blog & Insights | Technology, Design & Innovation',
                contact_requests_open: '1',
                site_theme: DEFAULT_THEME_ID
            };
            (rows || []).forEach(r => { o[r.key] = r.value != null ? r.value : o[r.key]; });
            o.site_theme = normalizeThemeId(o.site_theme);
            res.json(o);
        })
        .catch(() => res.json({
            site_name: '3Z0',
            site_tagline: 'Modern Blog & Insights | Technology, Design & Innovation',
            contact_requests_open: '1',
            site_theme: DEFAULT_THEME_ID
        }));
});

/**
 * RSS Feed - public, no auth
 * @route GET /feed, GET /rss
 */
const feedLimiter = createIpLimiter('feed-rss', 40, 150);
app.get(['/feed', '/rss'], feedLimiter, (req, res) => {
    const baseUrl = getPublicBaseUrl(req);
    const escXml = (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    const toAbsoluteImageUrl = (raw) => {
        const value = String(raw || '').trim();
        if (!value) return '';
        if (/^https?:\/\//i.test(value)) return value;
        if (value.startsWith('/')) return `${baseUrl}${value}`;
        if (/^uploads\//i.test(value)) return `${baseUrl}/${value}`;
        return `${baseUrl}/uploads/${value}`;
    };
    pool.execute(
        `SELECT p.id, p.title, p.slug, p.excerpt, p.content, p.featured_image, p.published_at, p.created_at, u.username as author_username
         FROM posts p
         LEFT JOIN users u ON p.author_id = u.id
         WHERE p.status = 'published' AND (p.published_at IS NULL OR p.published_at <= NOW())
         ORDER BY COALESCE(p.published_at, p.created_at) DESC LIMIT 50`
    )
        .then(([rows]) => {
            const items = (rows || []).map(p => {
                const link = `${baseUrl}/blogs/${p.slug}`;
                const pubDate = (p.published_at || p.created_at) ? new Date(p.published_at || p.created_at).toUTCString() : '';
                const description = (p.excerpt || (p.content || '').replace(/<[^>]+>/g, '').substring(0, 300)) || '';
                const imageUrl = toAbsoluteImageUrl(p.featured_image);
                const title = escXml(p.title || 'Untitled');
                const descEsc = escXml(description);
                const linkEsc = escXml(link);
                const enclosure = imageUrl ? `<enclosure url="${escXml(imageUrl)}" length="0" type="image/jpeg" />` : '';
                return `<item><title>${title}</title><link>${linkEsc}</link><description>${descEsc}</description><pubDate>${pubDate}</pubDate><guid isPermaLink="true">${linkEsc}</guid>${enclosure}</item>`;
            }).join('');
            const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>3Z0 Blog</title><link>${escXml(baseUrl)}</link><description>3Z0 Blog - Technology, Design &amp; Innovation</description><language>en</language><lastBuildDate>${new Date().toUTCString()}</lastBuildDate><atom:link href="${escXml(`${baseUrl}/feed`)}" rel="self" type="application/rss+xml"/>${items}</channel></rss>`;
            res.type('application/rss+xml').send(xml);
        })
        .catch((err) => {
            console.error('RSS error:', err);
            res.status(500).type('text/plain').send('Feed unavailable');
        });
});

/**
 * security.txt (RFC 9116)
 *
 * Served dynamically so the `Expires` field stays fresh without manual
 * edits — most scanners flag an expired security.txt. `SECURITY_CONTACT`
 * can be either a mailto: URL or a contact page URL. If unset, we default
 * to a mailto on the site's contact page.
 *
 * Routes: /.well-known/security.txt (canonical), /security.txt (alias for
 * older scanners).
 */
function _buildSecurityTxt(req) {
    const baseUrl = getPublicBaseUrl(req);
    const contact = (process.env.SECURITY_CONTACT || '').trim()
        || (baseUrl + '/contact');
    const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    const lines = [
        '# Security Disclosure Policy',
        '# See https://' + baseUrl.replace(/^https?:\/\//, '') + '/security',
        '',
        'Contact: ' + contact,
        'Expires: ' + expires,
        'Preferred-Languages: en',
        'Canonical: ' + baseUrl + '/.well-known/security.txt',
        'Policy: ' + baseUrl + '/security'
    ];
    return lines.join('\n') + '\n';
}
app.get(['/.well-known/security.txt', '/security.txt'], htmlPageLimiter, (req, res) => {
    res.type('text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(_buildSecurityTxt(req));
});

/**
 * Sitemap - public XML sitemap for SEO
 * @route GET /sitemap.xml
 */
app.get('/sitemap.xml', htmlPageLimiter, (req, res) => {
    const baseUrl = stripTrailingSlashes(getPublicBaseUrl(req));
    const staticUrls = [
        { loc: `${baseUrl}/`, changefreq: 'daily', priority: '1.0' },
        { loc: `${baseUrl}/blog`, changefreq: 'daily', priority: '0.9' },
        { loc: `${baseUrl}/search`, changefreq: 'weekly', priority: '0.7' },
        { loc: `${baseUrl}/about`, changefreq: 'monthly', priority: '0.8' },
        { loc: `${baseUrl}/contact`, changefreq: 'yearly', priority: '0.7' },
        { loc: `${baseUrl}/terms`, changefreq: 'yearly', priority: '0.4' },
        { loc: `${baseUrl}/privacy`, changefreq: 'yearly', priority: '0.4' },
        { loc: `${baseUrl}/security`, changefreq: 'yearly', priority: '0.4' },
        { loc: `${baseUrl}/guidelines`, changefreq: 'yearly', priority: '0.5' },
        { loc: `${baseUrl}/cookies`, changefreq: 'yearly', priority: '0.4' },
        { loc: `${baseUrl}/dmca`, changefreq: 'yearly', priority: '0.4' },
        { loc: `${baseUrl}/feed`, changefreq: 'daily', priority: '0.85' },
    ];
    pool.execute(
        `SELECT slug, updated_at FROM posts WHERE status = 'published' AND (published_at IS NULL OR published_at <= NOW()) ORDER BY id`
    )
        .then(([rows]) => {
            const postUrls = (rows || []).map(p => ({
                loc: `${baseUrl}/blogs/${p.slug}`,
                lastmod: p.updated_at ? new Date(p.updated_at).toISOString().slice(0, 10) : '',
                changefreq: 'weekly',
                priority: '0.8',
            }));
            const escapeXml = (t) => String(t)
                .replace(/&/g, '&amp;').replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');

            const emit = (u) => {
                const loc = escapeXml(u.loc);
                const lm = u.lastmod ? `<lastmod>${escapeXml(u.lastmod)}</lastmod>` : '';
                const cf = u.changefreq ? `<changefreq>${u.changefreq}</changefreq>` : '';
                return `<url><loc>${loc}</loc>${lm}<priority>${u.priority}</priority>${cf}</url>`;
            };

            const urlEntries = [
                ...staticUrls.map(emit),
                ...postUrls.map(emit),
            ].join('');
            const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urlEntries}</urlset>`;
            res.type('application/xml');
            res.setHeader('Cache-Control', 'public, max-age=900');
            // Allow the browser XML viewer's inline styles (Helmet CSP otherwise blocks them).
            res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
            res.send(xml);
        })
        .catch((err) => {
            console.error('Sitemap error:', err);
            res.status(500).type('text/plain').send('Sitemap unavailable');
        });
});

/**
 * Public Page Routes
 * 
 * Routes for serving main application HTML pages.
 * These are public-facing pages accessible without authentication.
 */
app.get('/', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'index.html');
});

app.get('/login', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'login.html');
});

app.get('/signup', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'signup.html');
});

app.get('/forgot-password', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'forgot-password.html');
});

app.get('/reset-password', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'reset-password.html');
});

app.get('/verify-email', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'verify-email.html');
});

app.get('/auth/reset-password/:token', tokenBridgeLimiter, (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    // Never reflect the token into an HTML/JS response (XSS). Reset tokens are hex;
    // reject anything else and hand off via a query param that the page strips from history.
    const token = String(req.params.token || '');
    if (!/^[a-f0-9]{32,128}$/i.test(token)) {
        return res.redirect(302, '/reset-password');
    }
    return res.redirect(302, `/reset-password?token=${encodeURIComponent(token)}`);
});

app.get('/reactivate', (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'reactivate.html');
});

app.get('/blog', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'blog.html');
});

app.get('/articles', (req, res) => {
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    res.redirect(301, `/blog${qs}`);
});

app.get('/p/:slug', (req, res) => {
    res.redirect(301, `/blogs/${encodeURIComponent(req.params.slug)}`);
});

app.get('/u/:username', (req, res) => {
    res.redirect(301, `/user/${encodeURIComponent(String(req.params.username || '').toLowerCase())}`);
});

app.get('/search', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'search.html');
});

app.get('/about', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'about.html');
});

app.get('/contact', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'contact.html');
});

app.get('/contact/thread/:token', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'contact-thread.html');
});

app.get('/account', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'account.html');
});

// Redirect /profile/:userId to public profile /user/:username (for admin "view profile" links)
app.get('/profile/:userId', profileRedirectLimiter, (req, res, next) => {
    const userId = req.params.userId;
    pool.execute('SELECT username FROM users WHERE id = ?', [userId])
        .then(([rows]) => {
            if (rows && rows[0] && rows[0].username) {
                res.redirect(302, `/user/${rows[0].username}`);
            } else {
                next();
            }
        })
        .catch(() => next());
});

const PUBLIC_DOCUMENTS = {
    terms: 'terms.html',
    privacy: 'privacy.html',
    security: 'security.html',
    guidelines: 'guidelines.html',
    dmca: 'dmca.html',
    cookies: 'cookies.html',
};

app.get('/api/public-documents/:name', (req, res) => {
    const file = PUBLIC_DOCUMENTS[req.params.name];
    if (!file) return res.status(404).json({ message: 'Not found' });
    const html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
    const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
    const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
    res.json({ title: titleMatch ? titleMatch[1] : file, html: main ? main[1] : '' });
});

function sendPublicDocument(req, res, file) {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, file);
}

app.get('/terms', (req, res) => sendPublicDocument(req, res, 'terms.html'));
app.get('/privacy', (req, res) => sendPublicDocument(req, res, 'privacy.html'));
app.get('/security', (req, res) => sendPublicDocument(req, res, 'security.html'));
app.get('/guidelines', (req, res) => sendPublicDocument(req, res, 'guidelines.html'));
app.get('/dmca', (req, res) => sendPublicDocument(req, res, 'dmca.html'));
app.get('/cookies', (req, res) => sendPublicDocument(req, res, 'cookies.html'));

app.get('/contributor', (req, res) => {
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'contributor.html');
});

// The editor's own addresses (new post, edit post) only exist in the React app.
app.get(['/contributor/new', '/contributor/edit/:id'], htmlPageLimiter, (req, res) => {
    if (sendReaderShell(req, res, 200, null, { noindex: true })) return;
    res.redirect(302, '/contributor');
});

/**
 * Route: User Profile by Username
 * 
 * Serves user profile page for a specific username.
 * Uses dynamic route parameter to identify the user.
 * 
 * @route GET /user/:username
 */
app.get('/user/:username', (req, res) => {
    const raw = String(req.params.username || '');
    const canonical = raw.toLowerCase();
    if (raw && raw !== canonical) {
        return res.redirect(301, `/user/${encodeURIComponent(canonical)}`);
    }
    if (sendReaderShell(req, res)) return;
    sendHtml(req, res, 'user.html');
});

/**
 * Error Handling Middleware
 * 
 * Global error handler for unhandled errors.
 * Logs error stack trace and returns generic error message to client.
 * Prevents sensitive error details from being exposed in production.
 * 
 * @param {Error} err - Error object
 * @param {Request} req - Express request object
 * @param {Response} res - Express response object
 * @param {Function} next - Express next middleware function
 */
app.use((err, req, res, next) => {
    console.error(err.stack);
    const pathOnly = (req.originalUrl || req.url || '').split('?')[0];
    if (pathOnly.startsWith('/api/')) {
        return res.status(500).json({ message: 'Something went wrong!' });
    }
    if (typeof req.accepts === 'function' && req.accepts('html') && !req.accepts('json')) {
        return res.status(500).type('html').send(
            '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Error</title></head>' +
            '<body><p>Something went wrong.</p><p><a href="/">Home</a></p></body></html>'
        );
    }
    return res.status(500).json({ message: 'Something went wrong!' });
});

/**
 * 404 Not Found Handler
 *
 * For HTML requests (browser navigation), serves a custom 404 page.
 * For API requests, returns JSON. Must be defined last.
 */
app.use((req, res) => {
    if (req.accepts('html')) {
        if (sendReaderShell(req, res, 404)) return;
        return sendHtml(req, res, '404.html', 404);
    }
    res.status(404).json({ message: 'Route not found' });
});

const { startScheduledJobs } = require('./lib/scheduled-jobs');
startScheduledJobs(pool);

/**
 * Server Startup
 * Only listen when run directly (node server.js), not when required by tests.
 */
if (require.main === module) {
    (async () => {
        try {
            await startupSchemaPromise;
            await ensureContributorPerformanceIndexes();
            await initSessionStore();
        } catch (error) {
            console.warn('Startup schema/index setup failed:', error.message);
        }

        const server = app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });
        server.setMaxListeners(20);

        let shuttingDown = false;
        const forceExitTimer = { id: null };

        function gracefulShutdown(signal) {
            if (shuttingDown) return;
            shuttingDown = true;
            console.log(`\n${signal} received. Shutting down gracefully...`);
            if (forceExitTimer.id) clearTimeout(forceExitTimer.id);
            forceExitTimer.id = setTimeout(() => {
                console.error('Forced shutdown after timeout.');
                process.exit(1);
            }, 10000);

            server.close(() => {
                const { flushAnalyticsQueues } = require('./lib/analytics-queue');
                Promise.resolve()
                    .then(() => flushAnalyticsQueues())
                    .then(() => Promise.all([closeRedis(), closeDatabase()]))
                    .then(() => {
                        console.log('Shutdown complete.');
                        process.exit(0);
                    })
                    .catch(() => process.exit(1));
            });
            if (typeof server.closeAllConnections === 'function') {
                server.closeAllConnections();
            }
        }

        ['SIGTERM', 'SIGINT'].forEach((signal) => {
            process.once(signal, () => gracefulShutdown(signal));
        });
    })();
}

/**
 * Export Express Application for tests and programmatic use.
 */
module.exports = app;
module.exports.startupSchemaPromise = startupSchemaPromise;
