const express = require('express');
const request = require('supertest');

describe('session-store', () => {
    const saved = process.env.SESSION_SECRET;

    afterEach(() => {
        if (saved === undefined) delete process.env.SESSION_SECRET;
        else process.env.SESSION_SECRET = saved;
    });

    it('uses a SESSION_SECRET that is set after the module is required', async () => {
        delete process.env.SESSION_SECRET;
        let sessionMiddleware;
        jest.isolateModules(() => {
            ({ sessionMiddleware } = require('../lib/session-store'));
        });
        // server.js applies its development fallback only after requiring session-store.
        process.env.SESSION_SECRET = 'late-dev-fallback-secret-at-least-32-chars';

        const app = express();
        app.use(sessionMiddleware);
        app.get('/', (req, res) => {
            req.session.touched = true;
            res.send('ok');
        });

        const res = await request(app).get('/');
        expect(res.status).toBe(200);
        expect(res.text).toBe('ok');
    });
});
