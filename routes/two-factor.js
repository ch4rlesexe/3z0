/**
 * Two-Factor Authentication (TOTP) Routes
 *
 * Endpoints:
 *   POST /api/2fa/setup            - Begin enrollment (requires password or an
 *                                    emailed code); returns secret + QR data URL
 *   POST /api/2fa/verify-setup     - Finish enrollment by proving possession
 *   POST /api/2fa/disable          - Disable 2FA (requires password + code)
 *   POST /api/2fa/backup-codes     - Regenerate backup codes (requires code)
 *   GET  /api/2fa/status           - Current 2FA state for the logged-in user
 *   GET  /api/2fa/requirement      - Public: tells the client whether 2FA is
 *                                    required site-wide / for admins
 *
 * Design notes:
 *   - The enrollment secret is stored immediately in `totp_secret` but
 *     `totp_enabled` stays false until the user verifies a code from the
 *     authenticator app. This prevents a half-completed setup from locking
 *     the user out.
 *   - Backup codes are stored hashed with bcrypt, one row per code. The user
 *     sees them in plaintext only at generation time.
 *   - Every state-changing action here bumps `token_version` so outstanding
 *     sessions are forced to re-auth. Protects against attacker stealing a
 *     token and setting up their own 2FA on the victim account.
 *   - Rate limits: disable/verify/backup all run under a per-user limiter
 *     so brute-forcing the TOTP code over HTTP isn't feasible (1e6 codes,
 *     5 per 5 minutes = centuries to brute force).
 */

const express = require('express');
const speakeasy = require('speakeasy');
const qrcode = require('qrcode');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createIpLimiter } = require('../lib/route-rate-limits');
const pool = require('../config/database');
const { authenticateToken } = require('../middleware/auth');
const { logSecurityEvent } = require('../lib/security-log');
const {
    setPendingTotpSecret,
    getPendingTotpSecret,
    clearPendingTotpRedis,
} = require('../lib/totp-pending');
const { verifyAndConsumeTotp } = require('../lib/totp-consume');
const { verifyAccountConfirmation } = require('../lib/account-confirm');

const router = express.Router();

router.use(methodRateLimit(
    createIpLimiter('rte-2fa-read', 40, 160),
    createIpLimiter('rte-2fa-write', 25, 100)
));

const twoFactorStatusLimiter = createLimiter({
    prefix: 'rte-2fa-status',
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => (req.user && req.user.id) ? `u:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many requests. Please slow down.' },
});

const BACKUP_CODE_COUNT = 10;

/**
 * Rate limiter for 2FA verification attempts. Keyed per user when
 * authenticated, per IP otherwise. Tight because each request burns
 * brute-force entropy against the 6-digit code.
 */
const twoFactorVerifyLimiter = createLimiter({
    prefix: 'rte-2fa-verify',
    windowMs: 5 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => (req.user && req.user.id) ? `u:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many 2FA attempts. Please wait a few minutes.' }
});

const twoFactorSetupLimiter = createLimiter({
    prefix: 'rte-2fa-setup',
    windowMs: 60 * 60 * 1000,
    max: 10, // leaves room for a mistyped password
    keyGenerator: (req) => (req.user && req.user.id) ? `u:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many 2FA setup attempts. Please wait before trying again.' },
});

/**
 * Issue N human-friendly backup codes. Format XXXX-XXXX using a
 * crypto-random alphabet (no look-alike chars) so they're easy to type
 * off a printed recovery sheet.
 */
function generateBackupCodes(n = BACKUP_CODE_COUNT) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
    const codes = [];
    for (let i = 0; i < n; i++) {
        const bytes = crypto.randomBytes(8);
        let s = '';
        for (const b of bytes) s += alphabet[b % alphabet.length];
        codes.push(`${s.slice(0, 4)}-${s.slice(4, 8)}`);
    }
    return codes;
}

async function hashBackupCodes(codes) {
    // bcrypt cost 10 — the input space is only 32^8 which is brute-forceable
    // offline, but the DB compromise that would leak these also leaks session
    // secrets, so the realistic threat is a limited online guessing attack.
    return Promise.all(codes.map(c => bcrypt.hash(c.replace(/-/g, '').toUpperCase(), 12)));
}

function normalizeBackupCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function consumeBackupCode(userId, storedHashes, submittedCode) {
    const candidate = normalizeBackupCode(submittedCode);
    if (candidate.length < 6) return { ok: false };

    for (let i = 0; i < storedHashes.length; i++) {
        const h = storedHashes[i];
        if (!h) continue;
        // eslint-disable-next-line no-await-in-loop -- sequential is fine at N<=10
        const match = await bcrypt.compare(candidate, h);
        if (match) {
            // Remove used code. Writing back as JSON with the slot set to null
            // keeps list length stable without risking collation issues.
            storedHashes[i] = null;
            await pool.execute(
                'UPDATE users SET totp_backup_codes = ? WHERE id = ?',
                [JSON.stringify(storedHashes), userId]
            );
            return { ok: true };
        }
    }
    return { ok: false };
}

/**
 * Increment token_version to force every outstanding JWT for this user to
 * fail the `tv` check on next request.
 */
const { invalidateUserSessions } = require('../lib/session-invalidate');
const { sendSecurityAlert } = require('../lib/security-alerts');

async function bumpTokenVersion(userId) {
    try {
        await pool.execute('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [userId]);
        invalidateUserSessions(userId);
    } catch (_) { /* token_version column may not exist on legacy installs */ }
}

// ─── GET /api/2fa/status ──────────────────────────────────────────────────
router.get('/status', authenticateToken, twoFactorStatusLimiter, async (req, res) => {
    try {
        const [rows] = await pool.execute(
            'SELECT totp_enabled, totp_enrolled_at, totp_backup_codes FROM users WHERE id = ?',
            [req.user.id]
        );
        if (!rows.length) return res.status(404).json({ message: 'User not found' });
        const r = rows[0];
        let backupRemaining = 0;
        if (r.totp_backup_codes) {
            try {
                const arr = typeof r.totp_backup_codes === 'string'
                    ? JSON.parse(r.totp_backup_codes)
                    : r.totp_backup_codes;
                backupRemaining = (arr || []).filter(Boolean).length;
            } catch (_) { /* malformed → report 0 */ }
        }
        res.json({
            enabled: !!r.totp_enabled,
            enrolledAt: r.totp_enrolled_at,
            backupCodesRemaining: backupRemaining
        });
    } catch (err) {
        console.error('2FA status error:', err);
        res.status(500).json({ message: 'Server error' });
    }
});

// ─── GET /api/2fa/requirement ─────────────────────────────────────────────
// Public — tells UI whether to nag about 2FA (admin-configurable).
router.get('/requirement', createIpLimiter('rte-2fa-requirement', 30, 120), async (req, res) => {
    try {
        const [rows] = await pool.execute(
            "SELECT `key`, value FROM site_settings WHERE `key` IN ('require_2fa_all', 'require_2fa_admins')"
        );
        const map = {};
        (rows || []).forEach(r => { map[r.key] = r.value; });
        res.json({
            requireAll: map.require_2fa_all === '1',
            requireAdmins: map.require_2fa_admins === '1'
        });
    } catch (_) {
        // site_settings table may not yet exist
        res.json({ requireAll: false, requireAdmins: false });
    }
});

// ─── POST /api/2fa/setup ──────────────────────────────────────────────────
// Generates a new secret + otpauth URL + QR data-URL. Secret is stored
// immediately but totp_enabled stays 0 until /verify-setup succeeds.
router.post('/setup', authenticateToken, twoFactorSetupLimiter, async (req, res) => {
    try {
        const [rows] = await pool.execute('SELECT username, email, totp_enabled, totp_secret FROM users WHERE id = ?', [req.user.id]);
        if (!rows.length) return res.status(404).json({ message: 'User not found' });
        if (rows[0].totp_enabled) {
            return res.status(400).json({ message: '2FA is already enabled. Disable it first before re-enrolling.' });
        }

        // An open session alone must not be enough: whoever adds the authenticator can lock the owner out.
        const { password, code: confirmCode } = req.body || {};
        const confirmed = await verifyAccountConfirmation(req.user.id, password || confirmCode, {
            action: 'two_factor',
            totpCode: confirmCode,
        });
        if (!confirmed.ok) {
            return res.status(confirmed.status || 401).json({ message: confirmed.message, confirmationRequired: true });
        }

        const siteName = (process.env.TOTP_ISSUER || '3Z0').slice(0, 40);
        const label = `${siteName}:${rows[0].email || rows[0].username || `user-${req.user.id}`}`;
        const secret = speakeasy.generateSecret({ name: label, issuer: siteName, length: 20 });

        await setPendingTotpSecret(req.user.id, secret.base32);

        const qrDataUrl = await qrcode.toDataURL(secret.otpauth_url, { errorCorrectionLevel: 'M', margin: 1, width: 256 });
        res.json({
            secret: secret.base32,   // for manual entry fallback
            otpauthUrl: secret.otpauth_url,
            qrDataUrl
        });
    } catch (err) {
        console.error('2FA setup error:', err);
        res.status(500).json({ message: 'Server error' });
    }
});

// ─── POST /api/2fa/verify-setup ───────────────────────────────────────────
// Confirms the user's authenticator is correctly provisioned by proving
// they can produce a valid code. Only then do we flip totp_enabled.
// Returns one-time backup codes (only time they're shown).
router.post('/verify-setup', authenticateToken, twoFactorVerifyLimiter, async (req, res) => {
    try {
        const { code } = req.body || {};
        if (!code || typeof code !== 'string') {
            return res.status(400).json({ message: 'Code is required.' });
        }

        const [rows] = await pool.execute('SELECT totp_enabled FROM users WHERE id = ?', [req.user.id]);
        if (!rows.length) return res.status(404).json({ message: 'User not found' });
        const u = rows[0];
        if (u.totp_enabled) return res.status(400).json({ message: '2FA is already enabled.' });

        const pendingSecret = await getPendingTotpSecret(req.user.id);
        if (!pendingSecret) return res.status(400).json({ message: 'No pending 2FA setup. Start with /setup.' });

        const verified = await verifyAndConsumeTotp({
            secret: pendingSecret,
            token: code,
            userId: req.user.id,
        });
        if (!verified) return res.status(400).json({ message: 'That code is incorrect. Check your authenticator clock and try again.' });

        const plainCodes = generateBackupCodes();
        const hashed = await hashBackupCodes(plainCodes);
        await pool.execute(
            'UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_enrolled_at = NOW(), totp_backup_codes = ? WHERE id = ?',
            [pendingSecret, JSON.stringify(hashed), req.user.id]
        );
        await clearPendingTotpRedis(req.user.id);
        // Force re-login on other devices.
        await bumpTokenVersion(req.user.id);

        logSecurityEvent('mfa.enabled', req, { userId: req.user.id });
        void sendSecurityAlert('two_factor_enabled', { userId: req.user.id, req });
        res.json({
            message: '2FA enabled successfully.',
            backupCodes: plainCodes,
            requiresReauth: true,
            notice: 'Store these backup codes somewhere safe. Each can be used once if you lose access to your authenticator.'
        });
    } catch (err) {
        console.error('2FA verify-setup error:', err);
        res.status(500).json({ message: 'Server error' });
    }
});

// ─── POST /api/2fa/disable ────────────────────────────────────────────────
// Requires BOTH current password and a valid TOTP code (or backup code) so
// a stolen session cookie alone can't turn 2FA off.
router.post('/disable', authenticateToken, twoFactorVerifyLimiter, async (req, res) => {
    try {
        const { password, code } = req.body || {};
        if (!password || !code) return res.status(400).json({ message: 'Password and code are required.' });

        const [rows] = await pool.execute(
            'SELECT password, totp_secret, totp_enabled, totp_backup_codes FROM users WHERE id = ?',
            [req.user.id]
        );
        if (!rows.length) return res.status(404).json({ message: 'User not found' });
        const u = rows[0];
        if (!u.totp_enabled) return res.status(400).json({ message: '2FA is not enabled.' });

        const pwOk = await bcrypt.compare(password, u.password);
        if (!pwOk) return res.status(401).json({ message: 'Password is incorrect.' });

        let codeOk = await verifyAndConsumeTotp({
            secret: u.totp_secret,
            token: code,
            userId: req.user.id,
        });
        if (!codeOk && u.totp_backup_codes) {
            const stored = typeof u.totp_backup_codes === 'string'
                ? JSON.parse(u.totp_backup_codes)
                : u.totp_backup_codes;
            const consumed = await consumeBackupCode(req.user.id, stored, code);
            codeOk = consumed.ok;
        }
        if (!codeOk) return res.status(400).json({ message: 'Invalid 2FA code.' });

        await pool.execute(
            `UPDATE users
             SET totp_enabled = 0, totp_secret = NULL, totp_backup_codes = NULL, totp_enrolled_at = NULL
             WHERE id = ?`,
            [req.user.id]
        );
        await clearPendingTotpRedis(req.user.id);
        await bumpTokenVersion(req.user.id);

        logSecurityEvent('mfa.disabled', req, { userId: req.user.id });
        void sendSecurityAlert('two_factor_disabled', { userId: req.user.id, req });
        res.json({ message: '2FA disabled.' });
    } catch (err) {
        console.error('2FA disable error:', err);
        res.status(500).json({ message: 'Server error' });
    }
});

// ─── POST /api/2fa/backup-codes ───────────────────────────────────────────
// Regenerates the backup-code set (invalidates any remaining). Requires
// current 2FA code to prove this isn't just a stolen session.
router.post('/backup-codes', authenticateToken, twoFactorVerifyLimiter, async (req, res) => {
    try {
        const { code } = req.body || {};
        if (!code) return res.status(400).json({ message: 'Code is required.' });

        const [rows] = await pool.execute(
            'SELECT totp_secret, totp_enabled FROM users WHERE id = ?',
            [req.user.id]
        );
        if (!rows.length) return res.status(404).json({ message: 'User not found' });
        const u = rows[0];
        if (!u.totp_enabled) return res.status(400).json({ message: '2FA is not enabled.' });

        const verified = await verifyAndConsumeTotp({
            secret: u.totp_secret,
            token: code,
            userId: req.user.id,
        });
        if (!verified) return res.status(400).json({ message: 'Invalid 2FA code.' });

        const plainCodes = generateBackupCodes();
        const hashed = await hashBackupCodes(plainCodes);
        await pool.execute(
            'UPDATE users SET totp_backup_codes = ? WHERE id = ?',
            [JSON.stringify(hashed), req.user.id]
        );
        logSecurityEvent('mfa.backup_codes_regenerated', req, { userId: req.user.id });
        void sendSecurityAlert('backup_codes_replaced', { userId: req.user.id, req });
        res.json({
            backupCodes: plainCodes,
            notice: 'These replace your previous backup codes. Store them securely.'
        });
    } catch (err) {
        console.error('2FA backup-codes error:', err);
        res.status(500).json({ message: 'Server error' });
    }
});

/** Clear TOTP enrollment for a user (admin recovery or self-service disable). */
async function clearUserTotp(userId) {
    await pool.execute(
        `UPDATE users
         SET totp_enabled = 0, totp_secret = NULL, totp_backup_codes = NULL, totp_enrolled_at = NULL
         WHERE id = ?`,
        [userId]
    );
    await bumpTokenVersion(userId);
}

module.exports = {
    router,
    clearUserTotp,
    bumpTokenVersion,
    // Exported so the login route can run the same verification logic.
    verifyLoginCode: async (user, submittedCode) => {
        if (!user || !user.totp_enabled || !user.totp_secret) {
            return { required: false, ok: true };
        }
        const clean = String(submittedCode || '').replace(/\s+/g, '');
        if (!clean) return { required: true, ok: false };

        const totpOk = await verifyAndConsumeTotp({
            secret: user.totp_secret,
            token: clean,
            userId: user.id,
        });
        if (totpOk) return { required: true, ok: true };

        if (user.totp_backup_codes) {
            const stored = typeof user.totp_backup_codes === 'string'
                ? JSON.parse(user.totp_backup_codes)
                : user.totp_backup_codes;
            const consumed = await consumeBackupCode(user.id, stored, submittedCode);
            if (consumed.ok) return { required: true, ok: true, usedBackup: true };
        }
        return { required: true, ok: false };
    }
};
