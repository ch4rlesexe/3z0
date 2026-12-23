const { injectAssetVersion, ASSET_VERSION } = require('../lib/asset-version');

describe('injectAssetVersion', () => {
    it('exports a non-empty version string', () => {
        expect(ASSET_VERSION).toBeTruthy();
        expect(typeof ASSET_VERSION).toBe('string');
    });

    it('rewrites ?v= on css and js asset paths', () => {
        const html = '<link href="/css/home.css?v=5"><script src="/js/main.js?v=1.2.5"></script>';
        const out = injectAssetVersion(html);
        expect(out).toContain(`/css/home.css?v=${ASSET_VERSION}`);
        expect(out).toContain(`/js/main.js?v=${ASSET_VERSION}`);
        expect(out).not.toContain('?v=5');
        expect(out).not.toContain('?v=1.2.5');
    });

    it('rewrites style.css version', () => {
        const html = '<link href="/style.css?v=7">';
        const out = injectAssetVersion(html);
        expect(out).toContain(`/style.css?v=${ASSET_VERSION}`);
    });

    it('rewrites root page css and admin assets', () => {
        const html = [
            '<link href="/blog-post.css?v=11">',
            '<link href="/contributor.css?v=3">',
            '<script src="/admin/admin-common.js?v=6"></script>',
        ].join('');
        const out = injectAssetVersion(html);
        expect(out).toContain(`/blog-post.css?v=${ASSET_VERSION}`);
        expect(out).toContain(`/contributor.css?v=${ASSET_VERSION}`);
        expect(out).toContain(`/admin/admin-common.js?v=${ASSET_VERSION}`);
    });
});
