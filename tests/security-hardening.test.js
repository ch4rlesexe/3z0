/**
 * Regression coverage for the security hardening batch:
 * reset-password bridge, moderation hide persistence, staff disable→archived,
 * reactivation tv binding, JSON-LD escaping.
 */
const request = require('supertest');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { safeJsonForHtml } = require('../lib/safe-json-html');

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

function cookieHeader(setCookie) {
    if (!setCookie) return null;
    const arr = Array.isArray(setCookie) ? setCookie : [setCookie];
    return arr.map((c) => String(c).split(';')[0]).join('; ');
}

async function registerVerified(prefix) {
    const testId = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const username = `${prefix}_${testId}`.slice(0, 30);
    const email = `${prefix}-${testId}@example.test`;
    const password = 'TestPassword1!';
    await request(app)
        .post('/api/auth/register')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ username, email, password, first_name: 'Sec', last_name: 'Test', terms: true });
    await db.execute(
        'UPDATE users SET is_verified = 1, email_verified = 1 WHERE email = ?',
        [email]
    );
    const [rows] = await db.execute('SELECT id FROM users WHERE email = ?', [email]);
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

async function grantAdminRole(userId) {
    const [roles] = await db.execute(
        `SELECT id FROM roles WHERE name IN ('admin', 'Administrator', 'Admin') LIMIT 1`
    );
    if (!roles.length) throw new Error('admin role missing');
    await db.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, roles[0].id]);
    await db.execute('UPDATE users SET is_admin = 1 WHERE id = ?', [userId]);
}

describe('Security hardening regressions', () => {
    it('reset-password bridge redirects hex tokens and rejects XSS payloads', async () => {
        const good = crypto.randomBytes(32).toString('hex');
        const ok = await request(app).get(`/auth/reset-password/${good}`).redirects(0);
        expect(ok.status).toBe(302);
        expect(ok.headers.location).toBe(`/reset-password?token=${encodeURIComponent(good)}`);
        expect(ok.text || '').not.toMatch(/<script/i);

        const bad = await request(app)
            .get('/auth/reset-password/%3Cscript%3Ealert(1)%3C%2Fscript%3E')
            .redirects(0);
        expect(bad.status).toBe(302);
        expect(bad.headers.location).toBe('/reset-password');
        expect(bad.headers.location).not.toMatch(/script/i);
    });

    it('comment edits do not un-hide moderator-hidden comments', async () => {
        if (!dbReady) return;
        const user = await registerVerified('cmt');
        const cookies = await login(user.email, user.password);

        const [posts] = await db.execute(
            `SELECT id FROM posts WHERE status = 'published' ORDER BY id DESC LIMIT 1`
        );
        if (!posts.length) {
            await db.execute('DELETE FROM users WHERE id = ?', [user.id]);
            return;
        }
        const postId = posts[0].id;

        const [ins] = await db.execute(
            `INSERT INTO comments (post_id, user_id, content, is_approved, is_hidden)
             VALUES (?, ?, ?, 0, 1)`,
            [postId, user.id, 'Originally hidden by staff']
        );
        const commentId = ins.insertId || (await db.execute(
            'SELECT id FROM comments WHERE post_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1',
            [postId, user.id]
        )).then(([r]) => r[0].id);

        const res = await request(app)
            .put(`/api/comments/${commentId}`)
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ content: 'Clean rewritten comment text' });
        expect(res.status).toBe(200);
        expect(res.body.isHidden).toBe(true);

        const [rows] = await db.execute(
            'SELECT is_hidden, is_approved FROM comments WHERE id = ?',
            [commentId]
        );
        expect(Number(rows[0].is_hidden)).toBe(1);
        expect(Number(rows[0].is_approved)).toBe(0);

        await db.execute('DELETE FROM comments WHERE id = ?', [commentId]);
        await db.execute('DELETE FROM users WHERE id = ?', [user.id]);
    });

    it('wall message edits keep prior moderator hide', async () => {
        if (!dbReady) return;
        const user = await registerVerified('wall');
        const cookies = await login(user.email, user.password);

        const [ins] = await db.execute(
            `INSERT INTO wall_messages (user_id, author_id, message, is_hidden)
             VALUES (?, ?, ?, 1)`,
            [user.id, user.id, 'Staff-hidden wall note']
        );
        let messageId = ins.insertId;
        if (!messageId) {
            const [r] = await db.execute(
                'SELECT id FROM wall_messages WHERE user_id = ? AND author_id = ? ORDER BY id DESC LIMIT 1',
                [user.id, user.id]
            );
            messageId = r[0].id;
        }

        const res = await request(app)
            .put(`/api/users/${user.username}/wall/${messageId}`)
            .set('Cookie', cookies)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ content: 'Totally clean wall rewrite' });
        expect(res.status).toBe(200);
        expect(res.body.isHidden).toBe(true);

        const [rows] = await db.execute('SELECT is_hidden FROM wall_messages WHERE id = ?', [messageId]);
        expect(Number(rows[0].is_hidden)).toBe(1);

        await db.execute('DELETE FROM wall_messages WHERE id = ?', [messageId]);
        await db.execute('DELETE FROM users WHERE id = ?', [user.id]);
    });

    it('admin disable archives post so author cannot republish', async () => {
        if (!dbReady) return;
        const author = await registerVerified('auth');
        const admin = await registerVerified('adm');
        await grantAdminRole(admin.id);

        const [contrib] = await db.execute(
            `SELECT id FROM roles WHERE name IN ('contributor', 'Contributor') LIMIT 1`
        );
        if (contrib.length) {
            await db.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [
                author.id,
                contrib[0].id,
            ]);
        }

        const slug = `sec-disable-${Date.now()}`;
        const [postIns] = await db.execute(
            `INSERT INTO posts (title, slug, content, excerpt, author_id, status, category, published_at)
             VALUES (?, ?, ?, ?, ?, 'published', 'Technology', NOW())`,
            ['Disable me', slug, '{"ops":[{"insert":"hello\\n"}]}', 'excerpt', author.id]
        );
        let postId = postIns.insertId;
        if (!postId) {
            const [r] = await db.execute('SELECT id FROM posts WHERE slug = ?', [slug]);
            postId = r[0].id;
        }

        const adminCookie = await login(admin.email, admin.password);
        const authorCookie = await login(author.email, author.password);

        const selfArchive = await request(app)
            .patch(`/api/posts/${postId}/archive`)
            .set('Cookie', authorCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ archived: true });
        expect(selfArchive.status).toBe(200);
        const selfUnarchive = await request(app)
            .patch(`/api/posts/${postId}/archive`)
            .set('Cookie', authorCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ archived: false });
        expect(selfUnarchive.status).toBe(200);
        await db.execute(
            `UPDATE posts SET status = 'published', staff_disabled = 0 WHERE id = ?`,
            [postId]
        );

        const disableRes = await request(app)
            .patch(`/api/posts/${postId}/disable`)
            .set('Cookie', adminCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ disabled: true });
        expect(disableRes.status).toBe(200);

        const [statusRows] = await db.execute('SELECT status, staff_disabled FROM posts WHERE id = ?', [postId]);
        expect(statusRows[0].status).toBe('archived');
        expect(Number(statusRows[0].staff_disabled)).toBe(1);

        const republish = await request(app)
            .put(`/api/posts/${postId}/author`)
            .set('Cookie', authorCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .field('title', 'Disable me')
            .field('content', '{"ops":[{"insert":"hello\\n"}]}')
            .field('excerpt', 'excerpt')
            .field('category', 'Technology')
            .field('status', 'published');
        expect(republish.status).toBe(403);

        const unarchive = await request(app)
            .patch(`/api/posts/${postId}/archive`)
            .set('Cookie', authorCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ archived: false });
        expect(unarchive.status).toBe(403);

        await db.execute(
            `INSERT INTO post_revisions
                (post_id, editor_id, revision_number, title, slug, content, excerpt, status, category, tags, event_type)
             VALUES (?, ?, 1, ?, ?, ?, ?, 'published', 'Technology', '[]', 'edit')`,
            [postId, author.id, 'Disable me', slug, '{"ops":[{"insert":"hello\\n"}]}', 'excerpt']
        );
        const [revRows] = await db.execute(
            'SELECT id FROM post_revisions WHERE post_id = ? AND revision_number = 1',
            [postId]
        );
        const restore = await request(app)
            .post(`/api/posts/${postId}/revisions/${revRows[0].id}/restore`)
            .set('Cookie', authorCookie)
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({});
        expect(restore.status).toBe(403);

        const [still] = await db.execute(
            'SELECT status, staff_disabled FROM posts WHERE id = ?',
            [postId]
        );
        expect(still[0].status).toBe('archived');
        expect(Number(still[0].staff_disabled)).toBe(1);

        await db.execute('DELETE FROM posts WHERE id = ?', [postId]);
        await db.execute('DELETE FROM user_roles WHERE user_id IN (?, ?)', [author.id, admin.id]);
        await db.execute('DELETE FROM users WHERE id IN (?, ?)', [author.id, admin.id]);
    });

    it('reactivation rejects tokens with stale tv', async () => {
        if (!dbReady) return;
        const user = await registerVerified('rea');
        await db.execute(
            `UPDATE users SET is_deactivated = 1, account_status = 'deactivated',
                token_version = COALESCE(token_version, 0) + 5 WHERE id = ?`,
            [user.id]
        );
        const [rows] = await db.execute(
            'SELECT COALESCE(token_version, 0) AS tv FROM users WHERE id = ?',
            [user.id]
        );
        const tv = Number(rows[0].tv);

        const stale = jwt.sign(
            { id: user.id, action: 'reactivate', tv: tv - 1 },
            process.env.JWT_SECRET,
            { algorithm: 'HS256', expiresIn: '1h' }
        );
        const staleRes = await request(app)
            .post('/api/auth/reactivate')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ token: stale });
        expect(staleRes.status).toBe(400);

        const good = jwt.sign(
            { id: user.id, action: 'reactivate', tv },
            process.env.JWT_SECRET,
            { algorithm: 'HS256', expiresIn: '1h' }
        );
        const goodRes = await request(app)
            .post('/api/auth/reactivate')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ token: good });
        expect(goodRes.status).toBe(200);

        const reuse = await request(app)
            .post('/api/auth/reactivate')
            .set('X-Requested-With', 'XMLHttpRequest')
            .send({ token: good });
        expect(reuse.status).toBe(400);

        await db.execute('DELETE FROM users WHERE id = ?', [user.id]);
    });

    it('safeJsonForHtml keeps JSON parseable while blocking script breakout', () => {
        const payload = {
            headline: '</script><script>alert(1)</script>',
            description: 'A & B < C > D',
        };
        const embedded = safeJsonForHtml(payload);
        expect(embedded).not.toMatch(/<\/script>/i);
        expect(JSON.parse(embedded)).toEqual(payload);
    });
});
