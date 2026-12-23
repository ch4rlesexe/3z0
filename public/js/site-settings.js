/**
 * Site Settings Loader
 *
 * Fetches dynamic site settings (site_name, site_tagline, site_theme) from the
 * public API and updates the DOM accordingly. Included on all public-facing pages.
 *
 * Falls back gracefully to hardcoded defaults if the API is unreachable.
 */
(function() {
    'use strict';

    var DEFAULT_THEME = 'classic';
    var CACHE_KEY = '_3z0_site_settings';
    var CACHE_TTL = 5 * 60 * 1000; // 5 minutes

    function applySiteTheme(themeId) {
        var id = themeId || DEFAULT_THEME;
        document.documentElement.setAttribute('data-site-theme', id);
        try { localStorage.setItem('site_theme', id); } catch (_) {}
    }

    function applySettings(settings) {
        var siteName = settings.site_name || '3Z0';

        applySiteTheme(settings.site_theme || DEFAULT_THEME);

        // Update navbar logo text
        var logo = document.getElementById('siteLogo');
        if (logo) logo.textContent = siteName;

        // Update footer site name references
        var footerSiteName = document.getElementById('footerSiteName');
        if (footerSiteName && siteName !== '3Z0') {
            footerSiteName.textContent = 'About ' + siteName;
        }
        var footerCopyName = document.getElementById('footerCopyName');
        if (footerCopyName) footerCopyName.textContent = siteName;

        // Update page title — replace "3Z0" with the configured site name
        if (siteName !== '3Z0' && document.title.includes('3Z0')) {
            document.title = document.title.replace(/3Z0/g, siteName);
        }

        // Update any og:site_name meta tags
        var ogSiteName = document.querySelector('meta[property="og:site_name"]');
        if (ogSiteName && siteName !== '3Z0') {
            ogSiteName.setAttribute('content', siteName);
        }

        // Update meta description if tagline changed
        if (settings.site_tagline) {
            var metaDesc = document.querySelector('meta[name="description"]');
            if (metaDesc) {
                var defaultTagline = 'Modern Blog & Insights | Technology, Design & Innovation';
                if (metaDesc.content === defaultTagline || metaDesc.content.includes(defaultTagline)) {
                    metaDesc.content = metaDesc.content.replace(defaultTagline, settings.site_tagline);
                }
            }
        }
    }

    // Use sessionStorage to avoid refetching on every page navigation
    try {
        var cached = sessionStorage.getItem(CACHE_KEY);
        if (cached) {
            var parsed = JSON.parse(cached);
            if (Date.now() - parsed.ts < CACHE_TTL) {
                applySettings(parsed.data);
                return;
            }
        }
    } catch (_) {}

    // Apply last-known theme immediately to reduce FOUC while fetching
    try {
        var lastTheme = localStorage.getItem('site_theme');
        if (lastTheme) applySiteTheme(lastTheme);
        else applySiteTheme(DEFAULT_THEME);
    } catch (_) {
        applySiteTheme(DEFAULT_THEME);
    }

    fetch('/api/settings/public')
        .then(function(r) { return r.json(); })
        .then(function(data) {
            applySettings(data);
            try {
                sessionStorage.setItem(CACHE_KEY, JSON.stringify({ data: data, ts: Date.now() }));
            } catch (_) {}
        })
        .catch(function() { /* Fail silently — defaults stay */ });
})();
