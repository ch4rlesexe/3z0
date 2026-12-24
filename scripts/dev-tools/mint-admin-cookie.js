#!/usr/bin/env node
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const pool = require('../../config/database');
const { isPostgres } = require('../../lib/db-dialect');

const INT_TYPE = isPostgres() ? 'INTEGER' : 'SIGNED';

(async () => {
    const [admins] = await pool.execute(`
        SELECT id, username, COALESCE(token_version, 0) AS tv
        FROM users
        WHERE COALESCE(CAST(is_admin AS ${INT_TYPE}), 0) != 0
        ORDER BY id LIMIT 1
    `);
    const u = admins[0];
    if (!u) throw new Error('No admin');
    const token = jwt.sign(
        { id: u.id, userId: u.id, username: u.username, tv: Number(u.tv) || 0 },
        process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: '15m' }
    );
    const out = path.join(__dirname, '.gap-admin-token');
    fs.writeFileSync(out, token, 'utf8');
    console.log(out);
    await pool.end();
})().catch(async (e) => {
    console.error(e);
    try { await pool.end(); } catch (_) { /* ignore */ }
    process.exit(1);
});
