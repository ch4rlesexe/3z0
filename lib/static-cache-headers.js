/** Cache-Control for the files under /public. */

const FOREVER = 'public, max-age=31536000, immutable';
const ONE_DAY = 'public, max-age=86400, stale-while-revalidate=604800';

function setPublicStaticCacheHeaders(res, filePath) {
    // The build puts a hash in every file name, so a changed file is a new address.
    const hashed = /[\\/]app-shell[\\/]assets[\\/]/.test(filePath);
    res.setHeader('Cache-Control', hashed ? FOREVER : ONE_DAY);
}

module.exports = {
    setPublicStaticCacheHeaders,
};
