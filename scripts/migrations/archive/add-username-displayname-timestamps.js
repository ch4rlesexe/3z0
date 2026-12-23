const mysql = require('mysql2');
const fs = require('fs');
const path = require('path');

// Load database configuration
require('dotenv').config();

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 's12_3z0',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

async function runMigration() {
    try {
        console.log('Adding username_changed_at and display_name_changed_at columns to users table...');
        
        // Read and execute the SQL file
        const sql = fs.readFileSync(path.join(__dirname, 'add-username-displayname-timestamps.sql'), 'utf8');
        const statements = sql.split(';').filter(s => s.trim().length > 0);
        
        for (const statement of statements) {
            if (statement.trim()) {
                await pool.promise().execute(statement);
                console.log('Executed:', statement.substring(0, 50) + '...');
            }
        }
        
        console.log('Migration completed successfully!');
        process.exit(0);
    } catch (error) {
        console.error('Migration failed:', error);
        process.exit(1);
    }
}

runMigration();





