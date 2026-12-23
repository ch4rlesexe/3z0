/**
 * One-time migration: store all usernames in lowercase.
 * Skips rows that would collide after lowercasing (logs a warning).
 *
 * Usage: node scripts/migrations/lowercase-usernames.js
 */
require('dotenv').config();
const pool = require('../../config/database');

async function run() {
    const driver = process.env.DB_DRIVER || 'mysql';
    const differsExpr = driver === 'postgres'
        ? 'username <> LOWER(username)'
        : 'username <> LOWER(username)';

    const [users] = await pool.execute(
        `SELECT id, username FROM users WHERE ${differsExpr}`
    );

    if (!users.length) {
        console.log('All usernames are already lowercase.');
        return;
    }

    console.log(`Found ${users.length} username(s) to normalize...`);

    let updated = 0;
    let skipped = 0;

    for (const user of users) {
        const lower = String(user.username || '').trim().toLowerCase();
        if (!lower || lower === user.username) continue;

        const [conflict] = await pool.execute(
            'SELECT id FROM users WHERE LOWER(username) = ? AND id != ?',
            [lower, user.id]
        );
        if (conflict.length > 0) {
            console.warn(`Skip user ${user.id}: "${user.username}" -> "${lower}" (conflicts with user ${conflict[0].id})`);
            skipped += 1;
            continue;
        }

        await pool.execute('UPDATE users SET username = ? WHERE id = ?', [lower, user.id]);
        console.log(`Updated user ${user.id}: "${user.username}" -> "${lower}"`);
        updated += 1;
    }

    console.log(`Done. Updated: ${updated}, skipped: ${skipped}.`);
}

run()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error('Migration failed:', err);
        process.exit(1);
    });
