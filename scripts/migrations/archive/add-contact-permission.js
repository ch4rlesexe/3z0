/**
 * Adds contact.manage permission and assigns it to admin and moderator roles.
 * Run once for existing databases: node scripts/add-contact-permission.js
 */

require('dotenv').config();
const pool = require('../config/database');

async function run() {
  try {
    await pool.execute(`
      INSERT IGNORE INTO permissions (name, description, category)
      VALUES ('contact.manage', 'View and respond to contact form submissions', 'contact')
    `);
    console.log('contact.manage permission added or already exists.');

    await pool.execute(`
      INSERT IGNORE INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r, permissions p
      WHERE r.name = 'admin' AND p.name = 'contact.manage'
    `);
    await pool.execute(`
      INSERT IGNORE INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r, permissions p
      WHERE r.name = 'moderator' AND p.name = 'contact.manage'
    `);
    console.log('contact.manage assigned to admin and moderator roles.');
    process.exit(0);
  } catch (err) {
    console.error('Error adding contact permission:', err.message);
    process.exit(1);
  }
}

run();
