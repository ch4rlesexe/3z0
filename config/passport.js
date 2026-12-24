const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const GitHubStrategy = require('passport-github2').Strategy;
const pool = require('./database');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { coerceDisplayParts, pickVerifiedOAuthEmail } = require('../lib/oauth-sso');
const { OAuthStateStore } = require('../lib/oauth-state-store');
const { isSignupOpen } = require('../lib/site-settings');
const { ensureDefaultUserRole } = require('../lib/ensure-default-user-role');
const { isAccountInactive, isBanActive, isArchived } = require('../lib/account-status');

function oauthCallbackURL(provider) {
    const path = `/api/auth/${provider}/callback`;
    const base = (process.env.BASE_URL || '').trim().replace(/\/+$/, '');
    if (base) {
        return `${base}${path}`;
    }
    return path;
}

async function enrichLinkedUserPicture(userRow, pic) {
    if (!pic || !userRow || !userRow.id) return;
    const uid = userRow.id;
    const has = (v) => v != null && String(v).trim().length > 0;
    const needsPic = !has(userRow.profile_picture) || !has(userRow.avatar);
    if (!needsPic) return;
    await pool.execute(
        'UPDATE users SET profile_picture = COALESCE(profile_picture, ?), avatar = COALESCE(avatar, ?) WHERE id = ?',
        [pic, pic, uid]
    );
}

/**
 * Find or create local user based on OAuth profile.
 * Calls done(err) on fatal DB errors, done(null, false, { code }) when IdP data is insufficient.
 */
async function findOrCreateOAuthUser(profile, provider, done) {
    const pid = profile && profile.id != null ? String(profile.id) : '';
    if (!pid) {
        return done(null, false, { code: 'oauth_failed' });
    }

    const emailPick = pickVerifiedOAuthEmail(provider, profile);
    if (!emailPick.ok) {
        return done(null, false, { code: emailPick.code });
    }
    const { email, photoUrl } = emailPick;
    const { displayName, firstName, lastName } = coerceDisplayParts(profile);

    const providerIdColumn = provider === 'google' ? 'google_id' : 'github_id';
    const safeUserColumns = 'id, username, email, first_name, last_name, display_name, profile_picture, avatar, bio, is_admin, is_verified, is_banned, is_deactivated, is_archived, account_status, ban_expires_at, deactivation_expires_at, google_id, github_id, created_at';

    function rejectInactiveOAuth(row, done) {
        if (!isAccountInactive(row)) return false;
        let code = 'account_deactivated';
        if (isBanActive(row)) {
            code = 'account_banned';
        } else if (isArchived(row)) {
            code = 'account_inactive';
        }
        done(null, false, { code });
        return true;
    }

    try {
        const [existingByProvider] = await pool.execute(
            `SELECT ${safeUserColumns} FROM users WHERE ${providerIdColumn} = ?`,
            [pid]
        );

        if (existingByProvider.length > 0) {
            const row = existingByProvider[0];
            if (rejectInactiveOAuth(row, done)) return;
            // SEC-005: Do NOT auto-overwrite the stored email with the OAuth
            // provider's current email. An attacker who controls the provider ID
            // could replace a legitimate user's email. Log the mismatch and let
            // the user update manually via account settings.
            if (String(row.email || '').trim().toLowerCase() !== email) {
                console.warn(
                    `OAuth ${provider}: email mismatch for user id=${row.id} — ` +
                    `stored=${String(row.email || '').slice(0, 3)}*** vs provider=${email.slice(0, 3)}***. ` +
                    `User should update their email in account settings.`
                );
            }
            await enrichLinkedUserPicture(row, photoUrl || null);
            await ensureDefaultUserRole(pool, row.id);
            return done(null, row);
        }

        const [existingByEmail] = await pool.execute(
            `SELECT ${safeUserColumns} FROM users WHERE LOWER(TRIM(email)) = ?`,
            [email]
        );

        if (existingByEmail.length > 0) {
            if (rejectInactiveOAuth(existingByEmail[0], done)) return;
            // Never auto-link OAuth to an existing password account by email alone.
            return done(null, false, { code: 'oauth_email_account_exists' });
        }

        if (!(await isSignupOpen())) {
            return done(null, false, { code: 'signup_closed' });
        }

        let usernameBase = `${provider}_${pid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 22)}`;
        if (!usernameBase || usernameBase.length < 3) usernameBase = `${provider}_user`;

        let rowUser = null;
        for (let attempt = 0; attempt < 8 && !rowUser; attempt++) {
            const suffix = attempt === 0 ? '' : `_${crypto.randomBytes(3).toString('hex')}`;
            const username = `${usernameBase}${suffix}`.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase().slice(0, 50);
            if (username.length < 3) continue;
            try {
                const tempPassword = crypto.randomBytes(16).toString('hex');
                const hashedPassword = await bcrypt.hash(tempPassword, 12);
                const [result] = await pool.execute(
                    `INSERT INTO users (
                        username, email, password, first_name, last_name, display_name,
                        profile_picture, avatar,
                        is_verified, email_verified, ${providerIdColumn}, registration_ip, user_agent
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE, TRUE, ?, NULL, NULL)`,
                    [
                        username,
                        email,
                        hashedPassword,
                        firstName || displayName.slice(0, 50),
                        lastName,
                        displayName.slice(0, 100),
                        photoUrl || null,
                        photoUrl || null,
                        pid,
                    ]
                );
                const insertedId = result && result.insertId;
                const [loaded] = await pool.execute(`SELECT ${safeUserColumns} FROM users WHERE id = ?`, [insertedId]);
                rowUser = loaded[0];
            } catch (e) {
                if ((e && e.code === 'ER_DUP_ENTRY') || (e && e.code === '23505')) {
                    continue;
                }
                throw e;
            }
        }

        if (!rowUser) {
            console.error(`${provider} SSO: exhausted username collisions`);
            return done(null, false, { code: 'oauth_failed' });
        }

        await ensureDefaultUserRole(pool, rowUser.id);
        return done(null, rowUser);
    } catch (error) {
        console.error(`Passport ${provider} error:`, error);
        return done(error);
    }
}

function verifyGoogle(accessToken, refreshToken, profile, done) {
    findOrCreateOAuthUser(profile, 'google', done);
}

function verifyGitHub(accessToken, refreshToken, profile, done) {
    findOrCreateOAuthUser(profile, 'github', done);
}

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    passport.use(new GoogleStrategy(
        {
            clientID: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            callbackURL: oauthCallbackURL('google'),
            store: new OAuthStateStore('google'),
            proxy: true,
        },
        verifyGoogle
    ));
}

if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) {
    passport.use(new GitHubStrategy(
        {
            clientID: process.env.GITHUB_CLIENT_ID,
            clientSecret: process.env.GITHUB_CLIENT_SECRET,
            callbackURL: oauthCallbackURL('github'),
            store: new OAuthStateStore('github'),
            proxy: true,
            scope: ['user:email'],
        },
        verifyGitHub
    ));
}

passport.serializeUser((user, done) => {
    done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
    try {
        const [rows] = await pool.execute(
            'SELECT id, username, email, first_name, last_name, display_name, profile_picture, bio, is_admin, is_verified, is_banned, is_deactivated, is_archived, account_status, ban_expires_at, deactivation_expires_at, google_id, github_id, created_at FROM users WHERE id = ?',
            [id]
        );
        if (rows.length === 0) return done(null, false);
        const user = rows[0];
        if (isAccountInactive(user)) {
            return done(null, false);
        }
        done(null, user);
    } catch (error) {
        done(error, null);
    }
});

module.exports = passport;
