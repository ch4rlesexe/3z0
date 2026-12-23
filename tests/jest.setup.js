/** Integration tests load server.js + DB; allow slow startup on Windows/Postgres. */
jest.setTimeout(30000);

// Only the integration/smoke CI job sets REQUIRE_TEST_DB=1 (with a real DB).
// The separate unit job runs with CI=true but no database — do not gate on CI alone.
if (process.env.REQUIRE_TEST_DB === '1') {
    const db = require('../config/database');
    beforeAll(async () => {
        try {
            await db.execute('SELECT 1');
        } catch (err) {
            throw new Error(
                `Test database unavailable (${err && err.message ? err.message : err}). `
                + 'Set DB_DRIVER/DB_* when REQUIRE_TEST_DB=1.'
            );
        }
    });
}
