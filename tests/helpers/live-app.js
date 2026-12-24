/**
 * Accounts and requests for suites that run the real app against the test database.
 * Require this before anything else: it settles the environment server.js reads on load.
 */
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.EMAIL_HOST = '';
process.env.EMAIL_USER = '';
process.env.REDIS_URL = '';
process.env.BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

const bcrypt = require('bcryptjs');
const request = require('supertest');
const app = require('../../server');
const { startupSchemaPromise } = app;
const db = require('../../config/database');
const { resolveUserPermissions } = require('../../lib/permissions');

const PASSWORD = 'LiveSuitePass1!';
const created = { users: [], roles: [], posts: [] };
let passwordHash = null;
let seq = 0;

const unique = (prefix) => `${prefix}_${Date.now().toString(36)}${(seq++).toString(36)}`;

/** @param {{ permissions?: string[], superuser?: boolean }} [options] */
async function createUser(prefix, { permissions = [], superuser = false } = {}) {
    passwordHash = passwordHash || await bcrypt.hash(PASSWORD, 4);
    const username = unique(prefix).slice(0, 30);
    const email = `${username}@example.test`;
    const [result] = await db.execute(
        `INSERT INTO users (username, email, password, first_name, last_name, display_name, is_admin, is_verified, email_verified)
         VALUES (?, ?, ?, 'Live', 'Suite', ?, ?, 1, 1)`,
        [username, email, passwordHash, username, superuser ? 1 : 0]
    );
    const user = { id: Number(result.insertId), username, email, password: PASSWORD };
    created.users.push(user.id);
    if (superuser) {
        const [roles] = await db.execute("SELECT id FROM roles WHERE name = 'admin'");
        await db.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [user.id, roles[0].id]);
    }
    if (permissions.length) {
        user.roleId = await createRole(prefix, permissions);
        await db.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [user.id, user.roleId]);
    }
    return user;
}

async function permissionId(name) {
    const [rows] = await db.execute('SELECT id FROM permissions WHERE name = ?', [name]);
    if (!rows.length) throw new Error(`No such permission: ${name}`);
    return Number(rows[0].id);
}

async function createRole(prefix, permissions = []) {
    const [result] = await db.execute(
        'INSERT INTO roles (name, description) VALUES (?, ?)',
        [unique(`role_${prefix}`), 'test role']
    );
    const id = Number(result.insertId);
    created.roles.push(id);
    for (const name of permissions) {
        await db.execute(
            'INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
            [id, await permissionId(name)]
        );
    }
    return id;
}

async function createPost(authorId, overrides = {}) {
    const slug = unique('post').replace(/_/g, '-');
    const post = { title: slug, content: '<p>Original</p>', status: 'published', ...overrides };
    const [result] = await db.execute(
        `INSERT INTO posts (title, slug, content, excerpt, author_id, status, category, tags, published_at)
         VALUES (?, ?, ?, '', ?, ?, 'General', '[]', ?)`,
        [post.title, slug, post.content, authorId, post.status, post.status === 'published' ? new Date(Date.now() - 60000) : null]
    );
    created.posts.push(Number(result.insertId));
    return { id: Number(result.insertId), slug, ...post };
}

const cookiesOf = (res) => [].concat(res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');

function signIn(user, password = user.password) {
    return request(app)
        .post('/api/auth/login')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ email: user.email, password });
}

/** `call(method, url, body?)` sending `call.cookie`, which a test may replace. */
function callerWith(cookie) {
    const call = (method, url, body) => {
        const req = request(app)[method](url).set('Cookie', call.cookie).set('X-Requested-With', 'XMLHttpRequest');
        return body === undefined ? req : req.send(body);
    };
    call.cookie = cookie;
    return call;
}

/** Signs in and returns a caller for that session. */
async function sessionFor(user) {
    const res = await signIn(user);
    if (res.status !== 200) throw new Error(`Sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
    return callerWith(cookiesOf(res));
}

async function userRow(id) {
    const [rows] = await db.execute('SELECT * FROM users WHERE id = ?', [id]);
    return rows[0];
}

async function setSetting(key, value) {
    await db.execute('DELETE FROM site_settings WHERE `key` = ?', [key]);
    if (value !== null) await db.execute('INSERT INTO site_settings (`key`, value) VALUES (?, ?)', [key, value]);
}

async function getSetting(key) {
    const [rows] = await db.execute('SELECT value FROM site_settings WHERE `key` = ?', [key]);
    return rows.length ? rows[0].value : null;
}

async function cleanup() {
    const remove = async (sql, ids) => {
        for (const id of ids.splice(0)) await db.execute(sql, [id]).catch(() => {});
    };
    await remove('DELETE FROM posts WHERE id = ?', created.posts);
    await remove('DELETE FROM users WHERE id = ?', created.users);
    await remove('DELETE FROM roles WHERE id = ?', created.roles);
}

module.exports = {
    app, db, request, startupSchemaPromise, resolveUserPermissions, PASSWORD,
    createUser, createRole, createPost, permissionId, signIn, sessionFor, callerWith, cookiesOf,
    userRow, setSetting, getSetting, cleanup,
};
