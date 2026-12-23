/** Smoke CI job: DB-backed suites only (unit job covers the rest). */
const base = require('./jest.config.js');

module.exports = {
    ...base,
    // Force a single process — shared pool must not be forked across workers.
    maxWorkers: 1,
    runInBand: true,
    testPathIgnorePatterns: [
        '/node_modules/',
        // Pure unit suites already covered by `npm run test:unit`
        'markdown\\.test\\.js$',
        'markdown-to-delta\\.test\\.js$',
        'quill-content\\.test\\.js$',
        'sanitize\\.test\\.js$',
        'pdf-import\\.test\\.js$',
        'setup-state\\.test\\.js$',
        'grammar-check\\.test\\.js$',
        'validation-response\\.test\\.js$',
        'csrf\\.test\\.js$',
        'analytics-search-queue\\.test\\.js$',
        'contact-categories\\.test\\.js$',
        'totp-consume\\.test\\.js$',
        'safe-url\\.test\\.js$',
        'post-views\\.test\\.js$',
        'social-links\\.test\\.js$',
        'safe-json-html\\.test\\.js$',
        'resolve-published-at\\.test\\.js$',
        'database-pg-shim\\.test\\.js$',
        'cookie-secure\\.test\\.js$',
        'profile-stats\\.test\\.js$',
        'post-aggregates\\.test\\.js$',
        'asset-version\\.test\\.js$',
        'token-version\\.test\\.js$',
        'site-themes\\.test\\.js$',
        'slugify-title\\.test\\.js$',
        'remember-me-session\\.test\\.js$',
    ],
};
