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

describe('Post Creation Workflow', () => {
    it('prevents non-authenticated users from creating posts', async () => {
        const res = await request(app)
            .post('/api/posts')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                title: 'Test Post',
                content: 'Test Content',
                category: 'Technology'
            });
        expect(res.status).toBe(401);
    });

    it('requires contributor permissions to create a post', async () => {
        if (!dbReady) return;
        
        const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
        const username = `test_contributor_${testId}`.slice(0, 30);
        const email = `test-cont-${testId}@example.test`;
        const password = 'TestPassword1!';

        // Register user
        await request(app).post('/api/auth/register')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
            username, email, password, first_name: 'Test', last_name: 'Contributor', terms: true
        });
        
        // Verify email
        await db.execute('UPDATE users SET is_verified = 1 WHERE email = ?', [email]);
        
        // Login
        const loginRes = await request(app).post('/api/auth/login')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
            email, password
        });
        const cookies = loginRes.headers['set-cookie'];

        const res = await request(app)
            .post('/api/posts')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                title: 'Test Post',
                content: 'Test Content',
                category: 'Technology',
                status: 'draft'
            });
        
        // Should be forbidden because they don't have contributor role
        expect(res.status).toBe(403);
        
        // Cleanup
        await db.execute('DELETE FROM users WHERE email = ?', [email]);
    });
});
