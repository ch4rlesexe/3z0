/**
 * Analytics Routes Module
 * 
 * Handles analytics and tracking functionality:
 * - Page view tracking (public endpoint)
 * - Event tracking
 * - Admin analytics dashboard data
 * - User engagement metrics
 * - Traffic and visitor statistics
 * 
 * @module routes/analytics
 * @requires express
 */

const express = require('express');
const { createLimiter } = require('../lib/rate-limit');
const { requireNumericParams } = require('../lib/param-guards');
const { createIpLimiter, createAnalyticsIngestIpLimiter, methodRateLimit } = require('../lib/route-rate-limits');
const { silentAnalyticsIngestHandler } = require('../lib/analytics-ingest');
const { getRedisClient } = require('../config/redis');
const pool = require('../config/database');
const { authenticateToken, optionalAuth, requireAdmin, hasPermission } = require('../middleware/auth');
const { getDbDriver } = require('../config/database');
const {
    getCachedDashboard,
    setCachedDashboard,
} = require('../lib/analytics-cache');
const { enqueuePageView, enqueueEvent, enqueueSearchQuery } = require('../lib/analytics-queue');

const router = express.Router();
requireNumericParams(router, ['userId']);

router.use(methodRateLimit(
    createIpLimiter('rte-analytics-public-read', 45, 180),
    createAnalyticsIngestIpLimiter('rte-analytics-public-write', 120, 400)
));

const _truncate = (val, max) => (typeof val === 'string' ? val.slice(0, max) : null);

async function ingestAnalyticsEvent(body, authenticatedUserId) {
    const { session_id, event_type, event_data } = body || {};
    const safeEventType = _truncate(event_type, 100);
    if (!safeEventType) return false;

    const params = [
        _truncate(session_id, 128) || `session_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
        authenticatedUserId,
        safeEventType,
        event_data ? JSON.stringify(event_data).slice(0, 4096) : null,
    ];

    await enqueueEvent(params);
    return true;
}

/**
 * Rate limiter for analytics tracking endpoints (prevents flooding page_views / events)
 * 60 track requests per minute per IP
 */
const analyticsTrackLimiter = createLimiter({
    prefix: 'rte-analytics-track',
    windowMs: 1 * 60 * 1000,
    max: 300,
    handler: silentAnalyticsIngestHandler,
});

/**
 * Route: Track Page View
 * 
 * Public endpoint for tracking page views.
 * Collects visitor data including location, device, and session information.
 * No authentication required to allow anonymous tracking.
 * 
 * @route POST /api/analytics/track
 * @access Public
 * @param {string} page_url - URL of the viewed page
 * @param {string} session_id - Unique session identifier
 * @param {number} user_id - User ID if authenticated (optional)
 * @param {string} ip_address - Visitor IP address
 * @param {string} user_agent - Browser user agent string
 * @param {string} referrer - Referrer URL (optional)
 * @param {string} country - Visitor country (optional)
 * @param {string} region - Visitor region (optional)
 * @param {string} city - Visitor city (optional)
 * @param {string} device_type - Device type (mobile/desktop/tablet) (optional)
 * @param {string} browser - Browser name (optional)
 * @param {string} os - Operating system (optional)
 * @param {number} view_duration - Time spent on page in seconds (optional)
 * @returns {Object} Success message
 */
router.post('/track', analyticsTrackLimiter, optionalAuth, async (req, res) => {
    try {
        const body = req.body || {};
        const {
            page_url, session_id, user_agent, referrer,
            country, region, city, device_type, browser, os, view_duration
        } = body;
        const authenticatedUserId = req.user?.id || null;

        // Use server-detected IP instead of trusting client-supplied value
        const safeIp = req.ip || null;
        // Truncate strings to prevent storage abuse
        const truncate = (val, max) => (typeof val === 'string' ? val.slice(0, max) : null);

        // Convert undefined values to null for database, but ensure required fields are never null
        const params = [
            truncate(page_url, 2048) || '/unknown',
            truncate(session_id, 128) || `session_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
            authenticatedUserId,
            safeIp,
            truncate(user_agent, 512),
            truncate(referrer, 2048),
            truncate(country, 100),
            truncate(region, 100),
            truncate(city, 100),
            truncate(device_type, 50),
            truncate(browser, 100),
            truncate(os, 100),
            view_duration || 0
        ];

        await enqueuePageView(params);

        res.status(204).end();
    } catch (error) {
        console.error('Track page view error:', error);
        res.status(204).end();
    }
});

/**
 * Route: Track Event
 * 
 * Public endpoint for tracking custom events (clicks, interactions, etc.).
 * Used for detailed user behavior analytics.
 * 
 * @route POST /api/analytics/event
 * @access Public
 * @param {string} session_id - Unique session identifier
 * @param {number} user_id - User ID if authenticated (optional)
 * @param {string} event_type - Type of event (e.g., 'click', 'download', 'share')
 * @param {Object} event_data - Additional event data (optional)
 * @returns {Object} Success message
 */
router.post('/event', analyticsTrackLimiter, optionalAuth, async (req, res) => {
    try {
        const body = req.body || {};
        const authenticatedUserId = req.user?.id || null;

        if (Array.isArray(body.events)) {
            const batch = body.events.slice(0, 25);
            const sessionId = _truncate(body.session_id, 128);
            for (const item of batch) {
                if (!item || typeof item !== 'object') continue;
                await ingestAnalyticsEvent({
                    session_id: sessionId || item.session_id,
                    event_type: item.event_type,
                    event_data: item.event_data,
                }, authenticatedUserId);
            }
            return res.status(204).end();
        }

        await ingestAnalyticsEvent(body, authenticatedUserId);
        res.status(204).end();
    } catch (error) {
        console.error('Track event error:', error);
        res.status(204).end();
    }
});

router.post('/search', analyticsTrackLimiter, optionalAuth, async (req, res) => {
    try {
        const body = req.body || {};
        const { session_id, query, results_count, clicked_result } = body;
        const authenticatedUserId = req.user?.id || null;

        // Truncate strings to prevent storage abuse
        const truncate = (val, max) => (typeof val === 'string' ? val.slice(0, max) : null);

        // Convert undefined values to null for database, but ensure session_id is never null
        const clicked = clicked_result === true
            || clicked_result === 1
            || clicked_result === '1'
            || clicked_result === 'true';
        const params = [
            truncate(session_id, 128) || `session_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
            authenticatedUserId,
            truncate(query, 500),
            results_count || 0,
            clicked ? 1 : 0,
        ];

        await enqueueSearchQuery(params);

        res.status(204).end();
    } catch (error) {
        console.error('Track search error:', error);
        res.status(204).end();
    }
});

// Track session start
router.post('/session/start', analyticsTrackLimiter, authenticateToken, async (req, res) => {
    try {
        const rawId = req.body?.session_id;
        const session_id = _truncate(rawId, 128);

        if (!session_id) {
            return res.status(400).json({ message: 'Session ID is required' });
        }

        // Insert session start record
        await pool.execute(`
            INSERT INTO user_session_time (user_id, session_id, start_time)
            VALUES (?, ?, NOW())
        `, [req.user.id, session_id]);

        res.status(200).json({ message: 'Session started' });
    } catch (error) {
        console.error('Session start error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Track session end
router.post('/session/end', analyticsTrackLimiter, authenticateToken, async (req, res) => {
    try {
        const rawId = req.body?.session_id;
        const session_id = _truncate(rawId, 128);

        if (!session_id) {
            return res.status(400).json({ message: 'Session ID is required' });
        }

        // Update session end time and calculate duration
        const isPostgres = getDbDriver() === 'postgres';
        await pool.execute(
            isPostgres
                ? `UPDATE user_session_time
                   SET end_time = NOW(),
                       duration_seconds = GREATEST(0, CAST(EXTRACT(EPOCH FROM (NOW() - start_time)) AS INT))
                   WHERE session_id = ? AND user_id = ? AND end_time IS NULL`
                : `UPDATE user_session_time
                   SET end_time = NOW(),
                       duration_seconds = TIMESTAMPDIFF(SECOND, start_time, NOW())
                   WHERE session_id = ? AND user_id = ? AND end_time IS NULL`,
            [session_id, req.user.id]
        );

        res.status(200).json({ message: 'Session ended' });
    } catch (error) {
        console.error('Session end error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get user's total session time
const analyticsReadLimiter = createIpLimiter('rte-analytics-read', 50, 200);

router.get('/user/:userId/session-time', authenticateToken, analyticsReadLimiter, async (req, res) => {
    try {
        const { userId } = req.params;
        const requestedUserId = parseInt(userId, 10);
        if (!Number.isInteger(requestedUserId) || requestedUserId <= 0) {
            return res.status(400).json({ message: 'Invalid user ID' });
        }
        const canViewOthers = await hasPermission(req.user.id, 'analytics.view');
        if (Number(req.user.id) !== requestedUserId && !canViewOthers) {
            return res.status(403).json({ message: 'Not authorized to access this user session data' });
        }

        // Get total session time for user
        const [result] = await pool.execute(`
            SELECT 
                COALESCE(SUM(duration_seconds), 0) as total_seconds,
                COUNT(*) as session_count,
                COALESCE(AVG(duration_seconds), 0) as avg_session_seconds
            FROM user_session_time 
            WHERE user_id = ? AND end_time IS NOT NULL
        `, [requestedUserId]);

        const totalSeconds = result[0].total_seconds;
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        res.json({
            total_seconds: totalSeconds,
            formatted_time: `${hours}h ${minutes}m ${seconds}s`,
            session_count: result[0].session_count,
            avg_session_seconds: result[0].avg_session_seconds
        });
    } catch (error) {
        console.error('Get session time error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Admin-only routes (require authentication)
const adminRouter = express.Router();
adminRouter.use(authenticateToken, requireAdmin);
adminRouter.use(createIpLimiter('rte-analytics-admin', 40, 160));

/**
 * All dashboard aggregates are independent — run in parallel so wall time tracks
 * the slowest query (pool queues past max connections) instead of the sum.
 */
async function fetchAdminAnalyticsDashboardData(poolConn, period) {
    const p = period;
    const [
        [basicStats],
        [pageViewsData],
        [realtimeTraffic],
        [weeklyTraffic],
        [topPages],
        [geographicData],
        [deviceStats],
        [engagementStats],
        [eventStats],
        [searchStats],
        [userTrends],
        [postPerformance],
        [realtimeStats],
        [bounceRate],
        [topReferrers],
        [userRetention],
        [sessionDurations],
        [pagesPerSession],
        [bounceRateTrends]
    ] = await Promise.all([
        poolConn.execute(`
            SELECT 
                (SELECT COUNT(*) FROM users) as total_users,
                (SELECT COUNT(*) FROM posts WHERE status = 'published') as total_posts,
                (SELECT COUNT(*) FROM comments WHERE is_approved = TRUE) as total_comments,
                (SELECT COUNT(*) FROM page_views) as total_views,
                (SELECT COUNT(DISTINCT session_id) FROM page_views) as total_sessions,
                (SELECT COUNT(DISTINCT user_id) FROM page_views WHERE user_id IS NOT NULL) as unique_users
        `),
        poolConn.execute(`
            SELECT 
                DATE(created_at) as date,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions,
                COUNT(DISTINCT user_id) as unique_users
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY DATE(created_at)
            ORDER BY date
        `, [p]),
        poolConn.execute(`
            SELECT 
                HOUR(created_at) as hour,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY)
            GROUP BY HOUR(created_at)
            ORDER BY hour
        `),
        poolConn.execute(`
            SELECT 
                DAYOFWEEK(created_at) as day_of_week,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY DAYOFWEEK(created_at)
            ORDER BY day_of_week
        `, [p]),
        poolConn.execute(`
            SELECT 
                page_url,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions,
                AVG(view_duration) as avg_duration,
                (COUNT(CASE WHEN view_duration < 10 THEN 1 END) * 100.0 / COUNT(*)) as bounce_rate
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY page_url
            ORDER BY views DESC
            LIMIT 10
        `, [p]),
        poolConn.execute(`
            SELECT 
                country,
                region,
                city,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND country IS NOT NULL
            GROUP BY country, region, city
            ORDER BY views DESC
            LIMIT 20
        `, [p]),
        poolConn.execute(`
            SELECT 
                device_type,
                browser,
                os,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY device_type, browser, os
            ORDER BY views DESC
            LIMIT 50
        `, [p]),
        poolConn.execute(`
            SELECT 
                AVG(total_duration) as avg_session_duration,
                AVG(pages) as avg_pages_per_session,
                COUNT(*) as total_sessions
            FROM (
                SELECT session_id, 
                    COUNT(*) as pages, 
                    COALESCE(SUM(view_duration), 0) as total_duration
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                GROUP BY session_id
            ) s
        `, [p]),
        poolConn.execute(`
            SELECT 
                event_type,
                COUNT(*) as count,
                COUNT(DISTINCT user_id) as unique_users
            FROM user_events
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY event_type
            ORDER BY count DESC
        `, [p]),
        poolConn.execute(`
            SELECT 
                query,
                COUNT(*) as searches,
                AVG(results_count) as avg_results,
                SUM(clicked_result) as clicks,
                (SUM(clicked_result) * 100.0 / COUNT(*)) as ctr
            FROM search_queries
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY query
            ORDER BY searches DESC
            LIMIT 20
        `, [p]),
        poolConn.execute(`
            SELECT 
                DATE(created_at) as date,
                COUNT(*) as registrations
            FROM users
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY DATE(created_at)
            ORDER BY date
        `, [p]),
        poolConn.execute(`
            SELECT 
                p.title,
                p.slug,
                p.view_count,
                COUNT(c.id) as comment_count,
                COUNT(r.id) as reaction_count,
                p.created_at
            FROM posts p
            LEFT JOIN comments c ON p.id = c.post_id AND c.is_approved = TRUE
            LEFT JOIN reactions r ON p.id = r.post_id
            WHERE p.status = 'published'
            GROUP BY p.id
            ORDER BY p.view_count DESC
            LIMIT 10
        `),
        poolConn.execute(`
            SELECT 
                COUNT(*) as views_24h,
                COUNT(DISTINCT session_id) as sessions_24h,
                COUNT(DISTINCT user_id) as users_24h
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY)
        `),
        poolConn.execute(`
            SELECT 
                (SUM(CASE WHEN pages = 1 THEN 1 ELSE 0 END) * 100.0 / NULLIF(COUNT(*), 0)) as bounce_rate
            FROM (
                SELECT session_id, COUNT(*) as pages
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                GROUP BY session_id
            ) s
        `, [p]),
        poolConn.execute(`
            SELECT 
                referrer,
                COUNT(*) as visits,
                COUNT(DISTINCT user_id) as users,
                AVG(view_duration) as avg_session
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND referrer IS NOT NULL
            AND referrer != ''
            GROUP BY referrer
            ORDER BY visits DESC
            LIMIT 10
        `, [p]),
        poolConn.execute(`
            SELECT 
                days_visited,
                COUNT(*) as users
            FROM (
                SELECT 
                    user_id,
                    COUNT(DISTINCT DATE(created_at)) as days_visited
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                AND user_id IS NOT NULL
                GROUP BY user_id
            ) as user_days
            GROUP BY days_visited
            ORDER BY days_visited
        `, [p]),
        poolConn.execute(`
            SELECT 
                CASE 
                    WHEN duration_sec < 60 THEN '0-1 min'
                    WHEN duration_sec < 300 THEN '1-5 min'
                    WHEN duration_sec < 900 THEN '5-15 min'
                    WHEN duration_sec < 1800 THEN '15-30 min'
                    ELSE '30+ min'
                END as duration_range,
                COUNT(*) as sessions
            FROM (
                SELECT session_id, COALESCE(SUM(view_duration), 0) as duration_sec
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                GROUP BY session_id
            ) s
            WHERE duration_sec > 0
            GROUP BY duration_range
            ORDER BY MIN(duration_sec)
        `, [p]),
        poolConn.execute(`
            SELECT 
                CASE 
                    WHEN pages = 1 THEN '1 page'
                    WHEN pages <= 3 THEN '2-3 pages'
                    WHEN pages <= 5 THEN '4-5 pages'
                    WHEN pages <= 10 THEN '6-10 pages'
                    ELSE '10+ pages'
                END as page_range,
                COUNT(*) as sessions
            FROM (
                SELECT session_id, COUNT(*) as pages
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                GROUP BY session_id
            ) s
            GROUP BY page_range
            ORDER BY MIN(pages)
        `, [p]),
        poolConn.execute(`
            SELECT 
                a.date as date,
                (COALESCE(b.one_page_sessions, 0) * 100.0 / NULLIF(a.total_sessions, 0)) as bounce_rate
            FROM (
                SELECT DATE(created_at) as date, COUNT(DISTINCT session_id) as total_sessions
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                GROUP BY DATE(created_at)
            ) a
            LEFT JOIN (
                SELECT date, COUNT(*) as one_page_sessions
                FROM (
                    SELECT session_id, DATE(created_at) as date, COUNT(*) as pages
                    FROM page_views
                    WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                    GROUP BY session_id, DATE(created_at)
                    HAVING COUNT(*) = 1
                ) x
                GROUP BY date
            ) b ON a.date = b.date
            ORDER BY a.date
        `, [p, p])
    ]);

    return {
        basicStats: basicStats[0],
        pageViewsData,
        realtimeTraffic,
        weeklyTraffic,
        topPages,
        geographicData,
        deviceStats,
        engagementStats: engagementStats[0],
        eventStats,
        searchStats,
        userTrends,
        postPerformance,
        realtimeStats: realtimeStats[0],
        bounceRate: bounceRate[0]?.bounce_rate || 0,
        topReferrers,
        userRetention,
        sessionDurations,
        pagesPerSession,
        bounceRateTrends
    };
}

// Get comprehensive analytics dashboard
adminRouter.get('/dashboard', async (req, res) => {
    try {
        const period = Math.min(Math.max(parseInt(req.query.period) || 30, 1), 365); // days, clamped
        let payload = await getCachedDashboard(period);
        if (!payload) {
            payload = await fetchAdminAnalyticsDashboardData(pool, period);
            await setCachedDashboard(period, payload);
        }
        return res.json(payload);
    } catch (error) {
        console.error('Analytics dashboard error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get detailed geographic analytics
adminRouter.get('/geographic', async (req, res) => {
    try {
        const period = Math.min(Math.max(parseInt(req.query.period) || 30, 1), 365);

        // Country breakdown
        const [countries] = await pool.execute(`
            SELECT 
                country,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions,
                COUNT(DISTINCT user_id) as unique_users,
                AVG(view_duration) as avg_duration
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND country IS NOT NULL
            GROUP BY country
            ORDER BY views DESC
        `, [period]);

        // Regional breakdown
        const [regions] = await pool.execute(`
            SELECT 
                country,
                region,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions,
                AVG(view_duration) as avg_duration
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND region IS NOT NULL
            GROUP BY country, region
            ORDER BY views DESC
            LIMIT 50
        `, [period]);

        // City breakdown
        const [cities] = await pool.execute(`
            SELECT 
                country,
                region,
                city,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions,
                COUNT(DISTINCT user_id) as unique_users,
                AVG(view_duration) as avg_duration
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND city IS NOT NULL
            GROUP BY country, region, city
            ORDER BY views DESC
            LIMIT 100
        `, [period]);

        // Geographic trends over time
        const [geographicTrends] = await pool.execute(`
            SELECT 
                DATE(created_at) as date,
                country,
                COUNT(*) as views
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND country IS NOT NULL
            GROUP BY DATE(created_at), country
            ORDER BY date, views DESC
        `, [period]);

        res.json({
            countries,
            regions,
            cities,
            geographicTrends
        });

    } catch (error) {
        console.error('Geographic analytics error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get detailed referrer analytics
adminRouter.get('/referrers', async (req, res) => {
    try {
        const period = Math.min(Math.max(parseInt(req.query.period) || 30, 1), 365);

        // Top referrers
        const [topReferrers] = await pool.execute(`
            SELECT 
                referrer,
                COUNT(*) as visits,
                COUNT(DISTINCT user_id) as users,
                COUNT(DISTINCT session_id) as sessions,
                AVG(view_duration) as avg_duration,
                (COUNT(CASE WHEN view_duration < 10 THEN 1 END) * 100.0 / COUNT(*)) as bounce_rate
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND referrer IS NOT NULL
            AND referrer != ''
            GROUP BY referrer
            ORDER BY visits DESC
            LIMIT 20
        `, [period]);

        // Referrer trends over time
        const [referrerTrends] = await pool.execute(`
            SELECT 
                DATE(created_at) as date,
                referrer,
                COUNT(*) as visits
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND referrer IS NOT NULL
            AND referrer != ''
            GROUP BY DATE(created_at), referrer
            ORDER BY date, visits DESC
        `, [period]);

        // Direct traffic vs referrers
        const [trafficSources] = await pool.execute(`
            SELECT 
                CASE 
                    WHEN referrer IS NULL OR referrer = '' THEN 'Direct'
                    WHEN referrer LIKE '%google%' THEN 'Google'
                    WHEN referrer LIKE '%facebook%' THEN 'Facebook'
                    WHEN referrer LIKE '%twitter%' THEN 'Twitter'
                    WHEN referrer LIKE '%linkedin%' THEN 'LinkedIn'
                    WHEN referrer LIKE '%youtube%' THEN 'YouTube'
                    WHEN referrer LIKE '%reddit%' THEN 'Reddit'
                    ELSE 'Other'
                END as source,
                COUNT(*) as visits,
                COUNT(DISTINCT user_id) as users
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY source
            ORDER BY visits DESC
        `, [period]);

        res.json({
            topReferrers,
            referrerTrends,
            trafficSources
        });

    } catch (error) {
        console.error('Referrer analytics error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get detailed user sessions (derived from page_views)
adminRouter.get('/sessions', async (req, res) => {
    try {
        const period = Math.min(Math.max(parseInt(req.query.period) || 30, 1), 365);

        // Recent sessions: aggregate page_views by session_id to get session-like rows
        const [recentSessions] = await pool.execute(`
            SELECT 
                pv.session_id,
                pv.user_id,
                u.username,
                SUM(pv.view_duration) as duration,
                COUNT(*) as page_count,
                MAX(pv.country) as country,
                MAX(pv.city) as city,
                MAX(pv.device_type) as device_type,
                MAX(pv.browser) as browser,
                MAX(pv.os) as os,
                MIN(pv.created_at) as started_at,
                MAX(pv.created_at) as ended_at
            FROM page_views pv
            LEFT JOIN users u ON pv.user_id = u.id
            WHERE pv.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND pv.session_id IS NOT NULL
            GROUP BY pv.session_id, pv.user_id, u.username
            ORDER BY started_at DESC
            LIMIT 50
        `, [period]);

        // Session statistics from page_views
        const [sessionStats] = await pool.execute(`
            SELECT 
                COUNT(*) as total_sessions,
                AVG(total_duration) as avg_duration,
                AVG(pages) as avg_pages,
                MIN(total_duration) as min_duration,
                MAX(total_duration) as max_duration,
                SUM(CASE WHEN pages = 1 THEN 1 ELSE 0 END) as bounce_sessions
            FROM (
                SELECT session_id, 
                    COUNT(*) as pages, 
                    COALESCE(SUM(view_duration), 0) as total_duration
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                GROUP BY session_id
            ) s
        `, [period]);

        // Sessions by device type (from page_views, one row per session use first device_type)
        const [sessionsByDevice] = await pool.execute(`
            SELECT 
                device_type,
                COUNT(*) as sessions,
                AVG(total_duration) as avg_duration,
                AVG(pages) as avg_pages
            FROM (
                SELECT pv.session_id, 
                    MAX(pv.device_type) as device_type,
                    COUNT(*) as pages,
                    COALESCE(SUM(pv.view_duration), 0) as total_duration
                FROM page_views pv
                WHERE pv.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND pv.session_id IS NOT NULL
                GROUP BY pv.session_id
            ) s
            GROUP BY device_type
            ORDER BY sessions DESC
            LIMIT 20
        `, [period]);

        res.json({
            recentSessions,
            sessionStats: sessionStats[0] || {},
            sessionsByDevice
        });

    } catch (error) {
        console.error('Session analytics error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get comprehensive device analytics
adminRouter.get('/devices', async (req, res) => {
    try {
        const period = Math.min(Math.max(parseInt(req.query.period) || 30, 1), 365);

        // Device types
        const [deviceTypes] = await pool.execute(`
            SELECT 
                device_type,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions,
                COUNT(DISTINCT user_id) as users,
                AVG(view_duration) as avg_duration,
                (COUNT(CASE WHEN view_duration < 10 THEN 1 END) * 100.0 / COUNT(*)) as bounce_rate
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY device_type
            ORDER BY views DESC
            LIMIT 20
        `, [period]);

        // Browsers
        const [browsers] = await pool.execute(`
            SELECT 
                browser,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions,
                COUNT(DISTINCT user_id) as users,
                AVG(view_duration) as avg_duration
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND browser IS NOT NULL
            GROUP BY browser
            ORDER BY views DESC
            LIMIT 15
        `, [period]);

        // Operating systems
        const [operatingSystems] = await pool.execute(`
            SELECT 
                os,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions,
                COUNT(DISTINCT user_id) as users,
                AVG(view_duration) as avg_duration
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            AND os IS NOT NULL
            GROUP BY os
            ORDER BY views DESC
            LIMIT 15
        `, [period]);

        // Device combinations
        const [deviceCombinations] = await pool.execute(`
            SELECT 
                device_type,
                browser,
                os,
                COUNT(*) as views,
                COUNT(DISTINCT session_id) as sessions
            FROM page_views
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY device_type, browser, os
            ORDER BY views DESC
            LIMIT 20
        `, [period]);

        res.json({
            deviceTypes,
            browsers,
            operatingSystems,
            deviceCombinations
        });

    } catch (error) {
        console.error('Device analytics error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// Get user behavior analytics (from page_views)
adminRouter.get('/behavior', async (req, res) => {
    try {
        const period = Math.min(Math.max(parseInt(req.query.period) || 30, 1), 365);

        // Session duration distribution (sum of view_duration per session)
        const [sessionDurations] = await pool.execute(`
            SELECT 
                CASE 
                    WHEN duration_sec < 60 THEN '0-1 min'
                    WHEN duration_sec < 300 THEN '1-5 min'
                    WHEN duration_sec < 900 THEN '5-15 min'
                    WHEN duration_sec < 1800 THEN '15-30 min'
                    ELSE '30+ min'
                END as duration_range,
                COUNT(*) as sessions
            FROM (
                SELECT session_id, COALESCE(SUM(view_duration), 0) as duration_sec
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                GROUP BY session_id
            ) s
            WHERE duration_sec > 0
            GROUP BY duration_range
            ORDER BY MIN(duration_sec)
        `, [period]);

        // Pages per session (from page_views)
        const [pagesPerSession] = await pool.execute(`
            SELECT 
                CASE 
                    WHEN pages = 1 THEN '1 page'
                    WHEN pages <= 3 THEN '2-3 pages'
                    WHEN pages <= 5 THEN '4-5 pages'
                    WHEN pages <= 10 THEN '6-10 pages'
                    ELSE '10+ pages'
                END as page_range,
                COUNT(*) as sessions
            FROM (
                SELECT session_id, COUNT(*) as pages
                FROM page_views
                WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) AND session_id IS NOT NULL
                GROUP BY session_id
            ) s
            GROUP BY page_range
            ORDER BY MIN(pages)
        `, [period]);

        // User events
        const [userEvents] = await pool.execute(`
            SELECT 
                event_type,
                COUNT(*) as count,
                COUNT(DISTINCT user_id) as unique_users
            FROM user_events
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
            GROUP BY event_type
            ORDER BY count DESC
        `, [period]);

        // Search behavior
        const [searchBehavior] = await pool.execute(`
            SELECT 
                AVG(results_count) as avg_results,
                SUM(clicked_result) * 100.0 / COUNT(*) as click_through_rate,
                COUNT(*) as total_searches
            FROM search_queries
            WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
        `, [period]);

        res.json({
            sessionDurations,
            pagesPerSession,
            userEvents,
            searchBehavior: searchBehavior[0]
        });

    } catch (error) {
        console.error('Behavior analytics error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});


const geoLimiter = createLimiter({
    prefix: 'rte-analytics-geo',
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === 'production' ? 30 : 120,
    message: { country: null, region: null, city: null, ip: null },
});

/**
 * Bounded-size caches for geo lookups. Using Map-with-eviction prevents
 * unbounded memory growth from unique client IPs, which was a DoS vector
 * when these were plain object maps without any cap.
 */
const GEO_CACHE_MAX = 5000;
const GEO_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const GEO_RATE_TTL_MS = 60 * 1000;        // 1 minute per-IP throttle
const geoCache = new Map();
const geoRateLimitMap = new Map();

function _geoCacheSet(map, key, value, maxSize) {
    if (map.has(key)) map.delete(key); // bump recency
    map.set(key, value);
    while (map.size > maxSize) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
    }
}

function _geoCacheGet(map, key) {
    if (!map.has(key)) return undefined;
    const v = map.get(key);
    // Refresh recency on read (simple LRU behavior).
    map.delete(key);
    map.set(key, v);
    return v;
}

// Geographic info proxy to avoid CORS issues
router.get('/geographic-info', geoLimiter, async (req, res) => {
    const https = require('https');

    const cacheKey = req.ip || 'unknown';
    const now = Date.now();
    const redis = getRedisClient();
    const redisGeoKey = `geocache:${cacheKey}`;

    // L1: Redis (shared across Node workers — avoids duplicate upstream calls)
    if (redis) {
        try {
            const raw = await redis.get(redisGeoKey);
            if (raw) return res.json(JSON.parse(raw));
        } catch (_) { /* fall through */ }
    }

    // L2: process-local cache (valid for 1 hour)
    const cached = _geoCacheGet(geoCache, cacheKey);
    if (cached && (now - cached.timestamp) < GEO_CACHE_TTL_MS) {
        return res.json(cached.data);
    }

    // Per-IP soft rate limit: 1 outbound lookup per minute (Redis NX when available).
    let redisRateUsed = false;
    if (redis) {
        try {
            const nx = await redis.set(`georate:${cacheKey}`, '1', 'PX', GEO_RATE_TTL_MS, 'NX');
            redisRateUsed = true;
            if (nx !== 'OK') {
                console.warn(`Rate limit exceeded for IP ${cacheKey}`);
                return res.json({
                    country: null,
                    region: null,
                    city: null,
                    ip: null
                });
            }
        } catch (_) {
            redisRateUsed = false;
        }
    }
    if (!redisRateUsed) {
        const lastRate = geoRateLimitMap.get(cacheKey);
        if (lastRate && (now - lastRate) < GEO_RATE_TTL_MS) {
            console.warn(`Rate limit exceeded for IP ${cacheKey}`);
            return res.json({
                country: null,
                region: null,
                city: null,
                ip: null
            });
        }
        _geoCacheSet(geoRateLimitMap, cacheKey, now, GEO_CACHE_MAX);
    }

    // Get target IP. Only pass through public IPs to the upstream services
    // (never loopback / private space) to avoid SSRF-style surprises and
    // noisy 400s from the upstreams.
    const rawIp = typeof req.ip === 'string' ? req.ip : '';
    const isLoopback = rawIp === '::1' || rawIp === '127.0.0.1' || rawIp.startsWith('::ffff:127.');
    const looksLikePublicIp = /^[0-9a-fA-F.:]+$/.test(rawIp) && !isLoopback;
    const targetIP = looksLikePublicIp ? rawIp : '';
    const encIP = encodeURIComponent(targetIP);

    // Try multiple IP geolocation services as fallbacks. NOTE: these were
    // previously written as single-quoted strings (no interpolation) which
    // left the literal `${targetIP}` substring in every URL and silently
    // broke the lookup entirely.
    const services = [
        `https://ipapi.co/${encIP}/json/`,
        `https://ip-api.com/json/${encIP}`,
        'https://api.ipify.org?format=json', // ipify.org only returns IP address, not location data
        `https://ipinfo.io/${encIP}/json`,
        `https://api.db-ip.com/v2/free/${encIP}`
    ];

    for (let i = 0; i < services.length; i++) {
        const serviceUrl = services[i];
        try {
            const data = await new Promise((resolve, reject) => {
                const request = https.get(serviceUrl, (response) => {
                    // Check if the response is successful
                    if (response.statusCode !== 200) {
                        reject(new Error(`HTTP ${response.statusCode}: ${response.statusMessage}`));
                        return;
                    }

                    // Check content type
                    const contentType = response.headers['content-type'];
                    if (!contentType || !contentType.includes('application/json')) {
                        reject(new Error('Response is not JSON'));
                        return;
                    }

                    let data = '';
                    response.on('data', (chunk) => {
                        data += chunk;
                    });
                    response.on('end', () => {
                        try {
                            // Check if data looks like JSON
                            if (!data.trim().startsWith('{') && !data.trim().startsWith('[')) {
                                reject(new Error('Response is not valid JSON'));
                                return;
                            }
                            resolve(JSON.parse(data));
                        } catch (e) {
                            reject(new Error(`JSON parse error: ${e.message}`));
                        }
                    });
                });

                request.on('error', (error) => {
                    reject(error);
                });

                request.setTimeout(5000, () => {
                    request.destroy();
                    reject(new Error('Request timeout'));
                });
            });

            // Extract geographic info based on service response format
            let country, region, city, ip;

            if (serviceUrl.includes('ipapi.co')) {
                country = data.country_name;
                region = data.region;
                city = data.city;
                ip = data.ip;
            } else if (serviceUrl.includes('ip-api.com')) {
                country = data.country;
                region = data.regionName;
                city = data.city;
                ip = data.query;
            } else if (serviceUrl.includes('ipify.org')) {
                country = null;
                region = null;
                city = null;
                ip = data.ip;
            } else if (serviceUrl.includes('ipinfo.io')) {
                country = data.country;
                region = data.region;
                city = data.city;
                ip = data.ip;
            } else if (serviceUrl.includes('db-ip.com')) {
                country = data.countryName;
                region = data.stateProv;
                city = data.city;
                ip = data.ipAddress;
            }

            const payload = {
                country: country || null,
                region: region || null,
                city: city || null,
                ip: ip || null
            };
            res.json(payload);

            if (redis) {
                try {
                    await redis.set(redisGeoKey, JSON.stringify(payload), 'EX', Math.ceil(GEO_CACHE_TTL_MS / 1000));
                } catch (_) { /* ignore */ }
            }

            _geoCacheSet(geoCache, cacheKey, {
                data: payload,
                timestamp: now
            }, GEO_CACHE_MAX);

            return; // Success, exit the function

        } catch (error) {
            // Only log errors for the first service to reduce noise
            if (i === 0) {
                console.warn(`Geographic info service ${serviceUrl} failed:`, error.message);
            }
            continue; // Try next service
        }
    }

    // If all services failed, return null values and cache the failure
    console.warn('All geographic info services failed');
    const fallbackData = {
        country: null,
        region: null,
        city: null,
        ip: null
    };

    // Cache the failure briefly (5 min via short-circuit on timestamp) to
    // prevent repeated upstream hits from the same bad/unknown IP.
    _geoCacheSet(geoCache, cacheKey, {
        data: fallbackData,
        timestamp: now - (GEO_CACHE_TTL_MS - 5 * 60 * 1000) // effectively 5 min TTL
    }, GEO_CACHE_MAX);

    res.json(fallbackData);
});

module.exports = { router, adminRouter, fetchAdminAnalyticsDashboardData }; 