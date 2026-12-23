// Admin Posts JavaScript — requires /admin/admin-utils.js before this script.

function _normalizePostImageUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('/uploads/')) return raw;
    if (raw.startsWith('uploads/')) return `/${raw}`;
    if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
    return `/uploads/${raw.replace(/^\/+/, '')}`;
}

class AdminPosts {
    constructor() {
        this.quill = null;
        this.grammarChecker = null;
        this.currentPostId = null;
        this.removeImageFlag = false; // Flag to track if image should be removed
        this.currentPage = 1;
        this.itemsPerPage = 10; // Default 10 per page
        this.searchTerm = '';
        this.init();
    }
    
    init() {
        this.loadCategories();
        this.loadPosts();
        this.initEventListeners();
        this.initQuillEditor();
        const params = new URLSearchParams(window.location.search);
        const editId = params.get('edit');
        if (editId && /^\d+$/.test(editId)) {
            const postId = parseInt(editId, 10);
            setTimeout(() => this.openPostModal(postId), 500);
            try { history.replaceState({}, '', window.location.pathname); } catch (_) {}
        }
        window.addEventListener('error', (event) => {
            if (event.filename && event.filename.includes('posts.html')) {
                console.warn('Posts: Caught error in posts page:', event.error);
                event.preventDefault();
                return false;
            }
        });
    }
    
    initEventListeners() {
        // New post button
        const newPostBtn = document.getElementById('new-post-btn');
        if (newPostBtn) {
            newPostBtn.addEventListener('click', () => this.openPostModal());
        }

        const importPdfBtn = document.getElementById('import-pdf-btn');
        const importPdfInput = document.getElementById('import-pdf-input');
        if (importPdfBtn && importPdfInput) {
            importPdfBtn.addEventListener('click', () => importPdfInput.click());
            importPdfInput.addEventListener('change', (e) => this.handlePdfImport(e));
        }
        
        // Modal close buttons
        document.addEventListener('click', (e) => {
            if (e.target.dataset.action === 'close-modal') {
                this.closePostModal();
            }
        });
        
        // Post form submission
        const postForm = document.getElementById('postForm');
        if (postForm) {
            postForm.addEventListener('submit', (e) => this.handlePostSubmit(e));
        }

        const previewPostBtn = document.getElementById('previewPostBtn');
        if (previewPostBtn) {
            previewPostBtn.addEventListener('click', () => this.openPostOverlay('preview'));
        }
        const visualEditorBtn = document.getElementById('visualEditorBtn');
        if (visualEditorBtn) {
            visualEditorBtn.addEventListener('click', () => this.openPostOverlay('edit'));
        }

        const categorySelect = document.getElementById('postCategory');
        if (categorySelect) {
            categorySelect.addEventListener('change', () => this.toggleCategoryOther());
        }

        const statusSelect = document.getElementById('postStatus');
        if (statusSelect) {
            statusSelect.addEventListener('change', () => this.toggleScheduledRow());
        }
        
        // Excerpt character counter
        const excerptTextarea = document.getElementById('postExcerpt');
        if (excerptTextarea) {
            excerptTextarea.addEventListener('input', () => this.updateExcerptCount());
        }
        
        // Image preview
        const imageInput = document.getElementById('postImage');
        if (imageInput) {
            imageInput.addEventListener('change', (e) => this.handleImagePreview(e));
        }
        
        // Pagination controls
        const perPageSelect = document.getElementById('perPageSelect');
        if (perPageSelect) {
            perPageSelect.addEventListener('change', (e) => {
                this.itemsPerPage = parseInt(e.target.value);
                this.currentPage = 1;
                this.loadPosts();
            });
        }
        
        const prevBtn = document.getElementById('prevPageBtn');
        const nextBtn = document.getElementById('nextPageBtn');
        
        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                if (this.currentPage > 1) {
                    this.currentPage--;
                    this.loadPosts();
                }
            });
        }
        
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                this.currentPage++;
                this.loadPosts();
            });
        }
        
        // Search input: search as you type (debounced) and on Enter
        const searchInput = document.getElementById('postsSearchInput');
        if (searchInput) {
            let searchDebounce;
            searchInput.addEventListener('input', (e) => {
                this.searchTerm = (e.target.value || '').trim();
                clearTimeout(searchDebounce);
                searchDebounce = setTimeout(() => {
                    this.currentPage = 1;
                    this.loadPosts();
                }, 400);
            });
            searchInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    clearTimeout(searchDebounce);
                    this.searchTerm = (searchInput.value || '').trim();
                    this.currentPage = 1;
                    this.loadPosts();
                }
            });
        }
        document.getElementById('exportPostsBtn')?.addEventListener('click', async (e) => {
            e.preventDefault();
            try {
                const r = await window.adminPanel.fetchWithRetry('/api/admin/export/posts');
                if (!r.ok) throw new Error('Export failed');
                const blob = await r.blob();
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'posts-export.csv';
                a.click();
                URL.revokeObjectURL(a.href);
            } catch (err) {
                this.showError(err.message || 'Export failed');
            }
        });
    }

    async handlePdfImport(event) {
        const input = event && event.target;
        const file = input && input.files && input.files[0];
        if (!file) return;

        if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
            this.showError('Please choose a PDF file.');
            input.value = '';
            return;
        }

        const maxBytes = 15 * 1024 * 1024;
        if (file.size > maxBytes) {
            this.showError('PDF must be 15MB or smaller.');
            input.value = '';
            return;
        }

        const btn = document.getElementById('import-pdf-btn');
        const prevHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Importing…';
        }

        try {
            const formData = new FormData();
            formData.append('pdf', file);
            const categorySelect = document.getElementById('postCategory');
            if (categorySelect) {
                const selected = Array.from(categorySelect.options)
                    .filter((opt) => opt.selected && opt.value && opt.value !== 'Other')
                    .map((opt) => opt.value.trim())
                    .filter(Boolean);
                if (selected.length) {
                    formData.append('category', selected.slice(0, 3).join(','));
                }
            }

            const response = await window.adminPanel.fetchWithRetry('/api/posts/import-pdf', {
                method: 'POST',
                body: formData,
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(data.message || 'PDF import failed');
            }

            const imgs = typeof data.imageCount === 'number' ? data.imageCount : 0;
            if (window.toast) {
                window.toast.alert(
                    `Imported as draft${imgs ? ` with ${imgs} image${imgs === 1 ? '' : 's'}` : ''}. Review spacing and images before publishing.`
                );
            }

            this.currentPage = 1;
            await this.loadPosts();
            if (data.postId) {
                await this.openPostModal(data.postId);
            }
        } catch (err) {
            console.error('Admin PDF import failed:', err);
            this.showError(err.message || 'PDF import failed');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = prevHtml || '<i class="fas fa-file-pdf"></i> Import PDF';
            }
            if (input) input.value = '';
        }
    }
    
    initQuillEditor() {
        const editorElement = document.getElementById('editor');
        if (editorElement && window.Quill) {
            if (window.QuillDivider) window.QuillDivider.register(window.Quill);
            const toolbarConfig = window.QuillDivider && window.QuillDivider.defaultToolbar
                ? window.QuillDivider.defaultToolbar()
                : [
                    [{ 'header': [1, 2, 3, false] }],
                    ['bold', 'italic', 'underline', 'strike'],
                    [{ 'color': [] }, { 'background': [] }],
                    [{ 'list': 'ordered'}, { 'list': 'bullet' }],
                    ['blockquote', 'code-block'],
                    ['link', 'image'],
                    ['clean']
                ];
            this.quill = new Quill('#editor', {
                theme: 'snow',
                modules: {
                    toolbar: toolbarConfig
                }
            });
            if (window.QuillDivider) {
                window.QuillDivider.installExtendedToolbar(this.quill);
            }
            const toolbarModule = this.quill.getModule('toolbar');
            if (toolbarModule) {
                toolbarModule.addHandler('image', () => this.triggerEditorImagePicker());
            }
            this.ensureEmojiToolbarButton();
            this.initGrammarChecker();
        }
    }

    initGrammarChecker() {
        if (!window.GrammarChecker || this.grammarChecker) return;
        this.grammarChecker = new window.GrammarChecker({
            quill: this.quill,
            titleInput: document.getElementById('postTitle'),
            excerptInput: null,
            resultsEl: document.getElementById('grammarResults'),
            checkBtn: document.getElementById('grammarCheckBtn'),
        });
        this.grammarChecker.init();
    }

    triggerEditorImagePicker() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.addEventListener('change', async () => {
            const file = input.files && input.files[0];
            if (!file) return;
            await this.insertEditorImage(file);
        });
        input.click();
    }

    async uploadEditorImage(file) {
        const formData = new FormData();
        formData.append('image', file);
        const response = await window.adminPanel.fetchWithRetry('/api/posts/content-image', {
            method: 'POST',
            body: formData
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.url) {
            throw new Error(data.message || 'Image upload failed');
        }
        return data.url;
    }

    async insertEditorImage(file) {
        if (!this.quill) return;
        try {
            const imageUrl = await this.uploadEditorImage(file);
            const range = this.quill.getSelection(true);
            const insertAt = range ? range.index : this.quill.getLength();
            this.quill.insertEmbed(insertAt, 'image', imageUrl, 'user');
            this.quill.setSelection(insertAt + 1, 0, 'user');
        } catch (error) {
            console.error('Error inserting editor image:', error);
            this.showError(error.message || 'Failed to insert image');
        }
    }

    ensureEmojiToolbarButton() {
        if (!this.quill) return;
        const toolbar = this.quill.getModule('toolbar')?.container;
        if (!toolbar) return;
        if (toolbar.querySelector('.emoji-toolbar-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ql-formats emoji-toolbar-btn';
        btn.textContent = '😀';
        btn.setAttribute('aria-label', 'Insert emoji');
        btn.addEventListener('click', () => this.insertEmoji(btn));
        toolbar.appendChild(btn);
    }

    insertEmoji(toolbarBtn = null) {
        if (!this.quill) return;
        const insert = (picked) => {
            const range = this.quill.getSelection(true);
            const insertAt = range ? range.index : this.quill.getLength();
            this.quill.insertText(insertAt, picked, 'user');
            this.quill.setSelection(insertAt + picked.length, 0, 'user');
        };

        if (window.openEmojiPicker && toolbarBtn) {
            window.openEmojiPicker(toolbarBtn, insert);
            return;
        }

        const fallback = window.prompt('Enter emoji');
        if (fallback) insert(fallback);
    }
    
    async loadPosts() {
        try {
            
            const params = new URLSearchParams();
            params.append('page', this.currentPage);
            params.append('limit', this.itemsPerPage);
            const term = (this.searchTerm || '').trim();
            if (term) params.append('search', term);
            
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/posts?${params}`);
            
            if (!response.ok) {
                console.error('Posts: API request failed with status:', response.status);
                throw new Error('Failed to load posts');
            }
            
            const data = await response.json();
            this.renderPosts(data.posts);
            
            // Update pagination controls
            if (data.pagination) {
                this.updatePaginationControls(data.pagination);
            }
            
        } catch (error) {
            console.error('Posts: Error loading posts:', error);
            this.showError('Failed to load posts');
            
            // Don't let this error cause a logout
        }
    }
    
    updatePaginationControls(pagination) {
        const startItem = (pagination.currentPage - 1) * this.itemsPerPage + 1;
        const endItem = Math.min(pagination.currentPage * this.itemsPerPage, pagination.totalPosts);
        const infoText = `Showing ${startItem}-${endItem} of ${pagination.totalPosts} posts`;
        document.getElementById('paginationInfo').textContent = infoText;

        const prevBtn = document.getElementById('prevPageBtn');
        const nextBtn = document.getElementById('nextPageBtn');
        if (prevBtn) prevBtn.disabled = !pagination.hasPrev;
        if (nextBtn) nextBtn.disabled = !pagination.hasNext;

        this.generatePageNumbers(pagination);
    }

    generatePageNumbers(pagination) {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        if (!pageNumbersContainer) return;
        
        pageNumbersContainer.innerHTML = '';
        
        const currentPage = pagination.currentPage;
        const totalPages = pagination.totalPages;
        
        // Always show first page
        this.addPageNumber(1, currentPage);
        
        if (totalPages > 7) {
            // Show ellipsis after first page if we're far from the start
            if (currentPage > 4) {
                this.addEllipsis();
            }
            
            // Show pages around current page
            const startPage = Math.max(2, currentPage - 1);
            const endPage = Math.min(totalPages - 1, currentPage + 1);
            
            for (let i = startPage; i <= endPage; i++) {
                if (i !== 1 && i !== totalPages) {
                    this.addPageNumber(i, currentPage);
                }
            }
            
            // Show ellipsis before last page if we're far from the end
            if (currentPage < totalPages - 3) {
                this.addEllipsis();
            }
            
            // Always show last page
            if (totalPages > 1) {
                this.addPageNumber(totalPages, currentPage);
            }
        } else {
            // Show all pages if there are 7 or fewer
            for (let i = 2; i <= totalPages; i++) {
                this.addPageNumber(i, currentPage);
            }
        }
    }
    
    addPageNumber(pageNum, currentPage) {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        if (!pageNumbersContainer) return;
        
        const pageBtn = document.createElement('button');
        pageBtn.className = `page-number ${pageNum === currentPage ? 'active' : ''}`;
        pageBtn.textContent = pageNum;
        pageBtn.addEventListener('click', () => {
            this.currentPage = pageNum;
            this.loadPosts();
        });
        
        pageNumbersContainer.appendChild(pageBtn);
    }
    
    addEllipsis() {
        const pageNumbersContainer = document.getElementById('pageNumbers');
        if (!pageNumbersContainer) return;
        
        const ellipsis = document.createElement('span');
        ellipsis.className = 'page-ellipsis';
        ellipsis.textContent = '...';
        pageNumbersContainer.appendChild(ellipsis);
    }
    
    renderPosts(posts) {
        
        const container = document.getElementById('posts-grid');
        
        if (!container) {
            console.error('Posts: posts-grid container not found!');
            return;
        }
        
        if (!posts || posts.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-file-alt"></i>
                    <h3>No posts found</h3>
                    <p>Create your first post to get started.</p>
                </div>
            `;
            return;
        }
        
        
        container.innerHTML = posts.map(post => {
            const pid = Number(post.id) || 0;
            const rawImg = _normalizePostImageUrl(post.featured_image);
            const safeImg = _postSafeUrl(rawImg, '');
            const imgHTML = safeImg
                ? `<img src="${_postEscAttr(safeImg)}" alt="${_postEscAttr(post.title || '')}" data-fallback-src="/assets/default-post.svg">`
                : `<div class="no-image"><i class="fas fa-image"></i></div>`;
            const statusLabel = _postEscHtml(post.status || '');
            const statusSlug = _postCssToken(post.status);
            const rawExcerpt = post.excerpt || String(post.content || '').substring(0, 150);
            const isPublished = post.status === 'published';
            const commentsLocked = post.comments_locked === true || post.comments_locked === 1 || post.comments_locked === '1';
            return `
            <div class="post-card">
                <div class="post-image">
                    ${imgHTML}
                </div>
                <div class="post-content">
                    <h3>${_postEscHtml(post.title)}</h3>
                    <p class="post-excerpt">${_postEscHtml(rawExcerpt)}...</p>
                    <div class="post-meta">
                        <span class="post-author">By ${_postEscHtml(post.author_username || 'Unknown')}</span>
                        <span class="post-date">${_postEscHtml(new Date(post.published_at || post.created_at).toLocaleDateString())}</span>
                        <span class="post-status status-${statusSlug}">${statusLabel}</span>
                    </div>
                    <div class="post-stats">
                        <span><i class="fas fa-eye"></i> ${Number(post.view_count) || 0}</span>
                        <span><i class="fas fa-comment"></i> ${Number(post.comment_count) || 0}</span>
                        <span><i class="fas fa-heart"></i> ${Number(post.reaction_count) || 0}</span>
                    </div>
                    <div class="post-actions">
                        <button type="button" class="post-action-btn post-action-btn--primary" data-action="admin-call" data-target="adminPosts" data-method="editPost" data-arg-0="${pid}">
                            <i class="fas fa-edit"></i><span>Edit</span>
                        </button>
                        <button type="button" class="post-action-btn ${commentsLocked ? 'post-action-btn--locked' : 'post-action-btn--neutral'}" data-action="admin-call" data-target="adminPosts" data-method="toggleCommentLock" data-arg-0="${pid}" data-arg-1="${commentsLocked ? 'false' : 'true'}" title="${commentsLocked ? 'Unlock comments on this post' : 'Lock comments on this post'}">
                            <i class="fas ${commentsLocked ? 'fa-lock' : 'fa-lock-open'}"></i><span>${commentsLocked ? 'Unlock Comments' : 'Lock Comments'}</span>
                        </button>
                        <button type="button" class="post-action-btn post-action-btn--neutral" data-action="admin-call" data-target="adminPosts" data-method="toggleFeatured" data-arg-0="${pid}" data-arg-1="${post.is_featured ? 'false' : 'true'}">
                            <i class="fas fa-star"></i><span>${post.is_featured ? 'Unfeature' : 'Feature'}</span>
                        </button>
                        <button type="button" class="post-action-btn ${isPublished ? 'post-action-btn--warning' : 'post-action-btn--success'}" data-action="admin-call" data-target="adminPosts" data-method="disablePost" data-arg-0="${pid}" data-arg-1="${isPublished}">
                            <i class="fas fa-${isPublished ? 'ban' : 'check'}"></i><span>${isPublished ? 'Disable' : 'Enable'}</span>
                        </button>
                        <button type="button" class="post-action-btn post-action-btn--danger" data-action="admin-call" data-target="adminPosts" data-method="deletePost" data-arg-0="${pid}">
                            <i class="fas fa-trash"></i><span>Delete</span>
                        </button>
                    </div>
                </div>
            </div>
        `;
        }).join('');
        
        
        // Ensure the posts grid is visible
        container.style.display = 'grid';
        container.style.visibility = 'visible';
        container.style.opacity = '1';
        container.style.minHeight = '200px';
        
        // Ensure the page content area is visible
        const pageContent = container.closest('.page-content');
        if (pageContent) {
            pageContent.style.display = 'block';
            pageContent.style.visibility = 'visible';
            pageContent.style.opacity = '1';
        }
    }
    
    async openPostModal(postId = null) {
        this.currentPostId = postId;
        await this.loadCategories(); // Ensure categories are loaded
        const modal = document.getElementById('postModal');
        const modalTitle = document.getElementById('postModalTitle');
        
        if (modalTitle) {
            modalTitle.textContent = postId ? 'Edit Post' : 'Create New Post';
        }
        
        if (modal) {
            modal.style.display = 'block';
            document.body.style.overflow = 'hidden';
        }
        
        if (postId) {
            this.loadPostData(postId);
        } else {
            this.resetPostForm();
            if (document.getElementById('coauthorSection')) {
                document.getElementById('coauthorSection').style.display = 'none';
            }
            if (document.getElementById('revisionsSection')) {
                document.getElementById('revisionsSection').style.display = 'none';
            }
        }
    }
    
    closePostModal() {
        const modal = document.getElementById('postModal');
        if (modal) {
            modal.style.display = 'none';
            document.body.style.overflow = 'auto';
        }
        this.resetPostForm();
    }
    
    resetPostForm() {
        const form = document.getElementById('postForm');
        if (form) {
            form.reset();
        }
        const categorySelect = document.getElementById('postCategory');
        if (categorySelect) categorySelect.dispatchEvent(new Event('categories:refresh'));
        
        if (this.quill) {
            this.quill.setContents([]);
        }
        
        const imagePreview = document.getElementById('imagePreview');
        if (imagePreview) {
            imagePreview.innerHTML = '<i class="fas fa-image icon-upload-hint"></i><span>No image selected</span>';
        }
        
        this.removeImageFlag = false; // Reset the remove image flag
        this.updateExcerptCount();
        this.toggleCategoryOther();
        this.toggleScheduledRow();
        const commentsLockedSelect = document.getElementById('postCommentsLocked');
        if (commentsLockedSelect) {
            commentsLockedSelect.value = 'false';
        }
        this._currentPostDetails = null;
    }
    
    async loadPostData(postId) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/posts/${postId}`);
            
            if (!response.ok) {
                throw new Error('Failed to load post data');
            }
            
            const data = await response.json();
            this._currentPostDetails = data.post;
            this.populatePostForm(data.post);
            
            // Initialize co-author manager
            if (window.initCoAuthorManager) {
                const userCache = JSON.parse(localStorage.getItem('authUserCache') || '{}');
                const currentUserId = userCache.id;
                const manager = window.initCoAuthorManager('coauthorSection', 'coauthorList', 'newCoauthorUsername');
                
                // Admins should ALWAYS see the co-author section in the admin panel
                manager.init(postId, currentUserId, data.post.author_id, true);
                
                // If not author AND not admin (redundant check since this IS admin panel, but good for safety), disable status changes
                if (data.post.author_id && parseInt(currentUserId) !== parseInt(data.post.author_id)) {
                    // Check if current user is admin via roles/permissions (usually handled by auth.js)
                    const isSuperAdmin = window.authManager && window.authManager.currentUser && window.authManager.currentUser.is_admin;
                    
                    if (!isSuperAdmin) {
                        const statusSelect = document.getElementById('postStatus');
                        if (statusSelect) statusSelect.disabled = true;
                    }
                } else if (document.getElementById('postStatus')) {
                    document.getElementById('postStatus').disabled = false;
                }
            }

            const revisionsSection = document.getElementById('revisionsSection');
            const revisionsList = document.getElementById('revisionsList');
            if (revisionsSection) revisionsSection.style.display = 'block';
            if (window.PostRevisionsUI && revisionsList) {
                window.PostRevisionsUI.loadInto(revisionsList, postId, {
                    fetchFn: (url, opts) => window.adminPanel.fetchWithRetry(url, opts),
                    onRestore: async (post) => {
                        if (!post) return;
                        this._currentPostDetails = { ...(this._currentPostDetails || {}), ...post };
                        this.populatePostForm({
                            ...post,
                            content: post.content_raw || post.content,
                        });
                    },
                });
            }
        } catch (error) {
            console.error('Error loading post data:', error);
            this.showError('Failed to load post data');
        }
    }

    toggleCategoryOther() {
        const categorySelect = document.getElementById('postCategory');
        const otherInput = document.getElementById('postCategoryOther');
        if (!categorySelect || !otherInput) return;
        const isOther = Array.from(categorySelect.options).some(opt => opt.selected && opt.value === 'Other');
        if (isOther) {
            otherInput.style.display = 'block';
            otherInput.setAttribute('required', 'required');
            otherInput.focus();
        } else {
            otherInput.style.display = 'none';
            otherInput.removeAttribute('required');
        }
    }
    
    toggleScheduledRow() {
        const statusSelect = document.getElementById('postStatus');
        const group = document.getElementById('scheduledDateGroup');
        if (!statusSelect || !group) return;
        const isScheduled = statusSelect.value === 'scheduled';
        if (isScheduled) {
            group.style.display = 'block';
        } else {
            group.style.display = 'none';
        }
    }

    getCategoryValue() {
        const categorySelect = document.getElementById('postCategory');
        if (!categorySelect) return '';
        const selectedValues = Array.from(categorySelect.options)
            .filter(opt => opt.selected && opt.value && opt.value !== 'Other')
            .map(opt => opt.value.trim());
        const isOtherSelected = Array.from(categorySelect.options).some(opt => opt.selected && opt.value === 'Other');
        if (isOtherSelected) {
            const otherInput = document.getElementById('postCategoryOther');
            const otherVal = otherInput ? otherInput.value.trim() : '';
            if (otherVal) {
                selectedValues.push(otherVal);
            }
        }
        return selectedValues.join(',');
    }

    async openPostOverlay(mode) {
        if (!window.PostPreview) {
            this.showError('Preview is unavailable right now.');
            return;
        }
        window.PostPreview.openFromDom(null, this, mode);
    }

    async openLivePreview() {
        return this.openPostOverlay('preview');
    }

    async loadCategories() {
        try {
            let response = await window.adminPanel.fetchWithRetry('/api/posts/categories/editor');
            if (!response.ok) {
                response = await window.adminPanel.fetchWithRetry('/api/admin/categories');
            }
            if (!response.ok) throw new Error('Failed to load categories');

            const data = await response.json();
            const categoryNames = Array.from(
                new Set(
                    (data.categories || [])
                        .map(cat => cat.name || cat.category || (typeof cat === 'string' ? cat : ''))
                        .filter(Boolean)
                )
            );
            const categorySelect = document.getElementById('postCategory');
            if (categorySelect) {
                const defaultValue = categorySelect.options[0]?.value || '';
                const defaultText = categorySelect.options[0]?.text || 'Select Category';
                categorySelect.innerHTML = `<option value="${_postEscAttr(defaultValue)}">${_postEscHtml(defaultText)}</option>`;
                
                categoryNames.forEach(name => {
                    if (name !== 'Other') {
                        const option = document.createElement('option');
                        option.value = name;
                        option.textContent = name;
                        categorySelect.appendChild(option);
                    }
                });

                const otherOpt = document.createElement('option');
                otherOpt.value = 'Other';
                otherOpt.textContent = 'Other (Custom)';
                categorySelect.appendChild(otherOpt);
                categorySelect.dispatchEvent(new Event('categories:refresh'));
            }
        } catch (error) {
            console.error('Error loading categories:', error);
        }
    }
    
    populatePostForm(post) {
        // Populate form fields
        const titleInput = document.getElementById('postTitle');
        const excerptTextarea = document.getElementById('postExcerpt');
        const categorySelect = document.getElementById('postCategory');
        const statusSelect = document.getElementById('postStatus');
        const tagsInput = document.getElementById('postTags');
        const publishedAtInput = document.getElementById('postPublishedAt');
        
        if (titleInput) titleInput.value = post.title || '';
        if (excerptTextarea) excerptTextarea.value = post.excerpt || '';
        if (categorySelect) {
            const targetCategory = post.category || '';
            const selectedCategories = targetCategory.split(',').map(s => s.trim()).filter(Boolean);
            
            selectedCategories.forEach(cat => {
                const hasOption = Array.from(categorySelect.options).some(opt => opt.value === cat);
                if (cat && !hasOption && cat !== 'Other') {
                    const option = document.createElement('option');
                    option.value = cat;
                    option.textContent = cat;
                    const otherOpt = Array.from(categorySelect.options).find(opt => opt.value === 'Other');
                    if (otherOpt) {
                        categorySelect.insertBefore(option, otherOpt);
                    } else {
                        categorySelect.appendChild(option);
                    }
                }
            });

            Array.from(categorySelect.options).forEach(opt => {
                opt.selected = selectedCategories.includes(opt.value);
            });
            categorySelect.dispatchEvent(new Event('categories:refresh'));
            this.toggleCategoryOther();
        }
        if (statusSelect) {
            statusSelect.value = post.status || 'draft';
            this.toggleScheduledRow();
        }
        if (publishedAtInput && post.published_at) {
            const d = new Date(post.published_at);
            const pad = n => String(n).padStart(2, '0');
            publishedAtInput.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        } else if (publishedAtInput) {
            publishedAtInput.value = '';
        }

        const commentsLockedSelect = document.getElementById('postCommentsLocked');
        if (commentsLockedSelect) {
            commentsLockedSelect.value = post.comments_locked ? 'true' : 'false';
        }

        if (tagsInput) {
            if (Array.isArray(post.tags)) {
                tagsInput.value = post.tags.join(', ');
            } else if (typeof post.tags === 'string') {
                try {
                    const parsed = JSON.parse(post.tags);
                    if (Array.isArray(parsed)) {
                        tagsInput.value = parsed.join(', ');
                    } else {
                        tagsInput.value = post.tags;
                    }
                } catch (_) {
                    tagsInput.value = post.tags;
                }
            } else {
                tagsInput.value = '';
            }
        }
        
        // Handle featured image
        const imagePreview = document.getElementById('imagePreview');
        if (imagePreview && post.featured_image) {
            const rawUrl = _normalizePostImageUrl(post.featured_image);
            const imageUrl = _postSafeUrl(rawUrl, '');
            imagePreview.innerHTML = `
                <img src="${_postEscAttr(imageUrl)}" alt="Featured image" class="featured-preview-img">
                <button type="button" data-action="admin-call" data-target="adminPosts" data-method="removeImage" class="btn btn-sm btn-outline m-t-10">Remove Image</button>
            `;
            this.removeImageFlag = false; // Reset flag when loading existing image
        } else if (imagePreview) {
            imagePreview.innerHTML = '<i class="fas fa-image icon-upload-hint"></i><span>No image selected</span>';
            this.removeImageFlag = false;
        }
        
        // Populate Quill editor
        if (this.quill && post.content) {
            this.loadContentSafely(post.content);
        }
        
        // Update excerpt count
        this.updateExcerptCount();
    }
    
    loadContentSafely(content) {
        try {
            // Try to parse as JSON first (for Quill delta format)
            const parsedContent = JSON.parse(content);
            if (parsedContent && Array.isArray(parsedContent.ops)) {
                const delta = window.QuillDivider
                    ? window.QuillDivider.normalizeDelta(parsedContent)
                    : parsedContent;
                this.quill.setContents(delta);
                return;
            }
            // Double-encoded JSON string
            if (typeof parsedContent === 'string') {
                return this.loadContentSafely(parsedContent);
            }
        } catch (e) {
            // not JSON — fall through to HTML/plain
        }

        try {
            const cleanContent = String(content || '')
                .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
                .replace(/[\u2000-\u206F]/g, ' ')
                .replace(/<script[\s\S]*?<\/script>/gi, '')
                .trim();

            const tempDiv = document.createElement('div');
            tempDiv.innerHTML = cleanContent;
            const textContent = tempDiv.textContent || tempDiv.innerText || '';
            const hasHtmlElements = /<([a-z][\w:-]*)\b[^>]*>/i.test(cleanContent);

            if (hasHtmlElements) {
                this.quill.clipboard.dangerouslyPasteHTML(cleanContent);
            } else if (textContent) {
                this.quill.setText(textContent);
            } else {
                this.quill.setText('');
            }
        } catch (htmlError) {
            console.warn('Posts: Failed to load content safely, using plain text fallback:', htmlError);
            const plainText = String(content || '').replace(/<[^>]*>/g, '').replace(/&[^;]+;/g, '');
            this.quill.setText(plainText);
        }
    }
    
    updateExcerptCount() {
        const excerptTextarea = document.getElementById('postExcerpt');
        const countElement = document.getElementById('excerptCount');
        
        if (excerptTextarea && countElement) {
            const count = excerptTextarea.value.length;
            countElement.textContent = count;
        }
    }
    
    handleImagePreview(event) {
        const file = event.target.files[0];
        const preview = document.getElementById('imagePreview');
        
        if (file && preview) {
            const reader = new FileReader();
            reader.onload = (e) => {
                const result = e.target && e.target.result;
                // Only render if FileReader produced a clean data: image URL.
                preview.textContent = '';
                if (typeof result === 'string' && /^data:image\/[a-z0-9+.\-]+;base64,/i.test(result)) {
                    const img = document.createElement('img');
                    img.src = result;
                    img.alt = 'Preview';
                    img.style.maxWidth = '100%';
                    img.style.maxHeight = '200px';
                    preview.appendChild(img);

                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'btn btn-sm btn-outline';
                    btn.style.marginTop = '10px';
                    btn.textContent = 'Remove Image';
                    btn.addEventListener('click', () => this.removeImage());
                    preview.appendChild(btn);
                }
            };
            reader.readAsDataURL(file);
            this.removeImageFlag = false;
        }
    }
    
    removeImage() {
        const imagePreview = document.getElementById('imagePreview');
        const imageInput = document.getElementById('postImage');
        
        if (imagePreview) {
            imagePreview.innerHTML = '<i class="fas fa-image"></i>';
        }
        
        if (imageInput) {
            imageInput.value = ''; // Clear the file input
        }
        
        this.removeImageFlag = true; // Set flag to indicate image should be removed
    }
    
    async handlePostSubmit(event) {
        event.preventDefault();
        
        const formData = new FormData();
        const form = event.target;
        const fieldValue = (name, fallbackId = null) => {
            const fromNamed = form && form.elements ? form.elements.namedItem(name) : null;
            if (fromNamed && typeof fromNamed.value !== 'undefined') return fromNamed.value;
            if (fallbackId) {
                const el = document.getElementById(fallbackId);
                if (el && typeof el.value !== 'undefined') return el.value;
            }
            return '';
        };
        
        // Add form fields
        formData.append('title', fieldValue('title', 'postTitle'));
        formData.append('excerpt', fieldValue('excerpt', 'postExcerpt'));
        formData.append('category', this.getCategoryValue());
        
        const status = fieldValue('status', 'postStatus');
        formData.append('status', status);
        
        if (status === 'scheduled') {
            const pubDate = fieldValue('published_at', 'postPublishedAt');
            if (pubDate) {
                formData.append('published_at', pubDate);
            }
        }
        
        const tagsRaw = fieldValue('tags', 'postTags');
        const tags = tagsRaw.split(',').map(t => t.trim()).filter(t => t.length > 0);
        formData.append('tags', JSON.stringify(tags));
        
        // Add Quill content
        if (this.quill) {
            const quillContent = JSON.stringify(this.quill.getContents());
            formData.append('content', quillContent);
        }
        
        // Add image if selected
        const imageInput = (form && form.elements ? form.elements.namedItem('image') : null) || document.getElementById('postImage');
        if (imageInput && imageInput.files && imageInput.files[0]) {
            formData.append('image', imageInput.files[0]);
        }
        
        // Add remove image flag if image should be removed
        if (this.removeImageFlag) {
            formData.append('removeImage', 'true');
        }
        
        try {
            const url = this.currentPostId ? `/api/posts/${this.currentPostId}` : '/api/posts';
            const method = this.currentPostId ? 'PUT' : 'POST';
            
            const response = await window.adminPanel.fetchWithRetry(url, {
                method: method,
                body: formData
            });
            
            if (!response.ok) {
                const errorData = await response.json().catch(() => ({ message: 'Unknown error' }));
                console.error('Post submit error:', errorData);
                throw new Error(formatPostSaveError(errorData, 'Failed to save post'));
            }
            
            const resData = await response.json();
            const targetPostId = this.currentPostId || resData.postId;
            
            // Check if comments locked state changed/needs setting
            const commentsLockedVal = fieldValue('comments_locked', 'postCommentsLocked') === 'true';
            const wasCommentsLocked = !!(this.currentPostId && this._currentPostDetails && this._currentPostDetails.comments_locked);
            if (commentsLockedVal !== wasCommentsLocked) {
                const lockResponse = await window.adminPanel.fetchWithRetry(`/api/admin/posts/${targetPostId}/lock-comments`, {
                    method: 'PATCH',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ locked: commentsLockedVal })
                });
                if (!lockResponse.ok) {
                    const lockData = await lockResponse.json().catch(() => ({}));
                    throw new Error(formatPostSaveError(lockData, 'Failed to update post comment lock state'));
                }
            }
            
            if (!this.currentPostId && resData.postId) {
                this.currentPostId = resData.postId;
                const modalTitle = document.getElementById('postModalTitle');
                if (modalTitle) modalTitle.textContent = 'Edit Post';
                
                // Show co-author manager immediately
                if (window.initCoAuthorManager) {
                    const userCache = JSON.parse(localStorage.getItem('authUserCache') || '{}');
                    const currentUserId = userCache.id;
                    const manager = window.initCoAuthorManager('coauthorSection', 'coauthorList', 'newCoauthorUsername');
                    manager.init(resData.postId, currentUserId, currentUserId, true);
                }
                const revisionsSection = document.getElementById('revisionsSection');
                const revisionsList = document.getElementById('revisionsList');
                if (revisionsSection) revisionsSection.style.display = 'block';
                if (window.PostRevisionsUI && revisionsList) {
                    window.PostRevisionsUI.loadInto(revisionsList, resData.postId, {
                        fetchFn: (url, opts) => window.adminPanel.fetchWithRetry(url, opts),
                        onRestore: async (post) => {
                            if (!post) return;
                            this._currentPostDetails = { ...(this._currentPostDetails || {}), ...post };
                            this.populatePostForm({
                                ...post,
                                content: post.content_raw || post.content,
                            });
                        },
                    });
                }
                
                this.loadPosts(); // Reload posts list
                if (window.toast) window.toast.success('Post created! You can now manage co-authors.');
            } else {
                this.closePostModal();
                this.loadPosts(); // Reload posts list
                if (window.toast) window.toast.success('Post saved successfully!');
            }
            
        } catch (error) {
            console.error('Error saving post:', error);
            this.showError(error.message || 'Failed to save post');
        }
    }
    
    async editPost(postId) {
        this.openPostModal(postId);
    }
    
    async deletePost(postId) {
        // Use custom confirmation dialog
        const confirmed = await window.toast.confirm(
            'Are you sure you want to delete this post? This action cannot be undone.',
            null,
            null
        );
        
        if (!confirmed) {
            return;
        }
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/posts/${postId}`, {
                method: 'DELETE'
            });
            
            if (!response.ok) {
                throw new Error('Failed to delete post');
            }

            // Show success message
            window.toast.alert('Post deleted successfully', { title: 'Post deleted' });

            this.loadPosts(); // Reload posts list
            
        } catch (error) {
            console.error('Error deleting post:', error);
            if (window.toast) {
                window.toast.error('Failed to delete post');
            } else {
                this.showError('Failed to delete post');
            }
        }
    }

    async toggleCommentLock(postId, nextState) {
        const actionText = nextState ? 'lock' : 'unlock';
        const confirmed = await window.toast.confirm(`Are you sure you want to ${actionText} comments on this post?`, {
            title: `${nextState ? 'Lock' : 'Unlock'} Comments`,
            confirmText: nextState ? 'Lock' : 'Unlock',
            confirmDanger: nextState
        });
        if (!confirmed) return;

        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/posts/${postId}/lock-comments`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ locked: nextState })
            });

            const data = await response.json();
            if (response.ok) {
                if (window.toast) window.toast.success(data.message);
                this.loadPosts(); // Reload posts
            } else {
                if (window.toast) window.toast.error(data.message || 'Failed to toggle lock state');
            }
        } catch (error) {
            console.error('Toggle post comment lock failed:', error);
            this.showError('Server error');
        }
    }

    async addCoauthor() {
        if (window.coAuthorManager) {
            await window.coAuthorManager.addCoauthor();
        }
    }
    
    async disablePost(postId, isCurrentlyPublished) {
        const disabled = isCurrentlyPublished;
        
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/posts/${postId}/disable`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ disabled })
            });
            
            if (!response.ok) {
                throw new Error('Failed to disable post');
            }
            
            if (window.toast) {
                window.toast.success(`Post ${disabled ? 'disabled' : 'enabled'} successfully`);
            }
            
            this.loadPosts(); // Reload posts list
            
        } catch (error) {
            console.error('Error disabling post:', error);
            if (window.toast) {
                window.toast.error('Failed to disable post');
            } else {
                this.showError('Failed to disable post');
            }
        }
    }

    async toggleFeatured(postId, featured) {
        try {
            const response = await window.adminPanel.fetchWithRetry(`/api/admin/posts/${postId}/featured`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ featured })
            });
            if (!response.ok) throw new Error('Failed to update featured state');
            if (window.toast) {
                window.toast.success(featured ? 'Post marked as featured' : 'Post removed from featured');
            }
            this.loadPosts();
        } catch (error) {
            console.error('Error toggling featured state:', error);
            this.showError('Failed to update featured state');
        }
    }
    
    showError(message) {
        if (window.toast) {
            window.toast.error(message);
        } else {
            console.error('Admin Error:', message);
        }
    }
}

// Initialize posts when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    
    // Wait for admin panel to be initialized
    const initPosts = () => {
        if (window.adminPanel && window.adminPanel.isReady) {
            window.adminPosts = new AdminPosts();
        } else {
            setTimeout(initPosts, 100);
        }
    };
    
    // Only initialize if we're on the posts page
    if (window.location.pathname.includes('posts')) {
        setTimeout(initPosts, 500);
    }
});
