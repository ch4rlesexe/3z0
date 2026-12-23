jest.mock('../config/database', () => ({
    execute: jest.fn().mockResolvedValue([{ affectedRows: 1 }]),
}));

const pool = require('../config/database');
const { applyPostPublishDelta } = require('../lib/profile-stats');

describe('applyPostPublishDelta', () => {
    beforeEach(() => {
        pool.execute.mockClear();
    });

    test('increments posts_count when publishing', async () => {
        await applyPostPublishDelta(42, 'draft', 'published');
        expect(pool.execute).toHaveBeenCalledWith(
            expect.stringContaining('posts_count'),
            expect.arrayContaining([1, 42])
        );
    });

    test('decrements posts_count when unpublishing', async () => {
        await applyPostPublishDelta(42, 'published', 'archived');
        expect(pool.execute).toHaveBeenCalledWith(
            expect.stringContaining('posts_count'),
            expect.arrayContaining([-1, 42])
        );
    });

    test('no-op when status unchanged for published', async () => {
        await applyPostPublishDelta(42, 'published', 'published');
        expect(pool.execute).not.toHaveBeenCalled();
    });
});
