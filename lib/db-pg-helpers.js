/**
 * Pure helpers for the Postgres mysql2-compat shim (no pool / I/O).
 */

function appendReturningId(text) {
    const t = text.trim();
    if (!/^\s*insert\s+/i.test(t)) return text;
    if (/\breturning\b/i.test(t)) return text;
    // INSERT ... VALUES (...) and INSERT ... SELECT ... (e.g. setup admin
    // INSERT ... SELECT ... WHERE NOT EXISTS) both need RETURNING so insertId
    // is populated for mysql2-shaped callers.
    if (!/\bvalues\s*\(/i.test(t) && !/\bselect\b/i.test(t)) return text;
    // Some tables (e.g. join/vote tables) use composite keys and do not have
    // an `id` column. RETURNING * is safe across those schemas while still
    // allowing insertId extraction when `id` exists.
    return `${text.replace(/;\s*$/, '')} RETURNING *`;
}

function shouldAppendReturning(sql) {
    const trimmed = String(sql || '').trim();
    if (!/^\s*insert\s+/i.test(trimmed)) return false;
    if (/\breturning\b/i.test(trimmed)) return false;
    return /\bvalues\s*\(/i.test(trimmed) || /\bselect\b/i.test(trimmed);
}

/** True for statements that are safe to retry after a transient disconnect. */
function isIdempotentReadSql(sql) {
    const s = String(sql || '').trim();
    // Do not retry WITH — Postgres allows WITH … INSERT/UPDATE/DELETE.
    return /^\s*(select|show|explain)\b/i.test(s);
}

function buildDbSslConfig() {
    const mode = String(process.env.DB_SSL || '').trim().toLowerCase();
    if (!mode || mode === '0' || mode === 'false' || mode === 'off' || mode === 'disable') {
        return undefined;
    }
    const rejectUnauthorized = !(
        process.env.DB_SSL_REJECT_UNAUTHORIZED === '0'
        || String(process.env.DB_SSL_REJECT_UNAUTHORIZED || '').toLowerCase() === 'false'
    );
    const cfg = { rejectUnauthorized };
    if (process.env.DB_SSL_CA) cfg.ca = process.env.DB_SSL_CA;
    return cfg;
}

function shapePgInsertResult(pgResult) {
    const row0 = pgResult.rows && pgResult.rows[0];
    const id = row0 && row0.id != null ? Number(row0.id) : 0;
    return [{ insertId: id, affectedRows: pgResult.rowCount || 0 }];
}

/** mysql2-compatible [rows] / [{ affectedRows }] from a pg query result. */
function shapePgQueryResult(pgResult, sql) {
    const s = String(sql).trim();
    if (/^\s*insert\s+/i.test(s)) {
        return shapePgInsertResult(pgResult);
    }
    if (/^\s*(update|delete)\s+/i.test(s)) {
        return [{ affectedRows: pgResult.rowCount || 0, insertId: 0 }];
    }
    return [pgResult.rows];
}

module.exports = {
    appendReturningId,
    shouldAppendReturning,
    isIdempotentReadSql,
    buildDbSslConfig,
    shapePgInsertResult,
    shapePgQueryResult,
};
