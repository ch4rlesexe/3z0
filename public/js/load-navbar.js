/**
 * Shared navbar loader – same behavior as index, contact, blog-post, etc.
 * Include this script (after auth.js and main.js) and have #navbar-container in the page.
 */
(function() {
    function loadComponent(containerId, filePath) {
        fetch(filePath)
            .then(function(r) { return r.text(); })
            .then(function(html) {
                var el = document.getElementById(containerId);
                if (!el) return;
                if (typeof window.assignHtmlPartial === 'function') {
                    window.assignHtmlPartial(el, html);
                } else {
                    el.innerHTML = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, '');
                }

                if (containerId === 'navbar-container') {
                    document.dispatchEvent(new CustomEvent('navbar-loaded'));
                }

                var currentPath = window.location.pathname;
                var links = document.querySelectorAll('#navbar-container .nav-links a');
                for (var i = 0; i < links.length; i++) {
                    if (links[i].getAttribute('href') === currentPath) {
                        links[i].classList.add('active');
                    } else {
                        links[i].classList.remove('active');
                    }
                }

                if (containerId === 'navbar-container') {
                    if (typeof setupUserMenu === 'function') setupUserMenu();
                    if (typeof updateAuthButtonsVisibility === 'function') updateAuthButtonsVisibility();
                    if (window.authManager) {
                        setTimeout(function() {
                            window.authManager.updateNavbar();
                            if (window.authManager._possiblyLoggedIn && !window.authManager.currentUser) {
                                window.authManager.loadCurrentUser().then(function() { window.authManager.updateNavbar(); });
                            }
                        }, 50);
                    }

                    // Fix the admin panel link to use the dynamic admin base path
                    var adminBase = (window.__ADMIN_BASE_PATH__ || '/admin').replace(/\/+$/, '');
                    var adminLink = el.querySelector('a[href="/admin"]');
                    if (adminLink) {
                        adminLink.setAttribute('href', adminBase);
                    }
                }
            })
            .catch(function(e) { console.error('Error loading ' + filePath, e); });
    }

    function loadNavbar() {
        loadComponent('navbar-container', '/styling/navbar.html');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', loadNavbar);
    } else {
        loadNavbar();
    }
})();
