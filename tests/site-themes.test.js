const {
    DEFAULT_THEME_ID,
    SITE_THEMES,
    isValidThemeId,
    normalizeThemeId,
    getThemeById,
    listThemes
} = require('../lib/site-themes');

describe('site-themes registry', () => {
    it('ships ocean, the look of the built site, as the default', () => {
        expect(DEFAULT_THEME_ID).toBe('ocean');
        expect(SITE_THEMES.filter((t) => t.isDefault).map((t) => t.id)).toEqual(['ocean']);
    });

    it('sends unknown and retired ids to the default', () => {
        expect(normalizeThemeId('not-a-real-theme')).toBe(DEFAULT_THEME_ID);
        expect(normalizeThemeId(null)).toBe(DEFAULT_THEME_ID);
        expect(normalizeThemeId('classic')).toBe(DEFAULT_THEME_ID);
        expect(isValidThemeId('classic')).toBe(false);
        expect(normalizeThemeId('indigo')).toBe('indigo');
    });

    it('returns theme metadata for the picker', () => {
        expect(listThemes().length).toBeGreaterThanOrEqual(2);
        expect(getThemeById('indigo').name).toBe('Indigo');
        expect(getThemeById('ocean').swatches).toHaveProperty('primary');
    });

    it('has CSS for both light and dark in every theme but the default', () => {
        const css = require('fs').readFileSync(require('path').join(__dirname, '../frontend/src/styles.css'), 'utf8');
        for (const { id } of SITE_THEMES.filter((t) => !t.isDefault)) {
            for (const mode of ['dark', 'light']) {
                expect(css).toContain(`[data-site-theme="${id}"][data-theme="${mode}"]`);
            }
        }
    });
});
