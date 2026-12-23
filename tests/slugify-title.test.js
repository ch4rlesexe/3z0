/**
 * Mirrors routes/posts.js slugifyTitle — keep in sync if the helper moves.
 */
function slugifyTitle(title) {
    const base = String(title || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9 -]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');
    return base || 'post';
}

describe('slugifyTitle', () => {
    it('falls back for non-Latin and empty titles', () => {
        expect(slugifyTitle('日本語のタイトル')).toBe('post');
        expect(slugifyTitle('Привет мир')).toBe('post');
        expect(slugifyTitle('!!!')).toBe('post');
        expect(slugifyTitle('')).toBe('post');
    });

    it('strips accents and keeps latin letters', () => {
        expect(slugifyTitle('Café')).toBe('cafe');
        expect(slugifyTitle('Hello World')).toBe('hello-world');
    });
});
