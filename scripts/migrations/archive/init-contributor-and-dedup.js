// One-off script to create contributor invite + view dedup tables and ensure contributor role exists.
// Usage:
//   NODE_ENV=development node scripts/init-contributor-and-dedup.js
//
// Uses existing DB config from config/database.js

const pool = require('../../config/database');
const { getDbDriver, closeDatabase } = require('../../config/database');
const { ensureContributorDefaultPermissions } = require('../../lib/ensure-core-permissions');

async function run() {
    console.log('Initializing contributor_invite_codes, post_view_dedup, and contributor role...');
    const driver = getDbDriver();

    const contributorTableSql = driver === 'postgres' ? `
        CREATE TABLE IF NOT EXISTS contributor_invite_codes (
            id SERIAL PRIMARY KEY,
            code VARCHAR(64) NOT NULL UNIQUE,
            max_uses INT NOT NULL DEFAULT 1,
            used_count INT NOT NULL DEFAULT 0,
            expires_at TIMESTAMP NULL,
            created_by INT NULL,
            note VARCHAR(255) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    ` : `
        CREATE TABLE IF NOT EXISTS contributor_invite_codes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            code VARCHAR(64) NOT NULL UNIQUE,
            max_uses INT NOT NULL DEFAULT 1,
            used_count INT NOT NULL DEFAULT 0,
            expires_at DATETIME NULL,
            created_by INT NULL,
            note VARCHAR(255) NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    `;

    const postViewDedupTableSql = driver === 'postgres' ? `
        CREATE TABLE IF NOT EXISTS post_view_dedup (
            id SERIAL PRIMARY KEY,
            post_id INT NOT NULL,
            ip_hash VARCHAR(64) NOT NULL,
            user_agent_hash VARCHAR(64) NULL,
            view_date DATE NOT NULL DEFAULT CURRENT_DATE,
            viewed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    ` : `
        CREATE TABLE IF NOT EXISTS post_view_dedup (
            id INT AUTO_INCREMENT PRIMARY KEY,
            post_id INT NOT NULL,
            ip_hash VARCHAR(64) NOT NULL,
            user_agent_hash VARCHAR(64) NULL,
            viewed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_post_ip_window (post_id, ip_hash, viewed_at),
            INDEX idx_post_view_time (post_id, viewed_at)
        )
    `;

    const postViewDedupIndexesSql = driver === 'postgres'
        ? [
            'CREATE UNIQUE INDEX IF NOT EXISTS uniq_post_ip_day ON post_view_dedup (post_id, ip_hash, view_date)',
            'CREATE INDEX IF NOT EXISTS idx_post_view_time ON post_view_dedup (post_id, viewed_at)'
        ]
        : [];

    const ensureContributorRoleSql = driver === 'postgres' ? `
        INSERT INTO roles (name, description, color, is_system_role)
        VALUES ('contributor', 'Can create and publish posts', '#10b981', 1)
        ON CONFLICT (name) DO NOTHING
    ` : `
        INSERT INTO roles (name, description, color, is_system_role)
        VALUES ('contributor', 'Can create and publish posts', '#10b981', 1)
        ON DUPLICATE KEY UPDATE name = name
    `;

    try {
        await pool.execute(contributorTableSql);
        console.log('✔ contributor_invite_codes table ensured.');

        await pool.execute(postViewDedupTableSql);
        console.log('✔ post_view_dedup table ensured.');
        for (const idxSql of postViewDedupIndexesSql) {
            await pool.execute(idxSql);
        }

        await pool.execute(ensureContributorRoleSql);
        console.log('✔ contributor role ensured.');

        await ensureContributorDefaultPermissions(pool);
        console.log('✔ contributor default permissions ensured.');

        console.log('All done.');
    } catch (err) {
        console.error('Initialization error:', err);
        process.exitCode = 1;
    } finally {
        try {
            await closeDatabase();
        } catch (_) {
            // ignore
        }
    }
}

run();

