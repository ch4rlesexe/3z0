/** No list of posts carries the article bodies; the post itself still does. */
const { db, request, app, startupSchemaPromise, createUser, createPost, sessionFor, cleanup } = require('./helpers/live-app');
const { invalidatePostPublic } = require('../lib/post-public-cache');

const SECRET = 'OnlyInTheBody';
let author;
let post;
let asAdmin;

beforeAll(async () => {
    await startupSchemaPromise;
    author = await createUser('lister');
    post = await createPost(author.id, { content: JSON.stringify({ ops: [{ insert: `${SECRET} ${'word '.repeat(700)}\n` }] }) });
    await db.execute('UPDATE posts SET view_count = 9999999, reaction_count = 9999999, excerpt = ? WHERE id = ?', ['Short', post.id]);
    await invalidatePostPublic(post.id, { slug: post.slug });
    asAdmin = await sessionFor(await createUser('listboss', { superuser: true }));
});
afterAll(cleanup);

const pick = (res) => {
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body.posts)).not.toContain(SECRET);
    return res.body.posts.find((p) => p.id === post.id);
};
const CARD = { slug: expect.any(String), excerpt: 'Short', read_minutes: 3, category: 'General', coauthors: [] };

it.each(['/api/posts?limit=5', '/api/posts/featured', '/api/posts/trending', '/api/posts/recommended'])('%s', async (url) => {
    const found = pick(await request(app).get(url));
    expect(found).toMatchObject(CARD);
    expect(found).not.toHaveProperty('content');
});

it('recommendations for a signed-in reader', async () => {
    expect(pick(await asAdmin('get', '/api/posts/recommended'))).toMatchObject(CARD);
});

it('the staff list', async () => {
    const found = pick(await asAdmin('get', '/api/admin/posts?limit=100'));
    expect(found).toMatchObject({ excerpt: 'Short', read_minutes: 3, is_featured: false });
    expect(found).not.toHaveProperty('content');
});

it('search still finds words that are only in the body', async () => {
    expect(pick(await request(app).get(`/api/posts?search=${SECRET}`))).toMatchObject(CARD);
});

it('the post itself has the body and the same reading time as its card', async () => {
    const res = await request(app).get(`/api/posts/id/${post.slug}`);
    expect(res.body.post.content).toContain(SECRET);
    expect(res.body.post.read_minutes).toBe(3);
    const staff = await asAdmin('get', `/api/admin/posts/${post.id}`);
    expect(staff.body.post.content).toContain(SECRET);
});
