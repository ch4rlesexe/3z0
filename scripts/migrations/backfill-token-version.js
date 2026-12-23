/**
 * Set token_version = 1 for any NULL rows so JWTs without `tv` cannot stay valid.
 *
 * Usage: node scripts/migrations/backfill-token-version.js
 */
require('dotenv').config();
const pool = require('../../config/database');

async function run() {
    try {
        const [result] = await pool.execute(
            'UPDATE users SET token_version = 1 WHERE token_version IS NULL'
        );
        const changed = result && (result.affectedRows ?? result.rowCount ?? 0);
        console.log(`Backfilled token_version for ${changed} user(s).`);
    } catch (err) {
        if (String(err.message || '').includes('token_version')) {
            console.log('token_version column missing — run npm run init-db first.');
            return;
        }
        throw err;
    }
}

run()
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(e);
        process.exit(1);
    });
