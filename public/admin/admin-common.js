// Admin Panel Common JavaScript

// Quiet noisy console.log/info/debug in admin (keep warn/error). Opt back in with window.__ADMIN_DEBUG__ = true before this script.
(function () {
    if (typeof window === 'undefined' || window.__ADMIN_DEBUG__) return;
    var noop = function () {};
    try {
        console.log = noop;
        console.info = noop;
        console.debug = noop;
    } catch (_) { /* ignore */ }
})();

if (typeof window.assignHtmlPartial !== 'function') {
    window.assignHtmlPartial = function (el, html) {
        if (!el) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = String(html == null ? '' : html).replace(/<script[\s\S]*?<\/script>/gi, '');
        tmp.querySelectorAll('*').forEach((node) => {
            for (const attr of Array.from(node.attributes)) {
                const name = attr.name.toLowerCase();
                const value = String(attr.value || '');
                if (name.startsWith('on')) {
                    node.removeAttribute(attr.name);
                    continue;
                }
                if ((name === 'href' || name === 'src') && /^\s*(javascript|data|vbscript):/i.test(value)) {
                    node.removeAttribute(attr.name);
                }
            }
        });
        el.innerHTML = tmp.innerHTML;
    };
}

// Suppress Quill.js and other library deprecation warnings
(function() {
    const originalWarn = console.warn;
    const originalError = console.error;
    
    console.warn = function(...args) {
        if (args[0] && typeof args[0] === 'string' && 
            (args[0].includes('DOMNodeInserted') || args[0].includes('scroll.js') || 
             args[0].includes('Deprecation') || args[0].includes('mutation event') ||
             args[0].includes('chromestatus.com'))) {
            return; // Suppress deprecation warnings
        }
        originalWarn.apply(console, args);
    };
    
    console.error = function(...args) {
        if (args[0] && typeof args[0] === 'string' && 
            (args[0].includes('DOMNodeInserted') || args[0].includes('scroll.js') || 
             args[0].includes('Deprecation') || args[0].includes('mutation event') ||
             args[0].includes('chromestatus.com'))) {
            return; // Suppress deprecation warnings
        }
        originalError.apply(console, args);
    };
})();

// Image error handling with retry limit
function handleImageError(img, fallbackSrc, maxRetries = 1) {
    if (!img.dataset.retryCount) {
        img.dataset.retryCount = '0';
    }
    
    const retryCount = parseInt(img.dataset.retryCount);
    
    if (retryCount < maxRetries) {
        img.dataset.retryCount = (retryCount + 1).toString();
        img.src = fallbackSrc;
    } else {
        // Max retries reached, show placeholder or hide image
        img.style.display = 'none';
        console.warn(`Image failed to load after ${maxRetries + 1} attempts: ${img.src}`);
    }
}

const ADMIN_MOBILE_MAX = 1024;

function bindAdminMobileNav() {
    // Sidebar is injected async — bind with delegation so the toggle always works.
    if (window.__adminMobileNavBound) return;
    window.__adminMobileNavBound = true;

    const ensureBackdrop = () => {
        let backdrop = document.getElementById('adminSidebarBackdrop');
        if (!backdrop) {
            backdrop = document.createElement('div');
            backdrop.id = 'adminSidebarBackdrop';
            backdrop.className = 'admin-sidebar-backdrop';
            backdrop.setAttribute('aria-hidden', 'true');
            document.body.appendChild(backdrop);
            backdrop.addEventListener('click', () => closeAdminSidebar());
        }
        return backdrop;
    };

    const openAdminSidebar = () => {
        const sidebar = document.getElementById('adminSidebar');
        const toggle = document.getElementById('adminMenuToggle');
        if (!sidebar) return;
        sidebar.classList.add('show', 'active');
        ensureBackdrop().classList.add('is-visible');
        document.body.classList.add('admin-nav-open');
        if (toggle) toggle.setAttribute('aria-expanded', 'true');
    };

    const closeAdminSidebar = () => {
        const sidebar = document.getElementById('adminSidebar');
        const toggle = document.getElementById('adminMenuToggle');
        const backdrop = document.getElementById('adminSidebarBackdrop');
        if (sidebar) sidebar.classList.remove('show', 'active');
        if (backdrop) backdrop.classList.remove('is-visible');
        document.body.classList.remove('admin-nav-open');
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
    };

    const toggleAdminSidebar = () => {
        const sidebar = document.getElementById('adminSidebar');
        if (!sidebar) return;
        if (sidebar.classList.contains('show') || sidebar.classList.contains('active')) {
            closeAdminSidebar();
        } else {
            openAdminSidebar();
        }
    };

    window.openAdminSidebar = openAdminSidebar;
    window.closeAdminSidebar = closeAdminSidebar;
    window.toggleAdminSidebar = toggleAdminSidebar;

    const bindToggleButton = () => {
        const toggle = document.getElementById('adminMenuToggle');
        if (!toggle || toggle.dataset.adminNavBound === '1') return;
        toggle.dataset.adminNavBound = '1';
        toggle.setAttribute('aria-expanded', 'false');
        toggle.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleAdminSidebar();
        });
    };

    bindToggleButton();
    document.addEventListener('admin-sidebar-ready', bindToggleButton);

    // Close on outside tap / nav link / escape / desktop resize
    document.addEventListener('click', (e) => {
        if (e.target.closest('#adminMenuToggle')) return;
        const sidebar = document.getElementById('adminSidebar');
        if (!sidebar) return;
        if (window.innerWidth > ADMIN_MOBILE_MAX) return;
        if (!sidebar.classList.contains('show') && !sidebar.classList.contains('active')) return;
        if (sidebar.contains(e.target)) {
            if (e.target.closest('a.nav-link')) closeAdminSidebar();
            return;
        }
        closeAdminSidebar();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeAdminSidebar();
    });

    window.addEventListener('resize', () => {
        if (window.innerWidth > ADMIN_MOBILE_MAX) closeAdminSidebar();
    });
}

class AdminPanel {
    constructor() {
        this.isReady = false;
        this.waitCount = 0;
        this.startTime = Date.now();
        this.adminCheckRetries = 0;
        
        console.log('Admin: AdminPanel constructor called');
        this.waitForAuthManager();
    }
    
    waitForAuthManager() {
        this.waitCount++;
        if (window.authManager) {
            this.init();
        } else if (this.waitCount < 100) {
            setTimeout(() => this.waitForAuthManager(), 100);
        } else {
            this.init();
        }
    }
    
    init() {
        console.log('Admin: Initializing admin panel...');
        
        window.addEventListener('error', (event) => {
            console.error('Admin: Global error caught:', event.error);
        });
        
        window.addEventListener('unhandledrejection', (event) => {
            console.error('Admin: Unhandled promise rejection:', event.reason);
        });
        
        this.checkAdminAccess();
        this.setupTokenRefresh();
    }
    
    setupTokenRefresh() {
        // Token refresh is handled globally by window.authManager
        // Keep-alive ping every 60 seconds to maintain session
        setInterval(async () => {
            try {
                await this.fetchWithRetry('/api/admin/check-admin');
            } catch (error) {
                console.error('Admin: Keep-alive error:', error);
            }
        }, 60 * 1000);
    }
    
    async checkAdminAccess() {
        try {
            console.log('Admin: Checking admin access...');
            const response = await this.fetchWithRetry('/api/admin/check-admin');

            if (response.status === 401 || response.status === 403) {
                const dest = '/login?redirect=' + encodeURIComponent(window.location.pathname + window.location.search);
                window.location.replace(dest);
                return;
            }

            if (!response.ok) {
                console.error('Admin: Admin check failed with status:', response.status);
                throw new Error(`Failed to check admin access: ${response.status}`);
            }
            
            const data = await response.json();
            if (!data.isAdmin) {
                console.log('Admin: User does not have admin access, redirecting...');
                window.location.href = '/?error=unauthorized';
                return;
            }

            this.permissions = data.permissions || [];
            console.log('Admin: Admin access confirmed');
            this.hideLoadingScreen();
            this.initCommon();
            this.isReady = true;
            
        } catch (error) {
            console.error('Admin: Error checking admin access:', error);
            this.adminCheckRetries++;
            
            if (this.adminCheckRetries >= 5) {
                console.error('Admin: Max admin check retries reached, giving up');
                window.location.href = '/login';
                return;
            }
            
            setTimeout(() => this.checkAdminAccess(), 5000);
        }
    }
    
    initCommon() {
        this.initMobileMenu();
        this.initLogout();
        this.setAdminUserName();
        this.fixImagePaths();
        
        const contactNav = document.querySelector('.admin-nav a[href*="contact-requests"]');
        if (contactNav && Array.isArray(this.permissions) && !this.permissions.includes('contact.manage')) {
            const li = contactNav.closest('li');
            if (li) li.style.display = 'none';
        }
    }
    
    initMobileMenu() {
        bindAdminMobileNav();
    }
    
    initLogout() {}
    
    async setAdminUserName() {
        try {
            const response = await this.fetchWithRetry('/api/users/profile');
            if (response.ok) {
                const data = await response.json();
                const userNameElement = document.getElementById('adminUserName');
                if (userNameElement) {
                    const u = data.user || data;
                    userNameElement.textContent = (u && (u.username || u.first_name)) || 'Admin';
                }
            }
        } catch (error) {
            console.error('Error fetching user profile:', error);
        }
    }
    
    fixImagePaths() {
        const images = document.querySelectorAll('img[src*="/uploads/"]');
        images.forEach(img => {
            if (img.src.includes('/uploads//uploads/')) {
                img.src = img.src.replace('/uploads//uploads/', '/uploads/');
            }
        });
    }
    
    hideLoadingScreen() {
        const loadingScreen = document.getElementById('loadingScreen');
        if (loadingScreen) {
            loadingScreen.style.display = 'none';
        }
    }
    
    logout() {
        if (window.authManager) {
            window.authManager.logout();
        } else {
            sessionStorage.clear();
            window.location.href = '/login';
        }
    }
    
    async fetchWithRetry(url, options = {}, maxRetries = 3) {
        const defaultHeaders = {
            'X-Requested-With': 'XMLHttpRequest'
        };
        
        if (!options.body || !(options.body instanceof FormData)) {
            defaultHeaders['Content-Type'] = 'application/json';
        }

        const fetchOptions = {
            ...options,
            headers: {
                ...defaultHeaders,
                ...options.headers
            },
            credentials: 'same-origin'
        };
        
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const response = await fetch(url, fetchOptions);
                
                if (response.status === 401) {
                    if (window.authManager && window.authManager.refreshToken) {
                        const refreshed = await window.authManager.refreshToken();
                        if (refreshed) continue;
                    }
                    if (!url.includes('/check-admin')) {
                        window.location.href = '/login';
                    }
                    return response;
                }
                
                return response;
            } catch (error) {
                if (attempt === maxRetries) throw error;
                await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
            }
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    // Bind hamburger immediately — do not wait on auth/sidebar fetch.
    bindAdminMobileNav();

    const initAdminPanel = () => {
        if (window.authManager) {
            window.adminPanel = new AdminPanel();
        } else {
            setTimeout(initAdminPanel, 100);
        }
    };
    initAdminPanel();
});
