const mysql = require('mysql2/promise');
require('dotenv').config();

async function fixVerificationStatus() {
    let connection;
    
    try {
        // Create connection
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            port: process.env.DB_PORT || 3306,
            database: process.env.DB_NAME || 'blog_db'
        });

        console.log('Connected to database');

        // Find users who have verification tokens but are marked as verified
        const [users] = await connection.execute(`
            SELECT id, username, email, verification_token, is_verified, email_verified
            FROM users 
            WHERE verification_token IS NOT NULL 
            AND (is_verified = TRUE OR email_verified = TRUE)
        `);

        console.log(`Found ${users.length} users with verification tokens who are marked as verified:`);
        
        if (users.length === 0) {
            console.log('No users need fixing. All verification statuses are correct.');
            return;
        }

        // Display users that will be fixed
        users.forEach(user => {
            console.log(`- ${user.username} (${user.email}) - Token: ${user.verification_token ? 'Present' : 'None'}, Verified: ${user.is_verified}, Email Verified: ${user.email_verified}`);
        });

        // Unverify these users
        const [result] = await connection.execute(`
            UPDATE users 
            SET is_verified = FALSE, email_verified = FALSE 
            WHERE verification_token IS NOT NULL 
            AND (is_verified = TRUE OR email_verified = TRUE)
        `);

        console.log(`\nFixed ${result.affectedRows} users. They now need to verify their email addresses.`);

        // Show updated status
        const [updatedUsers] = await connection.execute(`
            SELECT id, username, email, verification_token, is_verified, email_verified
            FROM users 
            WHERE verification_token IS NOT NULL
        `);

        console.log('\nUpdated verification status:');
        updatedUsers.forEach(user => {
            console.log(`- ${user.username} (${user.email}) - Verified: ${user.is_verified}, Email Verified: ${user.email_verified}`);
        });

    } catch (error) {
        console.error('Error fixing verification status:', error);
    } finally {
        if (connection) {
            await connection.end();
        }
    }
}

// Run the script
fixVerificationStatus();
