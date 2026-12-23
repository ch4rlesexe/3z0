#!/usr/bin/env node
/**
 * Smoke checks for writer UX tickets (3Z0-30/31/32/33).
 * Usage: node scripts/smoke-writer-ux.js
 * Optional: SMOKE_URL=http://127.0.0.1:3000
 */
const fs = require('fs');
const path = require('path');

const BASE = (process.env.SMOKE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const ROOT = path.resolve(__dirname, '..');
const results = [];

function ok(name, cond, detail) {
    results.push({ name, pass: !!cond, detail: detail || '' });
    console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}`);
}

function readLocal(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

async function fetchText(url) {
    const res = await fetch(url, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
    const text = await res.text();
    return { res, text };
}

async function fetchJson(url) {
    const res = await fetch(url, {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    });
    let body = null;
    try { body = await res.json(); } catch (_) { body = null; }
    return { res, body };
}

(async () => {
    // --- Static source assertions (no server required for these) ---
    const css = readLocal('public/contributor.css');
    ok(
        '3Z0-30 sticky toolbar CSS present',
        /\.writer-content-group\s*>\s*\.ql-toolbar\.ql-snow[\s\S]*?position:\s*sticky/i.test(css)
            || /\.writer-quill\s+\.ql-toolbar\.ql-snow\s*\{[\s\S]*?position:\s*sticky/i.test(css),
        'contributor.css sticky rule (sibling toolbar)'
    );
    ok(
        '3Z0-30 writer-quill overflow visible for sticky',
        /overflow:\s*visible/.test(css),
        'overflow visible'
    );

    const panelJs = readLocal('public/js/contributor-panel.js');
    ok(
        '3Z0-32 paste scroll guard installed',
        panelJs.includes('installPasteScrollGuard') && panelJs.includes("addEventListener('paste'"),
        'contributor-panel.js'
    );
    ok(
        '3Z0-32 bad scrollingContainer removed',
        !/scrollingContainer:\s*['"]#postContent['"]/.test(panelJs),
        'no #postContent scrollingContainer'
    );

    const contribHtml = readLocal('public/contributor.html');
    ok(
        '3Z0-33 revisions fold markup',
        contribHtml.includes('writer-revisions-fold') && contribHtml.includes('Revision history'),
        'contributor.html details fold'
    );
    ok(
        '3Z0-33 outer advanced details still present',
        /<details class="writer-advanced">/.test(contribHtml),
        'writer-advanced details'
    );

    const lightboxJs = readLocal('public/js/image-lightbox.js');
    ok(
        '3Z0-31 lightbox module exports bind/open/close',
        lightboxJs.includes('ImageLightbox') && lightboxJs.includes('function bind') && lightboxJs.includes('function open'),
        'image-lightbox.js'
    );

    const blogCss = readLocal('public/blog-post.css');
    ok(
        '3Z0-31 lightbox CSS present',
        blogCss.includes('.image-lightbox') && blogCss.includes('image-lightbox-trigger'),
        'blog-post.css'
    );

    const blogHtml = readLocal('public/blog-post.html');
    const blogEjs = readLocal('views/blog-post.ejs');
    ok(
        '3Z0-31 lightbox script + bind call (static + SSR)',
        blogHtml.includes('/js/image-lightbox.js') && blogHtml.includes('ImageLightbox.bind')
            && blogEjs.includes('/js/image-lightbox.js') && blogEjs.includes('ImageLightbox.bind'),
        'blog-post.html + blog-post.ejs'
    );
    // Editor init now lives in the shared /js/blog-post-page.js (loaded by both pages).
    const blogPageJs = readLocal('public/js/blog-post-page.js');
    const editorInitBody = (blogPageJs.match(/function initBlogPostEditor\(\)[\s\S]*?\n}\n/) || [''])[0];
    ok(
        '3Z0-32 blog edit paste guard (static + SSR)',
        editorInitBody.includes('installBlogPasteScrollGuard(')
            && blogHtml.includes('/js/blog-post-page.js') && blogEjs.includes('/js/blog-post-page.js')
            && blogHtml.includes('initBlogPostEditor') && blogEjs.includes('initBlogPostEditor'),
        'blog-post-page.js initBlogPostEditor + html/ejs include & call it'
    );

    // --- Live HTTP checks ---
    let liveOk = false;
    try {
        const health = await fetchText(`${BASE}/health`);
        liveOk = health.res.status === 200;
        ok('GET /health', liveOk, `status=${health.res.status}`);
    } catch (err) {
        ok('GET /health', false, String(err && err.message || err));
    }

    if (liveOk) {
        const assetChecks = [
            ['/contributor.css?v=22', (t) => /position:\s*sticky/i.test(t) && /writer-content-group/.test(t)],
            ['/js/contributor-panel.js?v=22', (t) => t.includes('installPasteScrollGuard')],
            ['/js/image-lightbox.js?v=1', (t) => t.includes('ImageLightbox')],
            ['/blog-post.css?v=11', (t) => t.includes('.image-lightbox')],
            // Asset versions are rewritten by injectAssetVersion — don't require ?v=22 literally.
            ['/contributor', (t) => t.includes('writer-revisions-fold') && /contributor-panel\.js(\?[^"']*)?/.test(t)],
        ];

        for (const [rel, pred] of assetChecks) {
            const { res, text } = await fetchText(`${BASE}${rel}`);
            ok(`serve ${rel}`, res.status === 200 && pred(text), `status=${res.status} len=${text.length}`);
        }

        // Find a published post with images for lightbox DOM check
        let postPath = null;
        try {
            const list = await fetchJson(`${BASE}/api/posts?limit=20`);
            const posts = (list.body && (list.body.posts || list.body.data || list.body)) || [];
            const arr = Array.isArray(posts) ? posts : [];
            for (const p of arr) {
                const id = p.id || p.slug || p.post_id;
                if (!id) continue;
                const detail = await fetchJson(`${BASE}/api/posts/id/${encodeURIComponent(id)}`);
                const post = detail.body && detail.body.post;
                if (!post) continue;
                const content = String(post.content || '');
                const featured = String(post.featured_image || post.image || '');
                if (/<img\b/i.test(content) || featured) {
                    // App serves posts at /blogs/:slug
                    postPath = `/blogs/${encodeURIComponent(post.slug || id)}`;
                    break;
                }
            }
            ok('found published post with image', !!postPath, postPath || 'none');
        } catch (err) {
            ok('found published post with image', false, String(err && err.message || err));
        }

        if (postPath) {
            const page = await fetchText(`${BASE}${postPath}`);
            ok(
                'blog post page loads lightbox script',
                page.res.status === 200 && page.text.includes('image-lightbox.js'),
                `status=${page.res.status}`
            );
        }

        // Functional lightbox unit-ish check in Node via jsdom-less eval of bind selectors
        // Simulate bind against a mini DOM using linkedom if available; else regex HTML contract.
        ok(
            'lightbox selector contract',
            lightboxJs.includes('.post-content img') && lightboxJs.includes('.blog-post .post-image img'),
            'bind selectors cover body + featured'
        );
    }

    const failed = results.filter((r) => !r.pass);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) {
        process.exitCode = 1;
    }
})().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
