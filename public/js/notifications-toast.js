// Custom Toast Notification System

class ToastNotification {
    constructor() {
        this.container = null;
        this.createContainer();
    }

    createContainer() {
        if (document.getElementById('toast-container')) return;
        this.container = document.createElement('div');
        this.container.id = 'toast-container';
        // Styles are now in style.css
        document.body.appendChild(this.container);
    }

    show(message, type = 'info', duration = 4000) {
        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        
        const icons = {
            success: '✓',
            error: '✕',
            warning: '⚠',
            info: 'ℹ'
        };
        
        const icon = icons[type] || icons.info;
        
        toast.innerHTML = `
            <span class="toast-icon">${icon}</span>
            <span class="toast-message">${this.escapeHtml(message)}</span>
        `;
        
        this.container.appendChild(toast);
        
        // Auto remove after duration
        const timer = setTimeout(() => {
            toast.style.animation = 'slideOutRight 0.3s ease-out';
            setTimeout(() => {
                if (toast.parentNode) {
                    toast.parentNode.removeChild(toast);
                }
            }, 300);
        }, duration);
        
        // Pause timer on hover
        toast.addEventListener('mouseenter', () => clearTimeout(timer));
        toast.addEventListener('mouseleave', () => {
            setTimeout(() => {
                toast.style.animation = 'slideOutRight 0.3s ease-out';
                setTimeout(() => {
                    if (toast.parentNode) {
                        toast.parentNode.removeChild(toast);
                    }
                }, 300);
            }, 200);
        });
    }

    success(message, duration) {
        this.show(message, 'success', duration);
    }

    error(message, duration) {
        this.show(message, 'error', duration);
    }

    warning(message, duration) {
        this.show(message, 'warning', duration);
    }

    info(message, duration) {
        this.show(message, 'info', duration);
    }

    /**
     * Show a custom confirm modal (replaces browser confirm()).
     * @param {string} message - Message to display
     * @param {Function|Object} [onConfirmOrOptions] - onConfirm callback or options { title, confirmText, cancelText, confirmDanger }
     * @param {Function} [onCancel] - Called when user clicks No (only if second arg is onConfirm)
     * @param {Object} [options] - { title, confirmText, cancelText, confirmDanger }
     * @returns {Promise<boolean>} - Resolves to true if confirmed, false if cancelled
     */
    confirm(message, onConfirmOrOptions, onCancel = null, options = {}) {
        let onConfirm = null;
        let onCancelCb = null;
        let opts = options;
        if (typeof onConfirmOrOptions === 'function') {
            onConfirm = onConfirmOrOptions;
            onCancelCb = typeof onCancel === 'function' ? onCancel : null;
            opts = (typeof onCancel === 'object' && onCancel !== null) ? onCancel : options;
        } else if (onConfirmOrOptions && typeof onConfirmOrOptions === 'object') {
            opts = onConfirmOrOptions;
            onConfirm = opts.onConfirm || null;
            onCancelCb = opts.onCancel || null;
        }
        const title = opts.title || 'Confirm';
        const confirmText = opts.confirmText || 'Yes';
        const cancelText = opts.cancelText || 'No';
        const confirmDanger = opts.confirmDanger !== false;
        const msg = message;

        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'toast-confirm-overlay';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-labelledby', 'toast-confirm-title');

            const modal = document.createElement('div');
            modal.className = 'toast-confirm-modal';

            const dangerClass = confirmDanger ? 'danger' : '';
            modal.innerHTML = `
                <div class="toast-confirm-body">
                    <h3 id="toast-confirm-title" class="toast-confirm-title">
                        ${this.escapeHtml(title)}
                    </h3>
                    <p class="toast-confirm-text">
                        ${this.escapeHtml(msg)}
                    </p>
                </div>
                <div class="toast-confirm-actions">
                    <button type="button" class="toast-confirm-btn toast-confirm-cancel">${this.escapeHtml(cancelText)}</button>
                    <button type="button" class="toast-confirm-btn toast-confirm-yes ${dangerClass}">${this.escapeHtml(confirmText)}</button>
                </div>
            `;

            overlay.appendChild(modal);
            document.body.appendChild(overlay);

            const close = (confirmed) => {
                if (!overlay.parentNode) return;
                overlay.style.animation = 'toastConfirmFadeIn 0.2s ease-out reverse';
                setTimeout(() => {
                    if (overlay.parentNode) document.body.removeChild(overlay);
                    if (confirmed && onConfirm) onConfirm();
                    if (!confirmed && onCancelCb) onCancelCb();
                    resolve(!!confirmed);
                }, 150);
            };

            modal.querySelector('.toast-confirm-yes').addEventListener('click', () => close(true));
            modal.querySelector('.toast-confirm-cancel').addEventListener('click', () => close(false));

            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) close(false);
            });

            const handleEscape = (e) => {
                if (e.key === 'Escape') {
                    document.removeEventListener('keydown', handleEscape);
                    close(false);
                }
            };
            document.addEventListener('keydown', handleEscape);
        });
    }

    /**
     * Show a custom alert modal (replaces browser alert()). One button: OK.
     * @param {string} message - Message to display
     * @param {Object} [options] - { title }
     * @returns {Promise<void>} - Resolves when user clicks OK
     */
    alert(message, options = {}) {
        const title = options.title || 'Notice';
        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'toast-confirm-overlay';
            overlay.setAttribute('role', 'alertdialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-labelledby', 'toast-alert-title');

            const modal = document.createElement('div');
            modal.className = 'toast-confirm-modal';

            modal.innerHTML = `
                <div class="toast-confirm-body">
                    <h3 id="toast-alert-title" class="toast-confirm-title">
                        ${this.escapeHtml(title)}
                    </h3>
                    <p class="toast-confirm-text">
                        ${this.escapeHtml(message)}
                    </p>
                </div>
                <div class="toast-confirm-actions">
                    <button type="button" class="toast-confirm-btn toast-confirm-yes toast-alert-ok">OK</button>
                </div>
            `;

            overlay.appendChild(modal);
            document.body.appendChild(overlay);

            const close = () => {
                if (!overlay.parentNode) return;
                overlay.style.animation = 'toastConfirmFadeIn 0.2s ease-out reverse';
                setTimeout(() => {
                    if (overlay.parentNode) document.body.removeChild(overlay);
                    resolve();
                }, 150);
            };

            modal.querySelector('.toast-alert-ok').addEventListener('click', close);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
            const handleEscape = (e) => {
                if (e.key === 'Escape') {
                    document.removeEventListener('keydown', handleEscape);
                    close();
                }
            };
            document.addEventListener('keydown', handleEscape);
        });
    }

    /**
     * Show a custom prompt modal and resolve entered text (or null on cancel).
     * @param {string} message
     * @param {Object} [options] - { title, placeholder, defaultValue, inputType, confirmText, cancelText }
     * @returns {Promise<string|null>}
     */
    prompt(message, options = {}) {
        const title = options.title || 'Input required';
        const placeholder = options.placeholder || '';
        const defaultValue = options.defaultValue || '';
        const allowedInputTypes = new Set(['text', 'password', 'email', 'number', 'search', 'tel', 'url']);
        const rawType = String(options.inputType || 'text').toLowerCase();
        const inputType = allowedInputTypes.has(rawType) ? rawType : 'text';
        const confirmText = options.confirmText || 'Continue';
        const cancelText = options.cancelText || 'Cancel';

        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'toast-confirm-overlay';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-labelledby', 'toast-prompt-title');

            const modal = document.createElement('div');
            modal.className = 'toast-confirm-modal';

            modal.innerHTML = `
                <div class="toast-confirm-body">
                    <h3 id="toast-prompt-title" class="toast-confirm-title">
                        ${this.escapeHtml(title)}
                    </h3>
                    <p class="toast-confirm-text">
                        ${this.escapeHtml(message)}
                    </p>
                </div>
                <div>
                    <input class="toast-prompt-input" type="${inputType}"
                        placeholder="${this.escapeHtml(placeholder)}"
                        value="${this.escapeHtml(defaultValue)}">
                </div>
                <div class="toast-confirm-actions">
                    <button type="button" class="toast-confirm-btn toast-confirm-cancel">${this.escapeHtml(cancelText)}</button>
                    <button type="button" class="toast-confirm-btn toast-confirm-yes toast-prompt-submit">${this.escapeHtml(confirmText)}</button>
                </div>
            `;

            overlay.appendChild(modal);
            document.body.appendChild(overlay);

            const input = modal.querySelector('.toast-prompt-input');
            const submitBtn = modal.querySelector('.toast-prompt-submit');
            const cancelBtn = modal.querySelector('.toast-confirm-cancel');
            const close = (value) => {
                if (!overlay.parentNode) return;
                overlay.style.animation = 'toastConfirmFadeIn 0.2s ease-out reverse';
                setTimeout(() => {
                    if (overlay.parentNode) document.body.removeChild(overlay);
                    resolve(value);
                }, 150);
            };

            if (submitBtn) {
                submitBtn.addEventListener('click', () => {
                    close(input ? input.value : '');
                });
            }
            if (cancelBtn) cancelBtn.addEventListener('click', () => close(null));
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) close(null);
            });
            if (input) {
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        close(input.value);
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        close(null);
                    }
                });
            }

            setTimeout(() => {
                if (input) {
                    input.focus();
                    input.select();
                }
            }, 0);
        });
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }
}

// Initialize global toast notification system
if (typeof window !== 'undefined') {
    window.toast = new ToastNotification();
}
