/**
 * Cookie consent banner – third-party / non-essential cookies blocked by default.
 * Saves preference in localStorage; analytics only runs when user chooses "Accept all".
 */
(function () {
    'use strict';

    var STORAGE_KEY = '3z0_cookie_consent';
    var COOKIE_NAME = '3z0_cookie_consent';
    var COOKIE_MAX_AGE_DAYS = 365;
    var CONSENT_ESSENTIAL = 'essential';
    var CONSENT_ALL = 'all';

    function getStored() {
        try {
            var fromStorage = localStorage.getItem(STORAGE_KEY);
            if (fromStorage === CONSENT_ESSENTIAL || fromStorage === CONSENT_ALL) return fromStorage;
            var match = document.cookie.match(new RegExp('(?:^|;\\s*)' + COOKIE_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'));
            if (!match) return null;
            var raw = (match[1] || '').replace(/^\s+|\s+$/g, '');
            var value;
            try {
                value = decodeURIComponent(raw);
            } catch (e) {
                value = raw;
            }
            return (value === CONSENT_ESSENTIAL || value === CONSENT_ALL) ? value : null;
        } catch (e) {
            return null;
        }
    }

    function setStored(value) {
        try {
            localStorage.setItem(STORAGE_KEY, value);
            var maxAge = COOKIE_MAX_AGE_DAYS * 24 * 60 * 60;
            document.cookie = COOKIE_NAME + '=' + encodeURIComponent(value) + '; path=/; max-age=' + maxAge + '; SameSite=Lax';
            return true;
        } catch (e) {
            return false;
        }
    }

    /** Public: has the user accepted non-essential (e.g. analytics) cookies? */
    function hasNonEssentialConsent() {
        return getStored() === CONSENT_ALL;
    }

    function hideBanner() {
        var el = document.getElementById('cookie-consent-banner');
        if (el) {
            el.classList.add('cookie-consent--hidden');
            setTimeout(function () { el.remove(); }, 300);
        }
    }

    function saveAndHide(choice) {
        setStored(choice);
        hideBanner();
        document.dispatchEvent(new CustomEvent('cookie-consent-updated', { detail: { consent: choice } }));
    }

    function buildBanner() {
        var banner = document.createElement('div');
        banner.id = 'cookie-consent-banner';
        banner.setAttribute('role', 'dialog');
        banner.setAttribute('aria-label', 'Cookie preferences');
        banner.className = 'cookie-consent';

        banner.innerHTML =
            '<div class="cookie-consent__inner">' +
            '  <div class="cookie-consent__content">' +
            '    <h3 class="cookie-consent__title">Cookie preferences</h3>' +
            '    <p class="cookie-consent__text">We use essential cookies to run the site (e.g. login, security). By default we do <strong>not</strong> use analytics or other non-essential cookies. You can accept optional cookies below or keep the default.</p>' +
            '    <p class="cookie-consent__links"><a href="/cookies">Cookie policy</a></p>' +
            '  </div>' +
            '  <div class="cookie-consent__actions">' +
            '    <button type="button" class="cookie-consent__btn cookie-consent__btn--primary" data-choice="essential">Essential only</button>' +
            '    <button type="button" class="cookie-consent__btn cookie-consent__btn--secondary" data-choice="all">Accept all</button>' +
            '  </div>' +
            '</div>';

        document.body.appendChild(banner);

        banner.querySelectorAll('[data-choice]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var choice = this.getAttribute('data-choice');
                if (choice === CONSENT_ESSENTIAL || choice === CONSENT_ALL) {
                    saveAndHide(choice);
                }
            });
        });
    }

    /** Public: show the banner again (e.g. from "Manage preferences" on cookie policy page) */
    function showBanner() {
        if (!document.getElementById('cookie-consent-banner')) {
            buildBanner();
        }
    }

    function init() {
        var showParam = typeof window.location !== 'undefined' && window.location.search.indexOf('show=cookie-prefs') !== -1;
        if (getStored() !== null && !showParam) {
            return;
        }
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', buildBanner);
        } else {
            buildBanner();
        }
    }

    init();

    window.getCookieConsent = getStored;
    window.hasNonEssentialCookieConsent = hasNonEssentialConsent;
    window.showCookieConsentBanner = showBanner;
})();
