/** Unit CI job: no database / no full Express boot. */
const base = require('./jest.config.js');

module.exports = {
    ...base,
    testPathIgnorePatterns: [
        '/node_modules/',
        'api\\.test\\.js$',
        'routes-smoke\\.test\\.js$',
        'posts-integration\\.test\\.js$',
        'ignores-integration\\.test\\.js$',
        'security-hardening\\.test\\.js$',
        'admin-password-reset\\.test\\.js$',
        'admin-rbac\\.test\\.js$',
        'two-factor-api\\.test\\.js$',
        'account-security\\.test\\.js$',
        'grammar-check-api\\.test\\.js$',
        'csp-headers\\.test\\.js$',
        'oauth-sso\\.test\\.js$',
        'remember-me-session\\.test\\.js$',
        'terminal-rbac\\.test\\.js$',
        'public-clean-urls\\.test\\.js$',
        'static-cache-headers\\.test\\.js$',
        'post-public-detail\\.test\\.js$',
        'post-public-cache\\.test\\.js$',
        'contact-access\\.test\\.js$',
        'contact-email\\.test\\.js$',
        'ensure-core-permissions\\.test\\.js$',
    ],
};
