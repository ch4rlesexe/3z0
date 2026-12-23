/**
 * Helpers for working with the comma-separated `posts.category` field and the
 * authoritative `post_categories` lookup table.
 *
 * Posts can belong to multiple categories; the value is stored as a
 * comma-separated string (e.g. "Technology,Design"). Custom categories typed by
 * an author are persisted into `post_categories` so they show up as real,
 * selectable categories everywhere (editor dropdowns, admin panel, blog filter).
 */

const MAX_CATEGORIES = 3;

/**
 * Split a raw category value into a clean, de-duplicated list of names.
 * Accepts a comma-separated string or an array. Caps at `max` entries.
 */
function splitCategories(raw, max = MAX_CATEGORIES) {
    let parts = [];
    if (Array.isArray(raw)) {
        parts = raw;
    } else if (typeof raw === 'string') {
        parts = raw.split(',');
    }
    const seen = new Set();
    const out = [];
    for (let part of parts) {
        const name = String(part || '').trim();
        if (!name) continue;
        if (name.toLowerCase() === 'other') continue; // UI sentinel, never a real category
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(name.slice(0, 100));
        if (out.length >= max) break;
    }
    return out;
}

/**
 * Normalize a raw category value into the canonical comma-separated string that
 * gets stored on the post (max `max` categories, de-duplicated, trimmed).
 */
function normalizeCategoryValue(raw, max = MAX_CATEGORIES) {
    return splitCategories(raw, max).join(',');
}

/**
 * Upsert each category name into `post_categories` so custom categories become
 * first-class, selectable categories. Best-effort: failures are swallowed so a
 * missing table or duplicate never blocks a post save.
 *
 * @param {object} pool - database pool with `.execute`
 * @param {string|string[]} raw - comma-separated string or array of names
 */
async function persistCategories(pool, raw) {
    const names = splitCategories(raw);
    for (const name of names) {
        try {
            // INSERT IGNORE is rewritten to ON CONFLICT DO NOTHING for Postgres
            // by the db-dialect layer.
            await pool.execute('INSERT IGNORE INTO post_categories (name) VALUES (?)', [name]);
        } catch (_) {
            /* table missing or duplicate — non-fatal */
        }
    }
    return names;
}

module.exports = { MAX_CATEGORIES, splitCategories, normalizeCategoryValue, persistCategories };
