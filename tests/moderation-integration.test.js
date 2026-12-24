/** Bans, roles, strict ids, comment review, featured posts and revision restore against a real database. */
const {
    db, startupSchemaPromise, createUser, createRole, createPost, permissionId,
    signIn, sessionFor, userRow, setSetting, getSetting, cleanup,
} = require('./helpers/live-app');
const { applyBan, liftExpiredRestrictions, repairStaleBanStatuses } = require('../lib/account-restrictions');

let admin;
let asAdmin;

beforeAll(async () => {
    await startupSchemaPromise;
    admin = await createUser('boss', { superuser: true });
    asAdmin = await sessionFor(admin);
});
afterAll(cleanup);

const hoursFromNow = (hours) => new Date(Date.now() + hours * 3600 * 1000);
const editForm = (user, extra) => ({
    username: user.username, email: user.email, first_name: 'Live', last_name: 'Suite',
    display_name: user.username, ...extra,
});

describe('bans', () => {
    it('ends a temporary ban when its time is up', async () => {
        const user = await createUser('temp');
        expect((await asAdmin('post', `/api/admin/users/${user.id}/temp-ban`, { duration_hours: 2, reason: 'cool off' })).status).toBe(200);
        const banned = await userRow(user.id);
        expect(banned.account_status).toBe('temporarily_banned');
        expect(banned.ban_reason).toBe('cool off');
        expect(Math.abs(new Date(banned.ban_expires_at) - hoursFromNow(2))).toBeLessThan(60000);

        const refused = await signIn(user);
        expect(refused.status).toBe(403);
        expect(refused.body.message).toMatch(/temporarily banned until/);

        await db.execute('UPDATE users SET ban_expires_at = ? WHERE id = ?', [hoursFromNow(-1), user.id]);
        expect((await signIn(user)).status).toBe(200);
        expect(await userRow(user.id)).toMatchObject({ is_banned: 0, ban_expires_at: null, account_status: 'active' });
    });

    it('clears expired bans on schedule but leaves running and permanent ones', async () => {
        const [expired, running, permanent] = [await createUser('exp'), await createUser('run'), await createUser('perm')];
        await applyBan(expired.id, { expiresAt: hoursFromNow(-1) });
        await applyBan(running.id, { expiresAt: hoursFromNow(1) });
        await applyBan(permanent.id);
        expect(await liftExpiredRestrictions()).toBeGreaterThanOrEqual(1);
        expect((await userRow(expired.id)).account_status).toBe('active');
        expect((await userRow(running.id)).account_status).toBe('temporarily_banned');
        expect((await userRow(permanent.id)).account_status).toBe('banned');
    });

    it('lets Unban lift a ban made in the edit form', async () => {
        const user = await createUser('form');
        const ban = await asAdmin('put', `/api/admin/users/${user.id}`, editForm(user, {
            status: 'banned', is_banned: true, is_deactivated: false, ban_reason: 'spam', ban_duration_hours: null,
        }));
        expect(ban.status).toBe(200);
        expect((await signIn(user)).status).toBe(403);
        expect((await asAdmin('post', `/api/admin/users/${user.id}/unban`, {})).status).toBe(200);
        expect((await signIn(user)).status).toBe(200);
    });

    it('keeps the end date when other fields of a banned user are saved', async () => {
        const user = await createUser('keep');
        await applyBan(user.id, { reason: 'why', expiresAt: hoursFromNow(5) });
        const res = await asAdmin('put', `/api/admin/users/${user.id}`, editForm(user, {
            status: 'temp_banned', is_banned: true, is_deactivated: false, ban_duration_hours: null, bio: 'new bio',
        }));
        expect(res.status).toBe(200);
        const row = await userRow(user.id);
        expect(row.account_status).toBe('temporarily_banned');
        expect(row.ban_reason).toBe('why');
        expect(Math.abs(new Date(row.ban_expires_at) - hoursFromNow(5))).toBeLessThan(60000);
    });

    it('refuses a temporary ban without a duration', async () => {
        const user = await createUser('nodur');
        const res = await asAdmin('put', `/api/admin/users/${user.id}`, editForm(user, {
            status: 'temp_banned', is_banned: true, ban_duration_hours: null,
        }));
        expect(res.status).toBe(400);
        expect((await userRow(user.id)).is_banned).toBe(0);
    });

    it('bans and unbans from the terminal', async () => {
        const user = await createUser('term');
        const run = (command) => asAdmin('post', '/api/admin/terminal/execute', { command });
        expect((await run(`/ban ${user.username} testing`)).body.success).toBe(true);
        expect((await userRow(user.id)).account_status).toBe('banned');
        expect((await run(`/unban ${user.username}`)).body.success).toBe(true);
        expect((await signIn(user)).status).toBe(200);
    });

    it('repairs accounts the old Unban left locked out', async () => {
        const user = await createUser('stale');
        await db.execute("UPDATE users SET account_status = 'banned', is_banned = 0 WHERE id = ?", [user.id]);
        expect((await signIn(user)).status).toBe(403);
        await repairStaleBanStatuses();
        expect((await signIn(user)).status).toBe(200);
    });
});

describe('roles and ids', () => {
    let manager;
    let asManager;
    beforeAll(async () => {
        manager = await createUser('mgr', { permissions: ['admin.access', 'roles.manage', 'users.manage_roles', 'users.manage', 'users.ban', 'comments.view'] });
        asManager = await sessionFor(manager);
    });
    const namesOf = async (roleId) => {
        const [rows] = await db.execute(
            'SELECT p.name FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? ORDER BY p.name', [roleId]
        );
        return rows.map((r) => r.name);
    };

    it('stops staff adding permissions they do not hold', async () => {
        const roleId = await createRole('target');
        const url = `/api/admin/roles/${roleId}/permissions`;
        const refused = await asManager('put', url, { permissions: [await permissionId('posts.delete')] });
        expect(refused.status).toBe(403);
        expect(await namesOf(roleId)).toEqual([]);
        const allowed = await asManager('put', url, { permissions: [await permissionId('comments.view')] });
        expect(allowed.status).toBe(200);
        expect(await namesOf(roleId)).toEqual(['comments.view']);
    });

    it('lets permissions the role already has stay', async () => {
        const roleId = await createRole('mixed', ['posts.delete']);
        const res = await asManager('put', `/api/admin/roles/${roleId}/permissions`, {
            permissions: [await permissionId('posts.delete'), await permissionId('comments.view')],
        });
        expect(res.status).toBe(200);
        expect(await namesOf(roleId)).toEqual(['comments.view', 'posts.delete']);
    });

    it('refuses ids that MySQL would round to a privileged permission', async () => {
        const roleId = await createRole('round', ['comments.view']);
        const superId = await permissionId('admin.superuser');
        for (const id of [superId + 0.4, `${superId}.4`, `${superId}e0`, -1, 999999999]) {
            const res = await asManager('put', `/api/admin/roles/${roleId}/permissions`, { permissions: [id] });
            expect(res.status).toBe(400);
        }
        expect(await namesOf(roleId)).toEqual(['comments.view']);
    });

    it('stops staff granting a role with permissions they do not hold', async () => {
        const strongRoleId = await createRole('strong', ['posts.delete']);
        expect((await asManager('post', `/api/admin/users/${manager.id}/roles`, { roleId: strongRoleId })).status).toBe(403);
        const other = await createUser('other');
        expect((await asManager('post', `/api/admin/users/${other.id}/roles`, { roleId: strongRoleId })).status).toBe(403);
        const heldRoleId = await createRole('held', ['comments.view']);
        expect((await asManager('post', `/api/admin/users/${other.id}/roles`, { roleId: heldRoleId })).status).toBe(200);
    });

    it('refuses ids written in a form the database reads differently', async () => {
        for (const id of [`${admin.id}e0`, `${admin.id}.0`, `0${admin.id}`, `${admin.id}e9`]) {
            expect((await asManager('post', `/api/admin/users/${id}/ban`, { reason: 'x' })).status).toBe(400);
        }
        expect((await asManager('post', `/api/admin/users/${admin.id}/ban`, { reason: 'x' })).status).toBe(403);
        expect((await userRow(admin.id)).is_banned).toBe(0);
    });

    it('still opens posts by slug, and by id only when it is one', async () => {
        const post = await createPost(admin.id);
        expect((await asAdmin('get', `/api/posts/${post.slug}/reactions`)).status).toBe(200);
        expect((await asAdmin('get', `/api/posts/${post.id}/reactions`)).status).toBe(200);
        expect((await asAdmin('get', `/api/posts/${post.id}e0/reactions`)).status).toBe(404);
    });
});

describe('comment review', () => {
    let before;
    let author;
    let writer;
    let asWriter;
    let post;
    const comment = async (id) => (await db.execute('SELECT * FROM comments WHERE id = ?', [id]))[0][0];
    const notified = async (userId, type) => (await db.execute(
        'SELECT id FROM notifications WHERE user_id = ? AND type = ?', [userId, type]
    ))[0].length;
    const countOn = async () => Number((await db.execute('SELECT comment_count FROM posts WHERE id = ?', [post.id]))[0][0].comment_count);

    beforeAll(async () => {
        before = await getSetting('comment_moderation');
        author = await createUser('author');
        writer = await createUser('writer');
        asWriter = await sessionFor(writer);
        post = await createPost(author.id);
    });
    afterAll(() => setSetting('comment_moderation', before));

    it.each(['hold', 'manual_approve'])('holds new comments with the setting "%s"', async (value) => {
        await setSetting('comment_moderation', value);
        const res = await asWriter('post', `/api/posts/${post.id}/comments`, { content: 'Hello there' });
        expect(res.status).toBe(201);
        expect(res.body.isApproved).toBe(false);
        expect((await comment(res.body.commentId)).is_approved).toBe(0);
        expect(await notified(author.id, 'comment')).toBe(0);
    });

    it('holds replies too, and tells people only once a moderator approves', async () => {
        await setSetting('comment_moderation', 'hold');
        const first = await asWriter('post', `/api/posts/${post.id}/comments`, { content: `Hi @${author.username}`, mentions: [author.username] });
        const id = first.body.commentId;
        const reply = await asWriter('post', `/api/comments/${id}/replies`, { content: 'A reply' });
        expect(reply.body.isApproved).toBe(false);
        expect(await notified(author.id, 'mention')).toBe(0);

        const start = await countOn();
        expect((await asAdmin('put', `/api/admin/comments/${id}/approve`, { isApproved: true })).status).toBe(200);
        expect(await countOn()).toBe(start + 1);
        expect(await notified(author.id, 'comment')).toBe(1);
        expect(await notified(author.id, 'mention')).toBe(1);

        await asAdmin('put', `/api/admin/comments/${id}/approve`, { isApproved: true });
        expect(await notified(author.id, 'comment')).toBe(1);
    });

    it('does not let an edit approve a held comment, or slip new text past review', async () => {
        await setSetting('comment_moderation', 'hold');
        const held = (await asWriter('post', `/api/posts/${post.id}/comments`, { content: 'Waiting' })).body.commentId;
        expect((await asWriter('put', `/api/comments/${held}`, { content: 'Waiting, edited' })).body.isApproved).toBe(false);
        expect((await comment(held)).is_approved).toBe(0);

        await asAdmin('put', `/api/admin/comments/${held}/approve`, { isApproved: true });
        await asWriter('put', `/api/comments/${held}`, { content: 'Something else entirely' });
        expect((await comment(held)).is_approved).toBe(0);
    });

    it('publishes at once when comments are not held, and for staff who could approve them', async () => {
        await setSetting('comment_moderation', 'hold');
        expect((await asAdmin('post', `/api/posts/${post.id}/comments`, { content: 'From staff' })).body.isApproved).toBe(true);
        await setSetting('comment_moderation', 'auto_approve');
        expect((await asWriter('post', `/api/posts/${post.id}/comments`, { content: 'Right away' })).body.isApproved).toBe(true);
    });
});

describe('posts', () => {
    it('answers 500, without an unhandled rejection, when no connection is free', async () => {
        const post = await createPost(admin.id);
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
        const spy = jest.spyOn(db, 'getConnection').mockRejectedValue(new Error('pool exhausted'));
        const res = await asAdmin('patch', `/api/admin/posts/${post.id}/featured`, { featured: true });
        spy.mockRestore();
        quiet.mockRestore();
        await new Promise((resolve) => setImmediate(resolve));
        process.off('unhandledRejection', unhandled);
        expect(res.status).toBe(500);
        expect(unhandled).not.toHaveBeenCalled();
    });

    it('features and unfeatures a post', async () => {
        const post = await createPost(admin.id);
        const url = `/api/admin/posts/${post.id}/featured`;
        expect((await asAdmin('patch', url, { featured: true })).body.featured_post_ids).toContain(post.id);
        expect((await asAdmin('patch', url, { featured: false })).body.featured_post_ids).not.toContain(post.id);
        expect((await asAdmin('patch', '/api/admin/posts/999999999/featured', { featured: true })).status).toBe(404);
    });

    it('keeps a live post live when an old draft revision is restored', async () => {
        const { recordPostRevision } = require('../lib/post-revisions');
        const post = await createPost(admin.id);
        const [rows] = await db.execute('SELECT * FROM posts WHERE id = ?', [post.id]);
        await recordPostRevision(db, {
            previous: { ...rows[0], title: 'Old title', content: '<p>Old text</p>', status: 'draft', published_at: null },
            editorId: admin.id,
            next: rows[0],
        });
        const list = await asAdmin('get', `/api/posts/${post.id}/revisions`);
        const res = await asAdmin('post', `/api/posts/${post.id}/revisions/${list.body.revisions[0].id}/restore`, {});
        expect(res.status).toBe(200);
        const [after] = await db.execute('SELECT title, status, published_at FROM posts WHERE id = ?', [post.id]);
        expect(after[0].title).toBe('Old title');
        expect(after[0].status).toBe('published');
        expect(new Date(after[0].published_at).getTime()).toBe(new Date(rows[0].published_at).getTime());
    });
});
