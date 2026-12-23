/**
 * Cache-Control for public static assets under /public.
 */

const ONE_YEAR = 'public, max-age=31536000, immutable';
const ONE_DAY = 'public, max-age=86400, stale-while-revalidate=604800';

function setPublicStaticCacheHeaders(res, filePath) {
    if (filePath.endsWith('.js') || filePath.match(/\.(css|woff2?|ttf|eot|svg|png|jpg|jpeg|gif|webp|ico)$/)) {
        res.setHeader('Cache-Control', ONE_YEAR);
        return;
    }
    if (filePath.endsWith('.map')) {
        res.setHeader('Cache-Control', ONE_DAY);
    }
}

module.exports = {
    setPublicStaticCacheHeaders,
};
