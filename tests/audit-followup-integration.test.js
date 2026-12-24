/** Unpublished posts, two-factor, mutes, mentions, the feed, punishment history and disabled posts. */
const speakeasy = require('speakeasy');
const {
    app, db, request, startupSchemaPromise, PASSWORD, createUser, createPost,
    signIn, sessionFor, callerWith, userRow, setSetting, cleanup,
} = require('./helpers/live-app');
const mailer = require('../config/email');
const { issueAccountConfirmCode } = require('../lib/account-confirm');
const { refreshSiteSettingsBundle } = require('../lib/shared-site-settings-cache');
const { ensureEventTypeColumns } = require('../lib/ensure-event-type-columns');
const { STAFF_EMAIL_CHANGE_HOLD_MS, mfaDisableHeldUntil } = require('../lib/admin-mfa-disable');
const { MAX_MENTIONS_PER_COMMENT } = require('../lib/comment-notifications');
const { isPostgres } = require('../lib/db-dialect');

let admin;
let asAdmin;
let author;
let asAuthor;
let reader;
let asReader;
const asGuest = callerWith('');

beforeAll(async () => {
    await startupSchemaPromise;
    admin = await createUser('lboss', { superuser: true });
    author = await createUser('lauthor');
    reader = await createUser('lreader');
    [asAdmin, asAuthor, asReader] = [await sessionFor(admin), await sessionFor(author), await sessionFor(reader)];
});
afterAll(cleanup);
afterEach(() => jest.restoreAllMocks());

const count = async (sql, params) => Number((await db.execute(sql, params))[0][0].n);
const postRow = async (id) => (await db.execute('SELECT * FROM posts WHERE id = ?', [id]))[0][0];

async function addComment(postId, userId, content) {
    const [result] = await db.execute(
        'INSERT INTO comments (post_id, user_id, content, is_approved, is_hidden) VALUES (?, ?, ?, 1, 0)',
        [postId, userId, content]
    );
    return Number(result.insertId);
}

describe('what hangs off an unpublished post', () => {
    const parts = ['comments', 'reactions', 'coauthors'];

    it.each(['draft', 'archived'])('is hidden from readers while the post is %s, by id and by address', async (status) => {
        const post = await createPost(author.id, { status });
        await addComment(post.id, reader.id, 'a private remark');
        for (const part of parts) {
            for (const ref of [post.id, post.slug]) {
                expect((await asGuest('get', `/api/posts/${ref}/${part}`)).status).toBe(404);
                expect((await asReader('get', `/api/posts/${ref}/${part}`)).status).toBe(404);
            }
        }
    });

    it('stays readable for its author, an accepted co-author and staff', async () => {
        const post = await createPost(author.id, { status: 'draft' });
        await addComment(post.id, reader.id, 'a private remark');
        const helper = await createUser('lhelper');
        const asHelper = await sessionFor(helper);
        await db.execute("INSERT INTO post_coauthors (post_id, user_id, added_by, status) VALUES (?, ?, ?, 'pending')", [post.id, helper.id, author.id]);
        expect((await asHelper('get', `/api/posts/${post.id}/comments`)).status).toBe(404);
        await db.execute("UPDATE post_coauthors SET status = 'accepted' WHERE post_id = ?", [post.id]);
        for (const call of [asAuthor, asAdmin, asHelper]) {
            const res = await call('get', `/api/posts/${post.id}/comments`);
            expect(res.status).toBe(200);
            expect(res.body.comments.map((c) => c.content)).toEqual(['a private remark']);
        }
    });

    it('is public for published posts and for scheduled ones whose time has come', async () => {
        const live = await createPost(author.id);
        const due = await createPost(author.id, { status: 'scheduled' });
        const later = await createPost(author.id, { status: 'scheduled' });
        await db.execute('UPDATE posts SET published_at = ? WHERE id = ?', [new Date(Date.now() - 3600e3), due.id]);
        await db.execute('UPDATE posts SET published_at = ? WHERE id = ?', [new Date(Date.now() + 86400e3), later.id]);
        for (const part of parts) {
            expect((await asGuest('get', `/api/posts/${live.slug}/${part}`)).status).toBe(200);
            expect((await asGuest('get', `/api/posts/${due.id}/${part}`)).status).toBe(200);
            expect((await asGuest('get', `/api/posts/${later.id}/${part}`)).status).toBe(404);
        }
    });

    it('disappears for guests as soon as a post is unpublished, even if it was cached', async () => {
        const post = await createPost(author.id);
        await addComment(post.id, reader.id, 'seen while public');
        expect((await asGuest('get', `/api/posts/${post.id}/comments`)).body.comments).toHaveLength(1);
        await db.execute("UPDATE posts SET status = 'draft' WHERE id = ?", [post.id]);
        expect((await asGuest('get', `/api/posts/${post.id}/comments`)).status).toBe(404);
    });
});

describe('turning on two-factor', () => {
    it('needs the password, not just an open session', async () => {
        const user = await createUser('ltotp');
        const call = await sessionFor(user);
        const bare = await call('post', '/api/2fa/setup', {});
        expect(bare.status).toBe(400);
        expect(bare.body).toMatchObject({ confirmationRequired: true });
        expect(bare.body.secret).toBeUndefined();
        expect((await call('post', '/api/2fa/setup', { password: 'Wrong-Pass-1!' })).status).toBe(401);

        const res = await call('post', '/api/2fa/setup', { password: PASSWORD });
        expect(res.status).toBe(200);
        const code = speakeasy.totp({ secret: res.body.secret, encoding: 'base32' });
        expect((await call('post', '/api/2fa/verify-setup', { code })).status).toBe(200);
        expect(Number((await userRow(user.id)).totp_enabled)).toBe(1);
    });

    it('accepts an emailed code, but not one issued for something else', async () => {
        const user = await createUser('lmail');
        const call = await sessionFor(user);
        const other = await issueAccountConfirmCode(user.id, 'email');
        expect((await call('post', '/api/2fa/setup', { code: other.code })).status).toBe(401);
        const { code } = await issueAccountConfirmCode(user.id, 'two_factor');
        expect((await call('post', '/api/2fa/setup', { code })).status).toBe(200);
        expect((await call('post', '/api/2fa/setup', { code })).status).toBe(401);
    });

    it('can be done without a password when the site requires two-factor', async () => {
        const user = await createUser('lforced');
        const call = await sessionFor(user);
        const requireForAll = async (value) => {
            await setSetting('require_2fa_all', value);
            await refreshSiteSettingsBundle();
        };
        await requireForAll('1');
        try {
            expect((await call('get', '/api/users/profile')).body).toMatchObject({ twoFactorEnrollmentRequired: true });
            // 503: allowed through, and only the missing mail server stops it.
            expect((await call('post', '/api/users/request-account-confirm', { action: 'two_factor' })).status).toBe(503);
            const { code } = await issueAccountConfirmCode(user.id, 'two_factor');
            expect((await call('post', '/api/2fa/setup', { code })).status).toBe(200);
        } finally {
            await requireForAll('0');
        }
    });

    it('emails that code on request', async () => {
        const user = await createUser('lask');
        const call = await sessionFor(user);
        const res = await call('post', '/api/users/request-account-confirm', { action: 'two_factor' });
        // No mail server in tests: what matters is that the action is known, not taken for "delete".
        expect(res.status).toBe(503);
        const { normalizeConfirmAction } = require('../lib/account-confirm');
        expect(normalizeConfirmAction('two_factor')).toBe('two_factor');
        expect(normalizeConfirmAction('anything')).toBe('delete');
    });
});

describe('staff removing two-factor', () => {
    const edit = (user, extra) => ({ username: user.username, email: user.email, first_name: 'Live', last_name: 'Suite', display_name: user.username, ...extra });

    it('has to wait after staff changed the email address', async () => {
        jest.spyOn(mailer, 'sendTemplatedEmail').mockResolvedValue(true);
        const user = await createUser('lmfa');
        await db.execute("UPDATE users SET totp_enabled = 1, totp_secret = 'JBSWY3DPEHPK3PXP' WHERE id = ?", [user.id]);

        // Saving the form with the same address (in another case) is not a change.
        expect((await asAdmin('put', `/api/admin/users/${user.id}`, edit(user, { email: user.email.toUpperCase() }))).status).toBe(200);
        expect((await userRow(user.id)).staff_email_changed_at).toBeNull();
        expect((await asAdmin('post', `/api/admin/users/${user.id}/mfa-disable/request`)).status).not.toBe(409);

        expect((await asAdmin('put', `/api/admin/users/${user.id}`, edit(user, { email: `new-${user.email}` }))).status).toBe(200);
        const held = await asAdmin('post', `/api/admin/users/${user.id}/mfa-disable/request`);
        expect(held.status).toBe(409);
        expect(held.body.message).toMatch(/changed this account's email address recently/);

        // Saving other fields later neither clears nor extends the wait.
        const before = (await userRow(user.id)).staff_email_changed_at;
        await asAdmin('put', `/api/admin/users/${user.id}`, edit(user, { email: `new-${user.email}`, bio: 'hello' }));
        expect((await userRow(user.id)).staff_email_changed_at).toEqual(before);

        await db.execute('UPDATE users SET staff_email_changed_at = ? WHERE id = ?', [new Date(Date.now() - STAFF_EMAIL_CHANGE_HOLD_MS - 60000), user.id]);
        expect((await asAdmin('post', `/api/admin/users/${user.id}/mfa-disable/request`)).status).not.toBe(409);
    });

    it('works out when the wait ends', () => {
        expect(mfaDisableHeldUntil(null)).toBeNull();
        expect(mfaDisableHeldUntil(new Date(Date.now() - STAFF_EMAIL_CHANGE_HOLD_MS - 1000))).toBeNull();
        const changed = new Date(Date.now() - 1000);
        expect(mfaDisableHeldUntil(changed).getTime()).toBe(changed.getTime() + STAFF_EMAIL_CHANGE_HOLD_MS);
    });
});

describe('a muted user', () => {
    it('cannot edit earlier comments or wall messages until the mute ends', async () => {
        const user = await createUser('lmuted');
        const call = await sessionFor(user);
        const post = await createPost(author.id);
        const commentId = await addComment(post.id, user.id, 'before');
        const wall = await call('post', `/api/users/${author.username}/wall`, { content: 'before' });
        expect(wall.status).toBeLessThan(300);
        const [messages] = await db.execute('SELECT id FROM wall_messages WHERE author_id = ?', [user.id]);
        const wallUrl = `/api/users/${author.username}/wall/${messages[0].id}`;

        expect((await asAdmin('post', `/api/admin/users/${user.id}/mute`, { reason: 'cool off' })).status).toBe(200);
        for (const [url, body] of [[`/api/comments/${commentId}`, { content: 'after' }], [wallUrl, { content: 'after' }]]) {
            const res = await call('put', url, body);
            expect(res.status).toBe(403);
            expect(res.body.muted).toBe(true);
        }
        expect(await count("SELECT COUNT(*) AS n FROM comments WHERE id = ? AND content = 'before'", [commentId])).toBe(1);

        expect((await asAdmin('post', `/api/admin/users/${user.id}/unmute`, {})).status).toBe(200);
        expect((await call('put', `/api/comments/${commentId}`, { content: 'after' })).status).toBe(200);
        expect((await call('put', wallUrl, { content: 'after' })).status).toBe(200);
    });
});

describe('mentions on walls', () => {
    it('notify each person once and at most ten people', async () => {
        const people = [];
        for (let i = 0; i < MAX_MENTIONS_PER_COMMENT + 3; i += 1) people.push(await createUser(`lm${i}`));
        const names = people.map((u) => u.username);
        const mine = () => count(
            "SELECT COUNT(*) AS n FROM notifications WHERE type = 'mention' AND from_user_id = ?", [reader.id]
        );

        const posted = await asReader('post', `/api/users/${author.username}/wall`, {
            content: 'hello all', mentions: [names[0], names[0], names[0].toUpperCase(), ...names],
        });
        expect(posted.status).toBeLessThan(300);
        expect(await mine()).toBe(MAX_MENTIONS_PER_COMMENT);

        const [messages] = await db.execute('SELECT id FROM wall_messages WHERE author_id = ? ORDER BY id DESC LIMIT 1', [reader.id]);
        const replied = await asReader('post', `/api/users/${author.username}/wall/${messages[0].id}/reply`, {
            content: 'and again', mentions: [...names, ...names],
        });
        expect(replied.status).toBeLessThan(300);
        expect(await mine()).toBe(MAX_MENTIONS_PER_COMMENT * 2);
        expect((await asReader('post', `/api/users/${author.username}/wall`, { content: 'odd input', mentions: 'nobody' })).status).toBeLessThan(300);
    });
});

describe('the feed', () => {
    it('leaves out wall messages a moderator has hidden', async () => {
        const writer = await createUser('lwall');
        await db.execute('INSERT INTO follows (follower_id, following_id) VALUES (?, ?)', [reader.id, writer.id]);
        for (const [text, hidden] of [['still here', 0], ['taken down', 1]]) {
            await db.execute('INSERT INTO wall_messages (user_id, author_id, message, is_hidden) VALUES (?, ?, ?, ?)', [author.id, writer.id, text, hidden]);
        }
        const res = await asReader('get', '/api/follows/feed');
        expect(res.status).toBe(200);
        const texts = res.body.activities.map((a) => a.excerpt);
        expect(texts).toContain('still here');
        expect(texts).not.toContain('taken down');
    });
});

describe('punishment history', () => {
    const actionsOf = async (id) => (await db.execute('SELECT action_type FROM punishment_history WHERE user_id = ? ORDER BY id', [id]))[0].map((r) => r.action_type);

    it('records mutes, unmutes and temporary deactivations', async () => {
        const user = await createUser('lpun');
        await asAdmin('post', `/api/admin/users/${user.id}/mute`, { reason: 'noise', duration_hours: 2 });
        expect(await count("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'mute'", [user.id])).toBe(1);
        await asAdmin('post', `/api/admin/users/${user.id}/unmute`, {});
        await asAdmin('put', `/api/admin/users/${user.id}`, {
            username: user.username, email: user.email, is_deactivated: true, deactivation_reason: 'pause', ban_duration_hours: 2,
        });
        expect(await actionsOf(user.id)).toEqual(['mute', 'unmute', 'temp_deactivate']);
    });

    it('widens the old column once and keeps its rows', async () => {
        if (isPostgres()) return;
        const user = await createUser('lold');
        const [others] = await db.execute("SELECT DISTINCT action_type FROM punishment_history");
        const known = [...new Set(['ban', 'warning', ...others.map((r) => r.action_type)])];
        await db.query(`ALTER TABLE punishment_history MODIFY COLUMN action_type ENUM(${known.map((k) => `'${k}'`).join(', ')}) NOT NULL`);
        await db.execute("INSERT INTO punishment_history (user_id, admin_id, action_type) VALUES (?, ?, 'ban')", [user.id, admin.id]);

        const run = jest.fn((sql) => db.execute(sql));
        const alters = () => run.mock.calls.filter(([sql]) => sql.startsWith('ALTER')).length;
        await ensureEventTypeColumns(run);
        expect(alters()).toBe(1);
        await ensureEventTypeColumns(run);
        expect(alters()).toBe(1);
        await db.execute("INSERT INTO punishment_history (user_id, admin_id, action_type) VALUES (?, ?, 'something_new')", [user.id, admin.id]);
        expect(await actionsOf(user.id)).toEqual(['ban', 'something_new']);
    });
});

describe('disabling and enabling a post', () => {
    const toggle = (id, disabled) => asAdmin('patch', `/api/posts/${id}/disable`, { disabled });

    it.each(['draft', 'published', 'scheduled', 'archived'])('puts a %s post back as it was', async (status) => {
        const post = await createPost(author.id, { status });
        expect((await toggle(post.id, true)).body.status).toBe('archived');
        // Disabling twice must not forget what it was.
        await toggle(post.id, true);
        expect(await postRow(post.id)).toMatchObject({ status: 'archived', staff_disabled: 1 });

        expect((await toggle(post.id, false)).body.status).toBe(status);
        expect(await postRow(post.id)).toMatchObject({ status, staff_disabled: 0, status_before_disable: null });
    });

    it('never publishes a draft that was not disabled', async () => {
        const post = await createPost(author.id, { status: 'draft' });
        expect((await toggle(post.id, false)).body.status).toBe('draft');
        expect((await asGuest('get', `/api/posts/${post.slug}`)).status).toBe(404);
    });

    it('goes by the publish date for posts disabled before the earlier status was kept', async () => {
        const [wasLive, neverLive] = [await createPost(author.id), await createPost(author.id, { status: 'draft' })];
        await db.execute("UPDATE posts SET status = 'archived', staff_disabled = 1 WHERE id IN (?, ?)", [wasLive.id, neverLive.id]);
        expect((await toggle(wasLive.id, false)).body.status).toBe('published');
        expect((await toggle(neverLive.id, false)).body.status).toBe('draft');
    });

    it('also restores posts taken down with all of a user\'s content', async () => {
        const user = await createUser('lhide');
        const [live, draft] = [await createPost(user.id), await createPost(user.id, { status: 'draft' })];
        for (let i = 0; i < 2; i += 1) {
            expect((await asAdmin('post', `/api/admin/users/${user.id}/hide-content`, {})).status).toBe(200);
        }
        expect(await postRow(live.id)).toMatchObject({ status: 'draft', staff_disabled: 1, status_before_disable: 'published' });
        expect((await toggle(live.id, false)).body.status).toBe('published');
        expect((await toggle(draft.id, false)).body.status).toBe('draft');
    });
});

describe('signing out', () => {
    it('ends the session it was asked with', async () => {
        const user = await createUser('lout');
        const call = await sessionFor(user);
        expect((await call('get', '/api/auth/me')).status).toBe(200);
        const res = await request(app).post('/api/auth/logout').set('Cookie', call.cookie).set('X-Requested-With', 'XMLHttpRequest');
        expect(res.status).toBe(200);
        expect((await call('get', '/api/auth/me')).status).toBe(401);
        expect((await signIn(user)).status).toBe(200);
    });
});
