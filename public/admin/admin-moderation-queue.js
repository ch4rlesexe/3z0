document.addEventListener('DOMContentLoaded', async () => {
    const loading = document.getElementById('loadingScreen');
    const countEl = document.getElementById('pendingCount');
    const listEl = document.getElementById('pendingList');

    function hideLoading() {
        loading?.classList.add('hidden');
    }

    function escapeHtml(t) {
        const d = document.createElement('div');
        d.textContent = t;
        return d.innerHTML;
    }

    // Wait briefly for admin panel token (admin-common may still be initializing)
    for (let i = 0; i < 50; i++) {
        if (window.adminPanel?.isReady) break;
        await new Promise(r => setTimeout(r, 100));
    }

    if (!window.adminPanel?.isReady) {
        countEl.textContent = 'Not authenticated.';
        listEl.innerHTML = '<p class="error">Please log in again.</p>';
        hideLoading();
        return;
    }

    try {
        const r = await window.adminPanel.fetchWithRetry('/api/admin/moderation-queue');
        if (!r.ok) throw new Error('Failed');
        const data = await r.json();
        countEl.textContent = `${data.pendingCommentsCount || 0} comment(s) pending approval`;
        if (!data.pendingComments || data.pendingComments.length === 0) {
            listEl.innerHTML = '<p class="text-muted">No pending comments.</p>';
        } else {
            listEl.innerHTML = data.pendingComments.map(c => `
                <div class="comment-item" data-id="${c.id}">
                    <div class="comment-header">
                        <strong>${escapeHtml(c.username || 'Anonymous')}</strong> on post: ${escapeHtml(c.post_title || '')}
                        <span class="text-muted">${new Date(c.created_at).toLocaleString()}</span>
                    </div>
                    <div class="comment-content">${escapeHtml((c.content || '').slice(0, 200))}${(c.content || '').length > 200 ? '...' : ''}</div>
                    <div class="m-t-sm">
                        <a href="/admin/comments.html?status=pending&commentId=${c.id}&postId=${c.post_id || ''}" class="btn btn-sm btn-primary">Review</a>
                    </div>
                </div>
            `).join('');
        }
    } catch (e) {
        countEl.textContent = 'Error loading queue.';
        listEl.innerHTML = '<p class="error">Failed to load.</p>';
    } finally {
        hideLoading();
    }
});
