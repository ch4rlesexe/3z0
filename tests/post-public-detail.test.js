const { fetchRelatedPosts } = require('../lib/post-public-detail');

describe('fetchRelatedPosts', () => {
    it('returns empty array when post is missing', async () => {
        expect(await fetchRelatedPosts(null)).toEqual([]);
        expect(await fetchRelatedPosts({})).toEqual([]);
    });
});
