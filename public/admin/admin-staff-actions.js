document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('loadingScreen');
    function hideLoading() { loadingEl?.classList.add('hidden'); }
    for (let i = 0; i < 50; i++) {
        if (window.adminPanel?.isReady) break;
        await new Promise(r => setTimeout(r, 100));
    }
    if (!window.adminPanel?.isReady) {
        document.getElementById('actionsBody').innerHTML = '<tr><td colspan="5">Not authenticated.</td></tr>';
        hideLoading();
        return;
    }
    let currentPage = 1;
    const limit = 20;
    const tbody = document.getElementById('actionsBody');
    const paginationInfo = document.getElementById('paginationInfo');
    const paginationControls = document.getElementById('paginationControls');
    const actionTypeFilter = document.getElementById('actionTypeFilter');
    const applyBtn = document.getElementById('applyFiltersBtn');
    async function load() {
        const params = new URLSearchParams({ page: currentPage, limit });
        if (actionTypeFilter?.value) params.set('action_type', actionTypeFilter.value);
        const r = await window.adminPanel.fetchWithRetry(`/api/admin/staff-actions?${params}`);
        if (!r.ok) { tbody.innerHTML = '<tr><td colspan="5">Failed to load.</td></tr>'; return; }
        const data = await r.json();
        const pag = data.pagination || {};
        paginationInfo.textContent = `Total: ${pag.totalActions || 0}`;
        if (!data.actions?.length) {
            tbody.innerHTML = '<tr><td colspan="5">No actions found.</td></tr>';
        } else {
            if (actionTypeFilter && actionTypeFilter.options.length <= 1) {
                const types = [...new Set(data.actions.map(a => a.action_type))];
                types.forEach(t => { const o = document.createElement('option'); o.value = t; o.textContent = t; actionTypeFilter.appendChild(o); });
            }
            tbody.innerHTML = data.actions.map(a => `
                <tr>
                    <td>${new Date(a.created_at).toLocaleString()}</td>
                    <td>${escapeHtml(a.staff_username || a.staff_display_name || '-')}</td>
                    <td>${escapeHtml(a.action_type || '')}</td>
                    <td>${escapeHtml(a.target_username || a.target_display_name || '-')}</td>
                    <td>${escapeHtml((a.description || '').slice(0, 80))}</td>
                </tr>
            `).join('');
        }
        paginationControls.innerHTML = '';
        if (pag.totalPages > 1) {
            if (pag.hasPrev) {
                const prev = document.createElement('button');
                prev.className = 'btn btn-outline btn-sm'; prev.textContent = 'Previous';
                prev.onclick = () => { currentPage--; load(); };
                paginationControls.appendChild(prev);
            }
            const span = document.createElement('span');
            span.className = 'mx-2'; span.textContent = `Page ${currentPage} of ${pag.totalPages}`;
            paginationControls.appendChild(span);
            if (pag.hasNext) {
                const next = document.createElement('button');
                next.className = 'btn btn-outline btn-sm'; next.textContent = 'Next';
                next.onclick = () => { currentPage++; load(); };
                paginationControls.appendChild(next);
            }
        }
        hideLoading();
    }
    applyBtn?.addEventListener('click', () => { currentPage = 1; load(); });
    function escapeHtml(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }
    load();
});
