#!/usr/bin/env node
'use strict';

const http = require('http');
const { preparePostContentForDisplay } = require('../../lib/quill-content');
const { sanitize } = require('../../lib/sanitize');

function assert(cond, msg) {
    if (!cond) throw new Error(msg);
}

function fetchHeaders(path) {
    return new Promise((resolve, reject) => {
        http.get({ hostname: '127.0.0.1', port: 3000, path }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body: Buffer.concat(chunks).toString('utf8'),
                });
            });
        }).on('error', reject);
    });
}

(async () => {
    const display = preparePostContentForDisplay(JSON.stringify({
        ops: [
            { insert: 'Hi', attributes: { color: '#e11d48', background: 'rgb(15, 23, 42)' } },
            { insert: '\n' },
        ],
    }));
    assert(display.includes('data-color="#e11d48"'), 'display missing data-color');
    assert(display.includes('data-bg-color="rgb(15, 23, 42)"'), 'display missing data-bg-color');
    assert(!/\sstyle=/i.test(display), 'display still has style=');

    const legacy = sanitize('<span style="color:#aabbcc;background-color:blue">x</span>');
    assert(legacy.includes('data-color="#aabbcc"'), 'legacy missing data-color');
    assert(legacy.includes('data-bg-color="blue"'), 'legacy missing data-bg-color');
    assert(!/\sstyle=/i.test(legacy), 'legacy still has style=');

    const home = await fetchHeaders('/');
    assert(home.status === 200, `home status ${home.status}`);
    const csp = home.headers['content-security-policy'] || '';
    assert(/style-src-attr[^;]*'none'/.test(csp), 'CSP missing style-src-attr none');
    assert(/script-src-attr[^;]*'none'/.test(csp), 'CSP missing script-src-attr none');

    const fb = await fetchHeaders('/js/image-fallback.js');
    assert(fb.status === 200, `image-fallback status ${fb.status}`);
    assert(fb.body.includes('migrateBlockedStyleAttr') || fb.body.includes('data-color'), 'image-fallback missing data-color path');
    assert(fb.body.includes('backgroundColor'), 'image-fallback missing CSSOM apply');

    // Spot-check a public post page for CSP + no template style=
    const blog = await fetchHeaders('/blogs/sample-post-3-by-user-101-1777146349590-3');
    assert(blog.status === 200, `blog status ${blog.status}`);
    const blogCsp = blog.headers['content-security-policy'] || '';
    assert(/style-src-attr[^;]*'none'/.test(blogCsp), 'blog CSP missing style-src-attr none');
    assert(blog.body.includes('/js/image-fallback.js'), 'blog page missing image-fallback');

    console.log('OK: color migration + live CSP style-src-attr/script-src-attr none');
})().catch((err) => {
    console.error('FAIL:', err.message);
    process.exit(1);
});
