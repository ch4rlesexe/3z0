class Analytics {
    constructor() {
        this._consentRevoked = false;
        this.sessionId = this.generateSessionId();
        this.startTime = Date.now();
        this.pageStartTime = Date.now();
        this.userId = this.getUserId();
        this._pendingEvents = [];
        this._flushTimer = null;
        this._scrollSent = new Set();
        void this.trackPageView();
        this.setupEventListeners();
        this.setupPageTracking();
        this.setupSearchTracking();
        this.setupUserBehaviorTracking();
    }

    generateSessionId() {
        return 'session_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);
    }

    getUserId() {
        try {
            const cached = localStorage.getItem('authUserCache');
            if (cached) {
                const user = JSON.parse(cached);
                return user.id || null;
            }
        } catch (e) {
            return null;
        }
        return null;
    }

    async getDeviceInfo() {
        const userAgent = navigator.userAgent;
        let deviceType = 'desktop';
        let browser = 'Unknown';
        let os = 'Unknown';

        // Detect device type
        if (/Mobile|Android|iPhone|iPad/.test(userAgent)) {
            deviceType = 'mobile';
        } else if (/Tablet|iPad/.test(userAgent)) {
            deviceType = 'tablet';
        }

        // Detect browser
        if (userAgent.includes('Chrome')) browser = 'Chrome';
        else if (userAgent.includes('Firefox')) browser = 'Firefox';
        else if (userAgent.includes('Safari')) browser = 'Safari';
        else if (userAgent.includes('Edge')) browser = 'Edge';
        else if (userAgent.includes('Opera')) browser = 'Opera';

        // Detect OS
        if (userAgent.includes('Windows')) os = 'Windows';
        else if (userAgent.includes('Mac')) os = 'macOS';
        else if (userAgent.includes('Linux')) os = 'Linux';
        else if (userAgent.includes('Android')) os = 'Android';
        else if (userAgent.includes('iOS')) os = 'iOS';

        return { deviceType, browser, os };
    }

    async getGeographicInfo() {
        const empty = { country: null, region: null, city: null, ip: null };
        try {
            const cacheKey = 'analytics_geo_v1';
            const cached = sessionStorage.getItem(cacheKey);
            if (cached) {
                return { ...empty, ...JSON.parse(cached) };
            }
            const response = await fetch('/api/analytics/geographic-info');
            if (response.status === 429) {
                return empty;
            }
            if (response.ok) {
                const data = await response.json();
                const geo = {
                    country: data.country || null,
                    region: data.region || null,
                    city: data.city || null,
                    ip: data.ip || null,
                };
                sessionStorage.setItem(cacheKey, JSON.stringify(geo));
                return geo;
            }
            throw new Error('Server proxy failed');
        } catch (error) {
            return empty;
        }
    }

    async trackPageView() {
        if (this._consentRevoked) return;
        const deviceInfo = await this.getDeviceInfo();
        const geoPromise = this.getGeographicInfo();

        const sendTrack = async (geoInfo) => {
            const data = {
                page_url: window.location.href || null,
                session_id: this.sessionId || null,
                user_id: this.userId || null,
                ip_address: geoInfo.ip || null,
                user_agent: navigator.userAgent || null,
                referrer: document.referrer || null,
                country: geoInfo.country || null,
                region: geoInfo.region || null,
                city: geoInfo.city || null,
                device_type: deviceInfo.deviceType || null,
                browser: deviceInfo.browser || null,
                os: deviceInfo.os || null,
                view_duration: 0
            };

            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 5000);
                await fetch('/api/analytics/track', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(data),
                    signal: controller.signal
                });
                clearTimeout(timeoutId);
            } catch (_) { /* ignore */ }
        };

        // Do not block page interactivity waiting on geo lookup.
        geoPromise.then(sendTrack).catch(() => sendTrack({ country: null, region: null, city: null, ip: null }));
    }

    setupEventListeners() {
        const self = this;
        // Track clicks on important elements
        document.addEventListener('click', (e) => {
            if (self._consentRevoked) return;
            const target = e.target.closest('a, button, .btn, [data-track]');
            if (target) {
                self.trackEvent('click', {
                    element: target.tagName.toLowerCase(),
                    text: target.textContent?.trim().substring(0, 50),
                    href: target.href,
                    className: target.className,
                    id: target.id
                });
            }
        });

        // Track form submissions
        document.addEventListener('submit', (e) => {
            this.trackEvent('form_submit', {
                form: e.target.id || e.target.className,
                action: e.target.action
            });
        });

        // Track scroll depth (each milestone once per page)
        let maxScroll = 0;
        document.addEventListener('scroll', () => {
            const scrollPercent = Math.round((window.scrollY / (document.body.scrollHeight - window.innerHeight)) * 100);
            if (scrollPercent > maxScroll) {
                maxScroll = scrollPercent;
                if (maxScroll % 25 === 0 && !this._scrollSent.has(maxScroll)) {
                    this.trackEvent('scroll_depth', { depth: maxScroll });
                }
            }
        }, { passive: true });
    }

    setupPageTracking() {
        // Track page visibility changes
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.trackEvent('page_hidden', { duration: Date.now() - this.pageStartTime });
            } else {
                this.pageStartTime = Date.now();
                this.trackEvent('page_visible');
            }
        });

        // Track before unload
        window.addEventListener('beforeunload', () => {
            if (this._consentRevoked) return;
            const duration = Date.now() - this.pageStartTime;
            this.trackEvent('page_exit', { duration });
            this.flushEvents(true);

            this.sendBeacon('/api/analytics/track', {
                page_url: window.location.href || null,
                session_id: this.sessionId || null,
                user_id: this.userId || null,
                view_duration: Math.round(duration / 1000)
            });
        });
    }

    setupSearchTracking() {
        // Track search functionality
        const searchForms = document.querySelectorAll('form[action*="search"], input[type="search"]');
        searchForms.forEach(form => {
            form.addEventListener('submit', (e) => {
                const searchInput = form.querySelector('input[type="search"], input[name*="search"], input[name*="q"]');
                if (searchInput) {
                    this.trackSearch(searchInput.value, 0, false);
                }
            });
        });
    }

    setupUserBehaviorTracking() {
        // Heatmap-style events are disabled — they flood the API during normal browsing.
    }

    trackEvent(eventType, eventData = {}) {
        if (this._consentRevoked) return;
        if (eventType === 'scroll_depth') {
            const depth = eventData && eventData.depth;
            if (depth == null || this._scrollSent.has(depth)) return;
            this._scrollSent.add(depth);
        }

        this._pendingEvents.push({
            event_type: eventType || null,
            event_data: eventData || null,
        });

        if (this._pendingEvents.length >= 12) {
            this.flushEvents(false);
        } else {
            this.scheduleEventFlush();
        }
    }

    scheduleEventFlush() {
        if (this._flushTimer) return;
        this._flushTimer = setTimeout(() => {
            this._flushTimer = null;
            this.flushEvents(false);
        }, 8000);
    }

    flushEvents(useBeacon) {
        if (!this._pendingEvents.length) return;

        const batch = this._pendingEvents.splice(0, 25);
        const payload = JSON.stringify({
            session_id: this.sessionId || null,
            user_id: this.userId || null,
            events: batch,
        });

        if (useBeacon && navigator.sendBeacon) {
            navigator.sendBeacon(
                '/api/analytics/event',
                new Blob([payload], { type: 'application/json' })
            );
            return;
        }

        fetch('/api/analytics/event', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true,
        }).catch(() => {});
    }

    async trackSearch(query, resultsCount = 0, clickedResult = false) {
        if (this._consentRevoked) return;
        const data = {
            user_id: this.userId || null,
            session_id: this.sessionId || null,
            query: query || null,
            results_count: resultsCount || 0,
            clicked_result: clickedResult || false,
            ip_address: null
        };

        try {
            await fetch('/api/analytics/search', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
        } catch (error) {}
    }

    sendBeacon(url, data) {
        if (navigator.sendBeacon) {
            navigator.sendBeacon(url, JSON.stringify(data));
        }
    }

    // Public methods for manual tracking
    trackCustomEvent(eventType, eventData) {
        this.trackEvent(eventType, eventData);
    }

    trackCustomSearch(query, resultsCount, clickedResult) {
        this.trackSearch(query, resultsCount, clickedResult);
    }
}

// Initialize analytics only when user has accepted non-essential cookies (Accept all)
document.addEventListener('DOMContentLoaded', () => {
    if (typeof window.hasNonEssentialCookieConsent === 'function' && window.hasNonEssentialCookieConsent()) {
        window.analytics = new Analytics();
    }
    document.addEventListener('cookie-consent-updated', (e) => {
        if (!e.detail) return;
        if (e.detail.consent === 'all' && !window.analytics) {
            window.analytics = new Analytics();
        }
        if (e.detail.consent === 'essential' && window.analytics) {
            window.analytics._consentRevoked = true;
        }
    });
});

// Export for use in other scripts
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Analytics;
} 