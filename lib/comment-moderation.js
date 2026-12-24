/**
 * Whether a comment appears at once or waits for a moderator.
 *
 * Setting `comment_moderation`: 'auto_approve' or 'hold'. The settings page has
 * always saved 'hold'; 'manual_approve' is what the server used to look for.
 */
const pool = require('../config/database');
const { userHasPermission } = require('./permissions');
const { containsBadWords } = require('../utils/filter');

const HOLD_VALUES = ['hold', 'manual_approve'];

async function commentsAreHeld() {
    const [rows] = await pool.execute(
        'SELECT value FROM site_settings WHERE `key` = ?',
        ['comment_moderation']
    );
    return HOLD_VALUES.includes(String(rows[0]?.value ?? '').trim().toLowerCase());
}

/** Held for review, unless the writer is someone who could approve it anyway. */
async function mustWaitForReview(user) {
    if (!(await commentsAreHeld())) return false;
    return !(await userHasPermission(user.id, 'comments.approve'));
}

/** @returns {Promise<{ isApproved: boolean, isHidden: boolean }>} */
async function moderateNewComment(content, user) {
    if (containsBadWords(content)) return { isApproved: false, isHidden: true };
    return { isApproved: !(await mustWaitForReview(user)), isHidden: false };
}

/**
 * State after its author edits a comment. An edit can only ever lower it: what a
 * moderator hid or has not approved stays that way, and while comments are held
 * new wording needs a new review.
 *
 * @param {string} content
 * @param {{ content: string, is_approved: unknown, is_hidden: unknown }} existing
 * @param {{ id: number }} user
 */
async function moderateEditedComment(content, existing, user) {
    const isTrue = (value) => value === true || Number(value) === 1;
    const isHidden = isTrue(existing.is_hidden) || containsBadWords(content);
    if (isHidden || !isTrue(existing.is_approved)) return { isApproved: false, isHidden };
    const unchanged = content === existing.content;
    return { isApproved: unchanged || !(await mustWaitForReview(user)), isHidden: false };
}

module.exports = { commentsAreHeld, moderateNewComment, moderateEditedComment };
