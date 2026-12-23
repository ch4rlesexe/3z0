/**
 * Site-wide visual theme registry.
 *
 * Admins pick one theme for the entire public site via `site_settings.site_theme`.
 * User dark/light preference (`data-theme`) stays orthogonal — each pack may
 * define both light and dark palettes.
 *
 * To add a theme later:
 *  1. Push an entry into SITE_THEMES below
 *  2. Add matching CSS under `[data-site-theme="<id>"]` (and dark variants)
 *  No admin UI changes are required — the picker is driven by this list.
 */

const DEFAULT_THEME_ID = 'classic';

/**
 * @typedef {object} SiteTheme
 * @property {string} id            Stable id stored in site_settings
 * @property {string} name          Admin-facing label
 * @property {string} description   Short blurb for the theme picker
 * @property {boolean} [isDefault]  Marks the shipped default
 * @property {{ primary: string, secondary: string, accent: string, background: string, card: string }} swatches
 *   Preview colors for the admin card (dark-mode biased to match the product default)
 */

/** @type {SiteTheme[]} */
const SITE_THEMES = [
    {
        id: 'classic',
        name: 'Classic',
        description: 'The current indigo / cyan / pink palette. Default look for the site.',
        isDefault: true,
        swatches: {
            primary: '#6366f1',
            secondary: '#22d3ee',
            accent: '#f472b6',
            background: '#0f172a',
            card: '#1e293b'
        }
    },
    {
        id: 'ocean',
        name: 'Ocean',
        description: 'Cool logo-blue brand tones with deep slate grounds.',
        swatches: {
            primary: '#0080c8',
            secondary: '#2aa3ec',
            accent: '#6fd0ff',
            background: '#07090c',
            card: '#0c1016'
        }
    }
];

const THEME_IDS = new Set(SITE_THEMES.map((t) => t.id));

function isValidThemeId(id) {
    return typeof id === 'string' && THEME_IDS.has(id);
}

function normalizeThemeId(id) {
    if (isValidThemeId(id)) return id;
    return DEFAULT_THEME_ID;
}

function getThemeById(id) {
    const normalized = normalizeThemeId(id);
    return SITE_THEMES.find((t) => t.id === normalized) || SITE_THEMES[0];
}

function listThemes() {
    return SITE_THEMES.map((t) => ({ ...t }));
}

module.exports = {
    DEFAULT_THEME_ID,
    SITE_THEMES,
    THEME_IDS,
    isValidThemeId,
    normalizeThemeId,
    getThemeById,
    listThemes
};
