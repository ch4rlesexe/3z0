/**
 * Public announcements and site settings API.
 */
const express = require('express');
const pool = require('../config/database');
const { createIpLimiter } = require('../lib/route-rate-limits');
const router = express.Router();

const announcementsLimiter = createIpLimiter('rte-announcements', 60, 240);
router.use(announcementsLimiter);

router.get('/active', announcementsLimiter, async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT id, title, message, starts_at, ends_at
            FROM announcements
            WHERE (starts_at IS NULL OR starts_at <= NOW())
              AND (ends_at IS NULL OR ends_at > NOW())
            ORDER BY created_at DESC
            LIMIT 20
        `);
        res.json({ announcements: rows || [] });
    } catch (e) {
        console.error('Announcements active error:', e);
        res.status(500).json({ announcements: [] });
    }
});

module.exports = router;
