/**
 * Ensures JWT + session cookies share one Secure policy (SESSION_COOKIE_SECURE + NODE_ENV).
 * Reload only cookie-secure — jest.resetModules() would orphan the shared DB pool.
 */
describe('lib/cookie-secure', () => {
    const saved = { ...process.env };
    const cookieSecurePath = require.resolve('../lib/cookie-secure');

    afterEach(() => {
        process.env.NODE_ENV = saved.NODE_ENV;
        process.env.SESSION_COOKIE_SECURE = saved.SESSION_COOKIE_SECURE;
        delete require.cache[cookieSecurePath];
    });

    function load() {
        delete require.cache[cookieSecurePath];
        return require('../lib/cookie-secure');
    }

    test('SESSION_COOKIE_SECURE=true forces Secure', () => {
        process.env.SESSION_COOKIE_SECURE = 'true';
        process.env.NODE_ENV = 'development';
        expect(load().isSecureCookie()).toBe(true);
    });

    test('SESSION_COOKIE_SECURE=false disables Secure even in production', () => {
        process.env.SESSION_COOKIE_SECURE = 'false';
        process.env.NODE_ENV = 'production';
        expect(load().isSecureCookie()).toBe(false);
    });

    test('unset + production defaults to Secure', () => {
        delete process.env.SESSION_COOKIE_SECURE;
        process.env.NODE_ENV = 'production';
        expect(load().isSecureCookie()).toBe(true);
    });

    test('unset + development is not Secure', () => {
        delete process.env.SESSION_COOKIE_SECURE;
        process.env.NODE_ENV = 'development';
        expect(load().isSecureCookie()).toBe(false);
    });
});
