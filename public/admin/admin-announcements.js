document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('loadingScreen');
    function hideLoading() { loadingEl?.classList.add('hidden'); }
    for (let i = 0; i < 50; i++) {
        if (window.adminPanel?.isReady) break;
        await new Promise(r => setTimeout(r, 100));
    }
    if (!window.adminPanel?.isReady) {
        document.getElementById('announcementsList').innerHTML = '<p class="error">Not authenticated.</p>';
        hideLoading();
        return;
    }
    const listEl = document.getElementById('announcementsList');
    const msg = document.getElementById('message');
    const modal = document.getElementById('announcementModal');
    const form = document.getElementById('announcementForm');
    const idInput = document.getElementById('announcementId');
    const titleInput = document.getElementById('announcementTitle');
    const messageInput = document.getElementById('announcementMessage');
    const modalTitle = document.getElementById('announcementModalTitle');
    const startsAtEl = document.getElementById('announcementStartsAt');
    const endsAtEl = document.getElementById('announcementEndsAt');
    const expireAfterEl = document.getElementById('announcementExpireAfter');
    function toDatetimeLocal(d) {
        if (!d) return '';
        const dt = new Date(d);
        const y = dt.getFullYear(), m = String(dt.getMonth() + 1).padStart(2, '0'), day = String(dt.getDate()).padStart(2, '0');
        const h = String(dt.getHours()).padStart(2, '0'), min = String(dt.getMinutes()).padStart(2, '0');
        return `${y}-${m}-${day}T${h}:${min}`;
    }
    document.getElementById('newAnnouncementBtn')?.addEventListener('click', () => {
        idInput.value = '';
        titleInput.value = '';
        messageInput.value = '';
        if (startsAtEl) startsAtEl.value = '';
        if (endsAtEl) endsAtEl.value = '';
        if (expireAfterEl) expireAfterEl.value = '';
        modalTitle.textContent = 'New announcement';
        modal.style.display = 'flex';
    });
    document.getElementById('announcementCancel')?.addEventListener('click', () => { modal.style.display = 'none'; });
    form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = idInput.value;
        const title = titleInput.value.trim();
        const message = messageInput.value.trim();
        const expireHours = parseInt(expireAfterEl?.value, 10);
        const startsVal = startsAtEl?.value?.trim();
        const endsVal = endsAtEl?.value?.trim();
        let starts_at = startsVal ? startsVal.replace('T', ' ') : null;
        if (starts_at && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(starts_at)) starts_at += ':00';
        let ends_at = null;
        if (expireHours > 0) {
            const end = new Date(Date.now() + expireHours * 60 * 60 * 1000);
            ends_at = end.toISOString().slice(0, 19).replace('T', ' ');
        } else if (endsVal) {
            ends_at = endsVal.replace('T', ' ');
            if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(ends_at)) ends_at += ':00';
        }
        if (!title || !message) return;
        try {
            if (id) {
                const r = await window.adminPanel.fetchWithRetry(`/api/admin/announcements/${id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ title, message, starts_at, ends_at })
                });
                if (!r.ok) throw new Error('Failed');
                msg.textContent = 'Updated.';
            } else {
                const r = await window.adminPanel.fetchWithRetry('/api/admin/announcements', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ title, message, starts_at, ends_at })
                });
                if (!r.ok) throw new Error('Failed');
                msg.textContent = 'Created.';
            }
            msg.className = 'message success'; msg.style.display = 'block';
            modal.style.display = 'none';
            load();
        } catch (err) {
            msg.textContent = err.message || 'Error'; msg.className = 'message error'; msg.style.display = 'block';
        }
    });
    async function load() {
        const r = await window.adminPanel.fetchWithRetry('/api/admin/announcements');
        if (!r.ok) { listEl.innerHTML = '<p>Failed to load. Run node scripts/init-admin-features.js</p>'; hideLoading(); return; }
        const data = await r.json();
        if (!data.announcements?.length) {
            listEl.innerHTML = '<p class="text-muted">No announcements.</p>';
        } else {
            listEl.innerHTML = data.announcements.map(a => {
                const now = new Date();
                const start = a.starts_at ? new Date(a.starts_at) : null;
                const end = a.ends_at ? new Date(a.ends_at) : null;
                const active = (!start || start <= now) && (!end || end > now);
                return `
                <div class="comment-item m-b-1rem">
                    <div class="comment-header">
                        <strong>${escapeHtml(a.title)}</strong>
                        <span class="text-muted">${new Date(a.created_at).toLocaleString()} ${a.created_by_username ? 'by ' + escapeHtml(a.created_by_username) : ''} ${active ? '<span class="status-badge status-approved">Active</span>' : '<span class="status-badge status-pending">Scheduled/Ended</span>'}</span>
                    </div>
                    <p>${escapeHtml((a.message || '').slice(0, 200))}${(a.message || '').length > 200 ? '...' : ''}</p>
                    ${a.starts_at || a.ends_at ? `<p class="text-muted fs-hint">${a.starts_at ? 'Start: ' + new Date(a.starts_at).toLocaleString() : ''} ${a.ends_at ? ' End: ' + new Date(a.ends_at).toLocaleString() : ''}</p>` : ''}
                    <button type="button" class="btn btn-sm btn-outline edit-announcement" data-id="${Number(a.id) || 0}">Edit</button>
                    <button type="button" class="btn btn-sm btn-outline btn-danger delete-announcement" data-id="${Number(a.id) || 0}">Delete</button>
                </div>
            `}).join('');
            listEl.querySelectorAll('.edit-announcement').forEach(btn => {
                btn.addEventListener('click', () => {
                    const a = data.announcements.find(x => x.id == btn.dataset.id);
                    if (a) {
                        idInput.value = a.id;
                        titleInput.value = a.title;
                        messageInput.value = a.message;
                        if (startsAtEl) startsAtEl.value = toDatetimeLocal(a.starts_at);
                        if (endsAtEl) endsAtEl.value = toDatetimeLocal(a.ends_at);
                        if (expireAfterEl) expireAfterEl.value = '';
                        modalTitle.textContent = 'Edit announcement';
                        modal.style.display = 'flex';
                    }
                });
            });
            listEl.querySelectorAll('.delete-announcement').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const confirmed = await window.toast.confirm('Are you sure you want to delete this announcement?', { title: 'Delete announcement', confirmText: 'Yes', cancelText: 'No' });
                    if (!confirmed) return;
                    const r = await window.adminPanel.fetchWithRetry(`/api/admin/announcements/${btn.dataset.id}`, { method: 'DELETE' });
                    if (r.ok) { msg.textContent = 'Deleted.'; msg.className = 'message success'; msg.style.display = 'block'; load(); }
                });
            });
        }
        hideLoading();
    }
    function escapeHtml(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }
    load();
});
