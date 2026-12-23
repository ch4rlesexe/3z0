/**
 * Database driver selection (MySQL vs PostgreSQL) and lightweight SQL
 * rewriting so existing `?` placeholders and common MySQL idioms work on pg.
 */
require('dotenv').config();

function normalizeDriver(raw) {
    const v = String(raw || process.env.DB_DRIVER || 'mysql')
        .trim()
        .toLowerCase();
    if (v === 'postgres' || v === 'postgresql' || v === 'pg') return 'postgres';
    if (v === 'mysql' || v === 'mariadb') return 'mysql';
    throw new Error(`Unsupported DB_DRIVER "${raw || process.env.DB_DRIVER}". Use mysql or postgres.`);
}

function getDriver() {
    return normalizeDriver(process.env.DB_DRIVER);
}

function isPostgres() {
    return getDriver() === 'postgres';
}

function isDuplicateKeyError(err) {
    if (!err) return false;
    return err.code === 'ER_DUP_ENTRY' || err.code === '23505';
}

/**
 * Rewrite common MySQL-only syntax to PostgreSQL. Caller still runs
 * `?` → `$n` conversion afterward. Keep patterns conservative.
 */
function rewriteSqlForPostgres(sql) {
    let s = sql;

    s = s.replace(/`([a-zA-Z_][a-zA-Z0-9_]*)`/g, '"$1"');

    s = s.replace(
        /DATE_SUB\s*\(\s*NOW\s*\(\s*\)\s*,\s*INTERVAL\s+\?\s+DAY\s*\)/gi,
        '(CURRENT_TIMESTAMP - (?::integer * INTERVAL \'1 day\'))'
    );
    s = s.replace(
        /DATE_SUB\s*\(\s*NOW\s*\(\s*\)\s*,\s*INTERVAL\s+1\s+DAY\s*\)/gi,
        "(CURRENT_TIMESTAMP - INTERVAL '1 day')"
    );
    s = s.replace(
        /DATE_SUB\s*\(\s*NOW\s*\(\s*\)\s*,\s*INTERVAL\s+([0-9]+)\s+DAY\s*\)/gi,
        "CURRENT_TIMESTAMP - INTERVAL '$1 day'"
    );
    s = s.replace(/CURDATE\s*\(\s*\)/gi, 'CURRENT_DATE');

    s = s.replace(/NOW\s*\(\s*\)\s*-\s*INTERVAL\s+24\s+HOUR/gi, "NOW() - INTERVAL '24 hours'");
    s = s.replace(/NOW\s*\(\s*\)\s*-\s*INTERVAL\s+25\s+HOUR/gi, "NOW() - INTERVAL '25 hours'");

    s = s.replace(
        /\sON\s+DUPLICATE\s+KEY\s+UPDATE\s+value\s*=\s*VALUES\s*\(\s*value\s*\)/gi,
        ' ON CONFLICT ("key") DO UPDATE SET value = EXCLUDED.value'
    );

    s = s.replace(
        /IF\s*\(\s*\?\s+IS\s+NOT\s+NULL\s*,\s*NOW\s*\(\s*\)\s*,\s*NULL\s*\)/gi,
        'CASE WHEN ? IS NOT NULL THEN NOW() ELSE NULL END'
    );

    // MySQL date/time helpers
    s = s.replace(/DAYOFWEEK\s*\(/gi, 'EXTRACT(DOW FROM ');
    s = s.replace(/HOUR\s*\(/gi, 'EXTRACT(HOUR FROM ');
    s = s.replace(
        /TIMESTAMPDIFF\s*\(\s*SECOND\s*,\s*start_time\s*,\s*NOW\s*\(\s*\)\s*\)/gi,
        'GREATEST(0, CAST(EXTRACT(EPOCH FROM (NOW() - start_time)) AS INT))'
    );
    s = s.replace(
        /TIMESTAMPDIFF\s*\(\s*MINUTE\s*,\s*start_time\s*,\s*COALESCE\s*\(\s*end_time\s*,\s*NOW\s*\(\s*\)\s*\)\s*\)/gi,
        'EXTRACT(EPOCH FROM (COALESCE(end_time, NOW()) - start_time)) / 60'
    );
    s = s.replace(/JSON_OBJECT\s*\(/gi, 'jsonb_build_object(');

    s = s.replace(
        /GROUP_CONCAT\s*\(\s*r\.name\s*\)\s+as\s+roles/gi,
        "STRING_AGG(r.name::text, ',') as roles"
    );

    s = s.replace(
        /INSERT\s+IGNORE\s+INTO\s+post_categories\s*\(\s*name\s*\)\s+VALUES\s*\(\s*\?\s*\)/gi,
        'INSERT INTO post_categories (name) VALUES (?) ON CONFLICT (name) DO NOTHING'
    );

    s = s.replace(
        /INSERT\s+IGNORE\s+INTO\s+user_roles\s*\(\s*user_id\s*,\s*role_id\s*,\s*assigned_by\s*\)\s+SELECT\s+\?\s*,\s*r\.id\s*,\s*\?\s+FROM\s+roles\s+r\s+WHERE\s+r\.name\s*=\s*'admin'/gis,
        `INSERT INTO user_roles (user_id, role_id, assigned_by)
             SELECT ?, r.id, ? FROM roles r WHERE r.name = 'admin'
             ON CONFLICT (user_id, role_id) DO NOTHING`
    );

    s = s.replace(
        /INSERT\s+IGNORE\s+INTO\s+user_roles\s*\(\s*user_id\s*,\s*role_id\s*\)\s+SELECT\s+u\.id\s*,\s*r\.id\s+FROM\s+users\s+u\s*,\s*roles\s+r\s+WHERE\s+u\.username\s*=\s*'admin'\s+AND\s+r\.name\s*=\s*'admin'/gis,
        `INSERT INTO user_roles (user_id, role_id)
            SELECT u.id, r.id FROM users u, roles r
            WHERE u.username = 'admin' AND r.name = 'admin'
            ON CONFLICT (user_id, role_id) DO NOTHING`
    );

    return s;
}

/**
 * Convert MySQL-style `?` placeholders to PostgreSQL $1..$n.
 * Respects ', ", and ` string boundaries (no ? substitution inside).
 */
function convertQuestionMarks(sql) {
    let out = '';
    let i = 0;
    let n = 1;
    let quote = null;
    while (i < sql.length) {
        const c = sql[i];
        const prev = i > 0 ? sql[i - 1] : '';
        if (quote) {
            out += c;
            if (c === quote && prev !== '\\') {
                quote = null;
            }
            i += 1;
            continue;
        }
        if ((c === "'" || c === '"' || c === '`') && prev !== '\\') {
            quote = c;
            out += c;
            i += 1;
            continue;
        }
        if (c === '?' && sql[i + 1] === '?') {
            out += '??';
            i += 2;
            continue;
        }
        if (c === '?') {
            out += `$${n}`;
            n += 1;
            i += 1;
            continue;
        }
        out += c;
        i += 1;
    }
    return { text: out, nextIndex: n };
}

function isIdentChar(ch) {
    return ch && /[0-9A-Za-z_]/.test(ch);
}

/**
 * MySQL uses TINYINT/BOOLEAN with 0/1; app SQL often uses TRUE/FALSE.
 * Postgres SMALLINT columns need numeric literals — replace keywords outside quotes.
 */
function replaceBooleanLiteralsForPg(sql) {
    let out = '';
    let i = 0;
    let quote = null;
    while (i < sql.length) {
        const c = sql[i];
        const prev = i > 0 ? sql[i - 1] : '';
        if (quote) {
            out += c;
            if (c === quote && prev !== '\\') {
                quote = null;
            }
            i += 1;
            continue;
        }
        if ((c === "'" || c === '"' || c === '`') && prev !== '\\') {
            quote = c;
            out += c;
            i += 1;
            continue;
        }
        const rest = sql.slice(i);
        if (rest.startsWith('TRUE') && !isIdentChar(sql[i - 1]) && !isIdentChar(sql[i + 4])) {
            out += '1';
            i += 4;
            continue;
        }
        if (rest.startsWith('FALSE') && !isIdentChar(sql[i - 1]) && !isIdentChar(sql[i + 5])) {
            out += '0';
            i += 5;
            continue;
        }
        out += c;
        i += 1;
    }
    return out;
}

function preparePostgresSql(sql) {
    let s = rewriteSqlForPostgres(sql);
    s = replaceBooleanLiteralsForPg(s);
    const { text } = convertQuestionMarks(s);
    return text;
}

module.exports = {
    normalizeDriver,
    getDriver,
    isPostgres,
    isDuplicateKeyError,
    rewriteSqlForPostgres,
    convertQuestionMarks,
    preparePostgresSql,
};
