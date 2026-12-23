/**
 * Migration: Add staff assignment and thread/reply support to contact requests.
 * Run once: node scripts/migrate-contact-assign-and-thread.js
 *
 * - contact_requests: assigned_to, assigned_at, thread_token
 * - contact_request_responses: is_from_requester; responded_by nullable
 * - Backfills thread_token for existing rows
 */

require('dotenv').config();
const pool = require('../config/database');
const crypto = require('crypto');

async function run() {
  try {
    // contact_requests: assigned_to, assigned_at, thread_token
    try {
      await pool.execute('ALTER TABLE contact_requests ADD COLUMN assigned_to INT NULL');
      console.log('Added contact_requests.assigned_to');
    } catch (e) {
      if (e.code !== 'ER_DUP_FIELD') throw e;
    }
    try {
      await pool.execute('ALTER TABLE contact_requests ADD COLUMN assigned_at DATETIME NULL');
      console.log('Added contact_requests.assigned_at');
    } catch (e) {
      if (e.code !== 'ER_DUP_FIELD') throw e;
    }
    try {
      await pool.execute('ALTER TABLE contact_requests ADD COLUMN thread_token VARCHAR(64) NULL UNIQUE');
      console.log('Added contact_requests.thread_token');
    } catch (e) {
      if (e.code !== 'ER_DUP_FIELD') throw e;
    }
    try {
      await pool.execute('ALTER TABLE contact_requests ADD CONSTRAINT fk_contact_assigned_to FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL');
    } catch (e) {
      if (e.code !== 'ER_DUP_KEY' && e.code !== 'ER_FK_DUP_NAME') throw e;
    }

    // Backfill thread_token for existing rows
    const [rows] = await pool.execute('SELECT id FROM contact_requests WHERE thread_token IS NULL');
    for (const row of rows) {
      const token = crypto.randomBytes(32).toString('hex');
      await pool.execute('UPDATE contact_requests SET thread_token = ? WHERE id = ?', [token, row.id]);
    }
    if (rows.length) console.log('Backfilled thread_token for', rows.length, 'rows');

    // contact_request_responses: is_from_requester; make responded_by nullable
    try {
      await pool.execute('ALTER TABLE contact_request_responses ADD COLUMN is_from_requester TINYINT(1) NOT NULL DEFAULT 0');
      console.log('Added contact_request_responses.is_from_requester');
    } catch (e) {
      if (e.code !== 'ER_DUP_FIELD') throw e;
    }
    try {
      await pool.execute('ALTER TABLE contact_request_responses MODIFY COLUMN responded_by INT NULL');
      console.log('Made contact_request_responses.responded_by nullable');
    } catch (e) {
      console.log('responded_by modify skipped:', e.message);
    }

    console.log('Migration done.');
    process.exit(0);
  } catch (err) {
    console.error('Migration error:', err);
    process.exit(1);
  }
}

run();
