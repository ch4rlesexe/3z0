const mysql = require('mysql2/promise');
require('dotenv').config();

async function setupPunishmentHistory() {
    let connection;
    
    try {
        // Create connection
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            database: process.env.DB_NAME || '3z0_org'
        });

        console.log('Database connected successfully');

        // Add ban_expires_at and deactivation_expires_at columns to users table
        console.log('Adding ban and deactivation expiration columns to users table...');
        
        try {
            await connection.execute(`
                ALTER TABLE users 
                ADD COLUMN ban_expires_at DATETIME NULL,
                ADD COLUMN deactivation_expires_at DATETIME NULL
            `);
            console.log('✓ Added ban_expires_at and deactivation_expires_at columns');
        } catch (error) {
            if (error.code === 'ER_DUP_FIELDNAME') {
                console.log('✓ ban_expires_at and deactivation_expires_at columns already exist');
            } else {
                throw error;
            }
        }

        // Create punishment_history table
        console.log('Creating punishment_history table...');
        
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS punishment_history (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                admin_id INT NOT NULL,
                action_type ENUM('ban', 'temp_ban', 'unban', 'deactivate', 'reactivate', 'warning', 'comment_hidden', 'comment_shown', 'post_hidden', 'post_shown') NOT NULL,
                reason TEXT,
                duration_hours INT NULL,
                expires_at DATETIME NULL,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_user_id (user_id),
                INDEX idx_admin_id (admin_id),
                INDEX idx_action_type (action_type),
                INDEX idx_created_at (created_at)
            )
        `);
        console.log('✓ Created punishment_history table');

        // Create user_activity_log table
        console.log('Creating user_activity_log table...');
        
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS user_activity_log (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                activity_type VARCHAR(80) NOT NULL,
                description TEXT,
                ip_address VARCHAR(45),
                user_agent TEXT,
                metadata JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                INDEX idx_user_id (user_id),
                INDEX idx_activity_type (activity_type),
                INDEX idx_created_at (created_at)
            )
        `);
        console.log('✓ Created user_activity_log table');

        console.log('\n🎉 Punishment history and activity logging setup completed successfully!');
        console.log('\nTables created:');
        console.log('- punishment_history: Stores admin actions (bans, warnings, etc.)');
        console.log('- user_activity_log: Stores user activities (logins, posts, comments, etc.)');
        console.log('\nNew columns added to users table:');
        console.log('- ban_expires_at: For temporary bans');
        console.log('- deactivation_expires_at: For temporary deactivations');

    } catch (error) {
        console.error('Error setting up punishment history:', error);
        process.exit(1);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

// Run the setup
setupPunishmentHistory();
