/** Site name, tagline, theme and sign-up switch: what the public pages take from the settings screen. */
const pool = require('../config/database');
const { DEFAULT_THEME_ID, normalizeThemeId } = require('./site-themes');

const DEFAULT_SITE_NAME = '3Z0';
const DEFAULT_SITE_TAGLINE = 'Modern Blog & Insights | Technology, Design & Innovation';
const PUBLIC_KEYS = ['site_name', 'site_tagline', 'contact_requests_open', 'site_theme', 'signup_open'];

function isSwitchedOff(value) {
    return ['0', 'false', 'off', 'no'].includes(String(value ?? '').trim().toLowerCase());
}

/** @param {Record<string, string|null|undefined>} values raw rows from site_settings, by key */
function toPublicSettings(values = {}) {
    return {
        site_name: String(values.site_name || '').trim() || DEFAULT_SITE_NAME,
        site_tagline: String(values.site_tagline || '').trim() || DEFAULT_SITE_TAGLINE,
        contact_requests_open: values.contact_requests_open ?? '1',
        site_theme: normalizeThemeId(values.site_theme || DEFAULT_THEME_ID),
        signup_open: isSwitchedOff(values.signup_open) ? '0' : '1',
    };
}

/** Backticks because `key` is a reserved word in MySQL; the Postgres shim converts them. */
async function readPublicSettings() {
    const [rows] = await pool.execute(
        `SELECT \`key\`, value FROM site_settings WHERE \`key\` IN (${PUBLIC_KEYS.map(() => '?').join(', ')})`,
        PUBLIC_KEYS
    );
    return toPublicSettings(Object.fromEntries((rows || []).map((row) => [row.key, row.value])));
}

/** Read straight from the database, so closing sign-ups takes effect at once on every server. */
async function isSignupOpen() {
    return (await readPublicSettings()).signup_open === '1';
}

module.exports = {
    DEFAULT_SITE_NAME,
    DEFAULT_SITE_TAGLINE,
    PUBLIC_KEYS,
    toPublicSettings,
    readPublicSettings,
    isSignupOpen,
};
