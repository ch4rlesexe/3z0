/**
 * Initialize admin feature tables: site_settings, announcements, audit_log.
 * Run with: node scripts/init-admin-features.js
 */

const mysql = require('mysql2/promise');
require('dotenv').config();

async function run() {
    let connection;
    try {
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            database: process.env.DB_NAME || '3z0_blog',
            port: process.env.DB_PORT || 3306
        });

        // Site settings (key-value)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS site_settings (
                id INT AUTO_INCREMENT PRIMARY KEY,
                \`key\` VARCHAR(100) NOT NULL UNIQUE,
                value TEXT,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        console.log('site_settings table ready');

        // Seed default settings (site name = 3Z0; tagline for SEO/social)
        const defaults = [
            ['site_name', '3Z0'],
            ['site_tagline', 'Modern Blog & Insights | Technology, Design & Innovation'],
            ['maintenance_mode', '0'],
            ['comment_moderation', 'hold'],
            ['contact_requests_open', '1']
        ];
        for (const [k, v] of defaults) {
            await connection.execute(
                'INSERT IGNORE INTO site_settings (`key`, value) VALUES (?, ?)',
                [k, v]
            );
        }

        // Announcements (site-wide or per-role)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS announcements (
                id INT AUTO_INCREMENT PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                message TEXT NOT NULL,
                target_roles JSON NULL COMMENT '["admin","user"] or null for all',
                starts_at DATETIME NULL,
                ends_at DATETIME NULL,
                created_by INT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_dates (starts_at, ends_at)
            )
        `);
        console.log('announcements table ready');

        // Audit log (security / admin actions)
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS audit_log (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NULL,
                action VARCHAR(100) NOT NULL,
                entity_type VARCHAR(50) NULL,
                entity_id VARCHAR(50) NULL,
                details JSON NULL,
                ip_address VARCHAR(45) NULL,
                user_agent TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
                INDEX idx_user (user_id),
                INDEX idx_action (action),
                INDEX idx_created (created_at)
            )
        `);
        console.log('audit_log table ready');

        // Optional: post_categories for creating categories before any post uses them
        try {
            await connection.execute(`
                CREATE TABLE IF NOT EXISTS post_categories (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    name VARCHAR(100) NOT NULL UNIQUE,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            `);
            console.log('post_categories table ready');
        } catch (e) {
            console.log('post_categories skip:', e.message);
        }

        console.log('\nAdmin feature tables initialized.');
    } catch (err) {
        console.error('Error:', err);
        process.exit(1);
    } finally {
        if (connection) await connection.end();
    }
}

run();
