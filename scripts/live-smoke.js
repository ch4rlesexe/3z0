#!/usr/bin/env node
/**
 * Live HTTP smoke against a running server (default http://127.0.0.1:3000).
 * Usage: node scripts/live-smoke.js
 * Optional: SMOKE_URL=http://127.0.0.1:3000
 */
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

function cookieHeader(res) {
    const raw = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [];
    return (raw || []).map((c) => String(c).split(';')[0]).join('; ');
}

(async () => {
    let r;

    r = await j(`${BASE}/health`);
    ok('GET /health', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/ready`);
    ok('GET /ready', [200, 503].includes(r.res.status), `status=${r.res.status} body=${JSON.stringify(r.body)}`);

    r = await j(`${BASE}/api/health`);
    ok('GET /api/health', [200, 503].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/csrf`, { headers: { Accept: 'application/json' } });
    const cookies = cookieHeader(r.res);
    ok(
        'GET /api/csrf',
        r.res.status === 200 && r.body && r.body.csrfToken,
        `status=${r.res.status} tokenLen=${r.body && r.body.csrfToken ? r.body.csrfToken.length : 0}`
    );
    const csrf = r.body && r.body.csrfToken;

    r = await j(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'x@y.com', password: 'nope' }),
    });
    ok('POST login rejects without CSRF/XRW', r.res.status === 403, `status=${r.res.status}`);

    r = await j(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'WrongPass1!' }),
    });
    ok(
        'POST login with XRW reaches handler',
        [400, 401, 429].includes(r.res.status),
        `status=${r.res.status} msg=${r.body && r.body.message}`
    );

    r = await j(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf || '',
            Cookie: cookies,
        },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'WrongPass1!' }),
    });
    ok(
        'POST login with CSRF token reaches handler',
        [400, 401, 429].includes(r.res.status),
        `status=${r.res.status}`
    );

    r = await j(`${BASE}/api/setup/status`);
    ok(
        'GET /api/setup/status',
        r.res.status === 200 && typeof (r.body && r.body.setupComplete) === 'boolean',
        JSON.stringify(r.body)
    );
    const setupDone = !!(r.body && r.body.setupComplete);

    r = await j(`${BASE}/login`);
    const html = String(r.body || '');
    ok(
        'GET /login injects CSRF',
        r.res.status === 200 && html.includes('csrf-token') && html.includes('/js/csrf.js'),
        `status=${r.res.status}`
    );

    r = await j(`${BASE}/blog`);
    ok('GET /blog', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/`);
    ok('GET /', [200, 302, 503].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/posts?limit=5`);
    ok('GET /api/posts', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/config/public`);
    ok('GET /api/config/public', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/announcements/active`);
    ok('GET /api/announcements/active', [200, 404].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/auth/oauth/complete-mfa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ two_factor_code: '000000' }),
    });
    ok(
        'POST oauth/complete-mfa without pending → 401',
        [401, 429].includes(r.res.status),
        `status=${r.res.status} msg=${r.body && r.body.message}`
    );

    r = await j(`${BASE}/api/posts/grammar-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ text: 'Hello world' }),
    });
    ok('POST grammar-check unauth blocked', [401, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/dashboard`, {
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    ok('GET admin dashboard unauth blocked', [401, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/terminal/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ command: '/ban someone reason' }),
    });
    ok('POST terminal unauth blocked', [401, 403].includes(r.res.status), `status=${r.res.status}`);

    const u = `livetest_${Date.now().toString(36)}`;
    r = await j(`${BASE}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({
            username: u,
            email: `${u}@example.com`,
            password: 'LiveTestPass1!',
            first_name: 'Live',
            last_name: 'Test',
            terms: true,
        }),
    });
    ok(
        'POST register reaches handler',
        [201, 400, 403, 429, 503].includes(r.res.status),
        `status=${r.res.status} msg=${r.body && r.body.message} setupDone=${setupDone}`
    );

    r = await j(`${BASE}/sitemap.xml`);
    ok('GET /sitemap.xml', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/feed`);
    ok('GET /feed', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/.well-known/security.txt`);
    ok('GET security.txt', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ name: '', email: 'bad', message: 'x' }),
    });
    ok('POST contact validation', [400, 403, 429].includes(r.res.status), `status=${r.res.status}`);

    // Authenticated flow if we can find/create a user via DB is out of scope here;
    // verify /me without cookie is unauthorized-ish (200 guest or 401).
    r = await j(`${BASE}/api/auth/me`, { credentials: 'omit' });
    ok(
        'GET /api/auth/me anonymous',
        [200, 401].includes(r.res.status),
        `status=${r.res.status}`
    );

    const failed = results.filter((x) => !x.pass);
    console.log(`\n==== SUMMARY: ${results.length - failed.length}/${results.length} passed ====`);
    if (failed.length) {
        console.log('FAILED:');
        failed.forEach((f) => console.log(` - ${f.name}: ${f.detail}`));
        process.exit(1);
    }
})().catch((e) => {
    console.error(e);
    process.exit(1);
});
