const { toListPosts, readMinutes } = require('../lib/post-list');

const delta = (text) => JSON.stringify({ ops: [{ insert: `${text}\n` }] });

describe('posts in lists', () => {
    it('leaves the body out and keeps everything else', () => {
        const [post] = toListPosts([{ id: 1, title: 'A', excerpt: 'Short', content: delta('Body'), author_username: 'ada' }]);
        expect(post).toEqual({ id: 1, title: 'A', excerpt: 'Short', author_username: 'ada', read_minutes: 1 });
    });

    it('counts the words of the text, not of the stored format', () => {
        const words = 'word '.repeat(460);
        expect(toListPosts([{ content: delta(words) }])[0].read_minutes).toBe(2);
        expect(toListPosts([{ content: `<p>${words}</p>` }])[0].read_minutes).toBe(2);
        expect(readMinutes('')).toBe(1);
    });

    it('makes an excerpt from the text when there is none', () => {
        expect(toListPosts([{ excerpt: null, content: delta('First line\nsecond line') }])[0].excerpt).toBe('First line second line');
        expect(toListPosts([{ excerpt: '', content: delta('x'.repeat(500)) }])[0].excerpt).toHaveLength(180);
    });

    it('copes with missing content and no rows', () => {
        expect(toListPosts([{ id: 2, content: null }])).toEqual([{ id: 2, excerpt: '', read_minutes: 1 }]);
        expect(toListPosts(undefined)).toEqual([]);
    });
});
