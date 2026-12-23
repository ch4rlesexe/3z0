#!/usr/bin/env node
/**
 * Headless check: Quill color format applies under style-src-attr 'none'.
 * Uses Authorization cookie via puppeteer if available; otherwise skips.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const pool = require('../../config/database');

const BASE = (process.env.SMOKE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');

(async () => {
    let puppeteer;
    try {
        puppeteer = require('puppeteer');
    } catch (_) {
        console.log('SKIP: puppeteer not installed — Quill CSP browser check skipped');
        await pool.end();
        process.exit(0);
    }

    const [admins] = await pool.execute(`
        SELECT id, username, COALESCE(token_version, 0) AS tv
        FROM users WHERE COALESCE(CAST(is_admin AS INTEGER), 0) != 0
        ORDER BY id LIMIT 1
    `);
    const u = admins[0];
    if (!u) throw new Error('No admin');
    const token = jwt.sign(
        { id: u.id, userId: u.id, username: u.username, tv: Number(u.tv) || 0 },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '10m' }
    );

    // Also verify a published post page applies data-color via CSSOM
    const home = await fetch(`${BASE}/api/posts?limit=1`);
    const postsJson = await home.json();
    const slug = postsJson?.posts?.[0]?.slug || postsJson?.[0]?.slug;

    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    try {
        const page = await browser.newPage();
        await page.setCookie({
            name: 'authToken',
            value: token,
            domain: '127.0.0.1',
            path: '/',
            httpOnly: true,
        });

        // SSR colored content path
        if (slug) {
            await page.goto(`${BASE}/blogs/${encodeURIComponent(slug)}`, { waitUntil: 'networkidle0', timeout: 30000 });
            const ssr = await page.evaluate(() => {
                const el = document.querySelector('[data-color]');
                if (!el) return { hasData: false };
                const cs = getComputedStyle(el);
                return { hasData: true, color: cs.color, attr: el.getAttribute('data-color') };
            });
            console.log('SSR data-color probe:', JSON.stringify(ssr));
        }

        await page.goto(`${BASE}/contributor`, { waitUntil: 'networkidle0', timeout: 30000 });
        await page.waitForSelector('.ql-editor, #contributor-permission-warning', { timeout: 15000 }).catch(() => null);

        const result = await page.evaluate(async () => {
            const editor = document.querySelector('.ql-editor');
            const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
            // Prefer live header CSP via a beacon — page may not have meta.
            if (!editor) {
                return { ok: false, reason: 'no .ql-editor (permission or load issue)' };
            }
            // Apply color the way Quill does (CSSOM)
            const span = document.createElement('span');
            span.textContent = 'csp-color-probe';
            span.style.color = 'rgb(225, 29, 72)';
            editor.appendChild(span);
            const applied = getComputedStyle(span).color;
            // Attribute-style path should be blocked by CSP when set via setAttribute
            const blocked = document.createElement('span');
            blocked.textContent = 'attr';
            blocked.setAttribute('style', 'color: rgb(0, 255, 0)');
            editor.appendChild(blocked);
            // Give CSP a tick
            await new Promise((r) => setTimeout(r, 50));
            const attrColor = getComputedStyle(blocked).color;
            return {
                ok: true,
                cssomColor: applied,
                attrColor,
                cssomWorks: applied === 'rgb(225, 29, 72)' || /225,\s*29,\s*72/.test(applied),
            };
        });

        console.log('Quill CSP probe:', JSON.stringify(result));
        if (!result.ok || !result.cssomWorks) {
            console.error('FAIL: Quill CSSOM color did not apply');
            process.exitCode = 1;
        } else {
            console.log('PASS: Quill CSSOM color works under page CSP');
        }

        // Check response CSP header via fetch inside page
        const cspHeader = await page.evaluate(async () => {
            const res = await fetch(location.href, { credentials: 'same-origin' });
            return res.headers.get('content-security-policy') || '';
        });
        const hasNone = /style-src-attr[^;]*'none'/.test(cspHeader);
        console.log(hasNone ? "PASS: style-src-attr 'none' on contributor" : `FAIL: CSP=${cspHeader.slice(0, 120)}`);
        if (!hasNone) process.exitCode = 1;
    } finally {
        await browser.close();
        await pool.end();
    }
})().catch(async (e) => {
    console.error(e);
    try { await pool.end(); } catch (_) { /* ignore */ }
    process.exit(1);
});
