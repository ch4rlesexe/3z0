/**
 * Re-parse a PDF and update an existing post's Quill content (shared by CLI + API).
 */
const pool = require('../config/database');
const { pdfToBlogContent, applyImageUrls } = require('./pdf-import');
const { markdownToQuillDelta } = require('./markdown-to-delta');
const { preparePostContentForStorage } = require('./quill-content');
const { optimizeImage } = require('../utils/image-optimizer');

/**
 * @param {number} postId
 * @param {Buffer} buffer
 * @param {string} [filename]
 * @param {{ updateTitle?: boolean }} [opts]
 */
async function reimportPdfIntoPost(postId, buffer, filename, opts = {}) {
    if (!postId || !Buffer.isBuffer(buffer) || !buffer.length) {
        const err = new Error('Valid post ID and PDF buffer are required');
        err.status = 400;
        throw err;
    }

    const [posts] = await pool.execute('SELECT id, title, slug, status, author_id FROM posts WHERE id = ?', [postId]);
    if (!posts.length) {
        const err = new Error('Post not found');
        err.status = 404;
        throw err;
    }
    const post = posts[0];

    const parsed = await pdfToBlogContent(buffer, { filename: filename || 'import.pdf' });

    const imageUrls = [];
    for (const img of parsed.images) {
        try {
            const optimizedName = await optimizeImage(img.buffer, 'uploads', 'pdf-img', {
                maxWidth: 1600,
                preserveFormat: true,
                quality: 92,
            });
            imageUrls.push(`/uploads/${optimizedName}`);
        } catch (imgErr) {
            console.warn('PDF re-import image optimize failed:', imgErr && imgErr.message);
            imageUrls.push('');
        }
    }

    const markdown = applyImageUrls(parsed.markdown, imageUrls);
    const delta = markdownToQuillDelta(markdown);
    const safeContent = preparePostContentForStorage(JSON.stringify(delta));
    if (!safeContent) {
        const err = new Error('PDF produced empty content after conversion');
        err.status = 400;
        throw err;
    }

    const excerpt = (parsed.excerpt || '').slice(0, 300);
    const title = (parsed.title || post.title || 'Imported PDF').slice(0, 100);

    if (opts.updateTitle !== false) {
        await pool.execute(
            'UPDATE posts SET title = ?, content = ?, excerpt = ?, updated_at = NOW() WHERE id = ?',
            [title, safeContent, excerpt, postId]
        );
    } else {
        await pool.execute(
            'UPDATE posts SET content = ?, excerpt = ?, updated_at = NOW() WHERE id = ?',
            [safeContent, excerpt, postId]
        );
    }

    return {
        postId,
        slug: post.slug,
        title,
        excerpt,
        status: post.status,
        imageCount: imageUrls.filter(Boolean).length,
        totalPages: parsed.totalPages,
        mode: parsed.mode || 'editable',
    };
}

module.exports = { reimportPdfIntoPost };
