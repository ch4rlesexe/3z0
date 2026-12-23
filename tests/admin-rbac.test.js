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

describe('Admin RBAC Tests', () => {
    it('rejects public access to admin endpoints', async () => {
        if (!dbReady) return;
        const res = await request(app).get('/api/admin/users');
        // Unauthenticated access should be blocked by JWT middleware
        expect(res.status).toBe(401);
    });

    it('rejects authenticated non-admin users from admin endpoints', async () => {
        if (!dbReady) return;
        
        const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
        const username = `test_rbac_${testId}`.slice(0, 30);
        const email = `test-rbac-${testId}@example.test`;
        const password = 'TestPassword1!';

        // Register user
        const regRes = await request(app).post('/api/auth/register')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
            username, email, password, first_name: 'Test', last_name: 'User', terms: true
        });
        
        expect(regRes.status).toBe(201);
        
        // Since we didn't verify the email, we might need to manually verify it or just login if verification isn't strictly blocking for some endpoints
        // In 3Z0, unverified accounts cannot login. Let's update DB to verify them.
        await db.execute('UPDATE users SET is_verified = 1 WHERE email = ?', [email]);
        
        const loginRes = await request(app).post('/api/auth/login')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
            email, password
        });
        
        expect(loginRes.status).toBe(200);
        const cookies = loginRes.headers['set-cookie'];

        const res = await request(app).get('/api/admin/users').set('Cookie', cookies);
        // Authenticated but non-admin users should get 403 Forbidden
        expect(res.status).toBe(403);
        
        // Cleanup
        await db.execute('DELETE FROM users WHERE email = ?', [email]);
    });

    it('rejects non-terminal users from admin terminal', async () => {
        if (!dbReady) return;

        const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
        const username = `test_term_${testId}`.slice(0, 30);
        const email = `test-term-${testId}@example.test`;
        const password = 'TestPassword1!';

        const regRes = await request(app).post('/api/auth/register')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                username, email, password, first_name: 'Test', last_name: 'User', terms: true,
            });
        expect(regRes.status).toBe(201);
        await db.execute('UPDATE users SET is_verified = 1 WHERE email = ?', [email]);

        const loginRes = await request(app).post('/api/auth/login')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ email, password });
        expect(loginRes.status).toBe(200);
        const cookies = loginRes.headers['set-cookie'];

        const res = await request(app)
            .post('/api/admin/terminal/execute')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ command: '/help' });

        expect([401, 403]).toContain(res.status);

        await db.execute('DELETE FROM users WHERE email = ?', [email]);
    });
});
