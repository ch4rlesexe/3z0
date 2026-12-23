function formatPostSaveError(data, fallback = 'Could not save post.') {
    if (!data || typeof data !== 'object') return fallback;
    if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
    if (Array.isArray(data.errors) && data.errors.length) {
        const parts = data.errors
            .map((e) => (e && (e.msg || e.message)) || '')
            .map((s) => String(s).trim())
            .filter(Boolean);
        if (parts.length) return [...new Set(parts)].join(' ');
    }
    if (typeof data.error === 'string' && data.error.trim()) return data.error.trim();
    return fallback;
}

class ContributorPanel {
    constructor() {
        this.postsListEl = document.getElementById('contributor-posts-list');
        this.statsEl = document.getElementById('contributor-stats');
        this.permissionWarningEl = document.getElementById('contributor-permission-warning');
        this.panelContentEl = document.getElementById('contributor-panel-content');
        this.formEl = document.getElementById('contributor-post-form');
        this.postIdInput = document.getElementById('postId');
        this.titleInput = document.getElementById('postTitle');
        this.categoryInput = document.getElementById('postCategory');
        this.excerptInput = document.getElementById('postExcerpt');
        this.excerptCountEl = document.getElementById('excerptCount');
        this.statusSelect = document.getElementById('postStatus');
        this.scheduledDateGroup = document.getElementById('scheduledDateGroup');
        this.publishedAtInput = document.getElementById('postPublishedAt');
        this.tagsInput = document.getElementById('postTags');
        this.contentInput = document.getElementById('postContent');
        this.featuredImageInput = document.getElementById('postFeaturedImage');
        this.featuredImagePreview = document.getElementById('featuredImagePreview');
        this.removeFeaturedImageBtn = document.getElementById('removeFeaturedImageBtn');
        this.editorTitleEl = document.getElementById('editor-title');
        this.editorSubtitleEl = document.getElementById('editor-subtitle');
        this.saveDraftBtn = document.getElementById('saveDraftBtn');
        this.publishPostBtn = document.getElementById('publishPostBtn');
        this.previewPostBtn = document.getElementById('previewPostBtn');
        this.resetFormBtn = document.getElementById('resetFormBtn');
        this.grammarCheckBtn = document.getElementById('grammarCheckBtn');
        this.grammarResultsEl = document.getElementById('grammarResults');

        this.removeImageFlag = false;
        this.quillEditor = null;
        this.quillReadyPromise = null;
        this.grammarChecker = null;
        this.postsCacheTtlMs = 60 * 1000;
        this.canPublish = false;

        this.init();
    }

    async init() {
        if (!window.authManager) {
            window.location.href = '/login?redirect=' + encodeURIComponent(window.location.pathname);
            return;
        }

        // Cookie sessions may not have a localStorage cache yet — confirm via /api/auth/me first.
        if (!window.authManager.isAuthenticated()) {
            try {
                if (typeof window.authManager.loadCurrentUser === 'function') {
                    await window.authManager.loadCurrentUser();
                }
            } catch (_) { /* fall through to login */ }
        }
        if (!window.authManager.isAuthenticated()) {
            window.location.href = '/login?redirect=' + encodeURIComponent(window.location.pathname);
            return;
        }

        // Start independent data fetches immediately to reduce time-to-content.
        const permissionPromise = this.checkContributorPermissions();
        const categoriesPromise = this.loadCategories();
        const ownPostsPromise = this.loadOwnPosts();

        this.initQuillAsync();
        this.attachEventListeners();
        this.attachPostsListDelegation();

        // Show panel immediately while permission check runs in the background.
        // Backend endpoints still enforce permissions, so this only improves perceived loading.
        if (this.permissionWarningEl) {
            this.permissionWarningEl.classList.add('d-none');
        }
        if (this.panelContentEl) {
            this.panelContentEl.classList.remove('is-hidden');
        }

        // Hide publish controls until permissions are confirmed from the server.
        this.applyPublishPermissions();

        const canContribute = await permissionPromise;
        if (!canContribute) {
            if (this.permissionWarningEl) {
                this.permissionWarningEl.classList.remove('d-none');
                this.permissionWarningEl.classList.add('d-flex');
            }
            if (this.panelContentEl) {
                this.panelContentEl.classList.add('is-hidden');
            }
            return;
        }
        this.applyPublishPermissions();
        void Promise.allSettled([categoriesPromise, ownPostsPromise]);
        this.initCoauthorSection();
    }

    initCoauthorSection(postId = null, authorId = null) {
        if (!window.initCoAuthorManager) return;
        const userCache = JSON.parse(localStorage.getItem('authUserCache') || '{}');
        const userId = userCache.id || (window.authManager && window.authManager.currentUser && window.authManager.currentUser.id);
        if (!userId) return;
        const isAdmin = userCache.is_admin || (window.authManager && window.authManager.currentUser && window.authManager.currentUser.is_admin);
        const manager = window.initCoAuthorManager('coauthorSection', 'coauthorList', 'newCoauthorUsername');
        const resolvedPostId = postId || (this.postIdInput && this.postIdInput.value) || null;
        const resolvedAuthorId = authorId || userId;
        manager.init(resolvedPostId, userId, resolvedAuthorId, isAdmin);
    }

    attachPostsListDelegation() {
        if (!this.postsListEl) return;
        this.postsListEl.addEventListener('click', (e) => {
            const btn = e.target.closest('button[data-action="edit"]');
            if (!btn) return;
            e.preventDefault();
            const id = btn.getAttribute('data-id');
            if (id) this.loadPostForEdit(id);
        });
    }

    async loadCategories() {
        try {
            let response = await fetch('/api/posts/categories/editor', {
                credentials: 'same-origin'
            });

            if (!response.ok) {
                response = await fetch('/api/posts/categories/list', {
                    credentials: 'same-origin'
                });
            }
            if (!response.ok) return;

            const data = await response.json();
            const categories = (data.categories || [])
                .map(c => c.name || c.category || (typeof c === 'string' ? c : ''))
                .filter(Boolean);
            const uniqueCategories = Array.from(new Set(categories));

            if (this.categoryInput) {
                this.categoryInput.innerHTML = '<option value="">Select Category</option>';
                uniqueCategories.forEach(name => {
                    const opt = document.createElement('option');
                    opt.value = name;
                    opt.textContent = name;
                    this.categoryInput.appendChild(opt);
                });
                const otherOpt = document.createElement('option');
                otherOpt.value = 'Other';
                otherOpt.textContent = 'Other (Custom)';
                this.categoryInput.appendChild(otherOpt);
                // Notify the searchable category widget that options changed.
                this.categoryInput.dispatchEvent(new Event('categories:refresh'));
            }
        } catch (err) {
            console.error('Failed to load categories', err);
        }
    }

    async ensureQuillLoaded() {
        if (window.Quill) return;

        if (!ContributorPanel._quillLoaderPromise) {
            ContributorPanel._quillLoaderPromise = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = 'https://cdn.quilljs.com/1.3.6/quill.min.js';
                script.async = true;
                script.onload = () => resolve();
                script.onerror = () => reject(new Error('Failed to load Quill editor script'));
                document.head.appendChild(script);
            });
        }

        await ContributorPanel._quillLoaderPromise;
    }

    initQuill() {
        if (!this.contentInput || this.quillEditor || !window.Quill) return;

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
        this.quillEditor = new Quill('#postContent', {
            theme: 'snow',
            modules: {
                toolbar: toolbarConfig
            }
        });
        if (window.QuillDivider) {
            window.QuillDivider.installExtendedToolbar(this.quillEditor);
        }
        const toolbar = this.quillEditor.getModule('toolbar');
        if (toolbar) {
            toolbar.addHandler('image', () => this.handleQuillImageUpload());
        }
        this.ensureEmojiToolbarButton();
        this.installPasteScrollGuard();
        this.initGrammarChecker();
    }

    /**
     * Quill paste/drop often scrolls the window to the top (especially with
     * large HTML clips). Lock + restore window scroll around the paste.
     */
    installPasteScrollGuard() {
        if (!this.quillEditor || this._pasteScrollGuardInstalled) return;
        this._pasteScrollGuardInstalled = true;

        let lockedY = null;
        let unlockTimer = null;

        const pin = () => {
            if (lockedY == null) return;
            window.scrollTo(0, lockedY);
        };

        const lockScroll = () => {
            lockedY = window.scrollY || window.pageYOffset || 0;
            if (unlockTimer) clearTimeout(unlockTimer);
            // Keep re-pinning briefly while Quill settles layout/selection.
            unlockTimer = setTimeout(() => {
                pin();
                lockedY = null;
                unlockTimer = null;
            }, 120);
            pin();
            requestAnimationFrame(pin);
        };

        const root = this.quillEditor.root;
        root.addEventListener('paste', lockScroll, true);
        root.addEventListener('drop', lockScroll, true);

        this.quillEditor.on('text-change', (_delta, _old, source) => {
            if (source === 'user' && lockedY != null) pin();
        });

        this.quillEditor.on('selection-change', (range) => {
            if (range && lockedY != null) pin();
        });

        window.addEventListener('scroll', () => {
            if (lockedY == null) return;
            // Quill/browser jumped away — snap back during the lock window.
            if (Math.abs((window.scrollY || 0) - lockedY) > 2) pin();
        }, { passive: true });
    }

    initGrammarChecker() {
        if (!window.GrammarChecker || this.grammarChecker) return;
        this.grammarChecker = new window.GrammarChecker({
            quill: this.quillEditor,
            titleInput: this.titleInput,
            excerptInput: this.excerptInput,
            resultsEl: this.grammarResultsEl,
            checkBtn: this.grammarCheckBtn,
        });
        this.grammarChecker.init();
    }

    async handleQuillImageUpload() {
        if (!this.quillEditor) return;
        const picker = document.createElement('input');
        picker.setAttribute('type', 'file');
        picker.setAttribute('accept', 'image/png,image/jpeg,image/jpg,image/webp,image/gif');
        picker.click();

        picker.addEventListener('change', async () => {
            const file = picker.files && picker.files[0];
            if (!file) return;

            try {
                const uploadedUrl = await this.uploadEditorImageFile(file);
                if (!uploadedUrl) throw new Error('Upload response missing URL');

                const range = this.quillEditor.getSelection(true);
                const at = range ? range.index : this.quillEditor.getLength();
                this.quillEditor.insertEmbed(at, 'image', uploadedUrl, 'user');
                this.quillEditor.setSelection(at + 1, 0, 'user');
            } catch (error) {
                console.error('ContributorPanel: image upload failed', error);
                if (window.toast) window.toast.error('Image upload failed. Please try a smaller image.');
            }
        }, { once: true });
    }

    async uploadEditorImageFile(file) {
        const formData = new FormData();
        formData.append('image', file);

        const response = await fetch('/api/posts/content-image', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
            body: formData
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.url) {
            throw new Error(data.message || 'Failed to upload editor image');
        }
        return data.url;
    }

    async replaceInlineBase64ImagesInDelta(delta) {
        if (!delta || !Array.isArray(delta.ops)) return delta;

        const ops = delta.ops;
        for (let i = 0; i < ops.length; i++) {
            const op = ops[i];
            if (!op || !op.insert || !op.insert.image || typeof op.insert.image !== 'string') continue;

            const src = op.insert.image.trim();
            if (!/^data:image\/[a-z0-9+.\-]+;base64,/i.test(src)) continue;

            try {
                const file = this.dataUrlToFile(src, `editor-inline-${Date.now()}-${i}.png`);
                const uploadedUrl = await this.uploadEditorImageFile(file);
                if (uploadedUrl) {
                    op.insert.image = uploadedUrl;
                }
            } catch (error) {
                console.error('ContributorPanel: inline image conversion failed', error);
            }
        }

        return delta;
    }

    dataUrlToFile(dataUrl, filename) {
        const parts = String(dataUrl).split(',');
        const mimePart = parts[0] || '';
        const dataPart = parts[1] || '';
        const mimeMatch = mimePart.match(/data:([^;]+);base64/i);
        const mime = mimeMatch ? mimeMatch[1] : 'image/png';
        const binary = atob(dataPart);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return new File([bytes], filename, { type: mime });
    }

    ensureEmojiToolbarButton() {
        if (!this.quillEditor) return;
        const toolbar = this.quillEditor.getModule('toolbar')?.container;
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
        if (!this.quillEditor) return;
        const insert = (picked) => {
            const range = this.quillEditor.getSelection(true);
            const insertAt = range ? range.index : this.quillEditor.getLength();
            this.quillEditor.insertText(insertAt, picked, 'user');
            this.quillEditor.setSelection(insertAt + picked.length, 0, 'user');
        };

        if (window.openEmojiPicker && toolbarBtn) {
            window.openEmojiPicker(toolbarBtn, insert);
            return;
        }

        const fallback = window.prompt('Enter emoji');
        if (fallback) insert(fallback);
    }

    initQuillAsync() {
        if (!this.contentInput || this.quillEditor) return;

        this.quillReadyPromise = this.ensureQuillLoaded()
            .then(() => this.initQuill())
            .catch((error) => {
                console.error('ContributorPanel: failed to initialize editor', error);
            });
    }

    async checkContributorPermissions() {
        if (window.authManager && typeof window.authManager.checkContributorPermissions === 'function') {
            try {
                const allowed = await window.authManager.checkContributorPermissions();
                if (allowed) {
                    await this.loadAuthorPermissions();
                }
                return allowed;
            } catch (error) {
                console.error('ContributorPanel: delegated permission check failed', error);
            }
        }

        return this.loadAuthorPermissions().then((perms) => !!perms.canCreate);
    }

    async loadAuthorPermissions() {
        try {
            const response = await fetch('/api/posts/author/permissions', {
                credentials: 'same-origin'
            });

            if (!response.ok) {
                this.canPublish = false;
                return { canCreate: false, canPublish: false };
            }

            const data = await response.json().catch(() => ({}));
            this.canPublish = !!data.canPublish;
            return {
                canCreate: !!data.canCreate,
                canPublish: this.canPublish,
            };
        } catch (error) {
            console.error('ContributorPanel: permission check failed', error);
            this.canPublish = false;
            return { canCreate: false, canPublish: false };
        }
    }

    applyPublishPermissions() {
        const canPublish = !!this.canPublish;
        if (this.publishPostBtn) {
            this.publishPostBtn.classList.toggle('d-none', !canPublish);
            this.publishPostBtn.disabled = !canPublish;
        }
        if (this.statusSelect) {
            Array.from(this.statusSelect.options).forEach((opt) => {
                if (opt.value === 'published' || opt.value === 'scheduled') {
                    opt.disabled = !canPublish;
                }
            });
            if (!canPublish && (this.statusSelect.value === 'published' || this.statusSelect.value === 'scheduled')) {
                this.statusSelect.value = 'draft';
            }
        }
        if (!canPublish) {
            this.toggleScheduledRow();
        }
    }

    attachEventListeners() {
        if (this.saveDraftBtn) {
            this.saveDraftBtn.addEventListener('click', () => this.submitPost('draft'));
        }
        if (this.publishPostBtn) {
            this.publishPostBtn.addEventListener('click', () => this.submitPostFromForm());
        }
        if (this.previewPostBtn) {
            this.previewPostBtn.addEventListener('click', () => this.openPostOverlay('preview'));
        }
        const visualEditorBtn = document.getElementById('visualEditorBtn');
        if (visualEditorBtn) {
            visualEditorBtn.addEventListener('click', () => this.openPostOverlay('edit'));
        }
        if (this.resetFormBtn) {
            this.resetFormBtn.addEventListener('click', () => this.resetForm());
        }
        const importPdfBtn = document.getElementById('importPdfBtn');
        const importPdfInput = document.getElementById('importPdfInput');
        if (importPdfBtn && importPdfInput) {
            importPdfBtn.addEventListener('click', () => importPdfInput.click());
            importPdfInput.addEventListener('change', (e) => this.handlePdfImport(e));
        }
        const reimportPdfBtn = document.getElementById('reimportPdfBtn');
        const reimportPdfInput = document.getElementById('reimportPdfInput');
        if (reimportPdfBtn && reimportPdfInput) {
            reimportPdfBtn.addEventListener('click', () => reimportPdfInput.click());
            reimportPdfInput.addEventListener('change', (e) => this.handlePdfReimport(e));
        }
        if (this.statusSelect) {
            this.statusSelect.addEventListener('change', () => this.toggleScheduledRow());
        }
        if (this.excerptInput && this.excerptCountEl) {
            this.excerptInput.addEventListener('input', () => this.updateExcerptCount());
        }
        if (this.featuredImageInput) {
            this.featuredImageInput.addEventListener('change', (e) => this.handleFeaturedImageChange(e));
        }
        if (this.removeFeaturedImageBtn) {
            this.removeFeaturedImageBtn.addEventListener('click', () => this.removeFeaturedImage());
        }
        if (this.categoryInput) {
            this.categoryInput.addEventListener('change', () => this.toggleCategoryOther());
        }
    }

    toggleCategoryOther() {
        const otherInput = document.getElementById('postCategoryOther');
        if (!otherInput) return;
        const isOther = this.categoryInput && Array.from(this.categoryInput.options).some(opt => opt.selected && opt.value === 'Other');
        if (isOther) {
            otherInput.classList.remove('d-none');
            otherInput.classList.add('d-block');
        } else {
            otherInput.classList.add('d-none');
            otherInput.classList.remove('d-block');
        }
        if (isOther) {
            otherInput.setAttribute('required', 'required');
            otherInput.focus();
        } else {
            otherInput.removeAttribute('required');
        }
    }

    toggleScheduledRow() {
        const group = this.scheduledDateGroup;
        if (!group) return;
        const isScheduled = this.statusSelect && this.statusSelect.value === 'scheduled';
        if (isScheduled) {
            group.classList.remove('d-none');
            group.classList.add('d-block');
        } else {
            group.classList.add('d-none');
            group.classList.remove('d-block');
        }
        if (this.publishPostBtn) {
            this.publishPostBtn.innerHTML = isScheduled
                ? '<i class="fas fa-calendar-check"></i> Schedule'
                : '<i class="fas fa-upload"></i> Publish';
        }
    }

    updateExcerptCount() {
        if (!this.excerptInput || !this.excerptCountEl) return;
        const len = this.excerptInput.value.length;
        this.excerptCountEl.textContent = len;
        const small = this.excerptCountEl.closest('small');
        if (small) {
            small.classList.remove('excerpt-near-limit', 'excerpt-over');
            if (len > 300) small.classList.add('excerpt-over');
            else if (len > 270) small.classList.add('excerpt-near-limit');
        }
    }

    handleFeaturedImageChange(event) {
        const file = event.target && event.target.files[0];
        const preview = this.featuredImagePreview;
        const removeBtn = this.removeFeaturedImageBtn;
        if (!preview) return;
        this.removeImageFlag = false;
        if (file) {
            const reader = new FileReader();
            reader.onload = (e) => {
                // Build the <img> via DOM APIs so the data: URL and any odd metadata
                // can never break out of the attribute or inject markup.
                preview.textContent = '';
                const img = document.createElement('img');
                const result = e.target && e.target.result;
                // Only accept data:image/... URLs produced by FileReader.readAsDataURL on images.
                if (typeof result === 'string' && /^data:image\/[a-z0-9+.\-]+;base64,/i.test(result)) {
                    img.src = result;
                }
                img.alt = 'Preview';
                preview.appendChild(img);
                preview.classList.add('has-image');
                if (removeBtn) {
                    removeBtn.classList.remove('d-none');
                    removeBtn.classList.add('d-inline-flex');
                }
            };
            reader.readAsDataURL(file);
        } else {
            preview.innerHTML = '<i class="fas fa-image"></i><span>No image selected</span>';
            preview.classList.remove('has-image');
            if (removeBtn) {
                removeBtn.classList.add('d-none');
                removeBtn.classList.remove('d-inline-flex');
            }
        }
    }

    removeFeaturedImage() {
        this.removeImageFlag = true;
        if (this.featuredImageInput) this.featuredImageInput.value = '';
        if (this.featuredImagePreview) {
            this.featuredImagePreview.innerHTML = '<i class="fas fa-image"></i><span>No image selected</span>';
            this.featuredImagePreview.classList.remove('has-image');
        }
        if (this.removeFeaturedImageBtn) {
            this.removeFeaturedImageBtn.classList.add('d-none');
            this.removeFeaturedImageBtn.classList.remove('d-inline-flex');
        }
    }

    setFeaturedImagePreview(url) {
        const preview = this.featuredImagePreview;
        const removeBtn = this.removeFeaturedImageBtn;
        if (!preview) return;
        if (url && typeof url === 'string') {
            // Accept only same-origin/uploads paths or absolute http(s) URLs; reject
            // anything that could become javascript:, data:, etc.
            let src = '';
            if (/^https?:\/\//i.test(url)) {
                src = url;
            } else if (url.startsWith('/') && !url.startsWith('//')) {
                src = url;
            } else if (/^[A-Za-z0-9._\-\/]+$/.test(url)) {
                src = `/${url.replace(/^\/+/, '')}`;
            }
            preview.textContent = '';
            if (src) {
                const img = document.createElement('img');
                img.src = src;
                img.alt = 'Featured';
                preview.appendChild(img);
                preview.classList.add('has-image');
                if (removeBtn) {
                    removeBtn.classList.remove('d-none');
                    removeBtn.classList.add('d-inline-flex');
                }
            } else {
                preview.innerHTML = '<i class="fas fa-image"></i><span>No image selected</span>';
                preview.classList.remove('has-image');
                if (removeBtn) {
                    removeBtn.classList.add('d-none');
                    removeBtn.classList.remove('d-inline-flex');
                }
            }
        } else {
            preview.innerHTML = '<i class="fas fa-image"></i><span>No image selected</span>';
            preview.classList.remove('has-image');
            if (removeBtn) {
                removeBtn.classList.add('d-none');
                removeBtn.classList.remove('d-inline-flex');
            }
        }
    }

    async loadOwnPosts() {
        if (!this.postsListEl) return;
        const cachedPosts = this.getCachedPosts();
        if (cachedPosts && cachedPosts.length) {
            this.renderStats(null, cachedPosts);
            this.renderPosts(cachedPosts);
        } else {
            this.postsListEl.innerHTML = '<div class="loading"><i class="fas fa-spinner fa-spin"></i> Loading your posts...</div>';
        }

        try {
            const response = await fetch('/api/posts/author/mine?limit=50&page=1', {
                credentials: 'same-origin',
                headers: {
                    Accept: 'application/json',
                    'X-Requested-With': 'XMLHttpRequest'
                }
            });

            if (!response.ok) {
                this.postsListEl.innerHTML = '<div class="error-text">Failed to load your posts.</div>';
                return;
            }

            const data = await response.json();
            const posts = Array.isArray(data.posts) ? data.posts : [];
            this.cachePosts(posts);
            this.renderStats(data.stats || null, posts);
            this.renderPosts(posts);
        } catch (error) {
            console.error('ContributorPanel: loadOwnPosts failed', error);
            if (!cachedPosts || !cachedPosts.length) {
                this.postsListEl.innerHTML = '<div class="error-text">Error loading your posts.</div>';
            }
        }
    }

    sumPostMetric(posts, key) {
        return (posts || []).reduce((n, p) => n + (Number(p && p[key]) || 0), 0);
    }

    pickStatValue(source, sourceKey, posts, postKey) {
        const fromPosts = this.sumPostMetric(posts, postKey);
        if (!source || typeof source !== 'object') return fromPosts;
        const raw = source[sourceKey];
        const fromApi = Number(raw);
        if (!Number.isFinite(fromApi)) return fromPosts;
        // Prefer API totals (includes co-authored posts). If API is 0 but the
        // loaded page clearly has engagement, fall back to the page sum.
        if (fromApi === 0 && fromPosts > 0) return fromPosts;
        return fromApi;
    }

    renderStats(stats, posts) {
        // Always re-resolve — chrome/partial reloads can replace the node.
        const root = document.getElementById('contributor-stats') || this.statsEl;
        if (!root) return;
        this.statsEl = root;

        const source = stats && typeof stats === 'object' ? stats : null;
        const views = this.pickStatValue(source, 'views', posts, 'view_count');
        const comments = this.pickStatValue(source, 'comments', posts, 'comment_count');
        const reactions = this.pickStatValue(source, 'reactions', posts, 'reaction_count');
        const fmt = (n) => {
            const v = Number(n);
            if (!Number.isFinite(v)) return '0';
            try { return v.toLocaleString('en-US'); } catch (_) { return String(v); }
        };

        // Build markup fresh so we never leave placeholder dashes on screen.
        root.innerHTML = `
            <p class="writer-stats-heading">Statistics</p>
            <div class="writer-stats">
                <div class="writer-stat">
                    <span class="writer-stat-value" id="stat-views" data-stat="views">${fmt(views)}</span>
                    <span class="writer-stat-label">Views</span>
                </div>
                <div class="writer-stat">
                    <span class="writer-stat-value" id="stat-comments" data-stat="comments">${fmt(comments)}</span>
                    <span class="writer-stat-label">Comments</span>
                </div>
                <div class="writer-stat">
                    <span class="writer-stat-value" id="stat-reactions" data-stat="reactions">${fmt(reactions)}</span>
                    <span class="writer-stat-label">Reactions</span>
                </div>
            </div>
        `;
        root.classList.remove('is-hidden');
        root.hidden = false;
        root.setAttribute('data-stats-ready', '1');
    }

    renderPosts(posts) {
        if (!this.postsListEl) return;

        if (!posts.length) {
            this.postsListEl.innerHTML = '<div class="empty-text">You haven’t written any posts yet. Start by drafting your first article.</div>';
            return;
        }

        const rows = posts.map(post => {
            let created = '';
            try { created = new Date(post.created_at).toLocaleDateString(); } catch (_) { created = ''; }
            const rawStatus = typeof post.status === 'string' ? post.status : 'draft';
            const statusLabel = rawStatus.toUpperCase();
            const statusClass = rawStatus === 'published' ? 'status-pill-success' :
                rawStatus === 'scheduled' ? 'status-pill-info' :
                rawStatus === 'archived' ? 'status-pill-muted' : 'status-pill-default';
            const postId = Number.isFinite(Number(post.id)) ? Number(post.id) : 0;
            const rawSlug = typeof post.slug === 'string' ? post.slug : '';
            const safeSlug = rawSlug.replace(/[^A-Za-z0-9\-_]/g, '').slice(0, 200);
            const viewHref = safeSlug ? `/blogs/${encodeURIComponent(safeSlug)}` : '';
            const views = Number(post.view_count) || 0;
            const comments = Number(post.comment_count) || 0;
            const reactions = Number(post.reaction_count) || 0;

            return `
                <article class="table-row writer-post-card" data-post-id="${postId}">
                    <div class="post-title-cell">
                        <strong>${this.escapeHtml(post.title || '(Untitled)')}</strong>
                        <div class="meta">
                            <span class="status-pill ${statusClass}">${this.escapeHtml(statusLabel)}</span>
                            ${Number(post.is_coauthor) ? '<span class="status-pill status-pill-info">Co-author</span>' : ''}
                            <span>${this.escapeHtml(post.category || 'Uncategorized')}</span>
                            <span>${this.escapeHtml(created)}</span>
                        </div>
                        <div class="writer-post-metrics" aria-label="Post engagement">
                            <span title="Views"><i class="fas fa-eye" aria-hidden="true"></i> ${views}</span>
                            <span title="Comments"><i class="fas fa-comment" aria-hidden="true"></i> ${comments}</span>
                            <span title="Reactions"><i class="fas fa-heart" aria-hidden="true"></i> ${reactions}</span>
                        </div>
                    </div>
                    <div class="table-cell-actions">
                        <button type="button" class="btn btn-sm btn-outline" data-action="edit" data-id="${postId}">
                            <i class="fas fa-edit"></i> Edit
                        </button>
                        ${rawStatus === 'published' && viewHref ? `
                            <a href="${this.escapeHtml(viewHref)}" class="btn btn-sm btn-outline" target="_blank" rel="noopener noreferrer">
                                <i class="fas fa-external-link-alt"></i> View
                            </a>
                        ` : ''}
                    </div>
                </article>
            `;
        }).join('');

        this.postsListEl.innerHTML = rows;
    }

    getPostsCacheKey() {
        const userId = window.authManager && window.authManager.currentUser && window.authManager.currentUser.id
            ? String(window.authManager.currentUser.id)
            : 'me';
        return `contributorPostsCache:${userId}`;
    }

    getCachedPosts() {
        try {
            const raw = sessionStorage.getItem(this.getPostsCacheKey());
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !Array.isArray(parsed.posts) || !parsed.ts) return null;
            if (Date.now() - parsed.ts > this.postsCacheTtlMs) return null;
            return parsed.posts;
        } catch (_) {
            return null;
        }
    }

    cachePosts(posts) {
        try {
            sessionStorage.setItem(this.getPostsCacheKey(), JSON.stringify({
                ts: Date.now(),
                posts: Array.isArray(posts) ? posts : []
            }));
        } catch (_) {}
    }

    async loadPostForEdit(id) {
        if (!id) return;
        try {
            if (!window.authManager.isAuthenticated()) {
                if (window.toast) window.toast.error('Please log in again.');
                return;
            }
            const res = await fetch(`/api/posts/contributor-editor/${id}`, {
                credentials: 'same-origin'
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                const msg = data.message || (res.status === 404 ? 'Post not found.' : res.status === 403 ? 'You can’t edit this post.' : 'Could not load post.');
                if (window.toast) window.toast.error(msg);
                return;
            }
            if (!this.quillEditor && this.quillReadyPromise) {
                await this.quillReadyPromise;
            }
            if (data.post) {
                this.fillFormForEdit(data.post);
            } else {
                if (window.toast) window.toast.error('Invalid response from server.');
            }
        } catch (e) {
            console.error('ContributorPanel: loadPostForEdit failed', e);
            if (window.toast) window.toast.error('Could not load post. Check the console for details.');
        }
    }

    async handlePdfImport(event) {
        const input = event && event.target;
        const file = input && input.files && input.files[0];
        if (!file) return;

        if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
            if (window.toast) window.toast.error('Please choose a PDF file.');
            input.value = '';
            return;
        }

        const maxBytes = 15 * 1024 * 1024;
        if (file.size > maxBytes) {
            if (window.toast) window.toast.error('PDF must be 15MB or smaller.');
            input.value = '';
            return;
        }

        const btn = document.getElementById('importPdfBtn');
        const prevHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Importing…';
        }

        try {
            const formData = new FormData();
            formData.append('pdf', file);
            const category = this.getCategoryValue();
            if (category) formData.append('category', category);

            const response = await fetch('/api/posts/import-pdf', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                body: formData,
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(data.message || 'PDF import failed');
            }

            const imgs = typeof data.imageCount === 'number' ? data.imageCount : 0;
            if (window.toast) {
                window.toast.success(
                    `Imported as draft${imgs ? ` with ${imgs} image${imgs === 1 ? '' : 's'}` : ''}. Review spacing and images before publishing.`
                );
            }

            await this.loadOwnPosts();
            if (data.postId) {
                await this.loadPostForEdit(data.postId);
                if (this.editorTitleEl) this.editorTitleEl.textContent = 'Edit Imported Draft';
                if (this.editorSubtitleEl) {
                    this.editorSubtitleEl.textContent = 'Review the converted content, then save or publish.';
                }
            }
        } catch (err) {
            console.error('Contributor PDF import failed:', err);
            if (window.toast) window.toast.error(err.message || 'PDF import failed');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = prevHtml || '<i class="fas fa-file-pdf"></i> Import PDF';
            }
            if (input) input.value = '';
        }
    }

    updateReimportPdfVisibility(post) {
        const btn = document.getElementById('reimportPdfBtn');
        if (!btn) return;
        const status = post && post.status ? String(post.status) : '';
        const hasId = post && post.id;
        const allowed = hasId && (status === 'draft' || status === 'scheduled');
        btn.hidden = !allowed;
    }

    async handlePdfReimport(event) {
        const input = event && event.target;
        const file = input && input.files && input.files[0];
        if (!file) return;

        const postId = this.postIdInput && this.postIdInput.value;
        if (!postId) {
            if (window.toast) window.toast.error('Save or select a draft before re-importing a PDF.');
            input.value = '';
            return;
        }

        if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
            if (window.toast) window.toast.error('Please choose a PDF file.');
            input.value = '';
            return;
        }

        const maxBytes = 15 * 1024 * 1024;
        if (file.size > maxBytes) {
            if (window.toast) window.toast.error('PDF must be 15MB or smaller.');
            input.value = '';
            return;
        }

        if (!window.confirm('Replace this post’s content with a fresh PDF import? Title and metadata stay unless the PDF provides a new title.')) {
            input.value = '';
            return;
        }

        const btn = document.getElementById('reimportPdfBtn');
        const prevHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Re-importing…';
        }

        try {
            const formData = new FormData();
            formData.append('pdf', file);

            const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/reimport-pdf`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                body: formData,
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(data.message || 'PDF re-import failed');
            }

            const imgs = typeof data.imageCount === 'number' ? data.imageCount : 0;
            if (window.toast) {
                window.toast.success(
                    `Content updated${imgs ? ` with ${imgs} image${imgs === 1 ? '' : 's'}` : ''}. Review spacing before publishing.`
                );
            }

            await this.loadPostForEdit(postId);
        } catch (err) {
            console.error('Contributor PDF re-import failed:', err);
            if (window.toast) window.toast.error(err.message || 'PDF re-import failed');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = prevHtml || '<i class="fas fa-sync-alt"></i> Re-import PDF';
            }
            if (input) input.value = '';
        }
    }

    fillFormForEdit(post) {
        if (!this.formEl) return;
        this.postIdInput.value = post.id;
        this.titleInput.value = post.title || '';
        if (this.categoryInput) {
            const targetCategory = post.category || '';
            const selectedCategories = targetCategory.split(',').map(s => s.trim()).filter(Boolean);
            
            selectedCategories.forEach(cat => {
                const hasOption = Array.from(this.categoryInput.options).some(opt => opt.value === cat);
                if (cat && !hasOption && cat !== 'Other') {
                    const option = document.createElement('option');
                    option.value = cat;
                    option.textContent = cat;
                    const otherOpt = Array.from(this.categoryInput.options).find(opt => opt.value === 'Other');
                    if (otherOpt) {
                        this.categoryInput.insertBefore(option, otherOpt);
                    } else {
                        this.categoryInput.appendChild(option);
                    }
                }
            });

            Array.from(this.categoryInput.options).forEach(opt => {
                opt.selected = selectedCategories.includes(opt.value);
            });
            this.categoryInput.dispatchEvent(new Event('categories:refresh'));
            this.toggleCategoryOther();
        }
        this.excerptInput.value = post.excerpt || '';
        if (this.quillEditor) {
            this.loadContentSafely(post.content || '');
        } else if (this.contentInput && typeof this.contentInput.value !== 'undefined') {
            this.contentInput.value = post.content || '';
        }

        if (Array.isArray(post.tags)) {
            this.tagsInput.value = post.tags.join(', ');
        } else if (typeof post.tags === 'string') {
            this.tagsInput.value = post.tags;
        } else {
            this.tagsInput.value = '';
        }

        if (this.statusSelect) this.statusSelect.value = post.status || 'draft';
        this.toggleScheduledRow();
        if (this.publishedAtInput && post.published_at) {
            const d = new Date(post.published_at);
            const pad = n => String(n).padStart(2, '0');
            this.publishedAtInput.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        } else if (this.publishedAtInput) {
            this.publishedAtInput.value = '';
        }

        this.removeImageFlag = false;
        if (this.featuredImageInput) this.featuredImageInput.value = '';
        this.setFeaturedImagePreview(post.featured_image || null);

        this.updateExcerptCount();
        if (this.editorTitleEl) this.editorTitleEl.textContent = 'Edit post';
        if (this.editorSubtitleEl) {
            this.editorSubtitleEl.textContent = 'Update the draft, then save or publish. Revisions keep a snapshot of each change.';
        }

        // Initialize co-author manager
        this.initCoauthorSection(post.id, post.author_id);
        this.loadRevisions(post.id);
        this.updateReimportPdfVisibility(post);
        const userCache = JSON.parse(localStorage.getItem('authUserCache') || '{}');
        const isAdmin = userCache.is_admin || (window.authManager && window.authManager.currentUser && window.authManager.currentUser.is_admin);
        if (post.author_id && parseInt(userCache.id) !== parseInt(post.author_id) && !isAdmin) {
            if (this.statusSelect) this.statusSelect.disabled = true;
            if (this.publishedAtInput) this.publishedAtInput.disabled = true;
            if (this.publishPostBtn) {
                this.publishPostBtn.classList.add('d-none');
                this.publishPostBtn.disabled = true;
            }
        } else {
            if (this.statusSelect) this.statusSelect.disabled = false;
            if (this.publishedAtInput) this.publishedAtInput.disabled = false;
            this.applyPublishPermissions();
        }

        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    loadRevisions(postId) {
        const section = document.getElementById('revisionsSection');
        const list = document.getElementById('revisionsList');
        if (!section || !list) return;
        if (!postId) {
            section.style.display = 'none';
            list.innerHTML = '';
            return;
        }
        section.style.display = 'block';
        if (window.PostRevisionsUI) {
            window.PostRevisionsUI.loadInto(list, postId, {
                onRestore: async (post) => {
                    if (!post) return;
                    this.fillFormForEdit({
                        ...post,
                        author_id: post.author_id,
                        content: post.content_raw || post.content,
                    });
                },
            });
        }
    }

    loadContentSafely(content) {
        if (!this.quillEditor) return;
        let raw = typeof content === 'string' ? content : '';
        this.quillEditor.setContents([]);
        if (!raw) return;

        for (let i = 0; i < 2; i += 1) {
            try {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.ops)) {
                    const delta = window.QuillDivider
                        ? window.QuillDivider.normalizeDelta(parsed)
                        : parsed;
                    this.quillEditor.setContents(delta);
                    return;
                }
                if (typeof parsed === 'string') {
                    raw = parsed;
                    continue;
                }
                break;
            } catch (_) {
                break;
            }
        }

        try {
            const cleanContent = raw
                .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
                .replace(/[\u2000-\u206F]/g, ' ')
                .replace(/<script[\s\S]*?<\/script>/gi, '')
                .trim();
            const hasHtmlElements = /<([a-z][\w:-]*)\b[^>]*>/i.test(cleanContent);
            if (hasHtmlElements) {
                this.quillEditor.clipboard.dangerouslyPasteHTML(cleanContent);
            } else {
                this.quillEditor.setText(cleanContent);
            }
        } catch (htmlError) {
            console.warn('ContributorPanel: failed to load rich content, using plain text', htmlError);
            this.quillEditor.setText(raw.replace(/<[^>]*>/g, ''));
        }
    }

    resetForm() {
        if (!this.formEl) return;
        this.formEl.reset();
        if (this.categoryInput) this.categoryInput.dispatchEvent(new Event('categories:refresh'));
        this.postIdInput.value = '';
        if (this.statusSelect) this.statusSelect.value = 'draft';
        this.toggleScheduledRow();
        if (this.publishedAtInput) this.publishedAtInput.value = '';
        this.removeImageFlag = false;
        if (this.featuredImageInput) this.featuredImageInput.value = '';
        this.setFeaturedImagePreview(null);
        if (this.quillEditor) {
            this.quillEditor.setContents([]);
        } else if (this.contentInput && typeof this.contentInput.value !== 'undefined') {
            this.contentInput.value = '';
        }
        if (this.editorTitleEl) this.editorTitleEl.textContent = 'New post';
        if (this.editorSubtitleEl) this.editorSubtitleEl.textContent = 'Title, body, then save or publish.';
        if (this.publishPostBtn) this.publishPostBtn.innerHTML = '<i class="fas fa-upload"></i> Publish';
        this.initCoauthorSection();
        this.loadRevisions(null);
        if (this.statusSelect) this.statusSelect.disabled = false;
        this.updateReimportPdfVisibility(null);
    }

    async addCoauthor() {
        if (window.coAuthorManager) {
            await window.coAuthorManager.addCoauthor();
        }
    }

    getCategoryValue() {
        if (!this.categoryInput) return '';
        const selectedValues = Array.from(this.categoryInput.options)
            .filter(opt => opt.selected && opt.value && opt.value !== 'Other')
            .map(opt => opt.value.trim());
        const isOtherSelected = Array.from(this.categoryInput.options).some(opt => opt.selected && opt.value === 'Other');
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
            if (window.toast) window.toast.error('Preview is unavailable right now.');
            return;
        }
        if (!this.quillEditor && this.quillReadyPromise) {
            await this.quillReadyPromise;
        }
        window.PostPreview.openFromDom(this, null, mode);
    }

    async openLivePreview() {
        return this.openPostOverlay('preview');
    }

    submitPostFromForm() {
        const status = this.statusSelect ? this.statusSelect.value : 'published';
        if ((status === 'published' || status === 'scheduled') && !this.canPublish) {
            if (window.toast) window.toast.error('You do not have permission to publish posts.');
            return;
        }
        if (status === 'scheduled') {
            const dateVal = this.publishedAtInput ? this.publishedAtInput.value : '';
            if (!dateVal && window.toast) {
                window.toast.error('Please set a publish date and time for scheduled posts.');
                return;
            }
        }
        this.submitPost(status);
    }

    async submitPost(status) {
        if (!this.formEl) return;

        if ((status === 'published' || status === 'scheduled') && !this.canPublish) {
            if (window.toast) window.toast.error('You do not have permission to publish posts.');
            return;
        }

        if (!this.quillEditor && this.quillReadyPromise) {
            await this.quillReadyPromise;
        }

        const title = this.titleInput.value.trim();
        const category = this.getCategoryValue();
        
        let content = '';
        if (this.quillEditor) {
            // Convert any inline base64 images to server-hosted URLs before submit.
            const delta = this.quillEditor.getContents();
            const normalizedDelta = await this.replaceInlineBase64ImagesInDelta(delta);
            if (normalizedDelta) {
                this.quillEditor.setContents(normalizedDelta, 'silent');
            }
            content = JSON.stringify(normalizedDelta || delta);
            // Check if essentially empty
            if (this.quillEditor.getText().trim().length === 0 && !content.includes('image')) {
                content = '';
            }
        } else if (this.contentInput && typeof this.contentInput.value !== 'undefined') {
            content = this.contentInput.value.trim();
        }

        if (!title || !category || !content) {
            if (window.toast) window.toast.error('Title, category, and content are required.');
            return;
        }

        const postId = this.postIdInput.value || null;
        const tagsRaw = this.tagsInput.value || '';
        const tags = tagsRaw.split(',').map(t => t.trim()).filter(t => t.length > 0);
        const excerpt = this.excerptInput.value || '';
        const hasFile = this.featuredImageInput && this.featuredImageInput.files && this.featuredImageInput.files[0];
        const useFormData = hasFile || this.removeImageFlag;

        const url = postId ? `/api/posts/${postId}/author` : '/api/posts/author';
        const method = postId ? 'PUT' : 'POST';

        let body;
        let headers = { 'X-Requested-With': 'XMLHttpRequest' };

        if (useFormData) {
            const formData = new FormData();
            formData.append('title', title);
            formData.append('content', content);
            formData.append('excerpt', excerpt);
            formData.append('category', category);
            formData.append('tags', JSON.stringify(tags));
            formData.append('status', status || 'draft');
            if (status === 'scheduled' && this.publishedAtInput && this.publishedAtInput.value) {
                formData.append('published_at', this.publishedAtInput.value);
            }
            if (hasFile) {
                formData.append('image', this.featuredImageInput.files[0]);
            }
            if (this.removeImageFlag) {
                formData.append('removeImage', 'true');
            }
            body = formData;
        } else {
            const payload = {
                title,
                content,
                excerpt,
                category,
                tags,
                status: status || 'draft'
            };
            if (status === 'scheduled' && this.publishedAtInput && this.publishedAtInput.value) {
                payload.published_at = this.publishedAtInput.value;
            }
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(payload);
        }

        const button = this.publishPostBtn || this.saveDraftBtn;
        if (button) button.disabled = true;

        try {
            const response = await fetch(url, {
                method,
                headers,
                credentials: 'same-origin',
                body
            });

            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                const msg = formatPostSaveError(data, 'Could not save post.');
                if (window.toast) window.toast.error(msg);
                return;
            }

            if (window.toast) {
                if (status === 'published') {
                    window.toast.success('Post published successfully!');
                } else if (status === 'scheduled') {
                    window.toast.success('Post scheduled.');
                } else {
                    window.toast.success('Draft saved successfully.');
                }
            }

            if (!postId && data.postId) {
                this.postIdInput.value = data.postId;
                this.initCoauthorSection(data.postId);
            }
            const savedId = this.postIdInput.value || data.postId || postId;
            if (savedId) this.loadRevisions(savedId);
            this.removeImageFlag = false;
            if (this.featuredImageInput) this.featuredImageInput.value = '';
            this.setFeaturedImagePreview(null);

            await this.loadOwnPosts();
        } catch (error) {
            console.error('ContributorPanel: submitPost failed', error);
            if (window.toast) window.toast.error(error.message || 'Error saving post.');
        } finally {
            if (button) button.disabled = false;
        }
    }

    escapeHtml(text) {
        // Escape for BOTH text-node and double-quoted attribute sinks — the
        // textContent→innerHTML trick does not escape `"`, which leaves
        // attribute-context interpolations exploitable.
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
}

document.addEventListener('DOMContentLoaded', function () {
    if (typeof loadSiteChrome === 'function') loadSiteChrome();

    const initWhenReady = () => {
        if (window.authManager) {
            window.contributorPanel = new ContributorPanel();
        } else {
            setTimeout(initWhenReady, 100);
        }
    };

    initWhenReady();
});
