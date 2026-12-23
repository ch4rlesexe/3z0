/**
 * Idempotent creation of the `user_mutes` table used by the per-user
 * mute/block feature. Runs at startup alongside the other ensure* helpers so
 * the live database self-heals without a manual migration.
 *
 * A row (muter_id -> muted_id) means `muter_id` has muted `muted_id`. The
 * relationship is enforced symmetrically by the application: if either side has
 * muted the other they cannot interact and do not see each other's content.
 */

const { getDriver } = require('./db-dialect');

async function ensureMutesSchema(exec) {
    const isPg = getDriver() === 'postgres';

    const sql = isPg
        ? `CREATE TABLE IF NOT EXISTS user_mutes (
                id SERIAL PRIMARY KEY,
                muter_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                muted_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (muter_id, muted_id)
            )`
        : `CREATE TABLE IF NOT EXISTS user_mutes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                muter_id INT NOT NULL,
                muted_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (muter_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (muted_id) REFERENCES users(id) ON DELETE CASCADE,
                UNIQUE KEY unique_mute (muter_id, muted_id),
                INDEX idx_mute_muter (muter_id),
                INDEX idx_mute_muted (muted_id)
            )`;

    await exec(sql);
}

module.exports = { ensureMutesSchema };
