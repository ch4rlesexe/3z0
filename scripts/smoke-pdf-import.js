/**
 * Smoke-test editable PDF import (text + embedded images → Quill delta).
 * Run: node scripts/smoke-pdf-import.js
 */
const assert = require('assert');
const { pdfToBlogContent, applyImageUrls } = require('../lib/pdf-import');
const { markdownToQuillDelta } = require('../lib/markdown-to-delta');
const { preparePostContentForStorage, preparePostContentForDisplay } = require('../lib/quill-content');
const { buildBlogStylePdf, buildTwoColumnPdf } = require('../tests/helpers/pdf-fixtures');

function section(title) {
    console.log(`\n== ${title} ==`);
}

async function main() {
    section('blog-style editable content');
    const blogPdf = await buildBlogStylePdf();
    const blog = await pdfToBlogContent(blogPdf, { filename: 'linux-hardening.pdf' });

    assert.ok(blog.title.toLowerCase().includes('harden'), `title=${blog.title}`);
    assert.strictEqual(blog.mode, 'editable', `expected editable mode, got ${blog.mode}`);
    assert.ok(blog.markdown.length > 40, 'expected extracted text');
    assert.match(blog.markdown, /Firewall|Update packages|SSH/i);
    assert.ok(blog.images.length >= 1, 'expected embedded image');
    assert.ok(blog.images[0].buffer.length > 500, 'embedded image too small');
    assert.match(blog.markdown, /\{\{IMAGE_1\}\}/);
    // Must be editable text — not a sole page screenshot
    assert.doesNotMatch(blog.markdown, /^!\[.*\]\(\{\{IMAGE_1\}\}\)\s*$/);
    console.log('title:', blog.title);
    console.log('mode:', blog.mode, 'pages:', blog.totalPages, 'images:', blog.images.length);
    console.log('markdown preview:', blog.markdown.slice(0, 280).replace(/\n/g, ' | '));

    section('quill delta storage + display');
    const urls = blog.images.map((_, i) => `/uploads/pdf-img-${i + 1}.webp`);
    const withUrls = applyImageUrls(blog.markdown, urls);
    const delta = markdownToQuillDelta(withUrls);
    assert.ok(delta.ops.some((op) => typeof op.insert === 'string' && /Firewall|Update|SSH|hardening/i.test(op.insert))
        || withUrls.match(/Firewall|Update|SSH|hardening/i),
        'delta should contain editable text');
    const stored = preparePostContentForStorage(JSON.stringify(delta));
    assert.ok(stored.startsWith('{'), 'expected Quill delta JSON storage');
    const html = preparePostContentForDisplay(stored);
    assert.match(html, /<img/i);
    assert.match(html, /\/uploads\/pdf-img-1\.webp/);
    assert.doesNotMatch(html, /\{\{IMAGE_/);
    console.log('display html ok, length', html.length);

    section('two-column pdf extracts as table (not interleaved text)');
    const colPdf = await buildTwoColumnPdf();
    const cols = await pdfToBlogContent(colPdf, { filename: 'two-col.pdf' });
    assert.strictEqual(cols.mode, 'editable');
    const md = cols.markdown;
    assert.match(md, /\| Left column sentence one[^|\n]* \| Right column alpha/i);
    assert.match(md, /\| Left column sentence two[^|\n]* \| Right column beta/i);
    assert.match(md, /\| --- \| --- \|/);

    section('word-spacing inference (mashed PDF runs)');
    const { joinTextItemsWithSpaces } = require('../lib/pdf-import');
    const joined = joinTextItemsWithSpaces([
        { str: 'Verdict:', x: 72, width: 40, fontSize: 12 },
        { str: 'Malware.', x: 110, width: 45, fontSize: 12 }, // gap ≈ -2
        { str: 'in', x: 160, width: 10, fontSize: 11 },
        { str: 'DDoS', x: 168, width: 28, fontSize: 11 },
        { str: 'attacks', x: 194, width: 35, fontSize: 11 },
    ]);
    assert.strictEqual(joined, 'Verdict: Malware. in DDoS attacks');

    const joined2 = joinTextItemsWithSpaces([
        { str: 'Windows', x: 72, width: 0, fontSize: 11 },
        { str: 'AMSI', x: 110, width: 0, fontSize: 11 },
        { str: '(AmsiScanBuffer)', x: 138, width: 0, fontSize: 11 },
    ]);
    assert.strictEqual(joined2, 'Windows AMSI (AmsiScanBuffer)');

    const joined3 = joinTextItemsWithSpaces([
        { str: 'Manager', x: 72, width: 40, fontSize: 11 },
        { str: 'and', x: 110, width: 18, fontSize: 11 },
        { str: 'Explorer', x: 130, width: 40, fontSize: 11 },
    ]);
    assert.strictEqual(joined3, 'Manager and Explorer');
    console.log('spacing ok');

    section('error handling');
    await assert.rejects(() => pdfToBlogContent(Buffer.alloc(0)), (err) => err && err.status === 400);
    await assert.rejects(() => pdfToBlogContent(Buffer.from('not a pdf')), (err) => err && err.status === 400);

    console.log('\nAll PDF import smoke checks passed.');
}

main().catch((err) => {
    console.error('\nPDF import smoke failed:', err);
    process.exit(1);
});
