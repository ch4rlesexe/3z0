/** Signed-in devices, email change, verification emails and security alerts, through the real app. */
const mockSent = [];
let mockDelivers = true;
jest.mock('../config/email', () => {
    const actual = jest.requireActual('../config/email');
    const record = (kind) => async (to, username, value) => {
        if (mockDelivers) mockSent.push({ kind, to, value });
        return mockDelivers;
    };
    return {
        ...actual,
        sendTemplatedEmail: async (mail) => {
            if (mockDelivers) mockSent.push({ kind: mail.category, ...mail });
            return mockDelivers;
        },
        sendVerificationEmail: record('verification'),
        sendEmailChangeCodeEmail: record('email-change-code'),
        sendPasswordResetEmail: record('password-reset'),
    };
});

const {
    app, db, request, startupSchemaPromise, createUser, signIn, sessionFor, callerWith, cookiesOf, userRow, cleanup,
} = require('./helpers/live-app');
const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');
const { pruneSessions } = require('../lib/auth-session');

beforeAll(() => startupSchemaPromise);
beforeEach(() => {
    mockSent.length = 0;
    mockDelivers = true;
});
afterAll(cleanup);

const alerts = () => mockSent.filter((mail) => mail.kind === 'security');
const post = (url, body) => request(app).post(url).set('X-Requested-With', 'XMLHttpRequest').send(body);
const isSignedIn = async (call) => (await call('get', '/api/auth/me')).status === 200;
const devicesOf = async (call) => (await call('get', '/api/auth/sessions')).body.sessions;
/** Background work after a response, such as the resend route. */
const until = async (check) => {
    for (let i = 0; i < 100; i++) {
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Timed out');
};

describe('signed-in devices', () => {
    it('lists each device and signs out just the one asked for', async () => {
        const user = await createUser('devices');
        const [laptop, phone] = [await sessionFor(user), await sessionFor(user)];

        const devices = await devicesOf(laptop);
        expect(devices).toHaveLength(2);
        expect(devices.map((d) => d.current)).toEqual([true, false]);
        expect(devices[0]).toMatchObject({ method: 'Password', remember: false, device: 'Unknown browser' });
        expect(Date.now() - new Date(devices[0].createdAt)).toBeLessThan(60_000);

        expect((await laptop('delete', `/api/auth/sessions/${devices.find((d) => !d.current).id}`)).status).toBe(200);
        expect(await isSignedIn(phone)).toBe(false);
        expect(await isSignedIn(laptop)).toBe(true);
        expect(await devicesOf(laptop)).toHaveLength(1);
    });

    it('does not let someone sign out a stranger', async () => {
        const victim = await sessionFor(await createUser('victim'));
        const stranger = await sessionFor(await createUser('stranger'));
        const [{ id }] = await devicesOf(victim);
        expect((await stranger('delete', `/api/auth/sessions/${id}`)).status).toBe(404);
        expect(await isSignedIn(victim)).toBe(true);
    });

    it('signs out this device only', async () => {
        const user = await createUser('logout');
        const [here, there] = [await sessionFor(user), await sessionFor(user)];
        const res = await here('post', '/api/auth/logout');
        expect(res.headers['set-cookie'].join()).toMatch(/authToken=;/);
        expect(await isSignedIn(here)).toBe(false);
        expect(await isSignedIn(there)).toBe(true);
    });

    it('closes the admin pages to a signed-out device too', async () => {
        const boss = await createUser('boss', { superuser: true });
        const [here, there] = [await sessionFor(boss), await sessionFor(boss)];
        expect((await there('get', '/admin/dashboard')).status).toBe(200);
        await here('delete', `/api/auth/sessions/${(await devicesOf(here)).find((d) => !d.current).id}`);
        const page = await there('get', '/admin/dashboard');
        expect(page.status).toBe(302);
        expect(page.headers.location).toMatch(/^\/login/);
    });

    it('accepts tokens from before devices were recorded, and "sign out others" ends those as well', async () => {
        const user = await createUser('legacy');
        const claims = { id: user.id, userId: user.id, username: user.username, tv: Number((await userRow(user.id)).token_version || 0) };
        const oldToken = `authToken=${jwt.sign(claims, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })}`;
        const [old, other] = [callerWith(oldToken), callerWith(oldToken)];
        const listed = await old('get', '/api/auth/sessions');
        expect(listed.body.sessions).toMatchObject([{ current: true, method: null }]);
        old.cookie = cookiesOf(listed);

        const res = await old('post', '/api/auth/sessions/revoke-others');
        expect(res.status).toBe(200);
        expect(await isSignedIn(other)).toBe(false);
        old.cookie = cookiesOf(res);
        expect(await isSignedIn(old)).toBe(true);
        expect(await devicesOf(old)).toHaveLength(1);
    });

    it('replaces the old session when the same browser signs in again', async () => {
        const user = await createUser('again');
        const first = await sessionFor(user);
        const res = await post('/api/auth/login', { email: user.email, password: user.password }).set('Cookie', first.cookie);
        expect(await devicesOf(callerWith(cookiesOf(res)))).toHaveLength(1);
        expect(await isSignedIn(first)).toBe(false);
    });

    it('clears out expired and invalidated rows only', async () => {
        const user = await createUser('prune');
        const [keep, expired] = [await sessionFor(user), await sessionFor(user)];
        const gone = (await devicesOf(expired)).find((d) => d.current).id;
        await db.execute('UPDATE auth_sessions SET expires_at = 1 WHERE id = ?', [gone]);
        await pruneSessions();
        const [rows] = await db.execute('SELECT id FROM auth_sessions WHERE user_id = ?', [user.id]);
        expect(rows).toHaveLength(1);
        expect(await isSignedIn(keep)).toBe(true);
    });
});

describe('changing the password', () => {
    it('keeps this device signed in, signs out the others and sends an alert', async () => {
        const user = await createUser('changepw');
        const [here, there] = [await sessionFor(user), await sessionFor(user)];
        const res = await here('put', '/api/users/change-password', { current_password: user.password, new_password: 'AnotherPass2!' });
        expect(res.status).toBe(200);
        here.cookie = cookiesOf(res);
        expect(await isSignedIn(here)).toBe(true);
        expect(await isSignedIn(there)).toBe(false);
        await until(() => alerts().length);
        expect(alerts()).toMatchObject([{ to: user.email, subject: 'Your password was changed' }]);
    });
});

describe('changing the email address', () => {
    const NEW = () => `moved-${Date.now()}@example.test`;
    const request1 = (call, body) => call('post', '/api/users/email-change/request', body);

    it('needs proof beyond an open session', async () => {
        const user = await createUser('mover');
        const call = await sessionFor(user);
        expect(await request1(call, { new_email: NEW() })).toMatchObject({ status: 400, body: { confirmationRequired: true } });
        expect(await request1(call, { new_email: NEW(), password: 'wrong' })).toMatchObject({ status: 401 });
        expect(mockSent).toHaveLength(0);
        expect((await userRow(user.id)).pending_email).toBeNull();
    });

    it('moves with the password, drops open reset links, and tells the old address', async () => {
        const user = await createUser('mover2');
        const call = await sessionFor(user);
        const next = NEW();
        await post('/api/auth/forgot-password', { email: user.email });
        expect((await request1(call, { new_email: next, password: user.password })).status).toBe(200);
        const { value: code } = mockSent.find((m) => m.kind === 'email-change-code' && m.to === next);
        const res = await call('post', '/api/users/email-change/confirm', { new_email: next, code });
        expect(res.status).toBe(200);
        expect(await userRow(user.id)).toMatchObject({ email: next, reset_token: null });
        expect(alerts()).toMatchObject([{ to: user.email, subject: 'Your email address was changed' }]);
        expect(alerts()[0].body).toContain('mo***@example.test');
        expect(alerts()[0].body).not.toContain(next);
        call.cookie = cookiesOf(res);
        expect(await isSignedIn(call)).toBe(true);
    });

    it('accepts a code sent to the current address, but not a code for another action', async () => {
        const user = await createUser('mover3');
        const call = await sessionFor(user);
        const codeFor = async (action) => {
            mockSent.length = 0;
            await call('post', '/api/users/request-account-confirm', { action });
            return mockSent[0].body.match(/monospace;">(\d{6})</)[1];
        };
        expect((await request1(call, { new_email: NEW(), code: await codeFor('disable') })).status).toBe(401);
        expect((await request1(call, { new_email: NEW(), code: await codeFor('email') })).status).toBe(200);
    });
});

describe('verification email', () => {
    const tokenIn = (mail) => mail.value.split('#token=')[1];
    const verify = (token) => post('/api/auth/verify', { token });
    const unverified = async (prefix) => {
        const user = await createUser(prefix);
        await db.execute('UPDATE users SET is_verified = 0, email_verified = 0 WHERE id = ?', [user.id]);
        return user;
    };

    it('tells only someone with the right password that the address is unconfirmed', async () => {
        const user = await unverified('unconfirmed');
        expect(await signIn(user)).toMatchObject({ status: 403, body: { emailNotVerified: true } });
        expect(await signIn(user, 'wrong')).toMatchObject({ status: 400, body: { message: 'Invalid credentials' } });
    });

    it('sends a new link that replaces the old one', async () => {
        const user = await unverified('resend');
        const again = async () => {
            mockSent.length = 0;
            const before = (await userRow(user.id)).verification_token_hash;
            expect((await post('/api/auth/resend-verification', { email: user.email.toUpperCase() })).status).toBe(200);
            await until(async () => (await userRow(user.id)).verification_token_hash !== before);
            return tokenIn(mockSent[0]);
        };
        const first = await again();
        const second = await again();
        expect((await verify(first)).status).toBe(400);
        expect((await verify(second)).status).toBe(200);
        expect((await signIn(user)).status).toBe(200);
    });

    it('keeps the old link when no new email could be sent', async () => {
        const user = await unverified('capped');
        await post('/api/auth/resend-verification', { email: user.email });
        await until(async () => (await userRow(user.id)).verification_token_hash);
        const token = tokenIn(mockSent[0]);
        mockDelivers = false;
        await post('/api/auth/resend-verification', { email: user.email });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect((await verify(token)).status).toBe(200);
    });

    it('answers the same for unknown and confirmed addresses, and sends nothing', async () => {
        const user = await createUser('confirmed');
        const waiting = await unverified('waiting');
        const answers = [];
        for (const email of ['nobody@example.test', user.email, waiting.email]) {
            answers.push((await post('/api/auth/resend-verification', { email })).body.message);
        }
        await until(() => mockSent.length > 0);
        expect(new Set(answers).size).toBe(1);
        expect(mockSent.map((m) => m.to)).toEqual([waiting.email]);
    });
});

describe('alerts', () => {
    it('reports a sign-in from a new device, but not a first, known or same-address one', async () => {
        const user = await createUser('newdevice');
        const first = await signIn(user);
        await signIn(user);
        expect(alerts()).toHaveLength(0);

        await db.execute("UPDATE audit_log SET ip_address = '203.0.113.9' WHERE user_id = ?", [user.id]);
        await post('/api/auth/login', { email: user.email, password: user.password }).set('Cookie', cookiesOf(first));
        expect(alerts()).toHaveLength(0);

        await db.execute("UPDATE audit_log SET ip_address = '203.0.113.9' WHERE user_id = ?", [user.id]);
        await signIn(user).set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0');
        await until(() => alerts().length);
        expect(alerts()).toMatchObject([{ to: user.email, subject: 'New sign-in to your account' }]);
        expect(alerts()[0].body).toContain('Edge on Windows');
    });

    it('reports two-factor changes', async () => {
        const user = await createUser('twofactor');
        let call = await sessionFor(user);
        const { secret } = (await call('post', '/api/2fa/setup', { password: user.password })).body;
        const code = (step = 0) => speakeasy.totp({ secret, encoding: 'base32', time: Date.now() / 1000 + step * 30 });
        const enabled = await call('post', '/api/2fa/verify-setup', { code: code() });
        expect(enabled.status).toBe(200);

        const [backup] = enabled.body.backupCodes;
        const login = await post('/api/auth/login', { email: user.email, password: user.password, two_factor_code: backup });
        call = callerWith(cookiesOf(login));
        expect((await call('post', '/api/2fa/disable', { password: user.password, code: enabled.body.backupCodes[1] })).status).toBe(200);
        await until(() => alerts().length === 2);
        expect(alerts().map((m) => m.subject)).toEqual([
            'Two-factor authentication is on', 'Two-factor authentication is off',
        ]);
    });

    it('reports changes made by staff, without the administrator’s own details', async () => {
        const boss = await sessionFor(await createUser('staffer', { superuser: true }));
        const user = await createUser('managed');
        expect((await boss('post', `/api/admin/users/${user.id}/reset-password`, { new_password: 'StaffChose3!' })).status).toBe(200);
        const moved = `staff-moved-${Date.now()}@example.test`;
        expect((await boss('put', `/api/admin/users/${user.id}`, { email: moved })).status).toBe(200);
        await until(() => alerts().length === 2);
        // Both to the address the user still controls, not the one staff entered.
        expect(alerts().map((m) => [m.to, m.subject]).sort()).toEqual([
            [user.email, 'Your email address was changed'],
            [user.email, 'Your password was changed'],
        ]);
        expect(alerts().map((m) => m.body).join()).not.toContain('IP address');
    });

    it('never fails the request when mail is down', async () => {
        const user = await createUser('nomail');
        const call = await sessionFor(user);
        mockDelivers = false;
        expect((await call('put', '/api/users/change-password', { current_password: user.password, new_password: 'AnotherPass2!' })).status).toBe(200);
    });
});
