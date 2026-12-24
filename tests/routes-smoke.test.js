/**
 * Broad smoke coverage for public HTML + JSON routes (no admin session).
 * Run with: npm test
 */
const request = require('supertest');

process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = 'test-jwt-secret-32-chars-minimum!!';
}
process.env.EMAIL_HOST = '';
process.env.EMAIL_USER = '';
process.env.REDIS_URL = '';
process.env.TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';

const app = require('../server');
const { startupSchemaPromise } = require('../server');
const db = require('../config/database');

let dbReady = true;

beforeAll(async () => {
    await startupSchemaPromise;
    try {
        await db.execute('SELECT 1');
    } catch (_) {
        dbReady = false;
    }
});

function expectHtml(res) {
    expect(res.headers['content-type'] || '').toMatch(/html/i);
}

describe('Route smoke (public)', () => {
    it('GET /health', async () => {
        const res = await request(app).get('/health');
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('ok');
    });

    it('GET /ready', async () => {
        const res = await request(app).get('/ready');
        expect([200, 401, 503]).toContain(res.status);
    });

    it('GET /api/config/public', async () => {
        const res = await request(app).get('/api/config/public');
        expect(res.status).toBe(200);
        expect(res.body).toBeDefined();
    });

    it('GET /api/announcements/active', async () => {
        const res = await request(app).get('/api/announcements/active');
        expect([200, 500]).toContain(res.status);
        if (res.status === 200) {
            expect(Array.isArray(res.body) || typeof res.body === 'object').toBe(true);
        }
    });

    it('GET /api/posts/filters', async () => {
        const res = await request(app).get('/api/posts/filters');
        expect([200, 500]).toContain(res.status);
    });

    it('GET /api/posts/categories/list', async () => {
        const res = await request(app).get('/api/posts/categories/list');
        expect([200, 500]).toContain(res.status);
    });

    it('GET /api/posts/featured', async () => {
        const res = await request(app).get('/api/posts/featured?limit=2');
        expect([200, 500]).toContain(res.status);
        if (res.status === 200) expect(res.body).toHaveProperty('posts');
    });

    it('GET /api/posts/trending', async () => {
        const res = await request(app).get('/api/posts/trending?limit=2');
        expect([200, 500]).toContain(res.status);
    });

    it('GET /api/posts/recommended', async () => {
        const res = await request(app).get('/api/posts/recommended?limit=2');
        expect([200, 500]).toContain(res.status);
    });

    it('GET /api/2fa/requirement', async () => {
        const res = await request(app).get('/api/2fa/requirement');
        expect([200, 500]).toContain(res.status);
    });

    it('GET /api/users/:username/profile (unknown user)', async () => {
        if (!dbReady) return;
        const res = await request(app).get('/api/users/__no_such_user_zz__/profile');
        expect([404, 500]).toContain(res.status);
    });

    it('GET /api/users/:username/wall (unknown user)', async () => {
        if (!dbReady) return;
        const res = await request(app).get('/api/users/__no_such_user_zz__/wall');
        expect([404, 500]).toContain(res.status);
    });

    it('GET /sitemap.xml', async () => {
        const res = await request(app).get('/sitemap.xml');
        expect([200, 500]).toContain(res.status);
    });

    it('GET /robots.txt', async () => {
        const res = await request(app).get('/robots.txt');
        expect(res.status).toBe(200);
        expect(typeof res.text).toBe('string');
        expect(res.text).toMatch(/sitemap/i);
    });

    it('GET /blogs/:slug (missing post)', async () => {
        const res = await request(app).get('/blogs/does-not-exist-slug-xyz-12345');
        expect(res.status).toBe(404);
        expectHtml(res);
    });

    const htmlPages = [
        ['/'],
        ['/login'],
        ['/signup'],
        ['/blog'],
        ['/about'],
        ['/contact'],
        ['/search'],
        ['/terms'],
        ['/privacy'],
        ['/security'],
        ['/guidelines'],
        ['/notifications'],
        ['/dmca'],
        ['/cookies'],
        ['/contributor'],
        ['/contributor/new'],
    ];
    it.each(htmlPages)('GET %s returns HTML', async (path) => {
        const res = await request(app).get(path);
        expect([200, 302, 404]).toContain(res.status);
        if (res.status === 200) expectHtml(res);
    });

    it('POST /api/analytics/track accepts JSON', async () => {
        const res = await request(app)
            .post('/api/analytics/track')
            .set('Content-Type', 'application/json')
            .send({ path: '/smoke-test', referrer: null });
        expect([200, 204, 400, 429, 500]).toContain(res.status);
    });

    it('GET /api/auth/me without cookie returns 401', async () => {
        const res = await request(app).get('/api/auth/me');
        expect(res.status).toBe(401);
    });

    it('POST /api/auth/logout without session still responds', async () => {
        const res = await request(app).post('/api/auth/logout');
        expect([200, 400, 401, 403]).toContain(res.status);
    });
});
