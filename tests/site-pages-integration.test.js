/** Every page address is the built app; articles carry their own head; the old pages are gone. */
const { db, request, app, startupSchemaPromise, createUser, createPost, sessionFor, cleanup } = require('./helpers/live-app');

let author;
let asAdmin;
const page = (url) => request(app).get(url).set('Accept', 'text/html');
const isApp = (res, status = 200) => {
    expect(res.status).toBe(status);
    expect(res.text).toContain('id="root"');
};

beforeAll(async () => {
    await startupSchemaPromise;
    author = await createUser('pagewriter', { superuser: true });
    asAdmin = await sessionFor(author);
});
afterAll(cleanup);

describe('an article page', () => {
    it('describes the article in its head', async () => {
        const title = 'Q&A </script><script>alert(1)</script>';
        const post = await createPost(author.id, {
            title,
            content: JSON.stringify({ ops: [{ insert: 'Plain ' }, { insert: 'words', attributes: { bold: true } }, { insert: ' only.\n' }] }),
        });
        const res = await page(`/blogs/${post.slug}`);
        isApp(res);
        expect(res.text).toContain('<meta name="description" content="Plain words only." />');
        expect(res.text).toMatch(new RegExp(`<link rel="canonical" href="http[^"]+/blogs/${post.slug}" />`));
        expect(res.text).not.toContain('<script>alert(1)');
        const [, nonce, json] = res.text.match(/<script type="application\/ld\+json" nonce="([^"]+)">([^<]*)<\/script>/);
        expect(res.headers['content-security-policy']).toContain(`'nonce-${nonce}'`);
        expect(JSON.parse(json)).toMatchObject({ '@type': 'BlogPosting', headline: title, description: 'Plain words only.' });
    });

    it('opens for the same posts as the API', async () => {
        const shift = async (status, publishedAt) => {
            const post = await createPost(author.id);
            await db.execute('UPDATE posts SET status = ?, published_at = ? WHERE id = ?', [status, publishedAt, post.id]);
            return post.slug;
        };
        const hoursFromNow = (hours) => new Date(Date.now() + hours * 60 * 60 * 1000);
        for (const [slug, status] of [
            [await shift('scheduled', hoursFromNow(-1)), 200],
            [await shift('scheduled', hoursFromNow(24)), 404],
            [await shift('draft', null), 404],
            ['no-such-post-here', 404],
        ]) {
            isApp(await page(`/blogs/${slug}`), status);
            expect((await request(app).get(`/api/posts/id/${slug}`)).status).toBe(status);
        }
    });
});

it('old .html addresses lead to the page, and nothing else ending in .html is served', async () => {
    for (const [from, to] of [['/blog.html?page=2', '/blog?page=2'], ['/index.html', '/'], ['/setup.html', '/setup']]) {
        const res = await page(from);
        expect([res.status, res.headers.location]).toEqual([301, to]);
    }
    for (const url of ['/app-shell/index.html', '/404.html', '/styling/navbar.html', '/js/auth.js', '/style.css', '/nowhere']) {
        isApp(await page(url), 404);
    }
});

describe('the staff panel', () => {
    it.each(['/admin', '/admin/', '/admin/posts', '/admin/posts/edit/12', '/admin/dashboard.html'])('%s is the app, for staff only', async (url) => {
        const out = await page(url);
        expect(out.status).toBe(302);
        expect(out.headers.location).toMatch(/^\/login/);
        const res = await asAdmin('get', url);
        isApp(res);
        expect(res.text).toContain('<meta name="z0-admin-base" content="/admin" />');
        expect(res.text).toContain('content="noindex, nofollow"');
    });

    it('its address is not in public pages', async () => {
        expect((await page('/login')).text).not.toContain('z0-admin-base');
    });
});

it('serves the legal texts', async () => {
    for (const name of ['terms', 'privacy', 'security', 'guidelines', 'dmca', 'cookies']) {
        const { status, body } = await request(app).get(`/api/public-documents/${name}`);
        expect(status).toBe(200);
        expect(body.title).toMatch(/ - 3Z0$/);
        expect(body.html).toContain('<h2');
    }
    for (const name of ['nope', '..%2f..%2fpackage', 'constructor']) {
        expect((await request(app).get(`/api/public-documents/${name}`)).status).toBe(404);
    }
});

it('allows no other sites than Turnstile in the CSP', async () => {
    const csp = (await page('/login')).headers['content-security-policy'];
    const hosts = [...new Set(csp.match(/https:\/\/[^\s;]+/g))];
    expect(hosts).toEqual(['https://challenges.cloudflare.com']);
});
