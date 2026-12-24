/**
 * Shared read-through cache for site_settings rows hit on hot paths:
 * 2FA enforcement, admin IP lock, maintenance mode, and the public site identity.
 *
 * - Without Redis: in-memory snapshot refreshed every 60s.
 * - With Redis: single JSON blob under `sitecfg:admin_bundle:v2` (~90s TTL)
 *   so all Node processes share counts and MySQL is queried at most once per
 *   TTL cluster-wide.
 *
 * Call `invalidateSiteSettingsCache()` after admin updates any of these keys.
 */

const pool = require('../config/database');
const { getRedisClient } = require('../config/redis');
const { PUBLIC_KEYS, toPublicSettings } = require('./site-settings');

const REDIS_KEY = 'sitecfg:admin_bundle:v2';

let _bundle = {
    twoFa: { requireAdmins: false, requireAll: false, at: 0 },
    ipLock: { enabled: false, allowlist: [], at: 0 },
    maintenanceMode: false,
    site: toPublicSettings(),
    at: 0
};

function _normalize(raw) {
    if (!raw || typeof raw !== 'object') return _bundle;
    return {
        twoFa: raw.twoFa && typeof raw.twoFa === 'object'
            ? { ...raw.twoFa }
            : { requireAdmins: false, requireAll: false, at: raw.at || 0 },
        ipLock: raw.ipLock && typeof raw.ipLock === 'object'
            ? { ...raw.ipLock, allowlist: Array.isArray(raw.ipLock.allowlist) ? raw.ipLock.allowlist : [] }
            : { enabled: false, allowlist: [], at: raw.at || 0 },
        maintenanceMode: !!raw.maintenanceMode,
        site: toPublicSettings(raw.site || {}),
        at: raw.at || Date.now()
    };
}

async function refreshSiteSettingsBundle() {
    const redis = getRedisClient();
    if (redis) {
        try {
            const raw = await redis.get(REDIS_KEY);
            if (raw) {
                _bundle = _normalize(JSON.parse(raw));
                return;
            }
        } catch (_) { /* fall through to DB */ }
    }

    try {
        const [rows] = await pool.execute(
            `SELECT \`key\`, value FROM site_settings WHERE \`key\` IN (
                'require_2fa_admins', 'require_2fa_all',
                'admin_ip_lock_enabled', 'admin_ip_allowlist',
                'maintenance_mode',
                ${PUBLIC_KEYS.map((key) => `'${key}'`).join(', ')}
            )`
        );
        const m = {};
        (rows || []).forEach(r => { m[r.key] = r.value; });

        const twoFa = {
            requireAdmins: m.require_2fa_admins === '1',
            requireAll: m.require_2fa_all === '1',
            at: Date.now()
        };
        let allowlist = [];
        if (m.admin_ip_allowlist) {
            allowlist = String(m.admin_ip_allowlist).split(/[,\n]/).map(s => s.trim()).filter(Boolean);
        }
        const ipLock = {
            enabled: m.admin_ip_lock_enabled === '1',
            allowlist,
            at: Date.now()
        };
        const maintenanceMode = m.maintenance_mode === '1' || m.maintenance_mode === 1;

        _bundle = _normalize({ twoFa, ipLock, maintenanceMode, site: m, at: Date.now() });

        if (redis) {
            try {
                await redis.set(REDIS_KEY, JSON.stringify(_bundle), 'EX', 90);
            } catch (_) { /* ignore */ }
        }
    } catch (_) { /* site_settings may not exist */ }
}

function getTwoFactorSettings() {
    return _bundle.twoFa;
}

function getIpLockSettings() {
    return _bundle.ipLock;
}

/** True when public site should show the maintenance gate (non-admin HTML). */
function isMaintenanceMode() {
    return !!_bundle.maintenanceMode;
}

/** Site name, tagline, theme and switches for server-rendered page heads. */
function getSiteIdentity() {
    return _bundle.site;
}

const INVALIDATE_CHANNEL = 'sitecfg:admin_bundle:invalidate';

async function invalidateSiteSettingsCache() {
    const redis = getRedisClient();
    if (redis) {
        try { await redis.del(REDIS_KEY); } catch (_) { /* ignore */ }
        try { await redis.publish(INVALIDATE_CHANNEL, String(Date.now())); } catch (_) { /* ignore */ }
    }
    await refreshSiteSettingsBundle();
}

function subscribeInvalidateChannel() {
    try {
        const redis = getRedisClient();
        if (!redis || typeof redis.duplicate !== 'function') return;
        const sub = redis.duplicate();
        sub.on('error', () => { /* ignore subscriber errors */ });
        sub.subscribe(INVALIDATE_CHANNEL).then(() => {
            sub.on('message', (channel) => {
                if (channel === INVALIDATE_CHANNEL) {
                    void refreshSiteSettingsBundle();
                }
            });
        }).catch(() => {
            try { sub.disconnect(); } catch (_) { /* ignore */ }
        });
    } catch (_) { /* optional */ }
}

void refreshSiteSettingsBundle();
subscribeInvalidateChannel();
// Faster refresh so multi-node lag stays short even without pub/sub delivery.
setInterval(refreshSiteSettingsBundle, 15_000).unref?.();

module.exports = {
    refreshSiteSettingsBundle,
    getTwoFactorSettings,
    getIpLockSettings,
    isMaintenanceMode,
    getSiteIdentity,
    invalidateSiteSettingsCache
};
