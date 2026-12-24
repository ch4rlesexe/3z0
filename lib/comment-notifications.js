/**
 * Notifications for a comment that has become public: when it is posted, or for
 * one held for review, when a moderator approves it.
 */
const pool = require('../config/database');
const { createNotification } = require('../utils/notifications');
const { sanitizeText } = require('./sanitize');
const { findPublicUserByUsername, normalizeUsername } = require('./user-lookup');

const MAX_MENTIONS_PER_COMMENT = 10;
const MENTION = /(?:^|[^\w@])@([a-z0-9_]{3,30})/gi;

/** Unique, capped usernames, so one comment cannot fan out without limit. */
function uniqueMentions(names) {
    if (!Array.isArray(names)) return [];
    const clean = names
        .filter((name) => typeof name === 'string')
        .map((name) => normalizeUsername(name))
        .filter(Boolean);
    return [...new Set(clean)].slice(0, MAX_MENTIONS_PER_COMMENT);
}

function mentionsIn(content) {
    return Array.from(String(content || '').matchAll(MENTION), (match) => match[1]);
}

/**
 * @param {object} comment
 * @param {{ id: number, display_name?: string, username?: string }} comment.author
 * @param {{ id: number, slug: string, author_id: number }} comment.post
 * @param {string[]} comment.mentions
 * @param {boolean} comment.isReply
 */
async function notifyCommentPublished({ author, post, mentions, isReply }) {
    const name = sanitizeText(String(author.display_name || author.username || '')).trim().slice(0, 80) || 'Someone';
    const common = {
        fromUserId: author.id,
        data: { related_id: Number(post.id) || null },
        actionUrl: `${process.env.BASE_URL || ''}/blogs/${post.slug}`,
    };

    if (!isReply && post.author_id && Number(post.author_id) !== Number(author.id)) {
        await createNotification({
            ...common,
            userId: post.author_id,
            type: 'comment',
            title: 'New Comment',
            message: `${name} commented on your post`,
        });
    }

    for (const username of uniqueMentions(mentions)) {
        try {
            const mentioned = await findPublicUserByUsername(pool, username);
            if (!mentioned || Number(mentioned.id) === Number(author.id)) continue;
            await createNotification({
                ...common,
                userId: mentioned.id,
                type: 'mention',
                title: 'You were mentioned',
                message: `${name} mentioned you in a ${isReply ? 'reply' : 'comment'}`,
            });
        } catch (error) {
            console.error('Error creating mention notification:', error);
        }
    }
}

/** Send what was withheld while these comments waited for review. */
async function notifyCommentsApproved(commentIds) {
    for (const id of commentIds) {
        try {
            const [rows] = await pool.execute(
                `SELECT c.content, c.parent_id, c.user_id, u.username, u.display_name,
                        p.id AS post_id, p.slug, p.author_id
                 FROM comments c
                 JOIN posts p ON p.id = c.post_id
                 JOIN users u ON u.id = c.user_id
                 WHERE c.id = ? AND c.is_hidden = 0
                   AND c.deleted_by_user_at IS NULL AND c.deleted_by_moderator_at IS NULL`,
                [id]
            );
            if (!rows.length) continue;
            const row = rows[0];
            await notifyCommentPublished({
                author: { id: row.user_id, username: row.username, display_name: row.display_name },
                post: { id: row.post_id, slug: row.slug, author_id: row.author_id },
                mentions: mentionsIn(row.content),
                isReply: !!row.parent_id,
            });
        } catch (error) {
            console.error('Error notifying about an approved comment:', error);
        }
    }
}

module.exports = {
    MAX_MENTIONS_PER_COMMENT,
    uniqueMentions,
    mentionsIn,
    notifyCommentPublished,
    notifyCommentsApproved,
};
