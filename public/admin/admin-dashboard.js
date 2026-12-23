// Admin Dashboard JavaScript — requires /admin/admin-utils.js before this script.

const escapeHtml = window._adminEscapeHtml;

class AdminDashboard {
    constructor() {
        this.charts = {};
        this.commandHistory = [];
        this.historyIndex = -1;
        this.init();
    }
    
    init() {
        this.loadDashboardData();
        this.initEventListeners();
        this.initTerminal();
    }
    
    initEventListeners() {
        // Add any dashboard-specific event listeners here
    }

    initTerminal() {
        const form = document.getElementById('adminTerminalForm');
        const input = document.getElementById('adminTerminalInput');
        const output = document.getElementById('adminTerminalOutput');

        if (!form || !input || !output) {
            console.warn('AdminDashboard: Terminal elements not found, skipping terminal init');
            return;
        }

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const raw = (input.value || '').trim();
            if (!raw) return;

            this.appendTerminalLine(output, `$ ${raw}`, 'admin-terminal-system');

            // Track history
            this.commandHistory.push(raw);
            this.historyIndex = this.commandHistory.length;

            input.value = '';

            try {
                const response = await window.adminPanel.fetchWithRetry('/api/admin/terminal/execute', {
                    method: 'POST',
                    body: JSON.stringify({ command: raw })
                });

                const text = await response.text();
                let data;
                try {
                    data = text ? JSON.parse(text) : null;
                } catch (parseErr) {
                    console.error('AdminDashboard: Failed to parse terminal JSON:', parseErr, 'Raw:', text);
                    data = null;
                }

                if (!response.ok || !data) {
                    const fallbackMsg = `Unexpected response from server (status ${response.status}).`;
                    this.appendTerminalLine(output, fallbackMsg, 'admin-terminal-error');
                    if (text) {
                        this.appendTerminalLine(
                            output,
                            text.slice(0, 200),
                            'admin-terminal-error'
                        );
                    }
                    return;
                }

                const message = data.message || 'No response message.';
                const lines = String(message).split('\n');
                const cssClass = data.success ? 'admin-terminal-success' : 'admin-terminal-error';
                lines.forEach(line => {
                    if (line.trim()) {
                        this.appendTerminalLine(output, line, cssClass);
                    }
                });
            } catch (err) {
                console.error('AdminDashboard: Terminal command error:', err);
                this.appendTerminalLine(
                    output,
                    'Failed to execute command. Please try again.',
                    'admin-terminal-error'
                );
            }
        });

        input.addEventListener('keydown', (e) => {
            if (this.commandHistory.length === 0) return;

            if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (this.historyIndex > 0) {
                    this.historyIndex -= 1;
                }
                input.value = this.commandHistory[this.historyIndex] || '';
                input.setSelectionRange(input.value.length, input.value.length);
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (this.historyIndex < this.commandHistory.length - 1) {
                    this.historyIndex += 1;
                    input.value = this.commandHistory[this.historyIndex] || '';
                } else {
                    this.historyIndex = this.commandHistory.length;
                    input.value = '';
                }
                input.setSelectionRange(input.value.length, input.value.length);
            }
        });
    }

    appendTerminalLine(outputEl, text, extraClass = '') {
        if (!outputEl) return;
        const line = document.createElement('div');
        line.className = `admin-terminal-line ${extraClass}`.trim();

        const content = document.createElement('span');
        content.textContent = text;
        line.appendChild(content);

        outputEl.appendChild(line);
        outputEl.scrollTop = outputEl.scrollHeight;
    }
    
    async loadDashboardData() {
        try {
            console.log('Loading dashboard data...');
            const response = await window.adminPanel.fetchWithRetry('/api/admin/dashboard');
            
            if (!response.ok) {
                console.error('Dashboard API response not OK:', response.status, response.statusText);
                throw new Error('Failed to load dashboard data');
            }
            
            const data = await response.json();
            console.log('Dashboard data received:', data);
            
            this.updateDashboardStats(data.stats || {});
            this.updateQuickStats(data.quickStats || {});
            this.updateRecentActivity(data.recentPosts || [], data.recentComments || []);
            this.updateRecentUsers(data.recentUsers || []);
            this.updateRecentActivityList(data.recentActivity || []);
            
            // Load staff actions
            this.loadStaffActions();
            
        } catch (error) {
            console.error('Error loading dashboard data:', error);
            this.showError('Failed to load dashboard data');
            
            // Show fallback data
            this.updateDashboardStats({
                totalUsers: 0,
                totalPosts: 0,
                totalComments: 0,
                totalViews: 0
            });
        }
    }
    
    updateDashboardStats(stats) {
        console.log('Updating dashboard stats:', stats);
        
        // Update stat cards
        const statElements = {
            totalUsers: document.getElementById('totalUsers'),
            totalPosts: document.getElementById('totalPosts'),
            totalComments: document.getElementById('totalComments'),
            totalViews: document.getElementById('totalViews'),
            totalPostViews: document.getElementById('totalPostViews')
        };
        
        console.log('Stat elements found:', statElements);
        
        // Check if elements exist and are visible
        Object.keys(statElements).forEach(key => {
            const element = statElements[key];
            if (element) {
                console.log(`${key} element:`, element);
                console.log(`${key} element visible:`, element.offsetParent !== null);
                console.log(`${key} element computed style:`, window.getComputedStyle(element).display);
            } else {
                console.error(`${key} element not found!`);
            }
        });
        
        if (statElements.totalUsers) {
            statElements.totalUsers.textContent = stats.totalUsers || 0;
            console.log('Updated totalUsers to:', stats.totalUsers || 0);
        }
        if (statElements.totalPosts) {
            statElements.totalPosts.textContent = stats.totalPosts || 0;
            console.log('Updated totalPosts to:', stats.totalPosts || 0);
        }
        if (statElements.totalComments) {
            statElements.totalComments.textContent = stats.totalComments || 0;
            console.log('Updated totalComments to:', stats.totalComments || 0);
        }
        if (statElements.totalViews) {
            statElements.totalViews.textContent = stats.totalViews || 0;
            console.log('Updated totalViews (Site Traffic) to:', stats.totalViews || 0);
        }
        if (statElements.totalPostViews) {
            statElements.totalPostViews.textContent = stats.totalPostViews || 0;
            console.log('Updated totalPostViews to:', stats.totalPostViews || 0);
        }
        
        // Force visibility
        const statsGrid = document.querySelector('.stats-grid');
        if (statsGrid) {
            console.log('Stats grid found:', statsGrid);
            statsGrid.style.display = 'grid';
            statsGrid.style.visibility = 'visible';
            statsGrid.style.opacity = '1';
        } else {
            console.error('Stats grid not found!');
        }
        
        // Also ensure page content is visible
        const pageContent = document.querySelector('.page-content');
        if (pageContent) {
            console.log('Page content found:', pageContent);
            pageContent.style.display = 'block';
            pageContent.style.visibility = 'visible';
            pageContent.style.opacity = '1';
        } else {
            console.error('Page content not found!');
        }
    }
    
    updateQuickStats(q) {
        const bar = document.getElementById('quickStatsBar');
        if (!bar) return;
        const pending = document.getElementById('quickStatPendingComments');
        const newUsers = document.getElementById('quickStatNewUsers');
        const contact = document.getElementById('quickStatContactRequests');
        if (pending) pending.textContent = q.pendingCommentsCount || 0;
        if (newUsers) newUsers.textContent = q.newUsersToday || 0;
        if (contact) contact.textContent = q.openContactRequestsCount || 0;
        const hasAny = (q.pendingCommentsCount || 0) > 0 || (q.newUsersToday || 0) > 0 || (q.openContactRequestsCount || 0) > 0;
        bar.style.display = hasAny ? 'flex' : 'none';
    }
    
    updateRecentActivity(recentPosts, recentComments) {
        this.updateRecentPosts(recentPosts);
        this.updateRecentComments(recentComments);
    }
    
    updateRecentPosts(posts) {
        const container = document.getElementById('recentPosts');
        if (!container || !posts) return;
        
        container.innerHTML = posts.map(post => {
            const status = escapeHtml(post.status || '');
            return `
            <div class="recent-item">
                <div class="recent-item-content">
                    <h4>${escapeHtml(post.title)}</h4>
                    <p>By ${escapeHtml(post.author || 'Unknown')}</p>
                    <small>${escapeHtml(new Date(post.created_at).toLocaleDateString())}</small>
                </div>
                <div class="recent-item-meta">
                    <span class="status-badge status-${status}">${status}</span>
                    <span class="view-count">${Number(post.view_count) || 0} views</span>
                </div>
            </div>
        `;
        }).join('');
    }
    
    updateRecentComments(comments) {
        const container = document.getElementById('recentComments');
        if (!container || !comments) return;
        
        container.innerHTML = comments.map(comment => {
            const raw = String(comment.content || '');
            const preview = raw.substring(0, 100) + (raw.length > 100 ? '...' : '');
            return `
            <div class="recent-item">
                <div class="recent-item-content">
                    <p>${escapeHtml(preview)}</p>
                    <small>By ${escapeHtml(comment.author || 'Unknown')} on ${escapeHtml(comment.post_title || 'Unknown Post')}</small>
                </div>
                <div class="recent-item-meta">
                    <span class="status-badge ${comment.is_approved ? 'status-approved' : 'status-pending'}">
                        ${comment.is_approved ? 'Approved' : 'Pending'}
                    </span>
                </div>
            </div>
        `;
        }).join('');
    }
    
    updateRecentUsers(users) {
        const container = document.getElementById('recentUsers');
        if (!container || !users) return;
        
        container.innerHTML = users.map(user => {
            const joinedDate = new Date(user.created_at);
            return `
                <div class="recent-item">
                    <div class="recent-item-content">
                        <h4>${escapeHtml(user.username)}</h4>
                        <p>${escapeHtml(user.email)}</p>
                        <small>Joined ${escapeHtml(joinedDate.toLocaleDateString())} at ${escapeHtml(joinedDate.toLocaleTimeString())}</small>
                    </div>
                    <div class="recent-item-meta">
                        <span class="status-badge ${user.email_verified ? 'status-verified' : 'status-unverified'}">
                            ${user.email_verified ? 'Verified' : 'Unverified'}
                        </span>
                        ${user.is_admin ? '<span class="status-badge status-admin">Admin</span>' : ''}
                    </div>
                </div>
            `;
        }).join('');
    }
    
    updateRecentStaffActions(actions) {
        const container = document.getElementById('recentStaffActions');
        if (!container) return;
        
        console.log('Dashboard: Updating staff actions, count:', actions ? actions.length : 0);
        
        if (!actions || actions.length === 0) {
            container.innerHTML = '<div class="recent-item"><p>No recent staff actions</p></div>';
            return;
        }
        
        container.innerHTML = actions.map(action => {
            const date = new Date(action.created_at);
            const actionType = action.action_type ? action.action_type.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) : 'Unknown Action';
            const reason = action.reason || '';
            const targetUser = action.user_username || action.user_display_name || 'Unknown User';
            const adminUser = action.admin_username || action.admin_display_name || 'Admin';

            const inner = reason ? escapeHtml(reason) : `Target: ${escapeHtml(targetUser)}`;
            return `
                <div class="recent-item">
                    <div class="recent-item-content">
                        <h4>${escapeHtml(actionType)}</h4>
                        <p>${inner}</p>
                        <small>By ${escapeHtml(adminUser)} on ${escapeHtml(date.toLocaleDateString())} at ${escapeHtml(date.toLocaleTimeString())}</small>
                    </div>
                    <div class="recent-item-meta">
                        <span class="status-badge status-admin">Staff</span>
                    </div>
                </div>
            `;
        }).join('');
    }
    
    updateRecentActivityList(activities) {
        const container = document.getElementById('recentActivity');
        if (!container || !activities) return;
        
        container.innerHTML = activities.map(activity => {
            const status = escapeHtml(activity.status || '');
            const raw = String(activity.content || '');
            const preview = escapeHtml(raw) + (raw.length > 50 ? '...' : '');
            return `
            <div class="recent-item">
                <div class="recent-item-content">
                    <h4>${activity.type === 'post' ? 'New Post' : 'New Comment'}</h4>
                    <p>${preview}</p>
                    <small>By ${escapeHtml(activity.author || 'Unknown')}</small>
                </div>
                <div class="recent-item-meta">
                    <span class="status-badge status-${status}">${status}</span>
                    <small>${escapeHtml(new Date(activity.created_at).toLocaleDateString())}</small>
                </div>
            </div>
        `;
        }).join('');
    }
    
    showError(message) {
        // Create a simple error notification
        const errorDiv = document.createElement('div');
        errorDiv.className = 'error-notification';
        errorDiv.textContent = message;
        errorDiv.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: #dc3545;
            color: white;
            padding: 15px;
            border-radius: 5px;
            z-index: 1000;
        `;
        
        document.body.appendChild(errorDiv);
        
        // Remove after 5 seconds
        setTimeout(() => {
            if (errorDiv.parentNode) {
                errorDiv.parentNode.removeChild(errorDiv);
            }
        }, 5000);
    }
    
    async loadStaffActions() {
        try {
            // Try to fetch from punishment_history table
            const response = await window.adminPanel.fetchWithRetry('/api/admin/punishment-history?limit=10');
            
            if (response.ok) {
                const data = await response.json();
                console.log('Dashboard: Received staff actions data:', data);
                if (data.punishments && data.punishments.length > 0) {
                    this.updateRecentStaffActions(data.punishments);
                } else {
                    console.log('Dashboard: No punishment data found');
                    this.updateRecentStaffActions([]);
                }
            } else {
                console.log('Dashboard: Failed to fetch staff actions, status:', response.status);
                this.updateRecentStaffActions([]);
            }
        } catch (error) {
            console.error('Error loading staff actions:', error);
            this.updateRecentStaffActions([]);
        }
    }
}

// Test function for token refresh
window.testTokenRefresh = async function() {
    console.log('Testing token refresh...');
    if (window.authManager && window.authManager.refreshToken) {
        try {
            const result = await window.authManager.refreshToken();
            console.log('Token refresh result:', result);
            if (result) {
                window.toast.alert('Token refresh successful!');
            } else {
                window.toast.alert('Token refresh failed!');
            }
        } catch (error) {
            console.error('Token refresh error:', error);
            window.toast.alert('Token refresh error: ' + error.message);
        }
    } else {
        window.toast.alert('AuthManager not available!');
    }
};

// Initialize dashboard when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    console.log('Dashboard: DOM loaded, checking for dashboard page...');
    console.log('Dashboard: Current pathname:', window.location.pathname);
    
    // Wait for admin panel to be initialized
    const initDashboard = () => {
        console.log('Dashboard: Checking if adminPanel is ready...');
        console.log('Dashboard: window.adminPanel exists:', !!window.adminPanel);
        console.log('Dashboard: window.adminPanel.isReady exists:', !!(window.adminPanel && window.adminPanel.isReady));
        
        if (window.adminPanel && window.adminPanel.isReady) {
            console.log('Dashboard: Initializing AdminDashboard...');
            window.adminDashboard = new AdminDashboard();
        } else {
            console.log('Dashboard: Waiting for adminPanel to be ready...');
            setTimeout(initDashboard, 100);
        }
    };
    
    // Only initialize if we're on the dashboard page
    const adminBase = (window.__ADMIN_BASE_PATH__ || '/admin').replace(/\/+$/, '');
    const p = window.location.pathname;
    const isDashboard = p.includes('dashboard') 
        || p === adminBase 
        || p === adminBase + '/'
        || p === adminBase + '/dashboard.html';
    if (isDashboard) {
        console.log('Dashboard: Dashboard page detected, initializing...');
        setTimeout(initDashboard, 500); // Increased delay to ensure adminPanel is ready
    } else {
        console.log('Dashboard: Not on dashboard page, skipping initialization');
    }
});
