/**
 * Short-lived emailed codes for destructive account actions (OAuth users
 * who have no known password). Email address alone is never accepted as proof.
 */
const { getRedisClient, isRedisEnabled } = require('../config/redis');
const { generateEmailChangeCode, hashEmailChangeCode, verifyEmailChangeCode } = require('./email-change');

const PREFIX = 'acct:confirm:v1:';
const TTL_SEC = 15 * 60;
const MEM_MAX = 5_000;
/** @type {Map<string, { hash: string, expires: number, action: string }>} */
const mem = new Map();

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
 * @param {'delete'|'disable'} action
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
 * @param {'delete'|'disable'} action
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

module.exports = {
    issueAccountConfirmCode,
    consumeAccountConfirmCode,
    looksLikeSixDigitCode,
    hashEmailChangeCode,
    generateEmailChangeCode,
};
