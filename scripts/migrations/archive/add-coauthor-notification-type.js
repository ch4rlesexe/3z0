/**
 * Migration: Add 'coauthor_invite' to notifications table ENUM type
 * 
 * This script updates the notifications table 'type' column to include 
 * the 'coauthor_invite' value in the ENUM to support co-author invitations.
 */

const mysql = require('mysql2/promise');
require('dotenv').config();

async function migrate() {
    let connection;
    
    try {
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            database: process.env.DB_NAME || 'blog_db',
            port: process.env.DB_PORT || 3306
        });

        console.log('Connected to database');

        // Check if coauthor_invite is already in the enum by trying to alter it.
        // We redefine the entire enum list to ensure it's correct.
        const [rows] = await connection.execute(`
            ALTER TABLE notifications 
            MODIFY COLUMN type ENUM(
                'wall_comment', 
                'follow', 
                'post_like', 
                'comment_like', 
                'mention', 
                'comment', 
                'warning', 
                'wall_reply', 
                'coauthor_invite',
                'coauthor_removed',
                'system'
            ) NOT NULL
        `);
        
        console.log('Successfully updated notifications.type ENUM to include coauthor/system types');

    } catch (error) {
        console.error('Migration failed:', error.message);
        if (error.message.includes("Data truncated")) {
            console.log('Note: This could mean some invalid data was already in the type column.');
        }
    } finally {
        if (connection) {
            await connection.end();
            console.log('Connection closed');
        }
    }
}

migrate();
