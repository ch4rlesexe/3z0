/**
 * blockIfMuted middleware.
 *
 * Blocks an admin-muted (silenced) user from creating content — comments, wall
 * messages, replies, reactions, and votes. Muted users can still log in and
 * browse; only write/interaction endpoints use this guard. Must be placed AFTER
 * authenticateToken so req.user is populated.
 *
 * Mutes auto-expire: if mute_expires_at has passed, the flag is cleared and the
 * request proceeds. Expiry is evaluated in SQL (NOW()) to avoid timezone skew
 * between the DB and Node. Fails closed on unexpected DB errors so a transient
 * failure does not let muted users post.
 */

const pool = require('../config/database');

function muteLapsedFlag(row) {
    const v = row.mute_lapsed;
    return v === true || v === 1 || v === '1' || v === 't';
}

async function blockIfMuted(req, res, next) {
    try {
        if (!req.user || !req.user.id) return next();

        const [rows] = await pool.execute(
            `SELECT is_muted, mute_expires_at, mute_reason,
                    (mute_expires_at IS NOT NULL AND mute_expires_at <= NOW()) AS mute_lapsed
             FROM users WHERE id = ?`,
            [req.user.id]
        );
        if (rows.length === 0) return next();

        const u = rows[0];
        const isMuted = u.is_muted === true || Number(u.is_muted) === 1;
        if (!isMuted) return next();

        if (muteLapsedFlag(u)) {
            await pool.execute(
                'UPDATE users SET is_muted = 0, mute_expires_at = NULL, mute_reason = NULL WHERE id = ?',
                [req.user.id]
            ).catch(() => {});
            return next();
        }

        if (u.mute_expires_at) {
            const expires = new Date(u.mute_expires_at);
            return res.status(403).json({
                message: `You are muted until ${expires.toLocaleString()}${u.mute_reason ? `: ${u.mute_reason}` : '.'}`,
                muted: true,
                muted_until: expires.toISOString()
            });
        }

        return res.status(403).json({
            message: `You are muted${u.mute_reason ? `: ${u.mute_reason}` : '.'}`,
            muted: true,
            muted_until: null
        });
    } catch (err) {
        console.error('blockIfMuted DB error:', err && err.message ? err.message : err);
        return res.status(503).json({
            message: 'Unable to verify account status. Please try again shortly.',
        });
    }
}

module.exports = { blockIfMuted };
