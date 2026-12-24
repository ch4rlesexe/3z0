/**
 * What a post looks like in a list. The body stays on the server: a card needs
 * the title, the excerpt and how long the post takes to read, not the whole article.
 */
const { contentToPlainText } = require('./quill-content');

const WORDS_PER_MINUTE = 230;
const EXCERPT_LENGTH = 180;

/** Minutes to read a text, at least 1. */
function readMinutes(text) {
    const words = String(text || '').split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** Rows of `SELECT p.*, …` without the body, plus `read_minutes` and an excerpt for posts that have none. */
function toListPosts(rows) {
    return (rows || []).map(({ content, ...post }) => {
        const text = contentToPlainText(content);
        return {
            ...post,
            excerpt: post.excerpt || text.slice(0, EXCERPT_LENGTH * 2).replace(/\s+/g, ' ').slice(0, EXCERPT_LENGTH).trim(),
            read_minutes: readMinutes(text),
        };
    });
}

module.exports = { toListPosts, readMinutes };
