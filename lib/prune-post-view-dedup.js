/**
 * Prune old post_view_dedup rows (call on a schedule from server.js).
 */
const pool = require('../config/database');

async function prunePostViewDedup() {
    try {
        const [result] = await pool.execute(
            'DELETE FROM post_view_dedup WHERE viewed_at < NOW() - INTERVAL 25 HOUR'
        );
        const removed = result && (result.affectedRows ?? result.rowCount ?? 0);
        if (removed > 0) {
            console.log(`Pruned ${removed} post_view_dedup row(s).`);
        }
    } catch (err) {
        console.warn('post_view_dedup prune failed:', err.message);
    }
}

module.exports = { prunePostViewDedup };
