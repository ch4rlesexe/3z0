const {
    parseSocialLinksField,
    resolveSocialLinkHref,
    normalizeSocialLinksForDisplay,
    sanitizeSocialLinksInput,
} = require('../lib/social-links');

describe('social-links', () => {
    describe('parseSocialLinksField', () => {
        it('parses JSON string', () => {
            expect(parseSocialLinksField('{"github":"octocat"}')).toEqual({ github: 'octocat' });
        });

        it('accepts object from Postgres JSONB', () => {
            expect(parseSocialLinksField({ github: 'octocat' })).toEqual({ github: 'octocat' });
        });
    });

    describe('resolveSocialLinkHref', () => {
        it('builds GitHub URL from handle', () => {
            expect(resolveSocialLinkHref('github', 'octocat')).toBe('https://github.com/octocat');
        });

        it('keeps full GitHub URL', () => {
            expect(resolveSocialLinkHref('github', 'https://github.com/octocat')).toBe('https://github.com/octocat');
        });

        it('strips @ from handles', () => {
            expect(resolveSocialLinkHref('twitter', '@octocat')).toBe('https://twitter.com/octocat');
        });
    });

    describe('sanitizeSocialLinksInput', () => {
        it('keeps every platform the account page offers', () => {
            const input = {
                twitch: 'someone', snapchat: 'someone', telegram: 'someone',
                whatsapp: '15551234567', spotify: 'someone', steam: 'someone',
                medium: 'someone', devto: 'someone', codepen: 'someone',
                stackoverflow: '12345', figma: 'someone',
            };
            const { clean, error } = sanitizeSocialLinksInput(input);
            expect(error).toBeNull();
            expect(clean).toMatchObject(input);
        });

        it('keeps valid custom links and drops empty list', () => {
            const kept = sanitizeSocialLinksInput({
                github: 'octocat',
                custom_links: [{ title: ' My site ', url: ' https://example.com ' }],
            });
            expect(kept.error).toBeNull();
            expect(kept.clean.custom_links).toEqual([{ title: 'My site', url: 'https://example.com' }]);
            expect(sanitizeSocialLinksInput({ custom_links: [] }).clean).toEqual({});
        });

        it('rejects non-http(s) custom link URLs', () => {
            const { clean, error } = sanitizeSocialLinksInput({
                custom_links: [{ title: 'x', url: 'javascript:alert(1)' }],
            });
            expect(clean).toBeNull();
            expect(error).toMatch(/http/);
        });

        it('filters unsafe stored custom links on display', () => {
            const out = normalizeSocialLinksForDisplay({
                custom_links: [
                    { title: 'ok', url: 'https://example.com' },
                    { title: 'bad', url: 'javascript:alert(1)' },
                ],
            });
            expect(out.custom_links).toEqual([{ title: 'ok', url: 'https://example.com' }]);
        });
    });

    describe('normalizeSocialLinksForDisplay', () => {
        it('normalizes handles and preserves location', () => {
            expect(normalizeSocialLinksForDisplay({
                github: 'myuser',
                location: 'Earth',
            })).toEqual({
                github: 'https://github.com/myuser',
                location: 'Earth',
            });
        });

        it('handles JSONB object input', () => {
            expect(normalizeSocialLinksForDisplay({
                github: 'https://github.com/charlie',
            })).toEqual({
                github: 'https://github.com/charlie',
            });
        });
    });
});
