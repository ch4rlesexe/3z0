// Admin Comments JavaScript

function _cmtEscHtml(v) {
    if (v === null || v === undefined) return '';
    const d = document.createElement('div');
    d.textContent = String(v);
    return d.innerHTML;
}
function _cmtEscAttr(v) { return _cmtEscHtml(v).replace(/`/g, '&#96;'); }
function _cmtSafeUrl(u, fb = '') {
    const s = String(u == null ? '' : u).trim();
    if (!s) return fb;
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    if (/^https?:\/\//i.test(s)) return s;
    return fb;
}

class AdminComments {
    constructor() {
        this.currentPage = 1;
        this.itemsPerPage = 20;
        this.allCommentsUsers = [];
        this.allPosts = [];
        this.init();
    }
    
    init() {
        const params = new URLSearchParams(window.location.search);
        const statusParam = params.get('status');
        const commentId = params.get('commentId');
        const postId = params.get('postId');
        if (statusParam) {
            const statusFilter = document.getElementById('commentsStatusFilter');
            if (statusFilter && ['all', 'approved', 'pending', 'hidden'].includes(statusParam)) {
                statusFilter.value = statusParam;
            }
        }
        this.highlightCommentId = commentId || null;
        this.highlightPostId = postId || null;
        this.initEventListeners();
        if (postId && commentId) {
            Promise.all([this.loadPostsForFilter(), this.loadUsersForFilter()]).then(() => {
                const postFilter = document.getElementById('commentsPostFilter');
                if (postFilter) {
                    Array.from(postFilter.options).forEach(o => { o.selected = o.value === postId; });
                }
                this.loadComments();
            });
        } else {
            this.loadComments();
        }
    }
    
    initEventListeners() {
        // Filter controls
        const postFilter = document.getElementById('commentsPostFilter');
        const statusFilter = document.getElementById('commentsStatusFilter');
        const userFilter = document.getElementById('commentsUserFilter');
        const userSearchInput = document.getElementById('commentsUserSearchInput');
        
        if (postFilter) {
            postFilter.addEventListener('change', () => {
                this.currentPage = 1;
                this.loadComments();
            });
        }
        
        if (statusFilter) {
            statusFilter.addEventListener('change', () => {
                this.currentPage = 1;
                this.loadComments();
            });
        }
        
        if (userFilter) {
            userFilter.addEventListener('change', () => {
                this.currentPage = 1;
                this.loadComments();
            });
        }
        
        // User search functionality
        if (userSearchInput) {
            let searchTimeout;
            userSearchInput.addEventListener('input', (e) => {
                clearTimeout(searchTimeout);
                searchTimeout = setTimeout(() => {
                    this.filterCommentsUsers(e.target.value);
                }, 300); // Debounce for 300ms
            });
        }
        
        // Post search functionality
        const postSearchInput = document.getElementById('commentsPostSearchInput');
        if (postSearchInput) {
            postSearchInput.addEventListener('input', (e) => {
                this.filterPosts(e.target.value);
            });
        }
        
        // Pagination controls
        const perPageSelect = document.getElementById('perPageSelect');
        if (perPageSelect) {
            perPageSelect.addEventListener('change', (e) => {
                this.itemsPerPage = parseInt(e.target.value);
                this.currentPage = 1;
                this.loadComments();
            });
        }
        
        const prevBtn = document.getElementById('prevPageBtn');
        const nextBtn = document.getElementById('nextPageBtn');
        
        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                if (this.currentPage > 1) {
                    this.currentPage--;
                    this.loadComments();
                }
            });
        }
        
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                this.loadComments(true); // Will check if hasNext in updatePaginationControls
            });
        }
        
        // Apply filters button
        const applyFiltersBtn = document.getElementById('applyFiltersBtn');
        if (applyFiltersBtn) {
            applyFiltersBtn.addEventListener('click', () => {
                this.currentPage = 1;
                this.loadComments();
            });
        }
        
        // Search input for comments: search as you type (debounced) and on Enter
        const searchInput = document.getElementById('commentsSearch');
        if (searchInput) {
            let searchDebounce;
            searchInput.addEventListener('input', (e) => {
                this.searchTerm = (e.target.value || '').trim();
                clearTimeout(searchDebounce);
                searchDebounce = setTimeout(() => {
                    this.currentPage = 1;
                    this.loadComments();
                }, 400);
            });
            searchInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    clearTimeout(searchDebounce);
                    this.searchTerm = (searchInput.value || '').trim();
                    this.currentPage = 1;
                    this.loadComments();
                }
            });
        }
        
        // Load users and posts for filter dropdowns
        this.loadUsersForFilter();
        this.loadPostsForFilter();
        // Bulk actions
        const bar = document.getElementById('bulkActionsBar');
        if (bar) {
            document.getElementById('bulkApproveBtn')?.addEventListener('click', () => this.bulkAction('approve'));
            document.getElementById('bulkRejectBtn')?.addEventListener('click', () => this.bulkAction('reject'));
            document.getElementById('bulkDeleteBtn')?.addEventListener('click', () => this.bulkAction('delete'));
            document.getElementById('bulkClearBtn')?.addEventListener('click', () => {
                document.querySelectorAll('.comment-select:checked').forEach(cb => { cb.checked = false; });
                this.updateBulkBar();
            });
        }
        document.getElementById('exportCommentsBtn')?.addEventListener('click', async (e) => {
            e.preventDefault();
            try {
                const r = await window.adminPanel.fetchWithRetry('/api/admin/export/comments');
                if (!r.ok) throw new Error('Export failed');
                const blob = await r.blob();
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'comments-export.csv';
                a.click();
                URL.revokeObjectURL(a.href);
            } catch (err) {
                this.showError(err.message || 'Export failed');
            }
        });
    }
    
    async bulkAction(action) {
        const ids = Array.from(document.querySelectorAll('.comment-select:checked')).map(cb => parseInt(cb.value, 10)).filter(Boolean);
        if (!ids.length) return;
        if (action === 'delete') {
            const confirmed = await window.toast.confirm(`Delete ${ids.length} comment(s)?`, { title: 'Delete comments', confirmText: 'Yes', cancelText: 'No' });
            if (!confirmed) return;
        }
        try {
            const r = await window.adminPanel.fetchWithRetry('/api/admin/comments/bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, commentIds: ids })
            });
            if (!r.ok) throw new Error('Bulk action failed');
            document.querySelectorAll('.comment-select:checked').forEach(cb => { cb.checked = false; });
            this.updateBulkBar();
            this.loadComments();
        } catch (err) {
            this.showError(err.message || 'Bulk action failed');
        }
    }
    
    async loadComments(page = null) {
        try {
            if (page) this.currentPage = page;
            console.log('Comments: Loading comments...');
            const postFilter = document.getElementById('commentsPostFilter');
            const selectedPosts = Array.from(postFilter?.selectedOptions || [])
                .filter(option => option.value !== '')
                .map(option => option.value);
            const postIds = selectedPosts.length > 0 ? selectedPosts.join(',') : '';
            const statusFilter = document.getElementById('commentsStatusFilter')?.value || 'all';
            const userFilter = document.getElementById('commentsUserFilter');
            const selectedUsers = Array.from(userFilter?.selectedOptions || [])
                .filter(option => option.value !== '')
                .map(option => option.value);
            const userIds = selectedUsers.length > 0 ? selectedUsers.join(',') : '';
            const searchTerm = (this.searchTerm || '').trim();
            
            const params = new URLSearchParams();
            params.append('page', this.currentPage);
            params.append('limit', this.itemsPerPage);
            if (postIds) params.append('postId', postIds);
            if (statusFilter !== 'all') params.append('status', statusFilter);
            if (userIds) params.append('userId', userIds);
            if (searchTerm) params.append('search', searchTerm);
            
            console.log('Comments: Making API request...');
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/comments?${params}`);
            
            if (!response.ok) {
                console.error('Comments: API request failed with status:', response.status);
                throw new Error('Failed to load comments');
            }
            
            const data = await response.json();
            console.log('Comments: Received data:', data);
            console.log('Comments: Number of comments:', data.comments ? data.comments.length : 0);
            this.renderComments(data.comments);
            
            // Update pagination controls if pagination data is available
            if (data.pagination) {
                this.updatePaginationControls(data.pagination);
            }
            
        } catch (error) {
            console.error('Comments: Error loading comments:', error);
            this.showError('Failed to load comments');
            
            // Don't let this error cause a logout
            console.log('Comments: Continuing despite error...');
        }
    }
    
    async loadUsersForFilter() {
        try {
            console.log('Comments: Loading users for filter...');
            // Fetch users with a smaller initial limit to avoid connection issues
            const response = await window.adminPanel.fetchWithRetry('/api/admin/users?limit=50');
            
            if (!response.ok) {
                console.error('Comments: Failed to load users for filter');
                return;
            }
            
            const data = await response.json();
            this.allCommentsUsers = data.users || [];
            const users = this.allCommentsUsers;
            
            const userFilter = document.getElementById('commentsUserFilter');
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
            
            console.log(`Comments: Loaded ${users.length} users for filter`);
            
        } catch (error) {
            console.error('Comments: Error loading users for filter:', error);
        }
    }
    
    async filterCommentsUsers(searchTerm) {
        const commentsUserSelector = document.getElementById('commentsUserFilter');
        if (!commentsUserSelector || !this.allCommentsUsers) return;
        
        // Only filter if search term has at least 2 characters
        if (searchTerm.length < 2) {
            const options = commentsUserSelector.querySelectorAll('option');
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
                        const existingIds = new Set(this.allCommentsUsers.map(u => u.id));
                        const newUsers = data.users.filter(u => !existingIds.has(u.id));
                        if (newUsers.length > 0) {
                            this.allCommentsUsers.push(...newUsers);
                            
                            // Add new options
                            newUsers.forEach(user => {
                                const option = document.createElement('option');
                                option.value = user.id;
                                option.textContent = `${user.display_name || user.username} (@${user.username})`;
                                option.dataset.username = user.username;
                                option.dataset.firstName = user.first_name || '';
                                option.dataset.lastName = user.last_name || '';
                                commentsUserSelector.appendChild(option);
                            });
                        }
                    }
                }
            } catch (error) {
                console.error('Error fetching additional users:', error);
            }
        }
        
        const options = commentsUserSelector.querySelectorAll('option');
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
    
    async loadPostsForFilter() {
        try {
            console.log('Comments: Loading posts for filter...');
            // Fetch posts with a smaller initial limit to avoid connection issues
            const response = await window.adminPanel.fetchWithRetry('/api/admin/posts?limit=50');
            
            if (!response.ok) {
                console.error('Comments: Failed to load posts for filter');
                return;
            }
            
            const data = await response.json();
            this.allPosts = data.posts || [];
            const posts = this.allPosts;
            
            const postFilter = document.getElementById('commentsPostFilter');
            if (!postFilter) return;
            
            // Clear existing options except "All Posts"
            postFilter.innerHTML = '<option value="">All Posts</option>';
            
            // Add post options
            posts.forEach(post => {
                const option = document.createElement('option');
                option.value = post.id;
                option.textContent = post.title;
                option.dataset.title = post.title;
                option.dataset.slug = post.slug || '';
                postFilter.appendChild(option);
            });
            
            console.log(`Comments: Loaded ${posts.length} posts for filter`);
            
        } catch (error) {
            console.error('Comments: Error loading posts for filter:', error);
        }
    }
    
    filterPosts(searchTerm) {
        const postSelector = document.getElementById('commentsPostFilter');
        if (!postSelector || !this.allPosts) return;
        
        // Only filter if search term has at least 2 characters
        if (searchTerm.length < 2) {
            const options = postSelector.querySelectorAll('option');
            options.forEach(option => {
                option.style.display = 'block';
            });
            return;
        }
        
        const options = postSelector.querySelectorAll('option');
        const term = searchTerm.toLowerCase();
        
        options.forEach(option => {
            if (option.value === '') return; // Keep the placeholder
            
            const title = option.dataset.title?.toLowerCase() || '';
            const slug = option.dataset.slug?.toLowerCase() || '';
            
            if (title.includes(term) || slug.includes(term)) {
                option.style.display = 'block';
            } else {
                option.style.display = 'none';
            }
        });
    }
    
    renderComments(comments) {
        const container = document.getElementById('comments-container');
        if (!container) return;
        
        console.log('Comments: Rendering comments...');
        console.log('Comments: Number of comments:', comments ? comments.length : 0);
        
        if (!comments || comments.length === 0) {
            console.log('Comments: No comments to render, showing empty state');
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-comments"></i>
                    <h3>No comments found</h3>
                    <p>No comments have been made yet.</p>
                </div>
            `;
            return;
        }
        
        console.log('Comments: Rendering', comments.length, 'comments');
        
        container.innerHTML = comments.map(comment => {
            const cid = Number(comment.id) || 0;
            const rawPic = comment.profile_picture
                ? (String(comment.profile_picture).startsWith('/uploads/') ? comment.profile_picture : `/uploads/${comment.profile_picture}`)
                : '/assets/default-avatar.svg';
            const safePic = _cmtSafeUrl(rawPic, '/assets/default-avatar.svg');
            const approved = !!comment.is_approved;
            const replyCount = Number(comment.reply_count) || 0;
            const deletedByUser = !!(comment.deleted_by_user_at || comment.deleted_by_user);
            const deletedByMod = !!(comment.deleted_by_moderator_at || comment.deleted_by_moderator);
            const deletionBadge = deletedByMod
                ? '<span class="status-badge status-removed">Removed by moderator</span>'
                : (deletedByUser ? '<span class="status-badge status-deleted">Deleted by user</span>' : '');
            return `
            <div class="comment-item" id="comment-${cid}" data-comment-id="${cid}">
                <div class="comment-header">
                    <label class="comment-bulk-checkbox m-r-sm">
                        <input type="checkbox" class="comment-select" value="${cid}" data-comment-id="${cid}">
                    </label>
                    <div class="comment-author">
                        <img src="${_cmtEscAttr(safePic)}"
                             alt="${_cmtEscAttr(comment.username || '')}" class="comment-avatar"
                             data-fallback-src="/assets/default-avatar.svg">
                        <div>
                            <div class="author-name">${_cmtEscHtml(comment.username)}</div>
                            <div class="comment-date">${_cmtEscHtml(new Date(comment.created_at).toLocaleDateString())} at ${_cmtEscHtml(new Date(comment.created_at).toLocaleTimeString())}</div>
                        </div>
                    </div>
                    <div class="comment-status">
                        <span class="status-badge ${approved ? 'status-approved' : 'status-pending'}">
                            ${approved ? 'Approved' : 'Pending'}
                        </span>
                        ${deletionBadge}
                    </div>
                </div>
                <div class="comment-content">
                    <p>${_cmtEscHtml(comment.content)}</p>
                    <div class="comment-meta">
                        <span>Post: ${_cmtEscHtml(comment.post_title)}</span>
                        ${replyCount > 0 ? `<span>${replyCount} replies</span>` : ''}
                    </div>
                </div>
                <div class="comment-actions">
                    <button class="btn btn-sm btn-primary" data-action="admin-call" data-target="adminComments" data-method="approveComment" data-arg-0="${cid}" data-arg-1="${!approved}">
                        <i class="fas fa-${approved ? 'times' : 'check'}"></i>
                        ${approved ? 'Reject' : 'Approve'}
                    </button>
                    <button class="btn btn-sm btn-outline" data-action="admin-call" data-target="adminComments" data-method="deleteComment" data-arg-0="${cid}">
                        <i class="fas fa-trash"></i> Delete
                    </button>
                </div>
            </div>
        `;
        }).join('');
        
        // Ensure the comments container is visible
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
            console.log('Comments: Page content styled');
        }
        
        container.addEventListener('change', (e) => {
            if (e.target.classList.contains('comment-select')) this.updateBulkBar();
        });
        this.updateBulkBar();
        if (this.highlightCommentId) {
            const el = document.getElementById('comment-' + this.highlightCommentId);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.add('comment-highlight');
                setTimeout(() => el.classList.remove('comment-highlight'), 3000);
            }
        }
        console.log('Comments: Comments rendered successfully');
    }
    
    updateBulkBar() {
        const bar = document.getElementById('bulkActionsBar');
        const countEl = document.getElementById('bulkSelectedCount');
        const checkboxes = document.querySelectorAll('.comment-select:checked');
        const n = checkboxes.length;
        if (countEl) countEl.textContent = n;
        if (bar) bar.classList.toggle('d-none', !n);
    }
    
    async approveComment(commentId, isApproved) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/comments/${commentId}/approve`, {
                method: 'PUT',
                body: JSON.stringify({ isApproved })
            });
            
            if (!response.ok) {
                throw new Error('Failed to update comment status');
            }
            
            this.loadComments(); // Reload comments
            
        } catch (error) {
            console.error('Error updating comment status:', error);
            this.showError('Failed to update comment status');
        }
    }
    
    async deleteComment(commentId) {
        const confirmed = await window.toast.confirm('Are you sure you want to delete this comment?', { title: 'Delete comment', confirmText: 'Yes', cancelText: 'No' });
        if (!confirmed) return;
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/comments/${commentId}`, {
                method: 'DELETE'
            });
            
            if (!response.ok) {
                throw new Error('Failed to delete comment');
            }
            
            this.loadComments(); // Reload comments
            
        } catch (error) {
            console.error('Error deleting comment:', error);
            this.showError('Failed to delete comment');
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
    
    updatePaginationControls(pagination) {
        // Update pagination info
        const startItem = (pagination.currentPage - 1) * this.itemsPerPage + 1;
        const endItem = Math.min(pagination.currentPage * this.itemsPerPage, pagination.totalComments);
        const infoText = `Showing ${startItem}-${endItem} of ${pagination.totalComments} comments`;
        document.getElementById('paginationInfo').textContent = infoText;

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
                this.loadComments();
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
}

// Initialize comments when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    console.log('Comments: DOM loaded, checking for comments page...');
    console.log('Comments: Current pathname:', window.location.pathname);
    
    // Wait for admin panel to be initialized
    const initComments = () => {
        console.log('Comments: Checking if adminPanel is ready...');
        console.log('Comments: window.adminPanel exists:', !!window.adminPanel);
        console.log('Comments: window.adminPanel.isReady exists:', !!(window.adminPanel && window.adminPanel.isReady));
        
        if (window.adminPanel && window.adminPanel.isReady) {
            console.log('Comments: Initializing AdminComments...');
            try {
                window.adminComments = new AdminComments();
                console.log('Comments: AdminComments initialized successfully');
            } catch (error) {
                console.error('Comments: Error initializing AdminComments:', error);
                console.log('Comments: Continuing despite initialization error...');
            }
        } else {
            console.log('Comments: Waiting for adminPanel to be ready...');
            setTimeout(initComments, 100);
        }
    };
    
    // Only initialize if we're on the comments page
    if (window.location.pathname.includes('comments')) {
        console.log('Comments: Comments page detected, initializing...');
        setTimeout(initComments, 500);
    } else {
        console.log('Comments: Not on comments page, skipping initialization');
    }
});
