const {
    ensureCsrfToken,
    csrfTokensMatch,
    csrfOrXrwOk,
} = require('../lib/csrf');

describe('csrf helpers', () => {
    it('creates a session token', () => {
        const req = { session: {} };
        const a = ensureCsrfToken(req);
        const b = ensureCsrfToken(req);
        expect(a).toBeTruthy();
        expect(a).toBe(b);
        expect(a.length).toBeGreaterThanOrEqual(32);
    });

    it('matches header against session token', () => {
        const req = { session: {}, headers: {} };
        const token = ensureCsrfToken(req);
        req.headers['x-csrf-token'] = token;
        expect(csrfTokensMatch(req)).toBe(true);
        req.headers['x-csrf-token'] = 'wrong';
        expect(csrfTokensMatch(req)).toBe(false);
    });

    it('accepts X-Requested-With as legacy fallback', () => {
        const req = {
            session: { csrfToken: 'abc' },
            headers: { 'x-requested-with': 'XMLHttpRequest' },
        };
        expect(csrfOrXrwOk(req)).toBe(true);
        req.headers['x-requested-with'] = 'nope';
        expect(csrfOrXrwOk(req)).toBe(false);
    });
});
