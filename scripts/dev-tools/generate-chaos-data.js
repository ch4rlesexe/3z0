#!/usr/bin/env node

/**
 * High-scale random data generator.
 *
 * Generates large, fully random synthetic activity across all core social tables.
 * Designed for stress/perf testing (not realism).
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

function randomDateWithinDays(daysBack) {
    const now = Date.now();
    const backMs = daysBack * 24 * 60 * 60 * 1000;
    return new Date(now - Math.floor(Math.random() * backMs));
}

const REACTION_TYPES = ['like', 'love', 'laugh', 'wow', 'sad', 'angry'];
const EVENT_TYPES = ['click', 'scroll_depth', 'time_on_page', 'page_visible', 'page_hidden', 'page_exit', 'mouse_movement', 'keyboard_activity'];
const SEARCH_TERMS = [
    'nodejs', 'postgres', 'mysql', 'redis', 'jwt', 'security', 'analytics', 'typescript',
    'frontend', 'backend', 'api design', 'performance tuning', 'css grid', 'react hooks'
];

const SCALE_PRESETS = {
    medium: {
        followsPerUser: [8, 20],
        wallTopLevelPerUser: [4, 12],
        wallRepliesPerTopLevel: [0, 5],
        wallVotesPerMessage: [0, 10],
        commentsPerPost: [6, 24],
        reactionsPerPost: [6, 28],
        pageViewsPerPost: [25, 120],
        postAnalyticsPerPost: [10, 60],
        eventsPerUser: [20, 80],
        searchesPerUser: [4, 20],
        engagementPerPost: [6, 24],
        conversionsPerUser: [3, 12],
        notifications: 3000
    },
    high: {
        followsPerUser: [20, 60],
        wallTopLevelPerUser: [10, 30],
        wallRepliesPerTopLevel: [1, 8],
        wallVotesPerMessage: [3, 20],
        commentsPerPost: [20, 80],
        reactionsPerPost: [20, 90],
        pageViewsPerPost: [120, 500],
        postAnalyticsPerPost: [60, 220],
        eventsPerUser: [100, 380],
        searchesPerUser: [20, 90],
        engagementPerPost: [30, 120],
        conversionsPerUser: [12, 40],
        notifications: 18000
    },
    extreme: {
        followsPerUser: [40, 120],
        wallTopLevelPerUser: [20, 70],
        wallRepliesPerTopLevel: [2, 12],
        wallVotesPerMessage: [8, 40],
        commentsPerPost: [70, 260],
        reactionsPerPost: [70, 320],
        pageViewsPerPost: [450, 1800],
        postAnalyticsPerPost: [220, 900],
        eventsPerUser: [400, 1500],
        searchesPerUser: [70, 260],
        engagementPerPost: [120, 480],
        conversionsPerUser: [30, 120],
        notifications: 80000
    }
};

async function getCoreData() {
    const [users] = await pool.execute(
        `SELECT id FROM users
         WHERE COALESCE(is_banned, 0) = 0 AND COALESCE(is_deactivated, 0) = 0`
    );
    const [posts] = await pool.execute(
        `SELECT id, author_id, slug, title FROM posts
         WHERE status IN ('published', 'scheduled')`
    );
    return { users, posts };
}

async function executeInChunks(items, chunkSize, worker) {
    let done = 0;
    const total = items.length;
    for (let i = 0; i < items.length; i += chunkSize) {
        const chunk = items.slice(i, i + chunkSize);
        // Sequential chunking keeps DB pressure more predictable.
        for (const item of chunk) {
            // eslint-disable-next-line no-await-in-loop
            await worker(item);
            done += 1;
        }
        const pct = total > 0 ? Math.round((done / total) * 100) : 100;
        console.log(`  ...${done}/${total} (${pct}%)`);
    }
    return done;
}

async function main() {
    try {
        console.log('💥 3Z0 Chaos Data Generator');
        console.log('===========================\n');
        console.log(`DB driver: ${getDbDriver()}\n`);

        const presetInput = (await question('Scale preset (medium/high/extreme) [high]: ')).trim().toLowerCase() || 'high';
        const preset = SCALE_PRESETS[presetInput] || SCALE_PRESETS.high;
        const daysBack = Number((await question('Random date range in days [120]: ')).trim() || '120');
        const chunkSize = Number((await question('Chunk size [1000]: ')).trim() || '1000');

        const { users, posts } = await getCoreData();
        if (!users.length) throw new Error('No users found.');
        if (!posts.length) throw new Error('No posts found.');

        console.log(`\nUsers=${users.length}, Posts=${posts.length}`);
        console.log(`Preset=${presetInput in SCALE_PRESETS ? presetInput : 'high (default)'}\n`);

        let follows = 0;
        let wallTop = 0;
        let wallReplies = 0;
        let wallVotes = 0;
        let comments = 0;
        let reactions = 0;
        let pageViews = 0;
        let postAnalytics = 0;
        let events = 0;
        let searches = 0;
        let engagements = 0;
        let conversions = 0;
        let notifications = 0;

        // follows
        console.log('\n[1/7] Generating follows...');
        const followPairs = [];
        for (const u of users) {
            const n = randInt(...preset.followsPerUser);
            for (let i = 0; i < n; i++) {
                const target = pick(users);
                if (target.id === u.id) continue;
                followPairs.push({ follower_id: u.id, following_id: target.id, created_at: randomDateWithinDays(daysBack) });
            }
        }
        await executeInChunks(followPairs, chunkSize, async (r) => {
            const sql = IS_POSTGRES
                ? `INSERT INTO follows (follower_id, following_id, created_at)
                   VALUES (?, ?, ?)
                   ON CONFLICT (follower_id, following_id) DO NOTHING`
                : `INSERT IGNORE INTO follows (follower_id, following_id, created_at)
                   VALUES (?, ?, ?)`;
            const [result] = await pool.execute(sql, [r.follower_id, r.following_id, r.created_at]).catch(() => [{ affectedRows: 0 }]);
            follows += Number(result?.affectedRows || 0);
        });
        console.log(`  inserted follows: ${follows}`);

        // wall messages + replies
        console.log('\n[2/7] Generating wall posts and replies...');
        const wallIds = [];
        for (const owner of users) {
            const top = randInt(...preset.wallTopLevelPerUser);
            for (let i = 0; i < top; i++) {
                const author = pick(users);
                // eslint-disable-next-line no-await-in-loop
                const [ins] = await pool.execute(
                    `INSERT INTO wall_messages (user_id, author_id, message, parent_id, is_approved, is_hidden, created_at)
                     VALUES (?, ?, ?, NULL, 1, 0, ?)`,
                    [owner.id, author.id, `Random wall post ${Math.random().toString(36).slice(2, 10)}`, randomDateWithinDays(daysBack)]
                );
                wallIds.push(ins.insertId);
                wallTop += 1;
                const replies = randInt(...preset.wallRepliesPerTopLevel);
                for (let r = 0; r < replies; r++) {
                    const ra = pick(users);
                    // eslint-disable-next-line no-await-in-loop
                    await pool.execute(
                        `INSERT INTO wall_messages (user_id, author_id, message, parent_id, is_approved, is_hidden, created_at)
                         VALUES (?, ?, ?, ?, 1, 0, ?)`,
                        [owner.id, ra.id, `Reply ${Math.random().toString(36).slice(2, 8)}`, ins.insertId, randomDateWithinDays(daysBack)]
                    );
                    wallReplies += 1;
                }
            }
        }
        console.log(`  inserted wall messages: ${wallTop} top-level, ${wallReplies} replies`);

        // wall votes
        console.log('\n[3/7] Generating wall votes...');
        const wallVoteRows = [];
        for (const id of wallIds) {
            const n = randInt(...preset.wallVotesPerMessage);
            for (let i = 0; i < n; i++) {
                const voter = pick(users);
                wallVoteRows.push({
                    wall_message_id: id,
                    user_id: voter.id,
                    vote_type: Math.random() < 0.8 ? 'up' : 'down',
                    created_at: randomDateWithinDays(daysBack)
                });
            }
        }
        await executeInChunks(wallVoteRows, chunkSize, async (r) => {
            const sql = IS_POSTGRES
                ? `INSERT INTO wall_message_votes (wall_message_id, user_id, vote_type, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT (wall_message_id, user_id) DO NOTHING
                   RETURNING wall_message_id`
                : `INSERT IGNORE INTO wall_message_votes (wall_message_id, user_id, vote_type, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?)`;
            const [result] = await pool.execute(sql, [r.wall_message_id, r.user_id, r.vote_type, r.created_at, new Date()]).catch(() => [{ affectedRows: 0 }]);
            wallVotes += Number(result?.affectedRows || 0);
        });
        console.log(`  inserted wall votes: ${wallVotes}`);

        // comments + reactions + views + analytics + engagement per post
        console.log('\n[4/7] Generating post comments/reactions/views/analytics/engagement...');
        for (const p of posts) {
            const cN = randInt(...preset.commentsPerPost);
            for (let i = 0; i < cN; i++) {
                const u = pick(users);
                // eslint-disable-next-line no-await-in-loop
                await pool.execute(
                    `INSERT INTO comments (post_id, user_id, parent_id, parent_comment_id, content, is_approved, is_hidden, created_at, updated_at)
                     VALUES (?, ?, NULL, NULL, ?, 1, 0, ?, ?)`,
                    [p.id, u.id, `Random comment ${Math.random().toString(36).slice(2, 12)}`, randomDateWithinDays(daysBack), new Date()]
                );
                comments += 1;
            }

            const rN = randInt(...preset.reactionsPerPost);
            for (let i = 0; i < rN; i++) {
                const u = pick(users);
                // eslint-disable-next-line no-await-in-loop
                const [result] = await pool.execute(
                    IS_POSTGRES
                        ? `INSERT INTO reactions (post_id, user_id, reaction_type, created_at)
                           VALUES (?, ?, ?, ?)
                           ON CONFLICT (post_id, user_id, reaction_type) DO NOTHING`
                        : `INSERT IGNORE INTO reactions (post_id, user_id, reaction_type, created_at)
                           VALUES (?, ?, ?, ?)`,
                    [p.id, u.id, pick(REACTION_TYPES), randomDateWithinDays(daysBack)]
                ).catch(() => [{ affectedRows: 0 }]);
                reactions += Number(result?.affectedRows || 0);
            }

            const vN = randInt(...preset.pageViewsPerPost);
            for (let i = 0; i < vN; i++) {
                const maybeUser = Math.random() < 0.7 ? pick(users) : null;
                const sid = `session_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
                // eslint-disable-next-line no-await-in-loop
                await pool.execute(
                    `INSERT INTO page_views (page_url, page_title, user_id, session_id, ip_address, user_agent, referrer, country, region, city,
                        latitude, longitude, device_type, browser, os, screen_resolution, time_on_page, scroll_depth, view_duration, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        `/blogs/${p.slug || p.id}`,
                        p.title || 'Post',
                        maybeUser ? maybeUser.id : null,
                        sid,
                        `172.16.${randInt(0, 255)}.${randInt(1, 254)}`,
                        'Mozilla/5.0',
                        Math.random() < 0.25 ? 'https://google.com' : null,
                        pick(['United States', 'Canada', 'United Kingdom', 'Germany', 'Australia']),
                        'Region',
                        'City',
                        null,
                        null,
                        pick(['desktop', 'mobile', 'tablet']),
                        pick(['Chrome', 'Firefox', 'Edge', 'Safari']),
                        pick(['Windows', 'macOS', 'Linux', 'Android', 'iOS']),
                        pick(['1920x1080', '1366x768', '390x844', '1440x900']),
                        randInt(5, 720),
                        randInt(5, 100),
                        randInt(5, 1200),
                        randomDateWithinDays(daysBack)
                    ]
                );
                pageViews += 1;
            }

            const aN = randInt(...preset.postAnalyticsPerPost);
            for (let i = 0; i < aN; i++) {
                const maybeUser = Math.random() < 0.6 ? pick(users) : null;
                // eslint-disable-next-line no-await-in-loop
                await pool.execute(
                    `INSERT INTO post_analytics (post_id, user_id, session_id, ip_address, user_agent, referrer, country, region, city,
                        latitude, longitude, device_type, browser, os, screen_resolution, time_on_page, scroll_depth, engagement_score, bounce, exit_page, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        p.id,
                        maybeUser ? maybeUser.id : null,
                        `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                        `172.17.${randInt(0, 255)}.${randInt(1, 254)}`,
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
                        randInt(5, 600),
                        randInt(5, 100),
                        randInt(1, 100),
                        Math.random() < 0.2 ? 1 : 0,
                        Math.random() < 0.2 ? 1 : 0,
                        randomDateWithinDays(daysBack)
                    ]
                );
                postAnalytics += 1;
            }

            const eN = randInt(...preset.engagementPerPost);
            for (let i = 0; i < eN; i++) {
                const u = pick(users);
                // eslint-disable-next-line no-await-in-loop
                await pool.execute(
                    `INSERT INTO user_engagement (user_id, post_id, action_type, action_data, ip_address, user_agent, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [u.id, p.id, pick(['view', 'like', 'comment', 'share', 'bookmark', 'click']), JSON.stringify({ r: Math.random() }), `172.18.${randInt(0, 255)}.${randInt(1, 254)}`, 'Mozilla/5.0', randomDateWithinDays(daysBack)]
                );
                engagements += 1;
            }
        }
        console.log(`  inserted post comments: ${comments}`);
        console.log(`  inserted post reactions: ${reactions}`);
        console.log(`  inserted page views: ${pageViews}`);
        console.log(`  inserted post analytics: ${postAnalytics}`);
        console.log(`  inserted engagements: ${engagements}`);

        // user-centric event/search/conversion + notifications
        console.log('\n[5/7] Generating user events/searches/conversions...');
        for (const u of users) {
            const sid = `session_${Date.now()}_${u.id}_${Math.random().toString(36).slice(2, 8)}`;
            const eN = randInt(...preset.eventsPerUser);
            for (let i = 0; i < eN; i++) {
                // eslint-disable-next-line no-await-in-loop
                await pool.execute(
                    `INSERT INTO user_events (user_id, session_id, event_type, event_data, ip_address, created_at)
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [u.id, sid, pick(EVENT_TYPES), JSON.stringify({ random: true, n: randInt(0, 99999) }), `172.19.${randInt(0, 255)}.${randInt(1, 254)}`, randomDateWithinDays(daysBack)]
                );
                events += 1;
            }

            const sN = randInt(...preset.searchesPerUser);
            for (let i = 0; i < sN; i++) {
                // eslint-disable-next-line no-await-in-loop
                await pool.execute(
                    `INSERT INTO search_queries (user_id, session_id, query, results_count, clicked_result, ip_address, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [u.id, sid, pick(SEARCH_TERMS), randInt(0, 50), Math.random() < 0.6 ? 1 : 0, `172.20.${randInt(0, 255)}.${randInt(1, 254)}`, randomDateWithinDays(daysBack)]
                );
                searches += 1;
            }

            const cN = randInt(...preset.conversionsPerUser);
            for (let i = 0; i < cN; i++) {
                // eslint-disable-next-line no-await-in-loop
                await pool.execute(
                    `INSERT INTO conversion_tracking (user_id, conversion_type, conversion_value, conversion_data, source, medium, campaign, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        u.id,
                        pick(['registration', 'post_creation', 'comment_posted', 'like_given', 'share_made', 'newsletter_signup']),
                        randInt(0, 25),
                        JSON.stringify({ stress: true }),
                        pick(['direct', 'search', 'social', 'email']),
                        pick(['web', 'email', 'referral']),
                        pick(['loadtest', 'perf-test', 'chaos-run']),
                        randomDateWithinDays(daysBack)
                    ]
                );
                conversions += 1;
            }
        }
        console.log(`  inserted user events: ${events}`);
        console.log(`  inserted search queries: ${searches}`);
        console.log(`  inserted conversions: ${conversions}`);

        console.log('\n[6/7] Generating notifications...');
        for (let i = 0; i < preset.notifications; i++) {
            const from = pick(users);
            const to = pick(users);
            if (from.id === to.id) continue;
            const post = pick(posts);
            // eslint-disable-next-line no-await-in-loop
            await pool.execute(
                `INSERT INTO notifications (user_id, from_user_id, type, title, message, data, is_read, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    to.id,
                    from.id,
                    pick(['follow', 'comment', 'post_like', 'mention', 'wall_reply']),
                    'Random activity',
                    `Synthetic event ${Math.random().toString(36).slice(2, 8)}`,
                    JSON.stringify({ related_id: post.id, action_url: `/blogs/${post.slug || post.id}` }),
                    Math.random() < 0.7 ? 0 : 1,
                    randomDateWithinDays(daysBack)
                ]
            );
            notifications += 1;
            if (notifications % 5000 === 0) {
                console.log(`  ...notifications ${notifications}/${preset.notifications}`);
            }
        }
        console.log(`  inserted notifications: ${notifications}`);

        const [wallUpRows] = await pool.execute("SELECT COUNT(*) AS total FROM wall_message_votes WHERE vote_type = 'up'");
        const [wallDownRows] = await pool.execute("SELECT COUNT(*) AS total FROM wall_message_votes WHERE vote_type = 'down'");
        const [commentRows] = await pool.execute('SELECT COUNT(*) AS total FROM comments');
        const [reactionRows] = await pool.execute('SELECT COUNT(*) AS total FROM reactions');
        console.log(`  current totals -> comments: ${Number(commentRows?.[0]?.total || 0)}, reactions: ${Number(reactionRows?.[0]?.total || 0)}, wall upvotes: ${Number(wallUpRows?.[0]?.total || 0)}, wall downvotes: ${Number(wallDownRows?.[0]?.total || 0)}`);

        console.log('\n[7/7] Finalizing summary...');
        console.log('\n✅ Chaos run complete:');
        console.log(`- follows: ${follows}`);
        console.log(`- wall top-level: ${wallTop}`);
        console.log(`- wall replies: ${wallReplies}`);
        console.log(`- wall votes: ${wallVotes}`);
        console.log(`- comments: ${comments}`);
        console.log(`- reactions: ${reactions}`);
        console.log(`- page views: ${pageViews}`);
        console.log(`- post analytics: ${postAnalytics}`);
        console.log(`- user events: ${events}`);
        console.log(`- search queries: ${searches}`);
        console.log(`- user engagement: ${engagements}`);
        console.log(`- conversion tracking: ${conversions}`);
        console.log(`- notifications: ${notifications}`);
        console.log('\n⚠️  This data is intentionally noisy/high-volume.');
    } catch (error) {
        console.error('\n❌ Chaos generation failed:', error.message);
    } finally {
        rl.close();
    }
}

main();

