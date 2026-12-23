/**
 * Denormalized post reaction/comment counts + backfill.
 *
 * Usage: node scripts/migrations/add-post-count-columns.js
 */
require('dotenv').config();
const pool = require('../../config/database');
const { ensurePostCountSchemaColumns } = require('../../lib/ensure-post-count-schema');
const { syncPostCountsForPosts } = require('../../lib/post-counts');

async function backfillAllPosts() {
    const [rows] = await pool.execute('SELECT id FROM posts ORDER BY id');
    const ids = rows.map((r) => r.id);
    const batchSize = 100;
    for (let i = 0; i < ids.length; i += batchSize) {
        await syncPostCountsForPosts(ids.slice(i, i + batchSize));
        console.log(`Backfilled ${Math.min(i + batchSize, ids.length)} / ${ids.length} posts`);
    }
}

async function main() {
    await ensurePostCountSchemaColumns((sql) => pool.execute(sql));
    console.log('Post count columns ensured.');
    await backfillAllPosts();
    console.log('Post count backfill complete.');
    process.exit(0);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
