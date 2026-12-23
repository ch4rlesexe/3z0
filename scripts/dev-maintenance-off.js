const pool = require('../config/database');
async function run() {
  await pool.execute("UPDATE site_settings SET value = '0' WHERE `key` = 'maintenance_mode'");
  await pool.execute("UPDATE site_settings SET value = '0' WHERE `key` = 'contact_requests_open'");
  process.exit(0);
}
run();
