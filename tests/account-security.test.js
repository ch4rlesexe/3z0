/**
 * Account settings, email change, and profile API security tests.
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

describe('Account security & profile API', () => {
    const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const username = `acct_${testId}`.slice(0, 30);
    const email = `acct-${testId}@example.test`;
    const password = 'AcctTestPass1!';
    let userId = null;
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
                first_name: 'Acct',
                last_name: 'Test',
                terms: true,
            });

        await db.execute('UPDATE users SET is_verified = 1, email_verified = 1 WHERE email = ?', [email]);
        const [rows] = await db.execute('SELECT id FROM users WHERE email = ?', [email]);
        userId = rows[0]?.id;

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
        if (!dbReady || !userId) return;
        try {
            await db.execute('DELETE FROM users WHERE id = ?', [userId]);
        } catch (_) { /* noop */ }
    });

    it('GET /api/users/profile returns persisted social_links and banner', async () => {
        if (!dbReady || !authCookie) return;

        const links = { twitter: 'https://twitter.com/accttest', website: 'https://example.test' };
        await db.execute(
            'UPDATE users SET social_links = ?, banner_image = ? WHERE id = ?',
            [JSON.stringify(links), '/uploads/test-banner.webp', userId]
        );

        const res = await request(app)
            .get('/api/users/profile')
            .set('Cookie', authCookie);

        expect(res.status).toBe(200);
        expect(res.body.social_links).toMatchObject(links);
        expect(res.body.banner_image).toBe('/uploads/test-banner.webp');
    });

    it('GET /api/users/:username/profile returns GitHub link from handle', async () => {
        if (!dbReady || !userId) return;

        await db.execute(
            'UPDATE users SET social_links = ? WHERE id = ?',
            [JSON.stringify({ github: 'acct_github_user' }), userId]
        );

        const res = await request(app).get(`/api/users/${encodeURIComponent(username)}/profile`);
        expect(res.status).toBe(200);
        expect(res.body.user.social_links.github).toBe('https://github.com/acct_github_user');
    });

    it('PUT /api/users/profile rejects direct email changes', async () => {
        if (!dbReady || !authCookie) return;

        const res = await request(app)
            .put('/api/users/profile')
            .set('Cookie', authCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                username,
                display_name: 'Acct Test',
                email: `new-${email}`,
            });

        expect(res.status).toBe(400);
        expect(res.body.emailChangeRequired).toBe(true);

        const [rows] = await db.execute('SELECT email FROM users WHERE id = ?', [userId]);
        expect(rows[0].email).toBe(email);
    });

    it('PUT /api/users/profile allows keeping a reserved username already owned', async () => {
        if (!dbReady || !authCookie || !userId) return;

        // Avoid colliding with the real bootstrap "admin" row — use another reserved name.
        const reserved = 'sysadmin';
        await db.execute('UPDATE users SET username = ? WHERE id = ?', [reserved, userId]);

        const res = await request(app)
            .put('/api/users/profile')
            .set('Cookie', authCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                username: reserved,
                display_name: 'Acct Test',
                bio: `keep-reserved-${testId}`,
            });

        expect(res.status).toBe(200);

        const deny = await request(app)
            .put('/api/users/profile')
            .set('Cookie', authCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                username: 'root',
                display_name: 'Acct Test',
            });
        expect(deny.status).toBe(400);

        await db.execute('UPDATE users SET username = ? WHERE id = ?', [username, userId]);
    });

    it('POST /api/users/email-change/request rejects invalid email with message', async () => {
        if (!dbReady || !authCookie) return;

        const res = await request(app)
            .post('/api/users/email-change/request')
            .set('Cookie', authCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ new_email: 'not-an-email' });

        expect(res.status).toBe(400);
        expect(res.body.message).toBeTruthy();
    });

    it('forgot-password does not issue reset token for deactivated users', async () => {
        if (!dbReady || !userId) return;

        await db.execute(
            "UPDATE users SET is_deactivated = 1, account_status = 'deactivated' WHERE id = ?",
            [userId]
        );

        await request(app)
            .post('/api/auth/forgot-password')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ email });

        const [rows] = await db.execute('SELECT reset_token FROM users WHERE id = ?', [userId]);
        expect(rows[0].reset_token).toBeNull();

        await db.execute(
            "UPDATE users SET is_deactivated = 0, account_status = 'active', reset_token = NULL WHERE id = ?",
            [userId]
        );
    });
});
