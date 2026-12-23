/**
 * Fetches active announcements and displays them in a banner at the top of the page.
 * Include this script on pages where announcements should appear (e.g. index, blog).
 */
(function () {
    const containerId = 'announcements-banner-container';
    const apiUrl = '/api/announcements/active';

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function renderBanner(announcements) {
        if (!announcements || announcements.length === 0) return;
        let container = document.getElementById(containerId);
        if (!container) {
            container = document.createElement('div');
            container.id = containerId;
            container.setAttribute('aria-live', 'polite');
            document.body.insertBefore(container, document.body.firstChild);
        }
        container.innerHTML = announcements.map(a => `
            <div class="announcement-banner" data-id="${Number(a.id) || 0}">
                <div class="announcement-banner-content">
                    <strong>${escapeHtml(a.title)}</strong>
                    <span>${escapeHtml(a.message)}</span>
                </div>
                <button type="button" class="announcement-banner-dismiss" aria-label="Dismiss">×</button>
            </div>
        `).join('');
        container.querySelectorAll('.announcement-banner-dismiss').forEach(btn => {
            btn.addEventListener('click', function () {
                const banner = this.closest('.announcement-banner');
                if (banner) {
                    banner.classList.add('d-none');
                    try { localStorage.setItem('announcement-dismissed-' + banner.dataset.id, '1'); } catch (_) {}
                }
            });
        });
        container.querySelectorAll('.announcement-banner').forEach(banner => {
            try {
                if (localStorage.getItem('announcement-dismissed-' + banner.dataset.id) === '1') banner.classList.add('d-none');
            } catch (_) {}
        });
    }

    fetch(apiUrl)
        .then(r => r.ok ? r.json() : { announcements: [] })
        .then(data => renderBanner(data.announcements || []))
        .catch(() => {});
})();
