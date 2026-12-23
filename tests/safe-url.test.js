const {
    normalizeUploadUrl,
    resolveFeaturedImageUrl,
} = require('../lib/safe-url');

describe('safe-url image helpers', () => {
    it('normalizes upload paths without double-prefixing', () => {
        expect(normalizeUploadUrl('/uploads/a.webp')).toBe('/uploads/a.webp');
        expect(normalizeUploadUrl('uploads/a.webp')).toBe('/uploads/a.webp');
        expect(normalizeUploadUrl('a.webp')).toBe('/uploads/a.webp');
        expect(normalizeUploadUrl('https://cdn.example.com/x.png')).toBe('https://cdn.example.com/x.png');
        expect(normalizeUploadUrl('javascript:alert(1)')).toBe('');
        expect(normalizeUploadUrl('//evil.example/x.png')).toBe('');
        expect(normalizeUploadUrl('')).toBe('');
    });

    it('resolves absolute featured image URLs and optional fallback', () => {
        expect(resolveFeaturedImageUrl('http://localhost:3000', 'uploads/a.webp'))
            .toBe('http://localhost:3000/uploads/a.webp');
        expect(resolveFeaturedImageUrl('http://localhost:3000', '/uploads/a.webp'))
            .toBe('http://localhost:3000/uploads/a.webp');
        expect(resolveFeaturedImageUrl('http://localhost:3000', '', null)).toBe('');
        expect(resolveFeaturedImageUrl('http://localhost:3000', '')).toBe('http://localhost:3000/assets/3z0.png');
    });
});
