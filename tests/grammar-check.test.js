const {
    prepareTextForCheck,
    normalizeLanguage,
    checkGrammar,
    DEFAULT_MAX_CHARS,
    resolveAllowedHosts,
} = require('../lib/grammar-check');
const { isPrivateOrReservedIp } = require('../lib/safe-fetch-url');

describe('grammar-check', () => {
    it('normalizes language codes', () => {
        expect(normalizeLanguage('en-US')).toBe('en-US');
        expect(normalizeLanguage('')).toBe('en-US');
        expect(normalizeLanguage('invalid code!')).toBe('en-US');
    });

    it('truncates long text for checking', () => {
        const longText = 'a'.repeat(DEFAULT_MAX_CHARS + 50);
        const prepared = prepareTextForCheck(longText, 100);
        expect(prepared.text.length).toBe(100);
        expect(prepared.truncated).toBe(true);
        expect(prepared.originalLength).toBe(DEFAULT_MAX_CHARS + 50);
    });

    it('returns empty payload for blank text', () => {
        const prepared = prepareTextForCheck('   \n  ');
        expect(prepared.text).toBe('');
        expect(prepared.truncated).toBe(false);
    });

    it('allowlists public LanguageTool hosts by default', () => {
        expect(resolveAllowedHosts()).toContain('api.languagetool.org');
    });

    it('rejects private SSRF targets', async () => {
        const prev = process.env.LANGUAGETOOL_API_URL;
        process.env.LANGUAGETOOL_API_URL = 'http://127.0.0.1:8081/v2/check';
        await expect(checkGrammar('hello world')).rejects.toThrow(/rejected|Private|allowlist|reserved/i);
        process.env.LANGUAGETOOL_API_URL = prev;
    });
});

describe('safe-fetch-url', () => {
    it('flags loopback and RFC1918 addresses', () => {
        expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
        expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
        expect(isPrivateOrReservedIp('192.168.1.1')).toBe(true);
        expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    });
});
