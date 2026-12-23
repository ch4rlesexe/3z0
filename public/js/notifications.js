class NotificationManager {
    constructor() {
        this.notifications = [];
        this.unreadCount = 0;
        this.isDropdownOpen = false;
        this.badgeInitialized = false;
        this.init();
    }

    init() {
        this.setupElements();
        this.setupEventListeners();
        
        // Set initial badge to empty to prevent flash
        this.updateBadge(true);
        
        // Listen for authentication events
        document.addEventListener('auth-verified', (e) => {
            this.startLoggedInServices();
        });

        document.addEventListener('auth-logout', () => {
            this.stopLoggedInServices();
        });

        // Listen for navbar-loaded event (from load-navbar.js)
        document.addEventListener('navbar-loaded', () => {
            this.setupElements();
            this.updateBadge(true);
            if (window.authManager && window.authManager.isAuthenticated(true)) {
                this.loadUnreadCount();
            }
        });

        // Removed scroll badge bound listener which caused scrolling glitches

        // If authManager is already initialized and user is authenticated
        if (window.authManager && window.authManager.isAuthenticated(true)) {
            this.startLoggedInServices();
        }
        
        // Also try to setup elements again after a delay (for dynamically loaded navbars)
        setTimeout(() => {
            if (!this.bell) {
                this.setupElements();
                this.setupEventListeners();
                this.updateBadge(true);
                
                // If authenticated, we might need a refresh
                if (window.authManager && window.authManager.isAuthenticated(true)) {
                    this.loadUnreadCount();
                }
            }
        }, 500);
    }

    startLoggedInServices() {
        // Load initial data
        this.loadUnreadCount();
        this.loadNotifications();
        
        // Start background polling
        this.startPolling();
    }

    stopLoggedInServices() {
        // Stop polling
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
        }
        
        // Clear data
        this.notifications = [];
        this.unreadCount = 0;
        this.updateBadge(true);
    }

    setupElements() {
        this.bell = document.getElementById('notificationBell');
        this.badge = document.getElementById('notificationBadge');
        
        
        if (!this.dropdown) {
            this.dropdown = this.createDropdown();
        }
        
        if (this.bell) {
            // Append dropdown to the user menu container instead of the bell
            const userMenu = this.bell.closest('.user-menu');
            if (userMenu) {
                // Only append if not already appended
                if (!userMenu.contains(this.dropdown)) {
                    userMenu.appendChild(this.dropdown);
                }
            } else {
                // Fallback to document body if user menu not found
                if (!document.body.contains(this.dropdown)) {
                    document.body.appendChild(this.dropdown);
                }
            }
        } else {
            // Bell element not found yet — will retry
        }
    }
    // Removed ensureBadgeAnchored to prevent scrolling glitch

    createDropdown() {
        const dropdown = document.createElement('div');
        dropdown.className = 'notification-dropdown';
        dropdown.innerHTML = `
            <div class="notification-header">
                <h3>Notifications</h3>
                <div class="notification-actions">
                    <button class="mark-all-read" id="markAllReadBtn">Mark all read</button>
                    <button class="view-all-notifications" id="viewAllBtn">View All</button>
                </div>
            </div>
            <div class="notification-list" id="notificationList">
                <div class="notification-empty">
                    <i class="fas fa-bell-slash"></i>
                    <p>No new notifications</p>
                </div>
            </div>
        `;
        return dropdown;
    }

    setupEventListeners() {
        const safeClosest = (target, selector) => {
            if (!target) return null;
            if (target instanceof Element) return target.closest(selector);
            if (target.parentElement) return target.parentElement.closest(selector);
            return null;
        };

        // Use delegation for everything to avoid stale element issues and 
        // ensure multi-dropdown coordination works correctly.
        document.addEventListener('click', (e) => {
            const bell = safeClosest(e.target, '#notificationBell');
            const dropdown = safeClosest(e.target, '.notification-dropdown');
            
            if (bell) {
                // Toggle notification dropdown
                this.toggleDropdown();
                return;
            }

            // Close notification dropdown if clicking outside
            if (this.isDropdownOpen && !dropdown) {
                this.closeDropdown();
            }
        });

        // Mark all as read
        const markAllReadBtn = this.dropdown.querySelector('#markAllReadBtn');
        if (markAllReadBtn) {
            markAllReadBtn.addEventListener('click', () => {
                this.markAllAsRead();
            });
        }

        // View all notifications
        const viewAllBtn = this.dropdown.querySelector('#viewAllBtn');
        if (viewAllBtn) {
            viewAllBtn.addEventListener('click', () => {
                this.viewAllNotifications();
            });
        }
    }

    async loadNotifications() {
        // Don't attempt fetch if not authenticated
        if (!window.authManager || !window.authManager.isAuthenticated(true)) {
            this.notifications = [];
            this.updateUnreadCount();
            this.renderNotifications();
            return;
        }

        try {
            const response = await fetch('/api/notifications', {
                credentials: 'same-origin'
            });

            if (response.ok) {
                const data = await response.json();
                this.notifications = data.notifications || [];
                this.updateUnreadCount();
                this.renderNotifications();
            } else {
                // If not authenticated (401) or other error, show empty state
                if (response.status === 401) {
                    this.notifications = [];
                    this.updateUnreadCount();
                    this.renderNotifications();
                    return;
                }
                this.notifications = [];
                this.updateUnreadCount();
                this.renderNotifications();
            }
        } catch (_) {
            // On error, show empty state
            this.notifications = [];
            this.updateUnreadCount();
            this.renderNotifications();
        }
    }

    async loadUnreadCount() {
        // Don't attempt fetch if not authenticated
        if (!window.authManager || !window.authManager.isAuthenticated(true)) {
            this.unreadCount = 0;
            this.badgeInitialized = true;
            this.updateBadge();
            return;
        }

        try {
            const response = await fetch('/api/notifications/unread-count', {
                credentials: 'same-origin',
                cache: 'no-cache'
            });

            if (response.ok) {
                const data = await response.json();
                this.unreadCount = data.count;
                this.badgeInitialized = true;
                this.updateBadge();
            } else {
                if (response.status === 401) {
                    this.unreadCount = 0;
                    this.badgeInitialized = true;
                    this.updateBadge();
                    return;
                }
                this.unreadCount = 0;
                this.badgeInitialized = true;
                this.updateBadge();
            }
        } catch (_) {
            this.unreadCount = 0;
            this.badgeInitialized = true;
            this.updateBadge();
        }
    }

    updateUnreadCount() {
        this.unreadCount = this.notifications.filter(n => !n.is_read).length;
        this.updateBadge();
    }

    updateBadge(forceHide = false) {
        if (this.badge) {
            if (this.unreadCount > 0 && !forceHide && this.badgeInitialized) {
                this.badge.textContent = this.unreadCount > 9 ? '9+' : this.unreadCount;
                this.badge.classList.remove('d-none');
                this.badge.classList.add('d-flex');
            } else {
                this.badge.classList.add('d-none');
                this.badge.classList.remove('d-flex');
            }
        }
    }

    renderNotifications() {
        const list = this.dropdown.querySelector('#notificationList');
        
        if (!this.notifications || this.notifications.length === 0) {
            list.innerHTML = `
                <div class="notification-empty">
                    <i class="fas fa-bell-slash"></i>
                    <p>No new notifications</p>
                    <small>You're all caught up!</small>
                </div>
            `;
            return;
        }

        // Show only the first 5 notifications in the dropdown
        const displayNotifications = this.notifications.slice(0, 5);
        list.innerHTML = '';
        displayNotifications.forEach((notification) => {
            const url = this.getNotificationUrl(notification);
            const safeUrl = this.sanitizeRelativeUrl(url);
            const isInvitation = notification.type === 'coauthor_invite';
            const data = this.parseNotificationData(notification.data);

            const item = document.createElement('div');
            item.className = `notification-item ${notification.is_read ? '' : 'unread'} ${isInvitation ? 'notification-invitation' : ''}`.trim();
            item.setAttribute('data-id', String(notification.id));

            if (!isInvitation) {
                item.classList.add('cursor-pointer');
                item.addEventListener('click', () => {
                    // Fire-and-forget the read-marker so navigation is not blocked.
                    if (!notification.is_read) {
                        this.markAsRead(notification.id);
                    }
                    if (safeUrl) {
                        window.location.href = safeUrl;
                    }
                });
            }

            const content = document.createElement('div');
            content.className = 'notification-content';

            const avatarWrap = document.createElement('div');
            avatarWrap.className = 'notification-avatar';
            const safeAvatarUrl = this.sanitizeImageUrl(notification.from_avatar);
            if (safeAvatarUrl) {
                const avatar = document.createElement('img');
                avatar.src = safeAvatarUrl;
                avatar.alt = 'Avatar';
                avatarWrap.appendChild(avatar);
            } else {
                const icon = document.createElement('i');
                icon.className = 'fas fa-user';
                avatarWrap.appendChild(icon);
            }

            const textWrap = document.createElement('div');
            textWrap.className = 'notification-text';

            const titleEl = document.createElement('div');
            titleEl.className = 'notification-title';
            titleEl.textContent = notification.title || '';

            const messageEl = document.createElement('div');
            messageEl.className = 'notification-message';
            messageEl.textContent = notification.message || '';

            textWrap.appendChild(titleEl);
            textWrap.appendChild(messageEl);

            if (isInvitation && !notification.is_read) {
                const actions = document.createElement('div');
                actions.className = 'notification-actions-inline m-t-10 d-flex gap-8';

                const invitationId = Number(data.invitation_id);
                if (Number.isFinite(invitationId)) {
                    const acceptBtn = document.createElement('button');
                    acceptBtn.className = 'btn btn-sm btn-primary';
                    acceptBtn.textContent = 'Accept';
                    acceptBtn.addEventListener('click', (event) => {
                        event.stopPropagation();
                        this.acceptInvitation(invitationId, notification.id);
                    });

                    const rejectBtn = document.createElement('button');
                    rejectBtn.className = 'btn btn-sm btn-outline';
                    rejectBtn.textContent = 'Reject';
                    rejectBtn.addEventListener('click', (event) => {
                        event.stopPropagation();
                        this.rejectInvitation(invitationId, notification.id);
                    });

                    actions.appendChild(acceptBtn);
                    actions.appendChild(rejectBtn);
                    textWrap.appendChild(actions);
                }
            } else if (isInvitation) {
                const status = this.getCoauthorInviteStatus(notification);
                if (status) {
                    const statusEl = document.createElement('div');
                    statusEl.className = 'notification-invite-status m-t-8';
                    statusEl.textContent = status === 'accepted'
                        ? 'Accepted'
                        : status === 'rejected'
                            ? 'Declined'
                            : 'Responded';
                    textWrap.appendChild(statusEl);
                }
            }

            const timeEl = document.createElement('div');
            timeEl.className = 'notification-time';
            timeEl.textContent = this.formatTime(notification.created_at);
            textWrap.appendChild(timeEl);

            content.appendChild(avatarWrap);
            content.appendChild(textWrap);
            item.appendChild(content);
            list.appendChild(item);
        });

        // If there are more than 5 notifications, add a "show more" indicator
        if (this.notifications.length > 5) {
            const more = document.createElement('div');
            more.className = 'notification-more';
            const text = document.createElement('p');
            text.textContent = `And ${this.notifications.length - 5} more notifications`;
            const button = document.createElement('button');
            button.className = 'btn btn-sm btn-outline';
            button.textContent = 'View All';
            button.addEventListener('click', () => this.viewAllNotifications());
            more.appendChild(text);
            more.appendChild(button);
            list.appendChild(more);
        }
    }

    getCoauthorInviteStatus(notification) {
        const data = this.parseNotificationData(notification && notification.data);
        if (data.resolved === 'accepted' || data.resolved === 'rejected') return data.resolved;
        if (notification && notification.is_read) return 'responded';
        return 'pending';
    }

    applyCoauthorInviteResolution(notificationId, resolution) {
        const notification = this.notifications.find((n) => n.id === notificationId);
        if (!notification) return;
        notification.is_read = true;
        notification.message = resolution === 'accepted'
            ? 'You accepted this co-author invitation.'
            : 'You declined this co-author invitation.';
        let data = this.parseNotificationData(notification.data);
        data.resolved = resolution;
        notification.data = data;
    }

    parseNotificationData(rawData) {
        if (!rawData) return {};
        if (typeof rawData === 'object') return rawData;
        if (typeof rawData !== 'string') return {};
        try {
            return JSON.parse(rawData);
        } catch (_) {
            return {};
        }
    }

    sanitizeRelativeUrl(url) {
        if (!url || typeof url !== 'string') return null;
        const trimmed = url.trim();
        if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
        return trimmed;
    }

    sanitizeImageUrl(url) {
        if (!url || typeof url !== 'string') return null;
        const trimmed = url.trim();
        if (trimmed.startsWith('/')) return trimmed;
        if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
        return null;
    }

    formatTime(timestamp) {
        const date = new Date(timestamp);
        const now = new Date();
        const diff = now - date;
        
        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        if (minutes < 1) return 'Just now';
        if (minutes < 60) return `${minutes}m ago`;
        if (hours < 24) return `${hours}h ago`;
        if (days < 7) return `${days}d ago`;
        
        return date.toLocaleDateString();
    }

    toggleDropdown() {
        if (this.isDropdownOpen) {
            this.closeDropdown();
        } else {
            this.openDropdown();
        }
    }

    openDropdown() {
        this.isDropdownOpen = true;
        this.dropdown.classList.add('show');
        this.loadNotifications(); // Refresh notifications when opening
    }

    closeDropdown() {
        this.isDropdownOpen = false;
        this.dropdown.classList.remove('show');
    }

    async markAsRead(notificationId) {
        try {
            const response = await fetch(`/api/notifications/${notificationId}/read`, {
                method: 'PATCH',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin'
            });

            if (response.ok) {
                const notification = this.notifications.find(
                    (n) => Number(n.id) === Number(notificationId)
                );
                if (notification) {
                    notification.is_read = true;
                    this.updateUnreadCount();
                    this.renderNotifications();
                }
                await this.loadUnreadCount();
            }
        } catch (_) {
        }
    }

    async markAllAsRead() {
        try {
            const response = await fetch('/api/notifications/read-all', {
                method: 'PATCH',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin'
            });

            if (response.ok) {
                this.notifications.forEach(n => n.is_read = true);
                this.updateUnreadCount();
                this.renderNotifications();
                // Reload the unread count from server to update badge
                this.loadUnreadCount();
            }
        } catch (_) {
        }
    }

    startPolling() {
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
        }
        
        // Poll for new notifications every 30 seconds
        this.pollingInterval = setInterval(() => {
            this.loadUnreadCount();
        }, 30000);
    }

    // Method to add a new notification (for real-time updates)
    addNotification(notification) {
        this.notifications.unshift(notification);
        this.updateUnreadCount();
        this.renderNotifications();
    }

    // Method to view all notifications (redirect to notifications page)
    viewAllNotifications() {
        // Close the dropdown first
        this.closeDropdown();
        
        // Redirect to a notifications page (you can create this page)
        window.location.href = '/notifications';
    }

    async acceptInvitation(invitationId, notificationId) {
        try {
            const response = await fetch(`/api/posts/coauthor-invitation/${invitationId}/accept`, {
                method: 'POST',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin'
            });

            if (response.ok) {
                if (window.toast) window.toast.success('Invitation accepted!');
                this.applyCoauthorInviteResolution(notificationId, 'accepted');
                await this.markAsRead(notificationId);
                await this.loadNotifications();
                await this.loadUnreadCount();
            } else {
                const data = await response.json();
                if (window.toast) window.toast.error(data.message || 'Failed to accept invitation');
            }
        } catch (_) {
        }
    }

    async rejectInvitation(invitationId, notificationId) {
        try {
            const response = await fetch(`/api/posts/coauthor-invitation/${invitationId}/reject`, {
                method: 'POST',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin'
            });

            if (response.ok) {
                if (window.toast) window.toast.info('Invitation rejected');
                this.applyCoauthorInviteResolution(notificationId, 'rejected');
                await this.markAsRead(notificationId);
                await this.loadNotifications();
                await this.loadUnreadCount();
            } else {
                const data = await response.json();
                if (window.toast) window.toast.error(data.message || 'Failed to reject invitation');
            }
        } catch (_) {
        }
    }
    
    // Get URL for notification based on type
    getNotificationUrl(notification) {
        if (!notification || !notification.type) return null;

        const data = this.parseNotificationData(notification.data);

        // Explicit action_url from the notification payload (e.g. admin-created
        // notifications with a direct link). Takes precedence over type-based
        // defaults, but must survive sanitizeRelativeUrl in the caller.
        const explicit = notification.action_url || (data && data.action_url);
        if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();

        const relatedId = notification.related_id || (data && data.related_id);
        const slug = notification.post_slug;

        switch (notification.type) {
            case 'comment':
                if (slug) return `/blogs/${slug}`;
                if (relatedId) return `/blogs/${relatedId}`;
                return '/blog';
                
            case 'wall_comment':
            case 'wall_reply': {
                const wallUser = data && (data.wall_username || data.wall_user_id);
                if (wallUser) {
                    const anchor = data && data.wall_message_id ? `#wall-message-${data.wall_message_id}` : '';
                    return `/user/${wallUser}${anchor}`;
                }
                if (notification.from_username) return `/user/${notification.from_username}`;
                return '/';
            }
                
            case 'post_like':
                if (slug) return `/blogs/${slug}`;
                if (relatedId) return `/blogs/${relatedId}`;
                return '/blog';
                
            case 'follow':
                if (notification.from_user_id) {
                    return `/user/${notification.from_username || notification.from_user_id}`;
                }
                return '/';
                
            case 'comment_like':
                if (slug) return `/blogs/${slug}`;
                if (relatedId) return `/blogs/${relatedId}`;
                return '/blog';
                
            case 'coauthor_invite':
            case 'coauthor_removed':
                if (slug) return `/blogs/${slug}`;
                if (data && data.post_slug) return `/blogs/${data.post_slug}`;
                if (data && data.post_id) return `/blogs/${data.post_id}`;
                return '/blog';
                
            case 'mention':
                if (slug) return `/blogs/${slug}`;
                if (data && data.post_id) return `/blogs/${data.post_id}`;
                return '/blog';
                
            case 'system':
                // For contact replies, open the actual contact thread directly.
                if (data && data.thread_token) {
                    return `/contact/thread/${encodeURIComponent(data.thread_token)}`;
                }
                return '/account#messages';
                
            default:
                return null;
        }
    }
}

// Initialize notification manager when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    // Wait a bit for auth system to initialize
    setTimeout(() => {
        // Initialize for all users, but handle authentication in the manager
        window.notificationManager = new NotificationManager();
    }, 100);
});

// Fallback initialization if DOM is already loaded
if (document.readyState === 'loading') {
    // DOM is still loading, wait for DOMContentLoaded
} else {
    // DOM is already loaded, initialize immediately
    setTimeout(() => {
        if (!window.notificationManager) {
            window.notificationManager = new NotificationManager();
        }
    }, 100);
} 