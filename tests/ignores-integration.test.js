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

async function makeUser(label) {
    const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const username = `ignore_${label}_${testId}`.slice(0, 30);
    const email = `ignore-${label}-${testId}@example.test`;
    const password = 'TestPassword1!';

    await request(app).post('/api/auth/register')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ username, email, password, first_name: 'Ignore', last_name: label, terms: true });

    await db.execute('UPDATE users SET is_verified = 1 WHERE email = ?', [email]);

    const loginRes = await request(app).post('/api/auth/login')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ email, password });

    return { username, email, cookies: loginRes.headers['set-cookie'] };
}

beforeAll(async () => {
    await startupSchemaPromise;
    try {
        await db.execute('SELECT 1');
    } catch (_) {
        dbReady = false;
    }
});

afterAll(async () => {
    if (dbReady) {
        await db.execute("DELETE FROM users WHERE email LIKE 'ignore-%@example.test'").catch(() => {});
    }
});

describe('User ignore / block feature', () => {
    it('requires authentication to ignore', async () => {
        const res = await request(app)
            .post('/api/ignore/someone')
            .set('X-Requested-With', 'XMLHttpRequest');
        expect(res.status).toBe(401);
    });

    it('runs the full ignore lifecycle and enforces interaction blocking', async () => {
        if (!dbReady) return;

        const alice = await makeUser('alice');
        const bob = await makeUser('bob');

        expect(alice.cookies).toBeTruthy();
        expect(bob.cookies).toBeTruthy();

        const prePost = await request(app)
            .post(`/api/users/${alice.username}/wall`)
            .set('Cookie', bob.cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ content: 'Hello Alice, first message' });
        expect(prePost.status).toBe(201);

        const ignore = await request(app)
            .post(`/api/ignore/${bob.username}`)
            .set('Cookie', alice.cookies)
            .set('X-Requested-With', 'XMLHttpRequest');
        expect(ignore.status).toBe(201);
        expect(ignore.body.isIgnored).toBe(true);

        const status = await request(app)
            .get(`/api/ignore/${bob.username}/status`)
            .set('Cookie', alice.cookies)
            .set('X-Requested-With', 'XMLHttpRequest');
        expect(status.status).toBe(200);
        expect(status.body.isIgnored).toBe(true);

        const list = await request(app)
            .get('/api/ignore')
            .set('Cookie', alice.cookies)
            .set('X-Requested-With', 'XMLHttpRequest');
        expect(list.status).toBe(200);
        expect(list.body.ignored.some(u => u.username === bob.username)).toBe(true);

        const blockedPost = await request(app)
            .post(`/api/users/${alice.username}/wall`)
            .set('Cookie', bob.cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ content: 'You cannot see this' });
        expect(blockedPost.status).toBe(403);

        const blockedFollow = await request(app)
            .post(`/api/follows/${alice.username}`)
            .set('Cookie', bob.cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({});
        expect(blockedFollow.status).toBe(403);

        const wallView = await request(app)
            .get(`/api/users/${alice.username}/wall`)
            .set('Cookie', alice.cookies)
            .set('X-Requested-With', 'XMLHttpRequest');
        expect(wallView.status).toBe(200);
        const bobMessages = (wallView.body.messages || [])
            .filter(m => m.author_username === bob.username);
        expect(bobMessages.length).toBe(0);

        const unignore = await request(app)
            .delete(`/api/ignore/${bob.username}`)
            .set('Cookie', alice.cookies)
            .set('X-Requested-With', 'XMLHttpRequest');
        expect(unignore.status).toBe(200);
        expect(unignore.body.isIgnored).toBe(false);

        const postAgain = await request(app)
            .post(`/api/users/${alice.username}/wall`)
            .set('Cookie', bob.cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ content: 'Friends again' });
        expect(postAgain.status).toBe(201);
    });

    it('prevents ignoring yourself', async () => {
        if (!dbReady) return;
        const carol = await makeUser('carol');
        const res = await request(app)
            .post(`/api/ignore/${carol.username}`)
            .set('Cookie', carol.cookies)
            .set('X-Requested-With', 'XMLHttpRequest');
        expect(res.status).toBe(400);
    });
});

describe('Admin mute (silence) enforcement', () => {
    it('blocks posting while muted', async () => {
        if (!dbReady) return;

        const dave = await makeUser('dave');

        await db.execute(
            'UPDATE users SET is_muted = 1, mute_expires_at = NULL, mute_reason = ? WHERE email = ?',
            ['spam', dave.email]
        );

        const mutedWall = await request(app)
            .post(`/api/users/${dave.username}/wall`)
            .set('Cookie', dave.cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ content: 'While muted' });
        expect(mutedWall.status).toBe(403);
        expect(mutedWall.body.muted).toBe(true);
    });

    it('auto-expires a mute whose end time has passed and allows posting', async () => {
        if (!dbReady) return;

        const erin = await makeUser('erin');

        const expiredAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
        await db.execute(
            'UPDATE users SET is_muted = 1, mute_expires_at = ?, mute_reason = ? WHERE email = ?',
            [expiredAt, 'temp', erin.email]
        );

        const res = await request(app)
            .post(`/api/users/${erin.username}/wall`)
            .set('Cookie', erin.cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ content: 'Mute should have expired' });
        expect(res.status).toBe(201);

        const [rows] = await db.execute('SELECT is_muted FROM users WHERE email = ?', [erin.email]);
        expect(Number(rows[0].is_muted)).toBe(0);
    });
});
