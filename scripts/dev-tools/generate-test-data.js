#!/usr/bin/env node

/**
 * Test Data Generator
 * Generates sample users, posts, and comments for development.
 */

const bcrypt = require('bcryptjs');
const readline = require('readline');
require('dotenv').config();
const pool = require('../../config/database');
const { getDbDriver } = require('../../config/database');

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

async function question(prompt) {
    return new Promise((resolve) => rl.question(prompt, resolve));
}

async function generate() {
    try {
        console.log('🧪 3Z0 Test Data Generator');
        console.log('==========================\n');

        const userCount = parseInt(await question('How many users to create? (default: 5): ')) || 5;
        const postsPerUser = parseInt(await question('Posts per user? (default: 3): ')) || 3;
        const commentsPerPost = parseInt(await question('Comments per post? (default: 2): ')) || 2;

        console.log(`Using database driver: ${getDbDriver()}`);

        console.log('\n👤 Creating users...');
        const userIds = [];
        const passwordHash = await bcrypt.hash('password123', 10);

        for (let i = 1; i <= userCount; i++) {
            const username = `testuser_${Date.now()}_${i}`;
            const email = `test_${Date.now()}_${i}@example.com`;
            
            const [result] = await pool.execute(
                'INSERT INTO users (username, email, password, display_name, is_verified, email_verified) VALUES (?, ?, ?, ?, TRUE, TRUE)',
                [username, email, passwordHash, `Test User ${i}`]
            );
            userIds.push(result.insertId);
        }
        console.log(`✅ Created ${userCount} users.`);

        console.log('\n📝 Creating posts...');
        const postIds = [];
        const categories = ['Technology', 'Design', 'Finance', 'Lifestyle', 'Productivity'];

        for (const userId of userIds) {
            for (let j = 1; j <= postsPerUser; j++) {
                const title = `Sample Post ${j} by User ${userId}`;
                const slug = `${title.toLowerCase().replace(/ /g, '-')}-${Date.now()}-${j}`;
                const content = `<p>This is a sample post content for <strong>${title}</strong>.</p><p>It contains some <em>formatted</em> text and should be enough for testing.</p>`;
                const category = categories[Math.floor(Math.random() * categories.length)];

                const [result] = await pool.execute(
                    "INSERT INTO posts (title, slug, content, author_id, status, category, tags, published_at) VALUES (?, ?, ?, ?, 'published', ?, ?, NOW())",
                    [title, slug, content, userId, category, JSON.stringify(['test', 'sample'])]
                );
                postIds.push(result.insertId);
            }
        }
        console.log(`✅ Created ${postIds.length} posts.`);

        console.log('\n💬 Creating comments...');
        for (const postId of postIds) {
            for (let k = 1; k <= commentsPerPost; k++) {
                const commenterId = userIds[Math.floor(Math.random() * userIds.length)];
                const content = `This is a sample comment #${k} on post #${postId}. Great read!`;

                await pool.execute(
                    'INSERT INTO comments (post_id, user_id, content, is_approved) VALUES (?, ?, ?, TRUE)',
                    [postId, commenterId, content]
                );
            }
        }
        console.log(`✅ Created ${postIds.length * commentsPerPost} comments.`);

        console.log('\n🎉 Test data generation complete!');
    } catch (error) {
        console.error('\n❌ Generation failed:', error.message);
    } finally {
        rl.close();
    }
}

generate();
