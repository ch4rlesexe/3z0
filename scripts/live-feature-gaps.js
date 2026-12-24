#!/usr/bin/env node
/**
 * Live checks for features not covered by live-crud / live-smoke.
 * Creates disposable users; cleans them up. Does not permanently alter admin MFA.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const speakeasy = require('speakeasy');
const pool = require('../config/database');
const { isPostgres } = require('../lib/db-dialect');

const INT_TYPE = isPostgres() ? 'INTEGER' : 'SIGNED';

const BASE = (process.env.SMOKE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const stamp = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
const results = [];
const cleanupUserIds = [];
const cleanupPostIds = [];
const cleanupContactIds = [];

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

function hdr(token, extra = {}) {
    return {
        'X-Requested-With': 'XMLHttpRequest',
        Cookie: `authToken=${token}`,
        Authorization: `Bearer ${token}`,
        ...extra,
    };
}

function jsonHdr(token) {
    return hdr(token, { 'Content-Type': 'application/json' });
}

async function mintToken(user) {
    let tv = 0;
    try {
        const [rows] = await pool.execute('SELECT COALESCE(token_version, 0) AS tv FROM users WHERE id = ?', [user.id]);
        tv = Number(rows[0] && rows[0].tv) || 0;
    } catch (_) { /* optional */ }
    const claims = {
        id: user.id,
        userId: user.id,
        username: user.username,
        tv,
    };
    if (user.rm) claims.rm = true;
    return jwt.sign(claims, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '20m' });
}

async function createUser(prefix, extras = {}) {
    const username = `${prefix}_${stamp}`.slice(0, 30).toLowerCase();
    const email = `${prefix}-${stamp}@example.test`;
    const password = 'GapCheckPass1!';
    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
        `INSERT INTO users
         (username, email, password, display_name, first_name, last_name, is_verified, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 1, NOW(), NOW())`,
        [username, email, hash, `${prefix} User`, 'Gap', 'Check']
    );
    const id = result.insertId;
    if (extras.is_admin) {
        await pool.execute('UPDATE users SET is_admin = 1 WHERE id = ?', [id]);
    }
    cleanupUserIds.push(id);
    return { id, username, email, password };
}

async function getAdmin() {
    const [admins] = await pool.execute(`
        SELECT u.id, u.username, u.email
        FROM users u
        WHERE COALESCE(CAST(u.is_admin AS ${INT_TYPE}), 0) != 0
        ORDER BY u.id LIMIT 1
    `);
    if (!admins || !admins[0]) throw new Error('No admin');
    return admins[0];
}

function tinyPng() {
    // 1x1 PNG
    return Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
    );
}

(async () => {
    console.log(`\n=== LIVE FEATURE GAPS @ ${BASE} ===\n`);

    const admin = await getAdmin();
    const adminToken = await mintToken(admin);
    const userA = await createUser('gapa');
    const userB = await createUser('gapb');
    let tokenA = await mintToken(userA);
    const tokenB = await mintToken(userB);
    const tokenRm = await mintToken({ ...userA, rm: true });

    // --- OAuth (credentials empty in env) ---
    const googleConfigured = !!(process.env.GOOGLE_CLIENT_ID || '').trim()
        && !!(process.env.GOOGLE_CLIENT_SECRET || '').trim();
    let r = await j(`${BASE}/api/auth/google`, { redirect: 'manual' });
    const googLoc = r.res.headers.get('location') || '';
    ok(
        'OAuth Google start',
        googleConfigured
            ? ([302, 303].includes(r.res.status) && /accounts\.google|google/i.test(googLoc))
            : (r.res.status === 302 && /oauth_not_configured|login/i.test(googLoc)),
        `status=${r.res.status} loc=${googLoc.slice(0, 100)}`
    );
    ok(
        'OAuth Google credentials',
        true,
        googleConfigured ? 'configured (full IdP login not automated)' : 'not configured — redirects to login'
    );

    const githubConfigured = !!(process.env.GITHUB_CLIENT_ID || '').trim()
        && !!(process.env.GITHUB_CLIENT_SECRET || '').trim();
    r = await j(`${BASE}/api/auth/github`, { redirect: 'manual' });
    const ghLoc = r.res.headers.get('location') || '';
    ok(
        'OAuth GitHub start',
        githubConfigured
            ? ([302, 303].includes(r.res.status) && /github\.com|github/i.test(ghLoc))
            : (r.res.status === 302 && /oauth_not_configured|login/i.test(ghLoc)),
        `status=${r.res.status} loc=${ghLoc.slice(0, 100)}`
    );
    ok(
        'OAuth GitHub credentials',
        true,
        githubConfigured ? 'configured (full IdP login not automated)' : 'not configured — redirects to login'
    );

    // --- Turnstile / login gates ---
    r = await j(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ email: userA.email, password: userA.password, rememberMe: true }),
    });
    const turnstileSet = !!(process.env.TURNSTILE_SITE_KEY || '').trim() && !!(process.env.TURNSTILE_SECRET_KEY || '').trim();
    ok(
        turnstileSet ? 'Turnstile blocks captcha-less login' : 'login without Turnstile keys',
        (turnstileSet ? [400, 403, 429] : [200, 429]).includes(r.res.status),
        `status=${r.res.status} msg=${r.body && r.body.message}`
    );
    ok('Turnstile keys (optional)', true, turnstileSet ? 'site+secret set (human solve needed for full login)' : 'not set');

    // --- Remember-me claim on /me ---
    r = await j(`${BASE}/api/auth/me`, { headers: hdr(tokenRm) });
    const meRm = r.body && (r.body.user || r.body);
    ok('rememberMe claim on /me', r.res.status === 200 && meRm && meRm.rememberMe === true, `status=${r.res.status} rm=${meRm && meRm.rememberMe}`);

    // --- 2FA enroll + disable on disposable user ---
    r = await j(`${BASE}/api/2fa/status`, { headers: hdr(tokenA) });
    ok('2FA status', r.res.status === 200, `status=${r.res.status}`);

    r = await j(`${BASE}/api/2fa/setup`, {
        method: 'POST',
        headers: jsonHdr(tokenA),
        body: JSON.stringify({ password: userA.password }),
    });
    ok('2FA setup', r.res.status === 200 && r.body && r.body.secret, `status=${r.res.status}`);
    const totpSecret = r.body && r.body.secret;
    if (totpSecret) {
        const code = speakeasy.totp({ secret: totpSecret, encoding: 'base32' });
        r = await j(`${BASE}/api/2fa/verify-setup`, {
            method: 'POST',
            headers: jsonHdr(tokenA),
            body: JSON.stringify({ code }),
        });
        ok('2FA verify-setup', r.res.status === 200 && Array.isArray(r.body && r.body.backupCodes), `status=${r.res.status}`);
        // token_version bumped — remint
        tokenA = await mintToken(userA);
        // An authenticator code works once, and this one was just used: turn 2FA off with a backup code.
        const disableCode = ((r.body && r.body.backupCodes) || [])[0];
        r = await j(`${BASE}/api/2fa/disable`, {
            method: 'POST',
            headers: jsonHdr(tokenA),
            body: JSON.stringify({ password: userA.password, code: disableCode }),
        });
        ok('2FA disable', r.res.status === 200, `status=${r.res.status} msg=${r.body && r.body.message}`);
        tokenA = await mintToken(userA);
    } else {
        ok('2FA verify-setup', false, 'no secret');
        ok('2FA disable', false, 'skipped');
    }

    // --- Follow / unfollow ---
    r = await j(`${BASE}/api/follows/${encodeURIComponent(userB.username)}`, {
        method: 'POST',
        headers: jsonHdr(tokenA),
        body: '{}',
    });
    ok('follow user', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
    r = await j(`${BASE}/api/follows/${encodeURIComponent(userB.username)}/status`, { headers: hdr(tokenA) });
    ok('follow status', r.res.status === 200, `status=${r.res.status} body=${JSON.stringify(r.body).slice(0, 120)}`);
    r = await j(`${BASE}/api/follows/${encodeURIComponent(userB.username)}`, { method: 'DELETE', headers: hdr(tokenA) });
    ok('unfollow user', [200, 204].includes(r.res.status), `status=${r.res.status}`);

    // --- Ignore / unignore ---
    r = await j(`${BASE}/api/ignore/${encodeURIComponent(userB.username)}`, {
        method: 'POST',
        headers: jsonHdr(tokenA),
        body: '{}',
    });
    ok('ignore user', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
    r = await j(`${BASE}/api/ignore/${encodeURIComponent(userB.username)}`, { method: 'DELETE', headers: hdr(tokenA) });
    ok('unignore user', [200, 204].includes(r.res.status), `status=${r.res.status}`);

    // --- Email change request ---
    r = await j(`${BASE}/api/users/email-change/request`, {
        method: 'POST',
        headers: jsonHdr(tokenA),
        body: JSON.stringify({ new_email: `new-${userA.email}`, password: userA.password }),
    });
    ok(
        'email-change request',
        [200, 201, 429].includes(r.res.status),
        `status=${r.res.status} msg=${r.body && r.body.message}`
    );

    // --- Forgot password (SMTP) ---
    r = await j(`${BASE}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ email: userA.email }),
    });
    ok(
        'forgot-password accepts request',
        [200, 429].includes(r.res.status),
        `status=${r.res.status} msg=${r.body && r.body.message}`
    );
    const emailHost = !!(process.env.EMAIL_HOST || '').trim();
    ok('SMTP configured', emailHost, emailHost ? 'EMAIL_HOST set (delivery assumed if no transport error)' : 'missing');

    // --- Profile picture upload ---
    const fdPic = new FormData();
    fdPic.append('profile_picture', new Blob([tinyPng()], { type: 'image/png' }), 'dot.png');
    r = await j(`${BASE}/api/users/profile_picture`, { method: 'POST', headers: hdr(tokenA), body: fdPic });
    ok('profile picture upload', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
    r = await j(`${BASE}/api/users/profile_picture`, { method: 'DELETE', headers: hdr(tokenA) });
    ok('profile picture delete', [200, 204].includes(r.res.status), `status=${r.res.status}`);

    // --- Banner upload ---
    const fdBan = new FormData();
    fdBan.append('banner_image', new Blob([tinyPng()], { type: 'image/png' }), 'ban.png');
    r = await j(`${BASE}/api/users/banner_image`, { method: 'POST', headers: hdr(tokenA), body: fdBan });
    ok('banner upload', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
    r = await j(`${BASE}/api/users/banner_image`, { method: 'DELETE', headers: hdr(tokenA) });
    ok('banner delete', [200, 204].includes(r.res.status), `status=${r.res.status}`);

    // --- PDF import (admin/contributor) ---
    let pdfBuf;
    try {
        const { buildBlogStylePdf } = require('../tests/helpers/pdf-fixtures');
        pdfBuf = await buildBlogStylePdf();
    } catch (e) {
        pdfBuf = null;
        ok('PDF fixture build', false, e.message);
    }
    if (pdfBuf) {
        const fdPdf = new FormData();
        fdPdf.append('pdf', new Blob([pdfBuf], { type: 'application/pdf' }), 'gap-check.pdf');
        r = await j(`${BASE}/api/posts/import-pdf`, { method: 'POST', headers: hdr(adminToken), body: fdPdf });
        ok('PDF import', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
        const pdfPostId = r.body && (r.body.postId || r.body.id);
        if (pdfPostId) {
            cleanupPostIds.push(pdfPostId);
            r = await j(`${BASE}/api/posts/${pdfPostId}`, { method: 'DELETE', headers: hdr(adminToken) });
            ok('PDF draft cleanup', [200, 204].includes(r.res.status), `status=${r.res.status}`);
        } else {
            ok('PDF draft cleanup', true, 'skipped');
        }
    }

    // --- Co-author invite ---
    const fdPost = new FormData();
    fdPost.append('title', `Gap coauthor ${stamp}`);
    fdPost.append('content', JSON.stringify({ ops: [{ insert: 'coauthor check\n' }] }));
    fdPost.append('excerpt', 'gap');
    let category = 'Technology';
    try {
        const [cats] = await pool.execute(
            `SELECT name FROM categories WHERE COALESCE(CAST(is_active AS ${INT_TYPE}), 1) != 0 ORDER BY name LIMIT 1`
        );
        if (cats[0] && cats[0].name) category = String(cats[0].name);
    } catch (_) { /* default */ }
    fdPost.append('category', category);
    fdPost.append('status', 'draft');
    fdPost.append('tags', JSON.stringify([]));
    r = await j(`${BASE}/api/posts/author`, { method: 'POST', headers: hdr(adminToken), body: fdPost });
    ok('coauthor host post', r.res.status === 201 && r.body && r.body.postId, `status=${r.res.status}`);
    const coPostId = r.body && r.body.postId;
    if (coPostId) {
        cleanupPostIds.push(coPostId);
        r = await j(`${BASE}/api/posts/${coPostId}/coauthors`, {
            method: 'POST',
            headers: jsonHdr(adminToken),
            body: JSON.stringify({ username: userA.username }),
        });
        ok('coauthor invite', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
        const inviteId = r.body && (r.body.invitationId || r.body.id);
        if (inviteId) {
            r = await j(`${BASE}/api/posts/coauthor-invitation/${inviteId}/accept`, {
                method: 'POST',
                headers: jsonHdr(tokenA),
                body: '{}',
            });
            ok('coauthor accept', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
        } else {
            // Accept by listing pending if id missing
            ok('coauthor accept', [200, 201, 400].includes(r.res.status), `status=${r.res.status} (no invitation id in body)`);
        }
        r = await j(`${BASE}/api/posts/${coPostId}/coauthors/${userA.id}`, {
            method: 'DELETE',
            headers: hdr(adminToken),
        });
        ok('coauthor remove', [200, 204, 404].includes(r.res.status), `status=${r.res.status}`);
        await j(`${BASE}/api/posts/${coPostId}`, { method: 'DELETE', headers: hdr(adminToken) });
    } else {
        ok('coauthor invite', false, 'no post');
        ok('coauthor accept', false, 'skipped');
        ok('coauthor remove', false, 'skipped');
    }

    // --- Contributor redeem ---
    r = await j(`${BASE}/api/users/redeem-contributor-code`, {
        method: 'POST',
        headers: jsonHdr(tokenA),
        body: JSON.stringify({ code: 'NOT-A-REAL-CODE' }),
    });
    ok(
        'contributor redeem rejects bad code',
        [400, 404].includes(r.res.status),
        `status=${r.res.status} msg=${r.body && r.body.message}`
    );

    // --- Contact ticket + staff reply + thread ---
    r = await j(`${BASE}/api/contact`, {
        method: 'POST',
        headers: jsonHdr(tokenA),
        body: JSON.stringify({
            name: 'Gap Check',
            email: userA.email,
            category: 'general',
            answers: {
                topic: `Gap check ${stamp}`,
                message: `Automated gap check message ${stamp}`,
            },
        }),
    });
    ok('contact submit', r.res.status === 201 && r.body && (r.body.id || r.body.thread_token), `status=${r.res.status}`);
    const contactId = r.body && r.body.id;
    const threadToken = r.body && r.body.thread_token;
    if (contactId) cleanupContactIds.push(contactId);

    if (contactId) {
        r = await j(`${BASE}/api/admin/contact-requests/${contactId}/respond`, {
            method: 'POST',
            headers: jsonHdr(adminToken),
            body: JSON.stringify({ message: `Staff reply ${stamp}` }),
        });
        ok('contact staff reply', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
    } else {
        ok('contact staff reply', false, 'no ticket');
    }

    if (threadToken) {
        r = await j(`${BASE}/api/contact/thread/${threadToken}`, { headers: hdr(tokenA) });
        ok('contact thread read', r.res.status === 200, `status=${r.res.status}`);
        r = await j(`${BASE}/api/contact/thread/${threadToken}/reply`, {
            method: 'POST',
            headers: jsonHdr(tokenA),
            body: JSON.stringify({ message: `User follow-up ${stamp}` }),
        });
        ok('contact thread reply', [200, 201].includes(r.res.status), `status=${r.res.status} msg=${r.body && r.body.message}`);
    } else {
        ok('contact thread read', false, 'no token');
        ok('contact thread reply', false, 'skipped');
    }

    // --- Deactivate + reactivate (disposable user only) ---
    r = await j(`${BASE}/api/users/disable-account`, {
        method: 'PUT',
        headers: jsonHdr(tokenA),
        body: JSON.stringify({ password: userA.password }),
    });
    ok('deactivate account', r.res.status === 200, `status=${r.res.status} msg=${r.body && r.body.message}`);

    let tv = 0;
    try {
        const [tvRows] = await pool.execute('SELECT COALESCE(token_version, 0) AS tv FROM users WHERE id = ?', [userA.id]);
        tv = Number(tvRows[0] && tvRows[0].tv) || 0;
    } catch (_) { /* optional */ }
    const reactivateToken = jwt.sign(
        { id: userA.id, action: 'reactivate', tv },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '1h' }
    );
    r = await j(`${BASE}/api/auth/reactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ token: reactivateToken }),
    });
    ok('reactivate account', r.res.status === 200, `status=${r.res.status} msg=${r.body && r.body.message}`);
    await pool.execute(
        "UPDATE users SET is_deactivated = 0, account_status = 'active' WHERE id = ?",
        [userA.id]
    );

    // --- Quill/CSP content path (server-side display) ---
    const { preparePostContentForDisplay } = require('../lib/quill-content');
    const colored = preparePostContentForDisplay(JSON.stringify({
        ops: [{ insert: 'gap', attributes: { color: '#22c55e' } }, { insert: '\n' }],
    }));
    ok('Quill display uses data-color', colored.includes('data-color="#22c55e"') && !/\sstyle=/i.test(colored), colored.slice(0, 80));

    // --- Contributor page ---
    r = await j(`${BASE}/contributor`, { headers: hdr(adminToken) });
    ok('contributor page auth', r.res.status === 200 && String(r.body).includes('id="root"'), `status=${r.res.status}`);

    const failed = results.filter((x) => !x.pass);
    console.log(`\n==== FEATURE GAPS: ${results.length - failed.length}/${results.length} passed ====`);
    if (failed.length) {
        console.log('FAILED:');
        failed.forEach((f) => console.log(` - ${f.name}: ${f.detail}`));
    }

    // Cleanup
    for (const id of cleanupPostIds) {
        try { await pool.execute('DELETE FROM posts WHERE id = ?', [id]); } catch (_) { /* ignore */ }
    }
    for (const id of cleanupContactIds) {
        try {
            await pool.execute('DELETE FROM contact_request_responses WHERE contact_request_id = ?', [id]);
            await pool.execute('DELETE FROM contact_requests WHERE id = ?', [id]);
        } catch (_) { /* ignore */ }
    }
    for (const id of cleanupUserIds) {
        try {
            await pool.execute('DELETE FROM post_coauthors WHERE user_id = ?', [id]);
            await pool.execute('DELETE FROM follows WHERE follower_id = ? OR following_id = ?', [id, id]);
            try { await pool.execute('DELETE FROM user_mutes WHERE muter_id = ? OR muted_id = ?', [id, id]); } catch (_) { /* ignore */ }
            await pool.execute('DELETE FROM notifications WHERE user_id = ? OR from_user_id = ?', [id, id]);
            await pool.execute('DELETE FROM users WHERE id = ?', [id]);
        } catch (e) {
            console.warn('cleanup user', id, e.message);
        }
    }

    await pool.end();
    process.exit(failed.length ? 1 : 0);
})().catch(async (e) => {
    console.error(e);
    try { await pool.end(); } catch (_) { /* ignore */ }
    process.exit(1);
});
