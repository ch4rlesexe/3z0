const { mysqlConnectionOptions } = require('../lib/mysql-connection-options');

describe('mysqlConnectionOptions', () => {
    const saved = process.env.DB_SSL;
    afterEach(() => {
        if (saved === undefined) delete process.env.DB_SSL;
        else process.env.DB_SSL = saved;
    });

    beforeEach(() => {
        delete process.env.DB_SSL;
    });

    test.each(['localhost', '127.0.0.1', '::1', undefined])('allows public key retrieval over loopback (%s)', (host) => {
        expect(mysqlConnectionOptions({ DB_HOST: host })).toEqual({ allowPublicKeyRetrieval: true });
    });

    test('does not allow it for a remote host without TLS by default', () => {
        expect(mysqlConnectionOptions({ DB_HOST: 'db.example.com' })).toEqual({});
    });

    test('explicit opt-in and opt-out win over the host check', () => {
        expect(mysqlConnectionOptions({ DB_HOST: 'db', DB_MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true' })).toEqual({ allowPublicKeyRetrieval: true });
        expect(mysqlConnectionOptions({ DB_HOST: 'localhost', DB_MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: 'false' })).toEqual({});
    });

    test('uses TLS instead when DB_SSL is set', () => {
        process.env.DB_SSL = 'true';
        expect(mysqlConnectionOptions({ DB_HOST: 'localhost' })).toEqual({ ssl: { rejectUnauthorized: true } });
    });
});
