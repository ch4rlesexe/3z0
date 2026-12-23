document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('loadingScreen');
    function hideLoading() { loadingEl?.classList.add('hidden'); }
    for (let i = 0; i < 50; i++) {
        if (window.adminPanel?.isReady) break;
        await new Promise(r => setTimeout(r, 100));
    }
    if (!window.adminPanel?.isReady) {
        document.getElementById('tbody').innerHTML = '<tr><td colspan="5">Not authenticated.</td></tr>';
        hideLoading();
        return;
    }
    let currentPage = 1;
    const limit = 50;
    const tbody = document.getElementById('tbody');
    const paginationInfo = document.getElementById('paginationInfo');
    const paginationControls = document.getElementById('paginationControls');
    const actionFilter = document.getElementById('actionFilter');
    const applyBtn = document.getElementById('applyBtn');
    async function load() {
        const params = new URLSearchParams({ page: currentPage, limit });
        if (actionFilter?.value) params.set('action', actionFilter.value);
        const r = await window.adminPanel.fetchWithRetry(`/api/admin/audit-log?${params}`);
        if (!r.ok) { tbody.innerHTML = '<tr><td colspan="5">Failed to load. Run node scripts/init-admin-features.js</td></tr>'; hideLoading(); return; }
        const data = await r.json();
        const pag = data.pagination || {};
        paginationInfo.textContent = `Total: ${pag.total || 0}`;
        const items = data.items || [];
        if (actionFilter && actionFilter.options.length <= 1 && items.length) {
            const actions = [...new Set(items.map(i => i.action))];
            actions.forEach(a => { const o = document.createElement('option'); o.value = a; o.textContent = a; actionFilter.appendChild(o); });
        }
        if (!items.length) {
            tbody.innerHTML = '<tr><td colspan="5">No entries yet. Events (e.g. login success, login failure, settings updates) will appear here.</td></tr>';
        } else {
            tbody.innerHTML = items.map(i => `
                <tr>
                    <td>${new Date(i.created_at).toLocaleString()}</td>
                    <td>${escapeHtml(i.username || (i.user_id ? '#' + i.user_id : '-'))}</td>
                    <td>${escapeHtml(i.action || '')}</td>
                    <td>${escapeHtml([i.entity_type, i.entity_id].filter(Boolean).join(' #') || '-')}</td>
                    <td>${i.details ? escapeHtml(typeof i.details === 'string' ? i.details : JSON.stringify(i.details)).slice(0, 60) : '-'}</td>
                </tr>
            `).join('');
        }
        paginationControls.innerHTML = '';
        if (pag.totalPages > 1) {
            if (currentPage > 1) { const b = document.createElement('button'); b.className = 'btn btn-outline btn-sm'; b.textContent = 'Previous'; b.onclick = () => { currentPage--; load(); }; paginationControls.appendChild(b); }
            const s = document.createElement('span'); s.className = 'mx-2'; s.textContent = `Page ${currentPage} of ${pag.totalPages}`; paginationControls.appendChild(s);
            if (currentPage < pag.totalPages) { const b = document.createElement('button'); b.className = 'btn btn-outline btn-sm'; b.textContent = 'Next'; b.onclick = () => { currentPage++; load(); }; paginationControls.appendChild(b); }
        }
        hideLoading();
    }
    applyBtn?.addEventListener('click', () => { currentPage = 1; load(); });
    function escapeHtml(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }
    load();
});
