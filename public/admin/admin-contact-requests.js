// Admin Contact Requests / Tickets inbox

class AdminContactRequests {
    constructor() {
        this.currentPage = 1;
        this.itemsPerPage = 20;
        this.currentRequestId = null;
        this.staffList = [];
        this.categoryLabels = {};
        this.currentRequestCategory = '';
        this.currentRequestStatus = '';
        this._requestsCache = [];
        this.init();
    }

    async init() {
        this.initEventListeners();
        await this.waitForAdminPanel();
        await this.loadCategoryLabels();
        this.loadStaffList();
        await Promise.all([this.loadRequests(), this.loadStats()]);
    }

    async loadCategoryLabels() {
        try {
            const res = await fetch('/api/contact/categories');
            if (res.ok) {
                const data = await res.json();
                this.categoryLabels = Object.fromEntries(
                    (data.categories || []).map((c) => [c.id, c.label])
                );
                const filter = document.getElementById('contactCategoryFilter');
                if (filter) {
                    filter.innerHTML = '<option value="">All topics</option>' +
                        (data.categories || []).map((c) =>
                            `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`
                        ).join('');
                }
            }
        } catch (e) {
            console.warn('Could not load contact categories', e);
        }
    }

    async loadStaffList() {
        try {
            const res = await window.adminPanel.fetchWithRetry('/api/admin/contact-requests-staff/list');
            if (res.ok) {
                const data = await res.json();
                this.staffList = data.staff || [];
            }
        } catch (e) {
            console.warn('Could not load contact staff list', e);
        }
    }

    async loadStats() {
        const set = (id, value) => {
            const el = document.getElementById(id);
            if (el) el.textContent = value;
        };
        try {
            const [open, unassigned, mine, all] = await Promise.all([
                this.fetchCount({ status: 'open' }),
                this.fetchCount({ status: 'open', assignment: 'unassigned' }),
                this.fetchCount({ status: 'open', assignment: 'mine' }),
                this.fetchCount({}),
            ]);
            set('statOpen', open);
            set('statUnassigned', unassigned);
            set('statMine', mine);
            set('statAll', all);
        } catch (e) {
            set('statOpen', '—');
            set('statUnassigned', '—');
            set('statMine', '—');
            set('statAll', '—');
        }
    }

    async fetchCount(filters) {
        const params = new URLSearchParams({ page: '1', limit: '1' });
        if (filters.status) params.set('status', filters.status);
        if (filters.assignment) params.set('assignment', filters.assignment);
        const res = await window.adminPanel.fetchWithRetry(`/api/admin/contact-requests?${params}`);
        if (!res.ok) return '—';
        const data = await res.json();
        return Number(data.pagination?.total) || 0;
    }

    waitForAdminPanel() {
        return new Promise((resolve) => {
            if (window.adminPanel && typeof window.adminPanel.fetchWithRetry === 'function') {
                resolve();
                return;
            }
            const check = () => {
                if (window.adminPanel && typeof window.adminPanel.fetchWithRetry === 'function') {
                    resolve();
                    return;
                }
                setTimeout(check, 50);
            };
            setTimeout(check, 50);
        });
    }

    initEventListeners() {
        const statusFilter = document.getElementById('contactStatusFilter');
        const categoryFilter = document.getElementById('contactCategoryFilter');
        const assignmentFilter = document.getElementById('contactAssignmentFilter');
        const searchInput = document.getElementById('contactSearch');
        const applyBtn = document.getElementById('applyFiltersBtn');
        const perPage = document.getElementById('contactPerPage');
        const prevBtn = document.getElementById('contactPrevPage');
        const nextBtn = document.getElementById('contactNextPage');
        const modalClose = document.getElementById('contactModalClose');
        const submitResponseBtn = document.getElementById('submitResponseBtn');
        const markOpenBtn = document.getElementById('modalMarkOpen');
        const markClosedBtn = document.getElementById('modalMarkClosed');
        const approveContributorBtn = document.getElementById('modalApproveContributor');
        const rejectContributorBtn = document.getElementById('modalRejectContributor');
        const responseMessage = document.getElementById('responseMessage');
        const ticketStats = document.getElementById('ticketStats');
        const detailPanel = document.getElementById('ticketDetailPanel');

        const refresh = () => {
            this.currentPage = 1;
            this.loadRequests();
            this.loadStats();
        };

        if (statusFilter) statusFilter.addEventListener('change', refresh);
        if (categoryFilter) categoryFilter.addEventListener('change', refresh);
        if (assignmentFilter) assignmentFilter.addEventListener('change', refresh);
        if (searchInput) {
            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') refresh();
            });
        }
        if (applyBtn) applyBtn.addEventListener('click', refresh);
        if (perPage) {
            perPage.addEventListener('change', (e) => {
                this.itemsPerPage = parseInt(e.target.value, 10);
                refresh();
            });
        }
        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                if (this.currentPage > 1) {
                    this.currentPage--;
                    this.loadRequests();
                }
            });
        }
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                this.currentPage++;
                this.loadRequests();
            });
        }
        if (modalClose) {
            modalClose.addEventListener('click', () => this.closeMobileDetail());
        }
        if (submitResponseBtn) {
            submitResponseBtn.addEventListener('click', () => this.submitResponse());
        }
        if (markOpenBtn) markOpenBtn.addEventListener('click', () => this.setStatus('open'));
        if (markClosedBtn) markClosedBtn.addEventListener('click', () => this.setStatus('closed'));
        if (approveContributorBtn) {
            approveContributorBtn.addEventListener('click', () => this.approveContributor());
        }
        if (rejectContributorBtn) {
            rejectContributorBtn.addEventListener('click', () => this.rejectContributor());
        }
        if (responseMessage) {
            responseMessage.addEventListener('keydown', (e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    this.submitResponse();
                }
            });
        }
        if (ticketStats) {
            ticketStats.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-filter]');
                if (!btn) return;
                this.applyQuickFilter(btn.getAttribute('data-filter'));
            });
        }
        if (detailPanel) {
            detailPanel.addEventListener('click', (e) => {
                if (e.target.closest('.ticket-detail-back')) this.closeMobileDetail();
            });
        }
        window.addEventListener('resize', () => this.syncMobileDetail());
    }

    applyQuickFilter(kind) {
        const status = document.getElementById('contactStatusFilter');
        const assignment = document.getElementById('contactAssignmentFilter');
        if (!status || !assignment) return;

        document.querySelectorAll('.ticket-stat').forEach((el) => {
            el.classList.toggle('is-active', el.getAttribute('data-filter') === kind);
        });

        if (kind === 'open') {
            status.value = 'open';
            assignment.value = '';
        } else if (kind === 'unassigned') {
            status.value = 'open';
            assignment.value = 'unassigned';
        } else if (kind === 'mine') {
            status.value = 'open';
            assignment.value = 'mine';
        } else {
            status.value = '';
            assignment.value = '';
        }
        this.currentPage = 1;
        this.loadRequests();
        this.loadStats();
    }

    getQueryParams() {
        const status = document.getElementById('contactStatusFilter')?.value || '';
        const category = document.getElementById('contactCategoryFilter')?.value || '';
        const assignment = document.getElementById('contactAssignmentFilter')?.value || '';
        const search = document.getElementById('contactSearch')?.value?.trim() || '';
        const params = new URLSearchParams();
        params.set('page', this.currentPage);
        params.set('limit', this.itemsPerPage);
        if (status) params.set('status', status);
        if (category) params.set('category', category);
        if (assignment) params.set('assignment', assignment);
        if (search) params.set('search', search);
        return params.toString();
    }

    formatCategoryLabel(categoryId) {
        if (!categoryId) return null;
        return this.categoryLabels[categoryId] || categoryId;
    }

    hideLoadingScreen() {
        const el = document.getElementById('loadingScreen');
        if (el) el.style.display = 'none';
    }

    isMobileLayout() {
        return window.matchMedia('(max-width: 1024px)').matches;
    }

    async loadRequests() {
        const container = document.getElementById('contact-requests-container');
        if (!container) {
            this.hideLoadingScreen();
            return;
        }

        if (!window.adminPanel || typeof window.adminPanel.fetchWithRetry !== 'function') {
            await this.waitForAdminPanel();
        }

        container.innerHTML = '<div class="loading-state"><div class="loading-spinner"></div><p>Loading tickets…</p></div>';

        try {
            const url = `/api/admin/contact-requests?${this.getQueryParams()}`;
            const response = await window.adminPanel.fetchWithRetry(url);
            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                throw new Error(errData.message || `Request failed (${response.status})`);
            }

            const data = await response.json();
            const requests = data.requests || [];
            this._requestsCache = requests;
            this.renderRequests(requests);
            this.updatePagination(data.pagination || {});

            if (this.currentRequestId) {
                const stillThere = requests.some((r) => Number(r.id) === Number(this.currentRequestId));
                if (stillThere) {
                    this.highlightSelected(this.currentRequestId);
                }
            } else if (requests.length && !this.isMobileLayout()) {
                this.openDetail(requests[0].id);
            }
        } catch (err) {
            console.error('Contact requests load error:', err);
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-exclamation-triangle"></i>
                    <h3>Failed to load tickets</h3>
                    <p>${escapeHtml(err.message || 'Please try again.')}</p>
                    <p class="empty-state-hint">You may need the contact.manage permission.</p>
                </div>
            `;
        } finally {
            this.hideLoadingScreen();
        }
    }

    renderRequests(requests) {
        const container = document.getElementById('contact-requests-container');
        if (!container) return;

        if (!requests || requests.length === 0) {
            container.innerHTML = `
                <div class="empty-state empty-state--compact">
                    <i class="fas fa-envelope-open"></i>
                    <h3>No tickets</h3>
                    <p>Contact form submissions will appear here.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = requests.map((req) => {
            const date = new Date(req.created_at).toLocaleString();
            const isOpen = req.status === 'open';
            const assignee = req.assigned_to_display_name || req.assigned_to_username
                ? escapeHtml(req.assigned_to_display_name || req.assigned_to_username)
                : null;
            const categoryLabel = this.formatCategoryLabel(req.category);
            const isContributor = String(req.category || '') === 'contributor';
            const replies = Number(req.response_count) || 0;
            const selected = Number(this.currentRequestId) === Number(req.id) ? ' is-selected' : '';
            const needsReply = isOpen && replies === 0 ? ' needs-reply' : '';
            const shortDate = new Date(req.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

            return `
                <button type="button" class="ticket-row${selected}${needsReply}${isOpen ? '' : ' is-closed'}" data-id="${req.id}">
                    <div class="ticket-row-top">
                        <span class="ticket-row-name">${escapeHtml(req.name)}</span>
                        <span class="ticket-row-time">${escapeHtml(shortDate)}</span>
                    </div>
                    <div class="ticket-row-subject">${escapeHtml(req.subject)}</div>
                    <div class="ticket-row-meta">
                        ${categoryLabel ? `<span class="ticket-chip${isContributor ? ' ticket-chip--contributor' : ''}">${escapeHtml(categoryLabel)}</span>` : ''}
                        <span class="ticket-chip ticket-chip--${isOpen ? 'open' : 'closed'}">${escapeHtml(req.status)}</span>
                        ${assignee ? `<span class="ticket-chip ticket-chip--muted">${assignee}</span>` : '<span class="ticket-chip ticket-chip--warn">Unassigned</span>'}
                        ${replies ? `<span class="ticket-chip ticket-chip--muted">${replies}</span>` : ''}
                    </div>
                </button>
            `;
        }).join('');

        container.querySelectorAll('.ticket-row').forEach((row) => {
            row.addEventListener('click', () => this.openDetail(Number(row.getAttribute('data-id'))));
        });
    }

    highlightSelected(id) {
        document.querySelectorAll('.ticket-row').forEach((row) => {
            row.classList.toggle('is-selected', Number(row.getAttribute('data-id')) === Number(id));
        });
    }

    updatePagination(pagination) {
        if (!pagination || typeof pagination.total === 'undefined') return;
        const info = document.getElementById('contactPaginationInfo');
        const prevBtn = document.getElementById('contactPrevPage');
        const nextBtn = document.getElementById('contactNextPage');
        const total = Number(pagination.total) || 0;
        const page = Number(pagination.currentPage) || 1;
        const start = total === 0 ? 0 : (page - 1) * this.itemsPerPage + 1;
        const end = Math.min(page * this.itemsPerPage, total);
        if (info) info.textContent = total ? `${start}–${end} of ${total}` : '0 tickets';
        if (prevBtn) prevBtn.disabled = !pagination.hasPrev;
        if (nextBtn) nextBtn.disabled = !pagination.hasNext;
    }

    syncMobileDetail() {
        const panel = document.getElementById('ticketDetailPanel');
        const back = document.querySelector('.ticket-detail-back');
        if (!panel) return;
        if (!this.isMobileLayout()) {
            panel.classList.remove('is-open-mobile');
            if (back) back.remove();
            // Auto-open first ticket when returning to desktop with none selected
            if (!this.currentRequestId && this._requestsCache?.length) {
                this.openDetail(this._requestsCache[0].id);
            }
            return;
        }
        if (this.currentRequestId) panel.classList.add('is-open-mobile');
        else panel.classList.remove('is-open-mobile');
    }

    ensureMobileBackButton() {
        const detail = document.getElementById('ticketDetail');
        const header = detail?.querySelector('.ticket-detail-header');
        if (!header || !this.isMobileLayout()) {
            document.querySelector('.ticket-detail-back')?.remove();
            return;
        }
        if (header.querySelector('.ticket-detail-back')) return;
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn btn-outline ticket-detail-back';
        back.innerHTML = '<i class="fas fa-arrow-left"></i> Inbox';
        header.prepend(back);
    }

    closeMobileDetail() {
        const panel = document.getElementById('ticketDetailPanel');
        if (panel) panel.classList.remove('is-open-mobile');
        const modal = document.getElementById('contactDetailModal');
        if (modal) modal.style.display = 'none';
        // Keep selection on desktop; on mobile clear so empty state shows if they go back
        if (this.isMobileLayout()) {
            this.currentRequestId = null;
            this.highlightSelected(null);
            document.getElementById('ticketDetail')?.setAttribute('hidden', '');
            document.getElementById('ticketDetailEmpty')?.removeAttribute('hidden');
        }
    }

    closeModal() {
        this.closeMobileDetail();
    }

    async openDetail(id) {
        this.currentRequestId = id;
        this.highlightSelected(id);

        const empty = document.getElementById('ticketDetailEmpty');
        const detail = document.getElementById('ticketDetail');
        const modalId = document.getElementById('modalRequestId');
        const modalName = document.getElementById('modalName');
        const modalEmail = document.getElementById('modalEmail');
        const modalEmailLink = document.getElementById('modalEmailLink');
        const modalCategoryBadge = document.getElementById('modalCategoryBadge');
        const modalSubject = document.getElementById('modalSubject');
        const modalDate = document.getElementById('modalDate');
        const modalStatusBadge = document.getElementById('modalStatusBadge');
        const modalMessage = document.getElementById('modalMessage');
        const modalOriginalDate = document.getElementById('modalOriginalDate');
        const modalResponsesList = document.getElementById('modalResponsesList');
        const responseMessage = document.getElementById('responseMessage');
        const modalAssignTo = document.getElementById('modalAssignTo');
        const panel = document.getElementById('ticketDetailPanel');

        if (empty) empty.setAttribute('hidden', '');
        if (detail) detail.removeAttribute('hidden');
        if (panel && this.isMobileLayout()) {
            panel.classList.add('is-open-mobile');
        }
        this.ensureMobileBackButton();

        if (modalId) modalId.textContent = id;
        if (modalName) modalName.textContent = '—';
        if (modalEmail) modalEmail.textContent = '—';
        if (modalSubject) modalSubject.textContent = 'Loading…';
        if (modalDate) modalDate.textContent = '—';
        if (modalStatusBadge) {
            modalStatusBadge.textContent = '—';
            modalStatusBadge.className = 'ticket-status-badge';
        }
        if (modalMessage) modalMessage.textContent = 'Loading…';
        if (modalResponsesList) modalResponsesList.innerHTML = '';
        if (responseMessage && Number(responseMessage.dataset.forId) !== Number(id)) {
            responseMessage.value = '';
            responseMessage.dataset.forId = String(id);
        }

        if (modalAssignTo) {
            modalAssignTo.innerHTML = '<option value="">— Unassigned —</option>' + this.staffList.map((s) =>
                `<option value="${s.id}">${escapeHtml(s.display_name || s.username)}</option>`
            ).join('');
        }

        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/contact-requests/${id}`);
            if (!response.ok) throw new Error('Failed to load request');
            const data = await response.json();
            const req = data.request;
            const responses = data.responses || [];

            if (modalName) modalName.textContent = req.name || '—';
            if (modalEmail) modalEmail.textContent = req.email || '—';
            if (modalEmailLink) {
                modalEmailLink.href = req.email ? `mailto:${req.email}` : '#';
            }
            if (modalCategoryBadge) {
                const label = this.formatCategoryLabel(req.category);
                if (label) {
                    modalCategoryBadge.hidden = false;
                    modalCategoryBadge.textContent = label;
                    modalCategoryBadge.classList.toggle('ticket-chip--contributor', String(req.category || '') === 'contributor');
                } else {
                    modalCategoryBadge.hidden = true;
                }
            }
            if (modalSubject) modalSubject.textContent = decodeDisplayText(req.subject) || '—';
            if (modalDate) modalDate.textContent = new Date(req.created_at).toLocaleString();
            if (modalOriginalDate) modalOriginalDate.textContent = new Date(req.created_at).toLocaleString();
            if (modalStatusBadge) {
                modalStatusBadge.textContent = req.status;
                modalStatusBadge.className = `ticket-status-badge ticket-status-badge--${req.status === 'open' ? 'open' : 'closed'}`;
            }
            if (modalMessage) modalMessage.textContent = decodeDisplayText(req.message) || '—';
            this.currentRequestCategory = req.category || '';
            this.currentRequestStatus = req.status || '';

            const decisionPanel = document.getElementById('contributorDecisionPanel');
            if (decisionPanel) {
                const show = String(req.category || '') === 'contributor' && String(req.status || '') !== 'closed';
                decisionPanel.hidden = !show;
            }

            if (modalAssignTo) {
                modalAssignTo.value = req.assigned_to != null ? String(req.assigned_to) : '';
                modalAssignTo.onchange = () => this.assignStaff(id, modalAssignTo.value ? parseInt(modalAssignTo.value, 10) : null);
            }

            if (modalResponsesList) {
                modalResponsesList.innerHTML = responses.length === 0
                    ? '<p class="ticket-thread-empty">No replies yet — send the first response below.</p>'
                    : responses.map((r) => {
                        const fromRequester = !!r.is_from_requester;
                        const from = fromRequester
                            ? 'Requester'
                            : (r.responded_by_display_name || r.responded_by_username || 'Staff');
                        return `
                            <article class="ticket-bubble ${fromRequester ? 'ticket-bubble--requester' : 'ticket-bubble--staff'}">
                                <header class="ticket-bubble-meta">
                                    <span class="ticket-bubble-from">${escapeHtml(from)}</span>
                                    <time>${new Date(r.created_at).toLocaleString()}</time>
                                </header>
                                <div class="ticket-bubble-body">${escapeHtml(r.message)}</div>
                            </article>
                        `;
                    }).join('');
            }

            // Scroll thread to latest
            const thread = document.getElementById('ticketThread');
            if (thread) thread.scrollTop = thread.scrollHeight;

            if (responseMessage && !this.isMobileLayout()) {
                responseMessage.focus();
            }
        } catch (err) {
            if (modalMessage) modalMessage.textContent = 'Error loading request.';
        }
    }

    async approveContributor() {
        const id = this.currentRequestId;
        if (!id) return;
        const ok = await window.toast.confirm(
            'Grant contributor access for this applicant? If they have an account we will assign the role; otherwise we will email a one-time invite code.',
            { title: 'Approve contributor?', confirmText: 'Approve', confirmDanger: false }
        ).catch(() => window.confirm('Approve this contributor application?'));
        if (!ok) return;

        const btn = document.getElementById('modalApproveContributor');
        if (btn) btn.disabled = true;
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/contact-requests/${id}/approve-contributor`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.message || 'Approval failed');
            window.toast?.success?.(data.message || 'Approved') || window.toast?.alert?.(data.message || 'Approved', { title: 'Approved' });
            await this.openDetail(id);
            this.loadRequests();
            this.loadStats();
        } catch (err) {
            window.toast.alert(err.message || 'Failed to approve', { title: 'Error' });
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async rejectContributor() {
        const id = this.currentRequestId;
        if (!id) return;
        const ok = await window.toast.confirm(
            'Decline this contributor application? The ticket will be closed with a reply.',
            { title: 'Decline application?', confirmText: 'Decline', confirmDanger: true }
        ).catch(() => window.confirm('Decline this contributor application?'));
        if (!ok) return;

        const btn = document.getElementById('modalRejectContributor');
        if (btn) btn.disabled = true;
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/contact-requests/${id}/reject-contributor`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.message || 'Decline failed');
            window.toast?.success?.(data.message || 'Declined') || window.toast?.alert?.(data.message || 'Declined', { title: 'Declined' });
            await this.openDetail(id);
            this.loadRequests();
            this.loadStats();
        } catch (err) {
            window.toast.alert(err.message || 'Failed to decline', { title: 'Error' });
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async submitResponse() {
        const id = this.currentRequestId;
        const textarea = document.getElementById('responseMessage');
        const message = textarea?.value?.trim();
        if (!id || !message) {
            window.toast.alert('Please enter a response message.', { title: 'Response required' });
            return;
        }

        const btn = document.getElementById('submitResponseBtn');
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending…';
        }

        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/contact-requests/${id}/respond`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message })
            });
            if (!response.ok) {
                const err = await response.json().catch(() => ({}));
                throw new Error(err.message || 'Failed to send response');
            }
            textarea.value = '';
            window.toast?.success?.('Reply sent') || null;
            await this.openDetail(id);
            this.loadRequests();
            this.loadStats();
        } catch (err) {
            window.toast.alert(err.message || 'Failed to send response', { title: 'Error' });
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i class="fas fa-paper-plane"></i> Send reply';
            }
        }
    }

    async setStatus(status) {
        const id = this.currentRequestId;
        if (!id) return;

        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/contact-requests/${id}/status`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status })
            });
            if (!response.ok) throw new Error('Failed to update status');
            await this.openDetail(id);
            this.loadRequests();
            this.loadStats();
        } catch (err) {
            window.toast.alert(err.message || 'Failed to update status', { title: 'Error' });
        }
    }

    async assignStaff(contactId, userId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/contact-requests/${contactId}/assign`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ assignedTo: userId })
            });
            if (!response.ok) throw new Error('Failed to assign');
            window.toast?.success?.('Assignment updated') || null;
            this.loadRequests();
            this.loadStats();
        } catch (err) {
            window.toast.alert(err.message || 'Failed to assign', { title: 'Error' });
        }
    }
}

function decodeDisplayText(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

function escapeHtml(str) {
    if (str == null) return '';
    const div = document.createElement('div');
    div.textContent = decodeDisplayText(str);
    return div.innerHTML;
}

let adminContactRequests;
document.addEventListener('DOMContentLoaded', () => {
    if (window.location.pathname.includes('contact-requests')) {
        adminContactRequests = new AdminContactRequests();
    }
});
