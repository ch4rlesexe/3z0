// Add 'comment', 'warning', 'wall_reply' to notifications table ENUM (for existing DBs)
const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || '3z0_blog',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

async function addNotificationTypes() {
    try {
        console.log('Adding "comment", "warning", "wall_reply" notification types...');
        
        const [columns] = await pool.execute(`
            SHOW COLUMNS FROM notifications WHERE Field = 'type'
        `);
        
        console.log('Current type values:', columns[0].Type);
        
        await pool.execute(`
            ALTER TABLE notifications 
            MODIFY COLUMN type ENUM('wall_comment', 'follow', 'post_like', 'comment_like', 'mention', 'comment', 'warning', 'wall_reply') NOT NULL
        `);
        
        console.log('✅ Successfully added notification types!');
        
    } catch (error) {
        console.error('Error adding notification types:', error);
    } finally {
        await pool.end();
    }
}

addNotificationTypes();

