const {
    hashQuery,
    listCacheKey,
    detailCacheKey,
    commentsCacheKey,
    getOrLoad,
    bumpListVersion,
    getListVersion,
} = require('../lib/post-public-cache');

describe('post-public-cache', () => {
    test('hashQuery is stable for equivalent objects', () => {
        expect(hashQuery({ a: 1, b: 2 })).toBe(hashQuery({ b: 2, a: 1 }));
    });

    test('cache keys include version segments', () => {
        expect(listCacheKey('featured:6', 3)).toBe('posts:pub:v1:list:3:featured:6');
        expect(detailCacheKey(42, 7)).toBe('posts:pub:v1:detail:42:7');
        expect(commentsCacheKey(5, 2, 'newest', 10, 0)).toContain('posts:pub:v1:comments:5:2:newest:10:0');
    });

    test('getOrLoad stores and returns cached value in memory', async () => {
        let loads = 0;
        const key = `posts:pub:v1:test:${Date.now()}:${Math.random()}`;
        const first = await getOrLoad(key, 60, async () => {
            loads += 1;
            return { ok: true };
        });
        const second = await getOrLoad(key, 60, async () => {
            loads += 1;
            return { ok: false };
        });
        expect(first.hit).toBe(false);
        expect(second.hit).toBe(true);
        expect(second.value).toEqual({ ok: true });
        expect(loads).toBe(1);
    });

    test('bumpListVersion increments local version without Redis', async () => {
        const before = await getListVersion();
        await bumpListVersion();
        const after = await getListVersion();
        expect(after).toBeGreaterThanOrEqual(before + 1);
    });
});
