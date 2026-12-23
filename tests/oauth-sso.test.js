const {
    sanitizeOAuthRelativeNext,
    coerceDisplayParts,
    pickVerifiedOAuthEmail,
    googleOAuthPrompt,
} = require('../lib/oauth-sso');

describe('oauth-sso helpers', () => {
    describe('sanitizeOAuthRelativeNext', () => {
        it('accepts safe relative paths', () => {
            expect(sanitizeOAuthRelativeNext('/contributor')).toBe('/contributor');
            expect(sanitizeOAuthRelativeNext('/blog?sort=recent')).toBe('/blog?sort=recent');
        });

        it('rejects absolute and protocol-relative URLs', () => {
            expect(sanitizeOAuthRelativeNext('https://evil.test')).toBe('');
            expect(sanitizeOAuthRelativeNext('//evil.test')).toBe('');
            expect(sanitizeOAuthRelativeNext('contributor')).toBe('');
            expect(sanitizeOAuthRelativeNext('/\\evil.test')).toBe('');
            expect(sanitizeOAuthRelativeNext('/path\\with\\slash')).toBe('');
        });

        it('rejects control characters and oversized values', () => {
            expect(sanitizeOAuthRelativeNext('/ok\nredirect')).toBe('');
            expect(sanitizeOAuthRelativeNext(`/${'a'.repeat(600)}`)).toBe('');
        });
    });

    describe('coerceDisplayParts', () => {
        it('splits displayName into first and last', () => {
            expect(coerceDisplayParts({ displayName: 'Ada Lovelace' })).toEqual({
                displayName: 'Ada Lovelace',
                firstName: 'Ada',
                lastName: 'Lovelace',
            });
        });

        it('falls back to username', () => {
            expect(coerceDisplayParts({ username: 'octocat' }).displayName).toBe('octocat');
        });

        it('strips HTML-ish characters from IdP names', () => {
            const parts = coerceDisplayParts({ displayName: '<script>Ada</script> Lovelace' });
            expect(parts.displayName).not.toMatch(/[<>]/);
            expect(parts.firstName).not.toMatch(/[<>]/);
        });
    });

    describe('pickVerifiedOAuthEmail', () => {
        it('requires verified Google email', () => {
            const ok = pickVerifiedOAuthEmail('google', {
                emails: [{ value: 'user@example.com' }],
                _json: { email_verified: true, picture: 'https://cdn.example/photo.jpg' },
            });
            expect(ok).toEqual({ ok: true, email: 'user@example.com', photoUrl: 'https://cdn.example/photo.jpg' });

            const bad = pickVerifiedOAuthEmail('google', {
                emails: [{ value: 'user@example.com' }],
                _json: { email_verified: false },
            });
            expect(bad).toEqual({ ok: false, code: 'oauth_unverified_email' });
        });

        it('requires primary verified GitHub email', () => {
            const ok = pickVerifiedOAuthEmail('github', {
                emails: [
                    { value: 'other@example.com', primary: false, verified: true },
                    { value: 'primary@example.com', primary: true, verified: true },
                ],
                _json: { avatar_url: 'https://avatars.example/u/1' },
            });
            expect(ok).toEqual({ ok: true, email: 'primary@example.com', photoUrl: 'https://avatars.example/u/1' });

            const bad = pickVerifiedOAuthEmail('github', {
                emails: [{ value: 'x@example.com', primary: true, verified: false }],
            });
            expect(bad).toEqual({ ok: false, code: 'oauth_unverified_email' });
        });
    });

    describe('googleOAuthPrompt', () => {
        const prev = process.env.GOOGLE_OAUTH_PROMPT;

        afterEach(() => {
            if (prev === undefined) delete process.env.GOOGLE_OAUTH_PROMPT;
            else process.env.GOOGLE_OAUTH_PROMPT = prev;
        });

        it('defaults to select_account', () => {
            delete process.env.GOOGLE_OAUTH_PROMPT;
            expect(googleOAuthPrompt()).toBe('select_account');
        });

        it('allows disabling prompt', () => {
            process.env.GOOGLE_OAUTH_PROMPT = 'none';
            expect(googleOAuthPrompt()).toBeUndefined();
        });
    });
});
