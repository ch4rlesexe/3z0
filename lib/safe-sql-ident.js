/**
 * Validates identifiers used in raw SQL fragments (e.g. CREATE DATABASE).
 * Prevents SQL injection when names come from environment variables.
 */
function assertSafeDatabaseIdentifier(name, fallback = '3z0_blog') {
    const raw = String(name == null || name === '' ? fallback : name).trim();
    if (!/^[a-zA-Z0-9_]{1,64}$/.test(raw)) {
        throw new Error(
            `Invalid database name "${String(name).slice(0, 80)}". Use only letters, numbers, and underscores (max 64).`
        );
    }
    return raw;
}

module.exports = { assertSafeDatabaseIdentifier };
