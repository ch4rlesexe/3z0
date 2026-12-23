const mysql = require('mysql2/promise');
require('dotenv').config();

async function setupStaffActionsLog() {
    let connection;
    
    try {
        console.log('Setting up staff actions log table...');
        
        // Create connection
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            database: process.env.DB_NAME || '3z0_blog'
        });

        // Create staff_actions_log table
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS staff_actions_log (
                id INT AUTO_INCREMENT PRIMARY KEY,
                staff_id INT NOT NULL,
                action_type VARCHAR(50) NOT NULL,
                description TEXT NOT NULL,
                target_user_id INT NULL,
                target_id INT NULL,
                ip_address VARCHAR(45) NULL,
                user_agent TEXT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_staff_id (staff_id),
                INDEX idx_action_type (action_type),
                INDEX idx_target_user_id (target_user_id),
                INDEX idx_created_at (created_at),
                FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);

        console.log('✅ Staff actions log table created successfully!');
        
    } catch (error) {
        console.error('❌ Error setting up staff actions log table:', error);
        process.exit(1);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

setupStaffActionsLog();
