/**
 * Delegated UI actions — replaces inline onclick handlers for CSP script-src-attr hardening.
 */
(function (global) {
    'use strict';

    if (global.__uiActionsBound) return;
    global.__uiActionsBound = true;

    document.addEventListener('click', function (event) {
        var target = event.target instanceof Element ? event.target : null;
        if (!target) return;

        var cookiePrefs = target.closest('[data-action="show-cookie-prefs"]');
        if (cookiePrefs) {
            event.preventDefault();
            if (typeof global.showCookieConsentBanner === 'function') global.showCookieConsentBanner();
            return;
        }

        var searchTab = target.closest('[data-search-tab]');
        if (searchTab && typeof global.switchTab === 'function') {
            event.preventDefault();
            global.switchTab(searchTab.getAttribute('data-search-tab'));
            return;
        }

        var contactCta = target.closest('[data-action="go-contact"]');
        if (contactCta) {
            var href = contactCta.getAttribute('href') || '/contact';
            if (!contactCta.hasAttribute('href')) {
                event.preventDefault();
                global.location.href = href;
            }
            return;
        }

        var adminLogout = target.closest('[data-admin-logout]');
        if (adminLogout) {
            event.preventDefault();
            if (global.adminPanel && typeof global.adminPanel.logout === 'function') {
                global.adminPanel.logout();
            } else if (global.adminPosts && typeof global.adminPosts.logout === 'function') {
                global.adminPosts.logout();
            }
            return;
        }

        var addCoauthor = target.closest('[data-action="contributor-add-coauthor"]');
        if (addCoauthor) {
            event.preventDefault();
            if (global.contributorPanel && typeof global.contributorPanel.addCoauthor === 'function') {
                global.contributorPanel.addCoauthor();
            }
        }
    });
}(typeof window !== 'undefined' ? window : globalThis));
