// Admin Wall Comments JavaScript

function _wcEscHtml(v) {
    if (v === null || v === undefined) return '';
    const d = document.createElement('div');
    d.textContent = String(v);
    return d.innerHTML;
}
function _wcEscAttr(v) { return _wcEscHtml(v).replace(/`/g, '&#96;'); }
function _wcSafeUrl(u, fb = '') {
    const s = String(u == null ? '' : u).trim();
    if (!s) return fb;
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    if (/^https?:\/\//i.test(s)) return s;
    return fb;
}

class AdminWallComments {
    constructor() {
        this.currentPage = 1;
        this.itemsPerPage = 20;
        this.init();
    }
    
    init() {
        this.loadWallComments();
        this.initEventListeners();
    }
    
    initEventListeners() {
        // Filter controls
        const userFilter = document.getElementById('wallUserSelector');
        const statusFilter = document.getElementById('wallCommentsFilter');
        
        if (userFilter) {
            userFilter.addEventListener('change', () => {
                this.currentPage = 1;
                this.loadWallComments();
            });
        }
        
        if (statusFilter) {
            statusFilter.addEventListener('change', () => {
                this.currentPage = 1;
                this.loadWallComments();
            });
        }
        
        // Pagination controls
        const perPageSelect = document.getElementById('perPageSelect');
        if (perPageSelect) {
            perPageSelect.addEventListener('change', (e) => {
                this.itemsPerPage = parseInt(e.target.value);
                this.currentPage = 1;
                this.loadWallComments();
            });
        }
        
        const prevBtn = document.getElementById('prevPageBtn');
        const nextBtn = document.getElementById('nextPageBtn');
        
        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                if (this.currentPage > 1) {
                    this.currentPage--;
                    this.loadWallComments();
                }
            });
        }
        
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                this.loadWallComments();
            });
        }
        
        // Apply filters button
        const applyFiltersBtn = document.getElementById('applyFiltersBtn');
        if (applyFiltersBtn) {
            applyFiltersBtn.addEventListener('click', () => {
                this.currentPage = 1;
                this.loadWallComments();
            });
        }
        
        // User search functionality
        const userSearchInput = document.getElementById('wallUserSearchInput');
        if (userSearchInput) {
            let searchTimeout;
            userSearchInput.addEventListener('input', (e) => {
                clearTimeout(searchTimeout);
                searchTimeout = setTimeout(() => {
                    this.filterWallUsers(e.target.value);
                }, 300); // Debounce for 300ms
            });
        }
        
        // Search input for wall comments: search as you type (debounced) and on Enter
        const searchInput = document.getElementById('wallCommentsSearch');
        if (searchInput) {
            let searchDebounce;
            searchInput.addEventListener('input', (e) => {
                this.searchTerm = (e.target.value || '').trim();
                clearTimeout(searchDebounce);
                searchDebounce = setTimeout(() => {
                    this.currentPage = 1;
                    this.loadWallComments(1);
                }, 400);
            });
            searchInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    clearTimeout(searchDebounce);
                    this.searchTerm = (searchInput.value || '').trim();
                    this.currentPage = 1;
                    this.loadWallComments(1);
                }
            });
        }
        
        // Load users for filter dropdown
        this.loadUsersForFilter();
    }
    
    async loadUsersForFilter() {
        try {
            console.log('Wall Comments: Loading users for filter...');
            // Fetch users with a smaller initial limit to avoid connection issues
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users?limit=50');
            
            if (!response.ok) {
                console.error('Wall Comments: Failed to load users for filter');
                return;
            }
            
            const data = await response.json();
            this.allWallUsers = data.users || [];
            const users = this.allWallUsers;
            
            const userFilter = document.getElementById('wallUserSelector');
            if (!userFilter) return;
            
            // Clear existing options except "All Users"
            userFilter.innerHTML = '<option value="">All Users</option>';
            
            // Add user options with data attributes for searching
            users.forEach(user => {
                const option = document.createElement('option');
                option.value = user.id;
                option.textContent = `${user.display_name || user.username} (@${user.username})`;
                option.dataset.username = (user.username || '').toLowerCase();
                option.dataset.displayName = (user.display_name || '').toLowerCase();
                option.dataset.firstName = (user.first_name || '').toLowerCase();
                option.dataset.lastName = (user.last_name || '').toLowerCase();
                userFilter.appendChild(option);
            });
            
            console.log(`Wall Comments: Loaded ${users.length} users for filter`);
            
        } catch (error) {
            console.error('Wall Comments: Error loading users for filter:', error);
        }
    }
    
    async filterWallUsers(searchTerm) {
        const userSelector = document.getElementById('wallUserSelector');
        if (!userSelector || !this.allWallUsers) return;
        
        // Only filter if search term has at least 2 characters
        if (searchTerm.length < 2) {
            const options = userSelector.querySelectorAll('option');
            options.forEach(option => {
                option.style.display = 'block';
            });
            return;
        }
        
        // If search term is 3+ characters, try to fetch more results that match
        if (searchTerm.length >= 3) {
            try {
                const response = await window.adminPanel.fetchWithRetry(`/api/admin/users?search=${encodeURIComponent(searchTerm)}&limit=100`);
                if (response.ok) {
                    const data = await response.json();
                    if (data.users && data.users.length > 0) {
                        // Add new users that aren't already in the list
                        const existingIds = new Set(this.allWallUsers.map(u => u.id));
                        const newUsers = data.users.filter(u => !existingIds.has(u.id));
                        if (newUsers.length > 0) {
                            this.allWallUsers.push(...newUsers);
                            
                            // Add new options
                            newUsers.forEach(user => {
                                const option = document.createElement('option');
                                option.value = user.id;
                                option.textContent = `${user.display_name || user.username} (@${user.username})`;
                                option.dataset.username = (user.username || '').toLowerCase();
                                option.dataset.displayName = (user.display_name || '').toLowerCase();
                                option.dataset.firstName = (user.first_name || '').toLowerCase();
                                option.dataset.lastName = (user.last_name || '').toLowerCase();
                                userSelector.appendChild(option);
                            });
                        }
                    }
                }
            } catch (error) {
                console.error('Error fetching additional users:', error);
            }
        }
        
        const options = userSelector.querySelectorAll('option');
        const term = searchTerm.toLowerCase().trim();
        if (!term) {
            options.forEach(opt => { opt.style.display = 'block'; });
            return;
        }
        
        options.forEach(option => {
            if (option.value === '') return; // Keep the placeholder
            const username = option.dataset.username || '';
            const displayName = option.dataset.displayName || '';
            const firstName = option.dataset.firstName || '';
            const lastName = option.dataset.lastName || '';
            const fullName = `${firstName} ${lastName}`.trim();
            const matches = username.includes(term) || displayName.includes(term) ||
                firstName.includes(term) || lastName.includes(term) || fullName.includes(term);
            option.style.display = matches ? 'block' : 'none';
        });
    }
    
    async loadWallComments(page = 1) {
        try {
            this.currentPage = page;
            const userFilter = document.getElementById('wallUserSelector');
            const selectedUsers = Array.from(userFilter?.selectedOptions || [])
                .filter(option => option.value !== '')
                .map(option => option.value);
            const userIds = selectedUsers.length > 0 ? selectedUsers.join(',') : '';
            const statusFilter = document.getElementById('wallCommentsFilter')?.value || 'all';
            const searchTerm = (this.searchTerm || '').trim();
            
            const params = new URLSearchParams();
            params.append('page', this.currentPage);
            params.append('limit', this.itemsPerPage);
            if (userIds) params.append('userId', userIds);
            if (statusFilter !== 'all') params.append('filter', statusFilter);
            if (searchTerm) params.append('search', searchTerm);
            
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/wall-comments?${params}`);
            
            if (!response.ok) {
                throw new Error('Failed to load wall comments');
            }
            
            const data = await response.json();
            console.log('Wall Comments: Received data:', data);
            console.log('Wall Comments: Number of comments:', data.comments ? data.comments.length : 0);
            this.renderWallComments(data.comments, data.pagination);
            
            // Update pagination controls if pagination data is available
            if (data.pagination) {
                this.updatePaginationControls(data.pagination);
            }
            
        } catch (error) {
            console.error('Error loading wall comments:', error);
            this.showError('Failed to load wall comments');
        }
    }
    
    renderWallComments(comments, pagination = null) {
        const container = document.getElementById('wall-comments-container');
        if (!container) return;
        
        if (!comments || comments.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-comments"></i>
                    <h3>No wall comments found</h3>
                    <p>No wall comments have been made yet.</p>
                </div>
            `;
            return;
        }
        
        let commentsHTML = comments.map(comment => {
            const cid = Number(comment.id) || 0;
            const rawPic = comment.profile_picture
                ? (String(comment.profile_picture).startsWith('/uploads/') ? comment.profile_picture : `/uploads/${comment.profile_picture}`)
                : '/assets/default-avatar.svg';
            const safePic = _wcSafeUrl(rawPic, '/assets/default-avatar.svg');
            const hidden = !!comment.is_hidden;
            const replyCount = Number(comment.reply_count) || 0;
            return `
            <div class="comment-item">
                <div class="comment-header">
                    <div class="comment-author">
                        <img src="${_wcEscAttr(safePic)}"
                             alt="${_wcEscAttr(comment.username || 'User')}" class="comment-avatar"
                             data-fallback-src="/assets/default-avatar.svg">
                        <div>
                            <div class="author-name">${_wcEscHtml(comment.username || 'Unknown User')}</div>
                            <div class="comment-date">${_wcEscHtml(new Date(comment.created_at).toLocaleDateString())} at ${_wcEscHtml(new Date(comment.created_at).toLocaleTimeString())}</div>
                        </div>
                    </div>
                    <div class="comment-status">
                        <span class="status-badge ${hidden ? 'status-hidden' : 'status-visible'}">
                            ${hidden ? 'Hidden' : 'Visible'}
                        </span>
                    </div>
                </div>
                <div class="comment-content">
                    <p>${_wcEscHtml(comment.message || comment.content || 'No content')}</p>
                    <div class="comment-meta">
                        <span>Wall: ${_wcEscHtml(comment.wall_owner_name || 'Unknown')}</span>
                        ${replyCount > 0 ? `<span>${replyCount} replies</span>` : ''}
                    </div>
                </div>
                <div class="comment-actions">
                    <button class="btn btn-sm btn-primary" data-action="admin-call" data-target="adminWallComments" data-method="toggleVisibility" data-arg-0="${cid}" data-arg-1="${!hidden}">
                        <i class="fas fa-${hidden ? 'eye' : 'eye-slash'}"></i>
                        ${hidden ? 'Show' : 'Hide'}
                    </button>
                    <button class="btn btn-sm btn-outline" data-action="admin-call" data-target="adminWallComments" data-method="deleteComment" data-arg-0="${cid}">
                        <i class="fas fa-trash"></i> Delete
                    </button>
                </div>
            </div>
        `;
        }).join('');
        
        container.innerHTML = commentsHTML;
        
        // Ensure the wall comments container is visible
        container.style.display = 'flex';
        container.style.flexDirection = 'column';
        container.style.visibility = 'visible';
        container.style.opacity = '1';
        container.style.minHeight = '200px';
        
        // Ensure the page content area is visible
        const pageContent = container.closest('.page-content');
        if (pageContent) {
            pageContent.style.display = 'block';
            pageContent.style.visibility = 'visible';
            pageContent.style.opacity = '1';
            console.log('Wall Comments: Page content styled');
        }
        
        console.log('Wall Comments: Comments rendered successfully');
    }
    
    updatePaginationControls(pagination) {
        // Update pagination info
        const startItem = (pagination.currentPage - 1) * this.itemsPerPage + 1;
        const endItem = Math.min(pagination.currentPage * this.itemsPerPage, pagination.totalComments);
        const infoText = `Showing ${startItem}-${endItem} of ${pagination.totalComments} comments`;
        const infoElement = document.getElementById('paginationInfo');
        if (infoElement) infoElement.textContent = infoText;

        // Update Previous/Next buttons
        const prevBtn = document.getElementById('prevPageBtn');
        const nextBtn = document.getElementById('nextPageBtn');
        
        if (prevBtn) prevBtn.disabled = !pagination.hasPrev;
        if (nextBtn) nextBtn.disabled = !pagination.hasNext;

        // Generate page numbers
        this.generatePageNumbers(pagination);
    }

    generatePageNumbers(pagination) {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        if (!pageNumbersContainer) return;
        
        pageNumbersContainer.innerHTML = '';

        const currentPage = pagination.currentPage;
        const totalPages = pagination.totalPages;
        
        // Show up to 7 page numbers
        let startPage = Math.max(1, currentPage - 3);
        let endPage = Math.min(totalPages, currentPage + 3);
        
        // Adjust if we're near the beginning or end
        if (endPage - startPage < 6) {
            if (startPage === 1) {
                endPage = Math.min(totalPages, startPage + 6);
            } else if (endPage === totalPages) {
                startPage = Math.max(1, endPage - 6);
            }
        }

        // Add first page and ellipsis if needed
        if (startPage > 1) {
            this.addPageNumber(1, currentPage);
            if (startPage > 2) {
                this.addEllipsis();
            }
        }

        // Add page numbers
        for (let i = startPage; i <= endPage; i++) {
            this.addPageNumber(i, currentPage);
        }

        // Add last page and ellipsis if needed
        if (endPage < totalPages) {
            if (endPage < totalPages - 1) {
                this.addEllipsis();
            }
            this.addPageNumber(totalPages, currentPage);
        }
    }

    addPageNumber(pageNum, currentPage) {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        if (!pageNumbersContainer) return;
        
        const pageLink = document.createElement('a');
        pageLink.href = '#';
        pageLink.className = `page-number ${pageNum === currentPage ? 'active' : ''}`;
        pageLink.textContent = pageNum;
        pageLink.addEventListener('click', (e) => {
            e.preventDefault();
            if (pageNum !== currentPage) {
                this.currentPage = pageNum;
                this.loadWallComments();
            }
        });
        pageNumbersContainer.appendChild(pageLink);
    }

    addEllipsis() {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        if (!pageNumbersContainer) return;
        
        const ellipsis = document.createElement('span');
        ellipsis.className = 'page-number disabled';
        ellipsis.textContent = '...';
        pageNumbersContainer.appendChild(ellipsis);
    }
    
    async toggleVisibility(commentId, isHidden) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/wall-comments/${commentId}/visibility`, {
                method: 'PATCH',
                body: JSON.stringify({ is_hidden: isHidden })
            });
            
            if (!response.ok) {
                throw new Error('Failed to update comment visibility');
            }
            
            this.loadWallComments(); // Reload comments
            
        } catch (error) {
            console.error('Error updating comment visibility:', error);
            this.showError('Failed to update comment visibility');
        }
    }
    
    async deleteComment(commentId) {
        const confirmed = await window.toast.confirm('Are you sure you want to delete this wall comment?', { title: 'Delete wall comment', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/wall-comments/${commentId}`, {
                method: 'DELETE'
            });
            
            if (!response.ok) {
                throw new Error('Failed to delete wall comment');
            }
            
            this.loadWallComments(); // Reload comments
            
        } catch (error) {
            console.error('Error deleting wall comment:', error);
            this.showError('Failed to delete wall comment');
        }
    }
    
    showError(message) {
        const errorDiv = document.createElement('div');
        errorDiv.className = 'error-notification';
        errorDiv.textContent = message;
        errorDiv.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: #dc3545;
            color: white;
            padding: 15px;
            border-radius: 5px;
            z-index: 1000;
        `;
        
        document.body.appendChild(errorDiv);
        
        setTimeout(() => {
            if (errorDiv.parentNode) {
                errorDiv.parentNode.removeChild(errorDiv);
            }
        }, 5000);
    }
}

// Initialize wall comments when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    console.log('Wall Comments: DOM loaded, checking for wall-comments page...');
    console.log('Wall Comments: Current pathname:', window.location.pathname);
    
    // Wait for admin panel to be initialized
    const initWallComments = () => {
        console.log('Wall Comments: Checking if adminPanel is ready...');
        console.log('Wall Comments: window.adminPanel exists:', !!window.adminPanel);
        console.log('Wall Comments: window.adminPanel.isReady exists:', !!(window.adminPanel && window.adminPanel.isReady));
        
        if (window.adminPanel && window.adminPanel.isReady) {
            console.log('Wall Comments: Initializing AdminWallComments...');
            window.adminWallComments = new AdminWallComments();
        } else {
            console.log('Wall Comments: Waiting for adminPanel to be ready...');
            setTimeout(initWallComments, 100);
        }
    };
    
    // Only initialize if we're on the wall-comments page
    if (window.location.pathname.includes('wall-comments')) {
        console.log('Wall Comments: Wall comments page detected, initializing...');
        setTimeout(initWallComments, 500);
    } else {
        console.log('Wall Comments: Not on wall comments page, skipping initialization');
    }
});
