const {
    getSetupComplete,
    setSetupComplete,
    isSetupInProgress,
    setSetupInProgress,
    isFirstRunSetupAssetRequest,
    createSetupGateMiddleware,
    buildSetupStatusPayload,
} = require('../lib/setup-state');

describe('setup-state', () => {
    const prevEnv = { ...process.env };

    afterEach(() => {
        setSetupComplete(null);
        setSetupInProgress(false);
        process.env.NODE_ENV = prevEnv.NODE_ENV;
        process.env.SETUP_SECRET = prevEnv.SETUP_SECRET;
        process.env.ALLOW_OPEN_SETUP = prevEnv.ALLOW_OPEN_SETUP;
    });

    it('tracks setup complete and in-progress flags', () => {
        expect(getSetupComplete()).toBeNull();
        setSetupComplete(false);
        expect(getSetupComplete()).toBe(false);
        setSetupComplete(true);
        expect(getSetupComplete()).toBe(true);
        setSetupInProgress(true);
        expect(isSetupInProgress()).toBe(true);
    });

    it('recognizes first-run asset paths', () => {
        expect(isFirstRunSetupAssetRequest({ path: '/setup' })).toBe(true);
        expect(isFirstRunSetupAssetRequest({ path: '/js/csrf.js' })).toBe(true);
        expect(isFirstRunSetupAssetRequest({ path: '/api/auth/login' })).toBe(false);
    });

    it('fails closed while probing for HTML navigations', () => {
        process.env.NODE_ENV = 'development';
        setSetupComplete(null);
        const mw = createSetupGateMiddleware();
        const req = { path: '/blog' };
        const res = {
            statusCode: 200,
            status(code) { this.statusCode = code; return this; },
            type() { return this; },
            send() { this.sent = true; return this; },
            json(body) { this.body = body; return this; },
            redirect() { this.redirected = true; return this; },
        };
        let nextCalled = false;
        mw(req, res, () => { nextCalled = true; });
        expect(nextCalled).toBe(false);
        expect(res.statusCode).toBe(503);
    });

    it('buildSetupStatusPayload reports ready when open setup is allowed', () => {
        process.env.NODE_ENV = 'development';
        process.env.SETUP_SECRET = '';
        process.env.ALLOW_OPEN_SETUP = 'true';
        setSetupComplete(false);
        const payload = buildSetupStatusPayload();
        expect(payload.setupComplete).toBe(false);
        expect(payload.setupPendingProbe).toBe(false);
        expect(payload.setupReady).toBe(true);
        expect(payload.setupSecretRequired).toBe(false);
        expect(payload.openSetupAllowed).toBe(true);
        expect(payload.hint).toBeTruthy();
    });

    it('buildSetupStatusPayload requires secret when configured', () => {
        process.env.NODE_ENV = 'development';
        process.env.SETUP_SECRET = 'abc123secretvalue';
        process.env.ALLOW_OPEN_SETUP = 'false';
        setSetupComplete(false);
        const payload = buildSetupStatusPayload();
        expect(payload.setupReady).toBe(true);
        expect(payload.setupSecretRequired).toBe(true);
        expect(payload.setupSecretConfigured).toBe(true);
        expect(payload.hint).toMatch(/SETUP_SECRET/i);
    });

    it('buildSetupStatusPayload is not ready without secret or open setup', () => {
        process.env.NODE_ENV = 'development';
        delete process.env.SETUP_SECRET;
        process.env.ALLOW_OPEN_SETUP = 'false';
        setSetupComplete(false);
        const payload = buildSetupStatusPayload();
        expect(payload.setupReady).toBe(false);
        expect(payload.hint).toMatch(/SETUP_SECRET|ALLOW_OPEN_SETUP/i);
    });
});
