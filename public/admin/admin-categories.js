document.addEventListener('DOMContentLoaded', async () => {
    const loadingEl = document.getElementById('loadingScreen');
    function hideLoading() { loadingEl?.classList.add('hidden'); }
    for (let i = 0; i < 50; i++) {
        if (window.adminPanel?.isReady) break;
        await new Promise(r => setTimeout(r, 100));
    }
    if (!window.adminPanel?.isReady) {
        document.getElementById('categoriesBody').innerHTML = '<tr><td colspan="3">Not authenticated.</td></tr>';
        hideLoading();
        return;
    }
    const tbody = document.getElementById('categoriesBody');
    const msg = document.getElementById('message');
    const modal = document.getElementById('renameModal');
    const oldInput = document.getElementById('renameOldName');
    const newInput = document.getElementById('renameNewName');
    const renameSave = document.getElementById('renameSave');
    const renameCancel = document.getElementById('renameCancel');
    async function load() {
        const r = await window.adminPanel.fetchWithRetry('/api/admin/categories');
        if (!r.ok) { tbody.innerHTML = '<tr><td colspan="3">Failed to load.</td></tr>'; hideLoading(); return; }
        const data = await r.json();
        if (!data.categories?.length) {
            tbody.innerHTML = '<tr><td colspan="3">No categories yet. Create one above or add a category when creating a post.</td></tr>';
        } else {
            tbody.innerHTML = data.categories.map(c => `
                <tr>
                    <td>${escapeHtml(c.name)}</td>
                    <td>${c.post_count || 0}</td>
                    <td>
                        <button type="button" class="btn btn-sm btn-outline view-posts-btn" data-name="${escapeAttr(c.name)}" data-count="${c.post_count || 0}">View posts</button>
                        <button type="button" class="btn btn-sm btn-outline rename-btn" data-name="${escapeAttr(c.name)}">Rename</button>
                    </td>
                </tr>
            `).join('');
            tbody.querySelectorAll('.rename-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const name = btn.getAttribute('data-name') || '';
                    oldInput.value = name;
                    newInput.value = name;
                    modal.style.display = 'flex';
                });
            });
            tbody.querySelectorAll('.view-posts-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const name = btn.getAttribute('data-name') || '';
                    document.getElementById('postsModalTitle').textContent = `Posts in "${escapeHtml(name)}"`;
                    document.getElementById('postsModalList').innerHTML = '<p class="text-muted">Loading...</p>';
                    document.getElementById('postsModal').style.display = 'flex';
                    const r = await window.adminPanel.fetchWithRetry('/api/admin/categories/posts?category=' + encodeURIComponent(name));
                    if (!r.ok) { document.getElementById('postsModalList').innerHTML = '<p class="error">Failed to load.</p>'; return; }
                    const d = await r.json();
                    if (!d.posts?.length) {
                        document.getElementById('postsModalList').innerHTML = '<p class="text-muted">No posts in this category.</p>';
                    } else {
                        document.getElementById('postsModalList').innerHTML = `
                            <table class="admin-table">
                                <thead><tr><th>Title</th><th>Status</th><th>Author</th><th>Date</th><th></th></tr></thead>
                                <tbody>
                                    ${d.posts.map(p => `
                                        <tr>
                                            <td>${escapeHtml(p.title)}</td>
                                            <td>${escapeHtml(p.status)}</td>
                                            <td>${escapeHtml(p.author || '')}</td>
                                            <td>${new Date(p.created_at).toLocaleDateString()}</td>
                                            <td><a href="/admin/posts.html?edit=${p.id}" class="btn btn-sm btn-outline">Edit</a></td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>`;
                    }
                });
            });
        }
        hideLoading();
    }
    renameCancel?.addEventListener('click', () => { modal.style.display = 'none'; });
    renameSave?.addEventListener('click', async () => {
        const oldName = oldInput.value.trim();
        const newName = newInput.value.trim();
        if (!newName) return;
        const r = await window.adminPanel.fetchWithRetry('/api/admin/categories/rename', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ oldName, newName })
        });
        if (!r.ok) { msg.textContent = 'Failed to rename'; msg.style.display = 'block'; return; }
        const d = await r.json();
        msg.textContent = `Renamed. ${d.affected || 0} post(s) updated.`;
        msg.style.display = 'block';
        msg.className = 'message success';
        modal.style.display = 'none';
        load();
    });
    function escapeHtml(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }
    function escapeAttr(t) { return String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
    document.getElementById('postsModalClose')?.addEventListener('click', () => { document.getElementById('postsModal').style.display = 'none'; });
    document.getElementById('createCategoryBtn')?.addEventListener('click', async () => {
        const input = document.getElementById('newCategoryName');
        const name = (input?.value || '').trim();
        if (!name) return;
        const r = await window.adminPanel.fetchWithRetry('/api/admin/categories', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
        });
        if (!r.ok) { const d = await r.json().catch(() => ({})); msg.textContent = d.message || 'Failed'; msg.className = 'message error'; msg.style.display = 'block'; return; }
        msg.textContent = 'Category created.';
        msg.className = 'message success';
        msg.style.display = 'block';
        if (input) input.value = '';
        load();
    });
    load();
});
