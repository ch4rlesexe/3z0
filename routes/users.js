/**
 * Users Routes Module
 * 
 * Handles all user profile and account management endpoints:
 * - User profile retrieval and updates
 * - Profile picture and banner uploads
 * - User search and discovery
 * - Account settings management
 * - Admin user management operations
 * 
 * @module routes/users
 * @requires express
 * @requires express-validator
 * @requires multer
 */

const express = require('express');
const { body, validationResult } = require('express-validator');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createIpLimiter, createUserOrIpLimiter, IS_PRODUCTION } = require('../lib/route-rate-limits');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const pool = require('../config/database');
const { getDbDriver } = require('../config/database');
const { authenticateToken, optionalAuth, requireAdmin, requirePermission, hasPermission } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { sanitize, sanitizeText, decodeHtmlEntities } = require('../lib/sanitize');

const BIO_MAX_LENGTH = 500;
const { jsonForUploadError } = require('../lib/upload-error');
const { requireImageMagicBytes } = require('../lib/upload-magic');
const { isBlockedUsername, containsBadWords } = require('../utils/filter');
const IS_POSTGRES = getDbDriver() === 'postgres';
const { adjustUserStat, syncUserProfileStats } = require('../lib/profile-stats');
const { invalidateUserSessions, bumpAndInvalidateUserSessions } = require('../lib/session-invalidate');
const { validatePasswordStrength } = require('../lib/password-strength');

/**
 * Defensive sanitizer for user-supplied names that are embedded into
 * notification messages (which may later be rendered with innerHTML on
 * the client). Strips HTML/JS and length-caps so stored XSS cannot ride
 * through a notification text field.
 */
function _safeNameForNotification(...values) {
    for (const v of values) {
        if (typeof v === 'string' && v.trim().length > 0) {
            return sanitizeText(v.trim()).slice(0, 80) || 'Someone';
        }
    }
    return 'Someone';
}

function toDbFlag(value) {
    return value ? 1 : 0;
}

/** Public wall feed visibility — authors always see their own hidden messages. */
function wallVisibilityClause(viewerId, alias = 'wm') {
    if (viewerId != null) {
        return `(${alias}.is_hidden = FALSE OR ${alias}.author_id = ?)`;
    }
    return `${alias}.is_hidden = FALSE`;
}

function wallModerationMessage(isHidden, action) {
    if (isHidden) {
        return `${action} but hidden for moderation due to filtered words`;
    }
    return `${action} successfully`;
}
const { optimizeImage } = require('../utils/image-optimizer');
const { logUserActivity } = require('../utils/activityLogger');
const { fetchWallUserVotes } = require('../lib/vote-counts');
const {
    adjustWallVoteCounts,
    incrementWallReplyCount,
    decrementWallReplyCount,
} = require('../lib/vote-denorm');
const { withTransaction } = require('../lib/db-transaction');
const { ensureContributorDefaultPermissions } = require('../lib/ensure-core-permissions');
const { clearPermissionCacheForUser } = require('../lib/permissions');
const { isDuplicateKeyError } = require('../lib/db-dialect');
const { isActiveUsernameTaken } = require('../lib/user-archive');
const { isAccountInactive } = require('../lib/account-status');
const { sanitizeSocialLinksInput, parseSocialLinksField, normalizeSocialLinksForDisplay } = require('../lib/social-links');
const { findPublicUserByUsername, normalizeUsername, isSafeUsername } = require('../lib/user-lookup');
const { mutedFilterSql, isSeparated } = require('../lib/user-mutes');
const { blockIfMuted } = require('../middleware/mute-check');
const {
    isContentDeleted,
    normalizeUserContentRow,
    softDeleteByUser,
    softDeleteByModerator
} = require('../lib/user-content-soft-delete');
const { userHasAdminAccess } = require('../lib/permissions');
const { ciLike } = require('../lib/search-sql');
const { createNotification } = require('../utils/notifications');
const { logStaffAction } = require('../utils/activityLogger');
const { sendTemplatedEmail, sendEmailChangeCodeEmail } = require('../config/email');
const {
    PENDING_EMAIL_TTL_MS,
    EMAIL_CHANGE_CODE_LENGTH,
    hashEmailChangeCode,
    generateEmailChangeCode,
    verifyEmailChangeCode,
    normalizeEmail,
    isValidEmailFormat,
    ensurePendingEmailColumns,
} = require('../lib/email-change');
const { CHECK_SPAM_FOLDER_HINT } = require('../lib/email-user-hints');
const jwt = require('jsonwebtoken');
const { isSecureCookie } = require('../lib/cookie-secure');

function getCanonicalEmailOrigin() {
    const raw = (process.env.BASE_URL || '').trim();
    if (!raw) return null;
    try {
        const parsed = new URL(raw);
        if (!['http:', 'https:'].includes(parsed.protocol)) return null;
        const host = parsed.hostname;
        const isLoopback = ['localhost', '127.0.0.1', '::1'].includes(host);
        // Production must never email loopback reactivation links. Local/dev may,
        // so account disable/reactivate can be tested with BASE_URL=http://localhost:3000.
        if (isLoopback && process.env.NODE_ENV === 'production') return null;
        return parsed.origin;
    } catch (_) {
        return null;
    }
}

const JWT_SIGN_OPTIONS = { algorithm: 'HS256' };
const {
    issueAccountConfirmCode,
    consumeAccountConfirmCode,
    looksLikeSixDigitCode,
} = require('../lib/account-confirm');
const { verifyAndConsumeTotp } = require('../lib/totp-consume');

/**
 * Confirm destructive account actions with password, TOTP, or an emailed code.
 * An email address alone is never accepted — it is not a secret.
 * @param {number} userId
 * @param {string} secret
 * @param {{ action?: 'delete'|'disable', totpCode?: string }} [opts]
 */
async function verifyAccountConfirmation(userId, secret, opts = {}) {
    const input = typeof secret === 'string' ? secret.trim() : '';
    const action = opts.action === 'disable' ? 'disable' : 'delete';
    const totpCode = typeof opts.totpCode === 'string' ? opts.totpCode.trim() : '';

    let rows;
    try {
        [rows] = await pool.execute(
            'SELECT password, email, google_id, github_id, totp_enabled, totp_secret FROM users WHERE id = ?',
            [userId]
        );
    } catch (_) {
        [rows] = await pool.execute(
            'SELECT password, email, google_id, github_id FROM users WHERE id = ?',
            [userId]
        );
    }
    if (!rows.length) {
        return { ok: false, status: 404, message: 'User not found' };
    }

    const user = rows[0];
    const hasOAuth = !!(user.google_id || user.github_id);

    if (input) {
        try {
            if (await bcrypt.compare(input, user.password)) {
                return { ok: true };
            }
        } catch (_) { /* invalid hash */ }
    }

    const codeCandidate = totpCode || (looksLikeSixDigitCode(input) ? input : '');
    if (codeCandidate && user.totp_enabled && user.totp_secret) {
        const totpOk = await verifyAndConsumeTotp({
            secret: user.totp_secret,
            token: codeCandidate,
            userId,
        });
        if (totpOk) return { ok: true };
    }

    if (codeCandidate && await consumeAccountConfirmCode(userId, action, codeCandidate)) {
        return { ok: true };
    }

    if (!input && !totpCode) {
        return {
            ok: false,
            status: 400,
            message: hasOAuth
                ? 'Password, authenticator code, or emailed confirmation code is required.'
                : 'Password is required to confirm this action.',
        };
    }

    return {
        ok: false,
        status: 401,
        message: hasOAuth
            ? 'Confirmation failed. Use your password, a 2FA code, or request an emailed confirmation code.'
            : 'Password is incorrect',
    };
}

function setSessionAuthCookie(res, { userId, username, tokenVersion, rememberMe = false }) {
    const expiryTime = rememberMe ? '30d' : (process.env.JWT_EXPIRY || '24h');
    const cookieMaxAge = rememberMe ? (30 * 24 * 60 * 60 * 1000) : (24 * 60 * 60 * 1000);
    const claims = { id: userId, userId, username, tv: tokenVersion };
    if (rememberMe) claims.rm = true;
    const token = jwt.sign(claims, process.env.JWT_SECRET, { ...JWT_SIGN_OPTIONS, expiresIn: expiryTime });
    res.cookie('authToken', token, {
        httpOnly: true,
        secure: isSecureCookie(),
        sameSite: 'strict',
        maxAge: cookieMaxAge,
        path: '/',
    });
}

const router = express.Router();

router.use(methodRateLimit(
    createIpLimiter('rte-users-read', 90, 350),
    createUserOrIpLimiter('rte-users-write', 40, 160)
));

const profileWriteLimiter = createLimiter({
    prefix: 'rte-users-profile-write',
    windowMs: 15 * 60 * 1000,
    max: 25,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many profile updates; please slow down.' },
});

const wallMutateLimiter = createLimiter({
    prefix: 'rte-users-wall-mutate',
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many wall changes; please slow down.' },
});

const profileReadLimiter = createLimiter({
    prefix: 'rte-users-profile-read',
    windowMs: 60 * 1000,
    max: IS_PRODUCTION ? 60 : 250,
    keyGenerator: (req) => `ip:${req.ip}`,
    message: { message: 'Too many requests; please slow down.' },
});

function isSafeNameField(value, { min = 1, max = 80 } = {}) {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (trimmed.length < min || trimmed.length > max) return false;
    if (/[<>]/.test(trimmed)) return false;
    if (/&(?:#\d+|#x[0-9a-f]+|lt|gt);?/i.test(trimmed)) return false;
    if (/(?:javascript:|on\w+\s*=)/i.test(trimmed)) return false;
    return /^[\p{L}\p{N} ._'-]+$/u.test(trimmed);
}

/** Top-level wall posts: 5 per minute per account (or IP if anonymous). */
const wallPostLimiter = createLimiter({
    prefix: 'rte-users-wallpost',
    windowMs: 1 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'You are posting on walls too quickly. Please wait a moment.' },
});

/** Wall replies: 15 per minute per account (or IP if anonymous). */
const wallReplyLimiter = createLimiter({
    prefix: 'rte-users-wallreply',
    windowMs: 1 * 60 * 1000,
    max: 15,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many wall replies; please slow down.' },
});

/**
 * Rate limiter for sensitive account operations (password change, disable, delete)
 * 5 attempts per 15 minutes per IP to prevent brute-force on current password
 */
const sensitiveActionLimiter = createLimiter({
    prefix: 'rte-users-sensitive',
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: { message: 'Too many attempts. Please try again later.' },
});

const emailChangeRequestLimiter = createLimiter({
    prefix: 'rte-users-email-change-req',
    windowMs: 60 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many email change requests. Please try again later.' },
});

/**
 * Rate limiter for wall-message votes — prevents script-driven vote bombing.
 * 60 votes per minute per IP.
 */
const wallVoteLimiter = createLimiter({
    prefix: 'rte-users-wallvote',
    windowMs: 1 * 60 * 1000,
    max: 60,
    message: { message: 'Too many vote requests; please slow down.' },
});

/** User mention / search discovery — allow anonymous with IP cap */
const userSearchLimiter = createLimiter({
    prefix: 'rte-users-search',
    windowMs: 1 * 60 * 1000,
    max: 90,
    message: { message: 'Too many user searches; please slow down.' },
});

/**
 * Multer Storage Configuration
 * 
 * Uses memory storage for manual processing/optimization via sharp.
 */
const storage = multer.memoryStorage();

/**
 * Rate limiter for image upload endpoints (profile picture, banner, etc.)
 *
 * Image uploads are disproportionately expensive: each one does a sharp()
 * resize/encode and writes to disk. Without this, an authenticated user
 * could burn CPU and fill disk by spamming the endpoint, even though
 * multer caps individual file size at 5 MB. Keyed on the authenticated
 * user id when present (falls back to IP for anon callers, though these
 * endpoints require auth).
 */
const uploadLimiter = createLimiter({
    prefix: 'rte-users-upload',
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20,                  // 20 uploads per user per 15 minutes
    keyGenerator: (req) => (req.user && req.user.id)
        ? `user:${req.user.id}`
        : `ip:${req.ip}`,
    message: { message: 'Too many uploads. Please wait a few minutes before trying again.' }
});

const upload = multer({
    storage: storage,
    limits: {
        fileSize: 5 * 1024 * 1024 // 5MB limit
    },
    fileFilter: function (req, file, cb) {
        //Strictly check for and validate both the extention AND the mimetype
        const allowedTypes = /jpeg|jpg|png|gif|webp/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);
        // Check file type
        if (extname && mimetype) {
            cb(null, true);
        } else {
            cb(new Error('Only image files are allowed'), false);
        }
    }
});

// Get current user's profile (for account settings)
// Uses minimal columns so missing migrations never cause 500.
router.get('/profile', authenticateToken, profileReadLimiter, async (req, res) => {
    try {
        let users;
        try {
            [users] = await pool.execute(
                `SELECT id, username, email, first_name, last_name, display_name,
                 profile_picture, bio, social_links, banner_image,
                 hide_followers, hide_following,
                 created_at, updated_at,
                 pending_email, pending_email_expires
                 FROM users WHERE id = ?`,
                [req.user.id]
            );
        } catch (_) {
            try {
                [users] = await pool.execute(
                    `SELECT id, username, email, first_name, last_name, display_name,
                     profile_picture, bio, social_links, banner_image,
                     hide_followers, hide_following,
                     created_at, updated_at FROM users WHERE id = ?`,
                    [req.user.id]
                );
            } catch (_) {
                [users] = await pool.execute(
                    `SELECT id, username, email, first_name, last_name, display_name,
                     profile_picture, bio, created_at, updated_at FROM users WHERE id = ?`,
                    [req.user.id]
                );
            }
        }

        if (users.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const user = users[0];
        const pendingExpires = user.pending_email_expires ? new Date(user.pending_email_expires).getTime() : 0;
        const pendingEmailActive = user.pending_email && pendingExpires > Date.now();
        const profile = {
            ...user,
            bio: typeof user.bio === 'string' ? decodeHtmlEntities(user.bio) : user.bio,
            social_links: parseSocialLinksField(user.social_links),
            banner_image: user.banner_image || null,
            hide_followers: Number(user.hide_followers || 0),
            hide_following: Number(user.hide_following || 0),
            pending_email: pendingEmailActive ? user.pending_email : null,
            pending_email_expires: pendingEmailActive ? user.pending_email_expires : null,
        };
        delete profile.pending_email_code_hash;
        res.json({ user: profile, ...profile });
    } catch (error) {
        console.error('Get user profile error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Toggle profile wall locking
router.patch('/wall-lock', authenticateToken, profileWriteLimiter, async (req, res) => {
    try {
        const { locked } = req.body;
        if (typeof locked !== 'boolean') {
            return res.status(400).json({ message: 'locked must be a boolean' });
        }
        await pool.execute(
            'UPDATE users SET wall_locked = ?, updated_at = NOW() WHERE id = ?',
            [locked ? 1 : 0, req.user.id]
        );
        await logUserActivity(req.user.id, locked ? 'wall_locked' : 'wall_unlocked', `${locked ? 'Locked' : 'Unlocked'} profile wall`, req);
        res.json({ message: `Wall ${locked ? 'locked' : 'unlocked'} successfully`, wall_locked: locked });
    } catch (error) {
        console.error('Toggle wall lock error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update profile privacy (followers/following visibility)
router.put('/profile/privacy', authenticateToken, profileWriteLimiter, async (req, res) => {
    try {
        const { hide_followers, hide_following } = req.body;
        const hideFollowers = hide_followers === true || hide_followers === 1 || hide_followers === '1';
        const hideFollowing = hide_following === true || hide_following === 1 || hide_following === '1';
        await pool.execute(
            'UPDATE users SET hide_followers = ?, hide_following = ?, updated_at = NOW() WHERE id = ?',
            [hideFollowers ? 1 : 0, hideFollowing ? 1 : 0, req.user.id]
        );
        res.json({ message: 'Privacy settings updated', hide_followers: hideFollowers, hide_following: hideFollowing });
    } catch (error) {
        console.error('Update privacy error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update user's social links
router.put('/social-links', authenticateToken, profileWriteLimiter, async (req, res) => {
    try {
        const { social_links } = req.body;

        const { clean, error } = sanitizeSocialLinksInput(social_links);
        if (error) {
            return res.status(400).json({ message: error });
        }

        await pool.execute(
            'UPDATE users SET social_links = ?, updated_at = NOW() WHERE id = ?',
            [JSON.stringify(clean), req.user.id]
        );

        // Log social links update activity
        await logUserActivity(req.user.id, 'social_links_updated', 'Social links updated', req);

        res.json({ message: 'Social links updated successfully' });
    } catch (error) {
        console.error('Update social links error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

const contributorRedeemLimiter = createLimiter({
    prefix: 'rte-contributor-redeem',
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many code attempts. Please wait before trying again.' },
});

// Redeem contributor invite code (logged-in users)
router.post('/redeem-contributor-code', authenticateToken, contributorRedeemLimiter, async (req, res) => {
    try {
        const { code } = req.body;
        if (!code || typeof code !== 'string') {
            return res.status(400).json({ message: 'Code is required' });
        }

        // If user already has post creation permissions, no need to redeem a code
        try {
            const [permRows] = await pool.execute(
                `SELECT COUNT(*) AS cnt
                 FROM permissions p
                 JOIN role_permissions rp ON p.id = rp.permission_id
                 JOIN user_roles ur ON rp.role_id = ur.role_id
                 WHERE ur.user_id = ? AND p.name IN ('posts.create', 'posts.publish')`,
                [req.user.id]
            );
            if (permRows && permRows[0] && permRows[0].cnt > 0) {
                return res.status(400).json({
                    message: 'You already have contributor-level post access.'
                });
            }
        } catch (permError) {
            // If permission check fails for any reason, continue to normal code flow
            console.error('Contributor perm pre-check error:', permError);
        }

        const [rows] = await pool.execute(
            'SELECT id, code, expires_at, max_uses, used_count, created_by, created_at FROM contributor_invite_codes WHERE code = ?',
            [code]
        );

        if (!rows.length) {
            return res.status(400).json({ message: 'Invalid contributor code' });
        }

        const invite = rows[0];

        if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
            return res.status(400).json({ message: 'This contributor code has expired' });
        }

        if (Number(invite.used_count) >= Number(invite.max_uses)) {
            return res.status(400).json({ message: 'This contributor code has already been used up' });
        }

        const [contributorRoleRows] = await pool.execute(
            'SELECT id FROM roles WHERE name = ?',
            ['contributor']
        );

        if (!contributorRoleRows.length) {
            return res.status(500).json({ message: 'Contributor role is not configured; contact support.' });
        }

        const contributorRoleId = contributorRoleRows[0].id;

        const [existing] = await pool.execute(
            'SELECT id FROM user_roles WHERE user_id = ? AND role_id = ?',
            [req.user.id, contributorRoleId]
        );

        if (existing.length) {
            return res.status(400).json({ message: 'You already have contributor access' });
        }

        // Guarantee the contributor role carries the full default permission set
        // before assigning it (heals older DBs that omitted posts.publish, etc.).
        await ensureContributorDefaultPermissions(pool);

        await withTransaction(async (conn) => {
            const [slotClaim] = await conn.execute(
                'UPDATE contributor_invite_codes SET used_count = used_count + 1 WHERE id = ? AND used_count < max_uses',
                [invite.id]
            );
            const claimed = slotClaim && (slotClaim.affectedRows ?? slotClaim.rowCount ?? 0);
            if (!claimed) {
                const err = new Error('code_used_up');
                err.code = 'code_used_up';
                throw err;
            }

            await conn.execute(
                'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)',
                [req.user.id, contributorRoleId]
            );

            try {
                await conn.execute(
                    'INSERT INTO contributor_invite_redemptions (invite_code_id, user_id) VALUES (?, ?)',
                    [invite.id, req.user.id]
                );
            } catch (redemptionErr) {
                if (!/contributor_invite_redemptions|does not exist|ER_NO_SUCH_TABLE|42P01|23505|ER_DUP_ENTRY/i.test(String(redemptionErr.message || redemptionErr))) {
                    throw redemptionErr;
                }
            }
        });

        clearPermissionCacheForUser(req.user.id);

        await logUserActivity(
            req.user.id,
            'contributor_role_granted',
            'Contributor role granted via invite code',
            req
        );

        res.json({
            message: 'Contributor access granted! You can create and publish posts.',
            canPublish: true,
        });
    } catch (error) {
        if (error && error.code === 'code_used_up') {
            return res.status(400).json({ message: 'This contributor code has already been used up' });
        }
        console.error('Redeem contributor code error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Update user's profile information
router.put('/profile', authenticateToken, profileWriteLimiter, async (req, res) => {
    try {
        const { username, display_name, first_name, last_name, email, bio, hide_followers, hide_following } = req.body;
        // These are plain-text identifier fields — rendering through the rich
        // HTML sanitizer would ALLOW tags like <p>/<strong>/<a> to survive in
        // a username or display name. Use sanitizeText (strips ALL tags) so
        // the stored value is pure text, and let the UI layer escape on render.
        const normalizedUsername = normalizeUsername(sanitizeText(String(username || '').trim()));
        const normalizedDisplayName = sanitizeText(String(display_name || '').trim());
        const normalizedFirstName = first_name ? sanitizeText(String(first_name).trim()) : null;
        const normalizedLastName = last_name ? sanitizeText(String(last_name).trim()) : null;
        // Bio is currently a plain-text field in the UI (rendered via textContent).
        // If it ever becomes a rich-text field, switch this back to `sanitize`.
        const trimmedBio = bio != null && String(bio).trim() ? sanitizeText(String(bio).trim()) : null;
        if (trimmedBio && trimmedBio.length > BIO_MAX_LENGTH) {
            return res.status(400).json({ message: `Bio must be ${BIO_MAX_LENGTH} characters or fewer` });
        }
        const normalizedBio = trimmedBio;

        // Get current user data
        const [currentUsers] = await pool.execute(
            'SELECT username, display_name, email, is_verified, username_changed_at, display_name_changed_at FROM users WHERE id = ?',
            [req.user.id]
        );

        if (currentUsers.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const currentUser = currentUsers[0];
        const now = new Date();

        // Check username change limit (4 weeks)
        if (normalizedUsername !== currentUser.username) {
            if (currentUser.username_changed_at) {
                const lastChange = new Date(currentUser.username_changed_at);
                const fourWeeksAgo = new Date(now.getTime() - (4 * 7 * 24 * 60 * 60 * 1000));

                if (lastChange > fourWeeksAgo) {
                    const daysRemaining = Math.ceil((4 * 7 * 24 * 60 * 60 * 1000 - (now.getTime() - lastChange.getTime())) / (1000 * 60 * 60 * 24));
                    return res.status(400).json({
                        message: `Username can only be changed once every 4 weeks. You can change it again in ${daysRemaining} days.`
                    });
                }
            }
        }

        // Check display name change limit (1 week)
        if (normalizedDisplayName !== currentUser.display_name) {
            if (currentUser.display_name_changed_at) {
                const lastChange = new Date(currentUser.display_name_changed_at);
                const oneWeekAgo = new Date(now.getTime() - (7 * 24 * 60 * 60 * 1000));

                if (lastChange > oneWeekAgo) {
                    const daysRemaining = Math.ceil((7 * 24 * 60 * 60 * 1000 - (now.getTime() - lastChange.getTime())) / (1000 * 60 * 60 * 24));
                    return res.status(400).json({
                        message: `Display name can only be changed once every week. You can change it again in ${daysRemaining} days.`
                    });
                }
            }
        }

        // Validate required fields (email is changed via /email-change/*, not profile save)
        if (!normalizedUsername || !normalizedDisplayName) {
            return res.status(400).json({ message: 'Username and display name are required' });
        }
        if (!isSafeUsername(normalizedUsername)) {
            return res.status(400).json({ message: 'Username may only contain lowercase letters, numbers, and underscores (3-30 chars).' });
        }
        // Allow keeping an existing reserved username (e.g. bootstrap "admin");
        // only block switching *to* a reserved name.
        if (
            isBlockedUsername(normalizedUsername)
            && normalizedUsername !== normalizeUsername(String(currentUser.username || ''))
        ) {
            return res.status(400).json({ message: 'This username is not allowed. Please choose a different one.' });
        }
        if (!isSafeNameField(normalizedDisplayName, { min: 2, max: 80 })) {
            return res.status(400).json({ message: 'Display name contains invalid characters.' });
        }
        if (normalizedFirstName && !isSafeNameField(normalizedFirstName, { min: 1, max: 50 })) {
            return res.status(400).json({ message: 'First name contains invalid characters.' });
        }
        if (normalizedLastName && !isSafeNameField(normalizedLastName, { min: 1, max: 50 })) {
            return res.status(400).json({ message: 'Last name contains invalid characters.' });
        }
        const normalizedEmail = normalizeEmail(email);
        if (email != null && normalizedEmail && normalizedEmail !== normalizeEmail(currentUser.email)) {
            return res.status(400).json({
                message: 'To change your email, request a verification code sent to your new address first.',
                emailChangeRequired: true,
            });
        }

        const taken = await isActiveUsernameTaken(pool, normalizedUsername, req.user.id);
        if (taken) {
            return res.status(400).json({ message: 'Username is already taken' });
        }

        const currentEmail = normalizeEmail(currentUser.email);

        // Prepare update query with conditional timestamp updates
        let updateQuery = 'UPDATE users SET username = ?, display_name = ?, first_name = ?, last_name = ?, bio = ?';
        const updateValues = [normalizedUsername, normalizedDisplayName, normalizedFirstName, normalizedLastName, normalizedBio];
        if (typeof hide_followers === 'boolean' || typeof hide_followers === 'number') {
            updateQuery += ', hide_followers = ?';
            updateValues.push(hide_followers ? 1 : 0);
        }
        if (typeof hide_following === 'boolean' || typeof hide_following === 'number') {
            updateQuery += ', hide_following = ?';
            updateValues.push(hide_following ? 1 : 0);
        }

        // Update timestamps if values changed
        if (normalizedUsername !== currentUser.username) {
            updateQuery += ', username_changed_at = NOW()';
        }
        if (normalizedDisplayName !== currentUser.display_name) {
            updateQuery += ', display_name_changed_at = NOW()';
        }

        updateQuery += ', updated_at = NOW() WHERE id = ?';
        updateValues.push(req.user.id);

        await pool.execute(updateQuery, updateValues);

        // Log profile update activity
        await logUserActivity(req.user.id, 'profile_updated', 'Updated profile information', req);

        res.json({ message: 'Profile updated successfully', email: currentEmail });
    } catch (error) {
        console.error('Update profile error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Request a verification code to change email (sent to the new address)
router.post('/email-change/request', authenticateToken, emailChangeRequestLimiter, [
    body('new_email').isEmail().withMessage('A valid new email is required'),
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            const first = errors.array()[0];
            return res.status(400).json({ message: first.msg || 'Invalid input', errors: errors.array() });
        }

        await ensurePendingEmailColumns(pool, IS_POSTGRES);

        const newEmail = normalizeEmail(req.body.new_email);
        if (!isValidEmailFormat(newEmail)) {
            return res.status(400).json({ message: 'A valid new email is required' });
        }

        const [users] = await pool.execute(
            'SELECT email, username FROM users WHERE id = ?',
            [req.user.id]
        );
        if (!users.length) {
            return res.status(404).json({ message: 'User not found' });
        }

        const currentEmail = normalizeEmail(users[0].email);
        if (newEmail === currentEmail) {
            return res.status(400).json({ message: 'That is already your current email address.' });
        }

        const [existingEmails] = await pool.execute(
            'SELECT id FROM users WHERE LOWER(email) = ? AND id != ?',
            [newEmail, req.user.id]
        );
        if (existingEmails.length > 0) {
            return res.status(400).json({ message: 'Email is already taken' });
        }

        const code = generateEmailChangeCode();
        const codeHash = hashEmailChangeCode(code);
        const expiresAt = new Date(Date.now() + PENDING_EMAIL_TTL_MS);

        await pool.execute(
            `UPDATE users SET
                pending_email = ?,
                pending_email_code_hash = ?,
                pending_email_expires = ?,
                updated_at = NOW()
             WHERE id = ?`,
            [newEmail, codeHash, expiresAt, req.user.id]
        );

        const sent = await sendEmailChangeCodeEmail(newEmail, users[0].username, code);
        if (!sent) {
            return res.status(503).json({ message: 'Could not send verification email. Please try again later.' });
        }

        await logUserActivity(req.user.id, 'email_change_requested', `Requested email change to ${newEmail}`, req);

        res.json({
            message: `Verification code sent to your new email address. ${CHECK_SPAM_FOLDER_HINT}`,
            pending_email: newEmail,
            expires_in_seconds: Math.floor(PENDING_EMAIL_TTL_MS / 1000),
        });
    } catch (error) {
        console.error('Email change request error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Confirm email change with verification code from new address
router.post('/email-change/confirm', authenticateToken, sensitiveActionLimiter, [
    body('new_email').isEmail().withMessage('A valid new email is required'),
    body('code')
        .isString()
        .trim()
        .isLength({ min: EMAIL_CHANGE_CODE_LENGTH, max: EMAIL_CHANGE_CODE_LENGTH })
        .matches(/^\d+$/)
        .withMessage('Verification code must be 6 digits'),
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            const first = errors.array()[0];
            return res.status(400).json({ message: first.msg || 'Invalid input', errors: errors.array() });
        }

        await ensurePendingEmailColumns(pool, IS_POSTGRES);

        const newEmail = normalizeEmail(req.body.new_email);
        const code = String(req.body.code || '').trim();

        const [users] = await pool.execute(
            `SELECT email, username, pending_email, pending_email_code_hash, pending_email_expires
             FROM users WHERE id = ?`,
            [req.user.id]
        );
        if (!users.length) {
            return res.status(404).json({ message: 'User not found' });
        }

        const user = users[0];
        const pendingEmail = normalizeEmail(user.pending_email);
        if (!pendingEmail || pendingEmail !== newEmail) {
            return res.status(400).json({ message: 'No pending email change matches that address. Request a new code.' });
        }

        const expiresAt = user.pending_email_expires ? new Date(user.pending_email_expires).getTime() : 0;
        if (!expiresAt || expiresAt <= Date.now()) {
            return res.status(400).json({ message: 'Verification code expired. Request a new code.' });
        }

        if (!verifyEmailChangeCode(user.pending_email_code_hash, code)) {
            return res.status(400).json({ message: 'Invalid verification code.' });
        }

        const [existingEmails] = await pool.execute(
            'SELECT id FROM users WHERE LOWER(email) = ? AND id != ?',
            [newEmail, req.user.id]
        );
        if (existingEmails.length > 0) {
            return res.status(400).json({ message: 'Email is already taken' });
        }

        try {
            await pool.execute(
                `UPDATE users SET
                    email = ?,
                    pending_email = NULL,
                    pending_email_code_hash = NULL,
                    pending_email_expires = NULL,
                    is_verified = 1,
                    email_verified = 1,
                    verification_token = NULL,
                    verification_token_hash = NULL,
                    verification_token_expires = NULL,
                    token_version = COALESCE(token_version, 0) + 1,
                    updated_at = NOW()
                 WHERE id = ?`,
                [newEmail, req.user.id]
            );
            invalidateUserSessions(req.user.id);
        } catch (updateErr) {
            const msg = String(updateErr && updateErr.message || '');
            if (msg.includes('verification_token_hash') || msg.includes('token_version')) {
                await pool.execute(
                    `UPDATE users SET
                        email = ?,
                        pending_email = NULL,
                        pending_email_code_hash = NULL,
                        pending_email_expires = NULL,
                        is_verified = 1,
                        email_verified = 1,
                        verification_token = NULL,
                        updated_at = NOW()
                     WHERE id = ?`,
                    [newEmail, req.user.id]
                );
            } else {
                throw updateErr;
            }
        }

        await logUserActivity(req.user.id, 'email_changed', `Email changed to ${newEmail}`, req);

        const [sessionUser] = await pool.execute(
            'SELECT username, token_version FROM users WHERE id = ?',
            [req.user.id]
        );
        if (sessionUser.length) {
            setSessionAuthCookie(res, {
                userId: req.user.id,
                username: sessionUser[0].username,
                tokenVersion: sessionUser[0].token_version,
                rememberMe: !!(req.user && req.user.rm),
            });
        }

        res.json({
            message: 'Email address updated successfully.',
            email: newEmail,
        });
    } catch (error) {
        console.error('Email change confirm error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Upload profile picture
router.post('/profile_picture', authenticateToken, uploadLimiter, upload.single('profile_picture'), requireImageMagicBytes, async (req, res) => {
    try {
        const optimizedName = await optimizeImage(req.file.buffer, 'uploads', 'avatar', 'avatar');
        const imagePath = `/uploads/${optimizedName}`;

        // Update user's profile picture in database
        await pool.execute(
            'UPDATE users SET profile_picture = ?, avatar = ?, updated_at = NOW() WHERE id = ?',
            [imagePath, imagePath, req.user.id]
        );

        // Log profile picture upload activity
        await logUserActivity(req.user.id, 'profile_picture_uploaded', 'Profile picture uploaded', req);

        res.json({
            message: 'Profile picture updated successfully',
            profile_picture: imagePath
        });
    } catch (error) {
        if (error && (error.status === 400 || error.code === 'INVALID_IMAGE_MAGIC')) {
            const u = jsonForUploadError(error);
            return res.status(u.status).json({ message: u.message });
        }
        console.error('Profile picture upload error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Upload banner image
router.post('/banner_image', authenticateToken, uploadLimiter, upload.single('banner_image'), requireImageMagicBytes, async (req, res) => {
    try {
        const optimizedName = await optimizeImage(req.file.buffer, 'uploads', 'banner', 'banner');
        const imagePath = `/uploads/${optimizedName}`;

        // Update user's banner image in database
        await pool.execute(
            'UPDATE users SET banner_image = ?, updated_at = NOW() WHERE id = ?',
            [imagePath, req.user.id]
        );

        // Log banner image upload activity
        await logUserActivity(req.user.id, 'banner_image_uploaded', 'Banner image uploaded', req);

        res.json({
            message: 'Banner image updated successfully',
            banner_image: imagePath
        });
    } catch (error) {
        if (error && (error.status === 400 || error.code === 'INVALID_IMAGE_MAGIC')) {
            const u = jsonForUploadError(error);
            return res.status(u.status).json({ message: u.message });
        }
        console.error('Banner image upload error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Remove profile picture
router.delete('/profile_picture', authenticateToken, uploadLimiter, async (req, res) => {
    try {
        // Get current profile picture path
        const [users] = await pool.execute(
            'SELECT profile_picture FROM users WHERE id = ?',
            [req.user.id]
        );

        if (users.length > 0 && users[0].profile_picture) {
            const oldImagePath = users[0].profile_picture.replace(/^\//, '');

            // Path traversal guard: only delete if path resolves within uploads/
            const resolvedPath = path.resolve(oldImagePath);
            const uploadsDir = path.resolve('uploads');
            if (resolvedPath.startsWith(uploadsDir + path.sep) && fs.existsSync(resolvedPath)) {
                fs.unlinkSync(resolvedPath);
            }
        }

        // Update database to remove profile picture
        await pool.execute(
            'UPDATE users SET profile_picture = NULL, avatar = NULL, updated_at = NOW() WHERE id = ?',
            [req.user.id]
        );

        // Log profile picture deletion activity
        await logUserActivity(req.user.id, 'profile_picture_deleted', 'Profile picture deleted', req);

        res.json({ message: 'Profile picture removed successfully' });
    } catch (error) {
        console.error('Remove profile picture error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Remove banner image
router.delete('/banner_image', authenticateToken, uploadLimiter, async (req, res) => {
    try {
        // Get current banner image path
        const [users] = await pool.execute(
            'SELECT banner_image FROM users WHERE id = ?',
            [req.user.id]
        );

        if (users.length > 0 && users[0].banner_image) {
            const oldImagePath = users[0].banner_image.replace(/^\//, '');

            // Path traversal guard: only delete if path resolves within uploads/
            const resolvedPath = path.resolve(oldImagePath);
            const uploadsDir = path.resolve('uploads');
            if (resolvedPath.startsWith(uploadsDir + path.sep) && fs.existsSync(resolvedPath)) {
                fs.unlinkSync(resolvedPath);
            }
        }

        // Update database to remove banner image
        await pool.execute(
            'UPDATE users SET banner_image = NULL, updated_at = NOW() WHERE id = ?',
            [req.user.id]
        );

        // Log banner image deletion activity
        await logUserActivity(req.user.id, 'banner_image_deleted', 'Banner image deleted', req);

        res.json({ message: 'Banner image removed successfully' });
    } catch (error) {
        console.error('Remove banner image error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get user profile by username
router.get('/:username/profile', profileReadLimiter, optionalAuth, async (req, res) => {
    try {
        const normalized = normalizeUsername(req.params.username);
        if (!normalized) {
            return res.status(404).json({ message: 'User not found' });
        }

        const [users] = await pool.execute(`
            SELECT 
                u.id, u.username, u.display_name, u.first_name, u.last_name,
                u.profile_picture, u.banner_image, u.bio,
                u.social_links, u.is_verified, u.is_banned, u.is_deactivated, u.is_archived,
                u.account_status, u.created_at, u.updated_at,
                (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id AND p.status = 'published') AS posts_count,
                (SELECT COUNT(*) FROM wall_messages wm WHERE wm.user_id = u.id
                    AND wm.deleted_by_user_at IS NULL AND wm.deleted_by_moderator_at IS NULL) AS wall_messages_count,
                (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) AS followers_count,
                (SELECT COUNT(*) FROM follows f WHERE f.follower_id = u.id) AS following_count,
                COALESCE(u.hide_followers, 0) as hide_followers,
                COALESCE(u.hide_following, 0) as hide_following,
                u.wall_locked
            FROM users u
            WHERE LOWER(u.username) = ?
        `, [normalized]);

        if (users.length === 0 || isAccountInactive(users[0])) {
            return res.status(404).json({ message: 'User not found' });
        }

        const user = users[0];

        void syncUserProfileStats(user.id).catch(() => {});

        const socialLinks = normalizeSocialLinksForDisplay(user.social_links);

        const requesterIsStaff = req.user
            ? (Number(req.user.id) === Number(user.id) || await hasPermission(req.user.id, 'admin.access'))
            : false;
        const canViewRoles = !!requesterIsStaff;
        let userRoles = [];
        if (canViewRoles) {
            const [roles] = await pool.execute(`
                SELECT r.id, r.name, r.color, r.is_system_role, r.description
                FROM user_roles ur
                JOIN roles r ON ur.role_id = r.id
                WHERE ur.user_id = ?
                ORDER BY r.is_system_role DESC, r.name
            `, [user.id]);
            userRoles = roles;
        }

        const isOwnerOrAdmin = requesterIsStaff;

        // Build public profile — omit sensitive/private fields for non-owner viewers (FINDING-005)
        const publicProfile = {
            id: user.id,
            username: typeof user.username === 'string' ? sanitize(user.username) : user.username,
            display_name: typeof user.display_name === 'string' ? sanitize(user.display_name) : user.display_name,
            profile_picture: user.profile_picture,
            banner_image: user.banner_image,
            bio: typeof user.bio === 'string' ? decodeHtmlEntities(sanitizeText(user.bio)) : user.bio,
            social_links: socialLinks,
            posts_count: user.posts_count,
            wall_messages_count: user.wall_messages_count,
            followers_count: user.followers_count,
            following_count: user.following_count,
            wall_locked: !!user.wall_locked,
            hide_followers: !!user.hide_followers,
            hide_following: !!user.hide_following,
            created_at: user.created_at,
            roles: userRoles
        };

        // Include private fields only for the profile owner or admins
        if (isOwnerOrAdmin) {
            publicProfile.first_name = typeof user.first_name === 'string' ? sanitize(user.first_name) : user.first_name;
            publicProfile.last_name = typeof user.last_name === 'string' ? sanitize(user.last_name) : user.last_name;
            publicProfile.is_verified = user.is_verified;
            publicProfile.updated_at = user.updated_at;
        }

        if (!req.user) {
            res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
        }

        res.json({
            user: publicProfile
        });

    } catch (error) {
        console.error('Get user profile error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get user's wall messages
router.get('/:username/wall', profileReadLimiter, optionalAuth, async (req, res) => {
    try {
        const { username } = req.params;
        // Clamp pagination to prevent DB/memory exhaustion via ?limit=1e9.
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
        const offset = (page - 1) * limit;

        // Get user ID
        const wallUser = await findPublicUserByUsername(pool, username);
        if (!wallUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const userId = wallUser.id;
        const viewerId = req.user ? req.user.id : null;

        // Get total count for pagination (top-level messages only, exclude replies)
        const countParams = viewerId ? [userId, viewerId] : [userId];
        const [countResult] = await pool.execute(`
            SELECT COUNT(*) as total
            FROM wall_messages wm
            WHERE wm.user_id = ? AND wm.parent_id IS NULL AND ${wallVisibilityClause(viewerId)}${mutedFilterSql('wm.author_id', viewerId)}
        `, countParams);

        const totalMessages = countResult[0].total;
        const totalPages = Math.ceil(totalMessages / limit);

        const sort = req.query.sort || 'newest';
        let orderClause;
        switch (sort) {
            case 'oldest':
                orderClause = 'wm.created_at ASC';
                break;
            case 'replies':
                orderClause = 'COALESCE(wm.reply_count, 0) DESC, wm.created_at DESC';
                break;
            case 'top_voted':
                orderClause = '(COALESCE(wm.upvote_count, 0) - COALESCE(wm.downvote_count, 0)) DESC, wm.created_at DESC';
                break;
            case 'most_upvoted':
                orderClause = 'COALESCE(wm.upvote_count, 0) DESC, wm.created_at DESC';
                break;
            case 'most_downvoted':
                orderClause = 'COALESCE(wm.downvote_count, 0) DESC, wm.created_at DESC';
                break;
            default: // 'newest'
                orderClause = 'wm.created_at DESC';
        }

        const voteSelectCols = `COALESCE(wm.upvote_count, 0) as upvotes,
                COALESCE(wm.downvote_count, 0) as downvotes,
                NULL as user_vote`;

        const [messages] = await pool.execute(`
            SELECT 
                wm.id,
                wm.author_id,
                wm.message as content,
                wm.is_hidden,
                wm.created_at,
                wm.updated_at,
                wm.deleted_by_user_at,
                wm.deleted_by_moderator_at,
                COALESCE(u.display_name, u.first_name, u.username) as author_name,
                u.username as author_username,
                u.profile_picture as author_avatar,
                ${voteSelectCols}
            FROM wall_messages wm
            JOIN users u ON wm.author_id = u.id
            WHERE wm.user_id = ? AND wm.parent_id IS NULL AND ${wallVisibilityClause(viewerId)}${mutedFilterSql('wm.author_id', viewerId)}
            ORDER BY ${orderClause}
            LIMIT ? OFFSET ?
        `, viewerId ? [userId, viewerId, limit, offset] : [userId, limit, offset]);

        let messagesWithReplies = messages.map((message) => ({
            ...normalizeUserContentRow(message),
            replies: []
        }));
        let allReplies = [];
        if (messages.length > 0) {
            const parentIds = messages.map((m) => m.id);
            const placeholders = parentIds.map(() => '?').join(',');
            const replyVoteCols = `COALESCE(wm.upvote_count, 0) as upvotes,
                    COALESCE(wm.downvote_count, 0) as downvotes,
                    NULL as user_vote`;
            const [replyRows] = await pool.execute(`
                SELECT 
                    wm.id,
                    wm.parent_id,
                    wm.author_id,
                    wm.message as content,
                    wm.is_hidden,
                    wm.created_at,
                    wm.updated_at,
                    wm.deleted_by_user_at,
                    wm.deleted_by_moderator_at,
                    COALESCE(u.display_name, u.first_name, u.username) as author_name,
                    u.username as author_username,
                    u.profile_picture as author_avatar,
                    ${replyVoteCols}
                FROM wall_messages wm
                JOIN users u ON wm.author_id = u.id
                WHERE wm.parent_id IN (${placeholders}) AND ${wallVisibilityClause(viewerId)}${mutedFilterSql('wm.author_id', viewerId)}
                ORDER BY wm.parent_id ASC, wm.created_at ASC
            `, viewerId ? [...parentIds, viewerId] : parentIds);
            allReplies = replyRows.map(normalizeUserContentRow);

            const repliesByParent = new Map();
            for (const reply of allReplies) {
                const pid = Number(reply.parent_id);
                if (!repliesByParent.has(pid)) repliesByParent.set(pid, []);
                repliesByParent.get(pid).push(reply);
            }
            messagesWithReplies = messagesWithReplies.map((message) => ({
                ...message,
                replies: repliesByParent.get(Number(message.id)) || [],
            }));
        }

        const allWallIds = [
            ...messages.map((m) => m.id),
            ...allReplies.map((r) => r.id),
        ];
        if (req.user && allWallIds.length > 0) {
            const userVotes = await fetchWallUserVotes(req.user.id, allWallIds);
            for (const msg of messagesWithReplies) {
                msg.user_vote = userVotes.get(Number(msg.id)) || null;
                for (const reply of msg.replies || []) {
                    reply.user_vote = userVotes.get(Number(reply.id)) || null;
                }
            }
        }

        res.json({
            messages: messagesWithReplies,
            pagination: {
                currentPage: page,
                totalPages,
                totalMessages,
                hasNextPage: page < totalPages,
                hasPrevPage: page > 1
            }
        });
    } catch (error) {
        console.error('Error fetching wall messages:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Post message on user's wall
router.post('/:username/wall', wallPostLimiter, authenticateToken, blockIfMuted, async (req, res) => {
    try {
        const { username } = req.params;
        const { content, mentions = [] } = req.body;
        const authorId = req.user.id;

        if (!content || content.trim().length === 0) {
            return res.status(400).json({ message: 'Message content is required' });
        }

        if (content.length > 500) {
            return res.status(400).json({ message: 'Message too long (max 500 characters)' });
        }

        const wallUser = await findPublicUserByUsername(pool, username);
        if (!wallUser) {
            return res.status(404).json({ message: 'User not found' });
        }
        const userId = wallUser.id;

        if (wallUser.wall_locked) {
            return res.status(403).json({ message: 'Wall comments are locked' });
        }

        if (await isSeparated(pool, authorId, userId)) {
            return res.status(403).json({ message: 'You cannot post on this wall' });
        }

        // Insert wall message

        const safeContent = sanitize(content.trim()); // xss fix
        const isHidden = containsBadWords(safeContent);
        const [result] = await pool.execute(`
            INSERT INTO wall_messages (user_id, author_id, message, is_hidden)
            VALUES (?, ?, ?, ?)
        `, [userId, authorId, safeContent, toDbFlag(isHidden)]);

        const messageId = result.insertId;
        if (!isHidden) {
            await adjustUserStat(userId, 'wall_messages_count', 1);
        }

        // Create notifications for mentioned users
        if (mentions && mentions.length > 0) {
            for (const mentionedUsername of mentions) {
                try {
                    // Get the mentioned user's ID
                    const mentionedUser = await findPublicUserByUsername(pool, mentionedUsername);

                    if (mentionedUser) {
                        const mentionedUserId = mentionedUser.id;

                        // Don't notify the commenter about their own mention
                        if (mentionedUserId !== authorId) {
                            const mentionerName = _safeNameForNotification(req.user.first_name, req.user.display_name, req.user.username);
                            await createNotification({
                                userId: mentionedUserId,
                                fromUserId: authorId,
                                type: 'mention',
                                title: 'You were mentioned',
                                message: `${mentionerName} mentioned you in a wall message`,
                                data: { wall_username: username, wall_message_id: messageId },
                                actionUrl: `${process.env.BASE_URL || ''}/user/${username}#wall-message-${messageId}`
                            });
                        }
                    }
                } catch (error) {
                    console.error('Error creating mention notification:', error);
                }
            }
        }

        // Create notification for wall owner (if not posting on own wall)
        if (userId !== authorId) {
            const [authorUser] = await pool.execute(
                'SELECT display_name, username FROM users WHERE id = ?',
                [authorId]
            );

            const displayName = _safeNameForNotification(
                authorUser[0] && authorUser[0].display_name,
                authorUser[0] && authorUser[0].username
            );

            await createNotification({
                userId: userId,
                fromUserId: authorId,
                type: 'wall_comment',
                title: 'New Wall Message',
                message: `${displayName} posted on your wall`,
                data: { wall_username: username, wall_message_id: messageId },
                actionUrl: `${process.env.BASE_URL || ''}/user/${username}#wall-message-${messageId}`
            });
        }

        // Log wall post activity
        await logUserActivity(authorId, 'wall_post', `Posted on ${username}'s wall`, req);

        res.status(201).json({
            message: wallModerationMessage(isHidden, 'Message posted'),
            isHidden,
            messageId
        });
    } catch (error) {
        console.error('Error posting wall message:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Post reply to a wall message
router.post('/:username/wall/:messageId/reply', wallReplyLimiter, authenticateToken, blockIfMuted, async (req, res) => {
    try {
        const { username, messageId } = req.params;
        const { content, mentions = [] } = req.body;
        const authorId = req.user.id;

        if (!content || content.trim().length === 0) {
            return res.status(400).json({ message: 'Reply content is required' });
        }

        if (content.length > 500) {
            return res.status(400).json({ message: 'Reply too long (max 500 characters)' });
        }

        const wallUser = await findPublicUserByUsername(pool, username);
        if (!wallUser) {
            return res.status(404).json({ message: 'User not found' });
        }
        const userId = wallUser.id;

        if (wallUser.wall_locked) {
            return res.status(403).json({ message: 'Wall comments are locked' });
        }

        if (await isSeparated(pool, authorId, userId)) {
            return res.status(403).json({ message: 'You cannot reply on this wall' });
        }

        // Check if the parent message exists
        const [parentMessages] = await pool.execute(
            'SELECT id, user_id, author_id, message, parent_id, is_hidden, created_at FROM wall_messages WHERE id = ? AND user_id = ?',
            [messageId, userId]
        );

        if (parentMessages.length === 0) {
            return res.status(404).json({ message: 'Parent message not found' });
        }

        const parentUserId = parentMessages[0].author_id;

        // Insert reply

        const safeContent = sanitize(content.trim()); // xss fix
        const isHidden = containsBadWords(safeContent);
        const [result] = await pool.execute(`
            INSERT INTO wall_messages (user_id, author_id, message, parent_id, is_hidden)
            VALUES (?, ?, ?, ?, ?)
        `, [userId, authorId, safeContent, messageId, toDbFlag(isHidden)]);

        const replyId = result.insertId;
        await incrementWallReplyCount(messageId);

        // Notify the wall owner about the new reply (if not replying to own wall)
        // Uses createNotification() below (line ~891) — removed duplicate direct SQL insert

        // Create notifications for mentioned users
        if (mentions && mentions.length > 0) {
            for (const mentionedUsername of mentions) {
                try {
                    // Get the mentioned user's ID
                    const mentionedUser = await findPublicUserByUsername(pool, mentionedUsername);

                    if (mentionedUser) {
                        const mentionedUserId = mentionedUser.id;

                        // Don't notify the commenter about their own mention
                        if (mentionedUserId !== authorId) {
                            const mentionerName = _safeNameForNotification(req.user.first_name, req.user.display_name, req.user.username);
                            await createNotification({
                                userId: mentionedUserId,
                                fromUserId: authorId,
                                type: 'mention',
                                title: 'You were mentioned',
                                message: `${mentionerName} mentioned you in a wall reply`,
                                data: { wall_username: username, wall_message_id: messageId },
                                actionUrl: `${process.env.BASE_URL || ''}/user/${username}#wall-message-${messageId}`,
                            });
                        }
                    }
                } catch (error) {
                    console.error('Error creating mention notification:', error);
                }
            }
        }

        // Create notification for wall owner (if not replying on own wall)
        if (userId !== authorId) {
            const [authorUser] = await pool.execute(
                'SELECT display_name, username FROM users WHERE id = ?',
                [authorId]
            );

            const displayName = _safeNameForNotification(
                authorUser[0] && authorUser[0].display_name,
                authorUser[0] && authorUser[0].username
            );

            await createNotification({
                userId: userId,
                fromUserId: authorId,
                type: 'wall_reply',
                title: 'New Wall Reply',
                message: `${displayName} replied to a message on your wall`,
                data: { wall_username: username, wall_message_id: messageId },
                actionUrl: `${process.env.BASE_URL || ''}/user/${username}#wall-message-${messageId}`
            });
        }
        
        // Notify the original message author (if not the one replying and they are not the wall owner we just notified)
        if (parentUserId !== authorId && parentUserId !== userId) {
            const [authorUser] = await pool.execute('SELECT display_name, username FROM users WHERE id = ?', [authorId]);
            const displayName = authorUser.length > 0
                ? _safeNameForNotification(authorUser[0].display_name, authorUser[0].username)
                : 'Someone';
            // Sanitize the wall owner's username too, even though it's validated on write —
            // defense-in-depth against any historical bad rows.
            const safeWallUsername = sanitizeText(String(username || '')).slice(0, 60) || 'user';

            await createNotification({
                userId: parentUserId,
                fromUserId: authorId,
                type: 'wall_reply',
                title: 'New Reply',
                message: `${displayName} replied to your message on ${safeWallUsername}'s wall`,
                data: { wall_username: username, wall_message_id: messageId },
                actionUrl: `${process.env.BASE_URL || ''}/user/${username}#wall-message-${messageId}`
            });
        }

        // Log wall reply activity
        await logUserActivity(authorId, 'wall_reply', `Replied to message on ${username}'s wall`, req);

        res.status(201).json({
            message: wallModerationMessage(isHidden, 'Reply posted'),
            isHidden,
            replyId
        });
    } catch (error) {
        console.error('Error posting wall reply:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get user's posts
router.get('/:username/posts', profileReadLimiter, optionalAuth, async (req, res) => {
    try {
        const { username } = req.params;

        // Get user ID
        const wallUser = await findPublicUserByUsername(pool, username);
        if (!wallUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const userId = wallUser.id;

        // Get user's published posts only (drafts/archived/scheduled are private)
        const [posts] = await pool.execute(`
            SELECT 
                id,
                title,
                slug,
                excerpt,
                created_at,
                updated_at,
                COALESCE(view_count, 0) AS view_count
            FROM posts
            WHERE author_id = ? AND status = 'published'
            ORDER BY created_at DESC
        `, [userId]);

        res.json({ posts });
    } catch (error) {
        console.error('Error fetching user posts:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete a wall message (only by the author or wall owner)
// Edit wall message (author only)
router.put('/:username/wall/:messageId', authenticateToken, wallMutateLimiter, async (req, res) => {
    try {
        const { username, messageId } = req.params;
        const { content } = req.body;
        const currentUserId = req.user.id;

        if (!content || !content.trim()) {
            return res.status(400).json({ message: 'Message content is required' });
        }
        if (content.length > 500) {
            return res.status(400).json({ message: 'Message must be less than 500 characters' });
        }

        const wallUser = await findPublicUserByUsername(pool, username);
        if (!wallUser) return res.status(404).json({ message: 'User not found' });

        const [messages] = await pool.execute(
            'SELECT id, author_id, is_hidden, created_at, deleted_by_user_at, deleted_by_moderator_at FROM wall_messages WHERE id = ? AND user_id = ?',
            [messageId, wallUser.id]
        );
        if (messages.length === 0) return res.status(404).json({ message: 'Message not found' });

        if (Number(messages[0].author_id) !== Number(currentUserId)) {
            return res.status(403).json({ message: 'You can only edit your own messages' });
        }

        if (isContentDeleted(messages[0])) {
            return res.status(400).json({ message: 'This message was deleted and cannot be edited' });
        }

        // Sanitize content and apply the same bad-word moderation as blog comments.
        // Edits must never clear a prior moderator hide.
        const safeContent = sanitize(content.trim());
        const isHidden = containsBadWords(safeContent) || !!messages[0].is_hidden;

        // Update message — fall back gracefully if updated_at column doesn't exist (FINDING-004)
        try {
            await pool.execute(
                'UPDATE wall_messages SET message = ?, is_hidden = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [safeContent, toDbFlag(isHidden), messageId]
            );
        } catch (updateErr) {
            // Column may not exist in older schemas
            if (String(updateErr && updateErr.message || '').includes('updated_at')) {
                await pool.execute(
                    'UPDATE wall_messages SET message = ?, is_hidden = ? WHERE id = ?',
                    [safeContent, toDbFlag(isHidden), messageId]
                );
            } else {
                throw updateErr;
            }
        }

        await logUserActivity(currentUserId, 'wall_message_edited', `Edited wall message ID: ${messageId}`, req);

        res.json({
            message: wallModerationMessage(isHidden, 'Message updated'),
            isHidden
        });
    } catch (error) {
        console.error('Edit wall message error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete wall message
router.delete('/:username/wall/:messageId', authenticateToken, wallMutateLimiter, async (req, res) => {
    try {
        const { username, messageId } = req.params;
        const currentUserId = req.user.id;

        // Get user ID
        const wallUser = await findPublicUserByUsername(pool, username);
        if (!wallUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const userId = wallUser.id;

        // Get wall message
        const [messages] = await pool.execute(
            'SELECT id, user_id, author_id, message, parent_id, is_hidden, created_at, deleted_by_user_at, deleted_by_moderator_at FROM wall_messages WHERE id = ? AND user_id = ?',
            [messageId, userId]
        );

        if (messages.length === 0) {
            return res.status(404).json({ message: 'Message not found' });
        }

        const wallMessage = messages[0];
        const isOwnMessage = Number(wallMessage.author_id) === Number(currentUserId);
        const isWallOwner = Number(userId) === Number(currentUserId);
        const isStaff = await userHasAdminAccess(currentUserId)
            || await hasPermission(currentUserId, 'comments.delete');

        if (!isOwnMessage && !isWallOwner && !isStaff) {
            return res.status(403).json({ message: 'Not authorized to delete this message' });
        }

        if (isContentDeleted(wallMessage)) {
            return res.json({ message: 'Message already deleted', softDeleted: true });
        }

        const isHidden = wallMessage.is_hidden === true
            || wallMessage.is_hidden === 1
            || wallMessage.is_hidden === '1';
        const decrementWall = !isHidden;

        if (isOwnMessage) {
            await softDeleteByUser(pool, 'wall_messages', messageId);
            if (decrementWall) {
                await adjustUserStat(userId, 'wall_messages_count', -1);
            }
            await logUserActivity(currentUserId, 'wall_message_deleted_by_user', `User soft-deleted wall message ID: ${messageId}`, req);
            return res.json({ message: 'Message deleted', softDeleted: true, deletedBy: 'user' });
        }

        await softDeleteByModerator(pool, 'wall_messages', messageId);
        if (decrementWall) {
            await adjustUserStat(userId, 'wall_messages_count', -1);
        }
        await logUserActivity(currentUserId, 'wall_message_deleted_by_moderator', `Moderator soft-deleted wall message ID: ${messageId}`, req);
        res.json({ message: 'Message removed', softDeleted: true, deletedBy: 'moderator' });

    } catch (error) {
        console.error('Delete wall message error:', error);
        const msg = String(error && error.message || '');
        if (/deleted_by_moderator_at|deleted_by_user_at|column.*does not exist/i.test(msg)) {
            return res.status(503).json({
                message: 'Soft-delete columns are missing. Restart the server or run: npm run migrate:user-deleted-content'
            });
        }
        res.status(500).json({ message: 'Server error' });
    }
});

// Toggle wall message visibility (admin only)
router.patch('/wall/:messageId/visibility', authenticateToken, requireAdmin, wallMutateLimiter, async (req, res) => {
    try {
        const { messageId } = req.params;
        const { is_hidden } = req.body;

        await pool.execute(
            'UPDATE wall_messages SET is_hidden = ? WHERE id = ?',
            [toDbFlag(is_hidden), messageId]
        );

        // Log staff action for wall message visibility toggle
        await logStaffAction(req.user.id, is_hidden ? 'wall_message_hidden' : 'wall_message_shown', `Wall message ${is_hidden ? 'hidden' : 'shown'} by admin`, null, messageId, req);

        res.json({ message: `Wall message ${is_hidden ? 'hidden' : 'shown'} successfully` });
    } catch (error) {
        console.error('Toggle wall message visibility error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Add or update vote on a wall message
router.post('/:username/wall/:messageId/vote', wallVoteLimiter, authenticateToken, blockIfMuted, async (req, res) => {
    try {
        const { username, messageId } = req.params;
        const { type } = req.body; // 'up' or 'down'

        if (!['up', 'down'].includes(type)) {
            return res.status(400).json({ message: 'Invalid vote type' });
        }

        // Resolve :username to a user id and verify the wall message actually lives
        // on THAT user's wall. Prevents IDOR where any messageId could be voted on
        // regardless of the URL path.
        const wallUser = await findPublicUserByUsername(pool, username);
        if (!wallUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const [messages] = await pool.execute(
            'SELECT id, author_id, deleted_by_user_at, deleted_by_moderator_at FROM wall_messages WHERE id = ? AND user_id = ? AND is_hidden = FALSE',
            [messageId, wallUser.id]
        );
        if (messages.length === 0) {
            return res.status(404).json({ message: 'Wall message not found' });
        }
        if (isContentDeleted(messages[0])) {
            return res.status(400).json({ message: 'Cannot vote on a deleted message' });
        }
        if (await isSeparated(pool, req.user.id, messages[0].author_id)) {
            return res.status(403).json({ message: 'You cannot vote on this message' });
        }

        const result = await withTransaction(async (conn) => {
            const [existingVotes] = await conn.execute(
                'SELECT vote_type FROM wall_message_votes WHERE wall_message_id = ? AND user_id = ?',
                [messageId, req.user.id]
            );

            if (existingVotes.length > 0) {
                const currentVoteType = existingVotes[0].vote_type;
                if (currentVoteType === type) {
                    await conn.execute(
                        'DELETE FROM wall_message_votes WHERE wall_message_id = ? AND user_id = ?',
                        [messageId, req.user.id]
                    );
                    await adjustWallVoteCounts(messageId, currentVoteType, null, conn);
                    return { message: 'Vote removed', action: 'removed', status: 200 };
                }
                await conn.execute(
                    'UPDATE wall_message_votes SET vote_type = ? WHERE wall_message_id = ? AND user_id = ?',
                    [type, messageId, req.user.id]
                );
                await adjustWallVoteCounts(messageId, currentVoteType, type, conn);
                return { message: 'Vote updated', action: 'updated', status: 200 };
            }

            try {
                await conn.execute(
                    IS_POSTGRES
                        ? 'INSERT INTO wall_message_votes (wall_message_id, user_id, vote_type) VALUES (?, ?, ?) RETURNING wall_message_id'
                        : 'INSERT INTO wall_message_votes (wall_message_id, user_id, vote_type) VALUES (?, ?, ?)',
                    [messageId, req.user.id, type]
                );
                await adjustWallVoteCounts(messageId, null, type, conn);
                return { message: 'Vote recorded', action: 'added', status: 201 };
            } catch (insertError) {
                if (!isDuplicateKeyError(insertError)) throw insertError;

                const [raceVotes] = await conn.execute(
                    'SELECT vote_type FROM wall_message_votes WHERE wall_message_id = ? AND user_id = ?',
                    [messageId, req.user.id]
                );
                if (raceVotes.length === 0) {
                    const err = new Error('Vote race could not be resolved');
                    err.status = 409;
                    throw err;
                }
                if (raceVotes[0].vote_type === type) {
                    await conn.execute(
                        'DELETE FROM wall_message_votes WHERE wall_message_id = ? AND user_id = ?',
                        [messageId, req.user.id]
                    );
                    await adjustWallVoteCounts(messageId, type, null, conn);
                    return { message: 'Vote removed', action: 'removed', status: 200 };
                }
                const fromType = raceVotes[0].vote_type;
                await conn.execute(
                    'UPDATE wall_message_votes SET vote_type = ? WHERE wall_message_id = ? AND user_id = ?',
                    [type, messageId, req.user.id]
                );
                await adjustWallVoteCounts(messageId, fromType, type, conn);
                return { message: 'Vote updated', action: 'updated', status: 200 };
            }
        });

        return res.status(result.status).json({
            message: result.message,
            action: result.action,
        });
    } catch (error) {
        if (error.status === 409) {
            return res.status(409).json({ message: 'Please retry your vote' });
        }
        console.error('Wall message vote error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Change password
router.put('/change-password', sensitiveActionLimiter, authenticateToken, async (req, res) => {
    try {
        const { current_password, new_password } = req.body;

        if (!current_password || !new_password) {
            return res.status(400).json({ message: 'Current password and new password are required' });
        }

        if (new_password.length < 8) {
            return res.status(400).json({ message: 'New password must be at least 8 characters long' });
        }

        // SEC-008: Enforce password complexity on password change
        const pwCheck = validatePasswordStrength(new_password);
        if (!pwCheck.ok) {
            return res.status(400).json({ message: pwCheck.reason });
        }

        // Get user's current password
        const [users] = await pool.execute(
            'SELECT password FROM users WHERE id = ?',
            [req.user.id]
        );

        if (users.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Verify current password
        const isValidPassword = await bcrypt.compare(current_password, users[0].password);
        if (!isValidPassword) {
            return res.status(401).json({ message: 'Current password is incorrect' });
        }

        // Hash new password
        const hashedPassword = await bcrypt.hash(new_password, 12);

        // Update password and rotate token_version so other sessions are invalidated.
        try {
            await pool.execute(
                'UPDATE users SET password = ?, updated_at = NOW(), token_version = COALESCE(token_version, 0) + 1 WHERE id = ?',
                [hashedPassword, req.user.id]
            );
            invalidateUserSessions(req.user.id);
        } catch (_) {
            await pool.execute(
                'UPDATE users SET password = ?, updated_at = NOW() WHERE id = ?',
                [hashedPassword, req.user.id]
            );
            invalidateUserSessions(req.user.id);
        }

        // Log password change activity
        await logUserActivity(req.user.id, 'password_changed', 'Password changed', req);

        res.json({ message: 'Password changed successfully' });
    } catch (error) {
        console.error('Change password error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Note: /disable-account is defined below with full reactivation email support

/** Email a one-time code so OAuth users can confirm delete/disable without using email-as-password. */
router.post('/request-account-confirm', sensitiveActionLimiter, authenticateToken, async (req, res) => {
    try {
        const action = req.body && req.body.action === 'disable' ? 'disable' : 'delete';
        const [rows] = await pool.execute(
            'SELECT email, username, google_id, github_id FROM users WHERE id = ?',
            [req.user.id]
        );
        if (!rows.length) {
            return res.status(404).json({ message: 'User not found' });
        }
        const user = rows[0];
        const { code } = await issueAccountConfirmCode(req.user.id, action);
        const sent = await sendTemplatedEmail({
            to: user.email,
            category: 'critical',
            subject: action === 'disable' ? 'Confirm account disable' : 'Confirm account deletion',
            title: 'Confirm account action',
            preheader: 'Use this code to confirm a sensitive account change',
            body: `
                <h2>Hi ${String(user.username || '').replace(/[<>&]/g, '')},</h2>
                <p>You requested a confirmation code to <strong>${action === 'disable' ? 'disable' : 'permanently delete'}</strong> your account.</p>
                <div style="text-align: center; margin: 28px 0;">
                    <span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 8px; padding: 16px 28px; background: rgba(255,255,255,0.08); border-radius: 8px; font-family: monospace;">${code}</span>
                </div>
                <div class="info-box">This code expires in <strong>15 minutes</strong>.</div>
                <p style="color: #888; font-size: 13px;">If you did not request this, ignore this email and secure your account.</p>
            `,
        });
        if (!sent) {
            return res.status(503).json({
                message: 'Could not send confirmation email. Set a password or enable 2FA, then try again.',
            });
        }
        res.json({
            message: 'Confirmation code sent to your email.',
            action,
            oauthHint: !!(user.google_id || user.github_id),
        });
    } catch (error) {
        console.error('Request account confirm error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete account
router.delete('/delete-account', sensitiveActionLimiter, authenticateToken, async (req, res) => {
    try {
        const { password, code, totpCode } = req.body || {};

        const confirmed = await verifyAccountConfirmation(req.user.id, password || code, {
            action: 'delete',
            totpCode: totpCode || code,
        });
        if (!confirmed.ok) {
            return res.status(confirmed.status || 401).json({ message: confirmed.message });
        }

        const userId = req.user.id;
        // Kill JWTs / caches before the row disappears so replicas stop serving this user.
        await bumpAndInvalidateUserSessions(userId);
        await pool.execute('DELETE FROM users WHERE id = ?', [userId]);
        invalidateUserSessions(userId);

        res.clearCookie('authToken', {
            httpOnly: true,
            secure: isSecureCookie(),
            sameSite: 'strict',
            path: '/',
        });
        res.json({ message: 'Account deleted successfully' });
    } catch (error) {
        console.error('Delete account error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Disable account
router.put('/disable-account', sensitiveActionLimiter, authenticateToken, async (req, res) => {
    try {
        const { password, code, totpCode } = req.body || {};

        const confirmed = await verifyAccountConfirmation(req.user.id, password || code, {
            action: 'disable',
            totpCode: totpCode || code,
        });
        if (!confirmed.ok) {
            return res.status(confirmed.status || 401).json({ message: confirmed.message });
        }

        const jwt = require('jsonwebtoken');
        const { sendTemplatedEmail } = require('../config/email');

        const [users] = await pool.execute(
            'SELECT email FROM users WHERE id = ?',
            [req.user.id]
        );
        if (!users.length) {
            return res.status(404).json({ message: 'User not found' });
        }

        // Kill existing sessions first, then mint a single-use reactivation JWT
        // bound to the new token_version (tv). Reactivation bumps tv again so
        // the link cannot be reused.
        await bumpAndInvalidateUserSessions(req.user.id);
        let tokenVersion = 0;
        try {
            const [tvRows] = await pool.execute(
                'SELECT COALESCE(token_version, 0) AS tv FROM users WHERE id = ?',
                [req.user.id]
            );
            tokenVersion = tvRows[0] ? Number(tvRows[0].tv) || 0 : 0;
        } catch (_) { /* older schemas */ }

        const token = jwt.sign(
            { id: req.user.id, action: 'reactivate', tv: tokenVersion },
            process.env.JWT_SECRET,
            { algorithm: 'HS256', expiresIn: '90d' }
        );

        // Send branded deactivation email — only build the reactivation link
        // from a trusted, configured origin. Falling back to the request Host
        // header would let an attacker poison the reactivation URL via Host
        // Header Injection when BASE_URL isn't set.
        const trustedOrigin = getCanonicalEmailOrigin();
        if (!trustedOrigin) {
            console.error('CRITICAL: BASE_URL is missing/invalid — cannot send reactivation email.');
            return res.status(500).json({ message: 'Account deactivation email could not be sent due to a server misconfiguration. Please contact support.' });
        }
        const reactivateUrl = `${trustedOrigin}/reactivate#${encodeURIComponent(token)}`;
        await sendTemplatedEmail({
            to: users[0].email,
            subject: 'Account Deactivated',
            title: 'Account Disabled',
            preheader: 'Your account has been temporarily disabled',
            body: `
                <h2>Account Disabled</h2>
                <p>Your account has been temporarily disabled at your request.</p>
                <p>You have <strong>90 days</strong> to reactivate your account before it may be eligible for permanent deletion.</p>
                <div class="btn-wrapper">
                    <a href="${reactivateUrl}" class="btn">Reactivate My Account</a>
                </div>
                <div class="divider"></div>
                <div class="info-box">
                    If the button doesn't work, copy and paste this link into your browser:<br>
                    <a href="${reactivateUrl}">${reactivateUrl}</a>
                </div>
                <p style="color: #888; font-size: 13px;">If you did not request this, someone else may have gained access to your account. Please contact support immediately.</p>
                <p style="color: #888; font-size: 13px;">Can't find this message? Check your spam or junk folder.</p>
            `
        });

        await pool.execute(
            "UPDATE users SET is_deactivated = 1, account_status = 'deactivated', updated_at = NOW() WHERE id = ?",
            [req.user.id]
        );
        await logUserActivity(req.user.id, 'account_disabled', 'User disabled their own account', req);

        res.clearCookie('authToken', {
            httpOnly: true,
            secure: isSecureCookie(),
            sameSite: 'strict',
            path: '/',
        });
        res.json({ message: `Account disabled successfully. A reactivation link has been sent to your email. ${CHECK_SPAM_FOLDER_HINT}` });
    } catch (error) {
        console.error('Disable account error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Error handling middleware for multer
router.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ message: 'File too large. Maximum size is 5MB.' });
        }
        const u = jsonForUploadError(error);
        return res.status(u.status).json({ message: u.message });
    }

    const u = jsonForUploadError(error);
    if (u.message !== 'Invalid upload.') {
        return res.status(u.status).json({ message: u.message });
    }

    next(error);
});

// Search users for mentions & site search (public read; rate-limited)
router.get('/search', userSearchLimiter, optionalAuth, async (req, res) => {
    try {
        const q = (req.query.q || '').trim();
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 50);
        if (!q || q.length < 2) return res.json({ users: [] });

        // Only return public-safe fields — no id or is_verified (FINDING-001)
        const [users] = await pool.execute(`
            SELECT username, display_name, profile_picture
            FROM users 
            WHERE (${ciLike('username')} OR ${ciLike('display_name')})
              AND is_banned = FALSE AND is_deactivated = FALSE AND COALESCE(is_archived, 0) = 0
            ORDER BY 
                CASE 
                    WHEN ${ciLike('username')} THEN 1
                    WHEN ${ciLike('display_name')} THEN 2
                    ELSE 3
                END,
                username
            LIMIT ?
        `, [
            `%${q}%`, `%${q}%`,
            `${q}%`, `${q}%`,
            limit
        ]);

        const safeUsers = users.map((user) => ({
            ...user,
            username: typeof user.username === 'string' ? sanitize(user.username) : user.username,
            display_name: typeof user.display_name === 'string' ? sanitize(user.display_name) : user.display_name
        }));
        res.json({ users: safeUsers });
    } catch (error) {
        console.error('Error searching users:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

module.exports = router;