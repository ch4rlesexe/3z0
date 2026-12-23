/**
 * Per-user ignore/block routes (`/api/ignore`).
 *
 * Hiding content and blocking interaction between two users.
 * Distinct from staff "mute" (`users.is_muted`) enforced by `blockIfMuted`.
 *
 * @module routes/ignore
 */

const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const pool = require('../config/database');
const { getDbDriver } = require('../config/database');
const { createLimiter } = require('../lib/rate-limit');
const { methodRateLimit, createIpLimiter } = require('../lib/route-rate-limits');
const { findPublicUserByUsername } = require('../lib/user-lookup');
const { logUserActivity } = require('../utils/activityLogger');
const { isMuting } = require('../lib/user-mutes');

const IS_POSTGRES = getDbDriver() === 'postgres';
const router = express.Router();

router.use(methodRateLimit(
    createIpLimiter('rte-ignore-read', 70, 280),
    createIpLimiter('rte-ignore-write', 25, 100)
));

const ignoreWriteLimiter = createLimiter({
    prefix: 'rte-ignore-write',
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many requests. Please slow down.' },
});

const ignoreReadLimiter = createLimiter({
    prefix: 'rte-ignore-read',
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => (req.user && req.user.id) ? `user:${req.user.id}` : `ip:${req.ip}`,
    message: { message: 'Too many requests. Please slow down.' },
});

/**
 * @route GET /api/ignore
 * @access Private
 */
router.get('/', ignoreReadLimiter, authenticateToken, async (req, res) => {
    try {
        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
        const offset = (page - 1) * limit;

        const [rows] = await pool.execute(`
            SELECT u.id, u.username, u.display_name, u.profile_picture, u.bio,
                   m.created_at AS ignored_at
            FROM user_mutes m
            JOIN users u ON m.muted_id = u.id
            WHERE m.muter_id = ?
            ORDER BY m.created_at DESC
            LIMIT ? OFFSET ?
        `, [req.user.id, limit, offset]);

        const [countResult] = await pool.execute(
            'SELECT COUNT(*) as count FROM user_mutes WHERE muter_id = ?',
            [req.user.id]
        );

        res.json({
            ignored: rows,
            pagination: {
                page,
                limit,
                total: countResult[0].count,
                pages: Math.ceil(countResult[0].count / limit),
            },
        });
    } catch (error) {
        console.error('Error listing ignored users:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * @route GET /api/ignore/:username/status
 * @access Private
 */
router.get('/:username/status', ignoreReadLimiter, authenticateToken, async (req, res) => {
    try {
        const targetUser = await findPublicUserByUsername(pool, req.params.username);
        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }
        const isIgnored = await isMuting(pool, req.user.id, targetUser.id);
        res.json({ isIgnored });
    } catch (error) {
        console.error('Error checking ignore status:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * @route POST /api/ignore/:username
 * @access Private
 */
router.post('/:username', ignoreWriteLimiter, authenticateToken, async (req, res) => {
    try {
        const targetUser = await findPublicUserByUsername(pool, req.params.username);
        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        const targetId = targetUser.id;
        if (targetId === req.user.id) {
            return res.status(400).json({ message: 'You cannot ignore yourself' });
        }

        try {
            await pool.execute(
                IS_POSTGRES
                    ? `INSERT INTO user_mutes (muter_id, muted_id) VALUES (?, ?)
                       ON CONFLICT (muter_id, muted_id) DO NOTHING`
                    : 'INSERT IGNORE INTO user_mutes (muter_id, muted_id) VALUES (?, ?)',
                [req.user.id, targetId]
            );
        } catch (insertError) {
            const isDuplicate =
                insertError &&
                (insertError.code === '23505' || insertError.code === 'ER_DUP_ENTRY');
            if (!isDuplicate) throw insertError;
        }

        await logUserActivity(req.user.id, 'user_ignored', `Ignored ${req.params.username}`, req);

        res.status(201).json({ message: 'User ignored', isIgnored: true });
    } catch (error) {
        console.error('Error ignoring user:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

/**
 * @route DELETE /api/ignore/:username
 * @access Private
 */
router.delete('/:username', ignoreWriteLimiter, authenticateToken, async (req, res) => {
    try {
        const targetUser = await findPublicUserByUsername(pool, req.params.username);
        if (!targetUser) {
            return res.status(404).json({ message: 'User not found' });
        }

        await pool.execute(
            'DELETE FROM user_mutes WHERE muter_id = ? AND muted_id = ?',
            [req.user.id, targetUser.id]
        );

        await logUserActivity(req.user.id, 'user_unignored', `Unignored ${req.params.username}`, req);

        res.json({ message: 'User unignored', isIgnored: false });
    } catch (error) {
        console.error('Error unignoring user:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

module.exports = router;
