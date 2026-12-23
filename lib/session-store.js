/**
 * Express session middleware with optional Redis store for multi-instance OAuth.
 */
const session = require('express-session');
const { isSecureCookie } = require('./cookie-secure');
const { whenRedisReady } = require('../config/redis');

const SESSION_COOKIE_MAX_AGE_MS = Number(process.env.SESSION_COOKIE_MAX_AGE_MS) || (24 * 60 * 60 * 1000);

/**
 * Built on first use, not at require time: server.js loads this module before it
 * applies the development SESSION_SECRET fallback.
 */
function baseOptions() {
    return {
        name: 'sid',
        secret: process.env.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        cookie: {
            secure: isSecureCookie(),
            httpOnly: true,
            sameSite: 'strict',
            maxAge: SESSION_COOKIE_MAX_AGE_MS,
        },
    };
}

let sessionMiddleware = null;
let initAttempted = false;
let initPromise = null;

function currentMiddleware() {
    if (!sessionMiddleware) sessionMiddleware = session(baseOptions());
    return sessionMiddleware;
}

async function initSessionStore() {
    if (initAttempted) return currentMiddleware();
    initAttempted = true;
    try {
        const redis = await whenRedisReady();
        if (!redis) return currentMiddleware();
        const { RedisStore } = require('connect-redis');
        const options = {
            ...baseOptions(),
            store: new RedisStore({ client: redis, prefix: 'sess:' }),
        };
        sessionMiddleware = session(options);
        if (process.env.NODE_ENV !== 'test') {
            console.log('Session store: Redis');
        }
    } catch (err) {
        console.warn('Session Redis store unavailable — using in-memory:', err.message || err);
    }
    return currentMiddleware();
}

function sessionMiddlewareWrapper(req, res, next) {
    if (process.env.NODE_ENV === 'test') {
        return currentMiddleware()(req, res, next);
    }
    if (!initAttempted) {
        if (!initPromise) {
            initPromise = initSessionStore().catch((err) => {
                console.warn('Session store init failed:', err.message || err);
            });
        }
        return initPromise.then(() => currentMiddleware()(req, res, next));
    }
    return currentMiddleware()(req, res, next);
}

module.exports = {
    initSessionStore,
    sessionMiddleware: sessionMiddlewareWrapper,
};
