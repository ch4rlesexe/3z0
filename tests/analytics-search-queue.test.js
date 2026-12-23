jest.mock('../config/database', () => ({
    execute: jest.fn().mockResolvedValue([{ insertId: 1 }]),
}));

const pool = require('../config/database');
const { enqueueSearchQuery } = require('../lib/analytics-queue');

describe('enqueueSearchQuery', () => {
    beforeEach(() => {
        pool.execute.mockClear();
        process.env.REDIS_URL = '';
    });

    test('coerces clicked_result boolean to 0/1 for Postgres SMALLINT', async () => {
        await enqueueSearchQuery(['sess', null, 'hello', 3, false]);
        expect(pool.execute).toHaveBeenCalledWith(
            expect.stringContaining('search_queries'),
            ['sess', null, 'hello', 3, 0]
        );
    });

    test('coerces truthy clicked_result to 1', async () => {
        await enqueueSearchQuery(['sess', 1, 'q', 1, true]);
        expect(pool.execute).toHaveBeenCalledWith(
            expect.any(String),
            ['sess', 1, 'q', 1, 1]
        );
    });
});
