/**
 * Compact existing post_revisions rows to sparse / copy-on-write storage.
 * Safe to re-run. New writes already use sparse storage.
 */
require('dotenv').config();
const pool = require('../../config/database');
const { compactPostRevisionStorage } = require('../../lib/post-revisions');

async function main() {
    console.log('[post-revisions] Compacting duplicate snapshot payloads…');
    const result = await compactPostRevisionStorage(pool);
    console.log('[post-revisions] Done:', result);
    await pool.end();
}

main().catch(async (err) => {
    console.error('[post-revisions] FATAL:', err);
    try { await pool.end(); } catch (_) { /* ignore */ }
    process.exit(1);
});
