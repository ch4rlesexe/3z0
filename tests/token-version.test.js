const { tokenVersionOk } = require('../lib/token-version');

describe('tokenVersionOk', () => {
    const originalEnv = process.env.NODE_ENV;

    afterEach(() => {
        process.env.NODE_ENV = originalEnv;
    });

    test('development allows missing token_version column', () => {
        process.env.NODE_ENV = 'development';
        expect(tokenVersionOk({ id: 1 }, { userId: 1, tv: 1 })).toBe(true);
    });

    test('development rejects tv mismatch when column present', () => {
        process.env.NODE_ENV = 'development';
        expect(tokenVersionOk({ id: 1, token_version: 2 }, { userId: 1, tv: 1 })).toBe(false);
    });

    test('production rejects missing tv claim', () => {
        process.env.NODE_ENV = 'production';
        expect(tokenVersionOk({ id: 1, token_version: 1 }, { userId: 1 })).toBe(false);
    });

    test('production rejects missing token_version on user row', () => {
        process.env.NODE_ENV = 'production';
        expect(tokenVersionOk({ id: 1 }, { userId: 1, tv: 0 })).toBe(false);
    });

    test('production accepts matching tv', () => {
        process.env.NODE_ENV = 'production';
        expect(tokenVersionOk({ id: 1, token_version: 3 }, { userId: 1, tv: 3 })).toBe(true);
    });
});
