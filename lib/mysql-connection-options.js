/**
 * TLS / auth options shared by every mysql2 connection.
 *
 * MySQL 8 authenticates with caching_sha2_password. Without TLS, mysql2 needs
 * the server's RSA key, and since 3.20 it refuses to fetch that key over an
 * unencrypted connection unless allowPublicKeyRetrieval is set (anyone on the
 * network path could swap in their own key). Over loopback there is no network
 * path, so it is allowed there by default; remote servers should use DB_SSL or
 * opt in with DB_MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL=true.
 */
const { buildDbSslConfig } = require('./db-pg-helpers');

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function parseFlag(value) {
    const v = String(value == null ? '' : value).trim().toLowerCase();
    if (!v) return null;
    return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ ssl?: object, allowPublicKeyRetrieval?: boolean }}
 */
function mysqlConnectionOptions(env = process.env) {
    const ssl = buildDbSslConfig();
    if (ssl) return { ssl };
    const explicit = parseFlag(env.DB_MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL);
    const host = String(env.DB_HOST || 'localhost').trim().toLowerCase();
    const allow = explicit == null ? LOOPBACK_HOSTS.has(host) : explicit;
    return allow ? { allowPublicKeyRetrieval: true } : {};
}

module.exports = { mysqlConnectionOptions };
