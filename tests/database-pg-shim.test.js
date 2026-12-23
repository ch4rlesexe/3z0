const {
    appendReturningId,
    shouldAppendReturning,
    isIdempotentReadSql,
    buildDbSslConfig,
} = require('../lib/db-pg-helpers');

describe('Postgres INSERT RETURNING shim', () => {
    it('appends RETURNING for INSERT ... VALUES', () => {
        const sql = 'INSERT INTO users (username) VALUES (?)';
        expect(shouldAppendReturning(sql)).toBe(true);
        expect(appendReturningId(sql)).toMatch(/RETURNING \*$/i);
    });

    it('appends RETURNING for INSERT ... SELECT ... WHERE NOT EXISTS (setup admin)', () => {
        const sql = `INSERT INTO users (username, email, password, first_name, last_name, display_name, bio, is_admin, is_verified, email_verified)
             SELECT ?, ?, ?, 'Admin', 'User', ?, 'Platform administrator.', TRUE, TRUE, TRUE
             WHERE NOT EXISTS (SELECT 1 FROM users WHERE is_admin = TRUE)`;
        expect(shouldAppendReturning(sql)).toBe(true);
        expect(appendReturningId(sql)).toMatch(/RETURNING \*$/i);
    });

    it('does not double-append RETURNING', () => {
        const sql = 'INSERT INTO users (username) VALUES (?) RETURNING id';
        expect(shouldAppendReturning(sql)).toBe(false);
        expect(appendReturningId(sql)).toBe(sql);
    });
});

describe('Postgres retry safety', () => {
    it('treats SELECT as idempotent and INSERT/UPDATE as not', () => {
        expect(isIdempotentReadSql('SELECT 1')).toBe(true);
        expect(isIdempotentReadSql('INSERT INTO t VALUES (1)')).toBe(false);
        expect(isIdempotentReadSql('UPDATE t SET x = 1')).toBe(false);
        expect(isIdempotentReadSql('WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x')).toBe(false);
    });
});

describe('DB SSL config', () => {
    const prev = { ...process.env };

    afterEach(() => {
        for (const k of ['DB_SSL', 'DB_SSL_REJECT_UNAUTHORIZED', 'DB_SSL_CA']) {
            if (prev[k] === undefined) delete process.env[k];
            else process.env[k] = prev[k];
        }
    });

    it('is off by default', () => {
        delete process.env.DB_SSL;
        expect(buildDbSslConfig()).toBeUndefined();
    });

    it('enables ssl when DB_SSL=true', () => {
        process.env.DB_SSL = 'true';
        expect(buildDbSslConfig()).toEqual({ rejectUnauthorized: true });
    });
});
