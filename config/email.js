/**
 * Email Configuration & Utilities
 * 
 * Provides a dynamic SMTP transporter that reads settings from:
 *   1. site_settings DB table (admin-configurable)
 *   2. Fallback to .env variables
 * 
 * Exports helper functions for sending emails with branded HTML templates.
 * 
 * @module config/email
 * @requires nodemailer
 * @requires ../config/database
 */

const nodemailer = require('nodemailer');
const pool = require('./database');
const { isRedisEnabled } = require('./redis');
const { tryConsumeEmailSlots, resetEmailRateLimitRedis } = require('../lib/email-rate-limit-redis');

// Cache the transporter and settings to avoid re-creating on every send
let _cachedTransporter = null;
let _cachedSettings = null;
let _cacheTimestamp = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// ─── Per-Recipient & Global Email Rate Limiting ────────────────────────────
//
// Per-IP HTTP limiters are not enough: an attacker with a botnet can bypass
// them and flood a VICTIM's inbox with password-reset / verification emails
// (email-bombing / mailbox-DoS, and a classic harassment vector).
//
// We enforce two independent caps at the SMTP choke point, so every email
// path — auth, contact, notifications, test, deactivation — is covered
// regardless of whether the caller went through config/email.js helpers or
// constructed its own transporter:
//
//   1. Per-recipient caps by category (below)
//   2. A global process-wide cap that throttles total outbound volume
//      to protect the SMTP provider's reputation / quota.
//
// Caps use an in-memory sliding-window counter. State is bounded in size
// (LRU-style eviction) so unique-recipient flooding cannot exhaust memory.

const RECIPIENT_LIMITS = {
    // critical = things that let an attacker weaponize OUR mail against a
    // victim (verification, password reset, reactivation). Very tight.
    critical:     { windowMs: 60 * 60 * 1000, max: 5  },
    // "your password was changed" and other alerts about the account itself.
    // Separate from critical, so a burst of one cannot silence the other.
    security:     { windowMs: 60 * 60 * 1000, max: 10 },
    // admin-initiated sends to a user (contact replies, test emails).
    admin:        { windowMs: 60 * 60 * 1000, max: 30 },
    // user-initiated notifications (comments, mentions, follows). Chatty but
    // recipients control them via notification settings.
    notification: { windowMs: 60 * 60 * 1000, max: 40 },
    // fallback for uncategorized callers
    default:      { windowMs: 60 * 60 * 1000, max: 15 },
};

// Global cap across ALL recipients combined. Even if per-recipient limits
// let traffic through, a misbehaving feature shouldn't be able to burn the
// SMTP provider's entire daily quota.
const GLOBAL_LIMIT = { windowMs: 60 * 60 * 1000, max: 500 };

const MAX_TRACKED_RECIPIENTS = 10000;
const _recentSends = new Map(); // key -> number[] of timestamps (ms)
const _globalSends = [];        // number[] of timestamps (ms)

function _pruneTimestamps(arr, windowMs, now) {
    const cutoff = now - windowMs;
    // fast path: drop from the front while oldest is out of window
    while (arr.length && arr[0] < cutoff) arr.shift();
    return arr;
}

function _evictOldest(map, keepCount) {
    if (map.size <= keepCount) return;
    // Maps iterate in insertion order → front is oldest-inserted.
    const toDrop = map.size - keepCount;
    let i = 0;
    for (const k of map.keys()) {
        map.delete(k);
        if (++i >= toDrop) break;
    }
}

/**
 * Returns true if a send to `to` under `category` is allowed, and records it.
 * Returns false if the caller should skip the send (and log it).
 *
 * Uses lowercased recipient as the dedupe key so "Foo@x.com" and "foo@X.COM"
 * share a counter.
 */
function checkRecipientRateLimitMemory(to, category) {
    const addr = String(to || '').toLowerCase().trim();
    if (!addr) return false;
    const limit = RECIPIENT_LIMITS[category] || RECIPIENT_LIMITS.default;
    const now = Date.now();

    // Global cap first
    _pruneTimestamps(_globalSends, GLOBAL_LIMIT.windowMs, now);
    if (_globalSends.length >= GLOBAL_LIMIT.max) {
        return false;
    }

    const key = `${category || 'default'}:${addr}`;
    let arr = _recentSends.get(key);
    if (!arr) {
        arr = [];
    } else {
        _pruneTimestamps(arr, limit.windowMs, now);
    }
    if (arr.length >= limit.max) {
        // Refresh ordering so actively-spammed keys don't get evicted first
        _recentSends.delete(key);
        _recentSends.set(key, arr);
        return false;
    }

    arr.push(now);
    _globalSends.push(now);
    _recentSends.delete(key); // re-insert to move to end of Map iteration order
    _recentSends.set(key, arr);

    if (_recentSends.size > MAX_TRACKED_RECIPIENTS) {
        _evictOldest(_recentSends, MAX_TRACKED_RECIPIENTS - 1000);
    }

    return true;
}

/**
 * Per-recipient + global email caps. Uses Redis sliding windows when
 * REDIS_URL is set (shared across instances); otherwise the bounded in-memory
 * implementation above.
 */
async function checkRecipientRateLimit(to, category) {
    const addr = String(to || '').toLowerCase().trim();
    if (!addr) return false;

    const { isRateLimitEnabled } = require('../lib/rate-limit');
    if (!isRateLimitEnabled()) return true;

    if (isRedisEnabled()) {
        const redisOk = await tryConsumeEmailSlots({
            category: category || 'default',
            addr,
            recipientLimits: RECIPIENT_LIMITS,
            globalLimit: GLOBAL_LIMIT
        });
        if (redisOk !== null) return redisOk;
    }
    return checkRecipientRateLimitMemory(to, category);
}

/**
 * Reset counters — used by tests. Do not call in production.
 */
async function _resetEmailRateLimiters() {
    _recentSends.clear();
    _globalSends.length = 0;
    await resetEmailRateLimitRedis();
}

/**
 * Fetch email settings from DB, falling back to .env
 */
async function getEmailSettings() {
    const now = Date.now();
    if (_cachedSettings && (now - _cacheTimestamp) < CACHE_TTL) {
        return _cachedSettings;
    }

    const settings = {
        host: process.env.EMAIL_HOST || '',
        port: parseInt(process.env.EMAIL_PORT, 10) || 587,
        user: process.env.EMAIL_USER || '',
        pass: process.env.EMAIL_PASS || '',
        from_name: process.env.EMAIL_FROM_NAME || '3Z0',
        from_address: process.env.EMAIL_FROM_ADDRESS || process.env.EMAIL_USER || '',
        secure: process.env.EMAIL_SECURE === 'true',
        notifications_enabled: true,
        notify_contact_reply: true,
        notify_new_user: true,
        notify_comment: true,
        notify_mention: true,
        notify_follow: true,
    };

    try {
        const keys = [
            'email_host', 'email_port', 'email_user', 'email_pass',
            'email_from_name', 'email_from_address', 'email_secure',
            'email_notifications_enabled',
            'email_notify_contact_reply', 'email_notify_new_user',
            'email_notify_comment', 'email_notify_mention', 'email_notify_follow',
            'site_name'
        ];
        const placeholders = keys.map(() => '?').join(',');
        const [rows] = await pool.execute(
            `SELECT \`key\`, value FROM site_settings WHERE \`key\` IN (${placeholders})`,
            keys
        );

        const dbMap = {};
        for (const row of rows) {
            dbMap[row.key] = row.value;
        }

        // Override with DB values if they exist and are non-empty
        if (dbMap.email_host) settings.host = dbMap.email_host;
        if (dbMap.email_port) settings.port = parseInt(dbMap.email_port, 10) || 587;
        if (dbMap.email_user) settings.user = dbMap.email_user;
        if (dbMap.email_pass) settings.pass = dbMap.email_pass;
        if (dbMap.email_from_name) settings.from_name = dbMap.email_from_name;
        if (dbMap.email_from_address) settings.from_address = dbMap.email_from_address;
        if (dbMap.email_secure !== undefined) settings.secure = dbMap.email_secure === '1' || dbMap.email_secure === 'true';
        if (dbMap.email_notifications_enabled !== undefined) settings.notifications_enabled = dbMap.email_notifications_enabled !== '0';
        if (dbMap.email_notify_contact_reply !== undefined) settings.notify_contact_reply = dbMap.email_notify_contact_reply !== '0';
        if (dbMap.email_notify_new_user !== undefined) settings.notify_new_user = dbMap.email_notify_new_user !== '0';
        if (dbMap.email_notify_comment !== undefined) settings.notify_comment = dbMap.email_notify_comment !== '0';
        if (dbMap.email_notify_mention !== undefined) settings.notify_mention = dbMap.email_notify_mention !== '0';
        if (dbMap.email_notify_follow !== undefined) settings.notify_follow = dbMap.email_notify_follow !== '0';
        if (dbMap.site_name) settings.site_name = dbMap.site_name;
    } catch (_) {
        // DB may not be ready or site_settings table may not exist yet — use .env defaults
    }

    if (!settings.site_name) settings.site_name = '3Z0';

    _cachedSettings = settings;
    _cacheTimestamp = now;
    return settings;
}

/**
 * Get or create an SMTP transporter using current settings.
 */
async function getTransporter() {
    // Never send real mail from the test suite. Jest sets NODE_ENV=test. Callers
    // treat a null transporter as "not configured" and return false.
    if (process.env.NODE_ENV === 'test' && process.env.ALLOW_TEST_EMAIL !== 'true') {
        return null;
    }
    const settings = await getEmailSettings();
    const now = Date.now();

    // Re-create transporter if settings may have changed
    if (_cachedTransporter && (now - _cacheTimestamp) < CACHE_TTL) {
        return _cachedTransporter;
    }

    if (!settings.host || !settings.user) {
        return null; // SMTP not configured
    }

    const allowInsecureTls =
        process.env.EMAIL_TLS_INSECURE === 'true' &&
        process.env.NODE_ENV !== 'production';

    _cachedTransporter = nodemailer.createTransport({
        host: settings.host,
        port: settings.port,
        secure: settings.secure,
        auth: {
            user: settings.user,
            pass: settings.pass
        },
        connectionTimeout: 10000, // 10s — fail fast instead of hanging 30s+
        greetingTimeout: 10000,
        socketTimeout: 15000,
        tls: allowInsecureTls ? { rejectUnauthorized: false } : undefined
    });

    return _cachedTransporter;
}

/**
 * Invalidate the cached transporter and settings (call after admin saves email settings).
 */
function invalidateEmailCache() {
    _cachedTransporter = null;
    _cachedSettings = null;
    _cacheTimestamp = 0;
}

// ─── Branded HTML Email Template ───────────────────────────────────────────

/**
 * Generates a branded HTML email wrapper.
 * 
 * @param {Object} opts
 * @param {string} opts.title - Email subject/heading
 * @param {string} opts.body - Inner HTML content
 * @param {string} [opts.siteName] - Site name to show in header/footer
 * @param {string} [opts.preheader] - Hidden preview text for email clients
 * @returns {string} Full HTML email string
 */
function emailTemplate({ title, body, siteName = '3Z0', preheader = '' }) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; }
  .preheader { display: none !important; max-height: 0; overflow: hidden; mso-hide: all; }
  .wrapper { max-width: 600px; margin: 0 auto; padding: 40px 20px; }
  .card { background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%); border-radius: 16px; overflow: hidden; border: 1px solid rgba(255,255,255,0.08); box-shadow: 0 20px 60px rgba(0,0,0,0.4); }
  .header { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 32px 40px; text-align: center; }
  .header h1 { margin: 0; color: #ffffff; font-size: 28px; font-weight: 700; letter-spacing: -0.5px; }
  .header .logo { font-size: 14px; color: rgba(255,255,255,0.8); margin-bottom: 8px; text-transform: uppercase; letter-spacing: 2px; font-weight: 600; }
  .content { padding: 40px; color: #e0e0e0; line-height: 1.7; font-size: 15px; }
  .content h2 { color: #ffffff; font-size: 20px; margin: 0 0 16px 0; font-weight: 600; }
  .content p { margin: 0 0 16px 0; }
  .content a { color: #818cf8; text-decoration: none; font-weight: 500; }
  .content a:hover { text-decoration: underline; }
  .btn-wrapper { text-align: center; margin: 28px 0; }
  .btn { display: inline-block; padding: 14px 36px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: #ffffff !important; text-decoration: none !important; border-radius: 10px; font-weight: 600; font-size: 15px; letter-spacing: 0.3px; box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4); }
  .divider { height: 1px; background: linear-gradient(to right, transparent, rgba(255,255,255,0.1), transparent); margin: 24px 0; }
  .footer { padding: 24px 40px; text-align: center; border-top: 1px solid rgba(255,255,255,0.06); }
  .footer p { margin: 0; color: #666; font-size: 12px; line-height: 1.6; }
  .footer a { color: #818cf8; text-decoration: none; }
  .code-box { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; padding: 16px 24px; text-align: center; font-family: 'Courier New', monospace; font-size: 24px; letter-spacing: 4px; color: #818cf8; margin: 20px 0; }
  .info-box { background: rgba(102, 126, 234, 0.1); border-left: 3px solid #667eea; border-radius: 0 8px 8px 0; padding: 16px 20px; margin: 20px 0; font-size: 14px; color: #a0a0a0; }
  @media (max-width: 620px) {
    .wrapper { padding: 20px 10px; }
    .header { padding: 24px 20px; }
    .content { padding: 24px 20px; }
    .footer { padding: 20px; }
  }
</style>
</head>
<body>
  <div class="preheader">${escapeHtml(preheader)}</div>
  <div class="wrapper">
    <div class="card">
      <div class="header">
        <div class="logo">${escapeHtml(siteName)}</div>
        <h1>${escapeHtml(title)}</h1>
      </div>
      <div class="content">
        ${body}
      </div>
      <div class="footer">
        <p>&copy; ${new Date().getFullYear()} ${escapeHtml(siteName)}. All rights reserved.</p>
        <p style="margin-top:8px;">This is an automated message. Please do not reply directly to this email.</p>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function escapeHtml(str) {
    if (!str) return '';
    // Escape the full HTML-special set (including single quote) so this helper
    // is safe whether the caller interpolates inside content or either flavor
    // of quoted attribute.
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// ─── Email Send Helpers ────────────────────────────────────────────────────

/**
 * Send an email using the currently configured SMTP transporter.
 * 
 * @param {Object} opts
 * @param {string} opts.to - Recipient email
 * @param {string} opts.subject - Email subject
 * @param {string} opts.html - HTML body
 * @param {string} [opts.text] - Plain text fallback
 * @returns {Promise<boolean>} true if sent, false if SMTP not configured
 */
async function sendEmail({ to, subject, html, text, category }) {
    if (!to) return false;

    // Enforce per-recipient + global caps BEFORE we touch SMTP so a flood
    // can't cost us transport time. Uncategorized callers fall back to
    // 'default' which is conservative (15/hour/recipient).
    if (!(await checkRecipientRateLimit(to, category))) {
        console.warn(`Email: rate limit hit for ${category || 'default'} -> ${to} (dropped)`);
        return false;
    }

    const transporter = await getTransporter();
    if (!transporter) {
        console.warn('Email: SMTP not configured — skipping email to', to);
        return false;
    }

    const settings = await getEmailSettings();
    // Strip CR/LF and surrounding double-quotes from the display name so a
    // malformed admin setting can't inject SMTP headers (Bcc smuggling etc.)
    // or break the From line.
    const rawName = String(settings.from_name || '').replace(/[\r\n]/g, '').replace(/"/g, '').trim();
    const rawAddr = String(settings.from_address || settings.user || '').replace(/[\r\n<>]/g, '').trim();
    const from = rawName && rawAddr
        ? `"${rawName}" <${rawAddr}>`
        : rawAddr;

    await transporter.sendMail({
        from,
        to,
        subject,
        html,
        text: text || subject
    });
    return true;
}

/**
 * Send a branded templated email.
 * 
 * @param {Object} opts
 * @param {string} opts.to
 * @param {string} opts.subject
 * @param {string} opts.title - Heading inside the email
 * @param {string} opts.body - Inner HTML content (the template wraps it)
 * @param {string} [opts.preheader]
 * @returns {Promise<boolean>}
 */
async function sendTemplatedEmail({ to, subject, title, body, preheader, category }) {
    const settings = await getEmailSettings();
    const html = emailTemplate({
        title: title || subject,
        body,
        siteName: settings.site_name || '3Z0',
        preheader: preheader || ''
    });
    return sendEmail({ to, subject, html, category });
}

// ─── Pre-built Email Types ─────────────────────────────────────────────────

/**
 * Send a verification email to a new user.
 */
async function sendVerificationEmail(to, username, verificationUrl) {
    return sendTemplatedEmail({
        to,
        category: 'critical',
        subject: 'Verify Your Email',
        title: 'Welcome Aboard! 🎉',
        preheader: 'Please verify your email to get started',
        body: `
            <h2>Hi ${escapeHtml(username)},</h2>
            <p>Thanks for signing up! Please verify your email address to activate your account and start exploring.</p>
            <div class="btn-wrapper">
                <a href="${escapeHtml(verificationUrl)}" class="btn">Verify My Email</a>
            </div>
            <div class="divider"></div>
            <div class="info-box">
                If the button doesn't work, copy and paste this link into your browser:<br>
                <a href="${escapeHtml(verificationUrl)}">${escapeHtml(verificationUrl)}</a>
            </div>
            <p style="color: #888; font-size: 13px;">If you didn't create an account, you can safely ignore this email.</p>
            <p style="color: #888; font-size: 13px;">Can't find this message? Check your spam or junk folder.</p>
        `
    });
}

/**
 * Send a password reset email.
 */
async function sendPasswordResetEmail(to, username, resetUrl) {
    return sendTemplatedEmail({
        to,
        category: 'critical',
        subject: 'Reset Your Password',
        title: 'Password Reset Request',
        preheader: 'Reset your password — link expires in 1 hour',
        body: `
            <h2>Hi ${escapeHtml(username)},</h2>
            <p>We received a request to reset your password. Click the button below to create a new password:</p>
            <div class="btn-wrapper">
                <a href="${escapeHtml(resetUrl)}" class="btn">Reset Password</a>
            </div>
            <div class="divider"></div>
            <div class="info-box">
                This link will expire in <strong>1 hour</strong>. If you didn't request a password reset, please ignore this email — your account is safe.
            </div>
            <p style="color: #888; font-size: 13px;">
                If the button doesn't work, copy and paste this link:<br>
                <a href="${escapeHtml(resetUrl)}">${escapeHtml(resetUrl)}</a>
            </p>
            <p style="color: #888; font-size: 13px;">Can't find this message? Check your spam or junk folder.</p>
        `
    });
}

/**
 * Send a contact reply email (when admin replies to a contact request).
 */
async function sendContactReplyEmail(to, requesterName, subject, replyMessage, threadUrl) {
    return sendTemplatedEmail({
        to,
        category: 'admin',
        subject: `Re: ${subject}`,
        title: 'You Have a Reply',
        preheader: 'New reply to your contact request',
        body: `
            <h2>Hi ${escapeHtml(requesterName)},</h2>
            <p>We've replied to your message regarding <strong>"${escapeHtml(subject)}"</strong>:</p>
            <div style="background: rgba(255,255,255,0.05); border-radius: 8px; padding: 20px; margin: 20px 0; border-left: 3px solid #667eea;">
                ${escapeHtml(replyMessage).replace(/\n/g, '<br>')}
            </div>
            ${threadUrl ? `
            <div class="btn-wrapper">
                <a href="${escapeHtml(threadUrl)}" class="btn">View Full Thread</a>
            </div>
            <p style="color: #888; font-size: 13px;">You can continue the conversation by replying through the thread link above.</p>
            ` : ''}
        `
    });
}

/**
 * Send a notification email (generic — for comments, mentions, follows, etc.).
 */
async function sendNotificationEmail(to, username, type, notifTitle, notifMessage, actionUrl, actionLabel) {
    const settings = await getEmailSettings();
    if (!settings.notifications_enabled) return false;
    
    // Check specific notification type toggles if applicable
    if (type === 'comment' && !settings.notify_comment) return false;
    if (type === 'mention' && !settings.notify_mention) return false;
    if (type === 'follow' && !settings.notify_follow) return false;
    if (type === 'wall_comment' && !settings.notify_comment) return false;
    if (type === 'wall_reply' && !settings.notify_comment) return false;

    return sendTemplatedEmail({
        to,
        category: 'notification',
        subject: notifTitle,
        title: notifTitle,
        preheader: notifMessage,
        body: `
            <h2>Hi ${escapeHtml(username)},</h2>
            <p>${escapeHtml(notifMessage)}</p>
            ${actionUrl ? `
            <div class="btn-wrapper">
                <a href="${escapeHtml(actionUrl)}" class="btn">${escapeHtml(actionLabel || 'View')}</a>
            </div>
            ` : ''}
            <div class="divider"></div>
            <p style="color: #666; font-size: 12px;">You're receiving this because you have email notifications enabled. You can adjust these in your account settings.</p>
        `
    });
}

/**
 * Send a test email (triggered from admin settings panel).
 */
async function sendTestEmail(to) {
    return sendTemplatedEmail({
        to,
        category: 'admin',
        subject: 'Test Email — SMTP Configuration',
        title: 'SMTP Test Successful! ✅',
        preheader: 'Your email configuration is working',
        body: `
            <h2>Email Configuration Verified</h2>
            <p>Congratulations! If you're reading this, your SMTP settings are configured correctly and emails are being delivered successfully.</p>
            <div class="info-box">
                <strong>Timestamp:</strong> ${new Date().toISOString()}<br>
                <strong>Recipient:</strong> ${escapeHtml(to)}
            </div>
            <p>You can now use email features like verification, password reset, contact replies, and notifications.</p>
        `
    });
}

/**
 * Send a 6-digit verification code for an email address change.
 */
async function sendEmailChangeCodeEmail(to, username, code) {
    return sendTemplatedEmail({
        to,
        category: 'critical',
        subject: 'Verify Your New Email Address',
        title: 'Confirm Email Change',
        preheader: 'Enter this code to confirm your new email address',
        body: `
            <h2>Hi ${escapeHtml(username)},</h2>
            <p>You requested to change the email address on your account. Enter this verification code on the account settings page:</p>
            <div style="text-align: center; margin: 28px 0;">
                <span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 8px; padding: 16px 28px; background: rgba(255,255,255,0.08); border-radius: 8px; font-family: monospace;">${escapeHtml(code)}</span>
            </div>
            <div class="info-box">
                This code expires in <strong>15 minutes</strong>. Your current email stays active until you confirm the new one.
            </div>
            <p style="color: #888; font-size: 13px;">If you didn't request this change, you can ignore this email — your account email will not be changed.</p>
            <p style="color: #888; font-size: 13px;">Can't find this message? Check your spam or junk folder.</p>
        `
    });
}

/**
 * Code emailed when staff initiates MFA disable — user shares it with support to confirm.
 */
async function sendAdminMfaDisableCodeEmail(to, username, code) {
    return sendTemplatedEmail({
        to,
        category: 'critical',
        subject: 'Verification Code to Disable Two-Factor Authentication',
        title: 'MFA Disable Verification',
        preheader: 'Share this code with support only if you asked to turn off 2FA',
        body: `
            <h2>Hi ${escapeHtml(username)},</h2>
            <p>A site administrator started a request to <strong>turn off two-factor authentication (2FA)</strong> on your account.</p>
            <p>If you asked for this, give the code below to the administrator who is helping you. They need it to complete the process.</p>
            <div style="text-align: center; margin: 28px 0;">
                <span style="display: inline-block; font-size: 32px; font-weight: 700; letter-spacing: 8px; padding: 16px 28px; background: rgba(255,255,255,0.08); border-radius: 8px; font-family: monospace;">${escapeHtml(code)}</span>
            </div>
            <div class="info-box">
                This code expires in <strong>15 minutes</strong>. If you did not request this, do not share the code — contact support immediately.
            </div>
            <p style="color: #888; font-size: 13px;">Can't find this message? Check your spam or junk folder.</p>
        `
    });
}

module.exports = {
    getTransporter,
    getEmailSettings,
    invalidateEmailCache,
    sendEmail,
    sendTemplatedEmail,
    sendVerificationEmail,
    sendEmailChangeCodeEmail,
    sendAdminMfaDisableCodeEmail,
    sendPasswordResetEmail,
    sendContactReplyEmail,
    sendNotificationEmail,
    sendTestEmail,
    emailTemplate,
    escapeHtml,
    checkRecipientRateLimit,
    _resetEmailRateLimiters
};
