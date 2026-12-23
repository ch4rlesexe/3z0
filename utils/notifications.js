const pool = require('../config/database');
const { sendNotificationEmail } = require('../config/email');
const { extractRelatedPostId } = require('../lib/notification-post-id');

/**
 * Creates an in-app notification and attempts to send a corresponding email based on settings.
 * 
 * @param {Object} params
 * @param {number} params.userId - Recipient user ID
 * @param {number|null} [params.fromUserId=null] - Emitting user ID
 * @param {string} params.type - Notification type ('comment', 'mention', 'wall_comment', 'system', etc.)
 * @param {string} params.title - Notification title
 * @param {string} params.message - Notification message
 * @param {Object|null} [params.data=null] - Additional JSON data
 * @param {string|null} [params.actionUrl=null] - URL for email button
 */
async function createNotification({ userId, fromUserId = null, type, title, message, data = null, actionUrl = null }) {
    try {
        // Insert into database
        let notificationData = {};
        if (data) {
            if (typeof data === 'string') {
                try {
                    notificationData = JSON.parse(data);
                } catch (_) {
                    notificationData = { raw_data: data };
                }
            } else if (typeof data === 'object') {
                notificationData = { ...data };
            }
        }
        if (actionUrl) {
            let relativeUrl = actionUrl;
            let baseUrl = (process.env.BASE_URL || '').trim();
            if (baseUrl) {
                baseUrl = baseUrl.replace(/\/+$/, '');
                if (relativeUrl.startsWith(baseUrl)) {
                    relativeUrl = relativeUrl.substring(baseUrl.length);
                }
            }
            if (relativeUrl && !relativeUrl.startsWith('/')) {
                relativeUrl = '/' + relativeUrl;
            }
            notificationData.action_url = relativeUrl;
        }
        const dataJson = Object.keys(notificationData).length > 0 ? JSON.stringify(notificationData) : null;
        const relatedPostId = extractRelatedPostId(type, notificationData);
        let result;
        try {
            const query = fromUserId
                ? `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, related_post_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`
                : `INSERT INTO notifications (user_id, type, title, message, data, related_post_id, created_at) VALUES (?, ?, ?, ?, ?, ?, NOW())`;
            const params = fromUserId
                ? [userId, fromUserId, type, title, message, dataJson, relatedPostId]
                : [userId, type, title, message, dataJson, relatedPostId];
            [result] = await pool.execute(query, params);
        } catch (colErr) {
            if (!String(colErr.message || '').includes('Unknown column')) throw colErr;
            const query = fromUserId
                ? `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, created_at) VALUES (?, ?, ?, ?, ?, ?, NOW())`
                : `INSERT INTO notifications (user_id, type, title, message, data, created_at) VALUES (?, ?, ?, ?, ?, NOW())`;
            const params = fromUserId
                ? [userId, fromUserId, type, title, message, dataJson]
                : [userId, type, title, message, dataJson];
            [result] = await pool.execute(query, params);
        }

        // Fetch user email to send email notification
        const [users] = await pool.execute('SELECT username, email FROM users WHERE id = ?', [userId]);
        if (users.length > 0) {
            const user = users[0];
            // Only send if it's not a generic system notification, or if it explicitly has actionUrl (like contact reply)
            // Note: email.js already checks settings.notify_* inside sendNotificationEmail based on type!
            if (user.email) {
                // Determine action label
                let actionLabel = 'View on 3Z0';
                if (type === 'comment' || type === 'wall_reply') actionLabel = 'View Comment';
                else if (type === 'wall_comment') actionLabel = 'View Wall';
                else if (type === 'mention') actionLabel = 'View Mention';
                
                // Do not await to avoid blocking the HTTP response
                sendNotificationEmail(user.email, user.username, type, title, message, actionUrl, actionLabel).catch(err => {
                    console.error('Failed to send notification email:', err);
                });
            }
        }

        return result.insertId;
    } catch (err) {
        console.error('Error creating notification:', err);
        return null;
    }
}

/**
 * Mark a co-author invite notification resolved after accept/reject.
 * @param {number} userId
 * @param {number} invitationId post_coauthors row id
 * @param {'accepted'|'rejected'} resolution
 */
async function markCoauthorInviteNotificationRead(userId, invitationId, resolution = 'accepted') {
    const inviteId = Number(invitationId);
    if (!userId || !Number.isFinite(inviteId)) return;
    const resolved = resolution === 'rejected' ? 'rejected' : 'accepted';
    const message = resolved === 'accepted'
        ? 'You accepted this co-author invitation.'
        : 'You declined this co-author invitation.';

    try {
        const [rows] = await pool.execute(
            `SELECT id, data FROM notifications
             WHERE user_id = ? AND type = 'coauthor_invite'`,
            [userId]
        );
        const list = Array.isArray(rows) ? rows : [];
        for (const row of list) {
            let data = {};
            if (row.data) {
                if (typeof row.data === 'string') {
                    try { data = JSON.parse(row.data); } catch (_) { data = {}; }
                } else if (typeof row.data === 'object') {
                    data = { ...row.data };
                }
            }
            if (Number(data.invitation_id) !== inviteId) continue;
            data.resolved = resolved;
            await pool.execute(
                'UPDATE notifications SET is_read = 1, message = ?, data = ? WHERE id = ?',
                [message, JSON.stringify(data), row.id]
            );
            return;
        }
    } catch (err) {
        console.error('markCoauthorInviteNotificationRead:', err);
    }
}

module.exports = { createNotification, markCoauthorInviteNotificationRead };
