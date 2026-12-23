// Authentication state management
// User cache in localStorage so navbar shows name/avatar instantly on every page until logout or token expiry
const AUTH_USER_CACHE_KEY = 'authUserCache';
const SESSION_START_KEY = 'authSessionStart';
const REMEMBER_ME_KEY = 'authRememberMe';
// Idle timeout when remember-me is off (minutes of no activity)
const SESSION_IDLE_TIMEOUT_MINUTES = 60;
// Absolute session max without remember-me
const SESSION_ABSOLUTE_MAX_DAYS = 7;
// Remember-me: match server JWT (30d); no idle logout
const SESSION_REMEMBER_ABSOLUTE_MAX_DAYS = 30;

class AuthManager {
    constructor() {
        // Auth token is now stored exclusively in an httpOnly cookie — not accessible to JS.
        // We infer "logged in" from the user cache until /api/auth/me confirms.
        this.currentUser = null;
        this._possiblyLoggedIn = false;
        this.isVerified = false;

        try {
            const cached = localStorage.getItem(AUTH_USER_CACHE_KEY);
            if (cached) {
                const parsed = JSON.parse(cached);
                if (parsed && (parsed.username || parsed.id)) {
                    this.currentUser = parsed;
                    this._possiblyLoggedIn = true;
                }
            }
        } catch (e) { /* ignore */ }

        this.init();
    }

    async init() {
        this.resetSessionStartAfterOAuthRedirect();
        this.waitForNavbarAndUpdate();
        this.setupEventListeners();

        // The session is the httpOnly cookie. Always confirm it, including when
        // the new site signed the user in and this page has no local cache yet.
        this.ready = this.loadCurrentUser()
            .then(() => this.updateNavbar())
            .catch(() => {});

        document.addEventListener('navbar-loaded', () => {
            this.updateNavbar();
            if (this._possiblyLoggedIn && !this.currentUser && this.ready) {
                this.ready.then(() => this.updateNavbar());
            }
        });
    }

    waitForNavbarAndUpdate() {
        // Try to update navbar immediately
        if (this.updateNavbar()) {
            return;
        }

        // If navbar not ready, wait and retry
        let attempts = 0;
        const maxAttempts = 10;
        const checkInterval = setInterval(() => {
            attempts++;
            if (this.updateNavbar() || attempts >= maxAttempts) {
                clearInterval(checkInterval);
            }
        }, 100);
    }

    /**
     * Show/hide admin and contributor nav links from API. Call with await after /api/auth/me
     * before any full-page redirect (otherwise fetches are aborted → NetworkError).
     */
    scheduleNavbarPermissionRefresh() {
        const run = () => { void this.refreshNavbarPermissionLinks(); };
        if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(run, { timeout: 3000 });
        } else {
            setTimeout(run, 150);
        }
    }

    hideLoadingScreenOnce() {
        const loadingScreen = document.getElementById('loadingScreen');
        if (!loadingScreen || this._loadingScreenHidden) return;
        this._loadingScreenHidden = true;
        loadingScreen.classList.add('hidden');
        setTimeout(() => loadingScreen.classList.add('d-none'), 200);
    }

    async refreshNavbarPermissionLinks() {
        const adminLink = document.querySelector('.admin-only');
        const contributorLink = document.querySelector('.contributor-only');
        const tasks = [];
        if (adminLink) {
            tasks.push(
                this.checkAdminPermissions().then((isAdmin) => {
                    if (isAdmin) {
                        adminLink.classList.remove('d-none');
                        adminLink.classList.add('d-block');
                    } else {
                        adminLink.classList.remove('d-block');
                        adminLink.classList.add('d-none');
                    }
                })
            );
        }
        if (contributorLink) {
            tasks.push(
                this.checkContributorPermissions()
                    .then((can) => {
                        if (can) {
                            contributorLink.classList.remove('d-none');
                            contributorLink.classList.add('d-block');
                        } else {
                            contributorLink.classList.remove('d-block');
                            contributorLink.classList.add('d-none');
                        }
                    })
                    .catch(() => {
                        contributorLink.classList.remove('d-block');
                        contributorLink.classList.add('d-none');
                    })
            );
        }
        if (tasks.length) await Promise.all(tasks);
    }

    updateNavbar(options = {}) {
        const skipPermissionRefresh = !!options.skipPermissionRefresh;
        const authButtons = document.getElementById('authButtons');
        const userMenu = document.querySelector('.user-menu');
        const navActions = document.querySelector('.nav-actions');
        const userAvatar = document.getElementById('userAvatar');
        const profileLink = document.getElementById('profileLink');

        // If navbar elements don't exist yet, return false
        if (!navActions) {
            return false;
        }

        if (this.currentUser) {
            // User data loaded - show user menu with name/avatar
            navActions.classList.remove('auth-loading');
            navActions.classList.add('auth-loaded');
            if (authButtons) {
                authButtons.classList.remove('show');
                authButtons.classList.add('hide');
            }
            if (userMenu) {
                userMenu.classList.add('show');
            }

            this.renderUserAvatar(userAvatar, this.currentUser);

            // Set profile link URL
            if (profileLink && this.currentUser.username) {
                profileLink.href = `/user/${this.currentUser.username}`;
            }

            if (!skipPermissionRefresh) {
                this.scheduleNavbarPermissionRefresh();
            }
        } else if (!this._possiblyLoggedIn) {
            // No session - show auth buttons, hide user menu
            navActions.classList.remove('auth-loading');
            navActions.classList.add('auth-loaded');
            if (authButtons) {
                authButtons.classList.remove('hide');
                authButtons.classList.add('show');
            }
            if (userMenu) {
                userMenu.classList.remove('show');
            }
        }
        // else: possibly logged in but currentUser not loaded yet - keep auth-loading

        this.hideLoadingScreenOnce();

        return true; // Successfully updated navbar
    }

    renderUserAvatar(userAvatar, user) {
        if (!userAvatar) return;

        const profilePicture = user && typeof user.profile_picture === 'string'
            ? user.profile_picture.trim()
            : '';

        if (!profilePicture) {
            userAvatar.innerHTML = '<i class="fas fa-user"></i>';
            return;
        }

        const img = document.createElement('img');
        img.src = profilePicture;
        img.alt = (user && (user.display_name || user.username)) ? (user.display_name || user.username) : 'User avatar';
        img.loading = 'eager';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => {
            userAvatar.innerHTML = '<i class="fas fa-user"></i>';
        };

        userAvatar.innerHTML = '';
        userAvatar.appendChild(img);
    }

    async loadCurrentUser() {
        if (this._loadCurrentUserPromise) {
            return this._loadCurrentUserPromise;
        }

        this._loadCurrentUserPromise = this._fetchCurrentUser();
        try {
            await this._loadCurrentUserPromise;
        } finally {
            this._loadCurrentUserPromise = null;
        }
    }

    async _fetchCurrentUser() {
        const AUTH_ME_CACHE_KEY = 'authMeSessionCache';
        const AUTH_ME_CACHE_TTL_MS = 60 * 1000;

        try {
            try {
                const cachedRaw = sessionStorage.getItem(AUTH_ME_CACHE_KEY);
                if (cachedRaw) {
                    const cached = JSON.parse(cachedRaw);
                    if (cached && cached.expiresAt > Date.now() && cached.profile) {
                        this.currentUser = cached.profile;
                        this._possiblyLoggedIn = true;
                        this.isVerified = true;
                        this.updateNavbar({ skipPermissionRefresh: true });
                        this.scheduleNavbarPermissionRefresh();
                        void this.startSessionTracking();
                        this.setupIdleTimeout();
                        if (cached.profile && cached.profile.has_warnings) {
                            this.showWarningBanner(cached.profile.warnings_count, cached.profile.warning_reason);
                        }
                        return;
                    }
                    sessionStorage.removeItem(AUTH_ME_CACHE_KEY);
                }
            } catch (_) { /* ignore */ }

            const response = await fetch('/api/auth/me', {
                credentials: 'same-origin'
            });

            if (response.ok) {
                const data = await response.json();
                this.currentUser = data.user;
                this._possiblyLoggedIn = true;
                this.isVerified = true;
                this._cachedContributorPermission = undefined;
                this._cachedContributorPermissionAt = 0;
                try {
                    if (typeof data.user.rememberMe === 'boolean') {
                        this.setRememberMeFlag(data.user.rememberMe);
                    }
                    sessionStorage.setItem('authMeSessionCache', JSON.stringify({
                        profile: data.user,
                        expiresAt: Date.now() + AUTH_ME_CACHE_TTL_MS
                    }));
                    localStorage.setItem(AUTH_USER_CACHE_KEY, JSON.stringify({
                        id: data.user.id,
                        username: data.user.username,
                        display_name: data.user.display_name,
                        profile_picture: data.user.profile_picture || null
                    }));
                } catch (e) { /* ignore */ }
                this.updateNavbar({ skipPermissionRefresh: true });
                this.scheduleNavbarPermissionRefresh();
                void this.startSessionTracking();
                this.setupIdleTimeout();

                // Dispatch event for other managers to start their services
                document.dispatchEvent(new CustomEvent('auth-verified', { 
                    detail: { user: data.user } 
                }));

                if (data.user && data.user.has_warnings) {
                    this.showWarningBanner(data.user.warnings_count, data.user.warning_reason);
                }
            } else {
                this._possiblyLoggedIn = false;
                this.currentUser = null;
                this.isVerified = false;
                this._cachedContributorPermission = undefined;
                this._cachedContributorPermissionAt = 0;
                try { localStorage.removeItem(AUTH_USER_CACHE_KEY); } catch (e) { /* ignore */ }
                this.updateNavbar();
                document.dispatchEvent(new CustomEvent('auth-logout'));
            }
        } catch (_) {
            this._possiblyLoggedIn = false;
            this.currentUser = null;
            this.isVerified = false;
            this._cachedContributorPermission = undefined;
            this._cachedContributorPermissionAt = 0;
            try { localStorage.removeItem(AUTH_USER_CACHE_KEY); } catch (e) { /* ignore */ }
            this.updateNavbar();
            document.dispatchEvent(new CustomEvent('auth-logout'));
        }
    }

    async checkAdminPermissions() {
        try {
            const response = await fetch('/api/admin/check-admin', {
                credentials: 'same-origin'
            });
            
            if (response.ok) {
                const data = await response.json();
                return data.isAdmin;
            }
            return false;
        } catch (_) {
            return false;
        }
    }

    async checkContributorPermissions() {
        if (!this.currentUser) return false;

        const cacheTtlMs = 60 * 1000;
        const now = Date.now();

        if (this._contributorPermissionPromise) {
            return this._contributorPermissionPromise;
        }

        if (typeof this._cachedContributorPermission === 'boolean' && this._cachedContributorPermissionAt && (now - this._cachedContributorPermissionAt) < cacheTtlMs) {
            return this._cachedContributorPermission;
        }

        this._contributorPermissionPromise = (async () => {
            try {
                const response = await fetch('/api/posts/author/permissions', {
                    credentials: 'same-origin'
                });

                if (!response.ok) {
                    this._cachedContributorPermission = false;
                    this._cachedContributorPermissionAt = Date.now();
                    return false;
                }

                const data = await response.json().catch(() => ({}));
                const canCreate = !!data.canCreate;
                this._cachedContributorPermission = canCreate;
                this._cachedContributorPermissionAt = Date.now();
                return canCreate;
            } catch (_) {
                this._cachedContributorPermission = false;
                this._cachedContributorPermissionAt = Date.now();
                return false;
            } finally {
                this._contributorPermissionPromise = null;
            }
        })();

        return this._contributorPermissionPromise;
    }

    setupEventListeners() {
        // Login form
        const loginForm = document.getElementById('loginForm');
        if (loginForm) {
            loginForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const email = document.getElementById('email').value;
                const password = document.getElementById('password').value;
                this.login(email, password);
            });
        }

        // Signup form
        const signupForm = document.getElementById('signupForm');
        if (signupForm) {
            signupForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const formData = new FormData(signupForm);
                const userData = {
                    username: formData.get('username'),
                    email: formData.get('email'),
                    password: formData.get('password'),
                    display_name: formData.get('display_name')
                };
                this.register(userData);
            });
        }

        // Logout button
        const logoutBtn = document.getElementById('logoutBtn');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', (e) => {
                e.preventDefault();
                this.logout();
            });
        }
    }

    login(email, password, rememberMe = false, twoFactorCode = null, turnstileToken = null) {
        try { sessionStorage.removeItem('authMeSessionCache'); } catch (e) {}
        const body = { email, password, rememberMe };
        // Only attach 2FA code when supplied — keeps the first round-trip
        // small and lets the server signal `twoFactorRequired` cleanly.
        if (twoFactorCode) body.two_factor_code = String(twoFactorCode).trim();
        if (turnstileToken) body['cf-turnstile-response'] = turnstileToken;
        const doLogin = window.ApiClient && typeof window.ApiClient.json === 'function'
            ? window.ApiClient.json('/api/auth/login', { method: 'POST', json: body })
            : fetch('/api/auth/login', {
                method: 'POST',
                headers: (window.Csrf && window.Csrf.headers)
                    ? window.Csrf.headers({ 'Content-Type': 'application/json' })
                    : { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
                credentials: 'same-origin',
                body: JSON.stringify(body)
            }).then(async (response) => {
                let data = {};
                try { data = await response.json(); } catch (_) { /* ignore */ }
                return { res: response, data, ok: response.ok, status: response.status };
            });

        return doLogin.then(async ({ res: response, data, ok: responseOk, status }) => {
            if (!responseOk) {
                // Surface the 2FA challenge so the UI can reveal the code field
                // instead of showing "Login failed".
                if (status === 401 && data && data.twoFactorRequired) {
                    return {
                        success: false,
                        twoFactorRequired: true,
                        message: data.message || 'Two-factor code required.'
                    };
                }
                return { success: false, message: data.message || data.error || 'Login failed' };
            }
            // Token is now set as httpOnly cookie by the server — no localStorage needed
            this._possiblyLoggedIn = true;
            this.isVerified = true;
            this.setRememberMeFlag(!!rememberMe);
            this.resetSessionStartTime();

            // Clear the dismissed count so warning banner will show anew upon fresh login
            try { localStorage.removeItem('warning-dismissed-count'); } catch (e) {}

            if (data.user && data.user.has_warnings) {
                this.showWarningBanner(data.user.warnings_count, data.user.warning_reason);
            }
            // Must finish before callers redirect — navigation aborts in-flight fetch (NetworkError).
            await this.loadCurrentUser();
            
            // Dispatch event after successful login
            document.dispatchEvent(new CustomEvent('auth-verified', { 
                detail: { user: this.currentUser } 
            }));
            
            return { success: true };
        })
        .catch(_ => {
            return { success: false, message: 'Network error. Please try again.' };
        });
    }
    
    showWarningBanner(warningCount, warningReason) {
        // Check if banner already exists
        if (document.getElementById('warningBanner')) {
            return;
        }

        const safeCount = parseInt(warningCount, 10) || 0;
        
        // Check if already dismissed for this count
        try {
            const dismissedCount = localStorage.getItem('warning-dismissed-count');
            if (dismissedCount && parseInt(dismissedCount, 10) === safeCount) {
                return;
            }
        } catch (e) {}

        // Escape HTML to prevent XSS from stored warning reason
        const escHtml = (str) => {
            if (!str) return '';
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        };
        
        const banner = document.createElement('div');
        banner.id = 'warningBanner';
        banner.className = 'warning-banner';
        
        const safeReason = escHtml(warningReason);
        banner.innerHTML = `
            <i class="fas fa-exclamation-triangle warning-banner-icon"></i>
            <div>
                <strong>You have ${safeCount} active warning${safeCount > 1 ? 's' : ''}</strong>
                ${safeReason ? `<br><small>Latest: ${safeReason}</small>` : ''}
            </div>
            <button type="button" class="warning-banner-dismiss" data-action="dismiss-warning-banner" data-warning-count="${safeCount}" aria-label="Dismiss">&times;</button>
        `;
        
        document.body.insertBefore(banner, document.body.firstChild);
        const dismissBtn = banner.querySelector('[data-action="dismiss-warning-banner"]');
        if (dismissBtn) {
            dismissBtn.addEventListener('click', () => {
                try { localStorage.setItem('warning-dismissed-count', String(safeCount)); } catch (e) { /* ignore */ }
                banner.remove();
            });
        }
    }

    register(userData) {
        const doRegister = window.ApiClient && typeof window.ApiClient.fetch === 'function'
            ? window.ApiClient.fetch('/api/auth/register', { method: 'POST', json: userData })
            : fetch('/api/auth/register', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin',
                body: JSON.stringify(userData)
            });
        return doRegister
        .then(response => response.json().then(data => ({ response, data })))
        .then(({ response, data }) => {
            if (!response.ok) {
                const err = new Error(data.message || 'Registration failed');
                err.status = response.status;
                err.retryAfter = data.retryAfter;
                throw err;
            }
            // Register does not set a session cookie — user must verify email and log in
            return { success: true };
        });
    }

    logout(options = {}) {
        this._possiblyLoggedIn = false;
        this.currentUser = null;
        this.isVerified = false;
        this._cachedContributorPermission = undefined;
        this._cachedContributorPermissionAt = 0;
        this.clearIdleTimeout();
        try { 
            localStorage.removeItem(AUTH_USER_CACHE_KEY); 
            localStorage.removeItem(SESSION_START_KEY);
            localStorage.removeItem(REMEMBER_ME_KEY);
            localStorage.removeItem('warning-dismissed-count');
            sessionStorage.removeItem('authMeSessionCache');
        } catch (e) { /* ignore */ }
        this.updateNavbar();
        
        // End session tracking
        this.endSessionTracking();
        
        // Clear httpOnly cookie via server endpoint (client JS cannot clear httpOnly cookies)
        const logoutReq = window.ApiClient && typeof window.ApiClient.fetch === 'function'
            ? window.ApiClient.fetch('/api/auth/logout', { method: 'POST' })
            : fetch('/api/auth/logout', {
                method: 'POST',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                credentials: 'same-origin'
            });
        logoutReq.catch(() => {});

        const redirectTo = (options && options.redirectTo) ? String(options.redirectTo) : '/';
        window.location.href = redirectTo;
        
        // Dispatch logout event
        document.dispatchEvent(new CustomEvent('auth-logout'));
    }

    /** @returns {Promise<void>} */
    startSessionTracking() {
        if (!this.currentUser) return Promise.resolve();
        if (this.sessionId) return Promise.resolve(); // already tracking this page session

        this.sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

        const p = fetch('/api/analytics/session/start', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest'
            },
            credentials: 'same-origin',
            body: JSON.stringify({
                user_id: this.currentUser.id,
                session_id: this.sessionId
            })
        }).catch((error) => { /* Silently fail to keep console clean */ });

        if (!this._beforeunloadRegistered) {
            this._beforeunloadRegistered = true;
            window.addEventListener('beforeunload', () => this.endSessionTracking());
        }

        return p;
    }

    endSessionTracking() {
        if (!this.sessionId) return;

        const sessionId = this.sessionId;
        this.sessionId = null;

        const payload = JSON.stringify({ session_id: sessionId });
        const url = '/api/analytics/session/end';
        if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
            const blob = new Blob([payload], { type: 'application/json' });
            navigator.sendBeacon(url, blob);
        } else {
            fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload,
                keepalive: true
            }).catch(error => { /* Silently fail to keep console clean */ });
        }
    }

    setRememberMeFlag(enabled) {
        try {
            if (enabled) localStorage.setItem(REMEMBER_ME_KEY, '1');
            else localStorage.removeItem(REMEMBER_ME_KEY);
        } catch (e) { /* ignore */ }
    }

    isRememberMeSession() {
        try {
            if (localStorage.getItem(REMEMBER_ME_KEY) === '1') return true;
        } catch (e) { /* ignore */ }
        return !!(this.currentUser && this.currentUser.rememberMe);
    }

    setupIdleTimeout() {
        this.clearIdleTimeout();
        if (!this.currentUser) return;
        if (this.checkAbsoluteSessionExpiry()) return;
        // Remember-me sessions skip idle logout; absolute cap still applies (30d).
        if (this.isRememberMeSession() || !SESSION_IDLE_TIMEOUT_MINUTES) return;

        const timeoutMs = SESSION_IDLE_TIMEOUT_MINUTES * 60 * 1000;

        const resetTimer = () => {
            if (this._idleTimeoutId) {
                clearTimeout(this._idleTimeoutId);
            }
            this._idleTimeoutId = setTimeout(() => {
                if (this.checkAbsoluteSessionExpiry()) return;
                if (this.isAuthenticated()) {
                    if (window.toast) {
                        window.toast.alert('For your security, you have been logged out due to inactivity.', { title: 'Security Notification' });
                    }
                    this.logout();
                }
            }, timeoutMs);
        };

        this._idleActivityHandler = () => {
            if (this.checkAbsoluteSessionExpiry()) return;
            resetTimer();
        };

        ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(eventName => {
            window.addEventListener(eventName, this._idleActivityHandler, { passive: true });
        });

        resetTimer();
    }

    /** Reset absolute session window on fresh sign-in (password or OAuth). */
    resetSessionStartTime() {
        try {
            localStorage.setItem(SESSION_START_KEY, String(Date.now()));
        } catch (e) { /* ignore */ }
    }

    /** OAuth redirects land with ?login=success — treat as a new session. */
    resetSessionStartAfterOAuthRedirect() {
        try {
            const params = new URLSearchParams(window.location.search);
            if (params.get('login') !== 'success') return;
            this.resetSessionStartTime();
            this.setRememberMeFlag(false);
            params.delete('login');
            const qs = params.toString();
            const next = window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash;
            window.history.replaceState({}, '', next);
        } catch (e) { /* ignore */ }
    }

    getSessionStartTime() {
        try {
            const s = localStorage.getItem(SESSION_START_KEY);
            return s ? parseInt(s, 10) : 0;
        } catch (e) { return 0; }
    }

    checkAbsoluteSessionExpiry() {
        const start = this.getSessionStartTime();
        if (!start) return false;
        const maxDays = this.isRememberMeSession()
            ? SESSION_REMEMBER_ABSOLUTE_MAX_DAYS
            : SESSION_ABSOLUTE_MAX_DAYS;
        const maxMs = maxDays * 24 * 60 * 60 * 1000;
        if (Date.now() - start > maxMs) {
            if (this.isAuthenticated()) {
                if (window.toast) {
                    window.toast.alert('Your session has expired for security. Please sign in again.', { title: 'Session Expired' });
                }
                this.logout();
            }
            return true;
        }
        return false;
    }

    clearIdleTimeout() {
        if (this._idleTimeoutId) {
            clearTimeout(this._idleTimeoutId);
            this._idleTimeoutId = null;
        }
        if (this._idleActivityHandler) {
            ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(eventName => {
                window.removeEventListener(eventName, this._idleActivityHandler, { passive: true });
            });
            this._idleActivityHandler = null;
        }
    }

    isAuthenticated(requireVerification = false) {
        if (requireVerification) {
            return !!this.isVerified && !!this.currentUser;
        }
        return !!this._possiblyLoggedIn && !!this.currentUser;
    }

    getCurrentUser() {
        return this.currentUser;
    }

    getAuthToken() {
        // Token is in httpOnly cookie — not accessible to JS. Return null.
        // Fetch calls with credentials: 'same-origin' send the cookie automatically.
        return null;
    }

    async refreshToken() {
        try {
            const response = await fetch('/api/auth/refresh', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin'
            });

            if (response.ok) {
                this._possiblyLoggedIn = true;
                return true;
            }
            
            return false;
        } catch (error) {
            console.error('AuthManager: Token refresh error:', error);
            return false;
        }
    }
}

// Initialize AuthManager when DOM is loaded
document.addEventListener('DOMContentLoaded', function() {
    window.authManager = new AuthManager();
}); 