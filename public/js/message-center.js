/**
 * Message Center Module
 * Handles user-side contact ticket management in account.html
 */
function decodeDisplayText(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

class MessageCenter {
    constructor() {
        this.listContainer = document.getElementById('ticketListContainer');
        this.detailView = document.getElementById('ticketDetailView');
        this.historyContainer = document.getElementById('ticketHistory');
        this.replyInput = document.getElementById('replyMessage');
        this.submitBtn = document.getElementById('submitTicketReply');
        
        this.currentTicket = null;
        this.init();
    }

    init() {
        if (!this.listContainer) return;
        
        // Listen for section show event (custom event from AccountManager or just check hash)
        window.addEventListener('hashchange', () => this.handleHashChange());
        this.handleHashChange();

        if (this.submitBtn) {
            this.submitBtn.addEventListener('click', () => this.sendReply());
        }
    }

    handleHashChange() {
        const hash = window.location.hash;
        if (hash === '#messages') {
            this.loadTickets();
        } else if (hash.startsWith('#messages:')) {
            const token = hash.split(':')[1];
            if (token) {
                // First ensure we are in the messages section (AccountManager handles the tab display)
                this.viewTicket(token);
            }
        }
    }

    async loadTickets() {
        this.backToList();
        this.listContainer.innerHTML = '<div class="loading-state text-center p-8"><i class="fas fa-spinner fa-spin fa-2x"></i><p class="mt-2">Loading your tickets...</p></div>';
        
        try {
            const response = await fetch('/api/contact/my-tickets', {
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
            });
            if (!response.ok) throw new Error('Failed to load tickets');
            
            const data = await response.json();
            this.renderTicketList(data.tickets || []);
        } catch (error) {
            console.error('Error loading tickets:', error);
            this.listContainer.innerHTML = '<div class="error-state text-center p-8 text-danger"><i class="fas fa-exclamation-circle fa-2x"></i><p class="mt-2">Could not load tickets. Please try again later.</p></div>';
        }
    }

    renderTicketList(tickets) {
        if (tickets.length === 0) {
            this.listContainer.innerHTML = '<div class="empty-state text-center p-8 text-muted"><i class="fas fa-inbox fa-2x"></i><p class="mt-2">You haven\'t submitted any contact requests yet.</p></div>';
            return;
        }

        let html = '<div class="ticket-list">';
        tickets.forEach(ticket => {
            let date = '';
            try { date = new Date(ticket.created_at).toLocaleDateString(); } catch (_) { date = ''; }
            const rawStatus = typeof ticket.status === 'string' ? ticket.status : '';
            const statusClass = rawStatus === 'open' ? 'badge-open' : 'badge-closed';
            // thread_token is a server-generated token; still enforce a strict character class.
            const rawToken = typeof ticket.thread_token === 'string' ? ticket.thread_token : '';
            const safeToken = rawToken.replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 128);
            const safeId = Number.isFinite(Number(ticket.id)) ? Number(ticket.id) : 0;

            html += `
                <div class="ticket-item" data-token="${this.escapeHtml(safeToken)}" role="button" tabindex="0">
                    <div class="ticket-info">
                        <h4>${this.escapeHtml(decodeDisplayText(ticket.subject))}</h4>
                        <div class="ticket-meta">
                            <span>ID: #${safeId}</span> • 
                            <span>Submitted on ${this.escapeHtml(date)}</span>
                        </div>
                    </div>
                    <div class="ticket-status">
                        <span class="badge ${statusClass}">${this.escapeHtml(rawStatus)}</span>
                    </div>
                </div>
            `;
        });
        html += '</div>';
        if (typeof window.assignHtmlPartial === 'function') {
            window.assignHtmlPartial(this.listContainer, html);
        } else {
            this.listContainer.innerHTML = html;
        }

        // Event delegation replaces inline onclick handlers.
        this.listContainer.querySelectorAll('.ticket-item').forEach(el => {
            el.addEventListener('click', () => {
                const t = el.getAttribute('data-token');
                if (t) this.viewTicket(t);
            });
            el.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    const t = el.getAttribute('data-token');
                    if (t) this.viewTicket(t);
                }
            });
        });
    }

    async viewTicket(token) {
        if (!token) return;
        
        this.listContainer.classList.add('hidden');
        this.detailView.classList.remove('hidden');
        this.historyContainer.innerHTML = '<div class="text-center p-4"><i class="fas fa-spinner fa-spin"></i> Loading conversation...</div>';
        
        try {
            const response = await fetch(`/api/contact/thread/${token}`, { credentials: 'same-origin' });
            if (!response.ok) throw new Error('Failed to load thread');
            
            const data = await response.json();
            this.currentTicket = { ...data.request, token };
            this.renderTicketDetail(data);
        } catch (error) {
            console.error('Error viewing ticket:', error);
            this.historyContainer.innerHTML = '<p class="text-danger">Failed to load conversation.</p>';
        }
    }

    renderTicketDetail(data) {
        const { request, responses } = data;
        
        document.getElementById('detailSubject').textContent = decodeDisplayText(request.subject);
        const statusEl = document.getElementById('detailStatus');
        statusEl.textContent = request.status;
        statusEl.className = 'badge ' + (request.status === 'open' ? 'badge-open' : 'badge-closed');
        document.getElementById('detailDate').textContent = 'Started ' + new Date(request.created_at).toLocaleString();

        let origDate = '';
        try { origDate = new Date(request.created_at).toLocaleString(); } catch (_) { origDate = ''; }
        let historyHtml = `
            <div class="message-bubble message-requester">
                <div class="message-content">${this.escapeHtml(decodeDisplayText(request.message))}</div>
                <div class="message-info">${this.escapeHtml(origDate)} (Original Message)</div>
            </div>
        `;

        responses.forEach(resp => {
            const isMe = resp.is_from_requester;
            const bubbleClass = isMe ? 'message-requester' : 'message-staff';
            const senderName = isMe ? 'You' : (resp.responded_by_display_name || 'Support Agent');
            let respDate = '';
            try { respDate = new Date(resp.created_at).toLocaleString(); } catch (_) { respDate = ''; }

            historyHtml += `
                <div class="message-bubble ${bubbleClass}">
                    <div class="message-content">${this.escapeHtml(resp.message)}</div>
                    <div class="message-info">${this.escapeHtml(senderName)} • ${this.escapeHtml(respDate)}</div>
                </div>
            `;
        });

        this.historyContainer.innerHTML = historyHtml;
        this.historyContainer.scrollTop = this.historyContainer.scrollHeight;
        
        // Hide reply area if closed (optional, but keep it open to allow reopening as per requirements)
        // document.getElementById('replyArea').classList.toggle('hidden', request.status === 'closed');
    }

    async sendReply() {
        const message = this.replyInput.value.trim();
        if (!message || !this.currentTicket) return;

        this.submitBtn.disabled = true;
        this.submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending...';

        try {
            const response = await fetch(`/api/contact/thread/${this.currentTicket.token}/reply`, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                credentials: 'same-origin',
                body: JSON.stringify({ message })
            });

            if (response.ok) {
                this.replyInput.value = '';
                await this.viewTicket(this.currentTicket.token);
            } else {
                alert('Failed to send reply. Please try again.');
            }
        } catch (error) {
            console.error('Error sending reply:', error);
            alert('A network error occurred.');
        } finally {
            this.submitBtn.disabled = false;
            this.submitBtn.innerHTML = '<i class="fas fa-paper-plane"></i> Send Reply';
        }
    }

    backToList() {
        this.detailView.classList.add('hidden');
        this.listContainer.classList.remove('hidden');
        this.currentTicket = null;
    }

    escapeHtml(text) {
        // Escape for BOTH text-node and double-quoted attribute sinks —
        // textContent→innerHTML leaves `"` unescaped which is unsafe when
        // a caller puts the result inside an attribute value.
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
}

// Initialize on load
document.addEventListener('DOMContentLoaded', () => {
    window.messageCenter = new MessageCenter();
});
