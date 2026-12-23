/**
 * Shared revisions list UI: GitHub-style diffs, view + restore (toast.confirm).
 * Styles live in /css/post-revisions.css (CSP-safe — no injected <style>).
 */
(function (global) {
    let activeOptions = null;
    let activePostId = null;

    const EVENT_LABELS = {
        edit: 'Edit',
        restore: 'Restore',
        coauthor_invited: 'Co-author invited',
        coauthor_accepted: 'Co-author accepted',
        coauthor_rejected: 'Co-author declined',
        coauthor_removed: 'Co-author removed',
    };

    function formatWhen(value) {
        try {
            const d = new Date(value);
            if (Number.isNaN(d.getTime())) return String(value || '');
            return d.toLocaleString();
        } catch (_) {
            return String(value || '');
        }
    }

    function escapeHtml(text) {
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function editorLabel(rev) {
        return rev.editor_display_name || rev.editor_username || (rev.editor_id ? `User #${rev.editor_id}` : 'Unknown');
    }

    function fieldsLabel(fields) {
        if (!Array.isArray(fields) || !fields.length) return 'updated';
        return fields.join(', ');
    }

    function eventTypeOf(rev) {
        return (rev && rev.event_type) || 'edit';
    }

    function isCoauthorEvent(type) {
        return String(type || '').startsWith('coauthor');
    }

    function eventPillClass(type) {
        if (type === 'restore') return 'revision-event-pill restore';
        if (isCoauthorEvent(type)) return 'revision-event-pill coauthor';
        return 'revision-event-pill';
    }

    function eventLabel(type) {
        return EVENT_LABELS[type] || type || 'Edit';
    }

    function eventMetaSummary(rev) {
        const type = eventTypeOf(rev);
        const meta = rev.event_meta || {};
        const name = meta.display_name || meta.username || (meta.user_id ? `User #${meta.user_id}` : null);

        if (type === 'restore') {
            const n = meta.restored_from_revision_number;
            return n != null ? `Restored from revision ${n}` : 'Restored a previous version';
        }
        if (type === 'coauthor_invited') {
            return name ? `Invited ${name} as co-author` : 'Invited a co-author';
        }
        if (type === 'coauthor_accepted') {
            return name ? `${name} accepted the co-author invite` : 'Co-author invite accepted';
        }
        if (type === 'coauthor_rejected') {
            return name ? `${name} declined the co-author invite` : 'Co-author invite declined';
        }
        if (type === 'coauthor_removed') {
            return name ? `Removed ${name} as co-author` : 'Removed a co-author';
        }
        return null;
    }

    function getFetch(options) {
        return (options && options.fetchFn)
            || ((url, opts) => fetch(url, { credentials: 'same-origin', ...(opts || {}) }));
    }

    async function askConfirm(message, options) {
        if (global.toast && typeof global.toast.confirm === 'function') {
            return global.toast.confirm(message, options || {});
        }
        return Promise.resolve(false);
    }

    function notifySuccess(message) {
        if (global.toast && global.toast.success) global.toast.success(message);
        else if (global.toast && global.toast.alert) global.toast.alert(message);
    }

    function notifyError(message) {
        if (global.toast && global.toast.error) global.toast.error(message);
        else if (global.toast && global.toast.alert) global.toast.alert(message, { title: 'Error' });
    }

    async function fetchRevisions(postId, options) {
        const doFetch = getFetch(options);
        const res = await doFetch(`/api/posts/${postId}/revisions`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || 'Could not load revisions');
        return Array.isArray(data.revisions) ? data.revisions : [];
    }

    async function fetchRevision(postId, revisionId, options) {
        const doFetch = getFetch(options);
        const res = await doFetch(`/api/posts/${postId}/revisions/${revisionId}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || 'Could not load revision');
        return data;
    }

    async function restoreRevision(postId, revisionId, options) {
        const doFetch = getFetch(options);
        const res = await doFetch(`/api/posts/${postId}/revisions/${revisionId}/restore`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || 'Could not restore revision');
        return data;
    }

    function renderEventCard(rev) {
        const summary = eventMetaSummary(rev) || eventLabel(eventTypeOf(rev));
        return `<div class="rev-event-card">${escapeHtml(summary)}</div>`;
    }

    function renderDiffHtml(diff) {
        if (!diff || !Array.isArray(diff.fields) || !diff.fields.length) {
            return '<p class="rev-diff-empty">No textual differences found for this revision.</p>';
        }
        const compareLabel = escapeHtml((diff.compare_to && diff.compare_to.label) || 'next version');
        let html = `<p class="rev-diff-compare-note">Comparing this snapshot → <strong>${compareLabel}</strong></p>`;
        for (const field of diff.fields) {
            const name = escapeHtml(field.field);
            const add = Number(field.additions) || 0;
            const del = Number(field.deletions) || 0;
            html += `<div class="rev-diff-field">
                <div class="rev-diff-field-head">
                    <strong>${name}</strong>
                    <span class="rev-diff-stats"><span class="add">+${add}</span> · <span class="del">−${del}</span></span>
                </div>
                <pre class="rev-diff-code">`;
            for (const line of (field.lines || [])) {
                const type = line.type || 'equal';
                const prefix = type === 'add' ? '+' : type === 'remove' ? '−' : type === 'skip' ? '…' : ' ';
                html += `<div class="rev-diff-line ${type}"><span class="prefix">${prefix}</span><span>${escapeHtml(line.text || '')}</span></div>`;
            }
            html += `</pre></div>`;
        }
        return html;
    }

    function ensureModal() {
        let overlay = document.getElementById('postRevisionModal');
        if (overlay) return overlay;

        overlay = document.createElement('div');
        overlay.id = 'postRevisionModal';
        overlay.className = 'post-revision-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');

        overlay.innerHTML = `
            <div class="post-revision-dialog">
                <div class="post-revision-dialog-header">
                    <div>
                        <h3 id="postRevisionModalTitle">Revision</h3>
                        <p id="postRevisionModalMeta" class="post-revision-dialog-meta"></p>
                    </div>
                    <button type="button" id="postRevisionModalClose" class="btn btn-sm btn-outline" aria-label="Close">Close</button>
                </div>
                <div class="post-revision-dialog-body">
                    <div id="postRevisionModalSummary" class="post-revision-summary"></div>
                    <div id="postRevisionModalDiff"></div>
                    <details class="post-revision-snapshot-wrap" id="postRevisionSnapshotDetails">
                        <summary>Show rendered snapshot</summary>
                        <div id="postRevisionModalBody" class="post-content post-revision-snapshot"></div>
                    </details>
                    <div class="post-revision-dialog-actions">
                        <button type="button" class="btn btn-outline" id="postRevisionModalDismiss">Close</button>
                        <button type="button" class="btn btn-primary" id="postRevisionModalRestore">
                            <i class="fas fa-undo"></i> Restore this version
                        </button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const close = () => {
            overlay.classList.remove('is-open');
            overlay.dataset.revisionId = '';
        };
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) close();
        });
        overlay.querySelector('#postRevisionModalClose').addEventListener('click', close);
        overlay.querySelector('#postRevisionModalDismiss').addEventListener('click', close);
        overlay.querySelector('#postRevisionModalRestore').addEventListener('click', async () => {
            const revisionId = overlay.dataset.revisionId;
            if (!activePostId || !revisionId) return;
            const ok = await askConfirm(
                'Restore this revision? Your current post will be saved as a new revision first.',
                { title: 'Restore revision', confirmText: 'Restore', cancelText: 'Cancel', confirmDanger: true }
            );
            if (!ok) return;
            const btn = overlay.querySelector('#postRevisionModalRestore');
            const prev = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Restoring…';
            try {
                const data = await restoreRevision(activePostId, revisionId, activeOptions || {});
                notifySuccess(data.message || 'Revision restored');
                close();
                if (activeOptions && typeof activeOptions.onRestore === 'function') {
                    await activeOptions.onRestore(data.post, data);
                }
                const list = document.getElementById('revisionsList');
                if (list) await loadInto(list, activePostId, activeOptions || {});
            } catch (err) {
                notifyError(err.message || 'Restore failed');
            } finally {
                btn.disabled = false;
                btn.innerHTML = prev;
            }
        });

        return overlay;
    }

    function openViewModal(payload, options) {
        const revision = payload.revision || payload;
        const diff = payload.diff || null;
        const overlay = ensureModal();
        activeOptions = options || activeOptions;
        overlay.dataset.revisionId = String(revision.id);
        overlay.classList.add('is-open');

        const who = editorLabel(revision);
        const when = formatWhen(revision.created_at);
        const type = eventTypeOf(revision);
        const fields = fieldsLabel(revision.changed_fields);
        const eventSummary = eventMetaSummary(revision);
        const pill = `<span class="${eventPillClass(type)}">${escapeHtml(eventLabel(type))}</span>`;

        document.getElementById('postRevisionModalTitle').innerHTML =
            `Revision ${escapeHtml(revision.revision_number)} ${pill}`;
        document.getElementById('postRevisionModalMeta').textContent =
            `${who} · ${when}`;

        let summaryHtml = `
            <div><strong>Snapshot title:</strong> ${escapeHtml(revision.title || '(untitled)')}</div>
            <div class="revision-item-fields"><strong>Status:</strong> ${escapeHtml(revision.status || '—')} · <strong>Category:</strong> ${escapeHtml(revision.category || '—')}</div>
            <div class="revision-item-fields"><strong>Fields:</strong> ${escapeHtml(fields)}</div>
        `;
        if (eventSummary) {
            summaryHtml += `<div class="revision-item-fields"><strong>Activity:</strong> ${escapeHtml(eventSummary)}</div>`;
        }
        document.getElementById('postRevisionModalSummary').innerHTML = summaryHtml;

        const diffEl = document.getElementById('postRevisionModalDiff');
        if (isCoauthorEvent(type) && (!diff || !diff.fields || !diff.fields.length)) {
            diffEl.innerHTML = renderEventCard(revision);
        } else if (type === 'restore' && (!diff || !diff.fields || !diff.fields.length)) {
            diffEl.innerHTML = renderEventCard(revision);
        } else {
            diffEl.innerHTML = renderDiffHtml(diff);
        }

        const snapshotDetails = document.getElementById('postRevisionSnapshotDetails');
        const body = document.getElementById('postRevisionModalBody');
        const html = revision.content_html || '';
        body.innerHTML = html || '<p><em>No content in this snapshot.</em></p>';
        if (snapshotDetails) {
            snapshotDetails.style.display = isCoauthorEvent(type) ? 'none' : '';
        }

        const restoreBtn = document.getElementById('postRevisionModalRestore');
        const canRestore = !(options && options.canRestore === false) && !isCoauthorEvent(type);
        restoreBtn.style.display = canRestore ? 'inline-flex' : 'none';
    }

    function renderRevisionsList(container, revisions, postId, options) {
        if (!container) return;
        if (!revisions.length) {
            container.innerHTML = '<p class="revision-empty">No revisions yet. History appears after the next save.</p>';
            return;
        }

        container.innerHTML = revisions.map((rev) => {
            const who = escapeHtml(editorLabel(rev));
            const when = escapeHtml(formatWhen(rev.created_at));
            const fields = escapeHtml(fieldsLabel(rev.changed_fields));
            const title = escapeHtml(rev.title || '(untitled)');
            const num = escapeHtml(rev.revision_number);
            const id = escapeHtml(rev.id);
            const type = eventTypeOf(rev);
            const pill = `<span class="${eventPillClass(type)}">${escapeHtml(eventLabel(type))}</span>`;
            const activity = eventMetaSummary(rev);
            const activityHtml = activity
                ? `<div class="revision-item-fields">${escapeHtml(activity)}</div>`
                : `<div class="revision-item-fields">Changed: ${fields}</div>`;
            const showRestore = !isCoauthorEvent(type);

            return `
                <div class="revision-item" data-revision-id="${id}" data-event-type="${escapeHtml(type)}">
                    <div class="revision-item-title">Rev ${num} · ${who} ${pill}</div>
                    <div class="revision-item-meta">${when}</div>
                    ${activityHtml}
                    <div class="revision-item-snapshot">Snapshot: ${title}</div>
                    <div class="revision-item-actions">
                        <button type="button" class="btn btn-sm btn-outline" data-rev-action="view" data-revision-id="${id}">
                            <i class="fas fa-eye"></i> ${isCoauthorEvent(type) ? 'View' : 'View diff'}
                        </button>
                        ${showRestore ? `<button type="button" class="btn btn-sm btn-outline" data-rev-action="restore" data-revision-id="${id}">
                            <i class="fas fa-undo"></i> Restore
                        </button>` : ''}
                    </div>
                </div>
            `;
        }).join('');

        container.querySelectorAll('[data-rev-action]').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const action = btn.getAttribute('data-rev-action');
                const revisionId = btn.getAttribute('data-revision-id');
                if (!postId || !revisionId) return;

                if (action === 'view') {
                    btn.disabled = true;
                    try {
                        const payload = await fetchRevision(postId, revisionId, options);
                        openViewModal(payload, options);
                    } catch (err) {
                        notifyError(err.message || 'Could not open revision');
                    } finally {
                        btn.disabled = false;
                    }
                    return;
                }

                if (action === 'restore') {
                    const ok = await askConfirm(
                        'Restore this revision? Your current post will be saved as a new revision first.',
                        { title: 'Restore revision', confirmText: 'Restore', cancelText: 'Cancel', confirmDanger: true }
                    );
                    if (!ok) return;
                    btn.disabled = true;
                    const prev = btn.innerHTML;
                    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    try {
                        const data = await restoreRevision(postId, revisionId, options);
                        notifySuccess(data.message || 'Revision restored');
                        if (options && typeof options.onRestore === 'function') {
                            await options.onRestore(data.post, data);
                        }
                        await loadInto(container, postId, options);
                    } catch (err) {
                        notifyError(err.message || 'Restore failed');
                    } finally {
                        btn.disabled = false;
                        btn.innerHTML = prev;
                    }
                }
            });
        });
    }

    async function loadInto(container, postId, options) {
        if (!container) return;
        activePostId = postId;
        activeOptions = options || {};
        if (!postId) {
            container.innerHTML = '<p class="revision-empty">Save the post first to start a revision history.</p>';
            return;
        }
        container.innerHTML = '<p class="revision-empty">Loading revisions…</p>';
        try {
            const revisions = await fetchRevisions(postId, options);
            renderRevisionsList(container, revisions, postId, options || {});
        } catch (err) {
            container.innerHTML = `<p class="revision-empty is-error">${escapeHtml((err && err.message) || 'Failed to load revisions')}</p>`;
        }
    }

    global.PostRevisionsUI = {
        loadInto,
        fetchRevisions,
        fetchRevision,
        restoreRevision,
        openViewModal,
        renderRevisionsList,
    };
})(window);
