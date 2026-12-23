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
const { ensureContributorDefaultPermissions } = require('../lib/ensure-core-permissions');

let dbReady = true;

beforeAll(async () => {
    await startupSchemaPromise;
    try {
        await db.execute('SELECT 1');
    } catch (_) {
        dbReady = false;
    }
});

async function registerAndLogin(app, prefix) {
    const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const username = `${prefix}_${testId}`.slice(0, 30);
    const email = `${prefix}-${testId}@example.test`;
    const password = 'TestPassword1!';

    await request(app).post('/api/auth/register')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({
            username,
            email,
            password,
            first_name: 'Grammar',
            last_name: 'Test',
            terms: true,
        });

    await db.execute('UPDATE users SET is_verified = 1 WHERE email = ?', [email]);

    const loginRes = await request(app).post('/api/auth/login')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ email, password });

    expect(loginRes.status).toBe(200);

    const [users] = await db.execute('SELECT id FROM users WHERE email = ?', [email]);
    return {
        email,
        userId: users[0].id,
        cookies: loginRes.headers['set-cookie'],
    };
}

describe('POST /api/posts/grammar-check', () => {
    it('returns 401 when unauthenticated', async () => {
        const res = await request(app)
            .post('/api/posts/grammar-check')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ fields: [{ id: 'title', text: 'Hello world' }] });
        expect(res.status).toBe(401);
    });

    it('returns 403 for verified users without post authoring permissions', async () => {
        if (!dbReady) return;

        const { email, cookies } = await registerAndLogin(app, 'grammar_deny');

        const res = await request(app)
            .post('/api/posts/grammar-check')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ fields: [{ id: 'title', text: 'This is an test.' }] });

        expect(res.status).toBe(403);

        await db.execute('DELETE FROM users WHERE email = ?', [email]);
    });

    it('checks spelling and grammar for contributors', async () => {
        if (!dbReady) return;

        const { email, userId, cookies } = await registerAndLogin(app, 'grammar_ok');

        await ensureContributorDefaultPermissions(db);
        const [roleRows] = await db.execute("SELECT id FROM roles WHERE name = 'contributor' LIMIT 1");
        expect(roleRows.length).toBeGreaterThan(0);
        await db.execute(
            'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)',
            [userId, roleRows[0].id]
        );

        const res = await request(app)
            .post('/api/posts/grammar-check')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                fields: [
                    { id: 'title', text: 'This is an test.' },
                    { id: 'content', text: 'Their going to the store tomorrow.' },
                ],
            });

        if (res.status === 502) {
            // LanguageTool unreachable in this environment — skip rather than fail CI.
            await db.execute('DELETE FROM user_roles WHERE user_id = ?', [userId]);
            await db.execute('DELETE FROM users WHERE email = ?', [email]);
            return;
        }

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body.results)).toBe(true);
        expect(res.body.results.length).toBeGreaterThan(0);

        const titleSection = res.body.results.find((section) => section.id === 'title');
        expect(titleSection).toBeDefined();
        expect(titleSection.matches.length).toBeGreaterThan(0);

        await db.execute('DELETE FROM user_roles WHERE user_id = ?', [userId]);
        await db.execute('DELETE FROM users WHERE email = ?', [email]);
    });

    it('returns 400 for empty fields', async () => {
        if (!dbReady) return;

        const { email, userId, cookies } = await registerAndLogin(app, 'grammar_empty');

        await ensureContributorDefaultPermissions(db);
        const [roleRows] = await db.execute("SELECT id FROM roles WHERE name = 'contributor' LIMIT 1");
        await db.execute(
            'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)',
            [userId, roleRows[0].id]
        );

        const res = await request(app)
            .post('/api/posts/grammar-check')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ fields: [] });

        expect(res.status).toBe(400);

        await db.execute('DELETE FROM user_roles WHERE user_id = ?', [userId]);
        await db.execute('DELETE FROM users WHERE email = ?', [email]);
    });
});
