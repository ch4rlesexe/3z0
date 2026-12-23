/**
 * Close shared singletons once after all suites.
 * Do not call closeDatabase() in per-file afterAll — Jest reuses the same pool module.
 */
module.exports = async () => {
    try {
        const { closeRedis } = require('../config/redis');
        await closeRedis();
    } catch (_) {
        // ignore
    }
    try {
        const db = require('../config/database');
        if (typeof db.closeDatabase === 'function') {
            await db.closeDatabase();
        }
    } catch (_) {
        // ignore
    }
};
