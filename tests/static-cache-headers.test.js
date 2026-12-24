const { setPublicStaticCacheHeaders } = require('../lib/static-cache-headers');

describe('static cache headers', () => {
    const cacheFor = (file) => {
        const headers = {};
        setPublicStaticCacheHeaders({ setHeader: (k, v) => { headers[k] = v; } }, file);
        return headers['Cache-Control'];
    };

    it('keeps built files, which have a hash in their name, for a year', () => {
        expect(cacheFor('/srv/public/app-shell/assets/index-BonmtzfA.js')).toMatch(/max-age=31536000, immutable/);
        expect(cacheFor('C:\\site\\public\\app-shell\\assets\\index-C60uW.css')).toMatch(/immutable/);
    });

    it('checks files that keep their name again after a day', () => {
        expect(cacheFor('/srv/public/assets/nobg.png')).toMatch(/max-age=86400/);
        expect(cacheFor('/srv/public/app-shell/logo.png')).not.toMatch(/immutable/);
    });
});
