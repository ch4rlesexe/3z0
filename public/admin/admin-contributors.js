class AdminContributors {
    constructor() {
        this.init();
    }

    async init() {
        try {
            if (!window.adminPanel) {
                console.error('AdminContributors: adminPanel not initialized');
                return;
            }
            await this.loadCodes();
            this.initEventListeners();
        } catch (error) {
            console.error('AdminContributors: init error', error);
        }
    }

    initEventListeners() {
        const form = document.getElementById('contributorCodeCreateForm');
        if (!form) return;

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            await this.createCode();
        });
    }

    formatRedeemers(redeemers) {
        if (!redeemers || !redeemers.length) {
            return '<span class="text-muted">—</span>';
        }
        return redeemers
            .map((r) => {
                const name = this.escapeHtml(r.display_name || r.username || 'User');
                const user = this.escapeHtml(r.username || '');
                let when = '';
                try {
                    when = r.redeemed_at ? new Date(r.redeemed_at).toLocaleString() : '';
                } catch (_) { /* ignore */ }
                return `<div class="contributor-redeemer-line"><strong>${name}</strong>${user ? ` (@${user})` : ''}${when ? `<br><small>${this.escapeHtml(when)}</small>` : ''}</div>`;
            })
            .join('');
    }

    async loadCodes() {
        const tbody = document.getElementById('contributorCodesTableBody');
        if (!tbody) return;

        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/contributor-codes');
            if (!response.ok) {
                const text = await response.text();
                throw new Error(text || 'Failed to load contributor codes');
            }

            const data = await response.json();
            const codes = data.codes || [];

            if (!codes.length) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="7" class="text-center">No contributor codes created yet.</td>
                    </tr>
                `;
                return;
            }

            tbody.innerHTML = codes.map(code => {
                const uses = `${code.used_count || 0}/${code.max_uses}`;
                const expires = code.expires_at
                    ? new Date(code.expires_at).toLocaleString()
                    : 'No expiry';
                const createdAt = code.created_at
                    ? new Date(code.created_at).toLocaleString()
                    : '';
                const masked = this.escapeHtml(code.code_masked || '••••••••');

                return `
                    <tr>
                        <td><code>${masked}</code></td>
                        <td>${uses}</td>
                        <td>${this.escapeHtml(expires)}</td>
                        <td>${code.created_by || '-'}</td>
                        <td>${code.note ? this.escapeHtml(code.note) : '-'}</td>
                        <td>${this.formatRedeemers(code.redeemers)}</td>
                        <td>${this.escapeHtml(createdAt)}</td>
                    </tr>
                `;
            }).join('');
        } catch (error) {
            console.error('AdminContributors: Error loading codes', error);
            const forbidden = String(error.message || '').includes('403');
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" class="text-danger-center">
                        ${forbidden ? 'You do not have permission to view contributor codes.' : 'Failed to load contributor codes.'}
                    </td>
                </tr>
            `;
        }
    }

    async createCode() {
        const maxUsesInput = document.getElementById('maxUses');
        const expiresAtInput = document.getElementById('expiresAt');
        const noteInput = document.getElementById('codeNote');

        const maxUses = maxUsesInput && maxUsesInput.value
            ? parseInt(maxUsesInput.value, 10)
            : 1;
        const expiresAtRaw = expiresAtInput ? expiresAtInput.value : '';
        const note = noteInput ? noteInput.value.trim() : '';

        const payload = {};
        if (!Number.isNaN(maxUses) && maxUses > 0) {
            payload.max_uses = maxUses;
        }
        if (expiresAtRaw) {
            payload.expires_at = new Date(expiresAtRaw).toISOString();
        }
        if (note) {
            payload.note = note;
        }

        try {
            const response = await window.adminPanel.fetchWithRetry('/api/admin/contributor-codes', {
                method: 'POST',
                body: JSON.stringify(payload)
            });

            const data = await response.json();

            if (!response.ok) {
                const msg = data.message || 'Failed to create contributor code';
                if (window.toast) window.toast.error(msg, 5000);
                return;
            }

            const display = data.code || data.code_masked || 'created';
            if (window.toast) {
                window.toast.success(`Contributor code created: ${display}`, 8000);
            }

            if (maxUsesInput) maxUsesInput.value = '1';
            if (expiresAtInput) expiresAtInput.value = '';
            if (noteInput) noteInput.value = '';

            await this.loadCodes();
        } catch (error) {
            console.error('AdminContributors: Error creating code', error);
            if (window.toast) {
                window.toast.error('Error creating contributor code', 5000);
            }
        }
    }

    escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const init = () => {
        if (window.adminPanel && window.adminPanel.isReady) {
            window.adminContributors = new AdminContributors();
        } else {
            setTimeout(init, 200);
        }
    };
    init();
});
