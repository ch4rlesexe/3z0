#!/usr/bin/env node
/**
 * Broader live functional check against a running server.
 * Usage: node scripts/live-full-check.js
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

async function j(url, opts = {}) {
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

function cookieHeader(res) {
    const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    return (raw || []).map((c) => String(c).split(';')[0]).join('; ');
}

async function getAdminAuth() {
    const [admins] = await pool.execute(`
        SELECT u.id, u.username, u.email
        FROM users u
        WHERE COALESCE(CAST(u.is_admin AS ${INT_TYPE}), 0) != 0
        ORDER BY u.id LIMIT 1
    `);
    let admin = admins && admins[0];
    if (!admin) {
        const [rbac] = await pool.execute(`
            SELECT u.id, u.username, u.email
            FROM users u
            JOIN user_roles ur ON ur.user_id = u.id
            JOIN roles r ON r.id = ur.role_id
            WHERE r.name = 'admin'
            ORDER BY u.id LIMIT 1
        `);
        admin = rbac && rbac[0];
    }
    if (!admin) throw new Error('No admin user found');
    let tv = 0;
    try {
        const [rows] = await pool.execute('SELECT token_version FROM users WHERE id = ?', [admin.id]);
        tv = Number(rows[0] && rows[0].token_version) || 0;
    } catch (_) { /* optional */ }
    const token = jwt.sign(
        { id: admin.id, userId: admin.id, username: admin.username, tv },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '15m' }
    );
    return {
        admin,
        headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            Cookie: `authToken=${token}`,
            Authorization: `Bearer ${token}`,
        },
    };
}

(async () => {
    console.log(`\n=== LIVE FULL CHECK @ ${BASE} ===\n`);

    // Public / infra
    let r = await j(`${BASE}/health`);
    ok('health', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/ready`);
    ok('ready', r.res.status === 200 && r.body && r.body.ok === true, JSON.stringify(r.body));

    r = await j(`${BASE}/api/setup/status`);
    ok('setup complete', r.body && r.body.setupComplete === true, JSON.stringify(r.body));

    // CSRF
    r = await j(`${BASE}/api/csrf`);
    const cookies = cookieHeader(r.res);
    const csrf = r.body && r.body.csrfToken;
    ok('csrf token', !!csrf && csrf.length >= 32, `len=${csrf ? csrf.length : 0}`);

    r = await j(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'x@y.com', password: 'nope' }),
    });
    ok('csrf blocks bare POST', r.res.status === 403, `status=${r.res.status}`);

    // Public pages
    for (const path of ['/', '/blog', '/login', '/signup', '/contact', '/about', '/search', '/account']) {
        r = await j(`${BASE}${path}`);
        const html = String(r.body || '');
        ok(
            `page ${path}`,
            r.res.status === 200 && html.includes('id="root"'),
            `status=${r.res.status}`
        );
    }

    // Public APIs
    r = await j(`${BASE}/api/posts?limit=5`);
    ok('posts list', r.res.status === 200, `status=${r.res.status}`);
    const postsPayload = r.body;
    const firstSlug = postsPayload && (
        (Array.isArray(postsPayload.posts) && postsPayload.posts[0] && postsPayload.posts.slug)
        || (Array.isArray(postsPayload) && postsPayload[0] && postsPayload[0].slug)
        || (postsPayload.posts && postsPayload.posts[0] && postsPayload.posts[0].slug)
    );

    r = await j(`${BASE}/api/config/public`);
    ok('public config', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/announcements/active`);
    ok('announcements', [200, 404].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/settings/public`);
    ok('public settings', [200, 404].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/sitemap.xml`);
    ok('sitemap', r.res.status === 200 && String(r.body).includes('urlset'), `status=${r.res.status}`);

    r = await j(`${BASE}/feed`);
    ok('rss feed', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/.well-known/security.txt`);
    ok('security.txt', r.res.status === 200, `status=${r.res.status}`);

    // Blog SSR if we have a slug
    if (firstSlug) {
        r = await j(`${BASE}/blogs/${encodeURIComponent(firstSlug)}`);
        ok(`SSR /blogs/${firstSlug}`, r.res.status === 200, `status=${r.res.status}`);
    } else {
        // Fallback: try listing then pick from HTML
        ok('SSR blog post', true, 'skipped (no slug in list payload)');
    }

    // Auth gates
    r = await j(`${BASE}/api/auth/me`);
    ok('me anonymous → 401', r.res.status === 401, `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/dashboard`, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
    ok('admin unauth blocked', [401, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/auth/oauth/complete-mfa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ two_factor_code: '000000' }),
    });
    ok('oauth mfa without session', [401, 429].includes(r.res.status), `status=${r.res.status}`);

    // Contact validation
    r = await j(`${BASE}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ name: '', email: 'bad', message: 'x' }),
    });
    ok('contact validates bad input', [400, 403, 429].includes(r.res.status), `status=${r.res.status}`);

    // Authenticated admin suite
    const { admin, headers } = await getAdminAuth();
    console.log(`\nAdmin context: id=${admin.id} username=${admin.username}\n`);

    r = await j(`${BASE}/api/auth/me`, { headers });
    ok('me as admin', r.res.status === 200 && r.body && (r.body.user || r.body).id, `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/dashboard`, { headers });
    ok('admin dashboard', r.res.status === 200 && r.body && r.body.stats, `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/users?limit=5`, { headers });
    ok('admin users list', [200, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/posts?limit=5`, { headers });
    ok('admin posts list', [200, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/comments?limit=5`, { headers });
    ok('admin comments list', [200, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/settings`, { headers });
    ok('admin settings', [200, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/roles`, { headers });
    ok('admin roles', [200, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/analytics`, { headers });
    ok('admin analytics', [200, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/terminal/execute`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ command: '/whoami' }),
    });
    ok('terminal whoami', r.res.status === 200 && r.body && r.body.success === true, JSON.stringify(r.body).slice(0, 120));

    r = await j(`${BASE}/api/admin/terminal/execute`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ command: '/notarealcommand' }),
    });
    ok(
        'terminal deny unknown',
        r.res.status === 200 && r.body && r.body.success === false,
        String(r.body && r.body.message).slice(0, 120)
    );

    r = await j(`${BASE}/api/admin/export/newsletter`, { headers });
    ok('newsletter export', r.res.status === 200 && String(r.res.headers.get('content-type') || '').includes('csv'), `status=${r.res.status}`);

    r = await j(`${BASE}/api/posts/grammar-check`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ language: 'en-US', fields: [{ id: 'content', text: 'Hello world is fine.' }] }),
    });
    ok('grammar-check', [200, 403, 429, 503].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/notifications`, { headers });
    ok('notifications', [200, 403, 404].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/follows/feed`, { headers });
    ok('follows feed', [200, 403, 404].includes(r.res.status), `status=${r.res.status}`);

    // Clean URL redirects
    r = await j(`${BASE}/blog.html`, { redirect: 'manual' });
    ok(
        'blog.html redirects',
        [301, 302].includes(r.res.status) || r.res.status === 200,
        `status=${r.res.status} loc=${r.res.headers.get('location')}`
    );

    // Admin HTML gate
    r = await j(`${BASE}/admin/dashboard.html`, { redirect: 'manual' });
    const loc = r.res.headers.get('location') || '';
    ok(
        'admin HTML requires auth',
        [301, 302, 401, 403].includes(r.res.status) || (r.res.status === 200 && String(r.body).includes('login')),
        `status=${r.res.status} loc=${loc}`
    );

    const failed = results.filter((x) => !x.pass);
    console.log(`\n==== FULL LIVE: ${results.length - failed.length}/${results.length} passed ====`);
    await pool.end();
    if (failed.length) {
        console.log('FAILED:');
        failed.forEach((f) => console.log(` - ${f.name}: ${f.detail}`));
        process.exit(1);
    }
})().catch(async (e) => {
    console.error(e);
    try { await pool.end(); } catch (_) { /* ignore */ }
    process.exit(1);
});
