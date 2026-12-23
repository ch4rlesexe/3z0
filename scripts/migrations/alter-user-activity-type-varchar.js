#!/usr/bin/env node
/**
 * One-time migration: user_activity_log.activity_type was ENUM and rejected values
 * like token_refreshed, user_registered, etc. Widen to VARCHAR(80).
 *
 * Run: node scripts/migrations/alter-user-activity-type-varchar.js
 * (requires .env with DB_* set)
 */
require('dotenv').config();
const pool = require('../../config/database');
const { getDbDriver } = require('../../config/database');
const { closeDatabase } = require('../../config/database');

async function migrate() {
    const driver = getDbDriver();

    try {
        if (driver === 'postgres') {
            await pool.execute(
                'ALTER TABLE user_activity_log ALTER COLUMN activity_type TYPE VARCHAR(80)'
            );
        } else {
            await pool.execute(
                'ALTER TABLE user_activity_log MODIFY COLUMN activity_type VARCHAR(80) NOT NULL'
            );
        }
        console.log(`OK: user_activity_log.activity_type is now VARCHAR(80) (${driver}).`);
    } catch (e) {
        if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_TABLE' || e.code === '42703' || e.code === '42P01') {
            console.log('Skip:', e.message);
            process.exit(0);
        }
        throw e;
    } finally {
        await closeDatabase();
    }
}

migrate().catch((err) => {
    console.error(err);
    process.exit(1);
});
