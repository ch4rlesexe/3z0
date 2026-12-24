#!/usr/bin/env node
/**
 * Authenticated live checks using a short-lived JWT minted for an existing admin.
 * Does not print secrets. Requires running server + DB.
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { isPostgres } = require('../lib/db-dialect');

const INT_TYPE = isPostgres() ? 'INTEGER' : 'SIGNED';

const BASE = (process.env.SMOKE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const results = [];

function ok(name, cond, detail) {
    results.push({ name, pass: !!cond, detail: detail || '' });
    console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}`);
}

async function j(url, opts) {
    const res = await fetch(url, opts);
    const ct = res.headers.get('content-type') || '';
    let body = null;
    if (ct.includes('json')) {
        try { body = await res.json(); } catch (_) { body = null; }
    } else {
        try { body = await res.text(); } catch (_) { body = ''; }
    }
    return { res, body };
}

(async () => {
    const [admins] = await pool.execute(`
        SELECT u.id, u.username, u.email
        FROM users u
        WHERE COALESCE(CAST(u.is_admin AS ${INT_TYPE}), 0) != 0
        ORDER BY u.id
        LIMIT 1
    `);
    let admin = admins && admins[0];
    if (!admin) {
        const [rbac] = await pool.execute(`
            SELECT u.id, u.username, u.email
            FROM users u
            JOIN user_roles ur ON ur.user_id = u.id
            JOIN roles r ON r.id = ur.role_id
            WHERE r.name = 'admin'
            ORDER BY u.id
            LIMIT 1
        `);
        admin = rbac && rbac[0];
    }
    if (!admin) {
        console.error('No admin user found — skip authenticated smoke');
        await pool.end();
        process.exit(2);
    }

    let tv = 0;
    try {
        const [tvRows] = await pool.execute('SELECT token_version FROM users WHERE id = ?', [admin.id]);
        tv = Number(tvRows[0] && tvRows[0].token_version) || 0;
    } catch (_) { /* optional column */ }

    const token = jwt.sign(
        { id: admin.id, userId: admin.id, username: admin.username, tv },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '10m' }
    );
    const cookie = `authToken=${token}`;
    const hdr = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Cookie: cookie,
        Authorization: `Bearer ${token}`,
    };

    console.log(`Using admin id=${admin.id} username=${admin.username}`);

    let r = await j(`${BASE}/api/auth/me`, { headers: hdr });
    ok('GET /api/auth/me as admin', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/dashboard`, { headers: hdr });
    ok('GET /api/admin/dashboard', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/terminal/execute`, {
        method: 'POST',
        headers: hdr,
        body: JSON.stringify({ command: '/whoami' }),
    });
    ok(
        'POST terminal /whoami',
        r.res.status === 200 && (r.body.success === true || (r.body.message && String(r.body.message).includes(admin.username))),
        `status=${r.res.status} body=${JSON.stringify(r.body).slice(0, 200)}`
    );

    r = await j(`${BASE}/api/admin/terminal/execute`, {
        method: 'POST',
        headers: hdr,
        body: JSON.stringify({ command: '/notarealcommand' }),
    });
    const msg = String((r.body && (r.body.message || r.body.error)) || '');
    ok(
        'POST terminal unknown command denied',
        r.res.status === 200
            ? /unknown|unauthorized|not found|invalid/i.test(msg) || r.body.success === false
            : [400, 403].includes(r.res.status),
        `status=${r.res.status} msg=${msg.slice(0, 160)}`
    );

    r = await j(`${BASE}/api/admin/export/newsletter`, { headers: hdr });
    ok(
        'GET /api/admin/export/newsletter',
        [200, 403].includes(r.res.status),
        `status=${r.res.status} ctype=${r.res.headers.get('content-type')}`
    );

    r = await j(`${BASE}/api/posts?limit=3`, { headers: hdr });
    ok('GET /api/posts authenticated', r.res.status === 200, `status=${r.res.status}`);

    // SSRF guard via grammar-check if permission allows (may 403 without posts.create)
    r = await j(`${BASE}/api/posts/grammar-check`, {
        method: 'POST',
        headers: hdr,
        body: JSON.stringify({
            language: 'en-US',
            fields: [{ id: 'content', text: 'This is a simple sentence for grammar checking.' }],
        }),
    });
    ok(
        'POST grammar-check as admin',
        [200, 403, 429, 503].includes(r.res.status),
        `status=${r.res.status} msg=${r.body && r.body.message} results=${r.body && Array.isArray(r.body.results) ? r.body.results.length : 0}`
    );

    const failed = results.filter((x) => !x.pass);
    console.log(`\n==== AUTH SUMMARY: ${results.length - failed.length}/${results.length} passed ====`);
    await pool.end();
    if (failed.length) {
        failed.forEach((f) => console.log(` - ${f.name}: ${f.detail}`));
        process.exit(1);
    }
})().catch(async (e) => {
    console.error(e);
    try { await pool.end(); } catch (_) { /* ignore */ }
    process.exit(1);
});
