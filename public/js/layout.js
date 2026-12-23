/**
 * Shared chrome loader — navbar, footer, and common UI hooks.
 * Include after auth.js on pages that have #navbar-container / #footer-container.
 */
(function (global) {
    'use strict';

    function loadComponent(containerId, filePath) {
        return fetch(filePath)
            .then(function (response) { return response.text(); })
            .then(function (html) {
                var el = document.getElementById(containerId);
                if (!el) return;
                if (typeof global.assignHtmlPartial === 'function') {
                    global.assignHtmlPartial(el, html);
                } else {
                    el.innerHTML = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, '');
                }

                if (containerId === 'navbar-container') {
                    document.dispatchEvent(new CustomEvent('navbar-loaded'));
                }

                var currentPath = global.location.pathname;
                document.querySelectorAll('#navbar-container .nav-links a').forEach(function (link) {
                    if (link.getAttribute('href') === currentPath) link.classList.add('active');
                    else link.classList.remove('active');
                });

                if (containerId === 'navbar-container') {
                    if (typeof global.setupUserMenu === 'function') global.setupUserMenu();
                    if (typeof global.updateAuthButtonsVisibility === 'function') global.updateAuthButtonsVisibility();
                    if (global.authManager) {
                        setTimeout(function () {
                            global.authManager.updateNavbar();
                            if (global.authManager._possiblyLoggedIn && !global.authManager.currentUser) {
                                global.authManager.loadCurrentUser().then(function () {
                                    global.authManager.updateNavbar();
                                });
                            }
                        }, 50);
                    }
                    var adminBase = (global.__ADMIN_BASE_PATH__ || '/admin').replace(/\/+$/, '');
                    var adminLink = el.querySelector('a[href="/admin"]');
                    if (adminLink) adminLink.setAttribute('href', adminBase);
                }
            })
            .catch(function (error) {
                console.error('Error loading ' + filePath + ':', error);
            });
    }

    function loadSiteChrome() {
        var tasks = [loadComponent('navbar-container', '/styling/navbar.html')];
        if (document.getElementById('footer-container')) {
            tasks.push(loadComponent('footer-container', '/styling/footer.html'));
        }
        return Promise.all(tasks).then(function () {
            document.dispatchEvent(new CustomEvent('site-chrome-loaded'));
        });
    }

    function bindImgFallbacks(root) {
        var scope = root || document;
        scope.querySelectorAll('img[data-fallback-src]').forEach(function (img) {
            if (img.dataset.fallbackBound) return;
            img.dataset.fallbackBound = '1';
            img.addEventListener('error', function onErr() {
                img.removeEventListener('error', onErr);
                var fallback = img.getAttribute('data-fallback-src');
                if (fallback && img.getAttribute('src') !== fallback) img.setAttribute('src', fallback);
            });
        });
    }

    function observeImgFallbacks() {
        bindImgFallbacks(document);
        if (!global.MutationObserver) return;
        var observer = new MutationObserver(function (mutations) {
            mutations.forEach(function (mutation) {
                mutation.addedNodes.forEach(function (node) {
                    if (node.nodeType !== 1) return;
                    if (node.tagName === 'IMG' && node.hasAttribute('data-fallback-src')) bindImgFallbacks(node.parentNode || document);
                    else if (node.querySelectorAll) bindImgFallbacks(node);
                });
            });
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
    }

    global.loadComponent = loadComponent;
    global.loadSiteChrome = loadSiteChrome;
    global.bindImgFallbacks = bindImgFallbacks;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            observeImgFallbacks();
        });
    } else {
        observeImgFallbacks();
    }
}(typeof window !== 'undefined' ? window : globalThis));
