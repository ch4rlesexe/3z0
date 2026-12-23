// Clean posts - remove auto-generated test posts, keep only user's original posts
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

async function cleanPosts() {
    try {
        console.log('Cleaning posts...');
        
        // First, let's see what posts exist and who created them
        const [allPosts] = await pool.execute(`
            SELECT p.id, p.title, p.author_id, u.username, p.created_at
            FROM posts p
            LEFT JOIN users u ON p.author_id = u.id
            ORDER BY p.created_at DESC
        `);
        
        console.log(`\nFound ${allPosts.length} total posts:`);
        allPosts.forEach((post, index) => {
            console.log(`${index + 1}. ID: ${post.id} - "${post.title}" by ${post.username} (${post.created_at})`);
        });
        
        // Get user ID (assuming admin user has ID 1 or username 'admin')
        const [users] = await pool.execute('SELECT id, username FROM users WHERE username = ? OR is_admin = 1', ['admin']);
        let userId;
        
        if (users.length > 0) {
            userId = users[0].id;
            console.log(`\nFound admin user: ${users[0].username} (ID: ${userId})`);
        } else {
            console.log('\nNo admin user found, using ID 1 as default');
            userId = 1;
        }
        
        // Get the posts that belong to the user
        const [userPosts] = await pool.execute('SELECT id, title FROM posts WHERE author_id = ?', [userId]);
        
        console.log(`\nYour posts (${userPosts.length}):`);
        userPosts.forEach((post, index) => {
            console.log(`${index + 1}. "${post.title}" (ID: ${post.id})`);
        });
        
        // Delete all posts that are NOT from the user
        const [result] = await pool.execute('DELETE FROM posts WHERE author_id != ?', [userId]);
        
        console.log(`\n✅ Deleted ${result.affectedRows} posts.`);
        console.log(`Kept ${userPosts.length} of your posts.`);
        
        // Also clean up related data
        console.log('\nCleaning up orphaned data...');
        
        // Delete reactions for deleted posts
        const [delReactions] = await pool.execute(`
            DELETE FROM reactions 
            WHERE post_id NOT IN (SELECT id FROM posts)
        `);
        console.log(`Deleted ${delReactions.affectedRows} reactions.`);
        
        // Delete comments for deleted posts
        const [delComments] = await pool.execute(`
            DELETE FROM comments 
            WHERE post_id NOT IN (SELECT id FROM posts)
        `);
        console.log(`Deleted ${delComments.affectedRows} comments.`);
        
        // Delete wall messages from deleted users
        const [delWallMsgs] = await pool.execute(`
            DELETE FROM wall_messages 
            WHERE user_id NOT IN (SELECT id FROM users) OR author_id NOT IN (SELECT id FROM users)
        `);
        console.log(`Deleted ${delWallMsgs.affectedRows} orphaned wall messages.`);
        
        console.log('\n✅ Cleanup complete!');
        
    } catch (error) {
        console.error('Error cleaning posts:', error);
    } finally {
        await pool.end();
    }
}

cleanPosts();

