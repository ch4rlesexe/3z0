document.addEventListener('DOMContentLoaded', async () => {
    const form = document.getElementById('settingsForm');
    const msg = document.getElementById('settingsMessage');
    const loadingEl = document.querySelector('.loading-screen');
    const themePicker = document.getElementById('themePicker');
    const siteThemeInput = document.getElementById('site_theme');

    // Fallback if the API does not return availableThemes (older servers)
    const FALLBACK_THEMES = [
        {
            id: 'classic',
            name: 'Classic',
            description: 'The current indigo / cyan / pink palette. Default look for the site.',
            isDefault: true,
            swatches: {
                primary: '#6366f1',
                secondary: '#22d3ee',
                accent: '#f472b6',
                background: '#0f172a',
                card: '#1e293b'
            }
        }
    ];

    // All settings keys including email and IP lock fields
    const ALL_KEYS = [
        'site_name', 'site_tagline', 'site_theme', 'maintenance_mode', 'comment_moderation',
        'contact_requests_open', 'admin_ip_lock_enabled', 'admin_ip_allowlist',
        // Email / SMTP
        'email_host', 'email_port', 'email_user', 'email_pass',
        'email_from_name', 'email_from_address', 'email_secure',
        // Email Notifications
        'email_notifications_enabled',
        'email_notify_contact_reply', 'email_notify_new_user',
        'email_notify_comment', 'email_notify_mention', 'email_notify_follow'
    ];

    function hideLoading() { loadingEl?.classList.add('hidden'); }

    function selectTheme(themeId) {
        if (!siteThemeInput) return;
        siteThemeInput.value = themeId;
        if (!themePicker) return;
        themePicker.querySelectorAll('.theme-card').forEach((card) => {
            const selected = card.dataset.themeId === themeId;
            card.classList.toggle('is-selected', selected);
            card.setAttribute('aria-checked', selected ? 'true' : 'false');
        });
    }

    function renderThemePicker(themes, selectedId) {
        if (!themePicker) return;
        const list = Array.isArray(themes) && themes.length ? themes : FALLBACK_THEMES;
        const active = selectedId || 'classic';

        themePicker.innerHTML = '';
        list.forEach((theme) => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'theme-card';
            card.dataset.themeId = theme.id;
            card.setAttribute('role', 'radio');
            card.setAttribute('aria-checked', 'false');
            card.setAttribute('aria-label', theme.name);

            // Preview colors come from CSS class theme-preview--<id> (CSP-safe; no inline styles)
            const preview = document.createElement('div');
            preview.className = 'theme-card-preview theme-preview--' + theme.id;
            preview.innerHTML =
                '<span class="theme-preview-bar"></span>' +
                '<span class="theme-preview-body">' +
                    '<span class="theme-preview-chip theme-preview-chip-primary"></span>' +
                    '<span class="theme-preview-chip theme-preview-chip-secondary"></span>' +
                    '<span class="theme-preview-chip theme-preview-chip-accent"></span>' +
                '</span>';

            const meta = document.createElement('div');
            meta.className = 'theme-card-meta';
            const title = document.createElement('div');
            title.className = 'theme-card-title';
            title.textContent = theme.name;
            if (theme.isDefault) {
                const badge = document.createElement('span');
                badge.className = 'theme-card-badge';
                badge.textContent = 'Default';
                title.appendChild(badge);
            }
            const desc = document.createElement('p');
            desc.className = 'theme-card-desc';
            desc.textContent = theme.description || '';
            meta.appendChild(title);
            meta.appendChild(desc);

            const check = document.createElement('span');
            check.className = 'theme-card-check';
            check.innerHTML = '<i class="fas fa-check" aria-hidden="true"></i>';

            card.appendChild(preview);
            card.appendChild(meta);
            card.appendChild(check);
            card.addEventListener('click', () => selectTheme(theme.id));
            themePicker.appendChild(card);
        });

        selectTheme(active);
    }

    // IP lock warning logic
    function updateIpLockWarning() {
        const enabledEl = document.getElementById('admin_ip_lock_enabled');
        const allowlistEl = document.getElementById('admin_ip_allowlist');
        const warningEl = document.getElementById('ipLockWarning');
        const currentIpEl = document.getElementById('currentIp');
        if (!enabledEl || !warningEl) return;

        const enabled = enabledEl.value === '1';
        const allowlist = (allowlistEl?.value || '').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
        const currentIp = currentIpEl?.textContent || '';

        if (enabled && currentIp && currentIp !== 'loading...' && !allowlist.includes(currentIp) && currentIp !== '127.0.0.1' && currentIp !== '::1') {
            warningEl.style.display = 'block';
        } else {
            warningEl.style.display = 'none';
        }
    }

    document.getElementById('admin_ip_lock_enabled')?.addEventListener('change', updateIpLockWarning);
    document.getElementById('admin_ip_allowlist')?.addEventListener('input', updateIpLockWarning);

    // Test email button
    const testEmailBtn = document.getElementById('testEmailBtn');
    const testEmailResult = document.getElementById('testEmailResult');
    if (testEmailBtn) {
        testEmailBtn.addEventListener('click', async () => {
            testEmailBtn.disabled = true;
            testEmailBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending...';
            if (testEmailResult) testEmailResult.textContent = '';

            try {
                const r = await window.adminPanel.fetchWithRetry('/api/admin/test-email', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({})
                });
                const data = await r.json().catch(() => ({}));
                if (r.ok) {
                    if (testEmailResult) {
                        testEmailResult.textContent = '✅ ' + (data.message || 'Test email sent successfully!');
                        testEmailResult.style.color = '#34d399';
                    }
                } else {
                    if (testEmailResult) {
                        testEmailResult.textContent = '❌ ' + (data.message || 'Failed to send test email');
                        testEmailResult.style.color = '#f87171';
                    }
                }
            } catch (err) {
                if (testEmailResult) {
                    testEmailResult.textContent = '❌ Network error';
                    testEmailResult.style.color = '#f87171';
                }
            } finally {
                testEmailBtn.disabled = false;
                testEmailBtn.innerHTML = '<i class="fas fa-paper-plane"></i> Send Test Email';
            }
        });
    }

    // Attach submit handler
    form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!window.adminPanel?.isReady) {
            if (msg) { msg.textContent = 'Please wait, checking auth…'; msg.style.display = 'block'; msg.className = 'message error'; }
            return;
        }
        const settings = {};
        ALL_KEYS.forEach(k => {
            const el = document.getElementById(k) || form?.querySelector(`[name="${k}"]`);
            if (el) settings[k] = el.value;
        });
        try {
            const r = await window.adminPanel.fetchWithRetry('/api/admin/settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ settings })
            });
            if (!r.ok) {
                const errData = await r.json().catch(() => ({}));
                throw new Error(errData.message || 'Failed to save');
            }
            if (msg) { msg.textContent = 'Settings saved.'; msg.style.display = 'block'; msg.className = 'message success'; }
            // Clear site-settings cache so changes take effect immediately
            try { sessionStorage.removeItem('_3z0_site_settings'); } catch(_) {}
            try {
                if (settings.site_theme) localStorage.setItem('site_theme', settings.site_theme);
            } catch (_) {}
        } catch (err) {
            if (msg) { msg.textContent = err.message || 'Failed to save'; msg.style.display = 'block'; msg.className = 'message error'; }
        }
    });

    // Wait for admin token
    for (let i = 0; i < 50; i++) {
        if (window.adminPanel?.isReady) break;
        await new Promise(r => setTimeout(r, 100));
    }
    if (!window.adminPanel?.isReady) {
        if (msg) { msg.textContent = 'Not authenticated. Please log in again.'; msg.style.display = 'block'; msg.className = 'message error'; }
        hideLoading();
        return;
    }

    async function load() {
        try {
            const r = await window.adminPanel.fetchWithRetry('/api/admin/settings');
            if (!r.ok) throw new Error('Failed to load');
            const data = await r.json();
            const s = data.settings || data;
            const defaults = {
                site_name: '3Z0',
                site_tagline: 'Modern Blog & Insights | Technology, Design & Innovation',
                site_theme: data.defaultThemeId || 'classic'
            };
            ALL_KEYS.forEach(k => {
                const el = document.getElementById(k) || form?.querySelector(`[name="${k}"]`);
                if (!el) return;
                let val = (s[k] !== undefined && s[k] !== '') ? String(s[k]) : (defaults[k] || '');

                // For password fields, don't fill in masked placeholders
                if (el.type === 'password' && val && /^•+$/.test(val)) {
                    el.value = '';
                    el.placeholder = val;
                    return;
                }

                // For <select> elements, normalize boolean-like values to match option values
                if (el.tagName === 'SELECT') {
                    // Normalize 'true'/'false' to '1'/'0' to match <option> values
                    if (val === 'true') val = '1';
                    else if (val === 'false') val = '0';
                    // Only set if the value matches an existing option
                    const optionExists = Array.from(el.options).some(o => o.value === val);
                    if (optionExists) {
                        el.value = val;
                    }
                    return;
                }

                el.value = val;
            });

            renderThemePicker(
                data.availableThemes || FALLBACK_THEMES,
                (s.site_theme && String(s.site_theme)) || defaults.site_theme
            );

            // Show email source badge
            const badge = document.getElementById('emailSourceBadge');
            if (badge && data.emailSource) {
                badge.textContent = data.emailSource === 'env' ? 'Using .env' : 'Using DB overrides';
                badge.style.background = data.emailSource === 'env'
                    ? 'rgba(34,197,94,0.15)' : 'rgba(99,102,241,0.15)';
                badge.style.color = data.emailSource === 'env'
                    ? '#86efac' : '#a5b4fc';
            }
        } catch (e) {
            renderThemePicker(FALLBACK_THEMES, 'classic');
            if (msg) { msg.textContent = 'Could not load settings. Run: node scripts/init-database.js'; msg.style.display = 'block'; msg.className = 'message error'; }
        }
    }

    // Fetch current IP
    async function loadCurrentIp() {
        try {
            const r = await window.adminPanel.fetchWithRetry('/api/admin/my-ip');
            if (r.ok) {
                const data = await r.json();
                const el = document.getElementById('currentIp');
                if (el) el.textContent = data.ip || 'unknown';
                updateIpLockWarning();
            }
        } catch (_) {}
    }

    await load();
    loadCurrentIp();
    hideLoading();
});
