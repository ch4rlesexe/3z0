#!/usr/bin/env node

/**
 * Generate semi-realistic social/activity data across existing accounts.
 *
 * This script intentionally works with both MySQL and PostgreSQL via the shared
 * DB wrapper (config/database).
 */

require('dotenv').config();
const readline = require('readline');
const pool = require('../../config/database');
const { getDbDriver } = require('../../config/database');
const IS_POSTGRES = getDbDriver() === 'postgres';

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function question(prompt) {
    return new Promise((resolve) => rl.question(prompt, resolve));
}

function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function randomDateWithinDays(daysBack) {
    const now = Date.now();
    const backMs = daysBack * 24 * 60 * 60 * 1000;
    return new Date(now - Math.floor(Math.random() * backMs));
}

const WALL_TOPICS = [
    'Great post, learned a lot from this!',
    'Love this perspective. Thanks for sharing.',
    'This is exactly what I needed today.',
    'Interesting take - would love a follow-up.',
    'Clean writing and great examples.',
    'Bookmarked this for later reference.',
    'Solid insights. Keep them coming.',
    'I disagree with one point, but overall great read.',
    'This helped me solve a problem at work.',
    'Can you write more on this topic?'
];

const WALL_REPLIES = [
    'Totally agree.',
    'Same here.',
    'Good point.',
    'Thanks for adding this.',
    'I had the same thought.',
    'That makes sense.',
    'Nice clarification!'
];

const COMMENT_TEMPLATES = [
    'Really enjoyed this article.',
    'The examples were super helpful.',
    'I learned something new from this.',
    'Thanks for writing this up.',
    'Great breakdown of a complex topic.',
    'This should be pinned.',
    'Would like to see part 2.',
    'Solid points all around.',
    'Very practical and easy to follow.',
    'This is one of your best posts yet.'
];

const EVENT_TYPES = [
    'click',
    'scroll_depth',
    'time_on_page',
    'page_visible',
    'page_hidden',
    'page_exit',
    'mouse_movement',
    'keyboard_activity'
];

const SEARCH_QUERIES = [
    'postgres indexing',
    'node express security',
    'css sticky navbar',
    'recommendation algorithm',
    'quill editor tips',
    'redis session store',
    'blog seo checklist',
    'jwt token versioning',
    'comment moderation',
    'admin panel performance'
];

async function fetchCoreData() {
    const [users] = await pool.execute(
        `SELECT id, username, display_name
         FROM users
         WHERE COALESCE(is_banned, 0) = 0 AND COALESCE(is_deactivated, 0) = 0
         ORDER BY id ASC`
    );

    const [posts] = await pool.execute(
        `SELECT id, author_id, title, slug, category
         FROM posts
         WHERE status IN ('published', 'scheduled')
         ORDER BY id ASC`
    );

    const [comments] = await pool.execute(
        `SELECT id, post_id, user_id
         FROM comments
         ORDER BY id ASC`
    );

    return { users, posts, comments };
}

async function seedFollows(users, avgFollowsPerUser) {
    const [existing] = await pool.execute('SELECT follower_id, following_id FROM follows');
    const existingSet = new Set(existing.map((r) => `${r.follower_id}:${r.following_id}`));
    let created = 0;

    for (const u of users) {
        const targetCount = randInt(Math.max(1, avgFollowsPerUser - 2), avgFollowsPerUser + 2);
        const candidates = shuffle(users.filter((x) => x.id !== u.id));
        for (const target of candidates.slice(0, targetCount)) {
            const key = `${u.id}:${target.id}`;
            if (existingSet.has(key)) continue;
            await pool.execute(
                IS_POSTGRES
                    ? 'INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?) ON CONFLICT (follower_id, following_id) DO NOTHING'
                    : 'INSERT IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)',
                [u.id, target.id, randomDateWithinDays(90)]
            );
            existingSet.add(key);
            created += 1;
        }
    }
    return created;
}

async function seedWallMessages(users, topLevelPerUser) {
    let topLevel = 0;
    let replies = 0;

    for (const owner of users) {
        for (let i = 0; i < topLevelPerUser; i++) {
            const author = pick(users);
            const [ins] = await pool.execute(
                `INSERT INTO wall_messages (user_id, author_id, message, parent_id, is_approved, is_hidden, created_at)
                 VALUES (?, ?, ?, NULL, 1, 0, ?)`,
                [owner.id, author.id, pick(WALL_TOPICS), randomDateWithinDays(60)]
            );
            const messageId = ins.insertId;
            topLevel += 1;

            const replyCount = randInt(0, 3);
            for (let r = 0; r < replyCount; r++) {
                const replyAuthor = pick(users);
                await pool.execute(
                    `INSERT INTO wall_messages (user_id, author_id, message, parent_id, is_approved, is_hidden, created_at)
                     VALUES (?, ?, ?, ?, 1, 0, ?)`,
                    [owner.id, replyAuthor.id, pick(WALL_REPLIES), messageId, randomDateWithinDays(60)]
                );
                replies += 1;
            }
        }
    }

    return { topLevel, replies };
}

async function seedWallVotes() {
    const [messages] = await pool.execute('SELECT id FROM wall_messages');
    const [users] = await pool.execute('SELECT id FROM users');
    const [existing] = await pool.execute('SELECT wall_message_id, user_id FROM wall_message_votes');
    const existingSet = new Set(existing.map((r) => `${r.wall_message_id}:${r.user_id}`));
    let created = 0;

    for (const m of messages) {
        const voterCount = randInt(0, Math.min(6, users.length));
        const voters = shuffle(users).slice(0, voterCount);
        for (const voter of voters) {
            const key = `${m.id}:${voter.id}`;
            if (existingSet.has(key)) continue;
            await pool.execute(
                IS_POSTGRES
                    ? `INSERT INTO wall_message_votes (wall_message_id, user_id, vote_type, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?)
                       ON CONFLICT (wall_message_id, user_id) DO NOTHING
                       RETURNING wall_message_id`
                    : `INSERT IGNORE INTO wall_message_votes (wall_message_id, user_id, vote_type, created_at, updated_at)
                       VALUES (?, ?, ?, ?, ?)`,
                [m.id, voter.id, Math.random() < 0.83 ? 'up' : 'down', randomDateWithinDays(60), new Date()]
            );
            existingSet.add(key);
            created += 1;
        }
    }
    return created;
}

async function seedPostComments(posts, users, targetPerPost) {
    let created = 0;
    for (const p of posts) {
        const n = randInt(Math.max(1, targetPerPost - 2), targetPerPost + 3);
        for (let i = 0; i < n; i++) {
            const user = pick(users);
            await pool.execute(
                `INSERT INTO comments (post_id, user_id, parent_id, parent_comment_id, content, is_approved, is_hidden, created_at, updated_at)
                 VALUES (?, ?, NULL, NULL, ?, 1, 0, ?, ?)`,
                [p.id, user.id, pick(COMMENT_TEMPLATES), randomDateWithinDays(90), new Date()]
            );
            created += 1;
        }
    }
    return created;
}

async function seedReactions(posts, users) {
    const reactionTypes = ['like', 'love', 'laugh', 'wow', 'sad', 'angry'];
    const [existing] = await pool.execute('SELECT post_id, user_id, reaction_type FROM reactions');
    const existingSet = new Set(existing.map((r) => `${r.post_id}:${r.user_id}:${r.reaction_type}`));
    let created = 0;

    for (const p of posts) {
        const reactingUsers = shuffle(users).slice(0, randInt(2, Math.min(users.length, 12)));
        for (const u of reactingUsers) {
            const type = Math.random() < 0.68 ? 'like' : pick(reactionTypes);
            const key = `${p.id}:${u.id}:${type}`;
            if (existingSet.has(key)) continue;
            await pool.execute(
                IS_POSTGRES
                    ? `INSERT INTO reactions (post_id, user_id, reaction_type, created_at)
                       VALUES (?, ?, ?, ?)
                       ON CONFLICT (post_id, user_id, reaction_type) DO NOTHING`
                    : `INSERT IGNORE INTO reactions (post_id, user_id, reaction_type, created_at)
                       VALUES (?, ?, ?, ?)`,
                [p.id, u.id, type, randomDateWithinDays(90)]
            );
            existingSet.add(key);
            created += 1;
        }
    }
    return created;
}

async function seedPageViews(posts, users) {
    let created = 0;
    const devicePool = ['desktop', 'desktop', 'mobile', 'tablet'];
    const browsers = ['Chrome', 'Firefox', 'Edge', 'Safari'];
    const oses = ['Windows', 'macOS', 'Linux', 'Android', 'iOS'];
    const countries = ['United States', 'Canada', 'United Kingdom', 'Germany', 'Australia', 'Brazil'];

    for (const p of posts) {
        const views = randInt(8, 45);
        for (let i = 0; i < views; i++) {
            const maybeUser = Math.random() < 0.72 ? pick(users) : null;
            const sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
            const device = pick(devicePool);
            const country = pick(countries);
            await pool.execute(
                `INSERT INTO page_views (
                    page_url, page_title, user_id, session_id, ip_address, user_agent, referrer,
                    country, region, city, latitude, longitude, device_type, browser, os, screen_resolution,
                    time_on_page, scroll_depth, view_duration, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    `/blogs/${p.slug || p.id}`,
                    p.title || 'Blog Post',
                    maybeUser ? maybeUser.id : null,
                    sessionId,
                    `10.0.${randInt(0, 255)}.${randInt(1, 254)}`,
                    'Mozilla/5.0',
                    Math.random() < 0.25 ? 'https://google.com' : null,
                    country,
                    'Region',
                    'City',
                    null,
                    null,
                    device,
                    pick(browsers),
                    pick(oses),
                    pick(['1920x1080', '1366x768', '1440x900', '390x844']),
                    randInt(8, 420),
                    randInt(10, 100),
                    randInt(5, 600),
                    randomDateWithinDays(60)
                ]
            );
            created += 1;
        }
    }
    return created;
}

async function seedPostAnalytics(posts, users) {
    let created = 0;
    for (const p of posts) {
        const entries = randInt(4, 18);
        for (let i = 0; i < entries; i++) {
            const maybeUser = Math.random() < 0.55 ? pick(users) : null;
            await pool.execute(
                `INSERT INTO post_analytics (
                    post_id, user_id, session_id, ip_address, user_agent, referrer, country, region, city,
                    latitude, longitude, device_type, browser, os, screen_resolution, time_on_page,
                    scroll_depth, engagement_score, bounce, exit_page, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    p.id,
                    maybeUser ? maybeUser.id : null,
                    `session_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
                    `10.1.${randInt(0, 255)}.${randInt(1, 254)}`,
                    'Mozilla/5.0',
                    null,
                    pick(['United States', 'Canada', 'United Kingdom']),
                    'Region',
                    'City',
                    null,
                    null,
                    pick(['desktop', 'mobile', 'tablet']),
                    pick(['Chrome', 'Firefox', 'Edge']),
                    pick(['Windows', 'macOS', 'Linux']),
                    pick(['1920x1080', '1366x768', '390x844']),
                    randInt(10, 480),
                    randInt(10, 100),
                    randInt(10, 100),
                    Math.random() < 0.2 ? 1 : 0,
                    Math.random() < 0.25 ? 1 : 0,
                    randomDateWithinDays(60)
                ]
            );
            created += 1;
        }
    }
    return created;
}

async function seedEventsAndSearches(users) {
    let events = 0;
    let searches = 0;
    for (const u of users) {
        const sessionId = `session_${Date.now()}_${u.id}_${Math.random().toString(36).slice(2, 8)}`;
        const eventCount = randInt(6, 24);
        for (let i = 0; i < eventCount; i++) {
            const type = pick(EVENT_TYPES);
            const payload =
                type === 'scroll_depth'
                    ? { depth: pick([25, 50, 75, 100]) }
                    : type === 'time_on_page'
                        ? { seconds: randInt(5, 300) }
                        : { note: 'synthetic' };

            await pool.execute(
                `INSERT INTO user_events (user_id, session_id, event_type, event_data, ip_address, created_at)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [u.id, sessionId, type, JSON.stringify(payload), `10.2.${randInt(0, 255)}.${randInt(1, 254)}`, randomDateWithinDays(45)]
            );
            events += 1;
        }

        const searchCount = randInt(1, 8);
        for (let s = 0; s < searchCount; s++) {
            await pool.execute(
                `INSERT INTO search_queries (user_id, session_id, query, results_count, clicked_result, ip_address, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [u.id, sessionId, pick(SEARCH_QUERIES), randInt(0, 24), Math.random() < 0.55 ? 1 : 0, `10.3.${randInt(0, 255)}.${randInt(1, 254)}`, randomDateWithinDays(45)]
            );
            searches += 1;
        }
    }
    return { events, searches };
}

async function seedEngagementAndConversion(posts, users) {
    let engagements = 0;
    let conversions = 0;

    for (const p of posts) {
        const sampleUsers = shuffle(users).slice(0, randInt(2, Math.min(users.length, 10)));
        for (const u of sampleUsers) {
            await pool.execute(
                `INSERT INTO user_engagement (user_id, post_id, action_type, action_data, ip_address, user_agent, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [u.id, p.id, pick(['view', 'like', 'comment', 'click']), JSON.stringify({ synthetic: true }), `10.4.${randInt(0, 255)}.${randInt(1, 254)}`, 'Mozilla/5.0', randomDateWithinDays(30)]
            );
            engagements += 1;
        }
    }

    for (const u of users) {
        const count = randInt(1, 6);
        for (let i = 0; i < count; i++) {
            await pool.execute(
                `INSERT INTO conversion_tracking (user_id, conversion_type, conversion_value, conversion_data, source, medium, campaign, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    u.id,
                    pick(['registration', 'post_creation', 'comment_posted', 'like_given', 'share_made', 'newsletter_signup']),
                    randInt(0, 10),
                    JSON.stringify({ synthetic: true }),
                    pick(['direct', 'search', 'social']),
                    pick(['web', 'email', 'referral']),
                    pick(['spring_launch', 'product_update', 'weekly_digest']),
                    randomDateWithinDays(45)
                ]
            );
            conversions += 1;
        }
    }

    return { engagements, conversions };
}

async function seedNotifications(users, posts, comments) {
    const [existingFollows] = await pool.execute('SELECT follower_id, following_id FROM follows LIMIT 5000');
    let created = 0;

    for (const f of existingFollows.slice(0, 2000)) {
        await pool.execute(
            `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, is_read, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                f.following_id,
                f.follower_id,
                'follow',
                'New follower',
                'Someone started following you.',
                JSON.stringify({ action_url: `/user/${f.follower_id}` }),
                Math.random() < 0.7 ? 0 : 1,
                randomDateWithinDays(30)
            ]
        );
        created += 1;
    }

    for (let i = 0; i < Math.min(1200, comments.length); i++) {
        const c = pick(comments);
        const p = posts.find((x) => x.id === c.post_id);
        if (!p) continue;
        if (p.author_id === c.user_id) continue;
        await pool.execute(
            `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, is_read, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                p.author_id,
                c.user_id,
                'comment',
                'New comment',
                'Someone commented on your post.',
                JSON.stringify({ related_id: c.id, action_url: `/blogs/${p.slug || p.id}` }),
                Math.random() < 0.65 ? 0 : 1,
                randomDateWithinDays(30)
            ]
        );
        created += 1;
    }

    return created;
}

async function main() {
    try {
        console.log('🎭 3Z0 Social Activity Generator');
        console.log('================================\n');
        console.log(`Using database driver: ${getDbDriver()}\n`);

        const wallPerUser = Number((await question('Top-level wall posts per user? (default: 3): ')).trim() || '3');
        const avgFollows = Number((await question('Average follows per user? (default: 6): ')).trim() || '6');
        const commentsPerPost = Number((await question('Additional comments per post? (default: 4): ')).trim() || '4');

        const { users, posts, comments } = await fetchCoreData();

        if (!users.length) throw new Error('No users found. Create users first.');
        if (!posts.length) throw new Error('No posts found. Create posts first.');

        console.log(`\nUsers: ${users.length}, Posts: ${posts.length}, Existing comments: ${comments.length}`);
        console.log('\nGenerating realistic activity...');

        console.log('[1/10] follows...');
        const follows = await seedFollows(users, Math.max(1, avgFollows));
        console.log('[2/10] wall messages/replies...');
        const wall = await seedWallMessages(users, Math.max(1, wallPerUser));
        console.log('[3/10] wall votes...');
        const wallVotes = await seedWallVotes();
        console.log('[4/10] comments...');
        const newComments = await seedPostComments(posts, users, Math.max(1, commentsPerPost));
        console.log('[5/10] reactions...');
        const reactions = await seedReactions(posts, users);
        console.log('[6/10] page views...');
        const views = await seedPageViews(posts, users);
        console.log('[7/10] post analytics...');
        const analytics = await seedPostAnalytics(posts, users);
        console.log('[8/10] events/searches...');
        const activity = await seedEventsAndSearches(users);
        console.log('[9/10] engagement/conversions...');
        const extra = await seedEngagementAndConversion(posts, users);

        // Refresh comments for notification generation after inserts.
        console.log('[10/10] notifications...');
        const [allComments] = await pool.execute('SELECT id, post_id, user_id FROM comments ORDER BY id DESC LIMIT 5000');
        const notifications = await seedNotifications(users, posts, allComments);

        console.log('\n✅ Done. Insert summary:');
        console.log(`- follows: ${follows}`);
        console.log(`- wall messages: ${wall.topLevel} top-level + ${wall.replies} replies`);
        console.log(`- wall votes: ${wallVotes}`);
        console.log(`- comments: ${newComments}`);
        console.log(`- reactions: ${reactions}`);
        console.log(`- page views: ${views}`);
        console.log(`- post analytics: ${analytics}`);
        console.log(`- user events: ${activity.events}`);
        console.log(`- search queries: ${activity.searches}`);
        console.log(`- user engagement: ${extra.engagements}`);
        console.log(`- conversion tracking: ${extra.conversions}`);
        console.log(`- notifications: ${notifications}`);
        console.log('\n🎉 Synthetic ecosystem generated successfully.');
    } catch (error) {
        console.error('\n❌ Generation failed:', error.message);
    } finally {
        rl.close();
    }
}

main();

