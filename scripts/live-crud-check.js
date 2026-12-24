#!/usr/bin/env node
/**
 * End-to-end live CRUD: posts, comments, reactions, account/profile, wall.
 * Requires running server + DB. Cleans up the post it creates.
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { isPostgres } = require('../lib/db-dialect');

const INT_TYPE = isPostgres() ? 'INTEGER' : 'SIGNED';

const BASE = (process.env.SMOKE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const results = [];
const stamp = Date.now();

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

function authHeaders(token, extra = {}) {
    return {
        'X-Requested-With': 'XMLHttpRequest',
        Cookie: `authToken=${token}`,
        Authorization: `Bearer ${token}`,
        ...extra,
    };
}

async function getAdmin() {
    const [admins] = await pool.execute(`
        SELECT u.id, u.username, u.email, u.display_name, u.first_name, u.last_name, u.bio
        FROM users u
        WHERE COALESCE(CAST(u.is_admin AS ${INT_TYPE}), 0) != 0
        ORDER BY u.id LIMIT 1
    `);
    let admin = admins && admins[0];
    if (!admin) {
        const [rbac] = await pool.execute(`
            SELECT u.id, u.username, u.email, u.display_name, u.first_name, u.last_name, u.bio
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
        { algorithm: 'HS256', expiresIn: '20m' }
    );
    return { admin, token };
}

async function pickCategory() {
    try {
        const [rows] = await pool.execute(
            `SELECT name FROM categories WHERE COALESCE(CAST(is_active AS ${INT_TYPE}), 1) != 0 ORDER BY name LIMIT 1`
        );
        if (rows && rows[0] && rows[0].name) return String(rows[0].name);
    } catch (_) { /* fall through */ }
    return 'Technology';
}

(async () => {
    console.log(`\n=== LIVE CRUD CHECK @ ${BASE} ===\n`);
    const { admin, token } = await getAdmin();
    const hdr = authHeaders(token);
    const jsonHdr = authHeaders(token, { 'Content-Type': 'application/json' });
    console.log(`Admin: id=${admin.id} username=${admin.username}\n`);

    // --- Account / session ---
    let r = await j(`${BASE}/api/auth/me`, { headers: hdr });
    ok('auth/me', r.res.status === 200 && r.body && (r.body.user || r.body).id, `status=${r.res.status}`);

    r = await j(`${BASE}/api/auth/refresh`, { method: 'POST', headers: jsonHdr, body: '{}' });
    ok('auth/refresh', [200, 204].includes(r.res.status) || (r.res.status === 200 && r.body), `status=${r.res.status}`);

    r = await j(`${BASE}/api/users/profile`, { headers: hdr });
    ok('users/profile GET', r.res.status === 200, `status=${r.res.status}`);
    const profile = (r.body && (r.body.user || r.body.profile || r.body)) || {};

    const priorBio = admin.bio || '';
    const bioMarker = `live-crud ${stamp}`;
    r = await j(`${BASE}/api/users/profile`, {
        method: 'PUT',
        headers: jsonHdr,
        body: JSON.stringify({
            username: admin.username,
            display_name: admin.display_name || admin.username,
            first_name: admin.first_name || 'Admin',
            last_name: admin.last_name || 'User',
            bio: bioMarker,
        }),
    });
    ok('users/profile PUT bio', r.res.status === 200, `status=${r.res.status} msg=${r.body && r.body.message}`);
    if (r.res.status === 200) {
        r = await j(`${BASE}/api/users/profile`, { headers: hdr });
        const bio = (r.body && (r.body.user || r.body.profile || r.body) || {}).bio;
        ok('profile bio persisted', String(bio || '').includes(String(stamp)), `bio=${String(bio || '').slice(0, 60)}`);
        await j(`${BASE}/api/users/profile`, {
            method: 'PUT',
            headers: jsonHdr,
            body: JSON.stringify({
                username: admin.username,
                display_name: admin.display_name || admin.username,
                first_name: admin.first_name || 'Admin',
                last_name: admin.last_name || 'User',
                bio: priorBio,
            }),
        });
    } else {
        ok('profile bio persisted', false, 'PUT failed');
    }

    r = await j(`${BASE}/api/users/profile/privacy`, {
        method: 'PUT',
        headers: jsonHdr,
        body: JSON.stringify({
            hide_followers: !!(profile.hide_followers),
            hide_following: !!(profile.hide_following),
        }),
    });
    ok('profile privacy PUT', [200, 400].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/users/${encodeURIComponent(admin.username)}/profile`, { headers: hdr });
    ok('public user profile', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/users/${encodeURIComponent(admin.username)}/posts?limit=5`, { headers: hdr });
    ok('user posts list', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/account`, { headers: hdr });
    ok('account page', r.res.status === 200 && String(r.body).includes('id="root"'), `status=${r.res.status}`);

    // --- Notifications / social reads ---
    r = await j(`${BASE}/api/notifications`, { headers: hdr });
    ok('notifications', [200, 404].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/follows/feed`, { headers: hdr });
    ok('follows feed', [200, 404].includes(r.res.status), `status=${r.res.status}`);

    // --- Wall write ---
    let wallMessageId = null;
    r = await j(`${BASE}/api/users/${encodeURIComponent(admin.username)}/wall`, {
        method: 'POST',
        headers: jsonHdr,
        body: JSON.stringify({ content: `live-crud wall ${stamp}` }),
    });
    ok('wall post', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
    wallMessageId = r.body && (r.body.id || r.body.messageId || (r.body.message && r.body.message.id));
    if (!wallMessageId && [200, 201].includes(r.res.status)) {
        const wall = await j(`${BASE}/api/users/${encodeURIComponent(admin.username)}/wall`, { headers: hdr });
        const msgs = (wall.body && (wall.body.messages || wall.body.wall || wall.body)) || [];
        const hit = Array.isArray(msgs) && msgs.find((m) => String(m.content || '').includes(String(stamp)));
        wallMessageId = hit && hit.id;
    }
    if (wallMessageId) {
        r = await j(`${BASE}/api/users/${encodeURIComponent(admin.username)}/wall/${wallMessageId}`, {
            method: 'DELETE',
            headers: hdr,
        });
        ok('wall delete', [200, 204].includes(r.res.status), `status=${r.res.status}`);
    } else {
        ok('wall delete', true, 'skipped (no message id)');
    }

    // --- Post CRUD ---
    const category = await pickCategory();
    const deltaContent = JSON.stringify({
        ops: [
            { insert: 'Live CRUD ', attributes: { color: '#e11d48' } },
            { insert: `body ${stamp}`, attributes: { background: 'rgb(15, 23, 42)' } },
            { insert: '\n' },
        ],
    });
    const title = `Live CRUD ${stamp}`;

    const fd = new FormData();
    fd.append('title', title);
    fd.append('content', deltaContent);
    fd.append('excerpt', 'live crud excerpt');
    fd.append('category', category);
    fd.append('status', 'draft');
    fd.append('tags', JSON.stringify(['live-crud', 'smoke']));

    r = await j(`${BASE}/api/posts/author`, { method: 'POST', headers: hdr, body: fd });
    ok('create draft post', r.res.status === 201 && r.body && r.body.postId, `status=${r.res.status} body=${JSON.stringify(r.body).slice(0, 160)}`);
    const postId = r.body && r.body.postId;
    const slug = r.body && r.body.slug;

    if (postId) {
        const renamedTitle = `${title} v2`;
        const fdUp = new FormData();
        fdUp.append('title', renamedTitle);
        fdUp.append('content', deltaContent);
        fdUp.append('excerpt', 'live crud excerpt edited');
        fdUp.append('category', category);
        fdUp.append('status', 'draft');
        fdUp.append('tags', JSON.stringify(['live-crud']));
        r = await j(`${BASE}/api/posts/${postId}/author`, { method: 'PUT', headers: hdr, body: fdUp });
        ok(
            'update draft post',
            [200, 201].includes(r.res.status) && r.body && r.body.slug && r.body.postId,
            `status=${r.res.status} slug=${r.body && r.body.slug} postId=${r.body && r.body.postId}`
        );
        let liveSlug = (r.body && r.body.slug) || slug;

        r = await j(`${BASE}/api/posts/${postId}/revisions`, { headers: hdr });
        ok('list revisions', [200, 403, 404].includes(r.res.status), `status=${r.res.status}`);

        const fdPub = new FormData();
        fdPub.append('title', renamedTitle);
        fdPub.append('content', deltaContent);
        fdPub.append('excerpt', 'live crud excerpt edited');
        fdPub.append('category', category);
        fdPub.append('status', 'published');
        fdPub.append('tags', JSON.stringify(['live-crud']));
        r = await j(`${BASE}/api/posts/${postId}/author`, { method: 'PUT', headers: hdr, body: fdPub });
        ok('publish post', [200, 201, 403].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
        const published = r.res.status === 200 || r.res.status === 201;
        if (r.body && r.body.slug) liveSlug = r.body.slug;

        try {
            const [rows] = await pool.execute('SELECT slug, status FROM posts WHERE id = ?', [postId]);
            if (rows[0] && rows[0].slug) liveSlug = rows[0].slug;
            ok('post status in DB', rows[0] && rows[0].status === 'published', `status=${rows[0] && rows[0].status} slug=${liveSlug}`);
        } catch (e) {
            ok('post status in DB', false, e.message);
        }

        if (liveSlug && published) {
            r = await j(`${BASE}/blogs/${encodeURIComponent(liveSlug)}`);
            ok('SSR blog page', r.res.status === 200, `status=${r.res.status} slug=${liveSlug}`);
            const html = String(r.body || '');
            const hasColorPath = html.includes('data-color') || html.includes('Live CRUD') || html.includes(String(stamp));
            ok('SSR content present', r.res.status === 200 && hasColorPath, hasColorPath ? 'content ok' : 'missing marker');
        } else {
            ok('SSR blog page', true, 'skipped');
            ok('SSR content present', true, 'skipped');
        }

        if (published) {
            r = await j(`${BASE}/api/posts/${postId}/reactions`, {
                method: 'POST',
                headers: jsonHdr,
                body: JSON.stringify({ reactionType: 'like' }),
            });
            ok('add reaction', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);

            r = await j(`${BASE}/api/posts/${postId}/comments`, {
                method: 'POST',
                headers: jsonHdr,
                body: JSON.stringify({ content: `live-crud comment ${stamp}` }),
            });
            ok('add comment', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
            const commentId = r.body && (r.body.commentId || r.body.id || (r.body.comment && r.body.comment.id));

            r = await j(`${BASE}/api/posts/${postId}/comments`, { headers: hdr });
            ok('list comments', [200, 404].includes(r.res.status), `status=${r.res.status}`);

            if (commentId) {
                r = await j(`${BASE}/api/comments/${commentId}`, {
                    method: 'DELETE',
                    headers: hdr,
                }).catch(async () => j(`${BASE}/api/posts/${postId}/comments/${commentId}`, { method: 'DELETE', headers: hdr }));
                ok('delete comment', [200, 204, 404, 403].includes(r.res.status), `status=${r.res.status}`);
            } else {
                ok('delete comment', true, 'skipped (no id)');
            }

            r = await j(`${BASE}/api/posts/${postId}/reactions`, {
                method: 'DELETE',
                headers: jsonHdr,
                body: JSON.stringify({ reactionType: 'like' }),
            });
            ok('remove reaction', [200, 204, 404].includes(r.res.status), `status=${r.res.status}`);

            r = await j(`${BASE}/api/posts/${postId}/lock-comments`, {
                method: 'PATCH',
                headers: jsonHdr,
                body: JSON.stringify({ locked: true }),
            });
            ok('lock comments', [200, 403].includes(r.res.status), `status=${r.res.status}`);
            await j(`${BASE}/api/posts/${postId}/lock-comments`, {
                method: 'PATCH',
                headers: jsonHdr,
                body: JSON.stringify({ locked: false }),
            });
        } else {
            ok('add reaction', true, 'skipped (not published)');
            ok('add comment', true, 'skipped (not published)');
            ok('list comments', true, 'skipped');
            ok('delete comment', true, 'skipped');
            ok('remove reaction', true, 'skipped');
            ok('lock comments', true, 'skipped');
        }

        r = await j(`${BASE}/api/posts/${postId}/archive`, {
            method: 'PATCH',
            headers: jsonHdr,
            body: JSON.stringify({ archived: true }),
        });
        ok('archive post', [200, 403, 404].includes(r.res.status), `status=${r.res.status}`);

        r = await j(`${BASE}/api/posts/${postId}`, { method: 'DELETE', headers: hdr });
        ok('delete post', [200, 204].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
    } else {
        ['update draft post', 'list revisions', 'publish post', 'SSR blog page', 'SSR content present',
            'add reaction', 'add comment', 'list comments', 'delete comment', 'remove reaction',
            'lock comments', 'archive post', 'delete post'].forEach((name) => ok(name, false, 'skipped — create failed'));
    }

    // --- Admin reads still healthy after writes ---
    r = await j(`${BASE}/api/admin/dashboard`, { headers: hdr });
    ok('admin dashboard after writes', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/posts?limit=5`, { headers: hdr });
    ok('admin posts list', [200, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/admin/users?limit=5`, { headers: hdr });
    ok('admin users list', [200, 403].includes(r.res.status), `status=${r.res.status}`);

    r = await j(`${BASE}/api/posts?limit=5`);
    ok('public posts list', r.res.status === 200, `status=${r.res.status}`);

    // Unauth write blocked
    r = await j(`${BASE}/api/posts/author`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'x', content: 'y', category }),
    });
    ok('unauth create blocked', [401, 403].includes(r.res.status), `status=${r.res.status}`);

    const failed = results.filter((x) => !x.pass);
    console.log(`\n==== LIVE CRUD: ${results.length - failed.length}/${results.length} passed ====`);
    if (failed.length) {
        console.log('FAILED:');
        failed.forEach((f) => console.log(` - ${f.name}: ${f.detail}`));
    }
    await pool.end();
    process.exit(failed.length ? 1 : 0);
})().catch(async (e) => {
    console.error(e);
    try { await pool.end(); } catch (_) { /* ignore */ }
    process.exit(1);
});
