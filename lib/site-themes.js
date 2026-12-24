/**
 * Site-wide visual theme registry.
 *
 * Admins pick one theme for the entire public site via `site_settings.site_theme`.
 * User dark/light preference (`data-theme`) stays orthogonal — each pack may
 * define both light and dark palettes.
 *
 * To add a theme later:
 *  1. Push an entry into SITE_THEMES below
 *  2. Add matching CSS under `[data-site-theme="<id>"]` in frontend/src/styles.css
 *     (dark and light) and rebuild the frontend
 *  No admin UI changes are required — the picker is driven by this list.
 */

/**
 * The look the React site ships with. Sites saved with the retired 'classic' id
 * (the default of the old pages) fall back to this one, so they do not change.
 */
const DEFAULT_THEME_ID = 'ocean';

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
        id: 'ocean',
        name: 'Ocean',
        description: 'Logo blue on near-black. The look the site ships with.',
        isDefault: true,
        swatches: {
            primary: '#0080c8',
            secondary: '#2aa3ec',
            accent: '#6fd0ff',
            background: '#07090c',
            card: '#0c1016'
        }
    },
    {
        id: 'indigo',
        name: 'Indigo',
        description: 'Indigo and violet on deep slate, close to the site\'s original palette.',
        swatches: {
            primary: '#6366f1',
            secondary: '#818cf8',
            accent: '#a5b4fc',
            background: '#0b1020',
            card: '#121933'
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
