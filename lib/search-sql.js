/**
 * Case-insensitive LIKE helpers (work on MySQL and PostgreSQL).
 */
function ciLike(columnSql) {
    return `LOWER(${columnSql}) LIKE LOWER(?)`;
}

module.exports = { ciLike };
