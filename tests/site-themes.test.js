const {
    DEFAULT_THEME_ID,
    SITE_THEMES,
    isValidThemeId,
    normalizeThemeId,
    getThemeById,
    listThemes
} = require('../lib/site-themes');

describe('site-themes registry', () => {
    it('ships classic as the default theme', () => {
        expect(DEFAULT_THEME_ID).toBe('classic');
        expect(isValidThemeId('classic')).toBe(true);
        expect(SITE_THEMES.some((t) => t.id === 'classic' && t.isDefault)).toBe(true);
    });

    it('normalizes unknown ids to the default', () => {
        expect(normalizeThemeId('not-a-real-theme')).toBe(DEFAULT_THEME_ID);
        expect(normalizeThemeId(null)).toBe(DEFAULT_THEME_ID);
        expect(normalizeThemeId('classic')).toBe('classic');
    });

    it('returns theme metadata for the picker', () => {
        const themes = listThemes();
        expect(themes.length).toBeGreaterThanOrEqual(2);
        expect(getThemeById('classic').name).toBe('Classic');
        expect(getThemeById('classic').swatches).toHaveProperty('primary');
        expect(isValidThemeId('ocean')).toBe(true);
        expect(getThemeById('ocean').name).toBe('Ocean');
    });
});
