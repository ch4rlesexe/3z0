// Admin User Activity JavaScript

function _uaEscHtml(v) {
    if (v === null || v === undefined) return '';
    const d = document.createElement('div');
    d.textContent = String(v);
    return d.innerHTML;
}
function _uaEscAttr(v) { return _uaEscHtml(v).replace(/`/g, '&#96;'); }
function _uaSafeUrl(u, fb = '') {
    const s = String(u == null ? '' : u).trim();
    if (!s) return fb;
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    if (/^https?:\/\//i.test(s)) return s;
    return fb;
}

class AdminUserActivity {
    constructor() {
        this.charts = {};
        this.init();
    }
    
    init() {
        this.loadUserActivityData();
        this.initEventListeners();
    }
    
    initEventListeners() {
        const periodSelect = document.getElementById('activityPeriod');
        const typeSelect = document.getElementById('activityType');
        
        if (periodSelect) {
            periodSelect.addEventListener('change', () => this.loadUserActivityData());
        }
        
        if (typeSelect) {
            typeSelect.addEventListener('change', () => this.switchActivityType());
        }
    }
    
    async loadUserActivityData() {
        try {
            const period = document.getElementById('activityPeriod')?.value || '30';
            const type = document.getElementById('activityType')?.value || 'overview';
            
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/user-activity?period=${period}&type=${type}`);
            
            if (!response.ok) {
                throw new Error('Failed to load user activity data');
            }
            
            const data = await response.json();
            this.updateActivitySummary(data.summary);
            this.updateActivityCharts(data.charts);
            
        } catch (error) {
            console.error('Error loading user activity data:', error);
            this.showError('Failed to load user activity data');
        }
    }
    
    updateActivitySummary(summary) {
        const elements = {
            totalUsersCount: document.getElementById('totalUsersCount'),
            activeAuthorsCount: document.getElementById('activeAuthorsCount'),
            activeCommentersCount: document.getElementById('activeCommentersCount'),
            activeReactorsCount: document.getElementById('activeReactorsCount'),
            activeViewersCount: document.getElementById('activeViewersCount'),
            totalTimeSpent: document.getElementById('totalTimeSpent')
        };
        
        if (elements.totalUsersCount) elements.totalUsersCount.textContent = summary.totalUsers || 0;
        if (elements.activeAuthorsCount) elements.activeAuthorsCount.textContent = summary.activeAuthors || 0;
        if (elements.activeCommentersCount) elements.activeCommentersCount.textContent = summary.activeCommenters || 0;
        if (elements.activeReactorsCount) elements.activeReactorsCount.textContent = summary.activeReactors || 0;
        if (elements.activeViewersCount) elements.activeViewersCount.textContent = summary.activeViewers || 0;
        if (elements.totalTimeSpent) elements.totalTimeSpent.textContent = this.formatTime(summary.totalTimeSpent || 0);
        
        // Ensure the activity summary is visible
        const summaryContainer = document.querySelector('.activity-summary') || document.querySelector('.stats-grid');
        if (summaryContainer) {
            summaryContainer.style.display = 'grid';
            summaryContainer.style.visibility = 'visible';
            summaryContainer.style.opacity = '1';
            console.log('User Activity: Summary container styled');
        }
        
        // Ensure the page content area is visible
        const pageContent = document.querySelector('.page-content');
        if (pageContent) {
            pageContent.style.display = 'block';
            pageContent.style.visibility = 'visible';
            pageContent.style.opacity = '1';
            console.log('User Activity: Page content styled');
        }
    }
    
    updateActivityCharts(chartData) {
        // Update activity trends chart
        if (chartData.trends && window.Chart) {
            this.updateActivityTrendsChart(chartData.trends);
        }
        
        // Update most active users list
        if (chartData.mostActive) {
            this.updateMostActiveUsers(chartData.mostActive);
        }
    }
    
    updateActivityTrendsChart(data) {
        const ctx = document.getElementById('activityTrendsChart');
        if (!ctx) return;
        
        if (this.charts.activityTrends) {
            this.charts.activityTrends.destroy();
        }
        
        this.charts.activityTrends = new Chart(ctx, {
            type: 'line',
            data: {
                labels: data.labels,
                datasets: [
                    {
                        label: 'Posts Created',
                        data: data.posts,
                        borderColor: '#2563eb',
                        backgroundColor: 'rgba(37, 99, 235, 0.1)',
                        tension: 0.4
                    },
                    {
                        label: 'Comments Made',
                        data: data.comments,
                        borderColor: '#10b981',
                        backgroundColor: 'rgba(16, 185, 129, 0.1)',
                        tension: 0.4
                    },
                    {
                        label: 'Reactions Given',
                        data: data.reactions,
                        borderColor: '#f59e0b',
                        backgroundColor: 'rgba(245, 158, 11, 0.1)',
                        tension: 0.4
                    }
                ]
            },
            options: {
                responsive: true,
                plugins: {
                    legend: {
                        position: 'top',
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true
                    }
                }
            }
        });
    }
    
    updateMostActiveUsers(users) {
        const container = document.getElementById('mostActiveUsersList');
        if (!container) return;
        
        container.innerHTML = users.map(user => {
            const rawPic = user.profile_picture
                ? (String(user.profile_picture).startsWith('/uploads/') ? user.profile_picture : `/uploads/${user.profile_picture}`)
                : '/assets/default-avatar.svg';
            const safePic = _uaSafeUrl(rawPic, '/assets/default-avatar.svg');
            return `
            <div class="activity-item">
                <div class="user-info">
                    <img src="${_uaEscAttr(safePic)}"
                         alt="${_uaEscAttr(user.username || '')}" class="user-avatar"
                         data-fallback-src="/assets/default-avatar.svg">
                    <div>
                        <div class="user-name">${_uaEscHtml(user.username)}</div>
                        <div class="user-activity">${Number(user.activity_score) || 0} points</div>
                    </div>
                </div>
                <div class="activity-stats">
                    <span>${Number(user.posts_count) || 0} posts</span>
                    <span>${Number(user.comments_count) || 0} comments</span>
                    <span>${Number(user.reactions_count) || 0} reactions</span>
                </div>
            </div>
        `;
        }).join('');
    }
    
    switchActivityType() {
        const type = document.getElementById('activityType')?.value || 'overview';
        
        // Hide all sections
        const sections = document.querySelectorAll('.activity-section');
        sections.forEach(section => {
            section.style.display = 'none';
        });
        
        // Show selected section
        const selectedSection = document.getElementById(`${type}Activity`);
        if (selectedSection) {
            selectedSection.style.display = 'block';
        }
        
        // Show/hide user selector based on type
        const userSelectorContainer = document.getElementById('userSelectorContainer');
        if (userSelectorContainer) {
            userSelectorContainer.style.display = type === 'individual' ? 'block' : 'none';
        }
        
        // Load data for the selected type
        this.loadUserActivityData();
    }
    
    formatTime(minutes) {
        if (minutes < 60) {
            return `${minutes}m`;
        } else if (minutes < 1440) {
            return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
        } else {
            return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
        }
    }
    
    showError(message) {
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
        
        setTimeout(() => {
            if (errorDiv.parentNode) {
                errorDiv.parentNode.removeChild(errorDiv);
            }
        }, 5000);
    }
}

// Initialize user activity when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    console.log('User Activity: DOM loaded, checking for user activity page...');
    console.log('User Activity: Current pathname:', window.location.pathname);
    
    // Only initialize if we're on the user activity page
    if (window.location.pathname.includes('user-activity')) {
        console.log('User Activity: User activity page detected, initializing...');
        
        const initUserActivity = () => {
            console.log('User Activity: Checking if adminPanel is ready...');
            console.log('User Activity: window.adminPanel exists:', !!window.adminPanel);
            console.log('User Activity: window.adminPanel.isReady exists:', !!(window.adminPanel && window.adminPanel.isReady));
            
            if (window.adminPanel && window.adminPanel.isReady) {
                console.log('User Activity: Initializing AdminUserActivity...');
                window.adminUserActivity = new AdminUserActivity();
            } else {
                console.log('User Activity: AdminPanel not ready, retrying...');
                setTimeout(initUserActivity, 100);
            }
        };
        
        setTimeout(initUserActivity, 200);
    }
});
