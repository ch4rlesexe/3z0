// Admin Analytics JavaScript - Handles loading, rendering, and displaying analytics data including charts, metrics, top posts, and recent activity for the admin panel
class AdminAnalytics {
    constructor() {
        this.charts = {};
        this.dashboardData = null;
        this.init();
    }
    
    init() {
        this.loadAnalyticsData();
        this.initEventListeners();
    }
    
    initEventListeners() {
        const periodSelect = document.getElementById('analyticsPeriod');
        const typeSelect = document.getElementById('analyticsType');
        const refreshBtn = document.getElementById('analyticsRefreshBtn');
        
        if (periodSelect) {
            periodSelect.addEventListener('change', () => this.loadAnalyticsData());
        }
        
        if (typeSelect) {
            typeSelect.addEventListener('change', () => this.switchAnalyticsType());
        }
        
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => this.loadAnalyticsData({ refresh: true }));
        }
    }
    
    setLoading(show) {
        const el = document.getElementById('analyticsLoading');
        if (el) el.style.display = show ? 'flex' : 'none';
    }
    
    async loadAnalyticsData(options = {}) {
        this.setLoading(true);
        try {
            const period = document.getElementById('analyticsPeriod')?.value || '30';
            const type = document.getElementById('analyticsType')?.value || 'overview';
            const refreshParam = options.refresh ? '&refresh=1' : '';

            const response = await window.adminPanel.fetchWithRetry(
                `/api/admin/analytics?period=${period}&type=${type}&include_dashboard=1${refreshParam}`
            );

            if (!response.ok) throw new Error('Failed to load analytics data');
            const data = await response.json();
            const dashJson = data.dashboard || null;

            this.updateAnalyticsSummary(data.summary || {});
            this.updateCharts(data.charts || {});
            this.updateTopCategories(data.topCategories || []);
            this.updateTopPosts(data.topPosts || []);
            this.updateRecentActivity(data.recentActivity || []);

            // Hide loading as soon as the main overview is painted; dashboard charts can follow.
            this.setLoading(false);

            if (dashJson) {
                this.dashboardData = dashJson;
                this.renderDashboardSections();
            } else {
                this.dashboardData = null;
            }

            this.switchAnalyticsType();
        } catch (error) {
            console.error('Error loading analytics data:', error);
            this.showError('Failed to load analytics data');
        } finally {
            this.setLoading(false);
        }
    }
    
    renderDashboardSections() {
        if (!this.dashboardData) return;
        const d = this.dashboardData;
        this.updateRealtimeSection(d.realtimeStats, d.realtimeTraffic);
        this.updateTrafficSection(d.pageViewsData, d.topPages, d.topReferrers);
        this.updateGeographicSection(d.geographicData);
        this.updateDevicesSection(d.deviceStats);
        this.updateEngagementSection(d.engagementStats, d.bounceRate, d.sessionDurations, d.pagesPerSession, d.eventStats);
    }
    
    updateAnalyticsSummary(summary) {
        const elements = {
            totalPostsCount: document.getElementById('totalPostsCount'),
            totalUsersCount: document.getElementById('totalUsersCount'),
            totalCommentsCount: document.getElementById('totalCommentsCount'),
            totalReactionsCount: document.getElementById('totalReactionsCount'),
            todayViewsCount: document.getElementById('todayViewsCount'),
            todayVisitorsCount: document.getElementById('todayVisitorsCount')
        };
        
        if (elements.totalPostsCount) elements.totalPostsCount.textContent = summary.totalPosts || 0;
        if (elements.totalUsersCount) elements.totalUsersCount.textContent = summary.totalUsers || 0;
        if (elements.totalCommentsCount) elements.totalCommentsCount.textContent = summary.totalComments || 0;
        if (elements.totalReactionsCount) elements.totalReactionsCount.textContent = summary.totalReactions || 0;
        if (elements.todayViewsCount) elements.todayViewsCount.textContent = summary.todayViews || 0;
        if (elements.todayVisitorsCount) elements.todayVisitorsCount.textContent = summary.todayVisitors || 0;
        
        // Ensure the analytics summary is visible
        const summaryContainer = document.querySelector('.analytics-summary') || document.querySelector('.stats-grid');
        if (summaryContainer) {
            summaryContainer.style.display = 'grid';
            summaryContainer.style.visibility = 'visible';
            summaryContainer.style.opacity = '1';
            console.log('Analytics: Summary container styled');
        }
        
        // Ensure the page content area is visible
        const pageContent = document.querySelector('.page-content');
        if (pageContent) {
            pageContent.style.display = 'block';
            pageContent.style.visibility = 'visible';
            pageContent.style.opacity = '1';
            console.log('Analytics: Page content styled');
        }
    }
    
    updateCharts(chartData) {
        // Update growth chart
        if (chartData.growth && window.Chart) {
            this.updateGrowthChart(chartData.growth);
        }
        
        // Update page views chart
        if (chartData.pageViews && window.Chart) {
            this.updatePageViewsChart(chartData.pageViews);
        }
        
        // Update categories chart
        if (chartData.categories && window.Chart) {
            this.updateCategoriesChart(chartData.categories);
        }
    }
    
    updateGrowthChart(data) {
        const ctx = document.getElementById('growthChart');
        if (!ctx) return;
        
        if (this.charts.growth) {
            this.charts.growth.destroy();
        }
        
        this.charts.growth = new Chart(ctx, {
            type: 'line',
            data: {
                labels: data.labels,
                datasets: [
                    {
                        label: 'Posts',
                        data: data.posts,
                        borderColor: '#2563eb',
                        backgroundColor: 'rgba(37, 99, 235, 0.1)',
                        tension: 0.4
                    },
                    {
                        label: 'Users',
                        data: data.users,
                        borderColor: '#10b981',
                        backgroundColor: 'rgba(16, 185, 129, 0.1)',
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
    
    updatePageViewsChart(data) {
        const ctx = document.getElementById('pageViewsChart');
        if (!ctx) return;
        
        if (this.charts.pageViews) {
            this.charts.pageViews.destroy();
        }
        
        this.charts.pageViews = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: data.labels,
                datasets: [{
                    label: 'Page Views',
                    data: data.views,
                    backgroundColor: '#8b5cf6',
                    borderColor: '#7c3aed',
                    borderWidth: 1
                }]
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
    
    updateCategoriesChart(data) {
        const ctx = document.getElementById('categoriesChart');
        if (!ctx) return;
        
        if (this.charts.categories) {
            this.charts.categories.destroy();
        }
        
        this.charts.categories = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: data.labels,
                datasets: [{
                    data: data.values,
                    backgroundColor: [
                        '#2563eb',
                        '#10b981',
                        '#f59e0b',
                        '#ef4444',
                        '#8b5cf6',
                        '#06b6d4'
                    ]
                }]
            },
            options: {
                responsive: true,
                plugins: {
                    legend: {
                        position: 'bottom',
                    }
                }
            }
        });
    }
    
    updateTopCategories(categories) {
        console.log('Updating top categories:', categories);
        
        if (!categories || categories.length === 0) {
            // Update chart with empty data if no categories
            const ctx = document.getElementById('categoriesChart');
            if (ctx) {
                if (this.charts.categories) {
                    this.charts.categories.destroy();
                }
                
                this.charts.categories = new Chart(ctx, {
                    type: 'doughnut',
                    data: {
                        labels: ['No categories'],
                        datasets: [{
                            data: [1],
                            backgroundColor: ['#ccc']
                        }]
                    }
                });
            }
            return;
        }
        
        // Update chart with categories data
        const ctx = document.getElementById('categoriesChart');
        if (!ctx) return;
        
        if (this.charts.categories) {
            this.charts.categories.destroy();
        }
        
        const palette = [
            '#2563eb', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4',
            '#ec4899', '#14b8a6', '#f97316', '#6366f1', '#84cc16', '#0ea5e9',
            '#a855f7', '#22c55e', '#eab308', '#64748b'
        ];
        this.charts.categories = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: categories.map((c) => c.category ?? c.Category ?? c.name ?? ''),
                datasets: [{
                    data: categories.map(
                        (c) => Number(c.post_count ?? c.postcount ?? c.Post_Count) || 0
                    ),
                    backgroundColor: categories.map((_, i) => palette[i % palette.length])
                }]
            },
            options: {
                responsive: true,
                plugins: {
                    legend: {
                        position: 'bottom',
                    }
                }
            }
        });
    }
    
    updateTopPosts(posts) {
        console.log('Updating top posts:', posts);
        const container = document.getElementById('topPostsList');
        
        if (!container) return;
        
        if (!posts || posts.length === 0) {
            container.innerHTML = '<div class="activity-item"><p>No posts available</p></div>';
            return;
        }
        
        container.innerHTML = posts.map((post, index) => `
            <div class="activity-item">
                <div class="activity-icon">${index + 1}</div>
                <div class="activity-content">
                    <h4>${this.escapeHtml(post.title)}</h4>
                    <p>${post.view_count || 0} views • ${this.escapeHtml(String(post.author || 'Unknown'))}</p>
                </div>
            </div>
        `).join('');
    }
    
    updateRecentActivity(activity) {
        console.log('Updating recent activity:', activity);
        const container = document.getElementById('recentActivityList');
        
        if (!container) return;
        
        if (!activity || activity.length === 0) {
            container.innerHTML = '<div class="activity-item"><p>No recent activity</p></div>';
            return;
        }
        
        container.innerHTML = activity.map(item => {
            const date = new Date(item.created_at);
            const dateStr = date.toLocaleDateString();
            const timeStr = date.toLocaleTimeString();
            
            return `
            <div class="activity-item">
                <div class="activity-icon">
                    <i class="fas fa-${item.type === 'post' ? 'file-alt' : 'comment'}"></i>
                </div>
                <div class="activity-content">
                    <h4>${this.escapeHtml(item.title)}</h4>
                    <p>${item.type === 'post' ? 'New post' : 'New comment'} by ${this.escapeHtml(String(item.author || 'Unknown'))}</p>
                    <span class="activity-date">${dateStr} at ${timeStr}</span>
                </div>
            </div>
        `;
        }).join('');
    }
    
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
    
    switchAnalyticsType() {
        const type = document.getElementById('analyticsType')?.value || 'overview';
        const sections = document.querySelectorAll('.analytics-section');
        sections.forEach(section => {
            section.style.display = 'none';
        });
        const selectedSection = document.getElementById(`${type}Analytics`);
        if (selectedSection) {
            selectedSection.style.display = 'block';
        }
    }
    
    updateRealtimeSection(realtimeStats, realtimeTraffic) {
        if (realtimeStats) {
            const v = document.getElementById('realtimeViews24h');
            const s = document.getElementById('realtimeSessions24h');
            const u = document.getElementById('realtimeUsers24h');
            if (v) v.textContent = realtimeStats.views_24h ?? 0;
            if (s) s.textContent = realtimeStats.sessions_24h ?? 0;
            if (u) u.textContent = realtimeStats.users_24h ?? 0;
        }
        const ctx = document.getElementById('realtimeTrafficChart');
        if (ctx && realtimeTraffic && realtimeTraffic.length > 0 && window.Chart) {
            if (this.charts.realtimeTraffic) this.charts.realtimeTraffic.destroy();
            const hours = Array.from({ length: 24 }, (_, i) => i + ':00');
            const viewsByHour = hours.map((_, i) => {
                const row = realtimeTraffic.find(r => Number(r.hour) === i);
                return row ? Number(row.views) : 0;
            });
            this.charts.realtimeTraffic = new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: hours,
                    datasets: [{ label: 'Views', data: viewsByHour, backgroundColor: 'rgba(59, 130, 246, 0.6)' }]
                },
                options: { responsive: true, scales: { y: { beginAtZero: true } } }
            });
        }
    }
    
    updateTrafficSection(pageViewsData, topPages, topReferrers) {
        const ctx = document.getElementById('pageViewsOverTimeChart');
        if (ctx && pageViewsData && pageViewsData.length > 0 && window.Chart) {
            if (this.charts.pageViewsOverTime) this.charts.pageViewsOverTime.destroy();
            const labels = pageViewsData.map(d => {
                const date = d.date instanceof Date ? d.date : new Date(d.date);
                return date.toISOString ? date.toISOString().slice(0, 10) : String(d.date);
            });
            this.charts.pageViewsOverTime = new Chart(ctx, {
                type: 'line',
                data: {
                    labels,
                    datasets: [{ label: 'Page views', data: pageViewsData.map(d => d.views), borderColor: '#8b5cf6', fill: true, tension: 0.3 }]
                },
                options: { responsive: true, scales: { y: { beginAtZero: true } } }
            });
        }
        const topPagesEl = document.getElementById('topPagesList');
        if (topPagesEl && topPages && topPages.length > 0) {
            topPagesEl.innerHTML = topPages.slice(0, 10).map((p, i) => `
                <div class="activity-item">
                    <div class="activity-icon">${i + 1}</div>
                    <div class="activity-content">
                        <h4>${this.escapeHtml((p.page_url || '').replace(/^https?:\/\/[^/]+/, '').slice(0, 50))}</h4>
                        <p>${p.views || 0} views · ${p.sessions || 0} sessions</p>
                    </div>
                </div>
            `).join('');
        } else if (topPagesEl) {
            topPagesEl.innerHTML = '<div class="activity-item"><p>No page view data</p></div>';
        }
        const refEl = document.getElementById('topReferrersList');
        if (refEl && topReferrers && topReferrers.length > 0) {
            refEl.innerHTML = topReferrers.slice(0, 10).map((r, i) => `
                <div class="activity-item">
                    <div class="activity-icon">${i + 1}</div>
                    <div class="activity-content">
                        <h4>${this.escapeHtml((r.referrer || 'Direct').slice(0, 50))}</h4>
                        <p>${r.visits || 0} visits</p>
                    </div>
                </div>
            `).join('');
        } else if (refEl) {
            refEl.innerHTML = '<div class="activity-item"><p>No referrer data</p></div>';
        }
    }
    
    updateGeographicSection(geographicData) {
        const el = document.getElementById('geographicList');
        if (!el) return;
        if (geographicData && geographicData.length > 0) {
            el.innerHTML = geographicData.slice(0, 15).map((g, i) => `
                <div class="activity-item">
                    <div class="activity-icon"><i class="fas fa-globe-americas"></i></div>
                    <div class="activity-content">
                        <h4>${this.escapeHtml([g.country, g.region, g.city].filter(Boolean).join(', ') || 'Unknown')}</h4>
                        <p>${g.views || 0} views · ${g.sessions || 0} sessions</p>
                    </div>
                </div>
            `).join('');
        } else {
            el.innerHTML = '<div class="activity-item"><p>No geographic data</p></div>';
        }
    }
    
    updateDevicesSection(deviceStats) {
        if (!deviceStats || deviceStats.length === 0) return;
        const ctx = document.getElementById('deviceTypesChart');
        if (ctx && window.Chart) {
            if (this.charts.deviceTypes) this.charts.deviceTypes.destroy();
            const byType = {};
            deviceStats.forEach(r => {
                const t = r.device_type || 'Unknown';
                byType[t] = (byType[t] || 0) + Number(r.views || 0);
            });
            const labels = Object.keys(byType);
            const values = labels.map(l => byType[l]);
            this.charts.deviceTypes = new Chart(ctx, {
                type: 'doughnut',
                data: {
                    labels,
                    datasets: [{ data: values, backgroundColor: ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6'] }]
                },
                options: { responsive: true }
            });
        }
        const browsersEl = document.getElementById('browsersList');
        if (browsersEl) {
            const browsers = deviceStats.filter(r => r.browser).slice(0, 10);
            browsersEl.innerHTML = browsers.length ? browsers.map(b => `
                <div class="activity-item">
                    <div class="activity-content">
                        <h4>${this.escapeHtml(b.browser)}</h4>
                        <p>${b.views || 0} views</p>
                    </div>
                </div>
            `).join('') : '<div class="activity-item"><p>No browser data</p></div>';
        }
        const osEl = document.getElementById('osList');
        if (osEl) {
            const byOs = {};
            deviceStats.forEach(r => { if (r.os) byOs[r.os] = (byOs[r.os] || 0) + Number(r.views || 0); });
            const osEntries = Object.entries(byOs).sort((a, b) => b[1] - a[1]).slice(0, 10);
            osEl.innerHTML = osEntries.length ? osEntries.map(([os, views]) => `
                <div class="activity-item">
                    <div class="activity-content">
                        <h4>${this.escapeHtml(os)}</h4>
                        <p>${views} views</p>
                    </div>
                </div>
            `).join('') : '<div class="activity-item"><p>No OS data</p></div>';
        }
    }
    
    formatSeconds(s) {
        if (s == null || isNaN(s)) return '-';
        const n = Math.round(Number(s));
        if (n < 60) return n + 's';
        const m = Math.floor(n / 60);
        const sec = n % 60;
        return sec ? m + 'm ' + sec + 's' : m + 'm';
    }
    
    updateEngagementSection(engagementStats, bounceRate, sessionDurations, pagesPerSession, eventStats) {
        if (engagementStats) {
            const avgDur = this.formatSeconds(engagementStats.avg_session_duration);
            const avgPages = engagementStats.avg_pages_per_session != null ? Number(engagementStats.avg_pages_per_session).toFixed(1) : '-';
            const el1 = document.getElementById('avgSessionDuration');
            const el2 = document.getElementById('avgPagesPerSession');
            if (el1) el1.textContent = avgDur;
            if (el2) el2.textContent = avgPages;
        }
        const brEl = document.getElementById('bounceRatePct');
        if (brEl) brEl.textContent = bounceRate != null ? Number(bounceRate).toFixed(1) + '%' : '-';
        const ctxDur = document.getElementById('sessionDurationChart');
        if (ctxDur && sessionDurations && sessionDurations.length > 0 && window.Chart) {
            if (this.charts.sessionDuration) this.charts.sessionDuration.destroy();
            this.charts.sessionDuration = new Chart(ctxDur, {
                type: 'bar',
                data: {
                    labels: sessionDurations.map(d => d.duration_range),
                    datasets: [{ label: 'Sessions', data: sessionDurations.map(d => d.sessions), backgroundColor: '#10b981' }]
                },
                options: { responsive: true, scales: { y: { beginAtZero: true } } }
            });
        }
        const ctxPages = document.getElementById('pagesPerSessionChart');
        if (ctxPages && pagesPerSession && pagesPerSession.length > 0 && window.Chart) {
            if (this.charts.pagesPerSession) this.charts.pagesPerSession.destroy();
            this.charts.pagesPerSession = new Chart(ctxPages, {
                type: 'bar',
                data: {
                    labels: pagesPerSession.map(d => d.page_range),
                    datasets: [{ label: 'Sessions', data: pagesPerSession.map(d => d.sessions), backgroundColor: '#8b5cf6' }]
                },
                options: { responsive: true, scales: { y: { beginAtZero: true } } }
            });
        }
        const eventEl = document.getElementById('eventStatsList');
        if (eventEl && eventStats && eventStats.length > 0) {
            eventEl.innerHTML = eventStats.slice(0, 15).map(e => `
                <div class="activity-item">
                    <div class="activity-content">
                        <h4>${this.escapeHtml(e.event_type || 'Unknown')}</h4>
                        <p>${e.count || 0} events · ${e.unique_users || 0} users</p>
                    </div>
                </div>
            `).join('');
        } else if (eventEl) {
            eventEl.innerHTML = '<div class="activity-item"><p>No event data</p></div>';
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

// Initialize analytics when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    console.log('Analytics: DOM loaded, checking for analytics page...');
    console.log('Analytics: Current pathname:', window.location.pathname);
    
    // Only initialize if we're on the analytics page
    if (window.location.pathname.includes('analytics')) {
        console.log('Analytics: Analytics page detected, initializing...');
        
        const initAnalytics = () => {
            console.log('Analytics: Checking if adminPanel is ready...');
            console.log('Analytics: window.adminPanel exists:', !!window.adminPanel);
            console.log('Analytics: window.adminPanel.isReady exists:', !!(window.adminPanel && window.adminPanel.isReady));
            
            if (window.adminPanel && window.adminPanel.isReady) {
                console.log('Analytics: Initializing AdminAnalytics...');
                window.adminAnalytics = new AdminAnalytics();
            } else {
                console.log('Analytics: AdminPanel not ready, retrying...');
                setTimeout(initAnalytics, 100);
            }
        };
        
        setTimeout(initAnalytics, 200);
    }
});
