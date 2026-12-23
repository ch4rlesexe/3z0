/**
 * Fix post_view_dedup: one counted view per IP per post per calendar day.
 *
 * Usage: node scripts/migrations/fix-post-view-dedup.js
 */
require('dotenv').config();
const pool = require('../../config/database');
const { getDriver } = require('../../lib/db-dialect');

async function trySql(sql) {
    try {
        await pool.execute(sql);
        return true;
    } catch (err) {
        console.warn('Skip:', String(err.message || err).slice(0, 120));
        return false;
    }
}

async function run() {
    const isPg = getDriver() === 'postgres';

    if (isPg) {
        await trySql('ALTER TABLE post_view_dedup ADD COLUMN IF NOT EXISTS view_date DATE');
        await trySql(`
            UPDATE post_view_dedup SET view_date = DATE(viewed_at) WHERE view_date IS NULL
        `);
        await trySql('DROP INDEX IF EXISTS uniq_post_ip_window');
        await trySql(`
            CREATE UNIQUE INDEX IF NOT EXISTS uniq_post_ip_day
            ON post_view_dedup (post_id, ip_hash, view_date)
        `);
    } else {
        await trySql('ALTER TABLE post_view_dedup ADD COLUMN view_date DATE NULL');
        await trySql('UPDATE post_view_dedup SET view_date = DATE(viewed_at) WHERE view_date IS NULL');
        await trySql('ALTER TABLE post_view_dedup DROP INDEX uniq_post_ip_window');
        await trySql(`
            ALTER TABLE post_view_dedup
            ADD UNIQUE KEY uniq_post_ip_day (post_id, ip_hash, view_date)
        `);
    }

    console.log('post_view_dedup migration complete.');
}

run()
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(e);
        process.exit(1);
    });
