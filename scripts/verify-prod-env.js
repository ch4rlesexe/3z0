#!/usr/bin/env node
/**
 * Validate prod.env (or path in PROD_ENV_FILE) before deploy.
 * Does not print secret values.
 */
const path = require('path');
const fs = require('fs');

const envPath = process.env.PROD_ENV_FILE
    || path.join(__dirname, '..', 'prod.env');

if (!fs.existsSync(envPath)) {
    console.error('[verify-prod-env] Missing file:', envPath);
    process.exit(1);
}

require('dotenv').config({ path: envPath, override: true });

const { isRateLimitEnabled } = require('../lib/rate-limit');

const errors = [];
const warnings = [];

function req(name, test, hint) {
    const v = process.env[name];
    if (!test(v)) errors.push(`${name}: ${hint}`);
}

req('NODE_ENV', (v) => v === 'production', 'must be production');
req('JWT_SECRET', (v) => v && v.length >= 32, 'min 32 characters');
req('SESSION_SECRET', (v) => v && v.length >= 32, 'min 32 characters');
req('VIEW_SALT', (v) => v && v.trim().length >= 16 && v.trim() !== '3z0-view-dedup', 'unique salt, min 16 chars');
req('BASE_URL', (v) => v && /^https:\/\//i.test(v), 'must be https URL');
req('DB_DRIVER', (v) => v === 'postgres', 'production should use postgres');
req('REDIS_URL', (v) => !!String(v || '').trim(), 'required for shared sessions, rate limits, analytics queue');
req('RATE_LIMIT_ENABLED', () => isRateLimitEnabled(), 'must not be false');
req('SETUP_SECRET', (v) => v && v.length >= 16, 'required for setup wizard');
req('READINESS_TOKEN', (v) => v && v.length >= 16, 'recommended for /ready');

if (process.env.ALLOW_OPEN_SETUP === 'true') {
    errors.push('ALLOW_OPEN_SETUP: must not be true in production');
}
if (process.env.ENABLE_DEV_TOKEN_ROUTES === 'true') {
    errors.push('ENABLE_DEV_TOKEN_ROUTES: must not be true in production');
}
if (process.env.ENFORCE_HTTPS === 'true' && process.env.TRUST_PROXY !== 'true') {
    warnings.push('ENFORCE_HTTPS without TRUST_PROXY may redirect-loop behind a proxy');
}
if (!process.env.EMAIL_HOST || !process.env.EMAIL_USER) {
    warnings.push('EMAIL_HOST/EMAIL_USER unset — transactional email will be skipped');
}

async function pingRedis() {
    const { whenRedisReady } = require('../config/redis');
    const client = await whenRedisReady();
    if (!client) {
        errors.push('REDIS_URL: could not connect (is Redis running?)');
        return;
    }
    await client.ping();
}

async function pingDb() {
    const pool = require('../config/database');
    const [rows] = await pool.execute('SELECT 1 AS ok');
    if (!rows || !rows[0]) {
        errors.push('Database: SELECT 1 returned no row');
    }
}

async function main() {
    const staticOnly = process.argv.includes('--static-only')
        || process.env.VERIFY_PROD_STATIC_ONLY === '1';

    console.log('[verify-prod-env] Checking', envPath, staticOnly ? '(static only)' : '');

    for (const w of warnings) console.warn('[verify-prod-env] WARN:', w);
    if (errors.length) {
        for (const e of errors) console.error('[verify-prod-env] FAIL:', e);
        process.exit(1);
    }
    console.log('[verify-prod-env] Static env checks: OK');

    if (staticOnly) {
        console.log('[verify-prod-env] Skipping Redis/DB ping (use without --static-only on the VPS).');
        process.exit(0);
    }

    try {
        await pingRedis();
        console.log('[verify-prod-env] Redis: OK');
    } catch (e) {
        errors.push(`REDIS_URL: ${e.message || e}`);
    }

    try {
        await pingDb();
        console.log('[verify-prod-env] Database: OK');
    } catch (e) {
        errors.push(`Database: ${e.message || e}`);
    }

    try {
        const { closeRedis } = require('../config/redis');
        const { closeDatabase } = require('../config/database');
        await Promise.all([closeRedis(), closeDatabase()]);
    } catch (_) { /* ignore */ }

    if (errors.length) {
        for (const e of errors) console.error('[verify-prod-env] FAIL:', e);
        process.exit(1);
    }
    console.log('[verify-prod-env] All checks passed.');
    process.exit(0);
}

main().catch((err) => {
    console.error('[verify-prod-env]', err.message || err);
    process.exit(1);
});
