/**
 * Follows Routes Module
 * 
 * Handles user follow/unfollow functionality and social features:
 * - Follow/unfollow users
 * - Get followers and following lists
 * - Check follow status
 * - Update notification preferences
 * - Get activity feed from followed users
 * 
 * @module routes/follows
 * @requires express
 */

const express = require('express');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const pool = require('../config/database');
const { getDbDriver } = require('../config/database');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createIpLimiter } = require('../lib/route-rate-limits');
const { sanitizeText } = require('../lib/sanitize');
const IS_POSTGRES = getDbDriver() === 'postgres';
const { findPublicUserByUsername } = require('../lib/user-lookup');
const { logUserActivity } = require('../utils/activityLogger');
const { adjustUserStat } = require('../lib/profile-stats');
const { isSeparated, mutedFilterSql } = require('../lib/user-mutes');

/**
 * Build a safe notification_preferences object from arbitrary client JSON.
 */
const ALLOWED_NOTIFICATION_KEYS = ['posts', 'comments', 'wall_posts'];
function sanitizeNotificationPrefs(input, defaults = { posts: true, comments: true, wall_posts: true }) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return defaults;
    const out = { ...defaults };
    for (const key of ALLOWED_NOTIFICATION_KEYS) {
        if (key in input) out[key] = !!input[key];
    }
    return out;
}

const router = express.Router();

router.use(methodRateLimit(
    createIpLimiter('rte-follows-read', 70, 280),
    createIpLimiter('rte-follows-write', 25, 100)
));

// Rate limiting for follow requests
const followLimiter = createLimiter({
    prefix: 'rte-follows',
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 10, // limit each IP to 10 requests per windowMs
    message: 'Too many follow requests, please slow down',
});

const followReadLimiter = createLimiter({
    prefix: 'rte-follows-read',
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many requests. Please slow down.' },
});

const followPrefsLimiter = createLimiter({
    prefix: 'rte-follows-prefs',
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many preference updates. Please slow down.' },
});

/**
 * Route: Follow User
 * 
 * Creates a follow relationship between the authenticated user and target user.
 * Creates a notification for the followed user.
 * 
 * @route POST /api/follows/:username
 * @access Private
 * @param {string} username - Username of user to follow
 * @param {Object} notification_preferences - Notification preferences (optional)
 * @returns {Object} Success message
 */
router.post('/:username', followLimiter, authenticateToken, async (req, res) => {
    try {
        const { username } = req.params;
        const { notification_preferences } = req.body || {};

        const targetUser = await findPublicUserByUsername(pool, username);

        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const followingId = targetUser.id;

        // Check if already following
        if (req.user.id === followingId) {
            return res.status(400).json({ message: 'Cannot follow yourself' });
        }

        // Cannot follow someone you've ignored or who has ignored you
        if (await isSeparated(pool, req.user.id, followingId)) {
            return res.status(403).json({ message: 'You cannot follow this user' });
        }

        // Create follow relationship with sanitized preferences
        const safePrefs = sanitizeNotificationPrefs(notification_preferences);
        let createdFollow = false;
        try {
            const [insertResult] = await pool.execute(
                IS_POSTGRES
                    ? `INSERT INTO follows (follower_id, following_id, notification_preferences)
                       VALUES (?, ?, ?) ON CONFLICT (follower_id, following_id) DO NOTHING RETURNING following_id`
                    : `INSERT IGNORE INTO follows (follower_id, following_id, notification_preferences)
                       VALUES (?, ?, ?)`,
                [req.user.id, followingId, JSON.stringify(safePrefs)]
            );
            createdFollow = Number(insertResult?.affectedRows || 0) > 0;
        } catch (insertError) {
            const isDuplicate =
                insertError &&
                (
                    insertError.code === '23505' || // PostgreSQL unique_violation
                    insertError.code === 'ER_DUP_ENTRY' // MySQL duplicate entry
                );
            if (!isDuplicate) throw insertError;
        }

        // Check if relationship exists now (idempotent under concurrent clicks).
        const [existingFollows] = await pool.execute(
            'SELECT follower_id FROM follows WHERE follower_id = ? AND following_id = ?',
            [req.user.id, followingId]
        );
        if (existingFollows.length === 0) {
            return res.status(500).json({ message: 'Failed to follow user' });
        }

        if (!createdFollow) {
            return res.status(200).json({ message: 'Already following this user' });
        }

        await adjustUserStat(followingId, 'followers_count', 1);
        await adjustUserStat(req.user.id, 'following_count', 1);

        // Create notification
        const [followerUser] = await pool.execute(
            'SELECT display_name, username FROM users WHERE id = ?',
            [req.user.id]
        );

        // Strip any residual HTML/JS from display names before embedding in
        // notification text. display names are sanitized on write, but we
        // defend-in-depth here in case historical rows contain stored XSS.
        const rawDisplayName = followerUser[0].display_name || followerUser[0].username || '';
        const displayName = sanitizeText(String(rawDisplayName)).slice(0, 80) || 'Someone';

        await pool.execute(`
            INSERT INTO notifications (user_id, from_user_id, type, title, message)
            VALUES (?, ?, 'follow', ?, ?)
        `, [followingId, req.user.id, 'New Follower', `${displayName} started following you`]);

        // Log follow activity
        await logUserActivity(req.user.id, 'user_followed', `Started following ${username}`, req);

        res.status(201).json({ message: 'Successfully followed user' });
    } catch (error) {
        console.error('Error following user:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Unfollow User
 * 
 * Removes the follow relationship between users.
 * 
 * @route DELETE /api/follows/:username
 * @access Private
 * @param {string} username - Username of user to unfollow
 * @returns {Object} Success message
 */
router.delete('/:username', followLimiter, authenticateToken, async (req, res) => {
    try {
        const { username } = req.params;

        const targetUser = await findPublicUserByUsername(pool, username);

        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const followingId = targetUser.id;

        const [del] = await pool.execute(
            'DELETE FROM follows WHERE follower_id = ? AND following_id = ?',
            [req.user.id, followingId]
        );
        const removed = del.affectedRows ?? del.rowCount ?? 0;
        if (removed) {
            await adjustUserStat(followingId, 'followers_count', -1);
            await adjustUserStat(req.user.id, 'following_count', -1);
        }

        // Log unfollow activity
        await logUserActivity(req.user.id, 'user_unfollowed', `Stopped following ${username}`, req);

        res.json({ message: 'Successfully unfollowed user' });
    } catch (error) {
        console.error('Error unfollowing user:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Get User's Followers
 * 
 * Retrieves paginated list of users following the specified user.
 * Includes mutual follow status if authenticated user is viewing.
 * 
 * @route GET /api/follows/:username/followers
 * @access Public (optional authentication for mutual follow status)
 * @param {string} username - Username to get followers for
 * @param {number} page - Page number (default: 1)
 * @param {number} limit - Items per page (default: 20)
 * @returns {Object} Followers list and pagination info
 */
router.get('/:username/followers', followReadLimiter, optionalAuth, async (req, res) => {
    try {
        const { username } = req.params;
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;

        const profileUser = await findPublicUserByUsername(pool, username);

        if (!profileUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const userId = profileUser.id;

        // Check if profile owner has hidden their followers list.
        // If the column is missing or the query fails for any reason, we
        // FAIL CLOSED (treat as hidden) unless the viewer IS the profile
        // owner. Previously this fell open on error which could leak
        // privacy-hidden lists during schema drift.
        const isSelf = req.user && req.user.id === userId;
        if (!isSelf) {
            try {
                const [ownerRows] = await pool.execute(
                    'SELECT hide_followers FROM users WHERE id = ?',
                    [userId]
                );
                if (ownerRows.length > 0 && ownerRows[0].hide_followers) {
                    return res.status(403).json({
                        message: 'This user has hidden their followers list',
                        hidden: true
                    });
                }
            } catch (e) {
                console.error('hide_followers check failed, failing closed:', e && e.message);
                return res.status(403).json({
                    message: 'This user has hidden their followers list',
                    hidden: true
                });
            }
        }

        // Get followers
        const [followers] = await pool.execute(`
            SELECT 
                u.id, u.username, u.display_name, u.profile_picture, u.bio,
                f.created_at as followed_at,
                CASE WHEN f2.follower_id IS NOT NULL THEN TRUE ELSE FALSE END as is_following_back
            FROM follows f
            JOIN users u ON f.follower_id = u.id
            LEFT JOIN follows f2 ON f2.follower_id = ? AND f2.following_id = f.follower_id
            WHERE f.following_id = ?
            ORDER BY f.created_at DESC
            LIMIT ? OFFSET ?
        `, [req.user?.id || 0, userId, limit, offset]);

        // Get total count
        const [countResult] = await pool.execute(
            'SELECT COUNT(*) as count FROM follows WHERE following_id = ?',
            [userId]
        );

        res.json({
            followers,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total: countResult[0].count,
                pages: Math.ceil(countResult[0].count / limit)
            }
        });
    } catch (error) {
        console.error('Error fetching followers:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Get Users That User Is Following
 * 
 * Retrieves paginated list of users that the specified user is following.
 * Includes mutual follow status if authenticated user is viewing.
 * 
 * @route GET /api/follows/:username/following
 * @access Public (optional authentication for mutual follow status)
 * @param {string} username - Username to get following list for
 * @param {number} page - Page number (default: 1)
 * @param {number} limit - Items per page (default: 20)
 * @returns {Object} Following list and pagination info
 */
router.get('/:username/following', followReadLimiter, optionalAuth, async (req, res) => {
    try {
        const { username } = req.params;
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;

        const profileUser = await findPublicUserByUsername(pool, username);

        if (!profileUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const userId = profileUser.id;

        // Check if profile owner has hidden their following list.
        // Fail closed on query errors — do not leak hidden lists when
        // the DB schema is mid-migration or otherwise inconsistent.
        const isSelf = req.user && req.user.id === userId;
        if (!isSelf) {
            try {
                const [ownerRows] = await pool.execute(
                    'SELECT hide_following FROM users WHERE id = ?',
                    [userId]
                );
                if (ownerRows.length > 0 && ownerRows[0].hide_following) {
                    return res.status(403).json({
                        message: 'This user has hidden who they follow',
                        hidden: true
                    });
                }
            } catch (e) {
                console.error('hide_following check failed, failing closed:', e && e.message);
                return res.status(403).json({
                    message: 'This user has hidden who they follow',
                    hidden: true
                });
            }
        }

        // Get following
        const [following] = await pool.execute(`
            SELECT 
                u.id, u.username, u.display_name, u.profile_picture, u.bio,
                f.created_at as followed_at,
                CASE WHEN f2.follower_id IS NOT NULL THEN TRUE ELSE FALSE END as is_following_back
            FROM follows f
            JOIN users u ON f.following_id = u.id
            LEFT JOIN follows f2 ON f2.follower_id = ? AND f2.following_id = f.following_id
            WHERE f.follower_id = ?
            ORDER BY f.created_at DESC
            LIMIT ? OFFSET ?
        `, [req.user?.id || 0, userId, limit, offset]);

        // Get total count
        const [countResult] = await pool.execute(
            'SELECT COUNT(*) as count FROM follows WHERE follower_id = ?',
            [userId]
        );

        res.json({
            following,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total: countResult[0].count,
                pages: Math.ceil(countResult[0].count / limit)
            }
        });
    } catch (error) {
        console.error('Error fetching following:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Check Follow Status
 * 
 * Checks if the authenticated user is following the specified user.
 * Returns follow status and notification preferences if following.
 * 
 * @route GET /api/follows/:username/status
 * @access Private
 * @param {string} username - Username to check follow status for
 * @returns {Object} Follow status and notification preferences
 */
router.get('/:username/status', followReadLimiter, authenticateToken, async (req, res) => {
    try {
        const { username } = req.params;

        const targetUser = await findPublicUserByUsername(pool, username);

        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const followingId = targetUser.id;

        // Check follow status
        const [follows] = await pool.execute(
            'SELECT id, notification_preferences FROM follows WHERE follower_id = ? AND following_id = ?',
            [req.user.id, followingId]
        );

        if (follows.length === 0) {
            return res.json({ isFollowing: false });
        }

        // Robustly parse notifications
        let notifications = { posts: true, comments: true, wall_posts: true };
        try {
            if (follows[0].notification_preferences) {
                const parsed = typeof follows[0].notification_preferences === 'string' 
                    ? JSON.parse(follows[0].notification_preferences) 
                    : follows[0].notification_preferences;
                notifications = { ...notifications, ...parsed };
            }
        } catch (e) {
            console.error('Follow preferences parse error:', e);
        }

        res.json({
            isFollowing: true,
            notifications
        });
    } catch (error) {
        console.error('Error checking follow status:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Update Notification Preferences
 * 
 * Updates notification preferences for a specific follow relationship.
 * Allows users to customize which notifications they receive from followed users.
 * 
 * @route PATCH /api/follows/:username/preferences
 * @access Private
 * @param {string} username - Username of user to update preferences for
 * @param {Object} notification_preferences - Notification preference settings
 * @returns {Object} Success message
 */
router.patch('/:username/preferences', followPrefsLimiter, authenticateToken, async (req, res) => {
    try {
        const { username } = req.params;
        const { notification_preferences } = req.body || {};

        const targetUser = await findPublicUserByUsername(pool, username);

        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const followingId = targetUser.id;

        // Update preferences (sanitize first to prevent unbounded JSON blobs).
        const safePrefs = sanitizeNotificationPrefs(notification_preferences);
        await pool.execute(`
            UPDATE follows
            SET notification_preferences = ?
            WHERE follower_id = ? AND following_id = ?
        `, [JSON.stringify(safePrefs), req.user.id, followingId]);

        // Log follow preferences update activity
        await logUserActivity(req.user.id, 'follow_preferences_updated', `Updated notification preferences for ${username}`, req);

        res.json({ message: 'Notification preferences updated' });
    } catch (error) {
        console.error('Error updating notification preferences:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Route: Get Activity Feed
 * 
 * Retrieves activity feed from users that the authenticated user follows.
 * Includes posts and wall messages from followed users.
 * 
 * @route GET /api/follows/feed
 * @access Private
 * @param {number} page - Page number (default: 1)
 * @param {number} limit - Items per page (default: 20)
 * @returns {Object} Activities array
 */
router.get('/feed', followReadLimiter, authenticateToken, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
        const offset = (page - 1) * limit;

        // Get activities from followed users
        const [activities] = await pool.execute(`
            SELECT 
                'post' as type,
                p.id as activity_id,
                p.title,
                p.excerpt,
                p.created_at,
                u.id as user_id,
                u.username,
                u.display_name,
                u.profile_picture
            FROM posts p
            JOIN users u ON p.author_id = u.id
            JOIN follows f ON f.following_id = u.id
            WHERE f.follower_id = ? AND p.status = 'published'${mutedFilterSql('u.id', req.user.id)}
            
            UNION ALL
            
            SELECT 
                'wall_post' as type,
                wm.id as activity_id,
                CONCAT('Posted on ', COALESCE(u2.display_name, u2.username), '''s wall') as title,
                wm.message as excerpt,
                wm.created_at,
                u.id as user_id,
                u.username,
                u.display_name,
                u.profile_picture
            FROM wall_messages wm
            JOIN users u ON wm.author_id = u.id
            JOIN users u2 ON wm.user_id = u2.id
            JOIN follows f ON f.following_id = u.id
            WHERE f.follower_id = ?
              AND wm.is_hidden = FALSE
              AND wm.deleted_by_user_at IS NULL
              AND wm.deleted_by_moderator_at IS NULL${mutedFilterSql('u.id', req.user.id)}
            
            ORDER BY created_at DESC
            LIMIT ? OFFSET ?
        `, [req.user.id, req.user.id, limit, offset]);

        res.json({ activities });
    } catch (error) {
        console.error('Error fetching feed:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * Export Router
 * 
 * Exports the follows router for use in main server file.
 */
module.exports = router; 