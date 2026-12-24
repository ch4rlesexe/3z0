const { cleanPathForPublicHtml } = require('../lib/public-clean-urls');

describe('public clean URLs', () => {
    it('maps legacy html paths to clean paths', () => {
        expect(cleanPathForPublicHtml('/account.html')).toBe('/account');
        expect(cleanPathForPublicHtml('/contributor.html')).toBe('/contributor');
        expect(cleanPathForPublicHtml('/index.html')).toBe('/');
    });

    it('ignores everything else', () => {
        for (const path of ['/admin/posts.html', '/nope.html', '/constructor', '', undefined]) {
            expect(cleanPathForPublicHtml(path)).toBeNull();
        }
    });
});
