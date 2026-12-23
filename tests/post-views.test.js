/**
 * Post view counting — especially the Postgres INSERT result shape.
 */
jest.mock('../config/database', () => ({
    execute: jest.fn(),
}));

jest.mock('../lib/db-dialect', () => ({
    getDriver: jest.fn(() => 'postgres'),
    isDuplicateKeyError: jest.fn(() => false),
}));

const pool = require('../config/database');
const { getDriver } = require('../lib/db-dialect');
const { recordPostViewIfNew, insertCountedAsNew } = require('../lib/post-views');

describe('insertCountedAsNew', () => {
    it('treats affectedRows === 1 as a new counted view', () => {
        expect(insertCountedAsNew({ affectedRows: 1, insertId: 9 })).toBe(true);
    });

    it('treats duplicate / no-op inserts as not counted', () => {
        expect(insertCountedAsNew({ affectedRows: 0, insertId: 0 })).toBe(false);
        expect(insertCountedAsNew({ affectedRows: 2, insertId: 9 })).toBe(false);
        expect(insertCountedAsNew(null)).toBe(false);
    });
});

describe('recordPostViewIfNew (postgres)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getDriver.mockReturnValue('postgres');
    });

    it('increments view_count when the dedup insert reports affectedRows 1', async () => {
        pool.execute
            .mockResolvedValueOnce([{ insertId: 12, affectedRows: 1 }])
            .mockResolvedValueOnce([{ affectedRows: 1 }])
            .mockResolvedValueOnce([[{ view_count: 4 }]]);

        const count = await recordPostViewIfNew('abc123', 7);

        expect(count).toBe(4);
        expect(pool.execute).toHaveBeenCalledTimes(3);
        expect(String(pool.execute.mock.calls[0][0])).toMatch(/ON CONFLICT \(post_id, ip_hash, view_date\) DO NOTHING/i);
        expect(String(pool.execute.mock.calls[1][0])).toMatch(/view_count = view_count \+ 1/i);
        expect(pool.execute.mock.calls[1][1]).toEqual([7]);
    });

    it('does not increment when the same viewer already counted today', async () => {
        pool.execute
            .mockResolvedValueOnce([{ insertId: 0, affectedRows: 0 }])
            .mockResolvedValueOnce([[{ view_count: 3 }]]);

        const count = await recordPostViewIfNew('abc123', 7);

        expect(count).toBe(3);
        expect(pool.execute).toHaveBeenCalledTimes(2);
        expect(String(pool.execute.mock.calls[0][0])).not.toMatch(/view_count = view_count \+ 1/i);
    });

    it('does not treat a shaped insert header as a RETURNING row array', async () => {
        // Regression: older code did Array.isArray(rows) && rows.length > 0 against
        // { insertId, affectedRows }, which is never an array — views never counted.
        pool.execute
            .mockResolvedValueOnce([{ insertId: 99, affectedRows: 1 }])
            .mockResolvedValueOnce([{ affectedRows: 1 }])
            .mockResolvedValueOnce([[{ view_count: 1 }]]);

        const count = await recordPostViewIfNew('viewer', 1);
        expect(count).toBe(1);
        expect(pool.execute.mock.calls.some((c) => /view_count = view_count \+ 1/i.test(String(c[0])))).toBe(true);
    });
});

describe('recordPostViewIfNew (mysql)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getDriver.mockReturnValue('mysql');
    });

    it('increments on affectedRows === 1', async () => {
        pool.execute
            .mockResolvedValueOnce([{ insertId: 3, affectedRows: 1 }])
            .mockResolvedValueOnce([{ affectedRows: 1 }])
            .mockResolvedValueOnce([[{ view_count: 2 }]]);

        const count = await recordPostViewIfNew('abc', 5);
        expect(count).toBe(2);
        expect(String(pool.execute.mock.calls[0][0])).toMatch(/ON DUPLICATE KEY UPDATE/i);
    });
});