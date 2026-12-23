const {
    cleanPathForPublicHtml,
    rewritePublicHtmlLinks,
} = require('../lib/public-clean-urls');

describe('public clean URLs', () => {
    it('maps legacy html paths to clean paths', () => {
        expect(cleanPathForPublicHtml('/account.html')).toBe('/account');
        expect(cleanPathForPublicHtml('/contributor.html')).toBe('/contributor');
        expect(cleanPathForPublicHtml('/index.html')).toBe('/');
    });

    it('ignores admin and partial paths', () => {
        expect(cleanPathForPublicHtml('/admin/posts.html')).toBeNull();
        expect(cleanPathForPublicHtml('/styling/navbar.html')).toBeNull();
    });

    it('rewrites hrefs in served HTML', () => {
        const html = '<a href="/account.html">Settings</a><a href="/login.html?x=1">Login</a>';
        const out = rewritePublicHtmlLinks(html);
        expect(out).toContain('href="/account"');
        expect(out).toContain('href="/login?x=1"');
    });
});
