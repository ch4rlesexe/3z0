const pool = require('../config/database');
const bcrypt = require('bcryptjs');

const firstNames = [
    'James', 'Sarah', 'Michael', 'Emily', 'David', 'Jessica', 'Daniel', 'Olivia',
    'Christopher', 'Amanda', 'Matthew', 'Ashley', 'Andrew', 'Nicole', 'Joshua',
    'Michelle', 'Joseph', 'Jennifer', 'Kevin', 'Laura', 'Ryan', 'Elizabeth',
    'Brandon', 'Maria', 'Justin', 'Katherine', 'Jason', 'Patricia', 'Thomas',
    'Linda', 'Mark', 'Barbara', 'Paul', 'Susan', 'Steven', 'Nancy', 'Timothy',
    'Lisa', 'Kenneth', 'Karen', 'Brian', 'Helen', 'George', 'Sandra', 'Edward',
    'Donna', 'Ronald', 'Carol', 'Frank', 'Ruth'
];

const lastNames = [
    'Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis',
    'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Wilson', 'Anderson', 'Thomas',
    'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee', 'Thompson', 'White', 'Harris',
    'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson', 'Walker', 'Young',
    'King', 'Wright', 'Lopez', 'Hill', 'Scott', 'Green', 'Adams', 'Baker',
    'Gonzalez', 'Nelson', 'Carter', 'Mitchell', 'Perez', 'Roberts', 'Turner',
    'Phillips', 'Campbell', 'Parker', 'Evans', 'Edwards'
];

const genericUsernames = [
    'user2025', 'member001', 'account_alpha', 'newuser99', 'profile_123',
    'member_beta', 'user_test', 'account_gamma', 'newbie2025', 'profile_live',
    'user_charlie', 'member_delta', 'account_echo', 'user_foxtrot', 'profile_golf',
    'user_hotel', 'member_india', 'account_juliet', 'user_kilo', 'profile_lima',
    'user_mike', 'member_november', 'account_oscar', 'user_papa', 'profile_quebec',
    'user_romeo', 'member_sierra', 'account_tango', 'user_uniform', 'profile_victor',
    'user_whiskey', 'member_xray', 'account_yankee', 'user_zulu', 'profile_ace',
    'user_alpha2', 'member_beta2', 'account_gamma2', 'user_delta2', 'profile_echo2',
    'user_foxtrot2', 'member_golf2', 'account_hotel2', 'user_india2', 'profile_juliet2'
];

const posts = [
    { title: 'Getting Started with Web Development', excerpt: 'Introduction to HTML, CSS, and JavaScript fundamentals.' },
    { title: 'Exploring Modern JavaScript Features', excerpt: 'Understanding ES6+ features like async/await and destructuring.' },
    { title: 'Best Practices for API Design', excerpt: 'How to design RESTful APIs that are intuitive and efficient.' },
    { title: 'Database Optimization Tips', excerpt: 'Improving query performance and indexing strategies.' },
    { title: 'Security Best Practices', excerpt: 'Protecting your application from common vulnerabilities.' }
];

async function generateUsers() {
    try {
        console.log('Generating 50 users with various activity...');
        
        const users = [];
        const now = Date.now();
        
        for (let i = 0; i < 50; i++) {
            const firstName = firstNames[Math.floor(Math.random() * firstNames.length)];
            const lastName = lastNames[Math.floor(Math.random() * lastNames.length)];
            const username = genericUsernames[i % genericUsernames.length] + '_' + Math.floor(Math.random() * 9999);
            const email = username.toLowerCase() + '@example.com';
            const password = await bcrypt.hash('password123', 10);
            
            // Create user at various points in the past (within last 6 months)
            const createdAt = new Date(now - Math.random() * 180 * 24 * 60 * 60 * 1000);
            
            const [result] = await pool.execute(`
                INSERT INTO users (username, email, password, first_name, last_name, display_name, 
                    is_verified, email_verified, profile_picture, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
            `, [
                username,
                email,
                password,
                firstName,
                lastName,
                firstName + ' ' + lastName,
                '/assets/default-avatar.svg',
                createdAt
            ]);
            
            const userId = result.insertId;
            users.push({ id: userId, username, created_at: createdAt });
            
            console.log(`Created user ${i + 1}/50: ${username}`);
        }
        
        console.log('\nCreating posts and comments for users...');
        
        // Create posts
        const postIds = [];
        for (let i = 0; i < users.length; i++) {
            const user = users[i];
            const postIdx = i % posts.length;
            const post = posts[postIdx];
            
            const postDate = new Date(user.created_at.getTime() + Math.random() * 30 * 24 * 60 * 60 * 1000);
            
            const [postResult] = await pool.execute(`
                INSERT INTO posts (author_id, title, slug, content, excerpt, status, created_at, published_at)
                VALUES (?, ?, ?, ?, ?, 'published', ?, ?)
            `, [
                user.id,
                post.title,
                post.title.toLowerCase().replace(/\s+/g, '-') + '-' + Date.now() + i,
                `<p>${post.excerpt}</p><p>Full content of ${post.title}.</p>`,
                post.excerpt,
                postDate,
                postDate
            ]);
            
            postIds.push(postResult.insertId);
        }
        
        // Create comments on random posts
        for (let i = 0; i < users.length * 2; i++) {
            const randomUser = users[Math.floor(Math.random() * users.length)];
            const randomPostId = postIds[Math.floor(Math.random() * postIds.length)];
            
            const post = await pool.query('SELECT created_at FROM posts WHERE id = ?', [randomPostId]);
            const postCreated = new Date(post[0][0].created_at);
            const commentDate = new Date(postCreated.getTime() + Math.random() * 7 * 24 * 60 * 60 * 1000);
            
            await pool.execute(`
                INSERT INTO comments (post_id, user_id, content, is_approved, created_at)
                VALUES (?, ?, ?, 1, ?)
            `, [
                randomPostId,
                randomUser.id,
                `Great post! I found this very helpful.`,
                commentDate
            ]);
        }
        
        // Create reactions on random posts
        for (let i = 0; i < users.length * 3; i++) {
            const randomUser = users[Math.floor(Math.random() * users.length)];
            const randomPostId = postIds[Math.floor(Math.random() * postIds.length)];
            
            const reactionTypes = ['like', 'love', 'laugh', 'wow', 'fire', 'thumbs_down', 'sad', 'angry', 'sick'];
            const randomReaction = reactionTypes[Math.floor(Math.random() * reactionTypes.length)];
            
            try {
                await pool.execute(`
                    INSERT INTO reactions (user_id, post_id, reaction_type, created_at)
                    VALUES (?, ?, ?, NOW())
                `, [randomUser.id, randomPostId, randomReaction]);
            } catch (error) {
                // Skip if reaction already exists
            }
        }
        
        // Create wall comments
        for (let i = 0; i < users.length * 2; i++) {
            const randomAuthor = users[Math.floor(Math.random() * users.length)];
            const randomTarget = users[Math.floor(Math.random() * users.length)];
            
            if (randomAuthor.id === randomTarget.id) continue;
            
            const latestCreatedAt = new Date(randomAuthor.created_at).getTime() > new Date(randomTarget.created_at).getTime() 
                ? new Date(randomAuthor.created_at) 
                : new Date(randomTarget.created_at);
            const wallCommentDate = new Date(latestCreatedAt.getTime() + Math.random() * 7 * 24 * 60 * 60 * 1000);
            
            try {
                await pool.execute(`
                    INSERT INTO wall_messages (user_id, author_id, message, created_at)
                    VALUES (?, ?, ?, ?)
                `, [
                    randomTarget.id,
                    randomAuthor.id,
                    'Hey! Nice to meet you on the platform!',
                    wallCommentDate
                ]);
            } catch (error) {
                // Skip if duplicate
            }
        }
        
        // Create some follows
        for (let i = 0; i < users.length * 3; i++) {
            const randomFollower = users[Math.floor(Math.random() * users.length)];
            const randomFollowed = users[Math.floor(Math.random() * users.length)];
            
            if (randomFollower.id === randomFollowed.id) continue;
            
            try {
                await pool.execute(`
                    INSERT INTO follows (follower_id, following_id, created_at)
                    VALUES (?, ?, NOW())
                `, [randomFollower.id, randomFollowed.id]);
            } catch (error) {
                // Skip if already following
            }
        }
        
        console.log('\n✅ Successfully generated 50 users with activity!');
        console.log(`   - ${users.length} users`);
        console.log(`   - ${postIds.length} posts`);
        console.log(`   - ${users.length * 2} comments`);
        console.log(`   - ${users.length * 3} reactions`);
        console.log(`   - ${users.length * 2} wall comments`);
        console.log(`   - ${users.length * 3} follows`);
        
    } catch (error) {
        console.error('Error generating users:', error);
    } finally {
        process.exit(0);
    }
}

generateUsers();

