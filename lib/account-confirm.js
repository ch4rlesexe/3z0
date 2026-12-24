/**
 * Short-lived emailed codes for sensitive account actions (OAuth users
 * who have no known password). Email address alone is never accepted as proof.
 */
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { getRedisClient, isRedisEnabled } = require('../config/redis');
const { generateEmailChangeCode, hashEmailChangeCode, verifyEmailChangeCode } = require('./email-change');
const { verifyAndConsumeTotp } = require('./totp-consume');

const PREFIX = 'acct:confirm:v1:';
const TTL_SEC = 15 * 60;
const MEM_MAX = 5_000;
/** @type {Map<string, { hash: string, expires: number, action: string }>} */
const mem = new Map();

const ACTIONS = ['delete', 'disable', 'email', 'two_factor'];

/** Codes are bound to an action; anything unknown gets the strictest one. */
function normalizeConfirmAction(action) {
    return ACTIONS.includes(action) ? action : 'delete';
}

function key(userId, action) {
    return `${userId}:${action}`;
}

function setMem(userId, action, hash) {
    if (mem.size >= MEM_MAX) {
        const first = mem.keys().next().value;
        if (first) mem.delete(first);
    }
    mem.set(key(userId, action), {
        hash,
        action,
        expires: Date.now() + TTL_SEC * 1000,
    });
}

function getMem(userId, action) {
    const hit = mem.get(key(userId, action));
    if (!hit || hit.expires <= Date.now()) {
        if (hit) mem.delete(key(userId, action));
        return null;
    }
    return hit;
}

function clearMem(userId, action) {
    mem.delete(key(userId, action));
}

/**
 * @param {number} userId
 * @param {'delete'|'disable'|'email'|'two_factor'} action
 * @returns {Promise<{ code: string }>}
 */
async function issueAccountConfirmCode(userId, action) {
    const code = generateEmailChangeCode();
    const hash = hashEmailChangeCode(code);
    setMem(userId, action, hash);

    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis && redis.status === 'ready') {
            try {
                await redis.set(`${PREFIX}${key(userId, action)}`, hash, 'EX', TTL_SEC);
            } catch (_) { /* mem fallback */ }
        }
    }
    return { code };
}

/**
 * @param {number} userId
 * @param {'delete'|'disable'|'email'|'two_factor'} action
 * @param {string} code
 * @returns {Promise<boolean>}
 */
async function consumeAccountConfirmCode(userId, action, code) {
    let hash = null;
    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis && redis.status === 'ready') {
            try {
                hash = await redis.get(`${PREFIX}${key(userId, action)}`);
            } catch (_) { /* fall through */ }
        }
    }
    if (!hash) {
        const hit = getMem(userId, action);
        hash = hit && hit.hash;
    }
    if (!hash || !verifyEmailChangeCode(hash, code)) return false;

    clearMem(userId, action);
    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis && redis.status === 'ready') {
            try {
                await redis.del(`${PREFIX}${key(userId, action)}`);
            } catch (_) { /* ignore */ }
        }
    }
    return true;
}

function looksLikeSixDigitCode(input) {
    return /^\d{6}$/.test(String(input || '').trim());
}

/**
 * Confirm sensitive account actions with password, TOTP, or an emailed code.
 * An email address alone is never accepted — it is not a secret.
 * @param {number} userId
 * @param {string} secret
 * @param {{ action?: 'delete'|'disable'|'email'|'two_factor', totpCode?: string }} [opts]
 */
async function verifyAccountConfirmation(userId, secret, opts = {}) {
    const input = typeof secret === 'string' ? secret.trim() : '';
    const action = normalizeConfirmAction(opts.action);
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

module.exports = {
    verifyAccountConfirmation,
    issueAccountConfirmCode,
    consumeAccountConfirmCode,
    looksLikeSixDigitCode,
    normalizeConfirmAction,
    hashEmailChangeCode,
    generateEmailChangeCode,
};
