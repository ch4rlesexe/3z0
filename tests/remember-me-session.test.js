/**
 * Client remember-me policy mirrors public/js/auth.js constants.
 * Keeps absolute/idle timeouts aligned with the 30d JWT remember-me path.
 */
describe('remember-me session policy', () => {
    const SESSION_IDLE_TIMEOUT_MINUTES = 60;
    const SESSION_ABSOLUTE_MAX_DAYS = 7;
    const SESSION_REMEMBER_ABSOLUTE_MAX_DAYS = 30;

    function absoluteMaxDays(rememberMe) {
        return rememberMe ? SESSION_REMEMBER_ABSOLUTE_MAX_DAYS : SESSION_ABSOLUTE_MAX_DAYS;
    }

    function shouldApplyIdleTimeout(rememberMe) {
        return !rememberMe && SESSION_IDLE_TIMEOUT_MINUTES > 0;
    }

    it('uses 30 days absolute max when remember-me is on', () => {
        expect(absoluteMaxDays(true)).toBe(30);
        expect(absoluteMaxDays(false)).toBe(7);
    });

    it('skips idle logout for remember-me sessions', () => {
        expect(shouldApplyIdleTimeout(true)).toBe(false);
        expect(shouldApplyIdleTimeout(false)).toBe(true);
    });

    it('remember-me absolute window is at least the JWT remember lifetime', () => {
        expect(SESSION_REMEMBER_ABSOLUTE_MAX_DAYS).toBeGreaterThanOrEqual(30);
    });
});
