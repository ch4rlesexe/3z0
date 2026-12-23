const speakeasy = require('speakeasy');
const { verifyAndConsumeTotp, _mem } = require('../lib/totp-consume');

describe('TOTP replay protection', () => {
    const secret = speakeasy.generateSecret({ length: 20 }).base32;
    const userId = 424242;

    beforeEach(() => {
        _mem.clear();
    });

    it('accepts a valid code once and rejects replay', async () => {
        const token = speakeasy.totp({ secret, encoding: 'base32' });
        expect(await verifyAndConsumeTotp({ secret, token, userId })).toBe(true);
        expect(await verifyAndConsumeTotp({ secret, token, userId })).toBe(false);
    });

    it('rejects garbage', async () => {
        expect(await verifyAndConsumeTotp({ secret, token: '000000', userId })).toBe(false);
    });
});
