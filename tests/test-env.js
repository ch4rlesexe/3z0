/**
 * Runs before any test file loads (see jest.config.js setupFiles).
 * Production .env often has ENFORCE_HTTPS=true — supertest uses plain HTTP
 * and would get 302 on every request without these overrides.
 */
process.env.NODE_ENV = 'test';
process.env.ENFORCE_HTTPS = 'false';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = 'test-jwt-secret-32-chars-minimum!!';
}
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    process.env.SESSION_SECRET = 'test-session-secret-32-chars-min!!';
}

process.env.EMAIL_HOST = process.env.EMAIL_HOST || '';
process.env.EMAIL_USER = process.env.EMAIL_USER || '';
process.env.REDIS_URL = process.env.REDIS_URL || '';
process.env.TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';
