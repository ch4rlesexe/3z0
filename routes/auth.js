/**
 * Authentication Routes Module
 * 
 * Handles all authentication-related endpoints including:
 * - User registration with email verification
 * - User login with JWT token generation
 * - Email verification
 * - Password reset functionality
 * - Token refresh
 * - Current user information retrieval
 * 
 * @module routes/auth
 * @requires express
 * @requires bcryptjs
 * @requires jsonwebtoken
 * @requires express-validator
 * @requires nodemailer
 * @requires crypto
 */

const express = require('express');
const { createLimiter } = require('../lib/rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { getDbDriver } = require('../config/database');
const { authenticateToken } = require('../middleware/auth');
const { invalidateUserSessions, bumpAndInvalidateUserSessions } = require('../lib/session-invalidate');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../config/email');
const crypto = require('crypto');
const passport = require('passport');
const speakeasy = require('speakeasy');
const qrcode = require('qrcode');
const { verifyCaptchaMiddleware } = require('../lib/captcha');
const { isDuplicateKeyError } = require('../lib/db-dialect');
const { logSecurityEvent, emailDomainHint } = require('../lib/security-log');
const { isSecureCookie } = require('../lib/cookie-secure');
const { sanitizeOAuthRelativeNext, googleOAuthPrompt } = require('../lib/oauth-sso');
const { getLoginBlockMessage } = require('../lib/account-status');
const { userIsArchived } = require('../lib/user-archive');
const { isBlockedUsername } = require('../utils/filter');
const { isActiveUsernameTaken } = require('../lib/user-archive');
const { normalizeUsername, isSafeUsername } = require('../lib/user-lookup');
const { ensureDefaultUserRole } = require('../lib/ensure-default-user-role');
const { CHECK_SPAM_FOLDER_HINT } = require('../lib/email-user-hints');
const { attachAdminContext } = require('../lib/permissions');
const { logUserActivity } = require('../utils/activityLogger');
const { validatePasswordStrength } = require('../lib/password-strength');

const { methodRateLimit, createIpLimiter } = require('../lib/route-rate-limits');

const router = express.Router();
router.use(methodRateLimit(
    createIpLimiter('rte-auth-read', 80, 320),
    createIpLimiter('rte-auth-write', 40, 160)
));

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

/** JWT expiry (e.g. '24h', '15m') - session timeout enforced server-side. Default 24h. */
const JWT_EXPIRY = process.env.JWT_EXPIRY || '24h';

/** Throttle OAuth redirects to IdPs and callback handling (abuse / token stuffing). */
const oauthStartLimiter = createLimiter({
    prefix: 'sso-oauth-start',
    windowMs: 15 * 60 * 1000,
    max: IS_PRODUCTION ? 45 : 120,
    message: 'Too many sign-in attempts. Please wait and try again.',
    skipSuccessfulRequests: false,
    skipFailedRequests: true,
});
const oauthCallbackLimiter = createLimiter({
    prefix: 'sso-oauth-callback',
    windowMs: 15 * 60 * 1000,
    max: IS_PRODUCTION ? 80 : 180,
    message: 'Too many sign-in callbacks. Please wait and try again.',
    skipSuccessfulRequests: false,
    skipFailedRequests: true,
});

function rememberOAuthReturnPath(req, res, next) {
    try {
        const n = sanitizeOAuthRelativeNext(req.query && req.query.next);
        if (req.session) {
            if (n) req.session.oauthNext = n;
            else delete req.session.oauthNext;
            return req.session.save((err) => (err ? next(err) : next()));
        }
    } catch (_) { /* ignore */ }
    return next();
}

function googleAuthenticateOptions() {
    // state: true → Passport stores a CSRF nonce in the session (requires sessions).
    const opts = { scope: ['profile', 'email'], state: true };
    const prompt = googleOAuthPrompt();
    if (prompt) opts.prompt = prompt;
    return opts;
}

function githubAuthenticateOptions() {
    return { scope: ['user:email'], state: true };
}

/** Append OAuth post-login UX flag without breaking `#hash` on paths like `/account.html#security`. */
function attachOAuthLoginSuccessQuery(relPath) {
    const raw = String(relPath || '');
    if (!raw || raw === '/') return '/?login=success';
    const hashIdx = raw.indexOf('#');
    const pathname = hashIdx === -1 ? raw : raw.slice(0, hashIdx);
    const hash = hashIdx === -1 ? '' : raw.slice(hashIdx);
    const hasLogin = /\b(?:[?&])login=success\b/.test(pathname + hash);
    if (hasLogin) return `${pathname}${hash}`;
    const sep = pathname.includes('?') ? '&' : '?';
    return `${pathname}${sep}login=success${hash}`;
}

/** Options for every jwt.sign() call: pin to HS256 so a malformed token can never
 *  be verified under a different algorithm. */
const JWT_SIGN_OPTIONS_BASE = { algorithm: 'HS256' };
const JWT_VERIFY_OPTIONS = { algorithms: ['HS256'] };

/**
 * Pre-computed bcrypt hash of a random value. Used to equalize bcrypt.compare()
 * timing between "user not found" and "wrong password" login attempts so an
 * attacker cannot enumerate valid accounts via response-time side channels.
 * Cost 10 matches the default used when hashing real user passwords.
 */
const DUMMY_BCRYPT_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const { sha256Hex } = require('../lib/sha256-hex');

async function ensureVerificationTokenColumns() {
    const driver = getDbDriver && getDbDriver();
    if (driver === 'postgres') {
        try { await pool.execute('ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_token_hash VARCHAR(64)'); } catch (_) {}
        try { await pool.execute('ALTER TABLE users ADD COLUMN IF NOT EXISTS verification_token_expires TIMESTAMP NULL'); } catch (_) {}
        try { await pool.execute('CREATE INDEX IF NOT EXISTS idx_users_verification_token_hash ON users (verification_token_hash)'); } catch (_) {}
        return;
    }
    // MySQL/MariaDB: IF NOT EXISTS support varies, so best-effort + ignore duplicates.
    try { await pool.execute('ALTER TABLE users ADD COLUMN verification_token_hash VARCHAR(64) NULL'); } catch (_) {}
    try { await pool.execute('ALTER TABLE users ADD COLUMN verification_token_expires DATETIME NULL'); } catch (_) {}
    try { await pool.execute('ALTER TABLE users ADD INDEX idx_users_verification_token_hash (verification_token_hash)'); } catch (_) {}
}

/**
 * Look up a user's current token_version for JWT minting. Returns 0 if the
 * column doesn't exist yet (pre-migration safe).
 */
async function getUserTokenVersion(userId) {
    try {
        const [rows] = await pool.execute('SELECT token_version FROM users WHERE id = ?', [userId]);
        if (rows.length === 0) return 0;
        return Number(rows[0].token_version || 0);
    } catch (_) {
        return 0;
    }
}

// ─── Account lockout ──────────────────────────────────────────────────────
// Sliding-window per-account counter. A threshold of failures within
// LOCKOUT_WINDOW_MS triggers a lockout for LOCKOUT_DURATION_MS. The counter
// resets on the next successful login. Complements the per-IP login
// limiter: IP limiting blocks one attacker, account lockout blocks an
// attacker stuffing one credential from 1000 IPs.
const LOCKOUT_THRESHOLD = 10;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;   // 15 min
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // lock for 15 min

async function _recordFailedLogin(user, req = null) {
    try {
        const now = Date.now();
        const resetAt = user.failed_login_reset_at ? new Date(user.failed_login_reset_at).getTime() : 0;

        // If the window has passed, reset the counter and start a new window.
        let count = (now - resetAt > LOCKOUT_WINDOW_MS) ? 1 : Number(user.failed_login_count || 0) + 1;
        const newResetAt = (count === 1) ? new Date(now) : user.failed_login_reset_at;

        if (count >= LOCKOUT_THRESHOLD) {
            const lockedUntil = new Date(now + LOCKOUT_DURATION_MS);
            await pool.execute(
                'UPDATE users SET failed_login_count = ?, failed_login_reset_at = ?, locked_until = ? WHERE id = ?',
                [count, newResetAt, lockedUntil, user.id]
            );
            try {
                await pool.execute(
                    'INSERT INTO audit_log (user_id, action, entity_type, details) VALUES (?, ?, ?, ?)',
                    [user.id, 'account_locked', 'auth', JSON.stringify({ count, until: lockedUntil })]
                );
            } catch (_) { /* audit_log may be missing */ }
            if (req) {
                logSecurityEvent('auth.account_locked', req, {
                    userId: user.id,
                    until: lockedUntil.toISOString(),
                    failedCount: count
                });
            }
        } else {
            await pool.execute(
                'UPDATE users SET failed_login_count = ?, failed_login_reset_at = ? WHERE id = ?',
                [count, newResetAt, user.id]
            );
        }
    } catch (err) {
        // Swallow — lockout is a soft defense. A DB error here must not
        // block login for legitimate users.
        console.warn('Failed login record error:', err.message);
    }
}

async function _clearFailedLogin(userId) {
    try {
        await pool.execute(
            'UPDATE users SET failed_login_count = 0, failed_login_reset_at = NULL, locked_until = NULL WHERE id = ?',
            [userId]
        );
    } catch (_) { /* columns may be missing */ }
}

/** Stricter rate limit for registration to prevent mass signups / abuse (per IP). */
const signupLimiter = createLimiter({
    prefix: 'rte-auth-signup',
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5,
    message: 'Too many registration attempts from this IP. Please try again later.',
    skipSuccessfulRequests: false,
    handler: (req, res) => {
        res.status(429).json({
            message: 'Too many registration attempts from this address. Please try again in 15 minutes.',
            retryAfter: 900,
        });
    },
});

/** Stricter rate limit for login to prevent brute force / credential stuffing. */
const loginLimiter = createLimiter({
    prefix: 'rte-auth-login',
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // Limit each IP to 5 login requests per window
    message: 'Too many login attempts from this IP. Please try again later.',
    handler: (req, res) => {
        res.status(429).json({
            message: 'Too many login attempts from this IP. Please try again in 15 minutes.',
            retryAfter: 900,
        });
    },
});

/**
 * Dedicated rate limit for /forgot-password. Prevents email-spray attacks that
 * would otherwise spam real users' inboxes and enumerate addresses via timing.
 * 3 requests per 15 minutes per IP.
 */
const forgotPasswordLimiter = createLimiter({
    prefix: 'rte-auth-forgot',
    windowMs: 15 * 60 * 1000,
    max: 3,
    skipSuccessfulRequests: false,
    handler: (req, res) => {
        res.status(429).json({
            message: 'Too many password reset requests. Please try again in 15 minutes.',
            retryAfter: 900,
        });
    },
});

/** Rate limit reactivation (email-link) attempts per IP. */
const reactivateLimiter = createLimiter({
    prefix: 'rte-auth-reactivate',
    windowMs: 15 * 60 * 1000,
    max: 10,
});

/**
 * Defense-in-depth rate limiter for endpoints consumed by single-use tokens
 * (email verification, password reset). The tokens themselves are 256-bit
 * so brute-forcing is infeasible, but this stops resource-abuse / bulk
 * probing attempts from a single IP.
 */
const tokenEndpointLimiter = createLimiter({
    prefix: 'rte-auth-token',
    windowMs: 15 * 60 * 1000,
    max: 30,
    skipSuccessfulRequests: true,
    handler: (req, res) => {
        res.status(429).json({
            message: 'Too many attempts. Please try again later.',
            retryAfter: 900,
        });
    },
});

/**
 * Rate limiter for username availability checks — prevents automated enumeration.
 * Usernames are publicly visible on profiles, so this is a convenience check, not
 * a secrets endpoint. Still rate-limited to prevent mass scraping.
 */
const sessionReadLimiter = createLimiter({
    prefix: 'rte-auth-session-read',
    windowMs: 60 * 1000,
    max: 120,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many requests. Please slow down.' },
});

const sessionWriteLimiter = createLimiter({
    prefix: 'rte-auth-session-write',
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many requests. Please slow down.' },
});

const checkUsernameLimiter = createLimiter({
    prefix: 'rte-auth-chkuser',
    windowMs: 1 * 60 * 1000,
    max: 15,
    message: { message: 'Too many requests. Please slow down.' },
});

/**
 * Route: Check username availability (public, for signup form)
 * @route GET /api/auth/check-username?username=xxx
 * @access Public
 */
router.get('/check-username', checkUsernameLimiter, async (req, res) => {
    try {
        const username = (req.query.username || '').trim().toLowerCase();
        if (!username || username.length < 3) {
            return res.json({ available: false, message: 'Username must be at least 3 characters' });
        }
        if (!/^[a-z0-9_]+$/.test(username)) {
            return res.json({ available: false, message: 'Username can only contain lowercase letters, numbers, and underscores' });
        }
        if (username.length > 30) {
            return res.json({ available: false, message: 'Username must be at most 30 characters' });
        }
        if (isBlockedUsername(username)) {
            return res.json({ available: false, message: 'This username is not allowed' });
        }
        const [rows] = await pool.execute(
            'SELECT 1 FROM users WHERE LOWER(username) = ? LIMIT 1',
            [username]
        );
        res.json({ available: rows.length === 0 });
    } catch (error) {
        console.error('Check username error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// All email sends flow through config/email.js now (branded template +
// per-recipient + global rate limiter). The standalone transporter that
// used to live here was removed so this file has a single path to SMTP.

function getCanonicalBaseUrl() {
    const rawBaseUrl = (process.env.BASE_URL || '').trim();
    if (!rawBaseUrl) return null;
    try {
        const parsed = new URL(rawBaseUrl);
        if (!['http:', 'https:'].includes(parsed.protocol)) return null;
        const isLocalHost =
            parsed.hostname === 'localhost'
            || parsed.hostname === '127.0.0.1'
            || parsed.hostname === '::1';
        // In production, require a non-localhost BASE_URL to prevent
        // host-header poisoning in emailed links. In dev/test, allow localhost.
        if (isLocalHost && process.env.NODE_ENV === 'production') return null;
        return parsed.origin;
    } catch (_) {
        return null;
    }
}

function isSafeNameField(value, { min = 1, max = 80 } = {}) {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (trimmed.length < min || trimmed.length > max) return false;
    if (/[<>]/.test(trimmed)) return false;
    if (/&(?:#\d+|#x[0-9a-f]+|lt|gt);?/i.test(trimmed)) return false;
    if (/(?:javascript:|on\w+\s*=)/i.test(trimmed)) return false;
    return /^[\p{L}\p{N} ._'-]+$/u.test(trimmed);
}

/**
 * Route: User Registration
 * 
 * Creates a new user account with email verification.
 * 
 * Process:
 * 1. Validates input (username, email, password, names)
 * 2. Checks for existing username/email
 * 3. Hashes password with bcrypt
 * 4. Generates email verification token
 * 5. Creates user account
 * 6. Sends verification email
 * 7. Logs registration activity
 * 
 * @route POST /api/auth/register
 * @access Public
 * @param {string} username - Unique username (min 3 chars)
 * @param {string} email - Valid email address
 * @param {string} password - Password (min 6 chars)
 * @param {string} first_name - User's first name
 * @param {string} last_name - User's last name
 * @returns {Object} Success message and verification requirement
 */
router.post('/register', signupLimiter, verifyCaptchaMiddleware, [
    body('username').isLength({ min: 3 }).withMessage('Username must be at least 3 characters'),
    body('email').isEmail().withMessage('Valid email required'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('first_name').notEmpty().withMessage('First name is required'),
    body('last_name').notEmpty().withMessage('Last name is required'),
    body('terms').custom((value) => { if (value === true || value === 'true' || value === '1' || value === 1) return true; throw new Error('You must agree to the Terms of Service and Privacy Policy'); })
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { username, email, password, first_name, last_name, newsletter } = req.body;
        const isNewsletterSubscribed = newsletter === true || newsletter === 'true' || newsletter === '1' || newsletter === 1;
        const safeUsername = normalizeUsername(username);
        const safeFirstName = String(first_name || '').trim();
        const safeLastName = String(last_name || '').trim();

        if (!isSafeUsername(safeUsername)) {
            return res.status(400).json({ message: 'Username may only contain lowercase letters, numbers, and underscores (3-30 chars).' });
        }
        if (isBlockedUsername(safeUsername)) {
            return res.status(400).json({ message: 'This username is not allowed. Please choose a different one.' });
        }
        if (!isSafeNameField(safeFirstName, { min: 1, max: 50 }) || !isSafeNameField(safeLastName, { min: 1, max: 50 })) {
            return res.status(400).json({ message: 'Name fields contain invalid characters.' });
        }

        // Normalize email to lowercase for case-insensitive matching (FINDING-002)
        const normalizedEmail = String(email || '').trim().toLowerCase();

        // Check if user already exists. Return an identical generic message whether the
        // conflict is on username or email to avoid enumeration.
        const usernameTaken = await isActiveUsernameTaken(pool, safeUsername);
        const [emailConflict] = await pool.execute(
            'SELECT id FROM users WHERE LOWER(email) = ?',
            [normalizedEmail]
        );

        if (usernameTaken || emailConflict.length > 0) {
            return res.status(400).json({ message: 'Registration could not be completed. Please try a different username or email address.' });
        }

        // SEC-008: Enforce password complexity beyond length
        const pwCheck = validatePasswordStrength(password, { username: safeUsername, email: normalizedEmail });
        if (!pwCheck.ok) {
            return res.status(400).json({ message: pwCheck.reason });
        }

        // Hash password
        const hashedPassword = await bcrypt.hash(password, 12);

        // Generate verification token (store hashed + expiry when schema supports it)
        const verificationToken = crypto.randomBytes(32).toString('hex');
        const verificationTokenHash = sha256Hex(verificationToken);
        const verificationTokenExpires = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);

        // Create user. Older PostgreSQL schemas may not have newsletter_subscribed yet.
        let result;
        try {
            [result] = await pool.execute(
                `INSERT INTO users (
                    username, email, password, first_name, last_name,
                    verification_token, verification_token_hash, verification_token_expires, newsletter_subscribed
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    safeUsername, normalizedEmail, hashedPassword, safeFirstName, safeLastName,
                    null, verificationTokenHash, verificationTokenExpires, isNewsletterSubscribed ? 1 : 0
                ]
            );
        } catch (insertError) {
            const missingNewsletterColumn =
                insertError &&
                (insertError.code === '42703' || String(insertError.message || '').includes('newsletter_subscribed'));
            const missingVerificationHashColumns =
                insertError &&
                (String(insertError.message || '').includes('verification_token_hash')
                    || String(insertError.message || '').includes('verification_token_expires'));

            if (!missingNewsletterColumn && !missingVerificationHashColumns) throw insertError;

            try {
                if (missingVerificationHashColumns) {
                    await ensureVerificationTokenColumns();
                }
                [result] = await pool.execute(
                    `INSERT INTO users (
                        username, email, password, first_name, last_name,
                        verification_token, verification_token_hash, verification_token_expires
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        safeUsername, normalizedEmail, hashedPassword, safeFirstName, safeLastName,
                        null, verificationTokenHash, verificationTokenExpires
                    ]
                );
            } catch (fallbackError) {
                console.error('Registration insert failed after schema repair attempt:', fallbackError);
                if (isDuplicateKeyError(fallbackError)) {
                    return res.status(400).json({
                        message: 'Registration could not be completed. Please try a different username or email address.'
                    });
                }
                return res.status(503).json({
                    message: 'Registration is temporarily unavailable. Please try again later.'
                });
            }
        }

        const userId = result.insertId;

        // Log newsletter signup conversion if subscribed
        if (isNewsletterSubscribed) {
            try {
                await pool.execute(
                    'INSERT INTO conversion_tracking (user_id, conversion_type, created_at) VALUES (?, ?, NOW())',
                    [userId, 'newsletter_signup']
                );
            } catch (convError) {
                console.error('Newsletter conversion log failed:', convError);
            }
        }

        // Log user registration activity (don't wait for this for response)
        void logUserActivity(userId, 'user_registered', 'User registered successfully', req).catch(e => console.error('Activity log failed:', e));

        // Try to send verification email in background.
        // Critical category = 5/hour/recipient.
        const baseUrl = getCanonicalBaseUrl();
        if (baseUrl) {
            const verificationUrl = `${baseUrl}/verify-email#token=${verificationToken}`;
            // Fire and forget to avoid blocking the registration response
            void sendVerificationEmail(normalizedEmail, safeUsername, verificationUrl)
                .then((sent) => {
                    if (sent) console.log(`Verification email sent to ${normalizedEmail}`);
                    else console.warn(`Verification email not sent to ${normalizedEmail} (email not configured or rate-limited)`);
                })
                .catch(emailError => console.error('Email verification background task failed:', emailError.message));
        } else {
            console.error('CRITICAL: BASE_URL is missing/invalid — skipped verification email.');
        }

        // Respond immediately
        res.status(201).json({
            message: `User registered successfully. Please check your email to verify your account. ${CHECK_SPAM_FOLDER_HINT}`,
            requiresVerification: true
        });

    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: User Login
 * 
 * Authenticates user and returns JWT token.
 * 
 * Process:
 * 1. Validates email and password
 * 2. Finds user by email
 * 3. Verifies password with bcrypt
 * 4. Checks email verification status
 * 5. Checks account status (banned/deactivated)
 * 6. Generates JWT token (7-day expiration)
 * 7. Retrieves active warnings for user
 * 8. Logs login activity
 * 
 * @route POST /api/auth/login
 * @access Public
 * @param {string} email - User's email address
 * @param {string} password - User's password
 * @returns {Object} JWT token, user object, and warning information
 */
router.post('/login', loginLimiter, verifyCaptchaMiddleware, [
    body('email').isEmail().withMessage('Valid email required'),
    body('password').notEmpty().withMessage('Password is required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { email, password, rememberMe } = req.body;
        // Normalize email to lowercase for case-insensitive matching (FINDING-002)
        const normalizedEmail = String(email || '').trim().toLowerCase();
        // 2FA: if the user has TOTP enabled, the client supplies the 6-digit
        // code here. When omitted but required, we return 401 +
        // {twoFactorRequired:true} so the UI can reveal its code field.
        const twoFactorCode = (req.body && req.body.two_factor_code) || null;

        // Find user (need password for bcrypt comparison, plus fields for
        // status checks + 2FA + lockout).
        const [users] = await pool.execute(
            `SELECT id, username, email, password, first_name, last_name, display_name, avatar,
                    profile_picture, bio, is_admin, is_verified, is_banned, is_deactivated, is_archived,
                    account_status, created_at,
                    totp_enabled, totp_secret, totp_backup_codes,
                    failed_login_count, failed_login_reset_at, locked_until
             FROM users WHERE LOWER(email) = ?`,
            [normalizedEmail]
        );

        if (users.length === 0) {
            // Run bcrypt.compare against a dummy hash so response timing matches
            // the "wrong password" branch below and attackers can't enumerate
            // valid emails from this endpoint.
            try { await bcrypt.compare(password, DUMMY_BCRYPT_HASH); } catch (_) { /* swallow */ }
            try {
                await pool.execute(
                    'INSERT INTO audit_log (user_id, action, entity_type, details, ip_address, user_agent) VALUES (NULL, ?, ?, ?, ?, ?)',
                    ['login_failed', 'auth', JSON.stringify({ email: normalizedEmail, reason: 'user_not_found' }), req.ip || null, req.get('User-Agent') || null]
                );
            } catch (_) { /* audit_log table may not exist */ }
            logSecurityEvent('auth.login_failed', req, { reason: 'user_not_found', emailDomain: emailDomainHint(normalizedEmail) });
            return res.status(400).json({ message: 'Invalid credentials' });
        }

        const user = users[0];

        // Per-account lockout check. Runs BEFORE bcrypt so a locked account
        // costs ~zero CPU to reject — protects against credential-stuffing
        // from rotating IPs that would otherwise bypass our per-IP limiter.
        if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
            const retrySecs = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 1000);
            logSecurityEvent('auth.login_rejected_locked', req, { userId: user.id, retryAfter_s: retrySecs });
            // Keep the response generic to avoid confirming the email exists.
            return res.status(429).json({
                message: 'Account temporarily locked due to too many failed attempts. Please try again shortly.',
                retryAfter: retrySecs
            });
        }

        // Check password
        const isValidPassword = await bcrypt.compare(password, user.password);
        if (!isValidPassword) {
            await _recordFailedLogin(user, req);
            try {
                await pool.execute(
                    'INSERT INTO audit_log (user_id, action, entity_type, details, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
                    [user.id, 'login_failed', 'auth', JSON.stringify({ reason: 'invalid_password' }), req.ip || null, req.get('User-Agent') || null]
                );
            } catch (_) { /* audit_log table may not exist */ }
            logSecurityEvent('auth.login_failed', req, { userId: user.id, reason: 'invalid_password' });
            return res.status(400).json({ message: 'Invalid credentials' });
        }

        // Check if email is verified — use generic message to prevent enumeration
        if (!user.is_verified) {
            // SEC-010: Return same message as "user not found" to prevent
            // revealing which emails are registered but unverified.
            logSecurityEvent('auth.login_failed', req, { userId: user.id, reason: 'email_not_verified' });
            return res.status(400).json({ message: 'Invalid credentials' });
        }

        const blockMessage = getLoginBlockMessage(user);
        if (blockMessage) {
            return res.status(403).json({ message: blockMessage });
        }

        // Two-factor challenge. Password was correct; now require TOTP / backup
        // code before issuing a session token. A missing code is NOT treated
        // as a failed password attempt (lockout counter stays put) — we just
        // tell the client to prompt for a code.
        if (user.totp_enabled) {
            const { verifyLoginCode } = require('./two-factor');
            const check = await verifyLoginCode(user, twoFactorCode);
            if (!check.ok) {
                if (!twoFactorCode) {
                    logSecurityEvent('auth.mfa_challenge', req, { userId: user.id });
                    return res.status(401).json({
                        message: 'Two-factor code required.',
                        twoFactorRequired: true
                    });
                }
                // Wrong code → counts as a failed login attempt so brute
                // forcing the 6-digit code is as hard as brute forcing the
                // password from the lockout's perspective.
                await _recordFailedLogin(user, req);
                logSecurityEvent('auth.mfa_failed', req, { userId: user.id });
                return res.status(401).json({
                    message: 'Invalid two-factor code.',
                    twoFactorRequired: true
                });
            }
        }

        // Successful full login — reset lockout counters.
        await _clearFailedLogin(user.id);
        await attachAdminContext(user);

        // Determine expiry based on remember me
        const expiryTime = rememberMe ? '30d' : (process.env.JWT_EXPIRY || '24h');
        const cookieMaxAge = rememberMe ? (30 * 24 * 60 * 60 * 1000) : (24 * 60 * 60 * 1000);

        // Generate JWT token — only include identifiers, NOT sensitive claims.
        // email and is_admin are fetched from DB on each request by auth middleware,
        // so they don't need to be in the token (and would be stale if user is demoted).
        // `tv` carries the token_version so rotating it on password change / forced
        // logout invalidates all outstanding tokens for this user.
        const tokenVersion = await getUserTokenVersion(user.id);
        const tokenClaims = {
            id: user.id,
            userId: user.id,
            username: user.username,
            tv: tokenVersion
        };
        if (rememberMe) tokenClaims.rm = true;
        const token = jwt.sign(
            tokenClaims,
            process.env.JWT_SECRET,
            { ...JWT_SIGN_OPTIONS_BASE, expiresIn: expiryTime }
        );

        // Build safe user response object — whitelist only non-sensitive fields
        const safeUser = {
            id: user.id,
            username: user.username,
            email: user.email,
            first_name: user.first_name,
            last_name: user.last_name,
            display_name: user.display_name,
            avatar: user.avatar,
            profile_picture: user.profile_picture,
            bio: user.bio,
            is_admin: user.is_admin,
            is_verified: user.is_verified,
            created_at: user.created_at
        };

        // Log successful login
        await logUserActivity(user.id, 'login', 'User logged in successfully', req);
        try {
            await pool.execute(
                'INSERT INTO audit_log (user_id, action, entity_type, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)',
                [user.id, 'login_success', 'auth', req.ip || null, req.get('User-Agent') || null]
            );
        } catch (_) { /* audit_log may not exist */ }
        logSecurityEvent('auth.login_success', req, { userId: user.id });

        // Check for active warnings
        const [warnings] = await pool.execute(`
            SELECT COUNT(*) as count
            FROM punishment_history
            WHERE user_id = ? AND action_type = 'warning'
        `, [user.id]);

        const warningCount = warnings[0]?.count || 0;
        const hasActiveWarnings = warningCount > 0;

        // Get the most recent warning for the banner
        let warningMessage = null;
        if (hasActiveWarnings) {
            const [recentWarning] = await pool.execute(`
                SELECT reason, created_at
                FROM punishment_history
                WHERE user_id = ? AND action_type = 'warning'
                ORDER BY created_at DESC
                LIMIT 1
            `, [user.id]);

            if (recentWarning.length > 0) {
                warningMessage = recentWarning[0].reason;
            }
        }

        // Set HttpOnly cookie so token is not exposed to client-side JS
        res.cookie('authToken', token, {
            httpOnly: true,
            secure: isSecureCookie(),
            sameSite: 'strict',
            maxAge: cookieMaxAge,
            path: '/'
        });

        res.json({
            message: 'Login successful',
            user: {
                ...safeUser,
                warnings_count: warningCount,
                has_warnings: hasActiveWarnings,
                warning_reason: warningMessage
            }
        });

    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Email Verification
 * 
 * Verifies user email address using verification token.
 * 
 * Process:
 * 1. Validates verification token
 * 2. Updates user verification status
 * 3. Assigns default "user" role if none exists
 * 4. Logs verification activity
 * 
 * @route POST /api/auth/verify
 * @access Public
 * @param {string} token - Email verification token from verification page hash
 * @returns {Object} Success message
 */
async function consumeVerificationToken(rawToken, req, res) {
    const token = String(rawToken || '').trim();
    if (!token) {
        return { ok: false, reason: 'missing' };
    }
    const tokenHash = sha256Hex(token);

    let users = [];
    try {
        [users] = await pool.execute(
            `SELECT id
             FROM users
             WHERE verification_token_hash = ?
               AND (verification_token_expires IS NULL OR verification_token_expires > NOW())`,
            [tokenHash]
        );
    } catch (_) {
        // SEC-004: Hash column may not exist yet — attempt schema repair and retry
        // with hash-based lookup. Never fall back to plaintext token comparison.
        try {
            await ensureVerificationTokenColumns();
            [users] = await pool.execute(
                `SELECT id
                 FROM users
                 WHERE verification_token_hash = ?
                   AND (verification_token_expires IS NULL OR verification_token_expires > NOW())`,
                [tokenHash]
            );
        } catch (_) {
            return { ok: false, reason: 'invalid_or_expired' };
        }
    }

    if (users.length === 0) return { ok: false, reason: 'invalid_or_expired' };

    try {
        await pool.execute(
            'UPDATE users SET is_verified = TRUE, email_verified = TRUE, verification_token = NULL, verification_token_hash = NULL, verification_token_expires = NULL WHERE id = ?',
            [users[0].id]
        );
    } catch (_) {
        await pool.execute(
            'UPDATE users SET is_verified = TRUE, email_verified = TRUE, verification_token = NULL WHERE id = ?',
            [users[0].id]
        );
    }

    await ensureDefaultUserRole(pool, users[0].id);

    await logUserActivity(users[0].id, 'email_verified', 'Email verified via token', req);
    return { ok: true };
}

router.post('/verify', tokenEndpointLimiter, [
    body('token').isString().isLength({ min: 16, max: 256 }).withMessage('token is required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
        const result = await consumeVerificationToken(req.body.token, req, res);
        if (!result.ok) return res.status(400).json({ message: 'Invalid or expired verification token' });
        res.json({ message: 'Email verified successfully' });
    } catch (error) {
        console.error('Verification error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Request Password Reset
 * 
 * Initiates password reset process by sending reset email.
 * 
 * Process:
 * 1. Validates email address
 * 2. Finds user by email
 * 3. Generates secure reset token
 * 4. Sets token expiration (1 hour)
 * 5. Sends password reset email
 * 6. Logs reset request activity
 * 
 * @route POST /api/auth/forgot-password
 * @access Public
 * @param {string} email - User's email address
 * @returns {Object} Success message (always returns success for security)
 */
router.post('/forgot-password', forgotPasswordLimiter, [
    body('email').isEmail().withMessage('Valid email required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { email } = req.body;
        // Normalize email to lowercase for case-insensitive matching (FINDING-002)
        const normalizedEmail = String(email || '').trim().toLowerCase();

        const [users] = await pool.execute(
            'SELECT id, is_banned, is_deactivated, is_archived, account_status FROM users WHERE LOWER(email) = ?',
            [normalizedEmail]
        );

        const genericResponse = `If an account with this email exists, a reset link has been sent. ${CHECK_SPAM_FOLDER_HINT}`;

        if (users.length === 0) {
            // Return same status (200) and message to prevent user enumeration
            return res.json({ message: genericResponse });
        }

        if (getLoginBlockMessage(users[0])) {
            return res.json({ message: genericResponse });
        }

        // Generate reset token
        const resetToken = crypto.randomBytes(32).toString('hex');
        const resetTokenHash = sha256Hex(resetToken);

        if (getDbDriver() === 'postgres') {
            await pool.execute(
                `UPDATE users SET reset_token = ?, reset_token_expires = NOW() + INTERVAL '1 hour' WHERE id = ?`,
                [resetTokenHash, users[0].id]
            );
        } else {
            const resetTokenExpires = new Date(Date.now() + 3600000);
            await pool.execute(
                'UPDATE users SET reset_token = ?, reset_token_expires = ? WHERE id = ?',
                [resetTokenHash, resetTokenExpires, users[0].id]
            );
        }

        // Send reset email via the shared email helper (which enforces a
        // per-recipient rate limit in the 'critical' category — 5/hour).
        // This prevents an attacker with rotating IPs from bombing ONE
        // victim's inbox even though the per-IP limiter already caps each
        // source address. Only sends if BASE_URL is set so a forged Host
        // header can't poison the reset link.
        const baseUrl = getCanonicalBaseUrl();
        if (baseUrl) {
            const resetUrl = `${baseUrl}/reset-password#token=${resetToken}`;
            await sendPasswordResetEmail(normalizedEmail, normalizedEmail, resetUrl);
        } else {
            console.error('CRITICAL: BASE_URL is missing/invalid — skipped password reset email send.');
        }

        // Log forgot password activity
        await logUserActivity(users[0].id, 'password_reset_requested', 'Password reset requested', req);

        res.json({ message: genericResponse });

    } catch (error) {
        console.error('Forgot password error:', error);
        // Always return a generic response to avoid user enumeration.
        res.json({ message: `If an account with this email exists, a reset link has been sent. ${CHECK_SPAM_FOLDER_HINT}` });
    }
});

/**
 * Route: Reset Password
 * 
 * Resets user password using reset token from email.
 * 
 * Process:
 * 1. Validates reset token and expiration
 * 2. Validates new password (min 6 chars)
 * 3. Hashes new password
 * 4. Updates user password
 * 5. Clears reset token
 * 6. Logs password change activity
 * 
 * @access Public
 * @param {string} token - Password reset token (JSON body)
 * @param {string} password - New password (min 8 chars)
 * @returns {Object} Success message
 */
async function consumeResetPasswordToken(token, password, req) {
    // SEC-008: Enforce password complexity on reset
    const pwCheck = validatePasswordStrength(password);
    if (!pwCheck.ok) {
        return { ok: false, status: 400, message: pwCheck.reason };
    }

    const tokenHash = sha256Hex(token);
    const [users] = await pool.execute(
        `SELECT id, is_banned, is_deactivated, is_archived, account_status
         FROM users
         WHERE reset_token = ?
           AND reset_token_expires IS NOT NULL
           AND reset_token_expires > NOW()`,
        [tokenHash]
    );

    if (users.length === 0) {
        return { ok: false, status: 400, message: 'Invalid or expired reset token' };
    }

    if (getLoginBlockMessage(users[0])) {
        return { ok: false, status: 403, message: 'This account is not active. Password reset is not available.' };
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    try {
        await pool.execute(
            `UPDATE users SET password = ?, reset_token = NULL, reset_token_expires = NULL,
             failed_login_count = 0, failed_login_reset_at = NULL, locked_until = NULL,
             token_version = COALESCE(token_version, 0) + 1 WHERE id = ?`,
            [hashedPassword, users[0].id]
        );
    } catch (_) {
        try {
            await pool.execute(
                `UPDATE users SET password = ?, reset_token = NULL, reset_token_expires = NULL,
                 failed_login_count = 0, failed_login_reset_at = NULL, locked_until = NULL WHERE id = ?`,
                [hashedPassword, users[0].id]
            );
        } catch (_) {
            await pool.execute(
                'UPDATE users SET password = ?, reset_token = NULL, reset_token_expires = NULL WHERE id = ?',
                [hashedPassword, users[0].id]
            );
        }
    }
    invalidateUserSessions(users[0].id);

    await logUserActivity(users[0].id, 'password_changed', 'Password reset via email', req);
    return { ok: true };
}

router.post('/reset-password', tokenEndpointLimiter, [
    body('token').isString().isLength({ min: 16, max: 256 }).withMessage('Token is required'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { token, password } = req.body;
        const result = await consumeResetPasswordToken(token, password, req);
        if (!result.ok) {
            return res.status(result.status || 400).json({ message: result.message || 'Invalid or expired reset token' });
        }

        res.json({ message: 'Password reset successfully' });

    } catch (error) {
        console.error('Reset password error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/** @deprecated Use POST /api/auth/reset-password with `{ token, password }` in the body. */
router.post('/reset-password/:token', tokenEndpointLimiter, (req, res) => {
    res.status(410).json({
        message: 'This endpoint is deprecated. Send the token in the JSON body to POST /api/auth/reset-password.',
    });
});

/** @deprecated Tokens must not appear in URL paths (access logs). Use /reset-password#token=… */
router.get('/reset-password/:token', tokenEndpointLimiter, (req, res) => {
    res.status(410).json({
        message: 'Use the link from your email (/reset-password with token in the URL hash), then submit the form.',
    });
});

/**
 * Route: Get Current User
 * 
 * Retrieves authenticated user's profile information.
 * Includes active warnings and account status.
 * 
 * @route GET /api/auth/me
 * @access Private (requires authentication)
 * @returns {Object} User profile with warning information
 */
router.get('/me', authenticateToken, sessionReadLimiter, async (req, res) => {
    try {
        const [userResult, warningStatsResult] = await Promise.all([
            pool.execute(
                'SELECT id, username, email, first_name, last_name, display_name, avatar, profile_picture, bio, is_admin, is_verified, created_at FROM users WHERE id = ?',
                [req.user.id]
            ),
            pool.execute(
                `SELECT COUNT(*) as count, MAX(created_at) as latest_created_at
                 FROM punishment_history
                 WHERE user_id = ? AND action_type = 'warning'`,
                [req.user.id]
            )
        ]);

        const [users] = userResult;
        const [warningStats] = warningStatsResult;

        if (users.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const user = users[0];
        await attachAdminContext(user);
        const warningCount = warningStats[0]?.count || 0;
        const latestWarningCreatedAt = warningStats[0]?.latest_created_at || null;
        const hasActiveWarnings = warningCount > 0;

        // Get the most recent warning for the banner
        let warningMessage = null;
        if (hasActiveWarnings && latestWarningCreatedAt) {
            const [recentWarning] = await pool.execute(`
                SELECT reason, created_at
                FROM punishment_history
                WHERE user_id = ? AND action_type = 'warning' AND created_at = ?
                LIMIT 1
            `, [user.id, latestWarningCreatedAt]);

            if (recentWarning.length > 0) {
                warningMessage = recentWarning[0].reason;
            }
        }

        // Add warning information to user object
        user.warnings_count = warningCount;
        user.has_warnings = hasActiveWarnings;
        user.warning_reason = warningMessage;
        user.rememberMe = !!(req.user && req.user.rm);

        res.json({ user });

    } catch (error) {
        console.error('Get user error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Note: Profile update is handled by routes/users.js to avoid duplicate endpoints

/**
 * Route: Logout
 *
 * Clears the httpOnly auth cookie server-side.
 * Client-side JS cannot clear httpOnly cookies, so this endpoint is required.
 *
 * @route POST /api/auth/logout
 * @access Public (idempotent — always succeeds)
 */
router.post('/logout', sessionWriteLimiter, async (req, res) => {
    // Bump token_version to invalidate all outstanding JWTs for this user
    // (FINDING-003: server-side session invalidation on logout)
    try {
        const token = req.cookies?.authToken || (req.headers['authorization']?.startsWith('Bearer ') ? req.headers['authorization'].slice(7) : null);
        if (token) {
            const decoded = jwt.verify(token, process.env.JWT_SECRET, JWT_VERIFY_OPTIONS);
            if (decoded && decoded.userId) {
                await pool.execute(
                    'UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?',
                    [decoded.userId]
                );
                invalidateUserSessions(decoded.userId);
            }
        }
    } catch (_) {
        // Token may be expired/invalid — still clear the cookie regardless
    }

    res.clearCookie('authToken', {
        httpOnly: true,
        secure: isSecureCookie(),
        sameSite: 'strict',
        path: '/'
    });
    res.json({ message: 'Logged out successfully' });
});

/**
 * Route: Refresh JWT Token
 * 
 * Generates a new JWT token for authenticated users.
 * Useful for extending session without re-login.
 * 
 * @route POST /api/auth/refresh
 * @access Private (requires authentication)
 * @returns {Object} New JWT token
 */
router.post('/refresh', authenticateToken, sessionWriteLimiter, async (req, res) => {
    try {
        const userId = req.user.id;

        let wasRememberMe = false;
        const rawToken = req.cookies?.authToken
            || (req.headers['authorization']?.startsWith('Bearer ') ? req.headers['authorization'].slice(7) : null);
        if (rawToken) {
            try {
                const decoded = jwt.verify(rawToken, process.env.JWT_SECRET, JWT_VERIFY_OPTIONS);
                wasRememberMe = !!decoded.rm;
            } catch (_) { /* use default session length */ }
        }

        // Fetch user from database to check current status (is_deactivated works without account_status column)
        const [users] = await pool.execute(
            'SELECT id, username, email, is_admin, is_banned, is_deactivated, is_archived, account_status FROM users WHERE id = ?',
            [userId]
        );

        if (users.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const user = users[0];

        const blockMessage = getLoginBlockMessage(user);
        if (blockMessage) {
            return res.status(403).json({ message: blockMessage });
        }

        const expiryTime = wasRememberMe ? '30d' : (process.env.JWT_EXPIRY || '24h');
        const cookieMaxAge = wasRememberMe ? (30 * 24 * 60 * 60 * 1000) : (24 * 60 * 60 * 1000);

        // Generate new token (preserve rememberMe claim)
        const tokenVersion = await getUserTokenVersion(userId);
        const tokenClaims = {
            id: userId,
            userId: userId,
            username: user.username,
            tv: tokenVersion
        };
        if (wasRememberMe) tokenClaims.rm = true;
        const token = jwt.sign(
            tokenClaims,
            process.env.JWT_SECRET,
            { ...JWT_SIGN_OPTIONS_BASE, expiresIn: expiryTime }
        );

        // Log token refresh activity
        await logUserActivity(userId, 'token_refreshed', 'JWT token refreshed', req);

        // Set HttpOnly cookie with refreshed token
        res.cookie('authToken', token, {
            httpOnly: true,
            secure: isSecureCookie(),
            sameSite: 'strict',
            maxAge: cookieMaxAge,
            path: '/'
        });

        res.json({
            message: 'Token refreshed successfully'
        });

    } catch (error) {
        console.error('Token refresh error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

async function reactivateAccountWithToken(token, req) {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, JWT_VERIFY_OPTIONS);
    if (decoded.action !== 'reactivate') {
        const err = new Error('INVALID_ACTION');
        err.code = 'INVALID_ACTION';
        throw err;
    }
    const userId = decoded.id;
    const [users] = await pool.execute(
        'SELECT id, is_deactivated, COALESCE(token_version, 0) AS token_version FROM users WHERE id = ?',
        [userId]
    );
    if (!users.length) {
        const err = new Error('NOT_FOUND');
        err.code = 'NOT_FOUND';
        throw err;
    }
    // Single-use: token must carry the token_version from when deactivation issued it.
    if (decoded.tv == null || Number(decoded.tv) !== Number(users[0].token_version)) {
        const err = new Error('INVALID_OR_USED');
        err.code = 'INVALID_OR_USED';
        throw err;
    }
    if (!users[0].is_deactivated) {
        return { alreadyActive: true, userId };
    }
    await pool.execute(
        "UPDATE users SET is_deactivated = 0, account_status = 'active', updated_at = NOW() WHERE id = ?",
        [userId]
    );
    await bumpAndInvalidateUserSessions(userId);
    await logUserActivity(userId, 'account_reactivated', 'User reactivated their account via email link', req);
    return { alreadyActive: false, userId };
}

/**
 * Reactivate account (token in POST body — avoids JWT in URL paths/logs).
 */
router.post('/reactivate', reactivateLimiter, express.json({ limit: '8kb' }), async (req, res) => {
    try {
        const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
        if (!token) {
            return res.status(400).json({ message: 'Reactivation token is required.' });
        }
        const result = await reactivateAccountWithToken(token, req);
        if (result.alreadyActive) {
            return res.json({ message: 'Account is already active.', redirect: '/login?message=Account%20is%20already%20active.' });
        }
        res.json({
            message: 'Account reactivated successfully. You can now log in.',
            redirect: '/login?message=Account%20reactivated%20successfully.%20You%20can%20now%20log%20in.',
        });
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            return res.status(400).json({
                message: 'Reactivation link has expired. Your account may be eligible for permanent deletion. Please contact support.',
            });
        }
        if (error.code === 'NOT_FOUND') {
            return res.status(404).json({ message: 'User not found' });
        }
        if (error.code === 'INVALID_ACTION' || error.code === 'INVALID_OR_USED') {
            return res.status(400).json({ message: 'Invalid or already-used reactivation link.' });
        }
        console.error('Reactivate account error:', error);
        res.status(400).json({ message: 'Invalid or expired reactivation link.' });
    }
});

/** @deprecated Legacy API path — use POST /api/auth/reactivate with `{ token }` in the body. */
router.get('/reactivate/:token', reactivateLimiter, (req, res) => {
    res.status(410).json({
        message: 'Use the link from your email (reactivate#token in the URL hash), then submit via POST /api/auth/reactivate.',
    });
});

// --- SSO / OAuth Routes ---

function oauthAuthorizeFailureRedirect(provider, info = {}) {
    const codeRaw = info && typeof info.code === 'string' && info.code.trim() ? info.code.trim() : 'oauth_failed';
    const qs = `error=${encodeURIComponent(codeRaw)}&p=${encodeURIComponent(provider)}`;
    return `/login?${qs}`;
}

function isOAuthStrategyRegistered(name) {
    try {
        return typeof passport._strategy === 'function' && !!passport._strategy(name);
    } catch (_) {
        return false;
    }
}

function requireOAuthStrategy(name) {
    return (req, res, next) => {
        if (isOAuthStrategyRegistered(name)) return next();
        return res.redirect(302, oauthAuthorizeFailureRedirect(name, { code: 'oauth_not_configured' }));
    };
}

router.get(
    '/google',
    oauthStartLimiter,
    rememberOAuthReturnPath,
    requireOAuthStrategy('google'),
    passport.authenticate('google', googleAuthenticateOptions())
);

router.get('/google/callback', oauthCallbackLimiter, (req, res, next) => {
    passport.authenticate('google', (err, user, info) => {
        if (err) {
            console.error('Google OAuth:', err.message || err);
            return res.redirect(302, oauthAuthorizeFailureRedirect('google', { code: 'oauth_failed' }));
        }
        if (!user) {
            return res.redirect(302, oauthAuthorizeFailureRedirect('google', info));
        }
        const finishOAuth = (loginErr) => {
            if (loginErr) {
                console.error('Google OAuth login session error:', loginErr);
                return res.redirect(302, oauthAuthorizeFailureRedirect('google', { code: 'oauth_failed' }));
            }
            void handleOAuthSuccess(req, res, 'google').catch((e) => {
                console.error('Google OAuth finalize error:', e);
                if (!res.writableEnded) res.redirect(302, oauthAuthorizeFailureRedirect('google', { code: 'oauth_failed' }));
            });
        };
        if (req.session && typeof req.session.regenerate === 'function') {
            return req.session.regenerate((regenErr) => {
                if (regenErr) {
                    console.error('Google OAuth session.regenerate:', regenErr);
                    return res.redirect(302, oauthAuthorizeFailureRedirect('google', { code: 'oauth_failed' }));
                }
                req.logIn(user, finishOAuth);
            });
        }
        req.logIn(user, finishOAuth);
    })(req, res, next);
});

router.get(
    '/github',
    oauthStartLimiter,
    rememberOAuthReturnPath,
    requireOAuthStrategy('github'),
    passport.authenticate('github', githubAuthenticateOptions())
);

router.get('/github/callback', oauthCallbackLimiter, (req, res, next) => {
    passport.authenticate('github', (err, user, info) => {
        if (err) {
            console.error('GitHub OAuth:', err.message || err);
            return res.redirect(302, oauthAuthorizeFailureRedirect('github', { code: 'oauth_failed' }));
        }
        if (!user) {
            return res.redirect(302, oauthAuthorizeFailureRedirect('github', info));
        }
        const finishOAuth = (loginErr) => {
            if (loginErr) {
                console.error('GitHub OAuth login session error:', loginErr);
                return res.redirect(302, oauthAuthorizeFailureRedirect('github', { code: 'oauth_failed' }));
            }
            void handleOAuthSuccess(req, res, 'github').catch((e) => {
                console.error('GitHub OAuth finalize error:', e);
                if (!res.writableEnded) res.redirect(302, oauthAuthorizeFailureRedirect('github', { code: 'oauth_failed' }));
            });
        };
        if (req.session && typeof req.session.regenerate === 'function') {
            return req.session.regenerate((regenErr) => {
                if (regenErr) {
                    console.error('GitHub OAuth session.regenerate:', regenErr);
                    return res.redirect(302, oauthAuthorizeFailureRedirect('github', { code: 'oauth_failed' }));
                }
                req.logIn(user, finishOAuth);
            });
        }
        req.logIn(user, finishOAuth);
    })(req, res, next);
});

if (process.env.NODE_ENV === 'development' && process.env.ENABLE_DEV_TOKEN_ROUTES === 'true') {
    const devTokenLimiter = createLimiter({
        prefix: 'rte-auth-dev-tokens',
        windowMs: 60 * 1000,
        max: 10,
        message: { message: 'Too many requests.' },
    });
    router.get('/dev/recent-tokens', devTokenLimiter, async (req, res) => {
        try {
            const ip = req.ip || req.connection?.remoteAddress || '';
            const localhost = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
            if (!localhost) {
                return res.status(403).json({ message: 'Localhost only' });
            }
            let rows;
            try {
                [rows] = await pool.execute(
                    `SELECT email, verification_token_hash, verification_token_expires
                     FROM users
                     WHERE verification_token_hash IS NOT NULL
                     ORDER BY created_at DESC
                     LIMIT 5`
                );
            } catch (_) {
                [rows] = await pool.execute(
                    `SELECT email, verification_token
                     FROM users
                     WHERE verification_token IS NOT NULL
                     ORDER BY created_at DESC
                     LIMIT 5`
                );
            }
            res.json(rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
}

/**
 * Shared OAuth Success Handler
 * Mirrors password login safeguards, issues JWT cookie, clears the short-lived SSO session cookie.
 *
 * @param {'google'|'github'} provider
 */
async function handleOAuthSuccess(req, res, provider) {
    const user = req.user;
    const nextStored = sanitizeOAuthRelativeNext(req.session && req.session.oauthNext) || '';

    async function teardownSessionAndRedirect(redirectTarget) {
        const target = redirectTarget || '/';
        await new Promise((resolve) => {
            req.logout((logoutErr) => {
                if (logoutErr && !res.writableEnded) {
                    console.error('OAuth req.logout:', logoutErr);
                }
                if (!req.session) return resolve();
                req.session.destroy((destroyErr) => {
                    if (destroyErr && !res.writableEnded) {
                        console.error('OAuth session.destroy:', destroyErr);
                    }
                    resolve();
                });
            });
        });
        if (!res.writableEnded) res.redirect(302, target);
    }

    try {
        const [statusRows] = await pool.execute(
            'SELECT is_banned, is_deactivated, is_archived, account_status, locked_until, totp_enabled FROM users WHERE id = ?',
            [user.id]
        );
        if (!statusRows.length) {
            return await teardownSessionAndRedirect('/login?error=oauth_failed');
        }
        const acct = statusRows[0];

        const blockMessage = getLoginBlockMessage(acct);
        if (blockMessage) {
            const errCode = (acct.is_banned || acct.account_status === 'banned' || acct.account_status === 'temporarily_banned')
                ? 'account_banned'
                : (userIsArchived(acct) || acct.account_status === 'archived')
                    ? 'account_inactive'
                    : 'account_deactivated';
            logSecurityEvent(`auth.oauth_blocked_${errCode}`, req, { userId: user.id, provider });
            return await teardownSessionAndRedirect(`/login?error=${errCode}`);
        }
        if (acct.locked_until && new Date(acct.locked_until).getTime() > Date.now()) {
            logSecurityEvent('auth.oauth_blocked_locked', req, { userId: user.id, provider });
            return await teardownSessionAndRedirect('/login?error=account_locked');
        }

        if (Number(acct.totp_enabled || 0) === 1) {
            // Keep session for MFA completion; clear passport user identity.
            logSecurityEvent('auth.oauth_mfa_challenge', req, { userId: user.id, provider });
            await new Promise((resolve) => {
                req.logout((logoutErr) => {
                    if (logoutErr) console.error('OAuth MFA logout:', logoutErr);
                    resolve();
                });
            });
            if (req.session) {
                req.session.oauthMfaPending = {
                    userId: Number(user.id),
                    provider: String(provider || ''),
                    next: nextStored || '',
                    createdAt: Date.now(),
                };
                delete req.session.oauthNext;
            }
            return new Promise((resolve) => {
                const finish = () => {
                    if (!res.writableEnded) res.redirect(302, '/login?oauth_mfa=1');
                    resolve();
                };
                if (req.session && typeof req.session.save === 'function') {
                    req.session.save(() => finish());
                } else {
                    finish();
                }
            });
        }
    } catch (e) {
        console.error('OAuth status check error:', e);
        return await teardownSessionAndRedirect('/login?error=oauth_failed');
    }

    try {
        await _clearFailedLogin(user.id);
    } catch (_) { /* noop */ }

    await ensureDefaultUserRole(pool, user.id);

    try {
        await pool.execute(
            'UPDATE users SET last_login_at = NOW(), login_count = COALESCE(login_count, 0) + 1 WHERE id = ?',
            [user.id]
        );
    } catch (_) { /* legacy DB without counters */ }

    const tokenVersion = await getUserTokenVersion(user.id);
    const token = jwt.sign(
        { id: user.id, userId: user.id, username: user.username, tv: tokenVersion },
        process.env.JWT_SECRET,
        { ...JWT_SIGN_OPTIONS_BASE, expiresIn: JWT_EXPIRY }
    );

    const jwtExpiryMs = (/^\d+d$/.test(JWT_EXPIRY))
        ? parseInt(JWT_EXPIRY, 10) * 24 * 60 * 60 * 1000
        : 24 * 60 * 60 * 1000;

    res.cookie('authToken', token, {
        httpOnly: true,
        secure: isSecureCookie(),
        sameSite: 'strict',
        maxAge: jwtExpiryMs,
        path: '/',
    });

    const label = provider === 'github' ? 'GitHub' : 'Google';
    await logUserActivity(user.id, 'oauth_login', `Signed in via ${label}`, req);

    try {
        await pool.execute(
            'INSERT INTO audit_log (user_id, action, entity_type, details, ip_address, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
            [
                user.id,
                'login_success',
                'auth',
                JSON.stringify({ method: 'oauth', provider }),
                req.ip || null,
                req.get('User-Agent') || null,
            ]
        );
    } catch (_) { /* audit_log may not exist */ }

    logSecurityEvent('auth.oauth_login_success', req, { userId: user.id, provider });

    const dest = attachOAuthLoginSuccessQuery(nextStored);

    await teardownSessionAndRedirect(dest);
}

/**
 * Complete OAuth login after TOTP / backup-code challenge.
 * Session must contain oauthMfaPending from handleOAuthSuccess.
 */
router.post('/oauth/complete-mfa', loginLimiter, async (req, res) => {
    try {
        const pending = req.session && req.session.oauthMfaPending;
        const maxAgeMs = 10 * 60 * 1000;
        if (!pending || !pending.userId || !pending.createdAt || (Date.now() - Number(pending.createdAt)) > maxAgeMs) {
            if (req.session) delete req.session.oauthMfaPending;
            return res.status(401).json({
                message: 'Social sign-in MFA session expired. Please sign in again.',
                oauthMfaExpired: true,
            });
        }

        const twoFactorCode = req.body && (req.body.two_factor_code || req.body.twoFactorCode);
        const [rows] = await pool.execute(
            `SELECT id, username, email, is_banned, is_deactivated, is_archived, account_status,
                    locked_until, totp_enabled, totp_secret, totp_backup_codes, is_verified
             FROM users WHERE id = ? LIMIT 1`,
            [pending.userId]
        );
        if (!rows.length) {
            delete req.session.oauthMfaPending;
            return res.status(401).json({ message: 'Account not found.' });
        }
        const user = rows[0];
        if (!user.totp_enabled) {
            delete req.session.oauthMfaPending;
            return res.status(400).json({ message: 'Two-factor authentication is not enabled on this account.' });
        }

        const blockMessage = getLoginBlockMessage(user);
        if (blockMessage) {
            delete req.session.oauthMfaPending;
            return res.status(403).json({ message: blockMessage });
        }

        const { verifyLoginCode } = require('./two-factor');
        const check = await verifyLoginCode(user, twoFactorCode);
        if (!check.ok) {
            if (!twoFactorCode) {
                return res.status(401).json({
                    message: 'Two-factor code required.',
                    twoFactorRequired: true,
                    oauthMfa: true,
                });
            }
            await _recordFailedLogin(user, req);
            logSecurityEvent('auth.oauth_mfa_failed', req, { userId: user.id, provider: pending.provider });
            return res.status(401).json({
                message: 'Invalid two-factor code.',
                twoFactorRequired: true,
                oauthMfa: true,
            });
        }

        await _clearFailedLogin(user.id);
        await ensureDefaultUserRole(pool, user.id);

        try {
            await pool.execute(
                'UPDATE users SET last_login_at = NOW(), login_count = COALESCE(login_count, 0) + 1 WHERE id = ?',
                [user.id]
            );
        } catch (_) { /* legacy DB */ }

        const tokenVersion = await getUserTokenVersion(user.id);
        const token = jwt.sign(
            { id: user.id, userId: user.id, username: user.username, tv: tokenVersion },
            process.env.JWT_SECRET,
            { ...JWT_SIGN_OPTIONS_BASE, expiresIn: JWT_EXPIRY }
        );
        const jwtExpiryMs = (/^\d+d$/.test(JWT_EXPIRY))
            ? parseInt(JWT_EXPIRY, 10) * 24 * 60 * 60 * 1000
            : 24 * 60 * 60 * 1000;

        res.cookie('authToken', token, {
            httpOnly: true,
            secure: isSecureCookie(),
            sameSite: 'strict',
            maxAge: jwtExpiryMs,
            path: '/',
        });

        const nextPath = sanitizeOAuthRelativeNext(pending.next) || '/';
        const provider = pending.provider || 'oauth';
        delete req.session.oauthMfaPending;

        const label = provider === 'github' ? 'GitHub' : (provider === 'google' ? 'Google' : 'OAuth');
        await logUserActivity(user.id, 'oauth_login', `Signed in via ${label} (MFA)`, req);
        logSecurityEvent('auth.oauth_login_success', req, { userId: user.id, provider, mfa: true });

        return res.json({
            success: true,
            redirect: attachOAuthLoginSuccessQuery(nextPath),
            user: { id: user.id, username: user.username, email: user.email },
        });
    } catch (err) {
        console.error('OAuth complete-mfa error:', err);
        return res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Export Router
 * 
 * Exports the authentication router for use in main server file.
 */
module.exports = router;
