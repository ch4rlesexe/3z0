const {
    getSetupComplete,
    setSetupComplete,
    isSetupInProgress,
    setSetupInProgress,
    isFirstRunSetupAssetRequest,
    createSetupGateMiddleware,
    probeSetupState,
    startingUpHtml,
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
        expect(isFirstRunSetupAssetRequest({ path: '/app-shell/assets/index.js' })).toBe(true);
        expect(isFirstRunSetupAssetRequest({ path: '/api/auth/login' })).toBe(false);
    });

    describe('probeSetupState', () => {
        const fast = { baseDelayMs: 1, maxDelayMs: 2 };
        beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
        afterEach(() => jest.restoreAllMocks());

        it('keeps asking while the database is down instead of offering setup', async () => {
            const seen = [];
            const probe = jest.fn(async () => {
                seen.push(getSetupComplete());
                if (probe.mock.calls.length < 4) throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' });
                return true;
            });
            await probeSetupState(probe, fast);
            expect(probe).toHaveBeenCalledTimes(4);
            expect(seen).toEqual([null, null, null, null]);
            expect(getSetupComplete()).toBe(true);
        });

        it.each(['ER_NO_SUCH_TABLE', '42P01'])('offers setup when the tables are missing (%s)', async (code) => {
            await probeSetupState(async () => { throw Object.assign(new Error('no table'), { code }); }, fast);
            expect(getSetupComplete()).toBe(false);
        });

        it('does not overwrite a setup that finished meanwhile', async () => {
            await probeSetupState(async () => { setSetupComplete(true); return false; }, fast);
            expect(getSetupComplete()).toBe(true);
        });
    });

    it('reloads the starting page without an inline script', () => {
        expect(startingUpHtml()).toContain('http-equiv="refresh"');
        expect(startingUpHtml()).not.toContain('<script');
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
