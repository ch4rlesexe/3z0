/**
 * Notifications Routes Module
 * 
 * Handles user notification management:
 * - Get paginated notifications with filtering
 * - Mark notifications as read (single or all)
 * - Get unread notification count
 * - Delete notifications
 * 
 * @module routes/notifications
 * @requires express
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createUserOrIpLimiter } = require('../lib/route-rate-limits');
const pool = require('../config/database');
const { sanitize, sanitizeText } = require('../lib/sanitize');
const { getDbDriver } = require('../config/database');
const { logUserActivity } = require('../utils/activityLogger');
const { mutedFilterSql } = require('../lib/user-mutes');
const { requireNumericParams } = require('../lib/param-guards');

requireNumericParams(router, ['id']);

const notificationReadLimiter = createLimiter({
    prefix: 'rte-notifications-read',
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => (req.user && req.user.id ? `user:${req.user.id}` : `ip:${req.ip}`),
    message: { message: 'Too many requests. Please slow down.' },
});

const notificationMutateLimiter = createLimiter({
    prefix: 'rte-notifications-mutate',
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: (req) => (req.user && req.user.id ? `user:${req.user.id}` : `ip:${req.ip}`),
    message: { message: 'Too many requests. Please slow down.' },
});

router.use(methodRateLimit(
    createUserOrIpLimiter('rte-notifications-list', 80, 300),
    createUserOrIpLimiter('rte-notifications-mutate-router', 35, 140)
));

/**
 * Route: Get User Notifications
 *
 * Retrieves paginated notifications for the authenticated user.
 * Supports filtering by type and read status.
 * 
 * @route GET /api/notifications
 * @access Private
 * @param {number} page - Page number (default: 1)
 * @param {number} limit - Items per page (default: 30)
 * @param {string} type - Filter by notification type (optional)
 * @param {string} readStatus - Filter by read status: 'read' or 'unread' (optional)
 * @returns {Object} Notifications array and pagination info
 */
router.get('/', authenticateToken, notificationReadLimiter, async (req, res) => {
    try {
        // Ensure page is at least 1 to prevent negative offsets
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const requestedLimit = parseInt(req.query.limit) || 30;
        const limit = Math.min(Math.max(requestedLimit, 1), 100); // clamp to prevent abuse and memory exhaustion
        const offset = (page - 1) * limit;
        
        // Ensure type and readStatus are strictly strings (Express can parse repeated query params as arrays)
        const type = typeof req.query.type === 'string' ? req.query.type : undefined;
        const readStatus = typeof req.query.readStatus === 'string' ? req.query.readStatus : undefined;

        let whereClause = 'WHERE n.user_id = ?' + mutedFilterSql('n.from_user_id', req.user.id);
        let params = [req.user.id];

        // Type filter
        if (type) {
            whereClause += ' AND n.type = ?';
            params.push(type);
        }

        // Read status filter
        if (readStatus === 'read') {
            whereClause += ' AND n.is_read = 1';
        } else if (readStatus === 'unread') {
            whereClause += ' AND (n.is_read = 0 OR n.is_read IS NULL)';
        }

        // Execute queries in parallel for better performance
        const isPostgres = getDbDriver() === 'postgres';
        const notificationsSql = isPostgres
            ? `
                SELECT
                    n.id,
                    n.user_id,
                    n.from_user_id,
                    n.type,
                    n.title,
                    n.message,
                    n.data,
                    n.is_read,
                    CASE WHEN n.data IS NOT NULL THEN n.data->>'action_url' ELSE NULL END as action_url,
                    n.created_at,
                    u.username as from_username,
                    u.display_name as from_display_name,
                    u.profile_picture as from_avatar,
                    CASE WHEN n.data IS NOT NULL THEN n.data->>'related_id' ELSE NULL END as related_id,
                    p.slug as post_slug
                FROM notifications n
                LEFT JOIN users u ON n.from_user_id = u.id
                LEFT JOIN posts p ON p.id = n.related_post_id
                ${whereClause}
                ORDER BY n.created_at DESC
                LIMIT ? OFFSET ?
            `
            : `
                SELECT
                    n.id,
                    n.user_id,
                    n.from_user_id,
                    n.type,
                    n.title,
                    n.message,
                    n.data,
                    n.is_read,
                    CASE
                        WHEN JSON_VALID(n.data) THEN JSON_UNQUOTE(JSON_EXTRACT(n.data, '$.action_url'))
                        ELSE NULL
                    END as action_url,
                    n.created_at,
                    u.username as from_username,
                    u.display_name as from_display_name,
                    u.profile_picture as from_avatar,
                    CASE
                        WHEN JSON_VALID(n.data) THEN JSON_UNQUOTE(JSON_EXTRACT(n.data, '$.related_id'))
                        ELSE NULL
                    END as related_id,
                    p.slug as post_slug
                FROM notifications n
                LEFT JOIN users u ON n.from_user_id = u.id
                LEFT JOIN posts p ON p.id = n.related_post_id
                ${whereClause}
                ORDER BY n.created_at DESC
                LIMIT ? OFFSET ?
            `;

        const [countResult, notifications] = await Promise.all([
            pool.execute(
                `SELECT COUNT(*) as total FROM notifications n ${whereClause}`,
                params
            ),
            pool.execute(notificationsSql, [...params, limit, offset])
        ]);
        
        const totalNotifications = countResult[0][0].total;
        const totalPages = Math.ceil(totalNotifications / limit);

        // Defense-in-depth: strip/escape any HTML that may have slipped into
        // notification rows. `sanitizeText` removes tags entirely which is
        // what we want for plain-text message/username fields.
        const safeNotifications = (notifications[0] || []).map((n) => ({
            ...n,
            title: typeof n.title === 'string' ? sanitizeText(n.title) : n.title,
            message: typeof n.message === 'string' ? sanitizeText(n.message) : n.message,
            from_username: typeof n.from_username === 'string' ? sanitizeText(n.from_username) : n.from_username,
            from_display_name: typeof n.from_display_name === 'string' ? sanitizeText(n.from_display_name) : n.from_display_name
        }));

        res.json({ 
            notifications: safeNotifications,
            pagination: {
                currentPage: page,
                totalPages,
                totalNotifications,
                hasPrev: page > 1,
                hasNext: page < totalPages
            }
        });
    } catch (error) {
        console.error('Error fetching notifications:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Mark all notifications as read (must be before /:id/read so "read-all" is not captured as id)
router.patch('/read-all', authenticateToken, notificationMutateLimiter, async (req, res) => {
    try {
        await pool.execute(`
            UPDATE notifications 
            SET is_read = 1 
            WHERE user_id = ?
        `, [req.user.id]);

        // Log all notifications read activity
        await logUserActivity(req.user.id, 'notifications_all_read', 'Marked all notifications as read', req);

        res.json({ message: 'All notifications marked as read' });
    } catch (error) {
        console.error('Error marking all notifications as read:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Mark Notification as Read
 * 
 * Marks a single notification as read.
 * 
 * @route PATCH /api/notifications/:id/read
 * @access Private
 * @param {number} id - Notification ID
 * @returns {Object} Success message
 */
router.patch('/:id/read', authenticateToken, notificationReadLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        
        const [result] = await pool.execute(`
            UPDATE notifications 
            SET is_read = 1 
            WHERE id = ? AND user_id = ?
        `, [id, req.user.id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Notification not found' });
        }

        // Log notification read activity
        await logUserActivity(req.user.id, 'notification_read', `Marked notification ID: ${id} as read`, req);

        res.json({ message: 'Notification marked as read' });
    } catch (error) {
        console.error('Error marking notification as read:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Get Unread Notification Count
 * 
 * Returns the count of unread notifications for quick badge display.
 * Optimized query for performance.
 * 
 * @route GET /api/notifications/unread-count
 * @access Private
 * @returns {Object} Unread notification count
 */
router.get('/unread-count', authenticateToken, notificationReadLimiter, async (req, res) => {
    try {
        const [result] = await pool.execute(`
            SELECT COUNT(*) as count
            FROM notifications n
            WHERE n.user_id = ? AND (n.is_read = 0 OR n.is_read IS NULL)${mutedFilterSql('n.from_user_id', req.user.id)}
        `, [req.user.id]);

        res.json({ count: result[0].count });
    } catch (error) {
        console.error('Error getting unread count:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Delete notification
router.delete('/:id', authenticateToken, notificationMutateLimiter, async (req, res) => {
    try {
        const { id } = req.params;
        
        const [result] = await pool.execute(`
            DELETE FROM notifications 
            WHERE id = ? AND user_id = ?
        `, [id, req.user.id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Notification not found' });
        }

        // Log notification deletion activity
        await logUserActivity(req.user.id, 'notification_deleted', `Deleted notification ID: ${id}`, req);

        res.json({ message: 'Notification deleted' });
    } catch (error) {
        console.error('Error deleting notification:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Export Router
 * 
 * Exports the notifications router for use in main server file.
 */
module.exports = router; 