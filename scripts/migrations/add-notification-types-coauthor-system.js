#!/usr/bin/env node
/**
 * Migration: ensure notifications.type supports coauthor_removed and system.
 * - MySQL: widen ENUM via MODIFY COLUMN
 * - PostgreSQL: ADD VALUE on native enum, or no-op when type is VARCHAR/TEXT
 */

require('dotenv').config();
const pool = require('../../config/database');
const { getDbDriver, closeDatabase } = require('../../config/database');

const REQUIRED_TYPES = [
    'wall_comment',
    'follow',
    'post_like',
    'comment_like',
    'mention',
    'comment',
    'warning',
    'wall_reply',
    'coauthor_invite',
    'coauthor_removed',
    'system',
];

const MYSQL_ENUM_SQL = `ALTER TABLE notifications
    MODIFY COLUMN type ENUM(
        'wall_comment',
        'follow',
        'post_like',
        'comment_like',
        'mention',
        'comment',
        'warning',
        'wall_reply',
        'coauthor_invite',
        'coauthor_removed',
        'system'
    ) NOT NULL`;

async function ensurePostgresEnumValues(enumTypeName) {
    const [existingRows] = await pool.execute(
        `SELECT e.enumlabel
         FROM pg_type t
         JOIN pg_enum e ON e.enumtypid = t.oid
         WHERE t.typname = ?`,
        [enumTypeName]
    );
    const existing = new Set((existingRows || []).map((row) => String(row.enumlabel)));
    for (const value of REQUIRED_TYPES) {
        if (existing.has(value)) continue;
        await pool.execute(`ALTER TYPE ${enumTypeName} ADD VALUE '${value}'`);
        existing.add(value);
        console.log(`[notification-types] Added enum value: ${value}`);
    }
}

async function migrate() {
    const driver = getDbDriver();
    console.log(`[notification-types] Running on ${driver}…`);

    try {
        if (driver === 'postgres') {
            const [cols] = await pool.execute(
                `SELECT data_type, udt_name
                 FROM information_schema.columns
                 WHERE table_schema = current_schema()
                   AND table_name = 'notifications'
                   AND column_name = 'type'`
            );
            if (!cols.length) {
                console.log('[notification-types] notifications.type column missing — skipping');
                return;
            }

            const col = cols[0];
            const dataType = String(col.data_type || '').toLowerCase();
            if (dataType === 'character varying' || dataType === 'text') {
                console.log('[notification-types] notifications.type is VARCHAR/TEXT — no enum patch needed');
                return;
            }

            if (dataType === 'user-defined' && col.udt_name) {
                await ensurePostgresEnumValues(col.udt_name);
                console.log('[notification-types] PostgreSQL enum values ensured');
                return;
            }

            console.log(`[notification-types] Unhandled PostgreSQL type (${dataType}) — skipping`);
            return;
        }

        await pool.execute(MYSQL_ENUM_SQL);
        console.log('[notification-types] MySQL ENUM updated (coauthor_removed, system)');
    } catch (error) {
        if (/duplicate|already exists|42710|42P07/i.test(String(error.message || ''))) {
            console.log('[notification-types] Already applied — skipping');
            return;
        }
        throw error;
    } finally {
        await closeDatabase();
    }
}

migrate().catch((error) => {
    console.error('Migration failed:', error.message || error);
    process.exit(1);
});
