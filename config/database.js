/**
 * Database connection: MySQL (mysql2) or PostgreSQL (pg), selected via DB_DRIVER.
 *
 * @module config/database
 */
require('dotenv').config();
const mysql = require('mysql2/promise');
const { getDriver, isPostgres, preparePostgresSql } = require('../lib/db-dialect');
const {
    appendReturningId,
    shouldAppendReturning,
    isIdempotentReadSql,
    buildDbSslConfig,
    shapePgQueryResult,
} = require('../lib/db-pg-helpers');
const { mysqlConnectionOptions } = require('../lib/mysql-connection-options');

function createMysqlPool() {
    return mysql.createPool({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || '3z0_blog',
        port: Number(process.env.DB_PORT) || 3306,
        waitForConnections: true,
        connectionLimit: Number(process.env.MYSQL_POOL_MAX)
            || (process.env.NODE_ENV === 'production' ? 25 : 15),
        queueLimit: Number(process.env.MYSQL_QUEUE_LIMIT) || 200,
        enableKeepAlive: true,
        keepAliveInitialDelay: 30000,
        ...mysqlConnectionOptions(),
    });
}

/** PostgreSQL errors where a fresh connection often succeeds (restart, admin kill, proxy drop). */
const PG_TRANSIENT_CODES = new Set(['57P01', '57P02', '57P03', '08006', '08003']);

function isTransientPgPoolError(err) {
    if (!err) return false;
    if (PG_TRANSIENT_CODES.has(err.code)) return true;
    if (err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT') return true;
    const msg = String(err.message || '');
    if (/connection terminated unexpectedly|connection terminated due to connection timeout|server closed the connection|broken pipe|ECONNRESET|timeout exceeded/i.test(msg)) {
        return true;
    }
    const cause = err.cause;
    if (cause && cause !== err) {
        const causeMsg = String(cause.message || '');
        if (/connection terminated|server closed the connection|timeout/i.test(causeMsg)) return true;
    }
    return false;
}

function createPgWrapper() {
    const { Pool } = require('pg');
    const port = Number(process.env.DB_PORT) || 5432;
    const ssl = buildDbSslConfig();
    const pgPool = new Pool({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'postgres',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'postgres',
        port,
        max: Number(process.env.PG_POOL_MAX) || (process.env.NODE_ENV === 'production' ? 25 : 15),
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10000,
        ...(ssl ? { ssl } : {}),
    });

    // Idle pool clients can receive FATAL errors (e.g. 57P01 admin shutdown, proxy kill).
    // Without a listener, pg emits 'error' on the Pool and Node exits as unhandledException.
    pgPool.on('error', (err) => {
        console.warn('PostgreSQL pool client error (connection will be replaced):', err && err.message ? err.message : err);
    });

    async function run(sql, params = [], attempt = 0) {
        const prepared = preparePostgresSql(sql);
        const finalSql = shouldAppendReturning(prepared) ? appendReturningId(prepared) : prepared;
        const maxAttempts = 3;
        try {
            return await pgPool.query(finalSql, params);
        } catch (err) {
            // Only retry reads — a dropped connection after COMMIT would otherwise
            // double-apply INSERT/UPDATE (e.g. counters, setup INSERT).
            if (attempt < maxAttempts - 1 && isTransientPgPoolError(err) && isIdempotentReadSql(sql)) {
                await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
                return run(sql, params, attempt + 1);
            }
            throw err;
        }
    }

    async function execOnClient(client, sql, params = []) {
        const prepared = preparePostgresSql(sql);
        const finalSql = shouldAppendReturning(prepared) ? appendReturningId(prepared) : prepared;
        const r = await client.query(finalSql, params);
        return shapePgQueryResult(r, sql);
    }

    const api = {
        query: async (sql, params = []) => {
            const r = await run(sql, params);
            return shapePgQueryResult(r, sql);
        },
        execute: async (sql, params = []) => api.query(sql, params),
        getConnection: async () => {
            const client = await pgPool.connect();
            const exec = (sql, p) => execOnClient(client, sql, p);
            return {
                release: () => client.release(),
                query: exec,
                execute: exec,
                beginTransaction: async () => { await client.query('BEGIN'); },
                commit: async () => { await client.query('COMMIT'); },
                rollback: async () => { await client.query('ROLLBACK'); },
            };
        },
        end: async () => pgPool.end(),
    };

    const quiet = process.env.NODE_ENV === 'test';
    pgPool
        .query('SELECT 1')
        .then(() => {
            if (!quiet) console.log('Database connected successfully (PostgreSQL)');
        })
        .catch((err) => {
            if (!quiet) console.error('Database connection failed:', err);
        });

    return api;
}

// Survive jest.resetModules() so orphaned Pool/createPool clients cannot exhaust the server.
const POOL_KEY = '__3z0_shared_db_pool';
const CLOSED_KEY = '__3z0_shared_db_pool_closed';
const g = globalThis;

let pool = g[POOL_KEY];
if (!pool) {
    if (isPostgres()) {
        pool = createPgWrapper();
    } else {
        pool = createMysqlPool();
        const quiet = process.env.NODE_ENV === 'test';
        pool
            .getConnection()
            .then((connection) => {
                if (!quiet) console.log('Database connected successfully (MySQL)');
                connection.release();
            })
            .catch((err) => {
                if (!quiet) console.error('Database connection failed:', err);
            });
    }
    g[POOL_KEY] = pool;
    g[CLOSED_KEY] = false;
}

module.exports = pool;
module.exports.getDbDriver = getDriver;
module.exports.isTransientPgPoolError = isTransientPgPoolError;
module.exports.appendReturningId = appendReturningId;
module.exports.shouldAppendReturning = shouldAppendReturning;
module.exports.isIdempotentReadSql = isIdempotentReadSql;
module.exports.buildDbSslConfig = buildDbSslConfig;
module.exports.closeDatabase = async () => {
    if (g[CLOSED_KEY]) return;
    g[CLOSED_KEY] = true;
    try {
        if (pool && typeof pool.end === 'function') {
            await pool.end();
        }
    } catch (_) {
        // Best-effort shutdown for tests/process exit.
    } finally {
        delete g[POOL_KEY];
    }
};
