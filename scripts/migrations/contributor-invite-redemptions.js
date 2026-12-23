/**
 * contributor_invite_redemptions table + contributors.manage permission.
 *
 * Usage: node scripts/migrations/contributor-invite-redemptions.js
 */
require('dotenv').config();
const pool = require('../../config/database');
const { getDriver } = require('../../lib/db-dialect');

async function run() {
    const isPg = getDriver() === 'postgres';

    if (isPg) {
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS contributor_invite_redemptions (
                id SERIAL PRIMARY KEY,
                invite_code_id INT NOT NULL REFERENCES contributor_invite_codes(id) ON DELETE CASCADE,
                user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                redeemed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (invite_code_id, user_id)
            )
        `);
        await pool.execute(`
            CREATE INDEX IF NOT EXISTS idx_contributor_redemptions_code
            ON contributor_invite_redemptions (invite_code_id)
        `);
    } else {
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS contributor_invite_redemptions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                invite_code_id INT NOT NULL,
                user_id INT NOT NULL,
                redeemed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_invite_user (invite_code_id, user_id),
                FOREIGN KEY (invite_code_id) REFERENCES contributor_invite_codes(id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
    }
    console.log('contributor_invite_redemptions table ready');

    if (isPg) {
        await pool.execute(
            `INSERT INTO permissions (name, description, category) VALUES ($1, $2, $3)
             ON CONFLICT (name) DO NOTHING`,
            ['contributors.manage', 'Create and view contributor invite codes', 'user_management']
        );
    } else {
        try {
            await pool.execute(
                `INSERT INTO permissions (name, description, category) VALUES (?, ?, ?)`,
                ['contributors.manage', 'Create and view contributor invite codes', 'user_management']
            );
        } catch (e) {
            if (!/duplicate|ER_DUP/i.test(String(e.message || e))) throw e;
        }
    }

    const adminRole = await pool.execute(`SELECT id FROM roles WHERE name = 'admin'`);
    const perm = await pool.execute(`SELECT id FROM permissions WHERE name = 'contributors.manage'`);
    if (adminRole[0]?.length && perm[0]?.length) {
        const rid = adminRole[0][0].id;
        const pid = perm[0][0].id;
        try {
            await pool.execute(
                'INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
                [rid, pid]
            );
        } catch (_) { /* exists */ }
        console.log('contributors.manage granted to admin role');
    }
}

run()
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(e);
        process.exit(1);
    });
