/**
 * CoAuthorManager
 * Provides a searchable autocomplete interface for managing co-authors.
 */
class CoAuthorManager {
    constructor(containerId, listId, inputId) {
        this.container = document.getElementById(containerId);
        this.list = document.getElementById(listId);
        this.input = document.getElementById(inputId);
        this.postId = null;
        this.currentUserId = null;
        this.isAuthor = false;
        this.isAdmin = false;
        
        this.potentialCoauthors = [];
        this.coauthors = [];
        this.selectedIndex = -1;
        
        this.setupAutocompleteUI();
    }

    escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    setupAutocompleteUI() {
        if (!this.input) return;
        if (this.input.dataset.coauthorAutocompleteReady === '1') return;

        // Ensure the input is a text input for searching
        if (this.input.tagName === 'SELECT') {
            const newInput = document.createElement('input');
            newInput.type = 'text';
            newInput.id = this.input.id;
            newInput.className = this.input.className;
            newInput.placeholder = 'Search by username...';
            newInput.autocomplete = 'off';
            this.input.parentNode.replaceChild(newInput, this.input);
            this.input = newInput;
        }

        // Wrap input in autocomplete container
        const wrapper = document.createElement('div');
        wrapper.className = 'coauthor-autocomplete-wrapper';
        this.input.parentNode.insertBefore(wrapper, this.input);
        wrapper.appendChild(this.input);

        // Create results dropdown
        this.resultsContainer = document.createElement('div');
        this.resultsContainer.className = 'coauthor-autocomplete-results';
        wrapper.appendChild(this.resultsContainer);

        // Event listeners
        this.input.addEventListener('input', () => this.handleInput());
        this.input.addEventListener('focus', () => this.handleInput());
        this.input.addEventListener('blur', () => {
            // Delay hide to allow clicks on results
            setTimeout(() => this.resultsContainer.classList.remove('show'), 200);
        });
        
        this.input.addEventListener('keydown', (e) => this.handleKeyDown(e));

        // mousedown fires before input blur so the full row stays clickable
        this.resultsContainer.addEventListener('mousedown', (e) => {
            const item = e.target.closest('.coauthor-result-item');
            if (!item) return;
            e.preventDefault();
            const username = item.dataset.username;
            if (username) {
                this.addCoauthorByUsername(username);
                this.resultsContainer.classList.remove('show');
            }
        });

        this.input.dataset.coauthorAutocompleteReady = '1';
    }

    init(postId, currentUserId, authorId, isAdmin = false) {
        this.postId = postId;
        this.currentUserId = currentUserId;
        this.authorId = authorId;
        this.isAuthor = parseInt(currentUserId) === parseInt(authorId);
        this.isAdmin = isAdmin;

        if ((this.isAuthor || this.isAdmin) && this.postId) {
            this.setSectionVisible(true);
            this.setSectionEnabled(true);
            this.loadCoauthors();
            this.loadPotentialCoauthors();
        } else if (this.isAuthor || this.isAdmin) {
            this.setSectionVisible(true);
            this.setSectionEnabled(false);
            this.coauthors = [];
            this.renderCoauthors();
            this.showPendingSaveHint();
        } else {
            this.setSectionVisible(false);
        }
    }

    setSectionVisible(visible) {
        if (!this.container) return;
        if (visible) {
            this.container.classList.remove('d-none');
            this.container.classList.add('d-block');
            this.container.style.display = 'block';
        } else {
            this.container.classList.add('d-none');
            this.container.classList.remove('d-block');
            this.container.style.display = 'none';
        }
    }

    setSectionEnabled(enabled) {
        if (this.input) {
            this.input.disabled = !enabled;
            this.input.placeholder = enabled ? 'Search contributors...' : 'Save a draft first to add co-authors';
        }
        const addBtn = this.container && this.container.querySelector('button[onclick*="addCoauthor"]');
        if (addBtn) addBtn.disabled = !enabled;
    }

    showPendingSaveHint() {
        if (!this.list) return;
        this.list.innerHTML = '<p class="coauthor-pending-hint">Save a draft first, then you can search for contributors to invite as co-authors.</p>';
    }

    async loadPotentialCoauthors() {
        try {
            const response = await fetch('/api/posts/author/list-potential-coauthors', {
                credentials: 'same-origin'
            });

            if (response.ok) {
                const data = await response.json();
                this.potentialCoauthors = data.users || [];
            }
        } catch (error) {
            console.error('CoAuthorManager: loadPotentialCoauthors failed', error);
        }
    }

    handleInput() {
        const query = this.input.value.toLowerCase().trim();
        
        // Filter out author and existing co-authors
        const existingIds = new Set(this.coauthors.map(c => parseInt(c.user_id || c.id)));
        existingIds.add(parseInt(this.authorId));

        const matches = this.potentialCoauthors.filter(user => {
            if (existingIds.has(user.id)) return false;
            return user.username.toLowerCase().includes(query) || 
                   (user.display_name && user.display_name.toLowerCase().includes(query));
        });

        this.renderResults(matches);
    }

    renderResults(matches) {
        this.resultsContainer.innerHTML = '';
        this.selectedIndex = -1;

        if (matches.length === 0) {
            if (this.input.value.trim().length > 0) {
                this.resultsContainer.innerHTML = '<div class="coauthor-no-results">No contributors found</div>';
                this.resultsContainer.classList.add('show');
            } else {
                this.resultsContainer.classList.remove('show');
            }
            return;
        }

        matches.forEach((user, index) => {
            const item = document.createElement('div');
            item.className = 'coauthor-result-item';
            item.dataset.index = index;
            item.dataset.username = user.username;
            
            const label = user.display_name || user.username || '';
            const initials = this.escapeHtml(String(label).substring(0, 2).toUpperCase());
            
            item.innerHTML = `
                <div class="coauthor-result-avatar">${initials}</div>
                <div class="coauthor-result-info">
                    <span class="coauthor-result-displayname">${this.escapeHtml(label)}</span>
                    <span class="coauthor-result-username">@${this.escapeHtml(user.username || '')}</span>
                </div>
            `;

            this.resultsContainer.appendChild(item);
        });

        this.resultsContainer.classList.add('show');
    }

    handleKeyDown(e) {
        const items = this.resultsContainer.querySelectorAll('.coauthor-result-item');
        if (!items.length) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            this.selectedIndex = (this.selectedIndex + 1) % items.length;
            this.updateHighlight(items);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            this.selectedIndex = (this.selectedIndex - 1 + items.length) % items.length;
            this.updateHighlight(items);
        } else if (e.key === 'Enter') {
            if (this.selectedIndex > -1) {
                e.preventDefault();
                const selectedUsername = items[this.selectedIndex].dataset.username;
                this.addCoauthorByUsername(selectedUsername);
                this.resultsContainer.classList.remove('show');
            }
        } else if (e.key === 'Escape') {
            this.resultsContainer.classList.remove('show');
        }
    }

    updateHighlight(items) {
        items.forEach((item, index) => {
            if (index === this.selectedIndex) {
                item.classList.add('highlighted');
                item.scrollIntoView({ block: 'nearest' });
            } else {
                item.classList.remove('highlighted');
            }
        });
    }

    async loadCoauthors() {
        if (!this.postId || !this.list) return;
        try {
            const res = await fetch(`/api/posts/${this.postId}/coauthors`, {
                credentials: 'same-origin'
            });
            if (res.ok) {
                const data = await res.json();
                this.coauthors = data.coauthors || [];
                this.renderCoauthors();
            }
        } catch (e) {
            console.error('CoAuthorManager: loadCoauthors failed', e);
        }
    }

    renderCoauthors() {
        if (!this.list) return;
        this.list.innerHTML = '';
        this.coauthors.forEach(co => {
            const item = document.createElement('div');
            item.className = 'coauthor-pill';
            const isPending = co.status !== 'accepted';
            if (isPending) item.classList.add('is-pending');
            
            const statusText = isPending ? '<span class="coauthor-pill-status">(Pending)</span>' : '';
            const safeName = this.escapeHtml(co.username || '');
            const safeId = Number(co.user_id || co.id) || 0;
            
            item.innerHTML = `
                <div class="coauthor-pill-content">
                    <div class="coauthor-pill-avatar">
                        ${safeName.substring(0, 1).toUpperCase()}
                    </div>
                    <div class="coauthor-pill-info">
                        <span class="coauthor-pill-name">${safeName}</span>
                        ${statusText}
                    </div>
                </div>
                <button type="button" class="coauthor-pill-remove" aria-label="Remove co-author" data-action="call" data-target="coAuthorManager" data-method="removeCoauthor" data-arg-0="${safeId}">
                    <i class="fas fa-times"></i>
                </button>
            `;
            this.list.appendChild(item);
        });
    }

    async addCoauthor() {
        if (!this.input) return;
        const username = this.input.value.trim();
        if (username) {
            await this.addCoauthorByUsername(username);
            this.resultsContainer.classList.remove('show');
        }
    }

    async addCoauthorByUsername(username) {
        if (!this.postId) {
            if (window.toast) window.toast.warning('Save a draft first before adding co-authors.');
            return;
        }
        if (!username) return;

        try {
            const res = await fetch(`/api/posts/${this.postId}/coauthors`, {
                method: 'POST',
                headers: { 
                    'X-Requested-With': 'XMLHttpRequest',
                    'Content-Type': 'application/json'
                },
                credentials: 'same-origin',
                body: JSON.stringify({ username })
            });
            const data = await res.json();
            if (res.ok) {
                if (window.toast) window.toast.success('Co-author added');
                this.input.value = '';
                await this.loadCoauthors();
            } else {
                if (window.toast) window.toast.error(data.message);
            }
        } catch (e) {
            console.error('CoAuthorManager: addCoauthor failed', e);
        }
    }

    async removeCoauthor(userId) {
        const confirmed = await window.toast.confirm('Are you sure you want to remove this co-author?', {
            title: 'Remove Co-author',
            confirmText: 'Remove',
            confirmDanger: true
        });

        if (!confirmed) return;
        
        try {
            const res = await fetch(`/api/posts/${this.postId}/coauthors/${userId}`, {
                method: 'DELETE',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                credentials: 'same-origin'
            });
            if (res.ok) {
                if (window.toast) window.toast.success('Co-author removed');
                await this.loadCoauthors();
            }
        } catch (e) {
            console.error('CoAuthorManager: removeCoauthor failed', e);
        }
    }
}

// Global instance for convenience
window.initCoAuthorManager = function(containerId, listId, inputId) {
    const sameInstance = window.coAuthorManager
        && window.coAuthorManager.container
        && window.coAuthorManager.container.id === containerId
        && window.coAuthorManager.list
        && window.coAuthorManager.list.id === listId;
    if (!sameInstance) {
        window.coAuthorManager = new CoAuthorManager(containerId, listId, inputId);
    }
    return window.coAuthorManager;
};
