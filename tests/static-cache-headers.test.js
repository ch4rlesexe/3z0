const { setPublicStaticCacheHeaders } = require('../lib/static-cache-headers');

describe('static cache headers', () => {
    it('caches JS with long-lived public headers', () => {
        const headers = {};
        const res = { setHeader: (k, v) => { headers[k] = v; } };
        setPublicStaticCacheHeaders(res, '/public/js/main.js');
        expect(headers['Cache-Control']).toMatch(/max-age=31536000/);
    });
});
