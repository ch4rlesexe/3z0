// Create test comments on posts to test notifications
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

async function createTestComments() {
    try {
        console.log('Creating test comments on your posts...');
        
        // Get all posts by admin (ID 1)
        const [posts] = await pool.execute('SELECT id, title FROM posts WHERE author_id = 1');
        console.log(`Found ${posts.length} of your posts`);
        
        if (posts.length === 0) {
            console.log('No posts found');
            return;
        }
        
        // Get a random test user (not admin)
        const [testUsers] = await pool.execute('SELECT id, username FROM users WHERE id != 1 LIMIT 5');
        
        if (testUsers.length === 0) {
            console.log('No test users found');
            return;
        }
        
        console.log(`Found ${testUsers.length} test users to use`);
        
        const comments = [
            'Great post! Very informative.',
            'Thanks for sharing this.',
            'I found this really helpful.',
            'Nice write-up!',
            'This is exactly what I needed to know.',
            'Excellent content, keep it up!',
            'Very insightful, thank you.',
            'Love this post!'
        ];
        
        let commentCount = 0;
        
        for (const post of posts) {
            console.log(`\nPost: "${post.title}" (ID: ${post.id})`);
            
            // Create 3-5 comments per post
            const numComments = Math.floor(Math.random() * 3) + 3; // 3-5 comments
            
            for (let i = 0; i < numComments; i++) {
                const randomUser = testUsers[Math.floor(Math.random() * testUsers.length)];
                const randomComment = comments[Math.floor(Math.random() * comments.length)];
                
                try {
                    const [result] = await pool.execute(
                        'INSERT INTO comments (post_id, user_id, content, is_approved, created_at) VALUES (?, ?, ?, 1, NOW())',
                        [post.id, randomUser.id, randomComment]
                    );
                    
                    console.log(`  ✓ Comment by ${randomUser.username}: "${randomComment}"`);
                    commentCount++;
                    
                    // Now create the notification for the post author
                    await pool.execute(`
                        INSERT INTO notifications (user_id, from_user_id, type, title, message, created_at)
                        VALUES (?, ?, 'comment', 'New Comment', ?, NOW())
                    `, [
                        1, // post author (admin)
                        randomUser.id,
                        `${randomUser.username} commented on your post`
                    ]);
                    
                } catch (error) {
                    console.error(`  ✗ Error: ${error.message}`);
                }
            }
        }
        
        console.log(`\n✅ Created ${commentCount} test comments with notifications!`);
        
    } catch (error) {
        console.error('Error creating test comments:', error);
    } finally {
        await pool.end();
    }
}

createTestComments();

