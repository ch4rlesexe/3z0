/**
 * Optional indexes for hot list/sort paths (safe to re-run).
 *
 * Usage: node scripts/migrations/add-query-performance-indexes.js
 */
require('dotenv').config();
const pool = require('../../config/database');
const { getDriver } = require('../../lib/db-dialect');

const INDEXES = [
    {
        table: 'wall_messages',
        name: 'idx_wall_user_parent_hidden_created',
        mysql: 'CREATE INDEX idx_wall_user_parent_hidden_created ON wall_messages (user_id, parent_id, is_hidden, created_at)',
        postgres: 'CREATE INDEX IF NOT EXISTS idx_wall_user_parent_hidden_created ON wall_messages (user_id, parent_id, is_hidden, created_at)',
    },
    {
        table: 'reactions',
        name: 'idx_reactions_post_id',
        mysql: 'CREATE INDEX idx_reactions_post_id ON reactions (post_id)',
        postgres: 'CREATE INDEX IF NOT EXISTS idx_reactions_post_id ON reactions (post_id)',
    },
    {
        table: 'comments',
        name: 'idx_comments_post_approved',
        mysql: 'CREATE INDEX idx_comments_post_approved ON comments (post_id, is_approved)',
        postgres: 'CREATE INDEX IF NOT EXISTS idx_comments_post_approved ON comments (post_id, is_approved)',
    },
    {
        table: 'comments',
        name: 'idx_comments_parent_id',
        mysql: 'CREATE INDEX idx_comments_parent_id ON comments (parent_id)',
        postgres: 'CREATE INDEX IF NOT EXISTS idx_comments_parent_id ON comments (parent_id)',
    },
    {
        table: 'wall_messages',
        name: 'idx_wall_parent_id',
        mysql: 'CREATE INDEX idx_wall_parent_id ON wall_messages (parent_id)',
        postgres: 'CREATE INDEX IF NOT EXISTS idx_wall_parent_id ON wall_messages (parent_id)',
    },
];

async function run() {
    const driver = getDriver();
    for (const idx of INDEXES) {
        const sql = driver === 'postgres' ? idx.postgres : idx.mysql;
        try {
            await pool.execute(sql);
            console.log(`OK: ${idx.name} on ${idx.table}`);
        } catch (err) {
            const msg = String(err.message || err);
            if (/duplicate|already exists|ER_DUP_KEYNAME/i.test(msg)) {
                console.log(`Skip (exists): ${idx.name}`);
            } else {
                console.warn(`Warn ${idx.name}:`, msg);
            }
        }
    }
}

run()
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(e);
        process.exit(1);
    });
