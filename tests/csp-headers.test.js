const request = require('supertest');

process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = 'test-jwt-secret-32-chars-minimum!!';
}
process.env.EMAIL_HOST = '';
process.env.REDIS_URL = '';

const app = require('../server');
const { startupSchemaPromise } = require('../server');

beforeAll(async () => {
    await startupSchemaPromise;
});

describe('CSP response headers', () => {
    it('sets Content-Security-Policy on HTML pages', async () => {
        const res = await request(app).get('/login');
        expect(res.status).toBe(200);
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/default-src 'self'/);
        expect(csp).toMatch(/object-src 'none'/);
        expect(csp).toMatch(/manifest-src 'none'/);
        expect(csp).toMatch(/frame-ancestors 'none'/);
        expect(csp).toMatch(/base-uri 'self'/);
    });

    it('blocks inline script event handlers via script-src-attr', async () => {
        const res = await request(app).get('/login');
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/script-src-attr[^;]*'none'/);
        expect(csp).not.toMatch(/script-src-attr[^;]*'unsafe-inline'/);
    });

    it('allows style attributes, which the app sets, but no inline handlers', async () => {
        const res = await request(app).get('/');
        expect(res.status).toBe(200);
        expect(res.text).toContain('id="root"');
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/script-src-attr[^;]*'none'/);
        expect(csp).toMatch(/style-src-attr[^;]*'unsafe-inline'/);
        expect(csp).toMatch(/default-src 'self'/);
    });

    it('keeps script nonces in the CSP on shell pages', async () => {
        const res = await request(app).get('/login');
        expect(res.status).toBe(200);
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
        expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    });
});
