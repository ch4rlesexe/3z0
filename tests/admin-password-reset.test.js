/**
 * 3Z0-25: Admin panel password reset must update the hash and honor strength policy.
 */
const request = require('supertest');
const bcrypt = require('bcryptjs');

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

async function grantUsersManage(userId) {
    const [roles] = await db.execute(
        `SELECT r.id FROM roles r
         JOIN role_permissions rp ON rp.role_id = r.id
         JOIN permissions p ON p.id = rp.permission_id
         WHERE p.name = 'users.manage'
         LIMIT 1`
    );
    if (!roles.length) {
        const [adminRoles] = await db.execute(
            `SELECT id FROM roles WHERE name IN ('admin', 'Administrator', 'Admin') LIMIT 1`
        );
        if (adminRoles.length) {
            await db.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, adminRoles[0].id]);
            return;
        }
        throw new Error('No role with users.manage found');
    }
    await db.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, roles[0].id]);
}

describe('Admin password reset (3Z0-25)', () => {
    const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const adminUser = `adm_pw_${testId}`.slice(0, 30);
    const adminEmail = `adm-pw-${testId}@example.test`;
    const targetUser = `tgt_pw_${testId}`.slice(0, 30);
    const targetEmail = `tgt-pw-${testId}@example.test`;
    const oldPassword = 'OldPassword1!';
    let adminId = null;
    let targetId = null;
    let adminCookie = null;

    beforeAll(async () => {
        if (!dbReady) return;

        for (const u of [
            { username: adminUser, email: adminEmail },
            { username: targetUser, email: targetEmail },
        ]) {
            await request(app)
                .post('/api/auth/register')
                .set('X-Requested-With', 'XMLHttpRequest')
                .send({
                    username: u.username,
                    email: u.email,
                    password: oldPassword,
                    first_name: 'Pw',
                    last_name: 'Test',
                    terms: true,
                });
            await db.execute(
                'UPDATE users SET is_verified = 1, email_verified = 1 WHERE email = ?',
                [u.email]
            );
        }

        const [adminRows] = await db.execute('SELECT id FROM users WHERE email = ?', [adminEmail]);
        const [targetRows] = await db.execute('SELECT id FROM users WHERE email = ?', [targetEmail]);
        adminId = adminRows[0]?.id;
        targetId = targetRows[0]?.id;
        await grantUsersManage(adminId);

        const loginRes = await request(app)
            .post('/api/auth/login')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ email: adminEmail, password: oldPassword });
        expect(loginRes.status).toBe(200);
        const setCookie = loginRes.headers['set-cookie'];
        adminCookie = Array.isArray(setCookie)
            ? setCookie.map((c) => c.split(';')[0]).join('; ')
            : null;
    });

    afterAll(async () => {
        if (!dbReady) return;
        try {
            if (adminId) await db.execute('DELETE FROM user_roles WHERE user_id = ?', [adminId]);
            if (adminId) await db.execute('DELETE FROM users WHERE id = ?', [adminId]);
            if (targetId) await db.execute('DELETE FROM users WHERE id = ?', [targetId]);
        } catch (_) { /* noop */ }
    });

    it('rejects weak passwords', async () => {
        if (!dbReady || !adminCookie || !targetId) return;
        const res = await request(app)
            .post(`/api/admin/users/${targetId}/reset-password`)
            .set('Cookie', adminCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ new_password: 'weak' });
        expect(res.status).toBe(400);
    });

    it('updates password hash so the new password works', async () => {
        if (!dbReady || !adminCookie || !targetId) return;
        const newPassword = 'BrandNewPass9!';

        const res = await request(app)
            .post(`/api/admin/users/${targetId}/reset-password`)
            .set('Cookie', adminCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ new_password: newPassword });
        expect(res.status).toBe(200);

        const [rows] = await db.execute('SELECT password FROM users WHERE id = ?', [targetId]);
        expect(await bcrypt.compare(newPassword, rows[0].password)).toBe(true);
        expect(await bcrypt.compare(oldPassword, rows[0].password)).toBe(false);

        const loginRes = await request(app)
            .post('/api/auth/login')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ email: targetEmail, password: newPassword });
        expect(loginRes.status).toBe(200);
    });
});
