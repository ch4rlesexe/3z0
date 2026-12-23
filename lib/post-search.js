/**
 * Post search: FULLTEXT (MySQL / Postgres) with LIKE fallback.
 */
const { getDriver } = require('./db-dialect');
const { ciLike } = require('./search-sql');

let fulltextCache = { value: null, checkedAt: 0 };
const FULLTEXT_CACHE_MS = Number(process.env.POST_SEARCH_FT_CACHE_MS || 10 * 60 * 1000);

async function detectFulltext(pool) {
    if (process.env.POST_SEARCH_FULLTEXT === '0') return false;
    if (process.env.POST_SEARCH_FULLTEXT === '1') return true;

    const now = Date.now();
    if (fulltextCache.value !== null && now - fulltextCache.checkedAt < FULLTEXT_CACHE_MS) {
        return fulltextCache.value;
    }

    const driver = getDriver();
    let available = false;
    try {
        if (driver === 'mysql') {
            await pool.execute(
                `SELECT 1 FROM posts WHERE MATCH(title, content, excerpt) AGAINST('test' IN NATURAL LANGUAGE MODE) LIMIT 1`
            );
            available = true;
        } else if (driver === 'postgres') {
            await pool.execute(
                `SELECT 1 FROM posts p WHERE to_tsvector('english',
                    coalesce(p.title,'') || ' ' || coalesce(p.excerpt,'') || ' ' || coalesce(p.content,'')
                ) @@ plainto_tsquery('english', 'test') LIMIT 1`
            );
            available = true;
        }
    } catch (_) {
        available = false;
    }

    fulltextCache = { value: available, checkedAt: now };
    return available;
}

/**
 * @returns {{ clause: string, params: any[], useFulltext: boolean, rankExpr?: string }}
 */
async function buildPostSearchFilter(pool, search, { tagSearchExpr }) {
    if (!search || !String(search).trim()) {
        return { clause: '', params: [], useFulltext: false };
    }
    const term = String(search).trim().slice(0, 120);
    const useFt = await detectFulltext(pool);
    const driver = getDriver();

    if (useFt && driver === 'mysql') {
        return {
            clause: `AND MATCH(p.title, p.content, p.excerpt) AGAINST(? IN NATURAL LANGUAGE MODE)`,
            params: [term],
            useFulltext: true,
            rankExpr: 'MATCH(p.title, p.content, p.excerpt) AGAINST(? IN NATURAL LANGUAGE MODE)',
        };
    }
    if (useFt && driver === 'postgres') {
        const vec = `to_tsvector('english', coalesce(p.title,'') || ' ' || coalesce(p.excerpt,'') || ' ' || coalesce(p.content,''))`;
        return {
            clause: `AND ${vec} @@ plainto_tsquery('english', ?)`,
            params: [term],
            useFulltext: true,
            rankExpr: `ts_rank(${vec}, plainto_tsquery('english', ?))`,
        };
    }

    const searchTerm = `%${term}%`;
    return {
        clause: `
            AND (
                ${ciLike('p.title')}
                OR ${ciLike('p.content')}
                OR ${ciLike('p.excerpt')}
                OR ${ciLike('p.category')}
                OR LOWER(${tagSearchExpr}) LIKE LOWER(?)
                OR ${ciLike('u.username')}
                OR ${ciLike('u.display_name')}
            )`,
        params: [searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm],
        useFulltext: false,
    };
}

module.exports = {
    buildPostSearchFilter,
    detectFulltext,
};
