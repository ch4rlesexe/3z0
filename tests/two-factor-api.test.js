/**
 * 2FA route coverage — public requirement + authenticated guards.
 */
const request = require('supertest');

process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = 'test-jwt-secret-32-chars-minimum!!';
}
process.env.EMAIL_HOST = '';
process.env.TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';
process.env.REDIS_URL = '';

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

describe('2FA API', () => {
    const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const username = `mfa_${testId}`.slice(0, 30);
    const email = `mfa-${testId}@example.test`;
    const password = 'MfaTestPass1!';
    let authCookie = null;

    beforeAll(async () => {
        if (!dbReady) return;

        await request(app)
            .post('/api/auth/register')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                username,
                email,
                password,
                first_name: 'MFA',
                last_name: 'Test',
                terms: true,
            });

        await db.execute('UPDATE users SET is_verified = 1, email_verified = 1 WHERE email = ?', [email]);

        const loginRes = await request(app)
            .post('/api/auth/login')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ email, password });

        const setCookie = loginRes.headers['set-cookie'];
        if (Array.isArray(setCookie)) {
            authCookie = setCookie.map((c) => c.split(';')[0]).join('; ');
        }
    });

    afterAll(async () => {
        if (!dbReady) return;
        try {
            await db.execute('DELETE FROM users WHERE email = ?', [email]);
        } catch (_) { /* noop */ }
    });

    it('GET /api/2fa/requirement is public and returns flags', async () => {
        const res = await request(app).get('/api/2fa/requirement');
        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('requireAll');
        expect(res.body).toHaveProperty('requireAdmins');
        expect(typeof res.body.requireAll).toBe('boolean');
        expect(typeof res.body.requireAdmins).toBe('boolean');
    });

    it('GET /api/2fa/status requires authentication', async () => {
        const res = await request(app).get('/api/2fa/status');
        expect(res.status).toBe(401);
    });

    it('GET /api/2fa/status returns enrollment state when logged in', async () => {
        if (!dbReady || !authCookie) return;

        const res = await request(app)
            .get('/api/2fa/status')
            .set('Cookie', authCookie);

        expect(res.status).toBe(200);
        expect(res.body.enabled).toBe(false);
        expect(res.body).toHaveProperty('backupCodesRemaining');
    });

    it('POST /api/2fa/setup requires authentication', async () => {
        const res = await request(app)
            .post('/api/2fa/setup')
            .set('X-Requested-With', 'XMLHttpRequest');
        expect(res.status).toBe(401);
    });

    it('POST /api/2fa/setup returns secret payload when logged in', async () => {
        if (!dbReady || !authCookie) return;

        const res = await request(app)
            .post('/api/2fa/setup')
            .set('Cookie', authCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ password });

        expect(res.status).toBe(200);
        expect(res.body.secret).toBeTruthy();
        expect(res.body.otpauthUrl).toMatch(/^otpauth:\/\//);
        expect(res.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    });
});
