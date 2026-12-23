/**
 * Run a callback inside a database transaction (MySQL + PostgreSQL).
 */
const pool = require('../config/database');
const { getDriver } = require('./db-dialect');

async function withTransaction(fn) {
    const conn = await pool.getConnection();
    const isPg = getDriver() === 'postgres';
    try {
        if (isPg) {
            await conn.query('BEGIN');
        } else {
            await conn.beginTransaction();
        }
        const result = await fn(conn);
        if (isPg) {
            await conn.query('COMMIT');
        } else {
            await conn.commit();
        }
        return result;
    } catch (err) {
        try {
            if (isPg) {
                await conn.query('ROLLBACK');
            } else {
                await conn.rollback();
            }
        } catch (_) { /* ignore */ }
        throw err;
    } finally {
        conn.release();
    }
}

module.exports = { withTransaction };
