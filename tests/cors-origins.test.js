const { resolveCorsAllowedOrigins, originsFromBaseUrl } = require('../lib/cors-origins');

describe('resolveCorsAllowedOrigins', () => {
    it('prefers explicit CORS_ALLOWED_ORIGINS', () => {
        const out = resolveCorsAllowedOrigins(
            { CORS_ALLOWED_ORIGINS: ' https://a.example , https://b.example ', BASE_URL: 'https://c.example' },
            true
        );
        expect(out).toEqual(['https://a.example', 'https://b.example']);
    });

    it('uses localhost defaults outside production', () => {
        expect(resolveCorsAllowedOrigins({ BASE_URL: 'https://blog.example' }, false)).toEqual([
            'http://localhost:3000',
            'http://127.0.0.1:3000',
        ]);
    });

    it('derives production origins from BASE_URL including the www counterpart', () => {
        expect(resolveCorsAllowedOrigins({ BASE_URL: 'https://blog.example' }, true)).toEqual([
            'https://blog.example',
            'https://www.blog.example',
        ]);
        expect(resolveCorsAllowedOrigins({ BASE_URL: 'https://www.blog.example/' }, true)).toEqual([
            'https://www.blog.example',
            'https://blog.example',
        ]);
    });

    it('does not invent a www host for localhost or IPs', () => {
        expect(originsFromBaseUrl('http://localhost:3000')).toEqual(['http://localhost:3000']);
        expect(originsFromBaseUrl('http://203.0.113.5:8080')).toEqual(['http://203.0.113.5:8080']);
    });

    it('falls back to the reference hosts when BASE_URL is missing or invalid in production', () => {
        const expected = ['https://3z0.org', 'https://www.3z0.org'];
        expect(resolveCorsAllowedOrigins({}, true)).toEqual(expected);
        expect(resolveCorsAllowedOrigins({ BASE_URL: 'not a url' }, true)).toEqual(expected);
        expect(resolveCorsAllowedOrigins({ BASE_URL: 'ftp://x.example' }, true)).toEqual(expected);
    });
});
