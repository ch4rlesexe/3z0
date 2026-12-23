// Add 'wall_reply' type to notifications table ENUM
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

async function addWallReplyNotificationType() {
    try {
        console.log('Adding "wall_reply" notification type...');
        
        // Add 'wall_reply' to the type ENUM
        await pool.execute(`
            ALTER TABLE notifications
            MODIFY COLUMN type ENUM('wall_comment', 'follow', 'post_like', 'comment_like', 'mention', 'comment', 'wall_reply', 'warning') NOT NULL
        `);
        
        console.log('✅ Successfully added "wall_reply" notification type!');
        
    } catch (error) {
        console.error('Error adding wall_reply notification type:', error);
    } finally {
        await pool.end();
    }
}

addWallReplyNotificationType();

