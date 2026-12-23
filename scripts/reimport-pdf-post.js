#!/usr/bin/env node
/**
 * Re-parse a PDF and update an existing draft post's Quill content.
 *
 * Usage:
 *   node scripts/reimport-pdf-post.js --post-id 42 --pdf ./draft.pdf
 *   node scripts/reimport-pdf-post.js --post-id 42 --pdf ./draft.pdf --dry-run
 *   node scripts/reimport-pdf-post.js --list-pdf-drafts
 *
 * Does not change featured_image. Re-optimizes embedded images to /uploads.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const { pdfToBlogContent, applyImageUrls } = require('../lib/pdf-import');
const { markdownToQuillDelta } = require('../lib/markdown-to-delta');
const { preparePostContentForStorage } = require('../lib/quill-content');
const { optimizeImage } = require('../utils/image-optimizer');

function parseArgs(argv) {
    const out = { dryRun: false, list: false };
    for (let i = 2; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--dry-run') out.dryRun = true;
        else if (arg === '--list-pdf-drafts') out.list = true;
        else if (arg === '--post-id') out.postId = Number(argv[++i]);
        else if (arg === '--pdf') out.pdfPath = argv[++i];
        else if (arg === '--help' || arg === '-h') out.help = true;
    }
    return out;
}

function usage() {
    console.log(`Re-import PDF content into an existing post.

Options:
  --post-id <id>     Post ID to update (draft recommended)
  --pdf <path>       PDF file to parse
  --dry-run          Parse only; do not write to the database
  --list-pdf-drafts  Show recent drafts created via PDF import activity
  --help             Show this help
`);
}

async function listPdfDrafts() {
    const [rows] = await pool.execute(`
        SELECT id, title, slug, status, updated_at
        FROM posts
        WHERE status = 'draft'
        ORDER BY updated_at DESC
        LIMIT 25
    `);
    if (!rows.length) {
        console.log('No draft posts found.');
        return;
    }
    console.log('Recent drafts (use --post-id with your PDF):');
    for (const row of rows) {
        console.log(`  #${row.id}  ${row.slug}  —  ${row.title}`);
    }
}

async function reimportPost(postId, pdfPath, dryRun) {
    if (!postId || !Number.isFinite(postId)) {
        throw new Error('Valid --post-id is required');
    }
    const resolved = path.resolve(pdfPath || '');
    if (!pdfPath || !fs.existsSync(resolved)) {
        throw new Error(`PDF not found: ${pdfPath}`);
    }

    const [posts] = await pool.execute('SELECT id, title, slug, status FROM posts WHERE id = ?', [postId]);
    if (!posts.length) throw new Error(`Post ${postId} not found`);
    const post = posts[0];

    console.log(`Parsing ${resolved} for post #${postId} (${post.slug})…`);
    const buffer = fs.readFileSync(resolved);
    const parsed = await pdfToBlogContent(buffer, { filename: path.basename(resolved) });

    const imageUrls = [];
    for (const img of parsed.images) {
        try {
            const optimizedName = await optimizeImage(img.buffer, 'uploads', 'pdf-img', {
                maxWidth: 1600,
                preserveFormat: true,
                quality: 92,
            });
            imageUrls.push(`/uploads/${optimizedName}`);
        } catch (err) {
            console.warn('Image optimize failed:', err.message);
            imageUrls.push('');
        }
    }

    const markdown = applyImageUrls(parsed.markdown, imageUrls);
    const delta = markdownToQuillDelta(markdown);
    const safeContent = preparePostContentForStorage(JSON.stringify(delta));
    if (!safeContent) throw new Error('PDF produced empty content after conversion');

    const excerpt = (parsed.excerpt || '').slice(0, 300);
    const title = (parsed.title || post.title || 'Imported PDF').slice(0, 100);

    console.log(`  Pages: ${parsed.totalPages || '?'}`);
    console.log(`  Images: ${imageUrls.filter(Boolean).length}`);
    console.log(`  Title: ${title}`);
    console.log(`  Excerpt: ${excerpt.slice(0, 80)}${excerpt.length > 80 ? '…' : ''}`);

    if (dryRun) {
        console.log('Dry run — no database changes made.');
        return;
    }

    await pool.execute(
        'UPDATE posts SET title = ?, content = ?, excerpt = ?, updated_at = NOW() WHERE id = ?',
        [title, safeContent, excerpt, postId]
    );
    console.log(`Updated post #${postId}. Open in the editor to review formatting.`);
}

async function main() {
    const args = parseArgs(process.argv);
    if (args.help) {
        usage();
        return;
    }
    if (args.list) {
        await listPdfDrafts();
        return;
    }
    await reimportPost(args.postId, args.pdfPath, args.dryRun);
}

main()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error(err.message || err);
        process.exit(1);
    });
