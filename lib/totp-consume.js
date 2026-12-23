/**
 * TOTP step replay protection — reject a code already accepted for this user
 * within the ±1 window (~90s). Prefers Redis; falls back to an in-process Map.
 */
const speakeasy = require('speakeasy');
const { getRedisClient, isRedisEnabled } = require('../config/redis');

const PREFIX = '2fa:usedstep:v1:';
const STEP_TTL_SEC = 120;
const MEM_MAX = 20_000;
/** @type {Map<string, { step: number, expires: number }>} */
const mem = new Map();

function memKey(userId) {
    return String(userId);
}

function getMemStep(userId) {
    const hit = mem.get(memKey(userId));
    if (!hit || hit.expires <= Date.now()) {
        if (hit) mem.delete(memKey(userId));
        return null;
    }
    return hit.step;
}

function setMemStep(userId, step) {
    if (mem.size >= MEM_MAX) {
        const first = mem.keys().next().value;
        if (first) mem.delete(first);
    }
    mem.set(memKey(userId), { step, expires: Date.now() + STEP_TTL_SEC * 1000 });
}

async function getStoredStep(userId) {
    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis && redis.status === 'ready') {
            try {
                const raw = await redis.get(`${PREFIX}${userId}`);
                if (raw != null) return Number(raw);
            } catch (_) { /* fall through */ }
        }
    }
    return getMemStep(userId);
}

async function storeStep(userId, step) {
    setMemStep(userId, step);
    if (isRedisEnabled()) {
        const redis = getRedisClient();
        if (redis && redis.status === 'ready') {
            try {
                await redis.set(`${PREFIX}${userId}`, String(step), 'EX', STEP_TTL_SEC);
            } catch (_) { /* mem already set */ }
        }
    }
}

/**
 * Verify a TOTP code and mark its time-step consumed so it cannot be replayed.
 * @param {{ secret: string, token: string, userId: number, window?: number }} opts
 * @returns {Promise<boolean>}
 */
async function verifyAndConsumeTotp({ secret, token, userId, window = 1 }) {
    if (!secret || !token || !userId) return false;
    const clean = String(token).replace(/\s+/g, '');
    if (!/^\d{6}$/.test(clean)) return false;

    const delta = speakeasy.totp.verifyDelta({
        secret,
        encoding: 'base32',
        token: clean,
        window,
    });
    if (!delta) return false;

    const step = Math.floor(Date.now() / 30000) + Number(delta.delta || 0);
    const used = await getStoredStep(userId);
    if (used != null && Number(used) === step) return false;

    await storeStep(userId, step);
    return true;
}

module.exports = {
    verifyAndConsumeTotp,
    // test helpers
    _mem: mem,
};
