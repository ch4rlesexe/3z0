// Suppress deprecated DOMNodeInserted warnings (from external sources)
const originalWarn = console.warn;
console.warn = function(...args) {
    if (args[0] && typeof args[0] === 'string' && args[0].includes('DOMNodeInserted')) {
        return; // Suppress DOMNodeInserted warnings
    }
    originalWarn.apply(console, args);
};

// Suppress console.error on production / user-facing environments
// Errors are still handled gracefully in each catch block — this just prevents
// them from showing in the browser console for end users.
(function() {
    const isDev = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (!isDev) {
        const originalError = console.error;
        console.error = function(...args) {
            // Silently swallow errors on production
            // To debug, open DevTools and run: window.__restoreConsole()
        };
        // Escape hatch for debugging in production
        window.__restoreConsole = function() {
            console.error = originalError;
            console.log('console.error restored');
        };
    }
})();

// Navigation menu toggle (event delegation so it works when navbar is loaded dynamically)
document.addEventListener('DOMContentLoaded', () => {
    // Hide loading overlay as soon as the DOM is ready (do not wait on API/auth).
    const ls = document.getElementById('loadingScreen');
    if (ls && window.authManager && typeof window.authManager.hideLoadingScreenOnce === 'function') {
        window.authManager.hideLoadingScreenOnce();
    } else if (ls) {
        ls.classList.add('hidden');
        setTimeout(() => ls.classList.add('d-none'), 200);
    }

    const safeClosest = (target, selector) => {
        if (!target) return null;
        if (target instanceof Element) return target.closest(selector);
        if (target.parentElement) return target.parentElement.closest(selector);
        return null;
    };

    document.addEventListener('click', (e) => {
        const navMenu = document.getElementById('navMenu') || document.querySelector('.nav-menu');
        const menuToggle = safeClosest(e.target, '.menu-toggle');

        if (menuToggle && navMenu) {
            e.preventDefault();
            navMenu.classList.toggle('active');
            const isOpen = navMenu.classList.contains('active');
            menuToggle.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');
            const icon = menuToggle.querySelector('i');
            if (icon) {
                icon.classList.toggle('fa-bars', !isOpen);
                icon.classList.toggle('fa-times', isOpen);
            }
            return;
        }

        if (navMenu && navMenu.classList.contains('active') && !safeClosest(e.target, '.nav-menu') && !safeClosest(e.target, '.menu-toggle')) {
            navMenu.classList.remove('active');
            const toggle = document.querySelector('.menu-toggle');
            if (toggle) {
                toggle.setAttribute('aria-label', 'Open menu');
                const icon = toggle.querySelector('i');
                if (icon) {
                    icon.classList.add('fa-bars');
                    icon.classList.remove('fa-times');
                }
            }
        }
    });

    // Smooth scroll for anchor links
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function (e) {
            e.preventDefault();
            const target = document.querySelector(this.getAttribute('href'));
            if (target) {
                target.scrollIntoView({
                    behavior: 'smooth'
                });
            }
        });
    });
    
    // Handle auth buttons visibility
    updateAuthButtonsVisibility();

    // User dropdown: use delegation so it works even when navbar is loaded after this script
    document.addEventListener('click', (e) => {
        const toggle = safeClosest(e.target, '#userMenuToggle');
        const dropdown = document.getElementById('userDropdown');
        if (toggle && dropdown) {
            e.preventDefault();
            e.stopPropagation();
            const willShow = !dropdown.classList.contains('show');
            dropdown.classList.toggle('show');
            if (willShow && window.matchMedia('(max-width: 768px)').matches) {
                requestAnimationFrame(() => {
                    dropdown.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                });
            }
            return;
        }
        if (dropdown && !safeClosest(e.target, '#userMenuToggle') && !safeClosest(e.target, '#userDropdown')) {
            dropdown.classList.remove('show');
        }
    });

    // Load user data if the auth cache suggests we might be logged in
    // (The httpOnly cookie handles actual auth — this is just for UI)
    if (localStorage.getItem('authUserCache')) {
        loadUserData();
    }

    // Keyboard shortcuts: / = focus search, Esc = close modals/dropdowns
    document.addEventListener('keydown', (e) => {
        if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            const active = document.activeElement;
            const isInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
            if (isInput) return;
            e.preventDefault();
            const homeSearch = document.getElementById('homeSearchInput');
            if (homeSearch) {
                homeSearch.focus();
                return;
            }
            const searchInput = document.getElementById('searchInput');
            if (searchInput) {
                searchInput.focus();
                return;
            }
            if (window.location.pathname !== '/search') {
                window.location.href = '/search';
            }
        }
        if (e.key === 'Escape') {
            const dropdown = document.getElementById('userDropdown');
            if (dropdown && dropdown.classList.contains('show')) dropdown.classList.remove('show');
            const navMenu = document.querySelector('.nav-menu.active');
            if (navMenu) navMenu.classList.remove('active');
        }
    });
});

// Function to update auth buttons visibility based on authentication status.
// When token exists, only hide auth buttons; do NOT show user menu here.
// AuthManager.updateNavbar() shows the user menu only after currentUser is loaded (avoids default icon flash).
function updateAuthButtonsVisibility() {
    const hasCachedUser = !!localStorage.getItem('authUserCache');
    const authButtons = document.getElementById('authButtons');
    const mobileAuthButtons = document.getElementById('mobileAuthButtons');
    const userMenu = document.getElementById('userMenu');
    
    if (hasCachedUser) {
        if (authButtons) authButtons.classList.add('d-none');
        if (mobileAuthButtons) mobileAuthButtons.classList.add('d-none');
        if (userMenu) userMenu.classList.add('d-none'); // AuthManager will show when currentUser is ready
    } else {
        if (authButtons) {
            authButtons.classList.remove('d-none');
        }
        if (userMenu) userMenu.classList.add('d-none');
    }
}

    // Setup user menu functionality (called after navbar is injected to bind logout, etc.)
function setupUserMenu() {
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', (e) => {
            e.preventDefault();
            logout();
        });
    }
}

function updateFooterYear() {
    try {
        const yearEl = document.getElementById('footer-year');
        if (yearEl) yearEl.textContent = new Date().getFullYear();
    } catch (e) {}
}

const AUTH_ME_CACHE_KEY = 'authMeSessionCache';
const AUTH_ME_CACHE_TTL_MS = 60 * 1000;

// Load user data
async function loadUserData() {
    try {
        try {
            const cachedRaw = sessionStorage.getItem(AUTH_ME_CACHE_KEY);
            if (cachedRaw) {
                const cached = JSON.parse(cachedRaw);
                if (cached && cached.expiresAt > Date.now() && cached.profile) {
                    let cacheOk = true;
                    try {
                        const localRaw = localStorage.getItem('authUserCache');
                        if (localRaw) {
                            const localUser = JSON.parse(localRaw);
                            if (localUser && localUser.id && Number(localUser.id) !== Number(cached.profile.id)) {
                                cacheOk = false;
                            }
                        }
                    } catch (_) { /* ignore */ }
                    if (cacheOk) {
                        updateUserMenu(cached.profile);
                        return;
                    }
                    sessionStorage.removeItem(AUTH_ME_CACHE_KEY);
                }
            }
        } catch (_) { /* ignore */ }

        const response = await fetch('/api/auth/me', {
            credentials: 'same-origin'
        });
        
        if (response.ok) {
            const data = await response.json();
            const profile = data.user || data;
            try {
                sessionStorage.setItem(AUTH_ME_CACHE_KEY, JSON.stringify({
                    profile,
                    expiresAt: Date.now() + AUTH_ME_CACHE_TTL_MS
                }));
            } catch (_) { /* ignore */ }
            updateUserMenu(profile);
        } else if (response.status === 401 || response.status === 403) {
            // Cookie invalid or expired
            try {
                localStorage.removeItem('authUserCache');
                sessionStorage.removeItem(AUTH_ME_CACHE_KEY);
            } catch(e) {}
            updateAuthButtonsVisibility();
        } else {
            // Transient server error — keep any cached profile; show soft notice once.
            try {
                if (!sessionStorage.getItem('authMeNetworkWarned')) {
                    sessionStorage.setItem('authMeNetworkWarned', '1');
                    if (window.toast && typeof window.toast.info === 'function') {
                        window.toast.info('Could not refresh your session. Some account features may be unavailable.', 5000);
                    }
                }
            } catch (_) { /* ignore */ }
        }
    } catch (_) {
        try {
            if (!sessionStorage.getItem('authMeNetworkWarned')) {
                sessionStorage.setItem('authMeNetworkWarned', '1');
                if (window.toast && typeof window.toast.info === 'function') {
                    window.toast.info('Network issue while checking sign-in status.', 5000);
                }
            }
        } catch (e) { /* ignore */ }
    }
}

document.addEventListener('auth-verified', () => {
    try { sessionStorage.removeItem(AUTH_ME_CACHE_KEY); } catch (_) { /* ignore */ }
    loadUserData();
});

document.addEventListener('auth-logout', () => {
    try { sessionStorage.removeItem(AUTH_ME_CACHE_KEY); } catch (_) { /* ignore */ }
    updateAuthButtonsVisibility();
});

// Update user menu with user data (no profile picture or username in navbar)
function updateUserMenu(user) {
    const adminOnly = document.querySelector('.admin-only');
    const publicProfileLink = document.getElementById('publicProfileLink');
    if (publicProfileLink && user && user.username) {
        publicProfileLink.href = `/user/${user.username}`;
    }
    // Admin nav visibility is handled by AuthManager.refreshNavbarPermissionLinks()
}

// Logout function
function logout() {
    try {
        localStorage.removeItem('authUserCache');
        localStorage.removeItem('authSessionStart');
        sessionStorage.removeItem(AUTH_ME_CACHE_KEY);
    } catch(e) {}
    updateAuthButtonsVisibility();
    
    // Clear httpOnly cookie via server endpoint
    fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin'
    }).catch(() => {});
    
    window.location.href = '/';
}

// Add scroll animation for elements
const observerOptions = {
    root: null,
    rootMargin: '0px',
    threshold: 0.1
};

const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
        if (entry.isIntersecting) {
            entry.target.classList.add('fade-in');
            observer.unobserve(entry.target);
        }
    });
}, observerOptions);

document.querySelectorAll('.post-card, .team-member, .about-section').forEach(el => {
    observer.observe(el);
});

// Theme is initialized automatically by theme.js

function _homeEsc(v) {
    if (v == null) return '';
    const d = document.createElement('div');
    d.textContent = String(v);
    return d.innerHTML;
}

function _homeResolvePostImage(raw) {
    const value = String(raw || '').trim();
    if (!value) return '/assets/default-post.svg';
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('//')) return '/assets/default-post.svg';
    if (value.startsWith('/')) return value;
    if (/^uploads\//i.test(value)) return `/${value}`;
    return `/uploads/${value.replace(/^\/+/, '')}`;
}

function _formatHomeCoauthors(coauthors) {
    if (!Array.isArray(coauthors) || coauthors.length === 0) return '';
    return coauthors.map((c) => {
        const username = _homeEsc(c.username || '');
        const label = _homeEsc(c.display_name || c.username || '');
        return `<a href="/user/${username}" class="post-coauthor-link">${label}</a>`;
    }).join(', ');
}

function _formatHomeCoauthorsPlain(coauthors) {
    if (!Array.isArray(coauthors) || coauthors.length === 0) return '';
    return coauthors.map((c) => _homeEsc(c.display_name || c.username || '')).filter(Boolean).join(', ');
}

function _formatHomeAuthorLine(post) {
    const authorName = _homeEsc(post.author_display_name || post.author_username || '');
    const authorUsername = _homeEsc(post.author_username || '');
    const coHtml = _formatHomeCoauthors(post.coauthors);
    if (!authorUsername) return '';
    let html = `<a href="/user/${authorUsername}" class="blog-card-author-link">${authorName}</a>`;
    if (coHtml) html += `<span class="blog-card-coauthors"> + ${coHtml}</span>`;
    return html;
}

function _formatHomeDate(iso) {
    if (!iso) return '';
    try {
        return new Date(iso).toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
    } catch (_) {
        return '';
    }
}

function _homeReadingMinutes(text) {
    const words = String(text || '').split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.ceil(words / 200));
}

function _renderHomePosts(containerId, posts, options) {
    const opts = options || {};
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!Array.isArray(posts) || posts.length === 0) {
        container.innerHTML = `
            <div class="home-empty">
                <p>No posts yet.</p>
            </div>
        `;
        return;
    }
    container.innerHTML = posts.map((post, index) => {
        const slug = _homeEsc(post.slug || '');
        const title = _homeEsc(post.title || 'Untitled');
        const category = _homeEsc(post.category || 'General');
        const excerpt = _homeEsc(post.excerpt || '').slice(0, 140);
        const image = _homeResolvePostImage(post.featured_image);
        const authorLine = _formatHomeAuthorLine(post);
        const dateIso = _homeEsc(post.published_at || post.created_at || '');
        const dateLabel = _formatHomeDate(post.published_at || post.created_at);
        const reactions = Number(post.reaction_count) || 0;
        const comments = Number(post.comment_count) || 0;
        const views = Number(post.view_count) || 0;
        const excerptHtml = excerpt ? `<p>${excerpt}</p>` : '';
        const footerHtml = (dateLabel || authorLine)
            ? `<div class="blog-card-footer home-post-card-footer">
                ${dateLabel ? `<time class="blog-card-date" datetime="${dateIso}">${_homeEsc(dateLabel)}</time>` : '<span></span>'}
                ${authorLine ? `<div class="blog-card-authors">${authorLine}</div>` : ''}
            </div>`
            : '';
        return `
            <article class="home-post-card">
                <a href="/blogs/${slug}" class="home-post-card-link" aria-label="Read ${title}">
                    <div class="home-post-card-media">
                        <img src="${_homeEsc(image)}" alt="" loading="lazy" decoding="async" data-fallback-src="/assets/default-post.svg" />
                    </div>
                    <div class="home-post-card-body">
                        <span class="home-post-card-category">${category}</span>
                        <h3>${title}</h3>
                        ${excerptHtml}
                        <footer class="home-post-card-stats" aria-label="Post engagement">
                            <span class="card-stat card-stat--reactions" title="Reactions"><i class="fas fa-heart" aria-hidden="true"></i><span>${reactions}</span></span>
                            <span class="card-stat card-stat--comments" title="Comments"><i class="fas fa-comment" aria-hidden="true"></i><span>${comments}</span></span>
                            <span class="card-stat card-stat--views" title="Views"><i class="fas fa-eye" aria-hidden="true"></i><span>${views}</span></span>
                        </footer>
                    </div>
                </a>
                ${footerHtml}
            </article>
        `;
    }).join('');
    if (typeof bindImgFallbacks === 'function') bindImgFallbacks(container);
}

async function _fetchHomePosts(url) {
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Failed to load ${url}`);
    return response.json();
}

async function _isHomeUserSignedIn() {
    if (!localStorage.getItem('authUserCache')) return false;
    try {
        const response = await fetch('/api/auth/me', { credentials: 'same-origin' });
        if (!response.ok) return false;
        const data = await response.json();
        return !!(data && data.user && data.user.id);
    } catch (_) {
        return false;
    }
}

function _homeSkeletonMarkup(count) {
    const card = `
        <div class="home-skeleton-card" aria-hidden="true">
            <div class="home-skeleton-media"></div>
            <div class="home-skeleton-body">
                <div class="home-skeleton-line w-80"></div>
                <div class="home-skeleton-line w-60"></div>
            </div>
        </div>`;
    return Array.from({ length: count || 3 }, () => card).join('');
}

async function loadHomepageFeeds() {
    if (window.location.pathname !== '/' && window.location.pathname !== '/index.html') return;

    const recommendedSection = document.getElementById('recommendedSection');
    const recommendedGrid = document.getElementById('recommendedPostsGrid');

    try {
        const [featured, trending] = await Promise.all([
            _fetchHomePosts('/api/posts/featured?limit=3'),
            _fetchHomePosts('/api/posts/trending?limit=6'),
        ]);
        _renderHomePosts('featuredPostsGrid', featured.posts || []);
        _renderHomePosts('trendingPostsGrid', trending.posts || []);

        const signedIn = await _isHomeUserSignedIn();
        if (signedIn && recommendedSection && recommendedGrid) {
            recommendedSection.hidden = false;
            recommendedGrid.innerHTML = _homeSkeletonMarkup(3);
            const recommended = await _fetchHomePosts('/api/posts/recommended?limit=6');
            _renderHomePosts('recommendedPostsGrid', recommended.posts || []);
        } else if (recommendedSection) {
            recommendedSection.hidden = true;
        }
    } catch (_) {
        // Keep homepage resilient if API temporarily fails.
    }
}

document.addEventListener('DOMContentLoaded', () => {
    loadHomepageFeeds();
});


// Modern Mutation Observer (replaces deprecated DOMNodeInserted)
const mutationObserver = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
        if (mutation.type === 'childList') {
            // Handle new nodes being added
            mutation.addedNodes.forEach((node) => {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    if (node.tagName === 'FOOTER' || node.querySelector?.('footer')) {
                        if (typeof updateFooterYear === 'function') updateFooterYear();
                    }
                }
            });
        }
    });
});

// Start observing
mutationObserver.observe(document.body, {
    childList: true,
    subtree: true
});