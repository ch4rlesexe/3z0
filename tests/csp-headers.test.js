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

// /login is served by the React shell once frontend-2 is built; the legacy
// HTML (asset versions, nonce'd inline scripts, no style attributes) is the
// fallback when the build is missing.
const shellBuilt = require('fs').existsSync(require('path').join(__dirname, '../public/app-shell/index.html'));
const legacyIt = shellBuilt ? it.skip : it;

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

    legacyIt('injects centralized asset version on legacy pages', async () => {
        const { ASSET_VERSION } = require('../lib/asset-version');
        const res = await request(app).get('/login');
        expect(res.status).toBe(200);
        expect(res.text).toContain(`style.css?v=${ASSET_VERSION}`);
    });

    legacyIt('includes per-request script nonce on legacy pages', async () => {
        const res = await request(app).get('/login');
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
        expect(res.text).toMatch(/nonce="/);
    });

    it('blocks inline script event handlers via script-src-attr', async () => {
        const res = await request(app).get('/login');
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/script-src-attr[^;]*'none'/);
        expect(csp).not.toMatch(/script-src-attr[^;]*'unsafe-inline'/);
    });

    legacyIt('blocks inline style attributes on legacy pages', async () => {
        const res = await request(app).get('/login');
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/style-src-attr[^;]*'none'/);
        expect(csp).not.toMatch(/style-src-attr[^;]*'unsafe-inline'/);
    });

    it('serves the reader shell on / when the frontend build exists', async () => {
        const fs = require('fs');
        const path = require('path');
        const index = path.join(__dirname, '../public/app-shell/index.html');
        if (!fs.existsSync(index)) return;
        const res = await request(app).get('/');
        expect(res.status).toBe(200);
        expect(res.text).toContain('id="root"');
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/script-src-attr[^;]*'none'/);
        expect(csp).toMatch(/style-src-attr[^;]*'unsafe-inline'/);
        expect(csp).toMatch(/default-src 'self'/);
    });

    it('keeps script nonces in the CSP on shell pages', async () => {
        if (!shellBuilt) return;
        const res = await request(app).get('/login');
        expect(res.status).toBe(200);
        const csp = res.headers['content-security-policy'] || '';
        expect(csp).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
        expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    });
});
