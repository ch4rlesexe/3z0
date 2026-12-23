#!/usr/bin/env node
/**
 * Migration: Add comment/wall locking columns
 *
 * - posts.comments_locked   BOOLEAN DEFAULT FALSE
 * - users.wall_locked       BOOLEAN DEFAULT FALSE
 *
 * Safe to re-run — uses IF NOT EXISTS / column-exists checks.
 */

require('dotenv').config();
const pool = require('../../config/database');
const { getDbDriver } = require('../../config/database');

async function run() {
    const driver = getDbDriver();
    const isPostgres = driver === 'postgres';

    console.log(`[lock-comments-migration] Running on ${driver}…`);

    // ── posts.comments_locked ──────────────────────────────────────────
    try {
        if (isPostgres) {
            await pool.execute(`
                ALTER TABLE posts ADD COLUMN IF NOT EXISTS comments_locked SMALLINT NOT NULL DEFAULT 0
            `);
        } else {
            // MySQL: check information_schema first
            const [cols] = await pool.execute(`
                SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'posts' AND COLUMN_NAME = 'comments_locked'
            `);
            if (cols.length === 0) {
                await pool.execute(`ALTER TABLE posts ADD COLUMN comments_locked BOOLEAN DEFAULT FALSE`);
            }
        }
        console.log('[lock-comments-migration] posts.comments_locked ✔');
    } catch (err) {
        if (/duplicate|already exists/i.test(String(err.message || ''))) {
            console.log('[lock-comments-migration] posts.comments_locked already exists — skipping');
        } else {
            throw err;
        }
    }

    // ── users.wall_locked ──────────────────────────────────────────────
    try {
        if (isPostgres) {
            await pool.execute(`
                ALTER TABLE users ADD COLUMN IF NOT EXISTS wall_locked SMALLINT NOT NULL DEFAULT 0
            `);
        } else {
            const [cols] = await pool.execute(`
                SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'wall_locked'
            `);
            if (cols.length === 0) {
                await pool.execute(`ALTER TABLE users ADD COLUMN wall_locked BOOLEAN DEFAULT FALSE`);
            }
        }
        console.log('[lock-comments-migration] users.wall_locked ✔');
    } catch (err) {
        if (/duplicate|already exists/i.test(String(err.message || ''))) {
            console.log('[lock-comments-migration] users.wall_locked already exists — skipping');
        } else {
            throw err;
        }
    }

    console.log('[lock-comments-migration] Done.');
    process.exit(0);
}

run().catch(err => {
    console.error('[lock-comments-migration] FATAL:', err);
    process.exit(1);
});
