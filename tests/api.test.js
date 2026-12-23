/**
 * Basic API tests for health and auth endpoints.
 * Run: npm test
 */
const request = require('supertest');
const crypto = require('crypto');

// Avoid starting the server if we only load the app (no listen)
process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = 'test-jwt-secret-32-chars-minimum!!';
}
// Keep auth-email tests fast and offline.
process.env.EMAIL_HOST = '';
process.env.EMAIL_USER = '';
process.env.REDIS_URL = '';
// Do not inherit Turnstile from a developer .env — register/login tests omit tokens.
process.env.TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';

const app = require('../server');
const { startupSchemaPromise } = require('../server');
const db = require('../config/database');
const { getDriver } = require('../lib/db-dialect');

let dbReady = true;

beforeAll(async () => {
    await startupSchemaPromise;
    try {
        await db.execute('SELECT 1');
    } catch (_) {
        dbReady = false;
    }
});

describe('API', () => {
    describe('GET /api/health', () => {
        it('returns 200 when server is up', async () => {
            const res = await request(app).get('/api/health');
            // May be 200 (DB ok) or 503 (DB not available in test)
            expect([200, 503]).toContain(res.status);
            expect(res.body).toHaveProperty('status');
            expect(res.body).toHaveProperty('timestamp');
        });
    });

    describe('GET /api/auth/check-username', () => {
        it('returns available: false for short username', async () => {
            const res = await request(app).get('/api/auth/check-username?username=ab');
            expect(res.status).toBe(200);
            expect(res.body).toHaveProperty('available', false);
        });
        it('returns JSON for valid query', async () => {
            const res = await request(app).get('/api/auth/check-username?username=testuser123');
            expect(res.status).toBe(200);
            expect(res.body).toHaveProperty('available');
            expect(typeof res.body.available).toBe('boolean');
        });
    });

    describe('GET /feed', () => {
        it('returns RSS XML or 500 when DB unavailable', async () => {
            const res = await request(app).get('/feed');
            expect([200, 500]).toContain(res.status);
            if (res.status === 200) {
                expect(res.headers['content-type']).toMatch(/rss|xml/);
                expect(res.text).toContain('<?xml');
            }
        });
    });

    describe('GET /api/settings/public', () => {
        it('returns JSON site settings', async () => {
            const res = await request(app).get('/api/settings/public');
            expect(res.status).toBe(200);
            expect(res.body).toHaveProperty('site_name');
            expect(res.body).toHaveProperty('site_tagline');
            expect(res.body).toHaveProperty('site_theme');
            expect(typeof res.body.site_theme).toBe('string');
        });
    });

    describe('GET /api/posts', () => {
        it('returns JSON with posts array shape', async () => {
            const res = await request(app).get('/api/posts?limit=1');
            expect([200, 500]).toContain(res.status);
            if (res.status === 200) {
                expect(res.body).toHaveProperty('posts');
                expect(Array.isArray(res.body.posts)).toBe(true);
            }
        });
    });

    describe('CSRF header for authenticated API', () => {
        it('rejects PATCH without X-Requested-With', async () => {
            const res = await request(app).patch('/api/notifications/read-all');
            expect(res.status).toBe(403);
            expect(res.body.message || '').toMatch(/verified|refresh/i);
        });
    });

    describe('Auth email flows', () => {
        const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
        const username = `smoke_${testId}`.slice(0, 30);
        const email = `smoke-${testId}@example.test`;
        const initialPassword = 'SmokeTestPass1!';
        const nextPassword = 'SmokeTestPass2!';
        let verificationToken = null;
        let createdUserId = null;

        afterAll(async () => {
            if (!dbReady || !createdUserId) return;
            try {
                await db.execute('DELETE FROM users WHERE id = ?', [createdUserId]);
            } catch (_) {
                // Best-effort cleanup only.
            }
        });

        it('registers a user and stores verification token', async () => {
            if (!dbReady) return;
            const res = await request(app)
                .post('/api/auth/register')
                .set('X-Requested-With', 'XMLHttpRequest')
                .send({
                    username,
                    email,
                    password: initialPassword,
                    first_name: 'Smoke',
                    last_name: 'Tester',
                    terms: true
                });

            expect(res.status).toBe(201);
            expect(res.body).toHaveProperty('requiresVerification', true);

            const [rows] = await db.execute(
                'SELECT id, verification_token, verification_token_hash FROM users WHERE email = ? LIMIT 1',
                [email]
            );
            expect(rows.length).toBe(1);
            createdUserId = rows[0].id;
            expect(rows[0].verification_token == null || rows[0].verification_token === '').toBe(true);
            expect(String(rows[0].verification_token_hash || '')).toHaveLength(64);
            verificationToken = crypto.randomBytes(32).toString('hex');
            const plantedHash = crypto.createHash('sha256').update(verificationToken).digest('hex');
            await db.execute(
                'UPDATE users SET verification_token = NULL, verification_token_hash = ? WHERE id = ?',
                [plantedHash, createdUserId]
            );
        });

        it('verifies the account via token endpoint', async () => {
            if (!dbReady) return;
            expect(verificationToken).toBeTruthy();
            const res = await request(app)
                .post('/api/auth/verify')
                .set('X-Requested-With', 'XMLHttpRequest')
                .send({ token: verificationToken });
            expect(res.status).toBe(200);
            expect(res.body).toHaveProperty('message');
        });

        it('creates a reset token and completes password reset', async () => {
            if (!dbReady) return;
            expect(createdUserId).toBeTruthy();

            const res = await request(app)
                .post('/api/auth/forgot-password')
                .set('X-Requested-With', 'XMLHttpRequest')
                .send({ email });
            expect(res.status).toBe(200);
            expect(res.body).toHaveProperty('message');

            const deterministicToken = crypto.createHash('sha256')
                .update(`smoke-reset-${email}-${testId}`)
                .digest('hex');
            const deterministicHash = crypto.createHash('sha256').update(deterministicToken).digest('hex');

            // Set expiry in SQL — JS Date binding can fail to persist on some Postgres setups.
            const plantSql = getDriver() === 'postgres'
                ? `UPDATE users SET reset_token = ?, reset_token_expires = NOW() + INTERVAL '2 hours' WHERE id = ?`
                : `UPDATE users SET reset_token = ?, reset_token_expires = DATE_ADD(NOW(), INTERVAL 2 HOUR) WHERE id = ?`;
            await db.execute(plantSql, [deterministicHash, createdUserId]);

            const [rows] = await db.execute(
                `SELECT reset_token, reset_token_expires,
                        (reset_token_expires IS NOT NULL AND reset_token_expires > NOW()) AS token_live
                 FROM users WHERE id = ?`,
                [createdUserId]
            );
            expect(rows.length).toBe(1);
            expect(rows[0].reset_token).toBe(deterministicHash);
            expect(rows[0].reset_token_expires).toBeTruthy();
            expect(rows[0].token_live === true || rows[0].token_live === 1 || rows[0].token_live === 't').toBe(true);

            const resetRes = await request(app)
                .post('/api/auth/reset-password')
                .set('X-Requested-With', 'XMLHttpRequest')
                .send({ token: deterministicToken, password: nextPassword });
            expect(resetRes.status).toBe(200);
            expect(resetRes.body).toHaveProperty('message', 'Password reset successfully');

            const loginRes = await request(app)
                .post('/api/auth/login')
                .set('X-Requested-With', 'XMLHttpRequest')
                .send({ email, password: nextPassword });
            expect(loginRes.status).toBe(200);
            expect(loginRes.body).toHaveProperty('message', 'Login successful');
            expect(loginRes.headers['set-cookie']).toBeDefined();
        });
    });
});
