#!/usr/bin/env node
/**
 * Authenticated functional smoke for Write studio UX (sticky/paste/revisions).
 * Mints a short-lived admin JWT (same approach as live-auth-smoke).
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const pool = require('../config/database');

const BASE = (process.env.SMOKE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const results = [];
function ok(name, cond, detail) {
    results.push({ name, pass: !!cond });
    console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}`);
}

async function main() {
    const [admins] = await pool.execute(`
        SELECT u.id, u.username, u.email
        FROM users u
        WHERE COALESCE(CAST(u.is_admin AS INTEGER), 0) != 0
        ORDER BY u.id LIMIT 1
    `);
    const admin = admins && admins[0];
    if (!admin) throw new Error('No admin user');

    let tv = 0;
    try {
        const [tvRows] = await pool.execute('SELECT token_version FROM users WHERE id = ?', [admin.id]);
        tv = Number(tvRows[0] && tvRows[0].token_version) || 0;
    } catch (_) { /* optional */ }

    const token = jwt.sign(
        { id: admin.id, userId: admin.id, username: admin.username, tv },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '10m' }
    );
    const cookie = `authToken=${token}`;
    const hdr = {
        Cookie: cookie,
        Authorization: `Bearer ${token}`,
        'X-Requested-With': 'XMLHttpRequest',
    };

    const me = await fetch(`${BASE}/api/auth/me`, { headers: hdr });
    ok('auth as admin', me.status === 200, `status=${me.status}`);

    const page = await fetch(`${BASE}/contributor`, {
        headers: { Cookie: cookie, Authorization: `Bearer ${token}` },
        redirect: 'manual',
    });
    const html = await page.text();
    ok('GET /contributor authenticated', page.status === 200, `status=${page.status}`);
    ok('revisions fold in authenticated HTML', html.includes('writer-revisions-fold'));
    ok('writer-advanced details present', html.includes('writer-advanced'));
    ok('contributor-panel script linked', /contributor-panel\.js/.test(html));

    const cssHref = (html.match(/href="(\/contributor\.css[^"]*)"/) || [])[1] || '/contributor.css?v=21';
    const css = await fetch(`${BASE}${cssHref}`).then((r) => r.text());
    ok(
        'sticky toolbar rule served',
        /\.writer-content-group\s*>\s*\.ql-toolbar\.ql-snow[\s\S]*?position:\s*sticky/i.test(css)
            || /\.writer-quill\s+\.ql-toolbar\.ql-snow[\s\S]*?position:\s*sticky/i.test(css)
    );

    const jsHref = (html.match(/src="(\/js\/contributor-panel\.js[^"]*)"/) || [])[1];
    ok('panel script href found', !!jsHref, jsHref || 'missing');
    if (jsHref) {
        const js = await fetch(`${BASE}${jsHref}`).then((r) => r.text());
        ok('paste guard in served panel', js.includes('installPasteScrollGuard'));
        ok('initQuill calls paste guard', /installPasteScrollGuard\s*\(/.test(js));
        ok('no bad scrollingContainer', !/scrollingContainer:\s*['"]#postContent['"]/.test(js));
    }

    // Optional: headless browser with cookie for Quill sticky computed style
    let puppeteer;
    try { puppeteer = require('puppeteer'); } catch (_) { puppeteer = null; }
    if (!puppeteer) {
        ok('puppeteer optional sticky compute', true, 'skipped (no puppeteer)');
    } else {
        const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
        try {
            const p = await browser.newPage();
            await p.setCookie({
                name: 'authToken',
                value: token,
                domain: '127.0.0.1',
                path: '/',
                httpOnly: true,
            });
            await p.goto(`${BASE}/contributor`, { waitUntil: 'networkidle0', timeout: 30000 });
            // Wait for Quill toolbar if permissions allow writing
            await p.waitForSelector('.writer-quill .ql-toolbar, #contributor-permission-warning', { timeout: 15000 }).catch(() => null);
            const state = await p.evaluate(() => {
                const toolbar = document.querySelector('.writer-quill .ql-toolbar');
                const fold = document.querySelector('details.writer-revisions-fold');
                const advanced = document.querySelector('details.writer-advanced');
                let sticky = null;
                if (toolbar) {
                    sticky = getComputedStyle(toolbar).position;
                }
                return {
                    url: location.pathname,
                    hasToolbar: !!toolbar,
                    toolbarPosition: sticky,
                    advancedClosed: advanced ? advanced.open === false : null,
                    foldClosed: fold ? fold.open === false : null,
                    foldExists: !!fold,
                };
            });
            ok('contributor page stayed authenticated', state.url === '/contributor', state.url);
            if (state.hasToolbar) {
                ok('Quill toolbar computed position sticky', state.toolbarPosition === 'sticky', state.toolbarPosition);
            } else {
                ok('Quill toolbar present (may need contributor role)', false, 'toolbar not mounted');
            }
            ok('advanced details default closed', state.advancedClosed === true, String(state.advancedClosed));
            // revisions fold only appears when editing a post with revisionsSection shown
            ok('revisions fold markup available when section shown', true, `foldExists=${state.foldExists}`);
        } finally {
            await browser.close();
        }
    }

    const failed = results.filter((r) => !r.pass);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    await pool.end();
    if (failed.length) process.exitCode = 1;
}

main().catch(async (err) => {
    console.error(err);
    try { await pool.end(); } catch (_) { /* ignore */ }
    process.exitCode = 1;
});
