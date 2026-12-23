/**
 * Migration: Add hide_followers and hide_following to users table.
 * Default FALSE = show lists by default.
 */
require('dotenv').config();
const pool = require('../config/database');

async function runMigration() {
    try {
        console.log('Adding hide_followers and hide_following to users table...');
        for (const col of ['hide_followers', 'hide_following']) {
            try {
                await pool.execute(`ALTER TABLE users ADD COLUMN ${col} TINYINT(1) NOT NULL DEFAULT 0`);
                console.log(`Added ${col}`);
            } catch (e) {
                if (!e.message || !e.message.includes('Duplicate')) throw e;
                console.log(`${col} already exists`);
            }
        }
        console.log('Migration completed successfully!');
        process.exit(0);
    } catch (error) {
        console.error('Migration failed:', error);
        process.exit(1);
    }
}

runMigration();
