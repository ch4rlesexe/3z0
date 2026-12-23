/**
 * Profile stat columns on users + backfill.
 * Usage: node scripts/migrations/add-profile-stats-columns.js
 */
require('dotenv').config();
const pool = require('../../config/database');
const { ensureProfileStatsSchemaColumns } = require('../../lib/ensure-profile-stats-schema');
const { syncUserProfileStats } = require('../../lib/profile-stats');

async function main() {
    await ensureProfileStatsSchemaColumns((sql) => pool.execute(sql));
    const [rows] = await pool.execute('SELECT id FROM users ORDER BY id');
    let n = 0;
    for (const row of rows) {
        await syncUserProfileStats(row.id);
        n += 1;
        if (n % 100 === 0) console.log(`Backfilled ${n}/${rows.length} users`);
    }
    console.log(`Profile stats backfill complete (${rows.length} users).`);
    process.exit(0);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
