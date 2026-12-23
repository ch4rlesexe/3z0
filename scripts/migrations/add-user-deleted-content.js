/**
 * Soft-delete columns for user-removed comments and wall messages.
 *
 * Usage: node scripts/migrations/add-user-deleted-content.js
 */
require('dotenv').config();
const pool = require('../../config/database');
const { getDriver } = require('../../lib/db-dialect');

const COLUMNS = [
    { table: 'comments', column: 'deleted_by_user_at', mysql: 'TIMESTAMP NULL', postgres: 'TIMESTAMP NULL' },
    { table: 'comments', column: 'deleted_by_moderator_at', mysql: 'TIMESTAMP NULL', postgres: 'TIMESTAMP NULL' },
    { table: 'wall_messages', column: 'deleted_by_user_at', mysql: 'TIMESTAMP NULL', postgres: 'TIMESTAMP NULL' },
    { table: 'wall_messages', column: 'deleted_by_moderator_at', mysql: 'TIMESTAMP NULL', postgres: 'TIMESTAMP NULL' }
];

async function columnExists(table, column) {
    const driver = getDriver();
    if (driver === 'postgres') {
        const [rows] = await pool.execute(
            `SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = ? AND column_name = ?`,
            [table, column]
        );
        return rows.length > 0;
    }
    const [rows] = await pool.execute(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
        [table, column]
    );
    return rows.length > 0;
}

async function ensureWallUpdatedAt() {
    if (await columnExists('wall_messages', 'updated_at')) {
        return;
    }
    const type = getDriver() === 'postgres' ? 'TIMESTAMP NULL' : 'TIMESTAMP NULL';
    try {
        await pool.execute(`ALTER TABLE wall_messages ADD COLUMN updated_at ${type}`);
        console.log('OK: wall_messages.updated_at');
    } catch (err) {
        if (!/duplicate|already exists/i.test(String(err.message))) {
            console.warn('wall_messages.updated_at:', err.message);
        }
    }
}

async function backfillTable(table) {
    const contentCol = table === 'comments' ? 'content' : 'message';
    const hasUpdatedAt = await columnExists(table, 'updated_at');
    const tsExpr = hasUpdatedAt
        ? 'COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)'
        : 'COALESCE(created_at, CURRENT_TIMESTAMP)';

    const [result] = await pool.execute(
        `UPDATE ${table}
         SET deleted_by_user_at = ${tsExpr}
         WHERE deleted_by_user_at IS NULL
           AND TRIM(COALESCE(${contentCol}, '')) = ''`,
        []
    );
    const n = result.affectedRows ?? result.rowCount ?? 0;
    console.log(`Backfill ${table}: ${n} empty row(s) marked deleted_by_user_at`);
}

async function run() {
    for (const { table, column, mysql, postgres } of COLUMNS) {
        if (await columnExists(table, column)) {
            console.log(`Skip: ${table}.${column} already exists`);
            continue;
        }
        const type = getDriver() === 'postgres' ? postgres : mysql;
        try {
            await pool.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
            console.log(`OK: ${table}.${column}`);
        } catch (err) {
            if (/duplicate|already exists/i.test(String(err.message))) {
                console.log(`Skip: ${table}.${column} (${err.message})`);
            } else {
                throw err;
            }
        }
    }

    await ensureWallUpdatedAt();

    for (const table of ['comments', 'wall_messages']) {
        try {
            await backfillTable(table);
        } catch (err) {
            console.warn(`Backfill failed ${table}:`, err.message);
        }
    }

    process.exit(0);
}

run().catch((err) => {
    console.error(err);
    process.exit(1);
});
