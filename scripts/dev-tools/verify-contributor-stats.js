#!/usr/bin/env node
/**
 * Verify /api/posts/author/mine returns usable contributor statistics.
 * Usage: node scripts/dev-tools/verify-contributor-stats.js
 * Optional: SMOKE_URL=http://127.0.0.1:3000
 */
require('dotenv').config();
const jwt = require('jsonwebtoken');
const pool = require('../../config/database');

const BASE = (process.env.SMOKE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');

function pickStatValue(source, sourceKey, posts, postKey) {
    const fromPosts = (posts || []).reduce((n, p) => n + (Number(p && p[postKey]) || 0), 0);
    if (!source || typeof source !== 'object') return fromPosts;
    const fromApi = Number(source[sourceKey]);
    if (!Number.isFinite(fromApi)) return fromPosts;
    if (fromApi === 0 && fromPosts > 0) return fromPosts;
    return fromApi;
}

(async () => {
    const [admins] = await pool.execute(`
        SELECT u.id, u.username, COALESCE(u.token_version, 0) AS tv
        FROM users u
        JOIN user_roles ur ON ur.user_id = u.id
        JOIN roles r ON r.id = ur.role_id
        WHERE r.name = 'admin'
        ORDER BY u.id LIMIT 1
    `);
    const admin = admins && admins[0];
    if (!admin) throw new Error('No admin user');

    const token = jwt.sign(
        { id: admin.id, userId: admin.id, username: admin.username, tv: Number(admin.tv) || 0 },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '10m' }
    );

    const res = await fetch(`${BASE}/api/posts/author/mine?limit=50&page=1`, {
        headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            Cookie: `authToken=${token}`,
            'X-Requested-With': 'XMLHttpRequest',
            'X-Forwarded-Proto': 'https',
            Host: '3z0.org'
        }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        console.error('FAIL api', res.status, data);
        process.exit(1);
    }

    const posts = data.posts || [];
    const stats = data.stats || null;
    const views = pickStatValue(stats, 'views', posts, 'view_count');
    const comments = pickStatValue(stats, 'comments', posts, 'comment_count');
    const reactions = pickStatValue(stats, 'reactions', posts, 'reaction_count');

    console.log(JSON.stringify({
        user: admin.username,
        status: res.status,
        posts: posts.length,
        apiStats: stats,
        rendered: { views, comments, reactions },
        sample: posts.slice(0, 3).map((p) => ({
            id: p.id,
            title: p.title,
            view_count: p.view_count,
            comment_count: p.comment_count,
            reaction_count: p.reaction_count
        }))
    }, null, 2));

    const ok =
        posts.length > 0 &&
        Number.isFinite(views) &&
        Number.isFinite(comments) &&
        Number.isFinite(reactions) &&
        (views > 0 || reactions > 0 || comments > 0 || posts.every((p) => Number(p.view_count) === 0));

    if (!ok) {
        console.error('FAIL: stats look empty/invalid for an author with posts');
        process.exit(1);
    }
    console.log('PASS contributor stats');
    try { await pool.end(); } catch (_) { /* optional */ }
    process.exit(0);
})().catch(async (err) => {
    console.error(err);
    try { await pool.end(); } catch (_) { /* optional */ }
    process.exit(1);
});
