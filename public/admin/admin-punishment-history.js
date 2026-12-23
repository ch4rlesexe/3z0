document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('loadingScreen');
    function hideLoading() { loadingEl?.classList.add('hidden'); }
    for (let i = 0; i < 50; i++) {
        if (window.adminPanel?.isReady) break;
        await new Promise(r => setTimeout(r, 100));
    }
    if (!window.adminPanel?.isReady) {
        document.getElementById('tbody').innerHTML = '<tr><td colspan="6">Not authenticated.</td></tr>';
        hideLoading();
        return;
    }
    let currentPage = 1;
    const limit = 20;
    const tbody = document.getElementById('tbody');
    const paginationInfo = document.getElementById('paginationInfo');
    const paginationControls = document.getElementById('paginationControls');
    const actionTypeFilter = document.getElementById('actionTypeFilter');
    const applyBtn = document.getElementById('applyBtn');
    async function load() {
        const params = new URLSearchParams({ page: currentPage, limit });
        if (actionTypeFilter?.value) params.set('actionType', actionTypeFilter.value);
        const r = await window.adminPanel.fetchWithRetry(`/api/admin/punishment-history?${params}`);
        if (!r.ok) { tbody.innerHTML = '<tr><td colspan="6">Failed to load.</td></tr>'; return; }
        const data = await r.json();
        const pag = data.pagination || {};
        paginationInfo.textContent = `Total: ${pag.totalPunishments || 0}`;
        if (!data.punishments?.length) {
            tbody.innerHTML = '<tr><td colspan="6">No records.</td></tr>';
        } else {
            tbody.innerHTML = data.punishments.map(p => `
                <tr>
                    <td>${escapeHtml(new Date(p.created_at).toLocaleString())}</td>
                    <td>${escapeHtml(p.user_username || p.user_display_name || '-')}</td>
                    <td>${escapeHtml(p.action_type || '')}</td>
                    <td>${escapeHtml(p.admin_username || p.admin_display_name || '-')}</td>
                    <td>${escapeHtml((p.reason || '').slice(0, 50))}</td>
                    <td>${escapeHtml(p.expires_at ? new Date(p.expires_at).toLocaleDateString() : '-')}</td>
                </tr>
            `).join('');
        }
        paginationControls.innerHTML = '';
        if (pag.totalPages > 1) {
            if (pag.hasPrev) { const b = document.createElement('button'); b.className = 'btn btn-outline btn-sm'; b.textContent = 'Previous'; b.onclick = () => { currentPage--; load(); }; paginationControls.appendChild(b); }
            const s = document.createElement('span'); s.className = 'mx-2'; s.textContent = `Page ${currentPage} of ${pag.totalPages}`; paginationControls.appendChild(s);
            if (pag.hasNext) { const b = document.createElement('button'); b.className = 'btn btn-outline btn-sm'; b.textContent = 'Next'; b.onclick = () => { currentPage++; load(); }; paginationControls.appendChild(b); }
        }
        hideLoading();
    }
    applyBtn?.addEventListener('click', () => { currentPage = 1; load(); });
    function escapeHtml(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }
    load();
});
