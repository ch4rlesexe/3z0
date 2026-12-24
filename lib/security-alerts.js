/**
 * Emails that tell people about changes to their account's security, so a change
 * they did not make does not go unnoticed. They cannot be turned off, and a failure
 * to send never fails the request that caused it.
 */
const pool = require('../config/database');
const mailer = require('../config/email');
const { getCanonicalBaseUrl } = require('./base-url');
const { describeUserAgent } = require('./describe-user-agent');

const RESET = { label: 'Reset my password', path: '/forgot-password' };
const CONTACT = { label: 'Contact us', path: '/contact' };

const ALERTS = {
    new_sign_in: {
        subject: 'New sign-in to your account',
        text: 'Your account was just signed in to from a browser we haven’t seen you use before.',
        notYou: 'reset your password now. That also signs out every device.',
        action: RESET,
    },
    password_changed: {
        subject: 'Your password was changed',
        text: 'The password for your account was just changed. Other devices were signed out.',
        notYou: 'reset your password now.',
        action: RESET,
    },
    password_changed_by_staff: {
        subject: 'Your password was changed',
        text: 'A site administrator set a new password for your account. All devices were signed out.',
        notYou: 'contact us if you didn’t ask for this.',
        action: CONTACT,
        byStaff: true,
    },
    email_changed: {
        subject: 'Your email address was changed',
        text: 'The email address of your account was changed. This address no longer signs you in, and this is the last message we send to it.',
        notYou: 'contact us right away. A password reset won’t reach you at this address anymore.',
        action: CONTACT,
    },
    email_changed_by_staff: {
        subject: 'Your email address was changed',
        text: 'A site administrator changed the email address of your account. This address no longer signs you in.',
        notYou: 'contact us if you didn’t ask for this.',
        action: CONTACT,
        byStaff: true,
    },
    two_factor_enabled: {
        subject: 'Two-factor authentication is on',
        text: 'Two-factor authentication was turned on for your account. Signing in now also needs a code from an authenticator app.',
        notYou: 'contact us right away. Someone else may be able to sign in.',
        action: CONTACT,
    },
    two_factor_disabled: {
        subject: 'Two-factor authentication is off',
        text: 'Two-factor authentication was turned off for your account. Your password alone is now enough to sign in.',
        notYou: 'reset your password now, then turn it back on.',
        action: RESET,
    },
    two_factor_disabled_by_staff: {
        subject: 'Two-factor authentication is off',
        text: 'A site administrator turned off two-factor authentication for your account. Your password alone is now enough to sign in.',
        notYou: 'contact us if you didn’t ask for this.',
        action: CONTACT,
        byStaff: true,
    },
    backup_codes_replaced: {
        subject: 'Your backup codes were replaced',
        text: 'New two-factor backup codes were made for your account. The old ones no longer work.',
        notYou: 'reset your password now.',
        action: RESET,
    },
    account_deleted: {
        subject: 'Your account was deleted',
        text: 'Your account and its data were permanently deleted, as requested from your account settings.',
        notYou: 'contact us right away.',
        action: CONTACT,
    },
};

/** Enough of an address to recognise your own: "jo***@example.com". */
function maskEmail(email) {
    const [name = '', domain = ''] = String(email || '').split('@');
    return `${name.slice(0, 2)}***@${domain}`;
}

function buildAlert(alert, { username, req, details = {} }) {
    const { escapeHtml } = mailer;
    const facts = { When: new Date().toUTCString(), ...details };
    // For a change made by staff these would describe the administrator.
    if (req && !alert.byStaff) {
        facts.Browser = describeUserAgent(req.get && req.get('User-Agent'));
        facts['IP address'] = req.ip || 'unknown';
    }
    const base = getCanonicalBaseUrl();
    return `
        <h2>Hi ${escapeHtml(username || 'there')},</h2>
        <p>${escapeHtml(alert.text)}</p>
        <div class="info-box">
            ${Object.entries(facts).map(([name, value]) => `<strong>${escapeHtml(name)}:</strong> ${escapeHtml(value)}`).join('<br>')}
        </div>
        <p><strong>${alert.byStaff ? 'Not expected?' : 'Was this you?'}</strong> ${alert.byStaff ? 'Please' : 'Then you don’t need to do anything. If it wasn’t,'} ${escapeHtml(alert.notYou)}</p>
        ${base ? `<div class="btn-wrapper"><a href="${escapeHtml(base + alert.action.path)}" class="btn">${escapeHtml(alert.action.label)}</a></div>` : ''}
    `;
}

/**
 * @param {keyof typeof ALERTS} kind
 * @param {{ userId?: number, to?: string, username?: string, req?: import('express').Request, details?: Record<string, string> }} context
 *   `to` when the address is not (or no longer) the one on the account.
 * @returns {Promise<boolean>} whether it was handed to the mail server; never rejects
 */
async function sendSecurityAlert(kind, { userId, to, username, req, details } = {}) {
    try {
        const alert = ALERTS[kind];
        if (!alert) throw new Error(`Unknown security alert: ${kind}`);
        if (!to || !username) {
            const [rows] = await pool.execute('SELECT email, username FROM users WHERE id = ?', [userId]);
            if (!rows.length) return false;
            to = to || rows[0].email;
            username = username || rows[0].username;
        }
        return await mailer.sendTemplatedEmail({
            to,
            category: 'security',
            subject: alert.subject,
            title: alert.subject,
            preheader: alert.text,
            body: buildAlert(alert, { username, req, details }),
        });
    } catch (err) {
        console.error(`Security alert "${kind}" not sent:`, err && err.message ? err.message : err);
        return false;
    }
}

module.exports = { ALERTS, maskEmail, sendSecurityAlert };
