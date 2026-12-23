/**
 * Creates contact_requests and contact_request_responses tables if they don't exist.
 * Run: node scripts/create-contact-tables.js
 */

require('dotenv').config();
const pool = require('../config/database');

async function run() {
  try {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS contact_requests (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL,
        subject VARCHAR(500) NOT NULL,
        message TEXT NOT NULL,
        category VARCHAR(50) NULL,
        status ENUM('open', 'closed') DEFAULT 'open',
        assigned_to INT NULL,
        assigned_at DATETIME NULL,
        thread_token VARCHAR(64) NULL UNIQUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_status (status),
        INDEX idx_category (category),
        INDEX idx_created_at (created_at),
        INDEX idx_thread_token (thread_token),
        FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL
      )
    `);
    console.log('contact_requests table created or already exists.');

    await pool.execute(`
      CREATE TABLE IF NOT EXISTS contact_request_responses (
        id INT AUTO_INCREMENT PRIMARY KEY,
        contact_request_id INT NOT NULL,
        responded_by INT NULL,
        is_from_requester TINYINT(1) NOT NULL DEFAULT 0,
        message TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (contact_request_id) REFERENCES contact_requests(id) ON DELETE CASCADE,
        FOREIGN KEY (responded_by) REFERENCES users(id) ON DELETE SET NULL,
        INDEX idx_contact_request_id (contact_request_id)
      )
    `);
    console.log('contact_request_responses table created or already exists.');
    process.exit(0);
  } catch (err) {
    console.error('Error creating contact tables:', err.message);
    process.exit(1);
  }
}

run();
