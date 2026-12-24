/**
 * Strict numeric route ids.
 *
 * MySQL converts text to numbers leniently and so does parseInt, but not in the
 * same way: '26e9' is 26 to one and 26,000,000,000 to the other. A guard that
 * reads an id one way and a query that reads it the other act on two different
 * rows, so anything but plain digits is refused before a handler runs.
 */
const MAX_ID = 2147483647; // INT columns

/** @returns {number|null} the id, or null unless `value` is a positive integer in plain digits */
function parseId(value) {
    const text = typeof value === 'number' ? String(value) : value;
    if (typeof text !== 'string' || !/^[1-9]\d{0,9}$/.test(text)) return null;
    const id = Number(text);
    return id <= MAX_ID ? id : null;
}

/** @returns {number[]|null} unique ids, or null if any entry is not one */
function parseIdList(values) {
    if (!Array.isArray(values)) return null;
    const ids = values.map(parseId);
    return ids.includes(null) ? null : [...new Set(ids)];
}

/** Answer 400 on `router` whenever one of `names` is not a plain numeric id. */
function requireNumericParams(router, names) {
    for (const name of names) {
        router.param(name, (req, res, next, value) => {
            if (parseId(value) === null) return res.status(400).json({ message: 'Invalid id' });
            return next();
        });
    }
}

module.exports = { parseId, parseIdList, requireNumericParams };
