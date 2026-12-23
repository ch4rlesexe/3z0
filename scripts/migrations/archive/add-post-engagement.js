// Add engagement data (views and reactions) to existing posts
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

async function addEngagement() {
    try {
        console.log('Adding engagement data to posts...');
        
        // Get all existing posts
        const [posts] = await pool.execute('SELECT id, title, created_at FROM posts');
        console.log(`Found ${posts.length} posts to add engagement to`);
        
        // Get all users for reactions
        const [users] = await pool.execute('SELECT id FROM users');
        const userIds = users.map(u => u.id);
        console.log(`Found ${userIds.length} users for reactions`);
        
        if (posts.length === 0) {
            console.log('No posts found');
            return;
        }
        
        let totalViews = 0;
        let totalReactions = 0;
        
        for (const post of posts) {
            console.log(`\nProcessing: "${post.title}" (ID: ${post.id})`);
            
            // Add view_count to the post
            const viewCount = Math.floor(Math.random() * 5000) + 1000; // 1000-6000 views
            await pool.execute('UPDATE posts SET view_count = ? WHERE id = ?', [viewCount, post.id]);
            totalViews += viewCount;
            console.log(`  Added ${viewCount} views`);
            
            // Add reactions to the post
            const reactionTypes = ['like', 'love', 'laugh', 'wow', 'sad', 'angry'];
            const numReactions = Math.floor(Math.random() * 100) + 20; // 20-120 reactions per post
            
            const reactions = [];
            for (let i = 0; i < numReactions; i++) {
                const userId = userIds[Math.floor(Math.random() * userIds.length)];
                const reactionType = reactionTypes[Math.floor(Math.random() * reactionTypes.length)];
                
                // Random date between post creation and now
                const postCreated = new Date(post.created_at);
                const now = Date.now();
                const createdAt = new Date(postCreated.getTime() + Math.random() * (now - postCreated.getTime()));
                
                reactions.push([userId, post.id, reactionType, createdAt]);
            }
            
            if (reactions.length > 0) {
                const reactionValues = reactions.map(() => '(?, ?, ?, ?)').join(', ');
                try {
                    await pool.execute(
                        `INSERT IGNORE INTO reactions (user_id, post_id, reaction_type, created_at)
                         VALUES ${reactionValues}`,
                        reactions.flat()
                    );
                    totalReactions += reactions.length;
                    console.log(`  Added ${reactions.length} reactions`);
                } catch (error) {
                    if (error.code !== 'ER_DUP_ENTRY') {
                        console.error(`  Error adding reactions:`, error.message);
                    }
                }
            }
        }
        
        console.log('\n✅ Engagement data added successfully!');
        console.log(`Total views added: ${totalViews}`);
        console.log(`Total reactions added: ${totalReactions}`);
        console.log(`Average views per post: ${Math.floor(totalViews / posts.length)}`);
        console.log(`Average reactions per post: ${Math.floor(totalReactions / posts.length)}`);
        
    } catch (error) {
        console.error('Error adding engagement data:', error);
    } finally {
        await pool.end();
    }
}

addEngagement();

