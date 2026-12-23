const mysql = require('mysql2/promise');
require('dotenv').config();

async function checkPunishmentHistory() {
    const pool = mysql.createPool({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || '3z0_blog',
        port: process.env.DB_PORT || 3306,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0
    });

    try {
        console.log('Checking punishment_history table...\n');
        
        const [rows] = await pool.execute('SELECT * FROM punishment_history ORDER BY created_at DESC LIMIT 20');
        
        if (rows.length === 0) {
            console.log('No punishment history found.');
        } else {
            console.log(`Found ${rows.length} records:\n`);
            rows.forEach((row, index) => {
                console.log(`${index + 1}. ${row.action_type}`);
                console.log(`   User ID: ${row.user_id}, Admin ID: ${row.admin_id}`);
                console.log(`   Created: ${row.created_at}`);
                console.log(`   Details: ${row.details}`);
                console.log('');
            });
        }
        
        const [countRows] = await pool.execute('SELECT COUNT(*) as total FROM punishment_history');
        console.log(`\nTotal punishment records: ${countRows[0].total}`);
        
    } catch (error) {
        console.error('Error:', error.message);
        if (error.code === 'ECONNREFUSED') {
            console.log('Database connection refused. Make sure MariaDB/MySQL is running.');
        }
    } finally {
        await pool.end();
    }
}

checkPunishmentHistory();

