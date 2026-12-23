#!/usr/bin/env node
/**
 * Migration: post_revisions table for collaborative edit history (3Z0-29).
 * Safe to re-run.
 */
require('dotenv').config();
const pool = require('../../config/database');
const { ensurePostRevisionsSchema } = require('../../lib/post-revisions');

async function run() {
    console.log('[post-revisions] Creating post_revisions if needed…');
    await ensurePostRevisionsSchema((sql, params) => pool.execute(sql, params || []));
    console.log('[post-revisions] Done.');
    process.exit(0);
}

run().catch((err) => {
    console.error('[post-revisions] FATAL:', err);
    process.exit(1);
});
