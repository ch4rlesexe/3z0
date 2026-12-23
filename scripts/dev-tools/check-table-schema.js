const mysql = require('mysql2/promise');
require('dotenv').config();

async function checkSchema() {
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
        console.log('Checking punishment_history table schema...\n');
        
        const [schema] = await pool.execute('DESCRIBE punishment_history');
        console.log('Table schema:');
        console.table(schema);
        
        // Check a sample record
        const [rows] = await pool.execute('SELECT * FROM punishment_history LIMIT 1');
        if (rows.length > 0) {
            console.log('\nSample record:');
            console.log(JSON.stringify(rows[0], null, 2));
        }
        
    } catch (error) {
        console.error('Error:', error.message);
    } finally {
        await pool.end();
    }
}

checkSchema();

