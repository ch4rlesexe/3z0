/**
 * Performance pack: denormalized vote counts, notification related_post_id, FULLTEXT.
 *
 * Usage: node scripts/migrations/performance-pack.js
 */
require('dotenv').config();
const pool = require('../../config/database');
const { getDriver } = require('../../lib/db-dialect');

async function trySql(sql) {
    try {
        await pool.execute(sql);
        return true;
    } catch (err) {
        const msg = String(err.message || err);
        if (/duplicate|already exists|ER_DUP|Duplicate column/i.test(msg)) return false;
        console.warn('SQL warn:', msg.slice(0, 200));
        return false;
    }
}

async function runTimed(label, fn) {
    const started = Date.now();
    console.log(`${label}...`);
    await fn();
    console.log(`${label} done (${((Date.now() - started) / 1000).toFixed(1)}s)`);
}

function wallVoteBackfillSql(isPg) {
    if (isPg) {
        return `
            UPDATE wall_messages wm
            SET
                upvote_count = src.up_cnt,
                downvote_count = src.down_cnt,
                reply_count = src.rep_cnt
            FROM (
                SELECT
                    wm2.id,
                    COALESCE(up.cnt, 0) AS up_cnt,
                    COALESCE(down.cnt, 0) AS down_cnt,
                    COALESCE(rep.cnt, 0) AS rep_cnt
                FROM wall_messages wm2
                LEFT JOIN (
                    SELECT wall_message_id, COUNT(*)::int AS cnt
                    FROM wall_message_votes
                    WHERE vote_type = 'up'
                    GROUP BY wall_message_id
                ) up ON up.wall_message_id = wm2.id
                LEFT JOIN (
                    SELECT wall_message_id, COUNT(*)::int AS cnt
                    FROM wall_message_votes
                    WHERE vote_type = 'down'
                    GROUP BY wall_message_id
                ) down ON down.wall_message_id = wm2.id
                LEFT JOIN (
                    SELECT parent_id, COUNT(*)::int AS cnt
                    FROM wall_messages
                    WHERE parent_id IS NOT NULL
                    GROUP BY parent_id
                ) rep ON rep.parent_id = wm2.id
            ) src
            WHERE wm.id = src.id
        `;
    }
    return `
        UPDATE wall_messages wm
        LEFT JOIN (
            SELECT wall_message_id, COUNT(*) AS cnt
            FROM wall_message_votes
            WHERE vote_type = 'up'
            GROUP BY wall_message_id
        ) up ON up.wall_message_id = wm.id
        LEFT JOIN (
            SELECT wall_message_id, COUNT(*) AS cnt
            FROM wall_message_votes
            WHERE vote_type = 'down'
            GROUP BY wall_message_id
        ) down ON down.wall_message_id = wm.id
        LEFT JOIN (
            SELECT parent_id, COUNT(*) AS cnt
            FROM wall_messages
            WHERE parent_id IS NOT NULL
            GROUP BY parent_id
        ) rep ON rep.parent_id = wm.id
        SET
            wm.upvote_count = COALESCE(up.cnt, 0),
            wm.downvote_count = COALESCE(down.cnt, 0),
            wm.reply_count = COALESCE(rep.cnt, 0)
    `;
}

function notificationPostIdBackfillSql(isPg) {
    if (isPg) {
        return `
            UPDATE notifications n
            SET related_post_id = src.post_id
            FROM (
                SELECT
                    id,
                    CASE
                        WHEN type = 'coauthor_invite'
                            AND (data->>'post_id') ~ '^[0-9]+$'
                            THEN (data->>'post_id')::int
                        WHEN type IN ('comment', 'post_like', 'comment_like', 'mention')
                            AND (data->>'related_id') ~ '^[0-9]+$'
                            THEN (data->>'related_id')::int
                        ELSE NULL
                    END AS post_id
                FROM notifications
                WHERE related_post_id IS NULL AND data IS NOT NULL
            ) src
            WHERE n.id = src.id
              AND src.post_id IS NOT NULL
              AND src.post_id > 0
        `;
    }
    return `
        UPDATE notifications n
        INNER JOIN (
            SELECT
                id,
                CASE
                    WHEN type = 'coauthor_invite'
                        AND JSON_EXTRACT(data, '$.post_id') IS NOT NULL
                        THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(data, '$.post_id')) AS UNSIGNED)
                    WHEN type IN ('comment', 'post_like', 'comment_like', 'mention')
                        AND JSON_EXTRACT(data, '$.related_id') IS NOT NULL
                        THEN CAST(JSON_UNQUOTE(JSON_EXTRACT(data, '$.related_id')) AS UNSIGNED)
                    ELSE NULL
                END AS post_id
            FROM notifications
            WHERE related_post_id IS NULL AND data IS NOT NULL
        ) src ON src.id = n.id
        SET n.related_post_id = src.post_id
        WHERE src.post_id IS NOT NULL AND src.post_id > 0
    `;
}

function commentVoteBackfillSql(isPg) {
    if (isPg) {
        return `
            UPDATE comments c
            SET
                upvote_count = src.up_cnt,
                downvote_count = src.down_cnt,
                reply_count = src.rep_cnt
            FROM (
                SELECT
                    c2.id,
                    COALESCE(up.cnt, 0) AS up_cnt,
                    COALESCE(down.cnt, 0) AS down_cnt,
                    COALESCE(rep.cnt, 0) AS rep_cnt
                FROM comments c2
                LEFT JOIN (
                    SELECT comment_id, COUNT(*)::int AS cnt
                    FROM comment_votes
                    WHERE vote_type = 'up'
                    GROUP BY comment_id
                ) up ON up.comment_id = c2.id
                LEFT JOIN (
                    SELECT comment_id, COUNT(*)::int AS cnt
                    FROM comment_votes
                    WHERE vote_type = 'down'
                    GROUP BY comment_id
                ) down ON down.comment_id = c2.id
                LEFT JOIN (
                    SELECT parent_id, COUNT(*)::int AS cnt
                    FROM comments
                    WHERE parent_id IS NOT NULL
                    GROUP BY parent_id
                ) rep ON rep.parent_id = c2.id
            ) src
            WHERE c.id = src.id
        `;
    }
    return `
        UPDATE comments c
        LEFT JOIN (
            SELECT comment_id, COUNT(*) AS cnt
            FROM comment_votes
            WHERE vote_type = 'up'
            GROUP BY comment_id
        ) up ON up.comment_id = c.id
        LEFT JOIN (
            SELECT comment_id, COUNT(*) AS cnt
            FROM comment_votes
            WHERE vote_type = 'down'
            GROUP BY comment_id
        ) down ON down.comment_id = c.id
        LEFT JOIN (
            SELECT parent_id, COUNT(*) AS cnt
            FROM comments
            WHERE parent_id IS NOT NULL
            GROUP BY parent_id
        ) rep ON rep.parent_id = c.id
        SET
            c.upvote_count = COALESCE(up.cnt, 0),
            c.downvote_count = COALESCE(down.cnt, 0),
            c.reply_count = COALESCE(rep.cnt, 0)
    `;
}

async function run() {
    const driver = getDriver();
    const isPg = driver === 'postgres';

    const alters = isPg
        ? [
            'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS upvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS downvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE wall_messages ADD COLUMN IF NOT EXISTS reply_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN IF NOT EXISTS upvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN IF NOT EXISTS downvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN IF NOT EXISTS reply_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE notifications ADD COLUMN IF NOT EXISTS related_post_id INT NULL',
        ]
        : [
            'ALTER TABLE wall_messages ADD COLUMN upvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE wall_messages ADD COLUMN downvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE wall_messages ADD COLUMN reply_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN upvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN downvote_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE comments ADD COLUMN reply_count INT NOT NULL DEFAULT 0',
            'ALTER TABLE notifications ADD COLUMN related_post_id INT NULL',
        ];

    for (const sql of alters) {
        const ok = await trySql(sql);
        console.log(ok ? `OK: ${sql.slice(0, 60)}...` : `Skip/exists: ${sql.slice(0, 50)}...`);
    }

    await runTimed('Creating search indexes', async () => {
        await trySql(
            isPg
                ? 'CREATE INDEX IF NOT EXISTS idx_notifications_related_post ON notifications (related_post_id)'
                : 'CREATE INDEX idx_notifications_related_post ON notifications (related_post_id)'
        );

        if (isPg) {
            await trySql(`
                CREATE INDEX IF NOT EXISTS idx_posts_fulltext
                ON posts USING GIN (
                    to_tsvector('english', coalesce(title,'') || ' ' || coalesce(excerpt,'') || ' ' || coalesce(content,''))
                )
            `);
        } else {
            await trySql(
                'ALTER TABLE posts ADD FULLTEXT INDEX idx_posts_fulltext (title, content, excerpt)'
            );
        }
    });

    await runTimed('Backfilling wall vote counts', () => pool.execute(wallVoteBackfillSql(isPg)));

    await runTimed('Backfilling comment vote counts', () => pool.execute(commentVoteBackfillSql(isPg)));

    await runTimed('Backfilling notifications.related_post_id', () =>
        pool.execute(notificationPostIdBackfillSql(isPg))
    );

    const voteSortIndexes = isPg
        ? [
            'CREATE INDEX IF NOT EXISTS idx_wall_vote_sort ON wall_messages (user_id, parent_id, is_hidden, upvote_count DESC)',
            'CREATE INDEX IF NOT EXISTS idx_comments_vote_sort ON comments (post_id, is_approved, upvote_count DESC)',
        ]
        : [
            'CREATE INDEX idx_wall_vote_sort ON wall_messages (user_id, parent_id, is_hidden, upvote_count)',
            'CREATE INDEX idx_comments_vote_sort ON comments (post_id, is_approved, upvote_count)',
        ];
    for (const sql of voteSortIndexes) {
        await trySql(sql);
    }

    console.log('Performance pack migration complete.');
}

run()
    .then(() => process.exit(0))
    .catch((e) => {
        console.error(e);
        process.exit(1);
    });
