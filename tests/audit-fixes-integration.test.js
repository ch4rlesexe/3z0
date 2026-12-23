/**
 * Live regression coverage for the security-audit fixes.
 * Runs against the real DB (Postgres in this environment).
 *
 * Disables HTTP rate limits for this file so sensitive-action caps do not
 * collide across cases (max 5 / 15m shared by IP).
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const speakeasy = require('speakeasy');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_ENABLED = 'false';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = 'test-jwt-secret-32-chars-minimum!!';
}
process.env.EMAIL_HOST = '';
process.env.EMAIL_USER = '';
process.env.REDIS_URL = '';
process.env.TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';
process.env.BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

const app = require('../server');
const { startupSchemaPromise } = require('../server');
const db = require('../config/database');
const { getDriver } = require('../lib/db-dialect');
const { issueAccountConfirmCode } = require('../lib/account-confirm');
const { verifyAndConsumeTotp, _mem: totpMem } = require('../lib/totp-consume');
const { bumpListVersion, getListVersion } = require('../lib/post-public-cache');

let dbReady = true;
const driver = getDriver();

function cookieHeader(setCookie) {
    if (!setCookie) return '';
    const list = Array.isArray(setCookie) ? setCookie : [setCookie];
    return list.map((c) => String(c).split(';')[0]).join('; ');
}

async function registerVerified(prefix) {
    const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const username = `${prefix}_${testId}`.slice(0, 30).toLowerCase();
    const email = `${prefix}-${testId}@example.test`;
    const password = 'AuditFixPass1!';
    const reg = await request(app)
        .post('/api/auth/register')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({
            username,
            email,
            password,
            first_name: 'Audit',
            last_name: 'Fix',
            terms: true,
        });
    if (reg.status >= 400) {
        throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
    }
    await db.execute(
        'UPDATE users SET is_verified = 1, email_verified = 1 WHERE email = ?',
        [email]
    );
    const [rows] = await db.execute('SELECT id FROM users WHERE email = ?', [email]);
    if (!rows[0]) throw new Error(`user not found after register: ${email}`);
    return { id: rows[0].id, username, email, password };
}

async function login(email, password) {
    const res = await request(app)
        .post('/api/auth/login')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ email, password });
    expect(res.status).toBe(200);
    return cookieHeader(res.headers['set-cookie']);
}

async function grantContributor(userId) {
    const [roles] = await db.execute(
        `SELECT id FROM roles WHERE name IN ('contributor', 'Contributor') LIMIT 1`
    );
    if (!roles.length) throw new Error('contributor role missing');
    await db.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, roles[0].id]);
}

async function cleanupUser(userId) {
    if (!userId) return;
    try {
        await db.execute('DELETE FROM posts WHERE author_id = ?', [userId]);
    } catch (_) { /* noop */ }
    try {
        await db.execute('DELETE FROM user_roles WHERE user_id = ?', [userId]);
    } catch (_) { /* noop */ }
    try {
        await db.execute('DELETE FROM users WHERE id = ?', [userId]);
    } catch (_) { /* noop */ }
}

beforeAll(async () => {
    await startupSchemaPromise;
    try {
        await db.execute('SELECT 1');
    } catch (_) {
        dbReady = false;
    }
});

describe('Audit fix live regressions', () => {
    it('Postgres INSERT … SELECT returns insertId (setup admin pattern)', async () => {
        if (!dbReady) return;
        if (driver !== 'postgres') return;

        const marker = `setupshim_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const email = `${marker}@example.test`;
        const hash = await bcrypt.hash('SetupShimPass1!', 4);

        const [result] = await db.execute(
            `INSERT INTO users (username, email, password, first_name, last_name, display_name, bio, is_admin, is_verified, email_verified)
             SELECT ?, ?, ?, 'Setup', 'Shim', ?, 'shim', FALSE, TRUE, TRUE
             WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = ?)`,
            [marker.slice(0, 30), email, hash, marker.slice(0, 30), email]
        );

        expect(result).toBeTruthy();
        expect(Number(result.affectedRows)).toBeGreaterThan(0);
        expect(Number(result.insertId)).toBeGreaterThan(0);

        const insertedId = Number(result.insertId);
        const [rows] = await db.execute('SELECT id, email FROM users WHERE id = ?', [insertedId]);
        expect(rows.length).toBe(1);
        expect(rows[0].email).toBe(email);

        const [result2] = await db.execute(
            `INSERT INTO users (username, email, password, first_name, last_name, display_name, bio, is_admin, is_verified, email_verified)
             SELECT ?, ?, ?, 'Setup', 'Shim', ?, 'shim', FALSE, TRUE, TRUE
             WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = ?)`,
            [`${marker}x`.slice(0, 30), `x-${email}`, hash, marker.slice(0, 30), email]
        );
        expect(Number(result2.affectedRows || 0)).toBe(0);
        expect(Number(result2.insertId || 0)).toBe(0);

        await cleanupUser(insertedId);
    });

    it('rejects OAuth email confirm, requires real secret, kills session on delete', async () => {
        if (!dbReady) return;
        const user = await registerVerified('oauthdel');
        await db.execute(
            'UPDATE users SET google_id = ? WHERE id = ?',
            [`g_${crypto.randomBytes(8).toString('hex')}`, user.id]
        );
        const cookies = await login(user.email, user.password);

        const confirmRes = await request(app)
            .post('/api/users/request-account-confirm')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ action: 'delete' });
        expect(confirmRes.status).toBe(503);

        const emailAttempt = await request(app)
            .delete('/api/users/delete-account')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ password: user.email });
        expect(emailAttempt.status).toBe(401);

        const before = await request(app).get('/api/users/profile').set('Cookie', cookies);
        expect(before.status).toBe(200);

        const ok = await request(app)
            .delete('/api/users/delete-account')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ password: user.password });
        expect(ok.status).toBe(200);
        expect(String(ok.headers['set-cookie'] || '')).toMatch(/authToken=;/i);

        const [gone] = await db.execute('SELECT id FROM users WHERE id = ?', [user.id]);
        expect(gone.length).toBe(0);

        const after = await request(app).get('/api/users/profile').set('Cookie', cookies);
        expect(after.status).toBe(401);
    });

    it('accepts emailed confirm code for OAuth disable (not email-as-password)', async () => {
        if (!dbReady) return;
        const user = await registerVerified('oauthcode');
        await db.execute(
            'UPDATE users SET google_id = ? WHERE id = ?',
            [`g_${crypto.randomBytes(8).toString('hex')}`, user.id]
        );

        const cookies = await login(user.email, user.password);
        const unknownHash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 4);
        await db.execute('UPDATE users SET password = ? WHERE id = ?', [unknownHash, user.id]);

        const emailFail = await request(app)
            .put('/api/users/disable-account')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ password: user.email });
        expect(emailFail.status).toBe(401);

        const { code } = await issueAccountConfirmCode(user.id, 'disable');
        const ok = await request(app)
            .put('/api/users/disable-account')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ code });
        expect(ok.status).not.toBe(401);
        if (ok.status === 200) {
            const [rows] = await db.execute(
                'SELECT is_deactivated FROM users WHERE id = ?',
                [user.id]
            );
            expect(Number(rows[0].is_deactivated) === 1 || rows[0].is_deactivated === true).toBe(true);
        }
        await cleanupUser(user.id);
    });

    it('creates non-Latin title posts with a non-empty unique slug', async () => {
        if (!dbReady) return;
        const user = await registerVerified('slugjp');
        await grantContributor(user.id);
        const cookies = await login(user.email, user.password);

        const res = await request(app)
            .post('/api/posts/author')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                title: '日本語のタイトル',
                content: '<p>Hello non-latin slug</p>',
                category: 'General',
                status: 'draft',
            });
        expect(res.status).toBe(201);
        const postId = res.body.postId || res.body.id;
        expect(postId).toBeTruthy();

        const [rows] = await db.execute('SELECT slug FROM posts WHERE id = ?', [postId]);
        expect(rows[0].slug).toMatch(/^post(-\d+)?$/);

        const cafe = await request(app)
            .post('/api/posts/author')
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({
                title: 'Café Latte',
                content: '<p>accent</p>',
                category: 'General',
                status: 'draft',
            });
        expect(cafe.status).toBe(201);
        const cafeId = cafe.body.postId || cafe.body.id;
        const [cafeRows] = await db.execute('SELECT slug FROM posts WHERE id = ?', [cafeId]);
        expect(cafeRows[0].slug).toMatch(/^cafe-latte/);

        await cleanupUser(user.id);
    });

    it('rejects TOTP code replay within the same step window', async () => {
        totpMem.clear();
        const secret = speakeasy.generateSecret({ length: 20 }).base32;
        const token = speakeasy.totp({ secret, encoding: 'base32' });
        const userId = 900001 + Math.floor(Math.random() * 1000);
        expect(await verifyAndConsumeTotp({ secret, token, userId })).toBe(true);
        expect(await verifyAndConsumeTotp({ secret, token, userId })).toBe(false);
    });

    it('password reset clears account lockout', async () => {
        if (!dbReady) return;
        const user = await registerVerified('lockclr');
        const plantLock = driver === 'postgres'
            ? `UPDATE users SET failed_login_count = 10, locked_until = NOW() + INTERVAL '15 minutes' WHERE id = ?`
            : `UPDATE users SET failed_login_count = 10, locked_until = DATE_ADD(NOW(), INTERVAL 15 MINUTE) WHERE id = ?`;
        await db.execute(plantLock, [user.id]);

        const [before] = await db.execute(
            'SELECT locked_until, failed_login_count FROM users WHERE id = ?',
            [user.id]
        );
        expect(before[0].locked_until).toBeTruthy();
        expect(Number(before[0].failed_login_count)).toBe(10);

        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const plantSql = driver === 'postgres'
            ? `UPDATE users SET reset_token = ?, reset_token_expires = NOW() + INTERVAL '2 hours' WHERE id = ?`
            : `UPDATE users SET reset_token = ?, reset_token_expires = DATE_ADD(NOW(), INTERVAL 2 HOUR) WHERE id = ?`;
        await db.execute(plantSql, [tokenHash, user.id]);

        const nextPassword = 'LockClearedPass1!';
        const resetRes = await request(app)
            .post('/api/auth/reset-password')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ token: rawToken, password: nextPassword });
        expect(resetRes.status).toBe(200);

        const [rows] = await db.execute(
            'SELECT locked_until, failed_login_count, password FROM users WHERE id = ?',
            [user.id]
        );
        expect(rows[0].locked_until == null).toBe(true);
        expect(Number(rows[0].failed_login_count || 0)).toBe(0);
        expect(await bcrypt.compare(nextPassword, rows[0].password)).toBe(true);

        await cleanupUser(user.id);
    });

    it('post list version counter increments monotonically', async () => {
        const a = await getListVersion();
        await bumpListVersion();
        const b = await getListVersion();
        await bumpListVersion();
        const c = await getListVersion();
        expect(b).toBeGreaterThanOrEqual(a + 1);
        expect(c).toBeGreaterThanOrEqual(b + 1);
    });
});
