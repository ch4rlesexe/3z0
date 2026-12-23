/**
 * Comments Routes Module
 * 
 * Handles all comment-related endpoints including:
 * - Creating and updating comments
 * - Deleting comments (with permission checks)
 * - Replying to comments (nested comments)
 * - Admin moderation (approve/reject/hide comments)
 * 
 * @module routes/comments
 * @requires express
 * @requires express-validator
 */

const express = require('express');
const { invalidatePostPublic } = require('../lib/post-public-cache');

function bustPostCommentCache(postId, slug) {
    void invalidatePostPublic(postId, { slug }).catch(() => {});
}
const { containsBadWords } = require('../utils/filter');
const { body, validationResult } = require('express-validator');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createIpLimiter, createUserOrIpLimiter } = require('../lib/route-rate-limits');
const pool = require('../config/database');
const { getDbDriver } = require('../config/database');
const { createNotification } = require('../utils/notifications');
const { authenticateToken, requireAdmin, requirePermission, hasPermission } = require('../middleware/auth');
const { sanitize, sanitizeText } = require('../lib/sanitize');
const { isContentDeleted, softDeleteByUser, softDeleteByModerator } = require('../lib/user-content-soft-delete');
const {
    commentCountsOnPost,
    adjustPostCommentCount,
} = require('../lib/post-counts');
const IS_POSTGRES = getDbDriver() === 'postgres';
const { findPublicUserByUsername } = require('../lib/user-lookup');
const { isSeparated, mutedFilterSql } = require('../lib/user-mutes');
const { blockIfMuted } = require('../middleware/mute-check');
const {
    adjustCommentVoteCounts,
    incrementCommentReplyCount,
    decrementCommentReplyCount,
} = require('../lib/vote-denorm');
const { withTransaction } = require('../lib/db-transaction');
const { isDuplicateKeyError } = require('../lib/db-dialect');
const { logUserActivity, logStaffAction } = require('../utils/activityLogger');

/**
 * Maximum number of @mentions honored in a single reply. Prevents a single
 * user action from fanning out into hundreds of notification rows.
 */
const MAX_MENTIONS_PER_REPLY = 10;

/**
 * Render a safe, size-bounded display name for inclusion in notification
 * message strings. Strips all HTML so a malicious display_name / username
 * cannot lead to stored XSS when rendered in a toast/inbox UI.
 */
function safeNameForNotification(...values) {
    for (const v of values) {
        if (typeof v === 'string' && v.trim().length > 0) {
            return sanitizeText(v.trim()).slice(0, 80) || 'Someone';
        }
    }
    return 'Someone';
}

function toDbFlag(value) {
    return value ? 1 : 0;
}

const router = express.Router();

router.use(methodRateLimit(
    createIpLimiter('rte-comments-read', 70, 280),
    createUserOrIpLimiter('rte-comments-write', 40, 160)
));

const commentModerationLimiter = createLimiter({
    prefix: 'rte-comments-moderation',
    windowMs: 15 * 60 * 1000,
    max: 60,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many moderation actions; please slow down.' },
});

const commentEditLimiter = createLimiter({
    prefix: 'rte-comments-edit',
    windowMs: 15 * 60 * 1000,
    max: 40,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many comment edits; please slow down.' },
});

/**
 * Rate limiter for creating comment replies — prevents reply spam/botting
 * 15 replies per minute per IP
 */
const commentReplyLimiter = createLimiter({
    prefix: 'rte-comments-reply',
    windowMs: 1 * 60 * 1000,
    max: 15,
    message: { message: 'Too many replies; please slow down.' },
});

/**
 * Rate limiter for deleting comments — prevents abuse of delete API
 * 30 deletes per minute per IP
 */
const commentDeleteLimiter = createLimiter({
    prefix: 'rte-comments-delete',
    windowMs: 1 * 60 * 1000,
    max: 30,
    message: { message: 'Too many delete requests; please slow down.' },
});

/**
 * Rate limiter for comment votes — prevents vote bombing / script-driven abuse
 * 60 votes per minute per IP.
 */
const commentVoteLimiter = createLimiter({
    prefix: 'rte-comments-vote',
    windowMs: 1 * 60 * 1000,
    max: 60,
    message: { message: 'Too many vote requests; please slow down.' },
});

/**
 * Route: Delete Comment
 *
 * Deletes a comment with permission checks:
 * - Comment author can delete their own comments
 * - Post author can delete any comment on their post
 * - Admins can delete any comment
 * 
 * @route DELETE /api/comments/:id
 * @access Private
 * @param {number} id - Comment ID
 * @returns {Object} Success message
 */
router.delete('/:id', commentDeleteLimiter, authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;

        // Get comment details
        const [comments] = await pool.execute(`
            SELECT c.*, p.author_id as post_author_id, p.slug as post_slug
            FROM comments c
            JOIN posts p ON c.post_id = p.id
            WHERE c.id = ?
        `, [id]);

        if (comments.length === 0) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        const comment = comments[0];

        const canModerateDelete = await hasPermission(req.user.id, 'comments.delete');
        const isPostAuthor = Number(req.user.id) === Number(comment.post_author_id);
        const isOwnComment = Number(req.user.id) === Number(comment.user_id);
        const canDelete = canModerateDelete || isOwnComment || isPostAuthor;

        if (!canDelete) {
            return res.status(403).json({ message: 'You do not have permission to delete this comment' });
        }

        if (isContentDeleted(comment)) {
            return res.json({ message: 'Comment already deleted', softDeleted: true });
        }

        if (commentCountsOnPost(comment)) {
            await adjustPostCommentCount(comment.post_id, -1);
        }

        const useUserDelete = isOwnComment || (isPostAuthor && !canModerateDelete);
        if (useUserDelete) {
            await softDeleteByUser(pool, 'comments', id);
            await logUserActivity(
                req.user.id,
                'comment_deleted_by_user',
                `User soft-deleted comment ID: ${id}`,
                req
            );
            bustPostCommentCache(comment.post_id, comment.post_slug);
            return res.json({ message: 'Comment deleted', softDeleted: true, deletedBy: 'user' });
        }

        await softDeleteByModerator(pool, 'comments', id);
        await logUserActivity(req.user.id, 'comment_deleted_by_moderator', `Moderator soft-deleted comment ID: ${id}`, req);
        bustPostCommentCache(comment.post_id, comment.post_slug);
        res.json({ message: 'Comment removed', softDeleted: true, deletedBy: 'moderator' });

    } catch (error) {
        console.error('Delete comment error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Add Reply to Comment
 * 
 * Creates a nested reply to an existing comment.
 * Supports user mentions and creates notifications for mentioned users.
 * 
 * @route POST /api/comments/:id/replies
 * @access Private (requires 'post.reply' permission)
 * @param {number} id - Parent comment ID
 * @param {string} content - Reply content (max 500 chars)
 * @param {Array<string>} mentions - Array of usernames to mention
 * @returns {Object} Success message and reply ID
 */
router.post('/:id/replies', commentReplyLimiter, authenticateToken, blockIfMuted, [
    body('content').notEmpty().withMessage('Reply content is required').isLength({ max: 500 }).withMessage('Reply must be less than 500 characters')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { content, mentions = [] } = req.body;
        const safeContent = typeof content === 'string' ? sanitize(content) : '';

        // Check if parent comment exists
        const [parentComments] = await pool.execute(`
            SELECT c.*, p.id as post_id, p.slug as post_slug, p.comments_locked as post_comments_locked
            FROM comments c
            JOIN posts p ON c.post_id = p.id
            WHERE c.id = ? AND (c.is_approved = TRUE OR c.user_id = ?)
        `, [id, req.user.id]);

        if (parentComments.length === 0) {
            return res.status(404).json({ message: 'Parent comment not found' });
        }

        const parentComment = parentComments[0];

        if (parentComment.post_comments_locked) {
            return res.status(403).json({ message: 'Comments are locked on this post' });
        }

        if (await isSeparated(pool, req.user.id, parentComment.user_id)) {
            return res.status(403).json({ message: 'You cannot reply to this comment' });
        }

        // New replies are approved by default; badword filter can hide them.
        let isApproved = true;
        let isHidden = false;

        if (containsBadWords(safeContent)) {
            isApproved = false;
            isHidden = true;
        }

        // Replies are auto-approved unless they contain filtered words
        const [result] = await pool.execute(
            'INSERT INTO comments (post_id, user_id, parent_id, content, is_approved, is_hidden) VALUES (?, ?, ?, ?, ?, ?)',
            [parentComment.post_id, req.user.id, id, safeContent, toDbFlag(isApproved), toDbFlag(isHidden)]
        );

        const replyId = result.insertId;
        await incrementCommentReplyCount(id);
        if (isApproved) {
            await adjustPostCommentCount(parentComment.post_id, 1);
        }

        // Create notifications for mentioned users.
        // Cap fan-out and de-duplicate usernames so one reply cannot generate
        // an unbounded number of notification rows.
        if (Array.isArray(mentions) && mentions.length > 0) {
            const uniqueMentions = Array.from(new Set(
                mentions
                    .filter(u => typeof u === 'string' && u.trim().length > 0)
                    .map(u => u.trim())
            )).slice(0, MAX_MENTIONS_PER_REPLY);

            const safeActorName = safeNameForNotification(
                req.user.display_name, req.user.first_name, req.user.username
            );

            for (const username of uniqueMentions) {
                try {
                    const mentionedUser = await findPublicUserByUsername(pool, username);

                    if (mentionedUser) {
                        const mentionedUserId = mentionedUser.id;

                        // Don't notify the commenter about their own mention
                        if (mentionedUserId !== req.user.id) {
                            await createNotification({
                                userId: mentionedUserId,
                                fromUserId: req.user.id,
                                type: 'mention',
                                title: 'You were mentioned',
                                message: `${safeActorName} mentioned you in a reply`,
                                data: { related_id: Number(parentComment.post_id) || null },
                                actionUrl: `${process.env.BASE_URL || ''}/blogs/${parentComment.post_slug}`
                            });
                        }
                    }
                } catch (error) {
                    console.error('Error creating mention notification:', error);
                }
            }
        }

        // Log reply creation activity
        await logUserActivity(req.user.id, 'comment_reply_created', `Replied to comment ID: ${id}`, req);

        bustPostCommentCache(parentComment.post_id, parentComment.post_slug);

        res.status(201).json({
            message: 'Reply added successfully',
            replyId: result.insertId
        });

    } catch (error) {
        console.error('Add reply error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Update Comment
 * 
 * Updates comment content. Only the comment author can update their own comments.
 * 
 * @route PUT /api/comments/:id
 * @access Private
 * @param {number} id - Comment ID
 * @param {string} content - Updated comment content (max 1000 top-level / 500 reply)
 * @returns {Object} Success message
 */
router.put('/:id', authenticateToken, commentEditLimiter, [
    body('content').notEmpty().withMessage('Comment content is required')
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { id } = req.params;
        const { content } = req.body;
        const safeContent = typeof content === 'string' ? sanitize(content) : '';

        // Check if comment exists and user owns it
        const [comments] = await pool.execute(
            'SELECT id, post_id, user_id, parent_id, content, is_approved, is_hidden, created_at, updated_at FROM comments WHERE id = ? AND user_id = ?',
            [id, req.user.id]
        );

        if (comments.length === 0) {
            return res.status(404).json({ message: 'Comment not found or you do not have permission to edit it' });
        }

        if (isContentDeleted(comments[0])) {
            return res.status(400).json({ message: 'This comment was deleted and cannot be edited' });
        }

        const parentId = comments[0].parent_id;
        const isReply = parentId != null && parentId !== '' && Number(parentId) !== 0;
        const maxLen = isReply ? 500 : 1000;
        if (safeContent.length > maxLen) {
            return res.status(400).json({
                message: isReply
                    ? 'Reply must be less than 500 characters'
                    : 'Comment must be less than 1000 characters'
            });
        }

        // Edits must never un-hide / auto-approve moderator-hidden content.
        const triggeredFilter = containsBadWords(safeContent);
        const wasHidden = !!(comments[0].is_hidden);
        const isHidden = triggeredFilter || wasHidden;
        const isApproved = isHidden ? false : true;

        const wasCounting = commentCountsOnPost(comments[0]);
        const willCount = commentCountsOnPost({
            ...comments[0],
            is_approved: isApproved,
            is_hidden: isHidden,
            deleted_by_user_at: comments[0].deleted_by_user_at,
            deleted_by_moderator_at: comments[0].deleted_by_moderator_at,
        });

        // Update comment
        await pool.execute(
            'UPDATE comments SET content = ?, is_approved = ?, is_hidden = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [safeContent, toDbFlag(isApproved), toDbFlag(isHidden), id]
        );

        if (wasCounting !== willCount) {
            await adjustPostCommentCount(comments[0].post_id, willCount ? 1 : -1);
        }

        // Log comment editing activity
        await logUserActivity(req.user.id, 'comment_edited', `Edited comment ID: ${id}`, req);

        bustPostCommentCache(comments[0].post_id);

        res.json({
            message: triggeredFilter
                ? 'Comment updated but hidden for moderation due to filtered words'
                : (wasHidden
                    ? 'Comment updated; it remains hidden pending moderator review'
                    : 'Comment updated successfully'),
            isHidden: isHidden
        });

    } catch (error) {
        console.error('Update comment error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Approve/Unapprove Comment
 * 
 * Admin-only endpoint to approve or reject comments for moderation.
 * 
 * @route PATCH /api/comments/:id/approve
 * @access Private (comments.approve / comments.edit)
 * @param {number} id - Comment ID
 * @param {boolean} is_approved - Approval status
 * @returns {Object} Success message
 */
router.patch('/:id/approve', authenticateToken, requirePermission('comments.approve'), commentModerationLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { is_approved } = req.body;

        // Check if comment exists
        const [comments] = await pool.execute(
            'SELECT id, post_id, user_id, parent_id, content, is_approved, is_hidden, created_at, updated_at FROM comments WHERE id = ?',
            [id]
        );

        if (comments.length === 0) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        const wasCounting = commentCountsOnPost(comments[0]);
        const willCount = commentCountsOnPost({
            ...comments[0],
            is_approved,
        });

        // Update approval status
        await pool.execute(
            'UPDATE comments SET is_approved = ? WHERE id = ?',
            [toDbFlag(is_approved), id]
        );

        if (wasCounting !== willCount) {
            await adjustPostCommentCount(comments[0].post_id, willCount ? 1 : -1);
        }

        // Log staff action for comment approval
        await logStaffAction(req.user.id, is_approved ? 'comment_approved' : 'comment_unapproved', `Comment ${is_approved ? 'approved' : 'unapproved'} by admin`, comments[0].user_id, id, req);

        bustPostCommentCache(comments[0].post_id);

        res.json({ message: `Comment ${is_approved ? 'approved' : 'unapproved'} successfully` });

    } catch (error) {
        console.error('Update comment approval error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Toggle Comment Visibility
 * 
 * Admin-only endpoint to hide or show comments.
 * Hidden comments are not visible to regular users.
 * 
 * @route PATCH /api/comments/:id/visibility
 * @access Private (comments.approve / comments.edit)
 * @param {number} id - Comment ID
 * @param {boolean} is_hidden - Visibility status
 * @returns {Object} Success message
 */
router.patch('/:id/visibility', authenticateToken, requirePermission('comments.edit'), commentModerationLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        const { is_hidden } = req.body;

        // Check if comment exists
        const [comments] = await pool.execute(
            'SELECT id, post_id, user_id, parent_id, content, is_approved, is_hidden, created_at, updated_at FROM comments WHERE id = ?',
            [id]
        );

        if (comments.length === 0) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        // Update visibility status
        await pool.execute(
            'UPDATE comments SET is_hidden = ? WHERE id = ?',
            [toDbFlag(is_hidden), id]
        );

        // Log staff action for comment visibility toggle
        await logStaffAction(req.user.id, is_hidden ? 'comment_hidden' : 'comment_shown', `Comment ${is_hidden ? 'hidden' : 'shown'} by admin`, comments[0].user_id, id, req);

        bustPostCommentCache(comments[0].post_id);

        res.json({ message: `Comment ${is_hidden ? 'hidden' : 'shown'} successfully` });

    } catch (error) {
        console.error('Update comment visibility error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get comment replies (admin only)
router.get('/:id/replies', authenticateToken, requirePermission('comments.view'), commentModerationLimiter, async (req, res) => {
    try {
        const { id } = req.params;

        // Get comment replies with user info. LIMIT bounds response size so a
        // comment with pathologically many replies cannot be used to OOM the
        // admin UI.
        const [replies] = await pool.execute(`
            SELECT r.*, u.username, u.profile_picture
            FROM comments r
            JOIN users u ON r.user_id = u.id
            WHERE r.parent_id = ?
            ORDER BY r.created_at ASC
            LIMIT 500
        `, [id]);

        res.json({ replies });

    } catch (error) {
        console.error('Get comment replies error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Add or update vote on a comment
router.post('/:id/vote', commentVoteLimiter, authenticateToken, blockIfMuted, async (req, res) => {
    try {
        const { id } = req.params;
        const { type } = req.body;

        if (!['up', 'down'].includes(type)) {
            return res.status(400).json({ message: 'Invalid vote type' });
        }

        const [comments] = await pool.execute(
            `SELECT id, user_id, post_id, deleted_by_user_at, deleted_by_moderator_at FROM comments WHERE id = ?
             AND is_hidden = FALSE
             AND (is_approved = TRUE OR user_id = ?)`,
            [id, req.user.id]
        );
        if (comments.length === 0) {
            return res.status(404).json({ message: 'Comment not found' });
        }
        if (isContentDeleted(comments[0])) {
            return res.status(400).json({ message: 'Cannot vote on a deleted comment' });
        }
        if (await isSeparated(pool, req.user.id, comments[0].user_id)) {
            return res.status(403).json({ message: 'You cannot vote on this comment' });
        }

        const result = await withTransaction(async (conn) => {
            const [existingVotes] = await conn.execute(
                'SELECT vote_type FROM comment_votes WHERE comment_id = ? AND user_id = ?',
                [id, req.user.id]
            );

            if (existingVotes.length > 0) {
                const currentVoteType = existingVotes[0].vote_type;
                if (currentVoteType === type) {
                    await conn.execute(
                        'DELETE FROM comment_votes WHERE comment_id = ? AND user_id = ?',
                        [id, req.user.id]
                    );
                    await adjustCommentVoteCounts(id, currentVoteType, null, conn);
                    return { message: 'Vote removed', action: 'removed', status: 200 };
                }
                await conn.execute(
                    'UPDATE comment_votes SET vote_type = ? WHERE comment_id = ? AND user_id = ?',
                    [type, id, req.user.id]
                );
                await adjustCommentVoteCounts(id, currentVoteType, type, conn);
                return { message: 'Vote updated', action: 'updated', status: 200 };
            }

            try {
                await conn.execute(
                    IS_POSTGRES
                        ? 'INSERT INTO comment_votes (comment_id, user_id, vote_type) VALUES (?, ?, ?) RETURNING comment_id'
                        : 'INSERT INTO comment_votes (comment_id, user_id, vote_type) VALUES (?, ?, ?)',
                    [id, req.user.id, type]
                );
                await adjustCommentVoteCounts(id, null, type, conn);
                return { message: 'Vote recorded', action: 'added', status: 201 };
            } catch (insertError) {
                if (!isDuplicateKeyError(insertError)) throw insertError;

                const [raceVotes] = await conn.execute(
                    'SELECT vote_type FROM comment_votes WHERE comment_id = ? AND user_id = ?',
                    [id, req.user.id]
                );
                if (raceVotes.length === 0) {
                    const err = new Error('Vote race could not be resolved');
                    err.status = 409;
                    throw err;
                }
                if (raceVotes[0].vote_type === type) {
                    await conn.execute(
                        'DELETE FROM comment_votes WHERE comment_id = ? AND user_id = ?',
                        [id, req.user.id]
                    );
                    await adjustCommentVoteCounts(id, type, null, conn);
                    return { message: 'Vote removed', action: 'removed', status: 200 };
                }
                const fromType = raceVotes[0].vote_type;
                await conn.execute(
                    'UPDATE comment_votes SET vote_type = ? WHERE comment_id = ? AND user_id = ?',
                    [type, id, req.user.id]
                );
                await adjustCommentVoteCounts(id, fromType, type, conn);
                return { message: 'Vote updated', action: 'updated', status: 200 };
            }
        });

        bustPostCommentCache(comments[0].post_id);

        return res.status(result.status).json({
            message: result.message,
            action: result.action,
        });
    } catch (error) {
        if (error.status === 409) {
            return res.status(409).json({ message: 'Please retry your vote' });
        }
        console.error('Comment vote error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Export Router
 * 
 * Exports the comments router for use in main server file.
 */
module.exports = router; 