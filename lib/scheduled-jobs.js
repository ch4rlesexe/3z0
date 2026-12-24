/**
 * Background timers: scheduled publish, ban expiry, audit prune, view-dedup prune.
 * Only start outside NODE_ENV=test.
 */
function startScheduledJobs(pool) {
    if (process.env.NODE_ENV === 'test') return;

    const { prunePostViewDedup } = require('./prune-post-view-dedup');
    const { withJobLock } = require('./job-lock');
    const { isTransientPgPoolError, getDbDriver } = require('../config/database');

    setInterval(() => {
        withJobLock('prune-post-view-dedup', 3600, () => prunePostViewDedup()).catch(() => { });
    }, 24 * 60 * 60 * 1000);
    withJobLock('prune-post-view-dedup', 3600, () => prunePostViewDedup()).catch(() => { });

    async function runScheduledPublishJob() {
        const { adjustUserStat } = require('./profile-stats');
        const { bumpListVersion, bumpPostVersion } = require('./post-public-cache');
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const [due] = await pool.execute(
                    `SELECT id, author_id, slug FROM posts WHERE status = 'scheduled' AND published_at <= NOW()`
                );
                if (!due.length) return;
                const ids = due.map((r) => Number(r.id)).filter((n) => Number.isFinite(n) && n > 0);
                if (!ids.length) return;
                const placeholders = ids.map(() => '?').join(',');
                const [result] = await pool.execute(
                    `UPDATE posts SET status = 'published' WHERE status = 'scheduled' AND id IN (${placeholders})`,
                    ids
                );
                const affected = Number(result && (result.affectedRows ?? result.rowCount)) || 0;
                if (affected === 0) return;

                // Re-select only rows that actually flipped to published so
                // posts_count is not over-credited on a partial update race.
                const [published] = await pool.execute(
                    `SELECT id, author_id, slug FROM posts WHERE status = 'published' AND id IN (${placeholders})`,
                    ids
                );
                const byAuthor = {};
                for (const row of published) {
                    const aid = row.author_id;
                    if (aid) byAuthor[aid] = (byAuthor[aid] || 0) + 1;
                }
                for (const [authorId, n] of Object.entries(byAuthor)) {
                    await adjustUserStat(Number(authorId), 'posts_count', n);
                }
                try {
                    await bumpListVersion();
                    for (const row of published) {
                        if (row.id) await bumpPostVersion(row.id);
                    }
                } catch (cacheErr) {
                    console.warn(
                        'Scheduled publish cache bump failed:',
                        cacheErr && cacheErr.message ? cacheErr.message : cacheErr
                    );
                }
                return;
            } catch (err) {
                if (attempt < 2 && isTransientPgPoolError(err)) {
                    await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
                    continue;
                }
                console.error('Scheduled publish job error:', err);
            }
        }
    }

    setInterval(() => {
        withJobLock('scheduled-publish', 90, runScheduledPublishJob).catch((err) => {
            console.error('Scheduled publish job error:', err);
        });
    }, 60 * 1000);

    async function runRestrictionExpiry() {
        const { liftExpiredRestrictions } = require('./account-restrictions');
        const lifted = await liftExpiredRestrictions();
        if (lifted > 0) console.log(`Lifted ${lifted} expired ban(s)/deactivation(s)`);
    }

    const expireRestrictions = () => withJobLock('expire-restrictions', 50, runRestrictionExpiry).catch((err) => {
        console.error('Restriction expiry job error:', err && err.message ? err.message : err);
    });
    setInterval(expireRestrictions, 60 * 1000);
    void (async () => {
        try {
            const { repairStaleBanStatuses } = require('./account-restrictions');
            const repaired = await repairStaleBanStatuses();
            if (repaired > 0) console.log(`Restored sign-in for ${repaired} account(s) that were unbanned but still blocked`);
        } catch (err) {
            console.error('Ban status repair error:', err && err.message ? err.message : err);
        }
        await expireRestrictions();
    })();

    setInterval(() => {
        withJobLock('auth-session-cleanup', 3000, () => require('./auth-session').pruneSessions()).catch((err) => {
            console.error('Session cleanup job error:', err && err.message ? err.message : err);
        });
    }, 60 * 60 * 1000);

    async function runAuditLogCleanup() {
        const isPg = getDbDriver() === 'postgres';
        for (let i = 0; i < 50; i++) {
            const sql = isPg
                ? `DELETE FROM audit_log WHERE id IN (
                    SELECT id FROM audit_log
                    WHERE created_at < NOW() - INTERVAL '90 days'
                    LIMIT 5000
                )`
                : `DELETE FROM audit_log WHERE created_at < DATE_SUB(NOW(), INTERVAL 90 DAY) LIMIT 5000`;
            const [result] = await pool.execute(sql);
            const n = result.affectedRows ?? result.rowCount ?? 0;
            if (!n) break;
        }
    }

    setInterval(() => {
        withJobLock('audit-log-cleanup', 3000, runAuditLogCleanup).catch((err) => {
            console.error('Audit log cleanup job error:', err);
        });
    }, 60 * 60 * 1000);
}

module.exports = { startScheduledJobs };
