/** Site identity, maintenance mode, the sign-up switch and OAuth `state`, through the real app. */
process.env.GOOGLE_CLIENT_ID = 'test-google-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret';
process.env.GITHUB_CLIENT_ID = 'test-github-id';
process.env.GITHUB_CLIENT_SECRET = 'test-github-secret';

const {
    app, db, request, startupSchemaPromise, createUser, createPost, sessionFor,
    setSetting, getSetting, cleanup,
} = require('./helpers/live-app');
const passport = require('passport');
const { invalidateSiteSettingsCache } = require('../lib/shared-site-settings-cache');
const { applyPageMeta } = require('../lib/reader-shell');

const KEYS = ['site_name', 'site_tagline', 'site_theme', 'signup_open', 'maintenance_mode', 'contact_requests_open'];
const before = {};
let admin;
let asAdmin;

const save = async (settings) => {
    for (const [key, value] of Object.entries(settings)) await setSetting(key, value);
    await invalidateSiteSettingsCache();
};

beforeAll(async () => {
    await startupSchemaPromise;
    for (const key of KEYS) before[key] = await getSetting(key);
    admin = await createUser('siteboss', { superuser: true });
    asAdmin = await sessionFor(admin);
});
afterAll(async () => {
    await save(before);
    await cleanup();
});

describe('site name, tagline and theme', () => {
    it('reach the public API and the page head when staff save them', async () => {
        await save({ signup_open: null });
        const saved = await asAdmin('put', '/api/admin/settings', {
            settings: { site_name: 'Night "Desk" & Co', site_tagline: 'Costs $& less', site_theme: 'indigo' },
        });
        expect(saved.body.applied).toEqual(['site_name', 'site_tagline', 'site_theme']);

        const { body } = await request(app).get('/api/settings/public');
        expect(body).toMatchObject({ site_name: 'Night "Desk" & Co', site_tagline: 'Costs $& less', site_theme: 'indigo', signup_open: '1' });

        const page = (await request(app).get('/login')).text;
        expect(page).toContain('data-site-theme="indigo"');
        expect(page).toContain('<title>Night &quot;Desk&quot; &amp; Co - Costs $&amp; less</title>');
        expect(page).toContain('<meta name="application-name" content="Night &quot;Desk&quot; &amp; Co" />');
        expect(page.match(/<title>/g)).toHaveLength(1);

        const post = await createPost(admin.id, { title: 'A post' });
        const article = (await request(app).get(`/blogs/${post.slug}`)).text;
        expect(article).toContain('<title>A post · Night &quot;Desk&quot; &amp; Co</title>');
        expect(article).toContain('<meta property="og:site_name" content="Night &quot;Desk&quot; &amp; Co" />');
        expect(article.match(/<title>/g)).toHaveLength(1);
    });

    it('leaves the built-in head alone until they are changed, and maps the retired theme', async () => {
        await save({ site_name: '3Z0', site_tagline: null, site_theme: 'classic' });
        const page = (await request(app).get('/login')).text;
        expect(page).toContain('<title>3Z0 - Think beyond the surface</title>');
        expect(page).toContain('data-site-theme="ocean"');
    });

    it('keeps "$&" in a title as text', () => {
        const html = applyPageMeta('<html><head><title>x</title></head></html>', { title: "Save $& $' now" });
        expect(html).toContain('<title>Save $&amp; $&#39; now</title>');
        expect(html.match(/<\/head>/g)).toHaveLength(1);
    });
});

describe('maintenance mode', () => {
    beforeAll(() => save({ maintenance_mode: '1' }));
    afterAll(() => save({ maintenance_mode: '0' }));

    it('turns visitors away, with JSON for API calls', async () => {
        const page = await request(app).get('/articles');
        expect(page.status).toBe(503);
        expect(page.text).toContain('Under Maintenance');
        const api = await request(app).get('/api/posts');
        expect(api.status).toBe(503);
        expect(api.body.maintenance).toBe(true);
    });

    it('lets a signed-out admin sign in, and then use the site', async () => {
        for (const url of ['/login', '/api/csrf', '/api/config/public', '/api/settings/public']) {
            expect([url, (await request(app).get(url)).status]).toEqual([url, 200]);
        }
        const call = await sessionFor(admin);
        expect((await call('get', '/api/posts')).status).toBe(200);
        expect((await call('get', '/api/admin/settings')).status).toBe(200);
    });

    it('keeps signed-in readers out', async () => {
        const reader = await sessionFor(await createUser('reader'));
        expect((await reader('get', '/api/posts')).status).toBe(503);
    });
});

describe('sign-up switch', () => {
    const registration = () => {
        const id = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
        return { username: `new_${id}`.slice(0, 30), email: `new-${id}@example.test`, password: 'SwitchPass1!', first_name: 'A', last_name: 'B', terms: true };
    };
    const register = (body) => request(app).post('/api/auth/register').set('X-Requested-With', 'XMLHttpRequest').send(body);
    afterAll(() => save({ signup_open: null }));

    it('refuses new accounts while it is off', async () => {
        await save({ signup_open: '0' });
        const body = registration();
        const res = await register(body);
        expect(res.status).toBe(403);
        expect(res.body.signupClosed).toBe(true);
        expect((await db.execute('SELECT id FROM users WHERE email = ?', [body.email]))[0]).toHaveLength(0);
        expect((await request(app).get('/api/settings/public')).body.signup_open).toBe('0');
        expect((await request(app).get('/signup')).text).toContain('<meta name="z0-signup" content="closed" />');
    });

    it('accepts them when it is on or was never set', async () => {
        await save({ signup_open: null });
        const body = registration();
        expect((await register(body)).status).toBe(201);
        await db.execute('DELETE FROM users WHERE email = ?', [body.email]);
    });
});

describe.each(['google', 'github'])('%s sign-in state', (provider) => {
    const callback = `/api/auth/${provider}/callback`;
    let profile;
    let strategy;
    let spies;

    beforeEach(() => {
        const id = `t${Date.now()}${Math.floor(Math.random() * 1e6)}`;
        profile = {
            id, displayName: 'Oauth Person', emails: [{ value: `${id}@example.test`, primary: true, verified: true }],
            _json: { email_verified: true },
        };
        strategy = passport._strategy(provider);
        spies = [
            jest.spyOn(strategy._oauth2, 'getOAuthAccessToken').mockImplementation((code, params, done) => done(null, 'token', 'refresh', {})),
            jest.spyOn(strategy, 'userProfile').mockImplementation((token, done) => done(null, profile)),
        ];
    });
    afterEach(async () => {
        spies.forEach((spy) => spy.mockRestore());
        await db.execute('DELETE FROM users WHERE email = ?', [profile.emails[0].value]);
    });

    const start = async (query = '') => {
        const res = await request(app).get(`/api/auth/${provider}${query}`);
        const cookie = [].concat(res.headers['set-cookie']).find((c) => c.startsWith(`oauth_state_${provider}=`));
        return { cookie, state: new URL(res.headers.location).searchParams.get('state') };
    };
    const finish = (state, cookie) => request(app)
        .get(`${callback}?code=abc${state ? `&state=${encodeURIComponent(state)}` : ''}`)
        .set('Cookie', cookie ? cookie.split(';')[0] : '');
    const signedIn = (res) => [].concat(res.headers['set-cookie'] || []).some((c) => /^authToken=[^;]+/.test(c));

    it('signs in only the browser that started, and returns to where it began', async () => {
        const { cookie, state } = await start('?next=/account');
        expect(cookie).toMatch(/SameSite=Lax/);
        expect(cookie).toMatch(/HttpOnly/);
        expect(state.length).toBeGreaterThan(20);
        const res = await finish(state, cookie);
        expect(res.headers.location).toBe('/account?login=success');
        expect(signedIn(res)).toBe(true);
    });

    it('refuses a callback with a missing, foreign or forged state', async () => {
        const mine = await start();
        const theirs = await start();
        const forged = mine.cookie.replace(/=([^.]+)\./, (_, payload) => {
            const value = { ...JSON.parse(Buffer.from(payload, 'base64url')), state: 'x' };
            return `=${Buffer.from(JSON.stringify(value)).toString('base64url')}.`;
        });
        for (const [state, cookie] of [[theirs.state, null], [null, mine.cookie], [theirs.state, mine.cookie], ['x', forged]]) {
            const res = await finish(state, cookie);
            expect(res.headers.location).toBe(`/login?error=oauth_state&p=${provider}`);
            expect(signedIn(res)).toBe(false);
        }
    });

    it('creates no account while sign-ups are closed, but lets existing ones in', async () => {
        await save({ signup_open: '0' });
        const first = await start();
        expect((await finish(first.state, first.cookie)).headers.location).toBe(`/login?error=signup_closed&p=${provider}`);
        await save({ signup_open: null });
        const second = await start();
        expect(signedIn(await finish(second.state, second.cookie))).toBe(true);
        await save({ signup_open: '0' });
        const third = await start();
        expect(signedIn(await finish(third.state, third.cookie))).toBe(true);
        await save({ signup_open: null });
    });
});
