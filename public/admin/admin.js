// Legacy admin monolith SPA — not referenced by split HTML pages under public/admin/*.html.
// Preferred client split: admin-common.js (auth/shell), admin-utils.js (pure helpers),
// then feature scripts (admin-dashboard.js, admin-posts.js, admin-users.js, …).
// If you load this file, include /admin/admin-utils.js before it.
//
// Server twin: routes/admin.js — prefer new endpoints in lib/* (admin-terminal-rbac,
// admin-mfa-disable, post-counts, analytics-cache) over growing this router file.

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

class AdminPanel {
    escapeHtml(v) { return _adminEscapeHtml(v); }
    escapeAttr(v) { return _adminEscapeAttr(v); }
    safeUrl(v, fallback) { return _adminSafeUrl(v, fallback); }

    constructor() {
        this.currentPage = 'dashboard';
        this.authToken = null;
        this.currentEditingUser = null;
        this.quill = null;
        this.currentPostId = null;
        this.authTimeout = null;
        this.waitCount = 0;
        
        this.waitForAuthManager();
        
        // Fallback: redirect to login if authManager doesn't load within 10 seconds
        this.authTimeout = setTimeout(() => {
            console.log('Admin: AuthManager timeout after 10 seconds, redirecting to login');
            console.log('Admin: window.authManager exists:', !!window.authManager);
            sessionStorage.setItem('redirectAfterLogin', window.__ADMIN_BASE_PATH__ || '/admin');
            window.location.href = '/login';
        }, 10000);
    }
    
    waitForAuthManager() {
        this.waitCount++;
        console.log(`Admin: Waiting for authManager... (attempt ${this.waitCount})`);
        console.log('Admin: window.authManager exists:', !!window.authManager);
        
        if (window.authManager) {
            console.log('Admin: authManager found!');
            // Clear the timeout since authManager was found
            if (this.authTimeout) {
                clearTimeout(this.authTimeout);
                this.authTimeout = null;
            }
            this.authToken = window.authManager.getAuthToken();
            console.log('Admin: Auth via httpOnly cookie (no JS token)');

            this.init();
        } else {
            console.log('Admin: authManager not found, waiting...');
            // Wait for authManager to be initialized, but don't wait forever
            if (this.waitCount < 100) { // Max 10 seconds (100 * 100ms)
                setTimeout(() => this.waitForAuthManager(), 100);
            } else {
                console.log('Admin: Max wait attempts reached, redirecting to login');
                sessionStorage.setItem('redirectAfterLogin', window.__ADMIN_BASE_PATH__ || '/admin');
                window.location.href = '/login';
            }
        }
    }
    
    init() {
        this.checkAuth();
        this.setupEventListeners();
        this.setupQuillEditor();
        // Dashboard will be loaded after admin role confirmation
    }
    
    checkAuth() {
        console.log('Admin page: checkAuth called');

        console.log('Verifying session via /api/auth/me...');
        fetch('/api/auth/me', {
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
        })
        .then(response => {
            console.log('Auth me response status:', response.status);
            return response.json();
        })
        .then(data => {
            console.log('Auth me response data:', data);
            if (data.user) {
                this.currentUser = data.user;
                console.log('Current user loaded:', this.currentUser);
                // Check if user has admin role
                this.checkAdminRole();
            } else {
                console.log('No user data, redirecting to login');
                sessionStorage.setItem('redirectAfterLogin', window.__ADMIN_BASE_PATH__ || '/admin');
                window.location.href = '/login';
            }
        })
        .catch((error) => {
            console.error('Auth me error:', error);
            console.log('Authentication failed, redirecting to login');
            sessionStorage.setItem('redirectAfterLogin', window.__ADMIN_BASE_PATH__ || '/admin');
            window.location.href = '/login';
        });
    }
    
    async checkAdminRole() {
        try {
            console.log('Checking admin permissions for user:', this.currentUser);
            console.log('Auth token:', this.authToken ? 'Present' : 'Missing');
            
            const response = await fetch('/api/admin/check-admin', {
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
            });
            
            console.log('Admin check response status:', response.status);
            
            if (response.ok) {
                const data = await response.json();
                console.log('Admin check response data:', data);
                if (data.isAdmin) {
                    console.log('User has admin access, proceeding...');
                    this.updateUserInfo();
                    // Only load dashboard after authentication is confirmed
                    this.loadDashboard();
                    // Show dashboard page by default
                    this.showPage('dashboard');
                } else {
                    console.log('User does not have admin access permission, redirecting...');
                    this.showAccessDenied();
                }
            } else {
                console.log('Admin check failed, redirecting...');
                this.redirectToMainSite();
            }
        } catch (error) {
            console.error('Error checking admin permissions:', error);
            this.redirectToMainSite();
        }
    }
    
    showAccessDenied() {
        // If user is authenticated but doesn't have admin privileges, redirect to main site
        // If user is not authenticated, redirect to login
        if (this.currentUser) {
            console.log('User is authenticated but lacks admin privileges, redirecting to main site');
            this.redirectToMainSite();
        } else {
            console.log('User is not authenticated, redirecting to login');
            sessionStorage.setItem('redirectAfterLogin', window.__ADMIN_BASE_PATH__ || '/admin');
            window.location.href = '/login';
        }
    }
    
    redirectToMainSite() {
        // Clear any stored redirect
        sessionStorage.removeItem('redirectAfterLogin');
        // Redirect to main site instead of logging out
        window.location.href = '/';
    }
    
    setupEventListeners() {
        // Navigation buttons
        document.querySelectorAll('.nav-link').forEach(link => {
            link.addEventListener('click', (e) => {
                e.preventDefault();
                this.showPage(link.dataset.page);
                
                // Close mobile menu after navigation
                const sidebar = document.getElementById('adminSidebar');
                if (sidebar && window.innerWidth <= 768) {
                    sidebar.classList.remove('show');
                }
            });
        });

        // Mobile menu is handled by AdminPanel.initMobileMenu in admin-common.js
        // (sidebar is loaded async — do not bind here against a missing #adminSidebar).
        if (typeof this.initMobileMenu === 'function') {
            this.initMobileMenu();
        }

        // Logout button - check if exists
        const logoutBtn = document.getElementById('logout-btn');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', (e) => {
                e.preventDefault();
                this.logout();
            });
        }

        // New post button - check if exists
        const newPostBtn = document.getElementById('new-post-btn');
        if (newPostBtn) {
            newPostBtn.addEventListener('click', () => {
                this.openPostModal();
            });
        }

        // Post form - check if exists
        const postForm = document.getElementById('postForm');
        if (postForm) {
            postForm.addEventListener('submit', (e) => {
                e.preventDefault();
                this.savePost();
            });
        }

        // Image preview - check if exists
        const postImage = document.getElementById('postImage');
        if (postImage) {
            postImage.addEventListener('change', (e) => {
                this.handleImagePreview(e);
            });
        }

        // Excerpt character count - check if exists
        const postExcerpt = document.getElementById('postExcerpt');
        if (postExcerpt) {
            postExcerpt.addEventListener('input', (e) => {
                const count = e.target.value.length;
                const excerptCount = document.getElementById('excerptCount');
                if (excerptCount) {
                    excerptCount.textContent = count;
                }
            });
        }

        // Role form - check if exists
        const roleForm = document.getElementById('roleForm');
        if (roleForm) {
            roleForm.addEventListener('submit', (e) => {
                e.preventDefault();
                this.saveRole();
            });
        }

        // Close modals when clicking outside
        window.addEventListener('click', (e) => {
            if (e.target.classList.contains('modal')) {
                this.closeModals();
            }
        });

        // Escape key to close modals
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.closeModals();
            }
        });

        // Event delegation for dynamic buttons
        document.addEventListener('click', (e) => {
            const target = e.target instanceof Element
                ? e.target.closest('[data-action]')
                : (e.target && e.target.parentElement ? e.target.parentElement.closest('[data-action]') : null);
            if (!target) return;
            
            const action = target.dataset.action;
            
            switch(action) {
                case 'edit-post':
                    this.editPost(parseInt(target.dataset.postId));
                    break;
                case 'delete-post':
                    this.deletePost(parseInt(target.dataset.postId));
                    break;
                case 'edit-user':
                    this.editUser(parseInt(target.dataset.userId));
                    break;
                case 'delete-comment':
                    this.deleteComment(parseInt(target.dataset.commentId));
                    break;
                case 'toggle-comment-visibility':
                    this.toggleCommentVisibility(parseInt(target.dataset.commentId), target.dataset.hide === 'true');
                    break;
                case 'toggle-wall-message-visibility':
                    this.toggleWallMessageVisibility(parseInt(target.dataset.messageId), target.dataset.hide === 'true');
                    break;
                case 'close-modal':
                    this.closeModals();
                    break;
                case 'verify-user':
                    this.verifyUser();
                    break;
                case 'toggle-ban':
                    this.toggleUserBan();
                    break;
                case 'delete-user':
                    this.deleteUser();
                    break;
                case 'add-role':
                    this.addRoleToUser();
                    break;
                case 'new-role':
                    this.openRoleModal();
                    break;
                case 'edit-role':
                    this.openRoleModal(parseInt(target.dataset.roleId));
                    break;
                case 'delete-role':
                    this.deleteRole(parseInt(target.dataset.roleId));
                    break;
            }
        });

        // User edit form
        const userEditForm = document.getElementById('userEditForm');
        if (userEditForm) {
            userEditForm.addEventListener('submit', (e) => {
                e.preventDefault();
                this.saveUserChanges();
            });
        }

        // User action buttons
        const verifyUserBtn = document.getElementById('verifyUserBtn');
        if (verifyUserBtn) {
            verifyUserBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.verifyUser(this.currentEditingUser.id);
                }
            });
        }

        const toggleBanBtn = document.getElementById('toggleBanBtn');
        if (toggleBanBtn) {
            toggleBanBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.toggleUserBan(this.currentEditingUser.id);
                }
            });
        }

        const deactivateUserBtn = document.getElementById('deactivateUserBtn');
        if (deactivateUserBtn) {
            deactivateUserBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.deactivateUser();
                }
            });
        }

        const reactivateUserBtn = document.getElementById('reactivateUserBtn');
        if (reactivateUserBtn) {
            reactivateUserBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.reactivateUser();
                }
            });
        }
    }
    
    setupQuillEditor() {
        // Suppress Quill.js DOMNodeInserted deprecation warnings
        const originalWarn = console.warn;
        const originalError = console.error;
        
        console.warn = function(...args) {
            if (args[0] && typeof args[0] === 'string' && 
                (args[0].includes('DOMNodeInserted') || args[0].includes('scroll.js') || 
                 args[0].includes('Deprecation') || args[0].includes('mutation event'))) {
                return; // Suppress Quill.js deprecation warnings
            }
            originalWarn.apply(console, args);
        };
        
        console.error = function(...args) {
            if (args[0] && typeof args[0] === 'string' && 
                (args[0].includes('DOMNodeInserted') || args[0].includes('scroll.js') || 
                 args[0].includes('Deprecation') || args[0].includes('mutation event'))) {
                return; // Suppress Quill.js deprecation warnings
            }
            originalError.apply(console, args);
        };

        try {
            this.quill = new Quill('#editor', {
                theme: 'snow',
                modules: {
                    toolbar: [
                        [{ 'header': [1, 2, 3, false] }],
                        ['bold', 'italic', 'underline', 'strike'],
                        [{ 'color': [] }, { 'background': [] }],
                        [{ 'list': 'ordered'}, { 'list': 'bullet' }],
                        [{ 'align': [] }],
                        ['link', 'image', 'blockquote', 'code-block'],
                        ['clean']
                    ]
                },
                placeholder: 'Write your post content here...'
            });
            this.ensureEmojiToolbarButton();
        } catch (error) {
            console.error('Error setting up Quill editor:', error);
        }
    }

    ensureEmojiToolbarButton() {
        if (!this.quill) return;
        const toolbar = this.quill.getModule('toolbar')?.container;
        if (!toolbar) return;
        if (toolbar.querySelector('.emoji-toolbar-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ql-formats emoji-toolbar-btn';
        btn.textContent = '😀';
        btn.setAttribute('aria-label', 'Insert emoji');
        btn.addEventListener('click', () => this.insertEmojiInAdminEditor(btn));
        toolbar.appendChild(btn);
    }

    insertEmojiInAdminEditor(toolbarBtn = null) {
        if (!this.quill) return;
        const insert = (picked) => {
            const range = this.quill.getSelection(true);
            const insertAt = range ? range.index : this.quill.getLength();
            this.quill.insertText(insertAt, picked, 'user');
            this.quill.setSelection(insertAt + picked.length, 0, 'user');
        };

        if (window.openEmojiPicker && toolbarBtn) {
            window.openEmojiPicker(toolbarBtn, insert);
            return;
        }

        const fallback = window.prompt('Enter emoji');
        if (fallback) insert(fallback);
    }
    
    showPage(page) {
        // Update navigation
        document.querySelectorAll('.nav-link').forEach(link => {
            if (link && link.classList) {
                link.classList.remove('active');
            }
        });
        const activeLink = document.querySelector(`[data-page="${page}"]`);
        if (activeLink && activeLink.classList) {
            activeLink.classList.add('active');
        }
        
        // Update page title
        const pageTitle = document.getElementById('pageTitle');
        if (pageTitle) {
            const titles = {
                dashboard: 'Dashboard',
                posts: 'Manage Posts',
                users: 'Manage Users',
                comments: 'Manage Comments',
                analytics: 'Analytics Dashboard',
                userActivity: 'User Activity Monitor',
                roles: 'Manage Roles'
            };
            pageTitle.textContent = titles[page] || 'Admin Panel';
        }
        
        // Show page
        document.querySelectorAll('.page-content').forEach(p => {
            if (p && p.style) {
                p.style.display = 'none';
            }
        });
        
        // Handle special case for userActivity page
        const pageId = page === 'userActivity' ? 'userActivityPage' : `${page}Page`;
        const pageElement = document.getElementById(pageId);
        
        if (pageElement && pageElement.style) {
            pageElement.style.display = 'block';
        } else {
            console.error(`Page element with ID '${pageId}' not found or has no style property`);
        }
        
        // Load page data
        switch(page) {
            case 'dashboard':
                this.loadDashboard();
                break;
            case 'posts':
                this.loadPosts();
                break;
            case 'users':
                this.loadUsers();
                break;
            case 'roles':
                this.loadRoles();
                break;
            case 'comments':
                this.loadComments();
                this.loadCommentsPostSelector();
                break;
            case 'wallComments':
                this.loadWallComments();
                this.loadWallUserSelector();
                break;
            case 'analytics':
                this.loadAnalytics();
                break;
            case 'userActivity':
                this.loadUserActivity();
                break;
        }
    }
    
    updateUserInfo() {
        // Update user info in UI if needed
        console.log('Current user:', this.currentUser);
    }
    
    logout() {
        this.authToken = null;
        this.currentUser = null;
        if (window.authManager) {
            window.authManager.logout();
        } else {
            sessionStorage.clear();
            window.location.href = '/login';
        }
    }
    
    // Dashboard
    async loadDashboard() {
        try {
            console.log('Loading dashboard data...');
            
            // Show loading state
            this.showDashboardLoading();
            
            // First, check if server is responding
            try {
                const healthCheck = await fetch('/api/auth/me', {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                });
                console.log('Health check status:', healthCheck.status);
            } catch (error) {
                console.error('Server health check failed:', error);
            }
            
            // Make API calls with individual error handling and retry logic
            let dashboardData = null, postsData = null, usersData = null, commentsData = null;
            
            const fetchWithRetry = async (url, options, maxRetries = 2) => {
                for (let i = 0; i <= maxRetries; i++) {
                    try {
                        const controller = new AbortController();
                        const timeoutId = setTimeout(() => controller.abort(), 5000); // 5 second timeout
                        
                        const response = await fetch(url, {
                            ...options,
                            signal: controller.signal
                        });
                        
                        clearTimeout(timeoutId);
                        return response;
                    } catch (error) {
                        if (i === maxRetries) throw error;
                        console.log(`Retry ${i + 1} for ${url}`);
                        await new Promise(resolve => setTimeout(resolve, 1000 * (i + 1))); // Exponential backoff
                    }
                }
            };
            
            try {
                console.log('Fetching dashboard data...');
                const dashboardResponse = await fetchWithRetry('/api/admin/dashboard', {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                });
                console.log('Dashboard response status:', dashboardResponse.status);
                if (dashboardResponse.ok) {
                    dashboardData = await dashboardResponse.json();
                    console.log('Dashboard data loaded:', dashboardData);
                } else {
                    console.error('Dashboard API error:', dashboardResponse.status);
                }
            } catch (error) {
                console.error('Dashboard fetch error:', error);
            }
            
            try {
                const postsResponse = await fetchWithRetry('/api/admin/posts?limit=5', {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                });
                if (postsResponse.ok) {
                    postsData = await postsResponse.json();
                } else {
                    console.error('Posts API error:', postsResponse.status);
                }
            } catch (error) {
                console.error('Posts fetch error:', error);
            }
            
            try {
                const usersResponse = await fetchWithRetry('/api/admin/users?limit=5', {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                });
                if (usersResponse.ok) {
                    usersData = await usersResponse.json();
                } else {
                    console.error('Users API error:', usersResponse.status);
                }
            } catch (error) {
                console.error('Users fetch error:', error);
            }
            
            try {
                const commentsResponse = await fetchWithRetry('/api/admin/comments?limit=5', {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                });
                if (commentsResponse.ok) {
                    commentsData = await commentsResponse.json();
                } else {
                    console.error('Comments API error:', commentsResponse.status);
                }
            } catch (error) {
                console.error('Comments fetch error:', error);
            }

            if (dashboardData) {
                this.updateDashboardStats(dashboardData.stats);
                this.updateRecentActivity(dashboardData.recentActivity || []);
            }

            if (postsData) {
                this.updateRecentPosts(postsData.posts || []);
            }

            if (usersData) {
                this.updateRecentUsers(usersData.users || []);
            }

            if (commentsData) {
                this.updateRecentComments(commentsData.comments || []);
            }

            // Hide loading screen after dashboard loads
            const loadingScreen = document.getElementById('loadingScreen');
            if (loadingScreen) {
                loadingScreen.classList.add('hidden');
                setTimeout(() => {
                    loadingScreen.style.display = 'none';
                }, 500);
            }

        } catch (error) {
            console.error('Dashboard load error:', error);
            
            // Show error state
            this.showDashboardError();
            
            // Show fallback data if available
            this.showFallbackDashboard();
            
            // Hide loading screen even on error
            const loadingScreen = document.getElementById('loadingScreen');
            if (loadingScreen) {
                loadingScreen.classList.add('hidden');
                setTimeout(() => {
                    loadingScreen.style.display = 'none';
                }, 500);
            }
        }
    }
    
    showDashboardLoading() {
        // Show loading state for stats
        const elements = {
            totalUsers: document.getElementById('totalUsers'),
            totalPosts: document.getElementById('totalPosts'),
            totalComments: document.getElementById('totalComments'),
            totalViews: document.getElementById('totalViews')
        };

        if (elements.totalUsers) elements.totalUsers.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        if (elements.totalPosts) elements.totalPosts.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        if (elements.totalComments) elements.totalComments.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        if (elements.totalViews) elements.totalViews.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

        // Show loading state for content areas
        const containers = ['recentActivity', 'recentPosts', 'recentUsers', 'recentComments'];
        containers.forEach(containerId => {
            const container = document.getElementById(containerId);
            if (container) {
                container.innerHTML = '<div class="loading-placeholder"><i class="fas fa-spinner fa-spin"></i> Loading...</div>';
            }
        });
    }

    showDashboardError() {
        // Show error state for stats
        const elements = {
            totalUsers: document.getElementById('totalUsers'),
            totalPosts: document.getElementById('totalPosts'),
            totalComments: document.getElementById('totalComments'),
            totalViews: document.getElementById('totalViews')
        };

        if (elements.totalUsers) elements.totalUsers.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
        if (elements.totalPosts) elements.totalPosts.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
        if (elements.totalComments) elements.totalComments.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
        if (elements.totalViews) elements.totalViews.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';

        // Show error state for content areas
        const containers = ['recentActivity', 'recentPosts', 'recentUsers', 'recentComments'];
        containers.forEach(containerId => {
            const container = document.getElementById(containerId);
            if (container) {
                container.innerHTML = `
                    <div class="error-placeholder">
                        <i class="fas fa-exclamation-triangle"></i> 
                        Failed to load data
                        <button class="btn btn-sm btn-primary" data-action="admin-call" data-target="adminPanel" data-method="loadDashboard">
                            <i class="fas fa-redo"></i> Retry
                        </button>
                    </div>
                `;
            }
        });
    }
    
    showFallbackDashboard() {
        // Show fallback data when API fails
        const elements = {
            totalUsers: document.getElementById('totalUsers'),
            totalPosts: document.getElementById('totalPosts'),
            totalComments: document.getElementById('totalComments'),
            totalViews: document.getElementById('totalViews')
        };

        if (elements.totalUsers) elements.totalUsers.innerHTML = '<i class="fas fa-info-circle"></i> Loading...';
        if (elements.totalPosts) elements.totalPosts.innerHTML = '<i class="fas fa-info-circle"></i> Loading...';
        if (elements.totalComments) elements.totalComments.innerHTML = '<i class="fas fa-info-circle"></i> Loading...';
        if (elements.totalViews) elements.totalViews.innerHTML = '<i class="fas fa-info-circle"></i> Loading...';

        // Show fallback content areas
        const containers = ['recentActivity', 'recentPosts', 'recentUsers', 'recentComments'];
        containers.forEach(containerId => {
            const container = document.getElementById(containerId);
            if (container) {
                container.innerHTML = '<div class="loading-placeholder"><i class="fas fa-spinner fa-spin"></i> Loading data...</div>';
            }
        });
    }

    updateDashboardStats(stats) {
        const elements = {
            totalUsers: document.getElementById('totalUsers'),
            totalPosts: document.getElementById('totalPosts'),
            totalComments: document.getElementById('totalComments'),
            totalViews: document.getElementById('totalViews')
        };

        if (elements.totalUsers) elements.totalUsers.textContent = stats.totalUsers || 0;
        if (elements.totalPosts) elements.totalPosts.textContent = stats.totalPosts || 0;
        if (elements.totalComments) elements.totalComments.textContent = stats.totalComments || 0;
        if (elements.totalViews) elements.totalViews.textContent = stats.totalViews || 0;
    }
    
    updateRecentActivity(posts) {
        const container = document.getElementById('recentActivity');
        if (!container) return;
        
        container.innerHTML = posts.map(post => `
            <div class="activity-item">
                <div class="activity-icon">
                    <i class="fas fa-file-alt"></i>
                </div>
                <div class="activity-content">
                    <div class="activity-title">${_adminEscapeHtml(post.title)}</div>
                    <div class="activity-meta">
                        ${_adminEscapeHtml(new Date(post.created_at).toLocaleDateString())} • ${_adminEscapeHtml(post.status)}
                    </div>
                </div>
            </div>
        `).join('');
    }

    updateRecentPosts(posts) {
        const container = document.getElementById('recentPosts');
        if (!container) return;
        
        container.innerHTML = posts.map(post => `
            <div class="recent-item">
                <div class="recent-item-title">${_adminEscapeHtml(post.title)}</div>
                <div class="recent-item-meta">
                    ${_adminEscapeHtml(new Date(post.created_at).toLocaleDateString())} • ${_adminEscapeHtml(post.status)}
                </div>
            </div>
        `).join('');
    }

    updateRecentUsers(users) {
        const container = document.getElementById('recentUsers');
        if (!container) return;
        
        container.innerHTML = users.map(user => `
            <div class="recent-item">
                <div class="recent-item-title">${_adminEscapeHtml(user.display_name || user.username)}</div>
                <div class="recent-item-meta">
                    ${_adminEscapeHtml(new Date(user.created_at).toLocaleDateString())} • ${user.is_verified ? 'Verified' : 'Pending'}
                </div>
            </div>
        `).join('');
    }

    updateRecentComments(comments) {
        const container = document.getElementById('recentComments');
        if (!container) return;
        
        container.innerHTML = comments.map(comment => {
            const raw = String(comment.content || '');
            const preview = raw.substring(0, 50) + (raw.length > 50 ? '...' : '');
            return `
            <div class="recent-item">
                <div class="recent-item-title">${_adminEscapeHtml(preview)}</div>
                <div class="recent-item-meta">
                    ${_adminEscapeHtml(comment.username)} • ${_adminEscapeHtml(new Date(comment.created_at).toLocaleDateString())}
                </div>
            </div>
        `;
        }).join('');
    }
    
    // Posts
    async loadPosts() {
        try {
            const response = await fetch('/api/admin/posts', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.renderPosts(data.posts);
            }
        } catch (error) {
            console.error('Posts load error:', error);
        }
    }
    
    renderPosts(posts) {
        const container = document.getElementById('posts-grid');
        container.innerHTML = posts.map(post => {
            const safeImg = _adminEscapeAttr(_adminSafeUrl(post.image_url, '/assets/nobg.png'));
            const statusLabel = _adminEscapeHtml(post.status || '');
            const statusSlug = _adminCssToken(post.status);
            const postId = Number(post.id) || 0;
            return `
            <div class="post-card">
                <div class="post-image" data-bg-image="${safeImg}"></div>
                <div class="post-content">
                    <h3>${_adminEscapeHtml(post.title)}</h3>
                    <div class="post-meta">
                        <span><i class="fas fa-user"></i> ${_adminEscapeHtml(post.author_username)}</span>
                        <span><i class="fas fa-calendar"></i> ${_adminEscapeHtml(new Date(post.created_at).toLocaleDateString())}</span>
                        <span class="status-badge status-${statusSlug}">${statusLabel}</span>
                    </div>
                    <div class="post-actions">
                        <button class="btn btn-primary btn-sm" data-action="edit-post" data-post-id="${postId}">
                            <i class="fas fa-edit"></i> Edit
                        </button>
                        <button class="btn btn-danger btn-sm" data-action="delete-post" data-post-id="${postId}">
                            <i class="fas fa-trash"></i> Delete
                        </button>
                    </div>
                </div>
            </div>
        `;
        }).join('');
    }
    
    openPostModal(postId = null) {
        const modal = document.getElementById('postModal');
        if (modal) {
            modal.style.display = 'block';
            if (postId) {
                this.loadPostData(postId);
            } else {
                this.resetPostForm();
            }
        }
    }
    
    async loadPostData(postId) {
        try {
            console.log('Loading post data for ID:', postId);
            const response = await fetch(`/api/posts/id/${postId}`, {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            console.log('Post data response:', data);
            
            if (response.ok) {
                const post = data.post; // Extract post from response
                console.log('Post object:', post);
                
                // Update modal title
                const modalTitle = document.getElementById('postModalTitle');
                if (modalTitle) {
                    modalTitle.textContent = 'Edit Post';
                }
                
                // Store the post ID for saving
                this.currentPostId = postId;
                
                // Safely set form values with null checks
                const elements = {
                    title: document.getElementById('postTitle'),
                    category: document.getElementById('postCategory'),
                    status: document.getElementById('postStatus'),
                    excerpt: document.getElementById('postExcerpt'),
                    tags: document.getElementById('postTags')
                };

                // Set values only if elements exist
                if (elements.title) {
                    elements.title.value = post.title || '';
                    console.log('Set title:', post.title);
                }
                if (elements.category) {
                    elements.category.value = post.category || '';
                    console.log('Set category:', post.category);
                }
                if (elements.status) {
                    elements.status.value = post.status || 'draft';
                    console.log('Set status:', post.status);
                }
                if (elements.excerpt) {
                    elements.excerpt.value = post.excerpt || '';
                    console.log('Set excerpt:', post.excerpt);
                }
                
                // Handle tags - convert from JSON string to comma-separated string
                if (elements.tags) {
                    if (post.tags) {
                        try {
                            let tagsArray;
                            if (typeof post.tags === 'string') {
                                // Try to parse as JSON first
                                try {
                                    tagsArray = JSON.parse(post.tags);
                                } catch (e) {
                                    // If not JSON, treat as comma-separated string
                                    tagsArray = post.tags.split(',').map(tag => tag.trim()).filter(tag => tag);
                                }
                            } else if (Array.isArray(post.tags)) {
                                tagsArray = post.tags;
                            } else {
                                tagsArray = [];
                            }
                            
                            // Ensure we have an array and filter out empty strings
                            tagsArray = Array.isArray(tagsArray) 
                                ? tagsArray.filter(tag => tag && typeof tag === 'string' && tag.trim().length > 0)
                                : [];
                            
                            elements.tags.value = tagsArray.join(', ');
                            console.log('Set tags:', post.tags, '->', tagsArray, '->', elements.tags.value);
                        } catch (e) {
                            console.error('Error processing tags:', e);
                            elements.tags.value = '';
                        }
                    } else {
                        elements.tags.value = '';
                        console.log('Set tags (empty):', elements.tags.value);
                    }
                }
                
                // Update excerpt character count
                const excerptCount = document.getElementById('excerptCount');
                if (excerptCount) {
                    excerptCount.textContent = (post.excerpt || '').length;
                }
                
                // Set Quill content
                if (this.quill) {
                    this.quill.root.innerHTML = post.content || '';
                    console.log('Set Quill content:', post.content ? 'Content loaded' : 'No content');
                } else {
                    console.log('Quill not ready, waiting...');
                    // If Quill isn't ready, wait a bit and try again
                    setTimeout(() => {
                        if (this.quill) {
                            this.quill.root.innerHTML = post.content || '';
                            console.log('Set Quill content (delayed):', post.content ? 'Content loaded' : 'No content');
                        } else {
                            console.log('Quill still not ready after delay');
                        }
                    }, 100);
                }
                
                // Show image preview if exists
                const imagePreview = document.getElementById('imagePreview');
                if (imagePreview) {
                    const featured = _adminSafeUrl(post.featured_image, '');
                    if (featured) {
                        imagePreview.innerHTML = `<img src="${_adminEscapeAttr(featured)}" alt="Featured image" class="u-img-preview-200">`;
                    } else {
                        imagePreview.innerHTML = '<p>No image selected</p>';
                    }
                }
            } else {
                console.error('Post load error:', data.message);
            }
        } catch (error) {
            console.error('Post load error:', error);
        }
    }
    
    async savePost() {
        const form = document.getElementById('postForm');
        const formData = new FormData(form);
        
        // Remove the original tags field to avoid duplication
        formData.delete('tags');
        
        // Get content from Quill editor
        if (this.quill) {
            const content = this.quill.root.innerHTML;
            console.log('Post content length:', content.length, 'characters');
            formData.append('content', content);
        }
        
        // Get tags as array
        const tagsInput = document.getElementById('postTags');
        if (tagsInput && tagsInput.value.trim()) {
            const tags = tagsInput.value.split(',')
                .map(tag => tag.trim())
                .filter(tag => tag && tag.length > 0);
            console.log('Processing tags:', tagsInput.value, '->', tags);
            formData.append('tags', JSON.stringify(tags));
        } else {
            console.log('No tags provided, using empty array');
            formData.append('tags', JSON.stringify([]));
        }
        
        // Add image if selected
        const imageFile = document.getElementById('postImage').files[0];
        if (imageFile) {
            formData.append('image', imageFile);
        }
        
        try {
            const url = this.currentPostId ? `/api/posts/${this.currentPostId}` : '/api/posts';
            const method = this.currentPostId ? 'PUT' : 'POST';
            
            const response = await fetch(url, {
                method: method,
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                },
                body: formData
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.closeModals();
                this.loadPosts();
                window.toast.alert(this.currentPostId ? 'Post updated successfully!' : 'Post created successfully!');
            } else {
                window.toast.alert(formatAdminPostSaveError(data, 'Error saving post'));
            }
        } catch (error) {
            console.error('Post save error:', error);
            window.toast.alert(error.message || 'Error saving post');
        }
    }
    
    async deletePost(postId) {
        const confirmed = await window.toast.confirm('Are you sure you want to delete this post?', { title: 'Delete post', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await fetch(`/api/posts/${postId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                this.loadPosts();
                window.toast.alert('Post deleted successfully!');
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error deleting post');
            }
        } catch (error) {
            console.error('Post delete error:', error);
            window.toast.alert('Error deleting post');
        }
    }
    
    editPost(postId) {
        this.openPostModal(postId);
    }
    
    // Users
    async loadUsers() {
        try {
            const response = await fetch('/api/admin/users', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                const data = await response.json();
                this.renderUsers(data.users);
                
                // Load roles for all users in parallel
                const rolePromises = data.users.map(user => 
                    fetch(`/api/admin/users/${user.id}/roles`, {
                        headers: { 'Authorization': `Bearer ${this.authToken}` }
                    }).then(res => res.json()).catch(() => ({ roles: [] }))
                );
                
                const roleResults = await Promise.all(rolePromises);
                
                // Update user rows with role information
                roleResults.forEach((result, index) => {
                    const user = data.users[index];
                    if (result.roles) {
                        this.updateUserRoles(user.id, result.roles);
                    }
                });
            }
        } catch (error) {
            console.error('Users load error:', error);
        }
    }
    
    renderUsers(users) {
        const container = document.getElementById('usersTable');
        if (!container) return;
        
        container.innerHTML = `
            <thead>
                <tr>
                    <th>Avatar</th>
                    <th>Username</th>
                    <th>Email</th>
                    <th>Display Name</th>
                    <th>Roles</th>
                    <th>Status</th>
                    <th>Joined</th>
                    <th>Actions</th>
                </tr>
            </thead>
            <tbody>
                ${users.map(user => {
                    const uid = Number(user.id) || 0;
                    const avatarUrl = _adminSafeUrl(user.profile_picture, '');
                    const avatar = avatarUrl
                        ? `<img src="${_adminEscapeAttr(avatarUrl)}" alt="Avatar" />`
                        : `<i class="fas fa-user"></i>`;
                    return `
                    <tr data-user-id="${uid}">
                        <td>
                            <div class="user-avatar">
                                ${avatar}
                            </div>
                        </td>
                        <td>${_adminEscapeHtml(user.username)}</td>
                        <td>${_adminEscapeHtml(user.email)}</td>
                        <td>${_adminEscapeHtml(user.display_name || '-')}</td>
                        <td class="user-roles">
                            <div class="role-badges">
                                ${user.roles && user.roles.length > 0 ? user.roles.map(role => {
                                    const color = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(role.color || '') ? role.color : '#6B7280';
                                    return `<span class="role-badge" data-bg-color="${_adminEscapeAttr(color)}">${_adminEscapeHtml(role.name || '')}</span>`;
                                }).join('') : '<span class="no-roles">No roles</span>'}
                            </div>
                        </td>
                        <td>
                            <span class="status-badge ${user.is_banned ? 'banned' : user.is_deactivated ? 'deactivated' : 'active'}">
                                ${user.is_banned ? 'Banned' : user.is_deactivated ? 'Deactivated' : 'Active'}
                            </span>
                        </td>
                        <td>${_adminEscapeHtml(new Date(user.created_at).toLocaleDateString())}</td>
                        <td>
                            <div class="user-actions">
                                <button class="btn btn-sm btn-primary" data-action="admin-call" data-target="adminPanel" data-method="editUser" data-arg-0="${uid}">
                                    <i class="fas fa-edit"></i> Edit
                                </button>
                                <button class="btn btn-sm btn-info" data-action="admin-call" data-target="adminPanel" data-method="manageUserRoles" data-arg-0="${uid}">
                                    <i class="fas fa-user-tag"></i> Roles
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
                }).join('')}
            </tbody>
        `;
    }
    
    async editUser(userId) {
        try {
            const response = await fetch(`/api/admin/users/${userId}`, {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                const user = await response.json();
                this.currentEditingUser = user;
                this.renderUserDetails(user);
                this.loadUserSessionTime(userId);
                this.openUserModal();
            } else {
                console.error('Failed to load user details');
            }
        } catch (error) {
            console.error('Error loading user details:', error);
        }
    }

    async loadUserSessionTime(userId) {
        try {
            const response = await fetch(`/api/admin/users/${userId}/session-time`, {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                const sessionData = await response.json();
                this.renderSessionTime(sessionData);
            } else {
                console.error('Failed to load session time');
            }
        } catch (error) {
            console.error('Error loading session time:', error);
        }
    }

    renderSessionTime(sessionData) {
        console.log('Rendering session time:', sessionData);
        
        const totalSessionTimeElement = document.getElementById('totalSessionTime');
        const sessionCountElement = document.getElementById('sessionCount');
        const avgSessionTimeElement = document.getElementById('avgSessionTime');
        
        if (totalSessionTimeElement) {
            totalSessionTimeElement.textContent = sessionData.formatted_time || '0h 0m';
        }
        
        if (sessionCountElement) {
            sessionCountElement.textContent = sessionData.session_count || '0';
        }
        
        if (avgSessionTimeElement && sessionData.avg_session_seconds) {
            const avgMinutes = Math.floor(sessionData.avg_session_seconds / 60);
            const avgSeconds = sessionData.avg_session_seconds % 60;
            avgSessionTimeElement.textContent = `${avgMinutes}m ${avgSeconds}s`;
        } else if (avgSessionTimeElement) {
            avgSessionTimeElement.textContent = '0m 0s';
        }
    }

    renderUserDetails(user) {
        console.log('Rendering user details:', user);
        
        const userModalContent = document.getElementById('userModalContent');
        if (!userModalContent) {
            console.error('User modal content container not found');
            return;
        }
        
        // Parse social links
        let socialLinks = {};
        try {
            if (user.social_links) {
                if (typeof user.social_links === 'object') {
                    socialLinks = user.social_links;
                } else if (typeof user.social_links === 'string') {
                    socialLinks = JSON.parse(user.social_links);
                }
            }
        } catch (error) {
            console.warn('Error parsing social links:', error);
            socialLinks = {};
        }
        
        // Escape every user-controlled string before it reaches the DOM.
        const esc = _adminEscapeHtml;
        const escAttr = _adminEscapeAttr;
        const safeAvatar = _adminSafeUrl(user.profile_picture, '');
        const avatarHTML = safeAvatar
            ? `<img src="${escAttr(safeAvatar)}" alt="Avatar" />`
            : '<i class="fas fa-user"></i>';

        userModalContent.innerHTML = `
            <div class="modal-body">
                <div class="user-info-header">
                    <div class="user-avatar" id="modalUserAvatar">
                        ${avatarHTML}
                    </div>
                    <div class="user-info">
                        <h3 id="modalUserName">${esc(user.display_name || user.username || 'Unknown User')}</h3>
                        <p id="modalUserEmail">${esc(user.email || 'No email')}</p>
                        <span id="modalUserStatus" class="status-badge ${user.is_deactivated ? 'deactivated' : user.is_banned ? 'banned' : 'active'}">
                            ${user.is_deactivated ? 'Deactivated' : user.is_banned ? 'Banned' : 'Active'}
                        </span>
                    </div>
                </div>
                
                <form id="userEditForm">
                    <div class="form-row">
                        <div class="form-group">
                            <label for="editUsername">Username</label>
                            <input type="text" id="editUsername" name="username" value="${escAttr(user.username || '')}" required>
                        </div>
                        <div class="form-group">
                            <label for="editEmail">Email</label>
                            <input type="email" id="editEmail" name="email" value="${escAttr(user.email || '')}" required>
                        </div>
                    </div>
                    
                    <div class="form-row">
                        <div class="form-group">
                            <label for="editFirstName">First Name</label>
                            <input type="text" id="editFirstName" name="first_name" value="${escAttr(user.first_name || '')}">
                        </div>
                        <div class="form-group">
                            <label for="editLastName">Last Name</label>
                            <input type="text" id="editLastName" name="last_name" value="${escAttr(user.last_name || '')}">
                        </div>
                    </div>
                    
                    <div class="form-group">
                        <label for="editDisplayName">Display Name</label>
                        <input type="text" id="editDisplayName" name="display_name" value="${escAttr(user.display_name || '')}">
                    </div>
                    
                    <div class="form-group">
                        <label for="editBio">Bio</label>
                        <textarea id="editBio" name="bio" rows="3">${esc(user.bio || '')}</textarea>
                    </div>
                    
                    <div class="form-row">
                        <div class="form-group">
                            <label for="editWebsite">Website</label>
                            <input type="url" id="editWebsite" name="website" value="${escAttr(user.website || '')}">
                        </div>
                        <div class="form-group">
                            <label for="editLocation">Location</label>
                            <input type="text" id="editLocation" name="location" value="${escAttr(user.location || '')}">
                        </div>
                    </div>
                    
                    <h4>Social Links</h4>
                    <div class="form-row">
                        <div class="form-group">
                            <label for="editTwitter">Twitter</label>
                            <input type="url" id="editTwitter" name="twitter" value="${escAttr(socialLinks.twitter || '')}">
                        </div>
                        <div class="form-group">
                            <label for="editGitHub">GitHub</label>
                            <input type="url" id="editGitHub" name="github" value="${escAttr(socialLinks.github || '')}">
                        </div>
                    </div>
                    
                    <div class="form-row">
                        <div class="form-group">
                            <label for="editLinkedIn">LinkedIn</label>
                            <input type="url" id="editLinkedIn" name="linkedin" value="${escAttr(socialLinks.linkedin || '')}">
                        </div>
                        <div class="form-group">
                            <label for="editInstagram">Instagram</label>
                            <input type="url" id="editInstagram" name="instagram" value="${escAttr(socialLinks.instagram || '')}">
                        </div>
                    </div>
                    
                    <h4>Account Status</h4>
                    <div class="form-row">
                        <div class="form-group">
                            <label class="checkbox-label">
                                <input type="checkbox" id="editIsBanned" name="is_banned" ${user.is_banned ? 'checked' : ''}>
                                <span class="checkmark"></span>
                                Banned
                            </label>
                        </div>
                        <div class="form-group">
                            <label class="checkbox-label">
                                <input type="checkbox" id="editIsDeactivated" name="is_deactivated" ${user.is_deactivated ? 'checked' : ''}>
                                <span class="checkmark"></span>
                                Deactivated
                            </label>
                        </div>
                    </div>
                    
                    <div class="form-group">
                        <label for="editBanReason">Ban Reason</label>
                        <textarea id="editBanReason" name="ban_reason" rows="2">${esc(user.ban_reason || '')}</textarea>
                    </div>
                    
                    <div class="form-group">
                        <label for="editDeactivationReason">Deactivation Reason</label>
                        <textarea id="editDeactivationReason" name="deactivation_reason" rows="2">${esc(user.deactivation_reason || '')}</textarea>
                    </div>
                    
                    <h4>User Roles</h4>
                    <div class="user-roles-section">
                        <div class="add-role-form">
                            <select id="addRoleSelect" class="role-select">
                                <option value="">Select a role to add...</option>
                            </select>
                            <button type="button" class="btn btn-sm btn-primary" id="addRoleBtn">
                                <i class="fas fa-plus"></i> Add Role
                            </button>
                        </div>
                        <div class="current-roles" id="currentUserRoles">
                            <p class="no-roles">Loading roles...</p>
                        </div>
                    </div>
                    
                    <div class="form-actions">
                        <button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button>
                        <button type="submit" class="btn btn-primary">Save Changes</button>
                    </div>
                </form>
                
                <div class="user-actions">
                    <button id="verifyUserBtn" class="btn btn-success${user.email_verified ? ' d-none' : ''}">
                        <i class="fas fa-check"></i> Verify Email
                    </button>
                    <button id="toggleBanBtn" class="btn ${user.is_banned ? 'btn-success' : 'btn-warning'}">
                        <i class="fas fa-${user.is_banned ? 'unban' : 'ban'}"></i> ${user.is_banned ? 'Unban' : 'Ban'} User
                    </button>
                    <button id="deactivateUserBtn" class="btn btn-warning${user.is_deactivated ? ' d-none' : ''}">
                        <i class="fas fa-user-slash"></i> Deactivate User
                    </button>
                    <button id="reactivateUserBtn" class="btn btn-success${user.is_deactivated ? '' : ' d-none'}">
                        <i class="fas fa-user-check"></i> Reactivate User
                    </button>
                    <button id="deleteUserBtn" class="btn btn-danger">
                        <i class="fas fa-trash"></i> Delete User
                    </button>
                </div>
            </div>
        `;
        
        // Set up event listeners for the new form
        const userEditForm = document.getElementById('userEditForm');
        if (userEditForm) {
            userEditForm.addEventListener('submit', (e) => {
                e.preventDefault();
                this.saveUserChanges();
            });
        }
        
        // Set up action button event listeners
        this.setupUserActionListeners();
        
        // Load user roles and available roles immediately after DOM is generated
        this.loadUserRolesAndAvailableRoles(user.id);
    }

    setupUserActionListeners() {
        // Verify user button
        const verifyUserBtn = document.getElementById('verifyUserBtn');
        if (verifyUserBtn) {
            verifyUserBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.verifyUser(this.currentEditingUser.id);
                }
            });
        }

        // Toggle ban button
        const toggleBanBtn = document.getElementById('toggleBanBtn');
        if (toggleBanBtn) {
            toggleBanBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.toggleUserBan(this.currentEditingUser.id);
                }
            });
        }

        // Deactivate user button
        const deactivateUserBtn = document.getElementById('deactivateUserBtn');
        if (deactivateUserBtn) {
            deactivateUserBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.deactivateUser();
                }
            });
        }

        // Reactivate user button
        const reactivateUserBtn = document.getElementById('reactivateUserBtn');
        if (reactivateUserBtn) {
            reactivateUserBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.reactivateUser();
                }
            });
        }

        // Delete user button
        const deleteUserBtn = document.getElementById('deleteUserBtn');
        if (deleteUserBtn) {
            deleteUserBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.deleteUser();
                }
            });
        }

        // Add role button
        const addRoleBtn = document.getElementById('addRoleBtn');
        if (addRoleBtn) {
            addRoleBtn.addEventListener('click', () => {
                if (this.currentEditingUser) {
                    this.addRoleToUser();
                }
            });
        }
    }

    async loadUserRolesAndAvailableRoles(userId) {
        try {
            console.log('Loading roles for user:', userId);
            
            // Load user's current roles
            const userRolesResponse = await fetch(`/api/admin/users/${userId}/roles`, {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });

            // Load all available roles
            const allRolesResponse = await fetch('/api/admin/roles', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });

            console.log('User roles response status:', userRolesResponse.status);
            console.log('All roles response status:', allRolesResponse.status);

            if (userRolesResponse.ok && allRolesResponse.ok) {
                const userRolesData = await userRolesResponse.json();
                const allRolesData = await allRolesResponse.json();
                
                console.log('User roles data:', userRolesData);
                console.log('All roles data:', allRolesData);
                
                // Extract the actual arrays from the API response
                const userRoles = userRolesData.userRoles || userRolesData.roles || userRolesData;
                const allRoles = allRolesData.roles || allRolesData;
                
                console.log('Extracted user roles:', userRoles);
                console.log('Extracted all roles:', allRoles);
                
                this.renderUserRoles(userRoles, allRoles);
                this.populateRoleSelect(allRoles, userRoles);
            } else {
                console.error('Failed to load roles - userRoles:', userRolesResponse.status, 'allRoles:', allRolesResponse.status);
                this.renderUserRoles([], []);
            }
        } catch (error) {
            console.error('Error loading roles:', error);
            this.renderUserRoles([], []);
        }
    }

    renderUserRoles(userRoles, allRoles) {
        const currentUserRolesContainer = document.getElementById('currentUserRoles');
        if (!currentUserRolesContainer) {
            console.warn('Current user roles container not found - DOM may not be ready yet');
            // Try again after a short delay
            setTimeout(() => {
                this.renderUserRoles(userRoles, allRoles);
            }, 50);
            return;
        }

        // Ensure userRoles is an array
        if (!Array.isArray(userRoles)) {
            console.warn('userRoles is not an array:', userRoles);
            userRoles = [];
        }

        if (userRoles.length === 0) {
            currentUserRolesContainer.innerHTML = '<p class="no-roles">No roles assigned</p>';
            return;
        }

        const editingId = Number(this.currentEditingUser && this.currentEditingUser.id) || 0;
        currentUserRolesContainer.innerHTML = userRoles.map(role => {
            const rid = Number(role.id) || 0;
            const color = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(role.color || '') ? role.color : '#2563eb';
            return `
            <div class="role-badge" data-role-id="${rid}">
                <span class="role-name" data-color="${_adminEscapeAttr(color)}">${_adminEscapeHtml(role.name || '')}</span>
                <button class="role-remove" data-action="admin-call" data-target="adminPanel" data-method="removeRoleFromUser" data-arg-0="${editingId}" data-arg-1="${rid}">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;
        }).join('');
    }

    populateRoleSelect(allRoles, userRoles) {
        const roleSelect = document.getElementById('addRoleSelect');
        if (!roleSelect) {
            console.warn('Role select element not found');
            return;
        }

        // Handle API response format - extract arrays from objects if needed
        if (userRoles && typeof userRoles === 'object' && userRoles.userRoles) {
            userRoles = userRoles.userRoles;
        }
        
        if (allRoles && typeof allRoles === 'object' && allRoles.roles) {
            allRoles = allRoles.roles;
        }

        // Ensure both arrays are actually arrays
        if (!Array.isArray(allRoles)) {
            console.warn('allRoles is not an array:', allRoles);
            allRoles = [];
        }
        
        if (!Array.isArray(userRoles)) {
            console.warn('userRoles is not an array:', userRoles);
            userRoles = [];
        }

        // Get IDs of roles the user already has
        const userRoleIds = userRoles.map(role => role.id);
        
        // Filter out roles the user already has
        const availableRoles = allRoles.filter(role => !userRoleIds.includes(role.id));
        
        // Clear existing options except the first one
        roleSelect.innerHTML = '<option value="">Select a role to add...</option>';
        
        // Add available roles
        availableRoles.forEach(role => {
            const option = document.createElement('option');
            option.value = role.id;
            option.textContent = role.name;
            roleSelect.appendChild(option);
        });
    }

    updateActionButtons(user) {
        const verifyBtn = document.getElementById('verifyUserBtn');
        const toggleBanBtn = document.getElementById('toggleBanBtn');
        const deactivateBtn = document.getElementById('deactivateUserBtn');
        const reactivateBtn = document.getElementById('reactivateUserBtn');
        
        // Show/hide verify button based on email verification status
        if (verifyBtn) {
            verifyBtn.classList.toggle('d-none', !!user.email_verified);
        }
        
        // Update ban button text
        if (toggleBanBtn) {
            toggleBanBtn.innerHTML = user.is_banned ? 
                '<i class="fas fa-unban"></i> Unban User' : 
                '<i class="fas fa-ban"></i> Ban User';
        }
        
        // Show/hide deactivate/reactivate buttons
        if (user.is_deactivated) {
            if (deactivateBtn) deactivateBtn.classList.add('d-none');
            if (reactivateBtn) reactivateBtn.classList.remove('d-none');
        } else {
            if (deactivateBtn) deactivateBtn.classList.remove('d-none');
            if (reactivateBtn) reactivateBtn.classList.add('d-none');
        }
    }

    async saveUserChanges() {
        console.log('Saving user changes...');
        
        if (!this.currentEditingUser) {
            console.error('No user currently being edited');
            window.toast.alert('No user selected for editing');
            return;
        }
        
        const userEditForm = document.getElementById('userEditForm');
        if (!userEditForm) {
            console.error('User edit form not found');
            window.toast.alert('User edit form not found');
            return;
        }
        
        const formData = new FormData(userEditForm);
        
        // Get checkbox values with null checks
        const editIsBannedElement = document.getElementById('editIsBanned');
        const editIsDeactivatedElement = document.getElementById('editIsDeactivated');
        
        const userData = {
            username: formData.get('username') || '',
            email: formData.get('email') || '',
            first_name: formData.get('first_name') || '',
            last_name: formData.get('last_name') || '',
            display_name: formData.get('display_name') || '',
            bio: formData.get('bio') || '',
            website: formData.get('website') || '',
            location: formData.get('location') || '',
            social_links: {
                twitter: formData.get('twitter') || '',
                github: formData.get('github') || '',
                linkedin: formData.get('linkedin') || '',
                instagram: formData.get('instagram') || ''
            },
            is_banned: editIsBannedElement ? editIsBannedElement.checked : false,
            ban_reason: formData.get('ban_reason') || '',
            is_deactivated: editIsDeactivatedElement ? editIsDeactivatedElement.checked : false,
            deactivation_reason: formData.get('deactivation_reason') || ''
        };
        
        console.log('Sending user data:', userData);
        
        try {
            const response = await fetch(`/api/admin/users/${this.currentEditingUser.id}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.authToken}`
                },
                body: JSON.stringify(userData)
            });
            
            console.log('Update response status:', response.status);
            
            if (response.ok) {
                const result = await response.json();
                console.log('User update successful:', result);
                window.toast.alert('User information updated successfully!');
                this.closeUserModal();
                this.loadUsers(); // Refresh the users list
            } else {
                const error = await response.json();
                console.error('User update failed:', error);
                window.toast.alert(error.message || 'Failed to update user information');
            }
        } catch (error) {
            console.error('Error updating user:', error);
            window.toast.alert('Error updating user information: ' + error.message);
        }
    }

    async deactivateUser() {
        if (!this.currentEditingUser) return;
        
        const reason = prompt('Enter deactivation reason:');
        if (!reason) return;
        
        try {
            const response = await fetch(`/api/admin/users/${this.currentEditingUser.id}/deactivate`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.authToken}`
                },
                body: JSON.stringify({ reason })
            });
            
            if (response.ok) {
                window.toast.alert('User account deactivated successfully!');
                this.closeUserModal();
                this.loadUsers();
            } else {
                const error = await response.json();
                window.toast.alert(error.message || 'Failed to deactivate user');
            }
        } catch (error) {
            console.error('Error deactivating user:', error);
            window.toast.alert('Error deactivating user');
        }
    }

    async reactivateUser() {
        if (!this.currentEditingUser) return;
        
        const confirmed = await window.toast.confirm('Are you sure you want to reactivate this user account?', { title: 'Reactivate user', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await fetch(`/api/admin/users/${this.currentEditingUser.id}/reactivate`, {
                method: 'PATCH',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                window.toast.alert('User account reactivated successfully!');
                this.closeUserModal();
                this.loadUsers();
            } else {
                const error = await response.json();
                window.toast.alert(error.message || 'Failed to reactivate user');
            }
        } catch (error) {
            console.error('Error reactivating user:', error);
            window.toast.alert('Error reactivating user');
        }
    }

    async loadUserRoles(userId) {
        try {
            const response = await fetch(`/api/admin/users/${userId}/roles`, {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.renderUserRoles(data.userRoles, data.allRoles);
            }
        } catch (error) {
            console.error('Load user roles error:', error);
        }
    }

    renderUserRoles(userRoles, allRoles) {
        const container = document.getElementById('currentUserRoles');
        const select = document.getElementById('addRoleSelect');
        
        // Check if elements exist
        if (!container) {
            console.warn('currentUserRoles container not found');
            return;
        }
        
        if (!select) {
            console.warn('addRoleSelect element not found');
            return;
        }
        
        // Handle API response format - extract arrays from objects if needed
        if (userRoles && typeof userRoles === 'object' && userRoles.userRoles) {
            userRoles = userRoles.userRoles;
        }
        
        if (allRoles && typeof allRoles === 'object' && allRoles.roles) {
            allRoles = allRoles.roles;
        }
        
        // Ensure userRoles is an array
        if (!Array.isArray(userRoles)) {
            console.warn('userRoles is not an array:', userRoles);
            userRoles = [];
        }
        
        // Ensure allRoles is an array
        if (!Array.isArray(allRoles)) {
            console.warn('allRoles is not an array:', allRoles);
            allRoles = [];
        }
        
        // Render current roles
        if (userRoles.length === 0) {
            container.innerHTML = '<p class="no-roles">No roles assigned</p>';
        } else {
            const editingId = Number(this.currentEditingUser && this.currentEditingUser.id) || 0;
            container.innerHTML = userRoles.map(role => {
                const rid = Number(role.id) || 0;
                const color = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(role.color || '') ? role.color : '#2563eb';
                return `
                <div class="role-badge" data-role-id="${rid}">
                    <span class="role-name" data-color="${_adminEscapeAttr(color)}">${_adminEscapeHtml(role.name || '')}</span>
                    <button class="role-remove" data-action="admin-call" data-target="adminPanel" data-method="removeRoleFromUser" data-arg-0="${editingId}" data-arg-1="${rid}">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
            `;
            }).join('');
        }
        
        // Populate role select
        select.innerHTML = '<option value="">Select a role to add...</option>';
        
        // Get IDs of roles the user already has
        const userRoleIds = userRoles.map(role => role.id);
        
        // Filter out roles the user already has
        const availableRoles = allRoles.filter(role => !userRoleIds.includes(role.id));
        
        // Add available roles
        availableRoles.forEach(role => {
            const option = document.createElement('option');
            option.value = role.id;
            option.textContent = role.name;
            select.appendChild(option);
        });
    }

    async verifyUser() {
        if (!this.currentUserId) return;
        
        try {
            const response = await fetch(`/api/admin/users/${this.currentUserId}/verify`, {
                method: 'PATCH',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ is_verified: true })
            });
            
            if (response.ok) {
                this.loadUsers();
                document.getElementById('userModal').style.display = 'none';
                window.toast.alert('User verification status updated successfully!');
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error updating user verification');
            }
        } catch (error) {
            console.error('Verify user error:', error);
            window.toast.alert('Error updating user verification');
        }
    }

    async toggleUserBan() {
        if (!this.currentUserId) return;
        
        try {
            const response = await fetch(`/api/admin/users/${this.currentUserId}/status`, {
                method: 'PUT',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ action: 'ban', reason: 'Admin action' })
            });
            
            if (response.ok) {
                this.loadUsers();
                document.getElementById('userModal').style.display = 'none';
                window.toast.alert('User ban status updated successfully!');
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error updating user ban status');
            }
        } catch (error) {
            console.error('Toggle user ban error:', error);
            window.toast.alert('Error updating user ban status');
        }
    }

    async deleteUser() {
        if (!this.currentUserId) return;
        
        const confirmed = await window.toast.confirm('Are you sure you want to delete this user? This action cannot be undone.', { title: 'Delete user', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await fetch(`/api/admin/users/${this.currentUserId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                this.loadUsers();
                document.getElementById('userModal').style.display = 'none';
                window.toast.alert('User deleted successfully!');
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error deleting user');
            }
        } catch (error) {
            console.error('Delete user error:', error);
            window.toast.alert('Error deleting user');
        }
    }

    async addRoleToUser() {
        if (!this.currentEditingUser) return;
        
        const roleSelect = document.getElementById('addRoleSelect');
        if (!roleSelect || !roleSelect.value) {
            window.toast.alert('Please select a role to add');
            return;
        }
        
        const roleId = roleSelect.value;
        
        console.log('Adding role to user:', {
            userId: this.currentEditingUser.id,
            roleId: roleId,
            roleIdParsed: parseInt(roleId)
        });
        
        try {
            const response = await fetch(`/api/admin/users/${this.currentEditingUser.id}/roles`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.authToken}`
                },
                body: JSON.stringify({ roleId: parseInt(roleId) })
            });
            
            if (response.ok) {
                console.log('Role added successfully!');
                // Reload roles to update the display
                this.loadUserRolesAndAvailableRoles(this.currentEditingUser.id);
            } else {
                const error = await response.json();
                console.error('Failed to add role:', error);
                window.toast.alert(error.message || 'Failed to add role');
            }
        } catch (error) {
            console.error('Error adding role:', error);
            window.toast.alert('Error adding role: ' + error.message);
        }
    }

    async removeRoleFromUser(userId, roleId) {
        const confirmed = await window.toast.confirm('Are you sure you want to remove this role from the user?', { title: 'Remove role', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await fetch(`/api/admin/users/${userId}/roles/${roleId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                console.log('Role removed successfully!');
                // Reload roles to update the display
                this.loadUserRolesAndAvailableRoles(userId);
            } else {
                const error = await response.json();
                console.error('Failed to remove role:', error);
                window.toast.alert(error.message || 'Error removing role');
            }
        } catch (error) {
            console.error('Remove role error:', error);
            window.toast.alert('Error removing role: ' + error.message);
        }
    }

    async saveRole() {
        const form = document.getElementById('roleForm');
        const formData = new FormData(form);
        
        // Get selected permissions from the permissions container
        const permissions = Array.from(document.querySelectorAll('#permissionsContainer input[type="checkbox"]:checked'))
            .map(checkbox => parseInt(checkbox.value));
        
        console.log('Selected permissions:', permissions);
        
        const roleData = {
            name: formData.get('name'),
            description: formData.get('description'),
            color: formData.get('color'),
            permissions: permissions
        };
        
        try {
            const url = this.currentRoleId ? `/api/admin/roles/${this.currentRoleId}` : '/api/admin/roles';
            const method = this.currentRoleId ? 'PUT' : 'POST';
            
            console.log('Saving role with data:', roleData);
            console.log('URL:', url, 'Method:', method);
            
            const response = await fetch(url, {
                method: method,
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(roleData)
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.closeModals();
                this.loadRoles();
                window.toast.alert(this.currentRoleId ? 'Role updated successfully!' : 'Role created successfully!');
            } else {
                window.toast.alert(data.message || 'Error saving role');
            }
        } catch (error) {
            console.error('Role save error:', error);
            window.toast.alert('Error saving role');
        }
    }

    async loadRoles() {
        try {
            const response = await fetch('/api/admin/roles', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.renderRoles(data.roles);
            }
        } catch (error) {
            console.error('Roles load error:', error);
        }
    }

    renderRoles(roles) {
        const container = document.getElementById('roles-tbody');
        container.innerHTML = roles.map(role => {
            const protectedRoles = ['user', 'admin'];
            const canDelete = !protectedRoles.includes((role.name || '').toLowerCase());
            const rid = Number(role.id) || 0;
            const color = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(role.color || '') ? role.color : '#2563eb';

            return `
                <tr>
                    <td>
                        <div class="role-info">
                            <span class="role-badge" data-bg-color="${_adminEscapeAttr(color)}">
                                ${_adminEscapeHtml(role.name || '')}
                            </span>
                        </div>
                    </td>
                    <td>${_adminEscapeHtml(role.description || 'No description')}</td>
                    <td>${Number(role.user_count) || 0} users</td>
                    <td>${Number(role.permission_count) || 0} permissions</td>
                    <td>
                        <span class="status-badge ${role.is_system_role ? 'status-published' : 'status-pending'}">
                            ${role.is_system_role ? 'System' : 'Custom'}
                        </span>
                    </td>
                    <td>
                        <button class="btn btn-primary btn-sm" data-action="edit-role" data-role-id="${rid}">
                            <i class="fas fa-edit"></i>
                        </button>
                        ${canDelete ? `
                            <button class="btn btn-danger btn-sm" data-action="delete-role" data-role-id="${rid}">
                                <i class="fas fa-trash"></i>
                            </button>
                        ` : ''}
                    </td>
                </tr>
            `;
        }).join('');
    }

    openRoleModal(roleId = null) {
        const modal = document.getElementById('roleModal');
        if (modal) {
            modal.style.display = 'block';
            this.currentRoleId = roleId; // Store the current role ID
            if (roleId) {
                this.loadRoleData(roleId);
            } else {
                this.resetRoleForm();
                // Load permissions for new role creation
                this.loadPermissions();
            }
        }
    }

    async loadRoleData(roleId) {
        try {
            const [roleResponse, permissionsResponse] = await Promise.all([
                fetch(`/api/admin/roles/${roleId}`, {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                }),
                fetch('/api/admin/permissions', {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                })
            ]);
            
            const roleData = await roleResponse.json();
            const permissionsData = await permissionsResponse.json();
            
            if (roleResponse.ok && permissionsResponse.ok) {
                // Extract role and permissions from the API response
                const role = roleData.role || roleData;
                const permissions = permissionsData.permissions || permissionsData;
                
                console.log('Role data loaded:', role);
                console.log('Permissions data loaded:', permissions);
                
                // Get the role's current permissions for pre-selection
                const rolePermissions = role.permissions || [];
                console.log('Role permissions for pre-selection:', rolePermissions);
                
                this.renderRoleForm(role, permissions, rolePermissions);
            } else {
                console.error('Failed to load role data:', roleResponse.status, permissionsResponse.status);
            }
        } catch (error) {
            console.error('Load role error:', error);
        }
    }

    renderRoleForm(role, permissions, rolePermissions = []) {
        document.getElementById('roleModalTitle').textContent = 'Edit Role';
        document.getElementById('roleName').value = role.name || '';
        document.getElementById('roleDescription').value = role.description || '';
        
        // Handle color field
        const colorField = document.getElementById('roleColor');
        if (colorField) {
            colorField.value = role.color || '#2563eb';
        }
        
        // Render permissions with role's current permissions pre-selected
        this.renderPermissions(permissions, rolePermissions);
    }

    async loadPermissions() {
        try {
            const response = await fetch('/api/admin/permissions', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                const data = await response.json();
                this.renderPermissions(data.permissions || [], []); // Empty array for new role
            } else {
                console.error('Failed to load permissions');
                this.renderPermissions([], []);
            }
        } catch (error) {
            console.error('Load permissions error:', error);
            this.renderPermissions([], []);
        }
    }

    renderPermissions(permissions, rolePermissions = []) {
        const container = document.getElementById('permissionsContainer');
        
        if (!container) {
            console.error('Permissions container not found');
            return;
        }
        
        if (!permissions || !Array.isArray(permissions)) {
            container.innerHTML = '<p>No permissions available</p>';
            return;
        }
        
        // Create a set of role permission IDs for quick lookup
        // Handle both array of permission objects and array of permission IDs
        const rolePermissionIds = new Set();
        if (Array.isArray(rolePermissions)) {
            rolePermissions.forEach(perm => {
                if (typeof perm === 'object' && perm.id) {
                    rolePermissionIds.add(perm.id);
                } else if (typeof perm === 'object' && perm.permission_id) {
                    rolePermissionIds.add(perm.permission_id);
                } else if (typeof perm === 'number' || typeof perm === 'string') {
                    rolePermissionIds.add(parseInt(perm));
                }
            });
        }
        
        console.log('Role permissions:', rolePermissions);
        console.log('Role permission IDs:', rolePermissionIds);
        
        // Group permissions by category
        const grouped = permissions.reduce((acc, permission) => {
            if (!acc[permission.category]) {
                acc[permission.category] = [];
            }
            acc[permission.category].push(permission);
            return acc;
        }, {});
        
        container.innerHTML = `
            <div class="permissions-header">
                <h4>Role Permissions</h4>
                <div class="permissions-controls">
                    <button type="button" class="btn btn-primary btn-sm" data-action="admin-call" data-target="adminPanel" data-method="selectAllPermissions">
                        <i class="fas fa-check-double"></i> Select All
                    </button>
                    <button type="button" class="btn btn-secondary btn-sm" data-action="admin-call" data-target="adminPanel" data-method="deselectAllPermissions">
                        <i class="fas fa-times"></i> Deselect All
                    </button>
                </div>
            </div>
            ${Object.entries(grouped).map(([category, perms]) => `
                <div class="permission-category">
                    <div class="permission-category-header">
                        <i class="fas fa-shield-alt"></i>
                        ${_adminEscapeHtml(String(category || '').replace('_', ' ').toUpperCase())}
                    </div>
                    <div class="permission-list">
                        ${perms.map(permission => {
                            const isChecked = rolePermissionIds.has(permission.id) || permission.has_permission;
                            const pid = Number(permission.id) || 0;
                            const prettyName = String(permission.name || '').replace('.', ' ').replace(/\b\w/g, l => l.toUpperCase());
                            return `
                                <div class="permission-item">
                                    <input type="checkbox" id="perm_${pid}" value="${pid}"
                                           ${isChecked ? 'checked' : ''}>
                                    <label for="perm_${pid}">
                                        ${_adminEscapeHtml(prettyName)}
                                        <div class="permission-description">${_adminEscapeHtml(permission.description || '')}</div>
                                    </label>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>
            `).join('')}
        `;
    }
    
    // Comments
    async loadComments() {
        try {
            const postId = document.getElementById('commentsPostFilter')?.value || '';
            const status = document.getElementById('commentsStatusFilter')?.value || 'all';
            const url = `/api/admin/comments?postId=${postId}&status=${status}`;
            
            const response = await fetch(url, {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.renderComments(data.comments);
            }
        } catch (error) {
            console.error('Comments load error:', error);
        }
    }
    
    async loadCommentsPostSelector() {
        try {
            const response = await fetch('/api/admin/posts', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok) {
                const commentsPostFilter = document.getElementById('commentsPostFilter');
                if (commentsPostFilter) {
                    commentsPostFilter.innerHTML = '<option value="">All Posts</option>' +
                        data.posts.map(post => {
                            const pid = Number(post.id) || 0;
                            return `<option value="${pid}">${_adminEscapeHtml(post.title || '')}</option>`;
                        }).join('');
                }
            }
        } catch (error) {
            console.error('Comments post selector load error:', error);
        }
    }
    
    async loadWallComments() {
        try {
            const filter = document.getElementById('wallCommentsFilter')?.value || 'all';
            const userId = document.getElementById('wallUserSelector')?.value || '';
            const url = `/api/admin/wall-comments?filter=${filter}${userId ? `&userId=${userId}` : ''}`;
            
            const response = await fetch(url, {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.renderWallComments(data.comments);
            }
        } catch (error) {
            console.error('Wall comments load error:', error);
        }
    }
    
    async loadWallUserSelector() {
        try {
            const response = await fetch('/api/admin/users', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.allWallUsers = data.users;
                const wallUserSelector = document.getElementById('wallUserSelector');
                if (wallUserSelector) {
                    wallUserSelector.innerHTML = '<option value="">All Users</option>' +
                        data.users.map(user => {
                            const uid = Number(user.id) || 0;
                            const uname = _adminEscapeAttr(user.username || '');
                            const first = _adminEscapeAttr(user.first_name || '');
                            const last = _adminEscapeAttr(user.last_name || '');
                            const display = _adminEscapeHtml(`${user.username || ''} (${user.first_name || ''} ${user.last_name || ''})`);
                            return `<option value="${uid}" data-username="${uname}" data-first-name="${first}" data-last-name="${last}">${display}</option>`;
                        }).join('');
                }
            }
        } catch (error) {
            console.error('Wall user selector load error:', error);
        }
    }
    
    renderComments(comments) {
        const container = document.getElementById('comments-container');
        container.innerHTML = comments.map(comment => {
            const cid = Number(comment.id) || 0;
            const uid = Number(comment.user_id) || 0;
            const uname = _adminEscapeHtml(comment.username || '');
            const initial = _adminEscapeHtml((comment.username || '?').charAt(0).toUpperCase());
            const avatarUrl = _adminSafeUrl(comment.profile_picture, '');
            const avatar = avatarUrl
                ? `<img src="${_adminEscapeAttr(avatarUrl)}" alt="${_adminEscapeAttr(comment.username || '')}">`
                : initial;
            return `
            <div class="comment-card" data-comment-id="${cid}">
                <div class="comment-header">
                    <div class="user-avatar u-pointer" data-action="admin-call" data-target="adminManager" data-method="viewUserProfile" data-arg-0="${uid}" title="View Profile">
                        ${avatar}
                    </div>
                    <div class="comment-meta">
                        <div class="comment-author u-pointer" data-action="admin-call" data-target="adminManager" data-method="viewUserProfile" data-arg-0="${uid}" title="View Profile">
                            ${uname}
                        </div>
                        <div class="comment-details">
                            <span class="comment-date">${_adminEscapeHtml(new Date(comment.created_at).toLocaleString())}</span>
                            <span class="comment-post">on: ${_adminEscapeHtml(comment.post_title || 'Unknown Post')}</span>
                        </div>
                    </div>
                    <div class="comment-status">
                        <span class="status-badge ${comment.is_approved ? 'status-published' : 'status-pending'}">
                            ${comment.is_approved ? 'Approved' : 'Pending'}
                        </span>
                        ${comment.is_hidden ? '<span class="status-badge status-hidden">Hidden</span>' : ''}
                    </div>
                </div>
                <div class="comment-content">
                    <div class="comment-text">${_adminEscapeHtml(comment.content || '')}</div>
                    ${comment.reply_count > 0 ? `
                        <div class="comment-replies-toggle" data-action="admin-call" data-target="adminManager" data-method="toggleCommentReplies" data-arg-0="${cid}">
                            <i class="fas fa-comments"></i> ${Number(comment.reply_count) || 0} ${comment.reply_count === 1 ? 'reply' : 'replies'}
                        </div>
                        <div class="comment-replies d-none" id="replies-${cid}">
                            <!-- Replies will be loaded here -->
                        </div>
                    ` : ''}
                </div>
                <div class="comment-actions">
                    <button class="btn ${comment.is_hidden ? 'btn-info' : 'btn-warning'} btn-sm" 
                            data-action="toggle-comment-visibility" data-comment-id="${cid}" data-hide="${!comment.is_hidden}">
                        <i class="fas fa-${comment.is_hidden ? 'eye' : 'eye-slash'}"></i>
                        ${comment.is_hidden ? 'Show' : 'Hide'}
                    </button>
                    <button class="btn btn-danger btn-sm" data-action="delete-comment" data-comment-id="${cid}">
                        <i class="fas fa-trash"></i> Delete
                    </button>
                </div>
            </div>
        `;
        }).join('');
    }
    
    renderWallComments(comments) {
        const container = document.getElementById('wall-comments-container');
        container.innerHTML = comments.map(comment => {
            const cid = Number(comment.id) || 0;
            const aid = Number(comment.author_id) || 0;
            const uname = _adminEscapeHtml(comment.username || '');
            const initial = _adminEscapeHtml((comment.username || '?').charAt(0).toUpperCase());
            const avatarUrl = _adminSafeUrl(comment.profile_picture, '');
            const avatar = avatarUrl
                ? `<img src="${_adminEscapeAttr(avatarUrl)}" alt="${_adminEscapeAttr(comment.username || '')}">`
                : initial;
            return `
            <div class="comment-card" data-comment-id="${cid}">
                <div class="comment-header">
                    <div class="user-avatar u-pointer" data-action="admin-call" data-target="adminManager" data-method="viewUserProfile" data-arg-0="${aid}" title="View Profile">
                        ${avatar}
                    </div>
                    <div class="comment-meta">
                        <div class="comment-author u-pointer" data-action="admin-call" data-target="adminManager" data-method="viewUserProfile" data-arg-0="${aid}" title="View Profile">
                            ${uname}
                        </div>
                        <div class="comment-details">
                            <span class="comment-date">${_adminEscapeHtml(new Date(comment.created_at).toLocaleString())}</span>
                            <span class="comment-wall">on: ${_adminEscapeHtml((comment.wall_owner_name || '') + "'s wall")}</span>
                        </div>
                    </div>
                    <div class="comment-status">
                        ${comment.is_hidden ? '<span class="status-badge status-hidden">Hidden</span>' : '<span class="status-badge status-published">Visible</span>'}
                    </div>
                </div>
                <div class="comment-content">
                    <div class="comment-text">${_adminEscapeHtml(comment.message || '')}</div>
                    ${comment.reply_count > 0 ? `
                        <div class="comment-replies-toggle" data-action="admin-call" data-target="adminManager" data-method="toggleCommentReplies" data-arg-0="${cid}">
                            <i class="fas fa-comments"></i> ${Number(comment.reply_count) || 0} ${comment.reply_count === 1 ? 'reply' : 'replies'}
                        </div>
                        <div class="comment-replies d-none" id="replies-${cid}">
                            <!-- Replies will be loaded here -->
                        </div>
                    ` : ''}
                </div>
                <div class="comment-actions">
                    <button class="btn ${comment.is_hidden ? 'btn-info' : 'btn-warning'} btn-sm" 
                            data-action="toggle-wall-message-visibility" data-message-id="${cid}" data-hide="${!comment.is_hidden}">
                        <i class="fas fa-${comment.is_hidden ? 'eye' : 'eye-slash'}"></i>
                        ${comment.is_hidden ? 'Show' : 'Hide'}
                    </button>
                    <button class="btn btn-danger btn-sm" data-action="delete-comment" data-comment-id="${cid}">
                        <i class="fas fa-trash"></i> Delete
                    </button>
                </div>
            </div>
        `;
        }).join('');
    }
    
    async toggleCommentApproval(commentId, approve) {
        try {
            const response = await fetch(`/api/admin/comments/${commentId}/approve`, {
                method: 'PUT',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ is_approved: approve })
            });
            
            if (response.ok) {
                this.loadComments();
                window.toast.alert(`Comment ${approve ? 'approved' : 'rejected'} successfully!`);
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error updating comment');
            }
        } catch (error) {
            console.error('Comment approval error:', error);
            window.toast.alert('Error updating comment');
        }
    }
    
    async deleteComment(commentId) {
        const confirmed = await window.toast.confirm('Are you sure you want to delete this comment?', { title: 'Delete comment', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await fetch(`/api/admin/comments/${commentId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                this.loadComments();
                window.toast.alert('Comment deleted successfully!');
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error deleting comment');
            }
        } catch (error) {
            console.error('Comment delete error:', error);
            window.toast.alert('Error deleting comment');
        }
    }
    
    async toggleCommentVisibility(commentId, hide) {
        try {
            const response = await fetch(`/api/comments/${commentId}/visibility`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.authToken}`
                },
                body: JSON.stringify({ is_hidden: hide })
            });
            
            if (response.ok) {
                this.loadComments();
            } else {
                const data = await response.json();
                console.error(data.message || 'Error updating comment visibility');
            }
        } catch (error) {
            console.error('Comment visibility error:', error);
        }
    }
    
    async toggleWallMessageVisibility(messageId, hide) {
        try {
            const response = await fetch(`/api/users/wall/${messageId}/visibility`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.authToken}`
                },
                body: JSON.stringify({ is_hidden: hide })
            });
            
            if (response.ok) {
                this.loadWallComments();
            } else {
                const data = await response.json();
                console.error(data.message || 'Error updating wall message visibility');
            }
        } catch (error) {
            console.error('Wall message visibility error:', error);
        }
    }
    
    async toggleCommentReplies(commentId) {
        const repliesContainer = document.getElementById(`replies-${commentId}`);
        if (!repliesContainer) return;
        
        if (repliesContainer.classList.contains('d-none') || repliesContainer.style.display === 'none') {
            // Load replies
            try {
                const response = await fetch(`/api/admin/comments/${commentId}/replies`, {
                    headers: {
                        'Authorization': `Bearer ${this.authToken}`
                    }
                });
                
                if (response.ok) {
                    const data = await response.json();
                    repliesContainer.innerHTML = data.replies.map(reply => {
                        const rid = Number(reply.id) || 0;
                        const ruid = Number(reply.user_id) || 0;
                        const rUname = _adminEscapeHtml(reply.username || '');
                        const rInitial = _adminEscapeHtml((reply.username || '?').charAt(0).toUpperCase());
                        const rAvatarUrl = _adminSafeUrl(reply.profile_picture, '');
                        const rAvatar = rAvatarUrl
                            ? `<img src="${_adminEscapeAttr(rAvatarUrl)}" alt="${_adminEscapeAttr(reply.username || '')}">`
                            : rInitial;
                        return `
                        <div class="comment-reply">
                            <div class="reply-header">
                                <div class="user-avatar u-pointer" data-action="admin-call" data-target="adminManager" data-method="viewUserProfile" data-arg-0="${ruid}" title="View Profile">
                                    ${rAvatar}
                                </div>
                                <div class="reply-meta">
                                    <div class="reply-author u-pointer" data-action="admin-call" data-target="adminManager" data-method="viewUserProfile" data-arg-0="${ruid}" title="View Profile">
                                        ${rUname}
                                    </div>
                                    <div class="reply-date">${_adminEscapeHtml(new Date(reply.created_at).toLocaleString())}</div>
                                </div>
                                <div class="reply-status">
                                    <span class="status-badge ${reply.is_approved ? 'status-published' : 'status-pending'}">
                                        ${reply.is_approved ? 'Approved' : 'Pending'}
                                    </span>
                                    ${reply.is_hidden ? '<span class="status-badge status-hidden">Hidden</span>' : ''}
                                </div>
                            </div>
                            <div class="reply-content">${_adminEscapeHtml(reply.content || '')}</div>
                            <div class="reply-actions">
                                <button class="btn ${reply.is_hidden ? 'btn-info' : 'btn-warning'} btn-sm" 
                                        data-action="toggle-comment-visibility" data-comment-id="${rid}" data-hide="${!reply.is_hidden}">
                                    <i class="fas fa-${reply.is_hidden ? 'eye' : 'eye-slash'}"></i>
                                    ${reply.is_hidden ? 'Show' : 'Hide'}
                                </button>
                                <button class="btn btn-danger btn-sm" data-action="delete-comment" data-comment-id="${rid}">
                                    <i class="fas fa-trash"></i> Delete
                                </button>
                            </div>
                        </div>
                    `;
                    }).join('');
                    repliesContainer.style.display = 'block';
                } else {
                    repliesContainer.innerHTML = '<div class="error-message">Failed to load replies</div>';
                    repliesContainer.style.display = 'block';
                }
            } catch (error) {
                console.error('Replies load error:', error);
                repliesContainer.innerHTML = '<div class="error-message">Error loading replies</div>';
                repliesContainer.style.display = 'block';
            }
        } else {
            repliesContainer.style.display = 'none';
        }
    }
    
    viewUserProfile(userId) {
        // Open user profile in a new tab
        window.open(`/profile/${userId}`, '_blank');
    }
    
    // Analytics
    async loadAnalytics() {
        try {
            console.log('Loading analytics data...');
            
            // Check if Chart.js is loaded
            if (typeof Chart === 'undefined') {
                console.error('Chart.js is not loaded. Cannot render analytics charts.');
                this.showAnalyticsError('Chart.js library is not loaded');
                return;
            }
            
            // Show loading state
            this.showAnalyticsLoading();
            
            const response = await fetch('/api/admin/analytics/dashboard', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.renderAnalytics(data);
            } else {
                console.error('Analytics API error:', data);
                this.showAnalyticsError();
            }
        } catch (error) {
            console.error('Analytics load error:', error);
            this.showAnalyticsError();
        }
    }
    
    showAnalyticsLoading() {
        const containers = ['top-posts-list', 'recent-activity-list'];
        containers.forEach(containerId => {
            const container = document.getElementById(containerId);
            if (container) {
                container.innerHTML = '<div class="loading-placeholder"><i class="fas fa-spinner fa-spin"></i> Loading analytics...</div>';
            }
        });
    }

    showAnalyticsError(customMessage = null) {
        const containers = ['top-posts-list', 'recent-activity-list'];
        const message = customMessage || 'Failed to load analytics data';
        containers.forEach(containerId => {
            const container = document.getElementById(containerId);
            if (container) {
                container.innerHTML = `
                    <div class="error-placeholder">
                        <i class="fas fa-exclamation-triangle"></i> 
                        ${message}
                        <button class="btn btn-sm btn-primary" data-action="admin-call" data-target="adminPanel" data-method="loadAnalytics">
                            <i class="fas fa-redo"></i> Retry
                        </button>
                    </div>
                `;
            }
        });
    }

    renderAnalytics(data) {
        console.log('Rendering analytics data:', data);
        
        // Check if we have the expected data structure
        if (!data || (!data.topPages && !data.postPerformance)) {
            console.log('No analytics data received, showing mock data');
            this.renderMockAnalytics();
            return;
        }
        
        // Top posts - try different possible data structures
        const topPostsContainer = document.getElementById('top-posts-list');
        if (topPostsContainer) {
            let topPosts = data.topPages || data.postPerformance || [];
            
            if (Array.isArray(topPosts) && topPosts.length > 0) {
                topPostsContainer.innerHTML = topPosts.map((post, index) => `
                    <div class="activity-item">
                        <div class="activity-icon">
                            ${index + 1}
                        </div>
                        <div class="activity-content">
                            <h4>${_adminEscapeHtml(post.title || post.page_url || 'Untitled')}</h4>
                            <p>${Number(post.views || post.view_count) || 0} views • ${Number(post.sessions) || 0} sessions</p>
                        </div>
                    </div>
                `).join('');
            } else {
                topPostsContainer.innerHTML = '<div class="activity-item"><p>No analytics data available</p></div>';
            }
        }
        
        // Recent activity - try to get from basic stats or create from available data
        const recentActivityContainer = document.getElementById('recent-activity-list');
        if (recentActivityContainer) {
            let recentActivity = [];
            
            // Try to create activity from available data
            if (data.basicStats) {
                recentActivity.push({
                    type: 'stats',
                    title: 'Analytics Overview',
                    user: 'System',
                    date: new Date().toISOString()
                });
            }
            
            if (data.realtimeStats) {
                recentActivity.push({
                    type: 'realtime',
                    title: 'Real-time Activity',
                    user: 'System',
                    date: new Date().toISOString()
                });
            }
            
            if (recentActivity.length > 0) {
                recentActivityContainer.innerHTML = recentActivity.map(activity => `
                    <div class="activity-item">
                        <div class="activity-icon">
                            <i class="fas fa-${activity.type === 'stats' ? 'chart-bar' : activity.type === 'realtime' ? 'clock' : 'circle'}"></i>
                        </div>
                        <div class="activity-content">
                            <h4>${_adminEscapeHtml(activity.title || 'Activity')}</h4>
                            <p>By ${_adminEscapeHtml(activity.user || 'Unknown')} • ${_adminEscapeHtml(new Date(activity.date || Date.now()).toLocaleDateString())}</p>
                        </div>
                    </div>
                `).join('');
            } else {
                recentActivityContainer.innerHTML = '<div class="activity-item"><p>No recent activity</p></div>';
            }
        }
        
        // Render charts with available data
        this.renderAnalyticsCharts(data);
    }
    
    renderAnalyticsCharts(data) {
        // Render page views chart if data is available
        if (data.pageViewsData && data.pageViewsData.length > 0) {
            this.renderPageViewsChart(data.pageViewsData);
        }
        
        // Render real-time traffic chart if data is available
        if (data.realtimeTraffic && data.realtimeTraffic.length > 0) {
            this.renderRealtimeTrafficChart(data.realtimeTraffic);
        }
        
        // Render weekly traffic chart if data is available
        if (data.weeklyTraffic && data.weeklyTraffic.length > 0) {
            this.renderWeeklyTrafficChart(data.weeklyTraffic);
        }
    }
    
    renderPageViewsChart(data) {
        const ctx = document.getElementById('pageViewsChart');
        if (!ctx) {
            console.error('Page views chart canvas not found');
            return;
        }
        
        // Check if Chart.js is loaded
        if (typeof Chart === 'undefined') {
            console.error('Chart.js is not loaded');
            return;
        }
        
        // Destroy existing chart if it exists and is a valid Chart instance
        if (window.pageViewsChart && typeof window.pageViewsChart.destroy === 'function') {
            window.pageViewsChart.destroy();
        }
        
        const labels = data.map(item => new Date(item.date).toLocaleDateString());
        const views = data.map(item => item.views || 0);
        const sessions = data.map(item => item.sessions || 0);
        
        window.pageViewsChart = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Page Views',
                    data: views,
                    borderColor: 'rgb(75, 192, 192)',
                    backgroundColor: 'rgba(75, 192, 192, 0.2)',
                    tension: 0.1
                }, {
                    label: 'Sessions',
                    data: sessions,
                    borderColor: 'rgb(255, 99, 132)',
                    backgroundColor: 'rgba(255, 99, 132, 0.2)',
                    tension: 0.1
                }]
            },
            options: {
                responsive: true,
                scales: {
                    y: {
                        beginAtZero: true
                    }
                }
            }
        });
    }
    
    renderRealtimeTrafficChart(data) {
        const ctx = document.getElementById('realtimeTrafficChart');
        if (!ctx) {
            console.error('Realtime traffic chart canvas not found');
            return;
        }
        
        // Check if Chart.js is loaded
        if (typeof Chart === 'undefined') {
            console.error('Chart.js is not loaded');
            return;
        }
        
        // Destroy existing chart if it exists and is a valid Chart instance
        if (window.realtimeTrafficChart && typeof window.realtimeTrafficChart.destroy === 'function') {
            window.realtimeTrafficChart.destroy();
        }
        
        const labels = data.map(item => `${item.hour}:00`);
        const views = data.map(item => item.views || 0);
        const sessions = data.map(item => item.sessions || 0);
        
        window.realtimeTrafficChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Views',
                    data: views,
                    backgroundColor: 'rgba(54, 162, 235, 0.8)'
                }, {
                    label: 'Sessions',
                    data: sessions,
                    backgroundColor: 'rgba(255, 206, 86, 0.8)'
                }]
            },
            options: {
                responsive: true,
                scales: {
                    y: {
                        beginAtZero: true
                    }
                }
            }
        });
    }
    
    renderWeeklyTrafficChart(data) {
        const ctx = document.getElementById('weeklyTrafficChart');
        if (!ctx) {
            console.error('Weekly traffic chart canvas not found');
            return;
        }
        
        // Check if Chart.js is loaded
        if (typeof Chart === 'undefined') {
            console.error('Chart.js is not loaded');
            return;
        }
        
        // Destroy existing chart if it exists and is a valid Chart instance
        if (window.weeklyTrafficChart && typeof window.weeklyTrafficChart.destroy === 'function') {
            window.weeklyTrafficChart.destroy();
        }
        
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const labels = data.map(item => dayNames[item.day_of_week - 1] || 'Unknown');
        const views = data.map(item => item.views || 0);
        const sessions = data.map(item => item.sessions || 0);
        
        window.weeklyTrafficChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Views',
                    data: views,
                    backgroundColor: 'rgba(75, 192, 192, 0.8)'
                }, {
                    label: 'Sessions',
                    data: sessions,
                    backgroundColor: 'rgba(153, 102, 255, 0.8)'
                }]
            },
            options: {
                responsive: true,
                scales: {
                    y: {
                        beginAtZero: true
                    }
                }
            }
        });
    }
    
    renderMockAnalytics() {
        // Top posts container
        const topPostsContainer = document.getElementById('top-posts-list');
        if (topPostsContainer) {
            topPostsContainer.innerHTML = `
                <div class="activity-item">
                    <div class="activity-icon">1</div>
                    <div class="activity-content">
                        <h4>Getting Started with 3Z0 Blog</h4>
                        <p>1,234 views • By Admin</p>
                    </div>
                </div>
                <div class="activity-item">
                    <div class="activity-icon">2</div>
                    <div class="activity-content">
                        <h4>Welcome to Our Platform</h4>
                        <p>987 views • By Admin</p>
                    </div>
                </div>
                <div class="activity-item">
                    <div class="activity-icon">3</div>
                    <div class="activity-content">
                        <h4>Sample Post</h4>
                        <p>456 views • By Admin</p>
                    </div>
                </div>
            `;
        }
        
        // Recent activity container
        const recentActivityContainer = document.getElementById('recent-activity-list');
        if (recentActivityContainer) {
            recentActivityContainer.innerHTML = `
                <div class="activity-item">
                    <div class="activity-icon">
                        <i class="fas fa-user"></i>
                    </div>
                    <div class="activity-content">
                        <h4>New user registered</h4>
                        <p>By System • ${new Date().toLocaleDateString()}</p>
                    </div>
                </div>
                <div class="activity-item">
                    <div class="activity-icon">
                        <i class="fas fa-file-alt"></i>
                    </div>
                    <div class="activity-content">
                        <h4>New post created</h4>
                        <p>By Admin • ${new Date().toLocaleDateString()}</p>
                    </div>
                </div>
                <div class="activity-item">
                    <div class="activity-icon">
                        <i class="fas fa-comment"></i>
                    </div>
                    <div class="activity-content">
                        <h4>New comment posted</h4>
                        <p>By User • ${new Date().toLocaleDateString()}</p>
                    </div>
                </div>
            `;
        }
    }

    renderCharts(data) {
        // This would integrate with Chart.js or similar library
        // For now, just placeholder
        console.log('Charts data:', data);
    }
    
    closeModals() {
        document.querySelectorAll('.modal').forEach(modal => {
            modal.style.display = 'none';
        });
    }

    handleImagePreview(e) {
        const file = e.target.files[0];
        const preview = document.getElementById('imagePreview');
        
        if (file) {
            const reader = new FileReader();
            reader.onload = (ev) => {
                if (!preview) return;
                const result = ev.target && ev.target.result;
                preview.textContent = '';
                if (typeof result === 'string' && /^data:image\/[a-z0-9+.\-]+;base64,/i.test(result)) {
                    const img = document.createElement('img');
                    img.src = result;
                    img.alt = 'Preview';
                    preview.appendChild(img);
                }
            };
            reader.readAsDataURL(file);
        } else if (preview) {
            preview.innerHTML = '<p>No image selected</p>';
        }
    }

    async deleteRole(roleId) {
        const confirmed = await window.toast.confirm('Are you sure you want to delete this role? This action cannot be undone.', { title: 'Delete role', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await fetch(`/api/admin/roles/${roleId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            if (response.ok) {
                this.loadRoles();
                window.toast.alert('Role deleted successfully!');
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error deleting role');
            }
        } catch (error) {
            console.error('Delete role error:', error);
            window.toast.alert('Error deleting role');
        }
    }

    openUserModal() {
        const modal = document.getElementById('userModal');
        if (modal) {
            modal.style.display = 'block';
        }
    }

    closeUserModal() {
        const modal = document.getElementById('userModal');
        if (modal) {
            modal.style.display = 'none';
            this.currentEditingUser = null;
        }
    }

    closePostModal() {
        const modal = document.getElementById('postModal');
        if (modal) {
            modal.style.display = 'none';
            this.resetPostForm();
        }
    }

    openRoleModal(roleId = null) {
        const modal = document.getElementById('roleModal');
        if (modal) {
            modal.style.display = 'block';
            if (roleId) {
                this.loadRoleData(roleId);
            } else {
                this.resetRoleForm();
            }
        }
    }

    closeRoleModal() {
        const modal = document.getElementById('roleModal');
        if (modal) {
            modal.style.display = 'none';
            this.resetRoleForm();
        }
    }

    resetPostForm() {
        const form = document.getElementById('postForm');
        if (form) {
            form.reset();
            const editor = document.getElementById('editor');
            if (editor && editor.__quill) {
                editor.__quill.setText('');
            }
            document.getElementById('imagePreview').innerHTML = '<i class="fas fa-image"></i>';
            document.getElementById('excerptCount').textContent = '0/200';
            
            // Reset modal title and clear current post ID
            const modalTitle = document.getElementById('postModalTitle');
            if (modalTitle) {
                modalTitle.textContent = 'Create New Post';
            }
            this.currentPostId = null;
        }
    }

    resetRoleForm() {
        const form = document.getElementById('roleForm');
        if (form) {
            form.reset();
            this.currentRoleId = null; // Clear the current role ID
            document.getElementById('roleModalTitle').textContent = 'Create New Role';
            // Load permissions instead of calling renderPermissions without parameters
            this.loadPermissions();
        }
    }

    updateUserRoles(userId, roles) {
        const userRow = document.querySelector(`[data-user-id="${userId}"]`);
        if (!userRow) return;
        
        const rolesCell = userRow.querySelector('.user-roles');
        if (rolesCell) {
            rolesCell.innerHTML = roles.map(role =>
                `<span class="role-badge">${_adminEscapeHtml(role.name || '')}</span>`
            ).join('');
        }
    }

    selectAllPermissions() {
        const checkboxes = document.querySelectorAll('#permissionsContainer input[type="checkbox"]');
        checkboxes.forEach(checkbox => {
            checkbox.checked = true;
        });
    }

    deselectAllPermissions() {
        const checkboxes = document.querySelectorAll('#permissionsContainer input[type="checkbox"]');
        checkboxes.forEach(checkbox => {
            checkbox.checked = false;
        });
    }

    async manageUserRoles(userId) {
        try {
            // Load user details and roles
            const [userResponse, rolesResponse, userRolesResponse] = await Promise.all([
                fetch(`/api/admin/users/${userId}`, {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                }),
                fetch('/api/admin/roles', {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                }),
                fetch(`/api/admin/users/${userId}/roles`, {
                    headers: { 'Authorization': `Bearer ${this.authToken}` }
                })
            ]);

            const user = await userResponse.json();
            const roles = await rolesResponse.json();
            const userRoles = await userRolesResponse.json();

            // Create role management modal
            const modal = document.createElement('div');
            modal.className = 'modal';
            modal.style.display = 'block';
            const safeUserId = Number(userId) || 0;
            const userDisplay = _adminEscapeHtml((user.user && (user.user.display_name || user.user.username)) || '');
            modal.innerHTML = `
                <div class="modal-content">
                    <div class="modal-header">
                        <h2>Manage Roles for ${userDisplay}</h2>
                        <button class="close-btn" data-action="remove-closest-modal">&times;</button>
                    </div>
                    <div class="modal-body">
                        <div class="user-roles-section">
                            <h4>Current Roles</h4>
                            <div class="current-roles">
                                ${userRoles.roles && userRoles.roles.length > 0 ?
                                    userRoles.roles.map(role => {
                                        const rid = Number(role.id) || 0;
                                        return `<span class="role-badge remove" data-action="admin-call" data-target="adminPanel" data-method="removeUserRole" data-arg-0="${safeUserId}" data-arg-1="${rid}">
                                            ${_adminEscapeHtml(role.name || '')} <i class="fas fa-times"></i>
                                        </span>`;
                                    }).join('') :
                                    '<p>No roles assigned</p>'
                                }
                            </div>
                        </div>
                        
                        <div class="user-roles-section">
                            <h4>Add New Role</h4>
                            <div class="add-role-form">
                                <select id="newRoleSelect">
                                    <option value="">Select a role...</option>
                                    ${roles.roles.filter(role =>
                                        !userRoles.roles || !userRoles.roles.find(ur => ur.id === role.id)
                                    ).map(role => {
                                        const rid = Number(role.id) || 0;
                                        return `<option value="${rid}">${_adminEscapeHtml(role.name || '')}</option>`;
                                    }).join('')}
                                </select>
                                <button class="btn btn-primary" data-action="admin-call" data-target="adminPanel" data-method="addUserRole" data-arg-0="${safeUserId}">
                                    <i class="fas fa-plus"></i> Add Role
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            document.body.appendChild(modal);
        } catch (error) {
            console.error('Error managing user roles:', error);
            window.toast.alert('Error loading user roles');
        }
    }

    async addUserRole(userId) {
        const roleSelect = document.getElementById('newRoleSelect');
        const roleId = roleSelect.value;
        
        if (!roleId) {
            window.toast.alert('Please select a role');
            return;
        }

        try {
            const response = await fetch(`/api/admin/users/${userId}/roles`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ roleId: parseInt(roleId) })
            });

            if (response.ok) {
                window.toast.alert('Role added successfully!');
                this.loadUsers(); // Refresh the users table
                document.querySelector('.modal').remove();
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error adding role');
            }
        } catch (error) {
            console.error('Error adding user role:', error);
            window.toast.alert('Error adding role');
        }
    }

    async removeUserRole(userId, roleId) {
        const confirmed = await window.toast.confirm('Are you sure you want to remove this role?', { title: 'Remove role', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;

        try {
            const response = await fetch(`/api/admin/users/${userId}/roles/${roleId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });

            if (response.ok) {
                window.toast.alert('Role removed successfully!');
                this.loadUsers(); // Refresh the users table
                document.querySelector('.modal').remove();
            } else {
                const data = await response.json();
                window.toast.alert(data.message || 'Error removing role');
            }
        } catch (error) {
            console.error('Error removing user role:', error);
            window.toast.alert('Error removing role');
        }
    }

    renderCharts(data) {
        // This would integrate with Chart.js or similar library
        // For now, just placeholder
        console.log('Charts data:', data);
    }
    
    // User Activity Monitoring
    async loadUserActivity() {
        try {
            console.log('Loading user activity data...');
            
            // Show loading state
            this.showUserActivityLoading();
            
            // Load overview data by default
            await this.loadUserActivityOverview();
            
            // Setup activity type switching
            this.setupUserActivityListeners();
            
        } catch (error) {
            console.error('User activity load error:', error);
            this.showUserActivityError();
        }
    }
    
    showUserActivityLoading() {
        const containers = ['overviewActivity', 'individualActivity', 'collectiveActivity', 'timelineActivity'];
        containers.forEach(containerId => {
            const container = document.getElementById(containerId);
            if (container) {
                container.innerHTML = '<div class="loading-placeholder"><i class="fas fa-spinner fa-spin"></i> Loading user activity...</div>';
            }
        });
    }
    
    showUserActivityError() {
        const containers = ['overviewActivity', 'individualActivity', 'collectiveActivity', 'timelineActivity'];
        containers.forEach(containerId => {
            const container = document.getElementById(containerId);
            if (container) {
                container.innerHTML = `
                    <div class="error-placeholder">
                        <i class="fas fa-exclamation-triangle"></i> 
                        Failed to load user activity data
                        <button class="btn btn-sm btn-primary" data-action="admin-call" data-target="adminPanel" data-method="loadUserActivity">
                            <i class="fas fa-redo"></i> Retry
                        </button>
                    </div>
                `;
            }
        });
    }
    
    setupUserActivityListeners() {
        // Activity type switching
        const activityTabs = document.querySelectorAll('[data-activity-type]');
        activityTabs.forEach(tab => {
            tab.addEventListener('click', (e) => {
                e.preventDefault();
                const type = tab.getAttribute('data-activity-type');
                this.switchActivityType(type);
            });
        });
        
        // Activity type selector (dropdown)
        const activityTypeSelect = document.getElementById('activityType');
        if (activityTypeSelect) {
            activityTypeSelect.addEventListener('change', (e) => {
                const type = e.target.value;
                this.switchActivityType(type);
            });
        }
        
        // Period selector
        const periodSelect = document.getElementById('activityPeriod');
        if (periodSelect) {
            periodSelect.addEventListener('change', (e) => {
                const period = e.target.value;
                const currentType = document.getElementById('activityType')?.value || 'overview';
                this.loadUserActivityData(period, currentType);
            });
        }
        
        // User selector for individual activity
        const userSelect = document.getElementById('userSelector');
        const userSearchInput = document.getElementById('userSearchInput');
        if (userSelect) {
            userSelect.addEventListener('change', (e) => {
                this.loadIndividualUserActivity(e.target.value);
            });
        }
        
        // User search functionality
        if (userSearchInput) {
            userSearchInput.addEventListener('input', (e) => {
                this.filterUsers(e.target.value);
            });
        }
        
        // Wall comments filter
        const wallCommentsFilter = document.getElementById('wallCommentsFilter');
        if (wallCommentsFilter) {
            wallCommentsFilter.addEventListener('change', (e) => {
                this.loadWallComments();
            });
        }
        
        // Comments filters
        const commentsPostFilter = document.getElementById('commentsPostFilter');
        const commentsStatusFilter = document.getElementById('commentsStatusFilter');
        if (commentsPostFilter) {
            commentsPostFilter.addEventListener('change', (e) => {
                this.loadComments();
            });
        }
        if (commentsStatusFilter) {
            commentsStatusFilter.addEventListener('change', (e) => {
                this.loadComments();
            });
        }
        
        // Wall comments user selector
        const wallUserSelector = document.getElementById('wallUserSelector');
        const wallUserSearchInput = document.getElementById('wallUserSearchInput');
        if (wallUserSelector) {
            wallUserSelector.addEventListener('change', (e) => {
                this.loadWallComments();
            });
        }
        
        // Wall comments user search functionality
        if (wallUserSearchInput) {
            wallUserSearchInput.addEventListener('input', (e) => {
                this.filterWallUsers(e.target.value);
            });
        }
    }
    
    switchActivityType(type) {
        // Update active tab
        document.querySelectorAll('[data-activity-type]').forEach(tab => {
            tab.classList.remove('active');
        });
        const activeTab = document.querySelector(`[data-activity-type="${type}"]`);
        if (activeTab) {
            activeTab.classList.add('active');
        }
        
        // Update dropdown selector
        const activityTypeSelect = document.getElementById('activityType');
        if (activityTypeSelect) {
            activityTypeSelect.value = type;
        }
        
        // Show/hide user selector for individual activity
        const userSelectorContainer = document.getElementById('userSelectorContainer');
        if (userSelectorContainer) {
            userSelectorContainer.style.display = type === 'individual' ? 'block' : 'none';
        }
        
        // Show/hide sections
        const sections = ['overviewActivity', 'individualActivity', 'collectiveActivity', 'timelineActivity'];
        sections.forEach(section => {
            const element = document.getElementById(section);
            if (element) {
                element.style.display = 'none';
            }
        });
        
        const targetSection = document.getElementById(`${type}Activity`);
        if (targetSection) {
            targetSection.style.display = 'block';
        }
        
        // Load appropriate data
        switch(type) {
            case 'overview':
                this.loadUserActivityOverview();
                break;
            case 'individual':
                this.loadIndividualUserActivity();
                break;
            case 'collective':
                this.loadCollectiveUserActivity();
                break;
            case 'timeline':
                this.loadUserActivityTimeline();
                break;
        }
    }
    
    async loadUserActivityData(period = '30', type = 'overview') {
        try {
            const headers = { 'X-Requested-With': 'XMLHttpRequest' };
            if (this.authToken) headers['Authorization'] = `Bearer ${this.authToken}`;
            const response = await fetch(`/api/admin/user-activity?type=${type}&period=${period}`, {
                headers,
                credentials: 'same-origin'
            });
            
            const data = await response.json();
            
            if (response.ok) {
                switch(type) {
                    case 'overview':
                        this.renderUserActivityOverview(data);
                        break;
                    case 'individual':
                        this.renderIndividualUserActivity(data);
                        break;
                    case 'collective':
                        this.renderCollectiveUserActivity(data);
                        break;
                    case 'timeline':
                        this.renderUserActivityTimeline(data);
                        break;
                }
            } else {
                console.error('User activity API error:', data);
                this.showUserActivityError();
            }
        } catch (error) {
            console.error('User activity load error:', error);
            this.showUserActivityError();
        }
    }
    
    async loadUserActivityOverview() {
        try {
            const period = document.getElementById('activityPeriod')?.value || '30';
            await this.loadUserActivityData(period, 'overview');
        } catch (error) {
            console.error('User activity overview error:', error);
            this.showUserActivityError();
        }
    }
    
    renderUserActivityOverview(data) {
        const container = document.getElementById('overviewActivity');
        if (!container) return;

        if (!data) {
            container.innerHTML = '<div class="error-placeholder">No activity data available</div>';
            return;
        }

        // API returns { summary, charts } (see /api/admin/user-activity); legacy SPA expected activitySummary / mostActiveUsers / activityTrends.
        const summaryRaw = data.summary || data.activitySummary || {};
        const num = (v) => (v == null || v === '' ? 0 : Number(v));
        const activitySummary = {
            totalUsers: num(summaryRaw.totalUsers ?? summaryRaw.totalusers ?? summaryRaw.total_users),
            activeAuthors: num(summaryRaw.activeAuthors ?? summaryRaw.activeauthors ?? summaryRaw.active_authors),
            activeCommenters: num(summaryRaw.activeCommenters ?? summaryRaw.activecommenters ?? summaryRaw.active_commenters),
            activeReactors: num(summaryRaw.activeReactors ?? summaryRaw.activereactors ?? summaryRaw.active_reactors),
            activeViewers: num(summaryRaw.activeViewers ?? summaryRaw.activeviewers ?? summaryRaw.active_viewers),
            totalTimeSpent: num(summaryRaw.totalTimeSpent ?? summaryRaw.totaltimespent ?? summaryRaw.total_time_spent)
        };

        const mostActiveUsers = data.charts?.mostActive ?? data.mostActiveUsers ?? [];
        const trends = data.charts?.trends ?? data.activityTrends;

        const fmtTime = (minutes) => {
            const m = Math.round(Number(minutes) || 0);
            if (m < 60) return `${m}m`;
            if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`;
            return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
        };

        container.innerHTML = `
            <div class="activity-overview">
                <div class="activity-stats-grid">
                    <div class="stat-card">
                        <div class="stat-icon"><i class="fas fa-users"></i></div>
                        <div class="stat-content">
                            <div class="stat-number">${activitySummary.totalUsers}</div>
                            <div class="stat-label">Total Users</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon"><i class="fas fa-pen"></i></div>
                        <div class="stat-content">
                            <div class="stat-number">${activitySummary.activeAuthors}</div>
                            <div class="stat-label">Active Authors</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon"><i class="fas fa-comments"></i></div>
                        <div class="stat-content">
                            <div class="stat-number">${activitySummary.activeCommenters}</div>
                            <div class="stat-label">Active Commenters</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon"><i class="fas fa-heart"></i></div>
                        <div class="stat-content">
                            <div class="stat-number">${activitySummary.activeReactors}</div>
                            <div class="stat-label">Active Reactors</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon"><i class="fas fa-eye"></i></div>
                        <div class="stat-content">
                            <div class="stat-number">${activitySummary.activeViewers}</div>
                            <div class="stat-label">Active Viewers</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon"><i class="fas fa-clock"></i></div>
                        <div class="stat-content">
                            <div class="stat-number">${fmtTime(activitySummary.totalTimeSpent)}</div>
                            <div class="stat-label">Total Time (sessions)</div>
                        </div>
                    </div>
                </div>
                
                <div class="activity-content-grid">
                    <div class="chart-container">
                        <h3>Most Active Users</h3>
                        <div class="active-users-list">
                            ${this.renderMostActiveUsers(mostActiveUsers)}
                        </div>
                    </div>
                    
                    <div class="chart-container">
                        <h3>Activity Trends</h3>
                        <canvas id="activityTrendsChart"></canvas>
                    </div>
                </div>
            </div>
        `;

        if (this._userActivityTrendsChart) {
            try { this._userActivityTrendsChart.destroy(); } catch (_) { /* ignore */ }
            this._userActivityTrendsChart = null;
        }
        if (trends && (Array.isArray(trends.labels) ? trends.labels.length : Array.isArray(trends) ? trends.length : 0) > 0) {
            this._userActivityTrendsChart = this.renderActivityTrendsChart(trends);
        }
    }
    
    renderMostActiveUsers(users) {
        if (!users || !Array.isArray(users)) {
            return '<div class="no-data">No active users data available</div>';
        }
        
        return users.map((user, index) => {
            const uid = Number(user.id) || 0;
            const avatar = _adminEscapeAttr(_adminSafeUrl(user.profile_picture, '/assets/default-avatar.svg'));
            return `
            <div class="active-user-item">
                <div class="user-rank">${index + 1}</div>
                <div class="user-avatar">
                    <img src="${avatar}" alt="${_adminEscapeAttr(user.username || '')}" data-fallback-src="/assets/default-avatar.svg">
                </div>
                <div class="user-info">
                    <div class="user-name">${_adminEscapeHtml((user.first_name || '') + ' ' + (user.last_name || ''))}</div>
                    <div class="user-username">@${_adminEscapeHtml(user.username || '')}</div>
                </div>
                <div class="user-stats">
                    <div class="stat">
                        <span class="stat-number">${Number(user.posts_count ?? user.posts_created) || 0}</span>
                        <span class="stat-label">Posts</span>
                    </div>
                    <div class="stat">
                        <span class="stat-number">${Number(user.comments_count ?? user.comments_posted) || 0}</span>
                        <span class="stat-label">Comments</span>
                    </div>
                    <div class="stat">
                        <span class="stat-number">${Number(user.reactions_count ?? user.pages_viewed) || 0}</span>
                        <span class="stat-label">Reactions</span>
                    </div>
                </div>
                <div class="user-actions">
                    <button class="btn btn-sm btn-outline" data-action="admin-call" data-target="adminPanel" data-method="viewIndividualUserActivity" data-arg-0="${uid}">
                        <i class="fas fa-eye"></i> View Details
                    </button>
                </div>
            </div>
        `;
        }).join('');
    }
    
    renderActivityTrendsChart(data) {
        const ctx = document.getElementById('activityTrendsChart');
        if (!ctx || typeof Chart === 'undefined') return null;

        const labelFor = (d) => {
            if (d == null) return '';
            if (d instanceof Date) return d.toLocaleDateString();
            const dt = new Date(d);
            return Number.isNaN(dt.getTime()) ? String(d) : dt.toLocaleDateString();
        };

        let labels;
        let datasets;

        if (data && !Array.isArray(data) && Array.isArray(data.labels)) {
            labels = data.labels.map(labelFor);
            datasets = [
                {
                    label: 'Post authors (distinct)',
                    data: (data.posts || []).map((v) => Number(v) || 0),
                    borderColor: 'rgb(37, 99, 235)',
                    backgroundColor: 'rgba(37, 99, 235, 0.15)',
                    tension: 0.25
                },
                {
                    label: 'Commenters (distinct)',
                    data: (data.comments || []).map((v) => Number(v) || 0),
                    borderColor: 'rgb(16, 185, 129)',
                    backgroundColor: 'rgba(16, 185, 129, 0.15)',
                    tension: 0.25
                },
                {
                    label: 'Reactors (distinct)',
                    data: (data.reactions || []).map((v) => Number(v) || 0),
                    borderColor: 'rgb(245, 158, 11)',
                    backgroundColor: 'rgba(245, 158, 11, 0.15)',
                    tension: 0.25
                }
            ];
        } else if (Array.isArray(data) && data.length > 0) {
            labels = data.map((item) => labelFor(item.date));
            datasets = [
                {
                    label: 'Active Users',
                    data: data.map((item) => Number(item.active_users) || 0),
                    borderColor: 'rgb(75, 192, 192)',
                    backgroundColor: 'rgba(75, 192, 192, 0.2)',
                    tension: 0.1
                },
                {
                    label: 'Total Actions',
                    data: data.map((item) => Number(item.total_actions) || 0),
                    borderColor: 'rgb(255, 99, 132)',
                    backgroundColor: 'rgba(255, 99, 132, 0.2)',
                    tension: 0.1
                }
            ];
        } else {
            return null;
        }

        return new Chart(ctx, {
            type: 'line',
            data: { labels, datasets },
            options: {
                responsive: true,
                scales: {
                    y: { beginAtZero: true }
                }
            }
        });
    }
    
    async loadIndividualUserActivity(userId = null) {
        try {
            if (!userId) {
                // Load user selector
                await this.loadUserSelector();
                return;
            }
            
            const period = document.getElementById('activityPeriod')?.value || '30';
            const headers = { 'X-Requested-With': 'XMLHttpRequest' };
            if (this.authToken) headers['Authorization'] = `Bearer ${this.authToken}`;
            const response = await fetch(`/api/admin/user-activity?type=individual&userId=${userId}&period=${period}`, {
                headers,
                credentials: 'same-origin'
            });
            
            const data = await response.json();
            
            if (response.ok) {
                this.renderIndividualUserActivity(data);
            } else {
                console.error('Individual user activity API error:', data);
                this.showUserActivityError();
            }
        } catch (error) {
            console.error('Individual user activity error:', error);
            this.showUserActivityError();
        }
    }
    
    async loadUserSelector() {
        try {
            const response = await fetch('/api/admin/users', {
                headers: {
                    'Authorization': `Bearer ${this.authToken}`
                }
            });
            
            const data = await response.json();
            
            if (response.ok && data.users) {
                const userSelect = document.getElementById('userSelector');
                if (userSelect) {
                    userSelect.innerHTML = `
                        <option value="">Select a user...</option>
                        ${data.users.map(user => {
                            const uid = Number(user.id) || 0;
                            const uname = _adminEscapeAttr(user.username || '');
                            const first = _adminEscapeAttr(user.first_name || '');
                            const last = _adminEscapeAttr(user.last_name || '');
                            const display = _adminEscapeHtml(`${user.first_name || ''} ${user.last_name || ''} (@${user.username || ''})`);
                            return `<option value="${uid}" data-username="${uname}" data-first-name="${first}" data-last-name="${last}">${display}</option>`;
                        }).join('')}
                    `;
                }
                
                // Store users for filtering
                this.allUsers = data.users;
            }
        } catch (error) {
            console.error('Load user selector error:', error);
        }
    }
    
    filterUsers(searchTerm) {
        const userSelector = document.getElementById('userSelector');
        if (!userSelector || !this.allUsers) return;
        
        const options = userSelector.querySelectorAll('option');
        const term = searchTerm.toLowerCase();
        
        options.forEach(option => {
            if (option.value === '') return; // Keep the placeholder
            
            const username = option.dataset.username?.toLowerCase() || '';
            const firstName = option.dataset.firstName?.toLowerCase() || '';
            const lastName = option.dataset.lastName?.toLowerCase() || '';
            const fullName = `${firstName} ${lastName}`.toLowerCase();
            
            if (username.includes(term) || firstName.includes(term) || lastName.includes(term) || fullName.includes(term)) {
                option.style.display = 'block';
            } else {
                option.style.display = 'none';
            }
        });
    }
    
    filterWallUsers(searchTerm) {
        const wallUserSelector = document.getElementById('wallUserSelector');
        if (!wallUserSelector || !this.allWallUsers) return;
        
        const options = wallUserSelector.querySelectorAll('option');
        const term = searchTerm.toLowerCase();
        
        options.forEach(option => {
            if (option.value === '') return; // Keep the placeholder
            
            const username = option.dataset.username?.toLowerCase() || '';
            const firstName = option.dataset.firstName?.toLowerCase() || '';
            const lastName = option.dataset.lastName?.toLowerCase() || '';
            const fullName = `${firstName} ${lastName}`.toLowerCase();
            
            if (username.includes(term) || firstName.includes(term) || lastName.includes(term) || fullName.includes(term)) {
                option.style.display = 'block';
            } else {
                option.style.display = 'none';
            }
        });
    }
    
    renderIndividualUserActivity(data) {
        const container = document.getElementById('individualActivity');
        if (!container) return;
        
        if (!data || !data.user) {
            container.innerHTML = '<div class="error-placeholder">No user data available</div>';
            return;
        }
        
        const { user, posts, comments, reactions, pageViews, sessions, engagementMetrics, geographicActivity, deviceActivity } = data;
        
        const safeAvatar = _adminEscapeAttr(_adminSafeUrl(user.profile_picture, '/assets/default-avatar.svg'));
        container.innerHTML = `
            <div class="individual-activity">
                <div class="user-activity-header">
                    <div class="user-info">
                        <div class="user-avatar">
                            <img src="${safeAvatar}" alt="${_adminEscapeAttr(user.username || '')}" data-fallback-src="/assets/default-avatar.svg">
                        </div>
                        <div class="user-details">
                            <h3>${_adminEscapeHtml((user.first_name || '') + ' ' + (user.last_name || ''))}</h3>
                            <p>@${_adminEscapeHtml(user.username || '')} • ${_adminEscapeHtml(user.email || '')}</p>
                            <p>Member since ${_adminEscapeHtml(new Date(user.created_at).toLocaleDateString())}</p>
                        </div>
                    </div>
                </div>
                
                <div class="engagement-metrics">
                    <h3>Engagement Metrics</h3>
                    <div class="metrics-grid">
                        <div class="metric-card">
                            <div class="metric-icon"><i class="fas fa-file-alt"></i></div>
                            <div class="metric-content">
                                <div class="metric-number">${engagementMetrics.posts_created || 0}</div>
                                <div class="metric-label">Posts Created</div>
                            </div>
                        </div>
                        <div class="metric-card">
                            <div class="metric-icon"><i class="fas fa-comments"></i></div>
                            <div class="metric-content">
                                <div class="metric-number">${engagementMetrics.comments_posted || 0}</div>
                                <div class="metric-label">Comments Posted</div>
                            </div>
                        </div>
                        <div class="metric-card">
                            <div class="metric-icon"><i class="fas fa-eye"></i></div>
                            <div class="metric-content">
                                <div class="metric-number">${engagementMetrics.pages_viewed || 0}</div>
                                <div class="metric-label">Pages Viewed</div>
                            </div>
                        </div>
                        <div class="metric-card">
                            <div class="metric-icon"><i class="fas fa-clock"></i></div>
                            <div class="metric-content">
                                <div class="metric-number">${Math.round(engagementMetrics.total_time_spent / 60) || 0}</div>
                                <div class="metric-label">Minutes Spent</div>
                            </div>
                        </div>
                    </div>
                </div>
                
                <div class="activity-content-grid">
                    <div class="chart-container">
                        <h3>User's Posts (${posts.length})</h3>
                        <div class="activity-list">
                            ${this.renderUserPosts(posts)}
                        </div>
                    </div>
                    
                    <div class="chart-container">
                        <h3>User's Comments (${comments.length})</h3>
                        <div class="activity-list">
                            ${this.renderUserComments(comments)}
                        </div>
                    </div>
                    
                    <div class="chart-container">
                        <h3>Geographic Activity</h3>
                        <div class="activity-list">
                            ${this.renderGeographicActivity(geographicActivity)}
                        </div>
                    </div>
                    
                    <div class="chart-container">
                        <h3>Device Activity</h3>
                        <div class="activity-list">
                            ${this.renderDeviceActivity(deviceActivity)}
                        </div>
                    </div>
                </div>
            </div>
        `;
    }
    
    renderUserPosts(posts) {
        if (!posts || posts.length === 0) {
            return '<div class="no-data">No posts found</div>';
        }
        
        return posts.map(post => `
            <div class="activity-item">
                <div class="activity-icon">
                    <i class="fas fa-file-alt"></i>
                </div>
                <div class="activity-content">
                    <h4>${_adminEscapeHtml(post.title)}</h4>
                    <p>${_adminEscapeHtml(post.excerpt || 'No excerpt')}</p>
                    <div class="activity-meta">
                        <span><i class="fas fa-eye"></i> ${Number(post.view_count) || 0} views</span>
                        <span><i class="fas fa-comments"></i> ${Number(post.comment_count) || 0} comments</span>
                        <span><i class="fas fa-heart"></i> ${Number(post.reaction_count) || 0} reactions</span>
                        <span><i class="fas fa-calendar"></i> ${_adminEscapeHtml(new Date(post.created_at).toLocaleDateString())}</span>
                    </div>
                </div>
            </div>
        `).join('');
    }
    
    renderUserComments(comments) {
        if (!comments || comments.length === 0) {
            return '<div class="no-data">No comments found</div>';
        }
        
        return comments.map(comment => `
            <div class="activity-item">
                <div class="activity-icon">
                    <i class="fas fa-comment"></i>
                </div>
                <div class="activity-content">
                    <h4>Comment on: ${_adminEscapeHtml(comment.post_title || 'Unknown Post')}</h4>
                    <p>${_adminEscapeHtml(comment.content || '')}</p>
                    <div class="activity-meta">
                        <span><i class="fas fa-calendar"></i> ${_adminEscapeHtml(new Date(comment.created_at).toLocaleDateString())}</span>
                        <span><i class="fas fa-check-circle"></i> ${comment.is_approved ? 'Approved' : 'Pending'}</span>
                    </div>
                </div>
            </div>
        `).join('');
    }
    
    renderGeographicActivity(activity) {
        if (!activity || activity.length === 0) {
            return '<div class="no-data">No geographic data available</div>';
        }
        
        return activity.map(item => `
            <div class="activity-item">
                <div class="activity-icon">
                    <i class="fas fa-map-marker-alt"></i>
                </div>
                <div class="activity-content">
                    <h4>${_adminEscapeHtml([item.city, item.region, item.country].filter(Boolean).join(', '))}</h4>
                    <div class="activity-meta">
                        <span><i class="fas fa-eye"></i> ${Number(item.visits) || 0} visits</span>
                        <span><i class="fas fa-clock"></i> ${Math.round(Number(item.avg_time_on_page) || 0)}s avg</span>
                    </div>
                </div>
            </div>
        `).join('');
    }
    
    renderDeviceActivity(activity) {
        if (!activity || activity.length === 0) {
            return '<div class="no-data">No device data available</div>';
        }
        
        return activity.map(item => `
            <div class="activity-item">
                <div class="activity-icon">
                    <i class="fas fa-${item.device_type === 'mobile' ? 'mobile-alt' : item.device_type === 'tablet' ? 'tablet-alt' : 'desktop'}"></i>
                </div>
                <div class="activity-content">
                    <h4>${_adminEscapeHtml((item.device_type || 'Unknown') + ' - ' + (item.browser || 'Unknown'))}</h4>
                    <p>OS: ${_adminEscapeHtml(item.os || 'Unknown')}</p>
                    <div class="activity-meta">
                        <span><i class="fas fa-eye"></i> ${Number(item.visits) || 0} visits</span>
                        <span><i class="fas fa-clock"></i> ${_adminEscapeHtml(this.formatDuration(item.avg_time_on_page))} avg</span>
                    </div>
                </div>
            </div>
        `).join('');
    }
    
    formatDuration(seconds) {
        if (!seconds || seconds < 1) return '0s';
        
        const minutes = Math.floor(seconds / 60);
        const remainingSeconds = Math.round(seconds % 60);
        
        if (minutes > 0) {
            return `${minutes}m ${remainingSeconds}s`;
        } else {
            return `${remainingSeconds}s`;
        }
    }
    
    async loadCollectiveUserActivity() {
        try {
            const period = document.getElementById('activityPeriod')?.value || '30';
            await this.loadUserActivityData(period, 'collective');
        } catch (error) {
            console.error('Collective user activity error:', error);
            this.showUserActivityError();
        }
    }
    
    renderCollectiveUserActivity(data) {
        const container = document.getElementById('collectiveActivity');
        if (!container) return;
        
        if (!data) {
            container.innerHTML = '<div class="error-placeholder">No collective activity data available</div>';
            return;
        }
        
        container.innerHTML = `
            <div class="collective-activity">
                <div class="activity-grid">
                    <div class="chart-container">
                        <h3>Activity by User Type</h3>
                        <canvas id="userTypeActivityChart"></canvas>
                    </div>
                    <div class="chart-container">
                        <h3>Activity by Time of Day</h3>
                        <canvas id="timeOfDayActivityChart"></canvas>
                    </div>
                    <div class="chart-container">
                        <h3>Activity by Day of Week</h3>
                        <canvas id="dayOfWeekActivityChart"></canvas>
                    </div>
                    <div class="chart-container">
                        <h3>Engagement Distribution</h3>
                        <canvas id="engagementDistributionChart"></canvas>
                    </div>
                </div>
            </div>
        `;
        
        // Render charts if data is available
        if (data.userTypeActivity) {
            this.renderUserTypeActivityChart(data.userTypeActivity);
        }
        if (data.timeOfDayActivity) {
            this.renderTimeOfDayActivityChart(data.timeOfDayActivity);
        }
        if (data.dayOfWeekActivity) {
            this.renderDayOfWeekActivityChart(data.dayOfWeekActivity);
        }
        if (data.engagementDistribution) {
            this.renderEngagementDistributionChart(data.engagementDistribution);
        }
    }
    
    async loadUserActivityTimeline() {
        try {
            const period = document.getElementById('activityPeriod')?.value || '30';
            await this.loadUserActivityData(period, 'timeline');
        } catch (error) {
            console.error('User activity timeline error:', error);
            this.showUserActivityError();
        }
    }
    
    renderUserActivityTimeline(data) {
        const container = document.getElementById('timelineActivity');
        if (!container) return;
        
        if (!data || !data.timeline) {
            container.innerHTML = '<div class="error-placeholder">No timeline data available</div>';
            return;
        }
        
        container.innerHTML = `
            <div class="activity-timeline">
                <h3>User Activity Timeline</h3>
                <div class="timeline-list">
                    ${this.renderTimelineItems(data.timeline)}
                </div>
            </div>
        `;
    }
    
    renderTimelineItems(timeline) {
        if (!timeline || timeline.length === 0) {
            return '<div class="no-data">No timeline data available</div>';
        }
        
        return timeline.map(item => `
            <div class="timeline-item">
                <div class="timeline-icon">
                    <i class="fas fa-${this.getActivityIcon(item.activity_type)}"></i>
                </div>
                <div class="timeline-content">
                    <h4>${_adminEscapeHtml(item.title || 'Activity')}</h4>
                    <p>${_adminEscapeHtml(item.description || '')}</p>
                    <div class="timeline-meta">
                        <span><i class="fas fa-user"></i> ${_adminEscapeHtml(item.user_name || 'Unknown')}</span>
                        <span><i class="fas fa-calendar"></i> ${_adminEscapeHtml(new Date(item.created_at).toLocaleString())}</span>
                    </div>
                </div>
            </div>
        `).join('');
    }
    
    getActivityIcon(activityType) {
        const icons = {
            'post': 'file-alt',
            'comment': 'comment',
            'reaction': 'heart',
            'view': 'eye',
            'login': 'sign-in-alt',
            'logout': 'sign-out-alt',
            'registration': 'user-plus',
            'profile_update': 'user-edit'
        };
        return icons[activityType] || 'circle';
    }
    
    viewIndividualUserActivity(userId) {
        this.switchActivityType('individual');
        this.loadIndividualUserActivity(userId);
    }
    
    // Chart rendering methods for collective activity
    renderUserTypeActivityChart(data) {
        const ctx = document.getElementById('userTypeActivityChart');
        if (!ctx || !data) return;
        
        const labels = data.map(item => item.user_type || 'Unknown');
        const values = data.map(item => item.count || 0);
        
        new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: labels,
                datasets: [{
                    data: values,
                    backgroundColor: [
                        'rgba(255, 99, 132, 0.8)',
                        'rgba(54, 162, 235, 0.8)',
                        'rgba(255, 206, 86, 0.8)',
                        'rgba(75, 192, 192, 0.8)',
                        'rgba(153, 102, 255, 0.8)'
                    ]
                }]
            },
            options: {
                responsive: true,
                plugins: {
                    legend: {
                        position: 'bottom'
                    }
                }
            }
        });
    }
    
    renderTimeOfDayActivityChart(data) {
        const ctx = document.getElementById('timeOfDayActivityChart');
        if (!ctx || !data) return;
        
        const labels = data.map(item => `${item.hour}:00`);
        const values = data.map(item => item.count || 0);
        
        new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Activity Count',
                    data: values,
                    backgroundColor: 'rgba(54, 162, 235, 0.8)'
                }]
            },
            options: {
                responsive: true,
                scales: {
                    y: {
                        beginAtZero: true
                    }
                }
            }
        });
    }
    
    renderDayOfWeekActivityChart(data) {
        const ctx = document.getElementById('dayOfWeekActivityChart');
        if (!ctx || !data) return;
        
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const labels = data.map(item => dayNames[item.day_of_week - 1] || 'Unknown');
        const values = data.map(item => item.count || 0);
        
        new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Activity Count',
                    data: values,
                    backgroundColor: 'rgba(75, 192, 192, 0.8)'
                }]
            },
            options: {
                responsive: true,
                scales: {
                    y: {
                        beginAtZero: true
                    }
                }
            }
        });
    }
    
    renderEngagementDistributionChart(data) {
        const ctx = document.getElementById('engagementDistributionChart');
        if (!ctx || !data) return;
        
        const labels = data.map(item => item.engagement_level || 'Unknown');
        const values = data.map(item => item.count || 0);
        
        new Chart(ctx, {
            type: 'pie',
            data: {
                labels: labels,
                datasets: [{
                    data: values,
                    backgroundColor: [
                        'rgba(255, 99, 132, 0.8)',
                        'rgba(54, 162, 235, 0.8)',
                        'rgba(255, 206, 86, 0.8)',
                        'rgba(75, 192, 192, 0.8)'
                    ]
                }]
            },
            options: {
                responsive: true,
                plugins: {
                    legend: {
                        position: 'bottom'
                    }
                }
            }
        });
    }
}

// Initialize admin panel
const adminPanel = new AdminPanel();
window.adminManager = adminPanel; 
