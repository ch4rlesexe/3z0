/**
 * Cross-process lock for first-run POST /api/setup (MySQL GET_LOCK / Postgres advisory).
 */
const pool = require('../config/database');
const { getDriver } = require('./db-dialect');

const SETUP_ADVISORY_KEY = 893401;
const MYSQL_LOCK_NAME = '3z0_first_setup';

async function tryAcquireSetupLock() {
    const driver = getDriver();
    try {
        if (driver === 'postgres') {
            const [rows] = await pool.execute('SELECT pg_try_advisory_lock(?) AS acquired', [SETUP_ADVISORY_KEY]);
            const val = rows[0] && (rows[0].acquired ?? rows[0].pg_try_advisory_lock);
            return val === true || val === 't';
        }
        const [rows] = await pool.execute('SELECT GET_LOCK(?, 120) AS acquired', [MYSQL_LOCK_NAME]);
        return Number(rows[0] && rows[0].acquired) === 1;
    } catch (err) {
        console.error('Setup lock unavailable (failing closed):', err.message);
        return false;
    }
}

async function releaseSetupLock() {
    const driver = getDriver();
    try {
        if (driver === 'postgres') {
            await pool.execute('SELECT pg_advisory_unlock(?)', [SETUP_ADVISORY_KEY]);
        } else {
            await pool.execute('SELECT RELEASE_LOCK(?)', [MYSQL_LOCK_NAME]);
        }
    } catch (_) { /* ignore */ }
}

module.exports = { tryAcquireSetupLock, releaseSetupLock };
