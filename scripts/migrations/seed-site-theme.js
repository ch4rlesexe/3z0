/**
 * Seed site_theme setting for existing databases.
 * Usage: node scripts/migrations/seed-site-theme.js
 */
require('dotenv').config();
const pool = require('../../config/database');
const { getDriver } = require('../../lib/db-dialect');
const { DEFAULT_THEME_ID } = require('../../lib/site-themes');

async function main() {
    const insertSql = getDriver() === 'postgres'
        ? `INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING`
        : 'INSERT IGNORE INTO site_settings (`key`, value) VALUES (?, ?)';

    await pool.execute(insertSql, ['site_theme', DEFAULT_THEME_ID]);
    console.log(`site_theme seeded (default: ${DEFAULT_THEME_ID}).`);
    process.exit(0);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
