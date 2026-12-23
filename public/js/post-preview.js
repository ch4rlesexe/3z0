/**
 * Live post preview + visual editor for contributor + admin.
 * Toggle between read-only preview and editable visual mode in the overlay.
 */
(function (global) {
    'use strict';

    const STYLE_ID = 'post-live-preview-styles';
    const STYLE_VERSION = 15;
    let overlayEl = null;
    let editDirty = false;
    let editBaseline = null;
    let objectUrls = [];
    let delegationBound = false;
    let previewQuill = null;
    let previewGrammarChecker = null;
    let editableBindings = null;
    let currentMode = 'preview';
    let currentOptions = null;

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function looksLikeMarkdown(raw) {
        const text = String(raw || '').replace(/\r\n/g, '\n').trim();
        if (!text || text.length < 2) return false;
        if (/^\s{0,3}#{1,6}\s+\S/.test(text)) return true;
        let score = 0;
        if (/^\s{0,3}```/m.test(text)) score += 3;
        if (/^\s{0,3}([-*+]|\d+\.)\s+\S/m.test(text)) score += 2;
        if (/^\s{0,3}>\s+\S/m.test(text)) score += 2;
        if (/\[[^\]]+\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/.test(text)) score += 2;
        if (/\*\*[^*\n]+\*\*|__[^_\n]+__/.test(text)) score += 1;
        if (/`[^`\n]+`/.test(text)) score += 1;
        return score >= 2;
    }

    function markdownToHtmlClient(raw) {
        const text = String(raw || '');
        if (!text.trim()) return '';
        try {
            if (global.marked && typeof global.marked.parse === 'function') {
                return global.marked.parse(text);
            }
        } catch (_) { /* fall through */ }
        return text
            .split('\n')
            .map((line) => {
                const m = /^(#{1,6})\s+(.*)$/.exec(line);
                if (m) {
                    const level = Math.min(6, m[1].length);
                    return `<h${level}>${escapeHtml(m[2])}</h${level}>`;
                }
                if (!line.trim()) return '';
                return `<p>${escapeHtml(line)}</p>`;
            })
            .join('');
    }

    function plainEditText(raw) {
        return String(raw || '')
            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
            .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
            .replace(/`([^`]+)`/g, '$1')
            .replace(/\*\*([^*]+)\*\*/g, '$1')
            .replace(/\*([^*]+)\*/g, '$1')
            .replace(/^#{1,6}\s+/gm, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function sanitizeExcerptField(raw, title) {
        let text = plainEditText(raw);
        if (!text) return '';
        if (text.length > 300) text = text.slice(0, 300);
        const titlePlain = plainEditText(title);
        if (titlePlain && text.toLowerCase().startsWith(titlePlain.toLowerCase().slice(0, 24))) {
            return '';
        }
        if (/\[[^\]]+\]\(https?:\/\//.test(String(raw || ''))) return '';
        if ((text.match(/https?:\/\//gi) || []).length >= 2) return '';
        if (/^By\s+\w/i.test(text) && text.length > 60) return '';
        return text;
    }

    function htmlFromEditor(quillOrRoot, plainText) {
        const html = (quillOrRoot && quillOrRoot.root && quillOrRoot.root.innerHTML)
            || (quillOrRoot && quillOrRoot.innerHTML)
            || '';
        const plain = String(plainText || '').replace(/\n$/, '');

        if (/<img\b/i.test(html) || /<(ul|ol|li|blockquote|pre|table|hr)\b/i.test(html) || /ql-table-embed/.test(html)) {
            if (plain && looksLikeMarkdown(plain) && !/<(h[1-6]|strong|em)\b/i.test(html)) {
                return markdownToHtmlClient(plain);
            }
            return html;
        }

        if (/<(h[1-6])\b/i.test(html)) return html;

        if (plain && looksLikeMarkdown(plain)) {
            return markdownToHtmlClient(plain);
        }
        if (html && html.replace(/<[^>]+>/g, '').trim()) {
            if (/\[[^\]]+\]\([^)]+\)/.test(html.replace(/<[^>]+>/g, ''))) {
                return markdownToHtmlClient(plain || html.replace(/<[^>]+>/g, '\n'));
            }
            return html;
        }
        return plain ? `<p>${escapeHtml(plain).replace(/\n/g, '<br>')}</p>` : '';
    }

    function buildContentHtml(quill) {
        if (!quill) return '<p><em>No content yet.</em></p>';
        const html = (quill.root && quill.root.innerHTML) || '';
        const plain = (typeof quill.getText === 'function' ? quill.getText() : '') || '';
        const fromHelper = htmlFromEditor(quill, plain.replace(/\n$/, ''));
        if ((plain.trim()) || /<img\b/i.test(html) || /<img\b/i.test(fromHelper)) {
            return (/<img\b/i.test(html) ? html : fromHelper) || '<p><em>No content yet.</em></p>';
        }
        return '<p><em>No content yet.</em></p>';
    }

    function notify(message, isError) {
        try {
            if (window.toast && typeof window.toast[isError ? 'error' : 'info'] === 'function') {
                window.toast[isError ? 'error' : 'info'](message);
                return;
            }
        } catch (_) { /* ignore */ }
        if (isError) console.error(message);
        else console.info(message);
    }

    function ensureStyles() {
        const existing = document.getElementById(STYLE_ID);
        const href = `/css/post-preview.css?v=${STYLE_VERSION}`;
        if (existing) {
            if (existing.getAttribute('href') !== href) existing.setAttribute('href', href);
            return;
        }
        const link = document.createElement('link');
        link.id = STYLE_ID;
        link.rel = 'stylesheet';
        link.href = href;
        document.head.appendChild(link);
    }

    function revokeObjectUrls() {
        objectUrls.forEach((url) => {
            try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
        });
        objectUrls = [];
    }

    function readingMinutes(html) {
        const text = String(html || '').replace(/<[^>]+>/g, ' ').trim();
        const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
        return Math.max(1, Math.ceil(words / 200));
    }

    function normalizeTags(tags) {
        if (Array.isArray(tags)) {
            return tags.map((t) => String(t || '').trim()).filter(Boolean);
        }
        if (typeof tags === 'string') {
            return tags.split(',').map((t) => t.trim()).filter(Boolean);
        }
        return [];
    }

    function fieldValue(el) {
        if (!el) return '';
        if ('value' in el) return String(el.value || '').trim();
        return String(el.textContent || '').replace(/\u00a0/g, ' ').trim();
    }

    function ensureOverlay() {
        if (overlayEl && document.body.contains(overlayEl)) return overlayEl;
        ensureStyles();
        overlayEl = document.createElement('div');
        overlayEl.id = 'postLivePreviewOverlay';
        overlayEl.className = 'post-live-preview-overlay';
        overlayEl.setAttribute('aria-hidden', 'true');
        overlayEl.innerHTML = `
            <div class="post-live-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="postLivePreviewTitle">
                <header class="post-live-preview-toolbar">
                    <div class="post-live-preview-toolbar-copy">
                        <span class="post-live-preview-badge" data-preview-badge><i class="fas fa-eye"></i> Preview</span>
                        <h2 id="postLivePreviewTitle" data-preview-heading>Post preview</h2>
                        <p data-preview-subtitle>This is how the post will look on the public blog page.</p>
                    </div>
                    <div class="post-live-preview-toolbar-actions">
                        <div class="post-live-preview-mode-switch" data-preview-mode-switch role="tablist" aria-label="Preview mode">
                            <button type="button" class="post-live-preview-mode-btn is-active" data-preview-mode="preview" role="tab" aria-selected="true">
                                <i class="fas fa-eye"></i> Preview
                            </button>
                            <button type="button" class="post-live-preview-mode-btn" data-preview-mode="edit" role="tab" aria-selected="false">
                                <i class="fas fa-pen-fancy"></i> Edit
                            </button>
                        </div>
                        <button type="button" class="post-live-preview-close" data-preview-close aria-label="Close">
                            <span class="post-live-preview-dirty-dot" data-preview-dirty-dot hidden aria-hidden="true"></span>
                            <i class="fas fa-times"></i>
                        </button>
                    </div>
                </header>
                <div class="post-live-preview-scroll">
                    <div class="post-live-preview-stage" data-preview-stage></div>
                </div>
            </div>
        `;
        overlayEl.addEventListener('click', (event) => {
            if (event.target === overlayEl || event.target.closest('[data-preview-close]')) {
                close();
                return;
            }
            const modeBtn = event.target.closest('[data-preview-mode]');
            if (modeBtn && overlayEl.contains(modeBtn)) {
                event.preventDefault();
                const mode = modeBtn.getAttribute('data-preview-mode');
                if (mode === 'preview' || mode === 'edit') switchMode(mode);
            }
        });
        document.body.appendChild(overlayEl);
        return overlayEl;
    }

    function updateModeUi(mode) {
        currentMode = mode;
        if (!overlayEl) return;
        const isEdit = mode === 'edit';
        overlayEl.classList.toggle('is-editable', isEdit);

        const badge = overlayEl.querySelector('[data-preview-badge]');
        const heading = overlayEl.querySelector('[data-preview-heading]');
        const subtitle = overlayEl.querySelector('[data-preview-subtitle]');
        if (badge) {
            badge.innerHTML = isEdit
                ? '<i class="fas fa-pen-fancy"></i> Visual editor'
                : '<i class="fas fa-eye"></i> Preview';
        }
        if (heading) heading.textContent = isEdit ? 'Visual editor' : 'Post preview';
        if (subtitle) {
            subtitle.textContent = isEdit
                ? 'Edit title, excerpt, and body. Switch to Preview to see the finished layout. Changes apply when you close.'
                : 'This is how the post will look on the public blog page. Switch to Edit to make changes.';
        }
        overlayEl.querySelectorAll('[data-preview-mode]').forEach((btn) => {
            const active = btn.getAttribute('data-preview-mode') === mode;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
    }

    function renderArticle(opts) {
        const title = plainEditText(opts.title) || 'Untitled post';
        const excerpt = sanitizeExcerptField(opts.excerpt, opts.title);
        const category = String(opts.category || '').trim() || 'General';
        const status = String(opts.status || 'draft').trim() || 'draft';
        const statusClass = status.replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'draft';
        const authorName = String(opts.authorName || 'You').trim() || 'You';
        const contentHtml = opts.contentHtml || '<p><em>No content yet.</em></p>';
        const featuredImageUrl = String(opts.featuredImageUrl || '').trim();
        const tags = normalizeTags(opts.tags);
        const dateLabel = opts.dateLabel || new Date().toLocaleDateString();
        const views = Number.isFinite(Number(opts.viewCount)) ? Number(opts.viewCount) : 0;
        const readMin = readingMinutes(contentHtml);

        const tagsHtml = tags.length
            ? `<div class="post-tags"><h4>Tags:</h4><div class="tags">${tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div></div>`
            : '';

        const imageHtml = featuredImageUrl
            ? `<div class="post-image"><img src="${escapeHtml(featuredImageUrl)}" alt="${escapeHtml(title)}" /></div>`
            : '';

        return `
            <div class="post-live-preview-meta-bar">
                <span class="status-pill status-${escapeHtml(statusClass)}">${escapeHtml(status)}</span>
                <span class="hint">Read-only preview</span>
            </div>
            <article class="blog-post post-live-preview-article">
                <header class="post-header">
                    <div class="post-meta">
                        <span class="category">${escapeHtml(category)}</span>
                        <span class="date"><i class="fas fa-calendar"></i> ${escapeHtml(dateLabel)}</span>
                        <span class="reading-time"><i class="fas fa-clock"></i> ${readMin} min read</span>
                        <span class="author"><i class="fas fa-user"></i> By ${escapeHtml(authorName)}</span>
                        <span class="views"><i class="fas fa-eye"></i> ${views} views</span>
                    </div>
                    <h1 class="post-title">${escapeHtml(title)}</h1>
                    ${excerpt ? `<p class="post-excerpt">${escapeHtml(excerpt)}</p>` : ''}
                </header>
                ${imageHtml}
                <div class="post-content">${contentHtml}</div>
                ${tagsHtml}
            </article>
        `;
    }

    function renderEditableArticle(opts) {
        const title = plainEditText(opts.title) || '';
        const excerpt = sanitizeExcerptField(opts.excerpt, opts.title);
        const category = String(opts.category || '').trim() || 'General';
        const status = String(opts.status || 'draft').trim() || 'draft';
        const statusClass = status.replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'draft';
        const authorName = String(opts.authorName || 'You').trim() || 'You';
        const featuredImageUrl = String(opts.featuredImageUrl || '').trim();
        const tags = normalizeTags(opts.tags);
        const dateLabel = opts.dateLabel || new Date().toLocaleDateString();
        const views = Number.isFinite(Number(opts.viewCount)) ? Number(opts.viewCount) : 0;

        const tagsHtml = tags.length
            ? `<div class="post-tags"><h4>Tags:</h4><div class="tags">${tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div></div>`
            : '';

        const imageHtml = featuredImageUrl
            ? `<div class="post-image"><img src="${escapeHtml(featuredImageUrl)}" alt="${escapeHtml(title || 'Post')}" /></div>`
            : '';

        return `
            <div class="post-live-preview-meta-bar">
                <span class="status-pill status-${escapeHtml(statusClass)}">${escapeHtml(status)}</span>
                <span class="hint">Editing — close to apply changes to the form</span>
            </div>
            <div class="post-live-preview-edit-panel">
                <div class="post-live-preview-field-group">
                    <label for="postPreviewTitleField">Title</label>
                    <input type="text" id="postPreviewTitleField" class="post-live-preview-title-input" data-preview-title maxlength="255" spellcheck="true" placeholder="Post title" value="${escapeHtml(title)}">
                </div>
                <div class="post-live-preview-field-group">
                    <label for="postPreviewExcerptField">Excerpt <span class="post-live-preview-optional">(optional)</span></label>
                    <textarea id="postPreviewExcerptField" class="post-live-preview-excerpt-input" data-preview-excerpt maxlength="300" rows="2" spellcheck="true" placeholder="Short summary shown in lists…">${escapeHtml(excerpt)}</textarea>
                </div>
                <div class="post-live-preview-grammar-bar grammar-check-bar">
                    <span class="post-live-preview-grammar-label">Spelling &amp; grammar</span>
                    <button type="button" class="btn btn-sm btn-outline" data-preview-grammar-check>
                        <i class="fas fa-spell-check"></i> Check
                    </button>
                </div>
                <div class="grammar-results post-live-preview-grammar-results" data-preview-grammar-results hidden></div>
            </div>
            <article class="blog-post post-live-preview-article post-live-preview-article-editable">
                <header class="post-header post-live-preview-readonly-meta">
                    <div class="post-meta">
                        <span class="category">${escapeHtml(category)}</span>
                        <span class="date"><i class="fas fa-calendar"></i> ${escapeHtml(dateLabel)}</span>
                        <span class="author"><i class="fas fa-user"></i> By ${escapeHtml(authorName)}</span>
                        <span class="views"><i class="fas fa-eye"></i> ${views} views</span>
                    </div>
                </header>
                ${imageHtml}
                <div class="post-content post-live-preview-quill-wrap">
                    <div class="post-live-preview-format-bar" data-preview-quill-toolbar></div>
                    <div class="post-live-preview-quill-mount" data-preview-quill></div>
                </div>
                ${tagsHtml}
            </article>
        `;
    }

    function wrapPreviewTables(root) {
        const scope = root || document;
        scope.querySelectorAll('.post-content table').forEach((table) => {
            if (table.parentElement && table.parentElement.classList.contains('table-scroll')) return;
            const wrap = document.createElement('div');
            wrap.className = 'table-scroll';
            table.parentNode.insertBefore(wrap, table);
            wrap.appendChild(table);
        });
    }

    function destroyPreviewGrammar() {
        previewGrammarChecker = null;
    }

    function initPreviewGrammar(stage) {
        destroyPreviewGrammar();
        if (!global.GrammarChecker || !previewQuill || !stage) return;
        const titleField = stage.querySelector('[data-preview-title]');
        const excerptField = stage.querySelector('[data-preview-excerpt]');
        const resultsEl = stage.querySelector('[data-preview-grammar-results]');
        const checkBtn = stage.querySelector('[data-preview-grammar-check]');
        if (!checkBtn || !resultsEl) return;
        previewGrammarChecker = new global.GrammarChecker({
            quill: previewQuill,
            titleInput: titleField,
            excerptInput: excerptField,
            resultsEl,
            checkBtn,
        });
        previewGrammarChecker.init();
    }

    function destroyPreviewQuill() {
        destroyPreviewGrammar();
        if (previewQuill) {
            const mount = previewQuill.root && previewQuill.root.parentNode;
            previewQuill = null;
            if (mount) mount.innerHTML = '';
        }
        const stage = overlayEl && overlayEl.querySelector('[data-preview-stage]');
        const toolbarHost = stage && stage.querySelector('[data-preview-quill-toolbar]');
        if (toolbarHost) toolbarHost.innerHTML = '';
    }

    async function handlePreviewImageUpload(bindings) {
        if (!previewQuill || !bindings) return;
        const picker = document.createElement('input');
        picker.setAttribute('type', 'file');
        picker.setAttribute('accept', 'image/png,image/jpeg,image/jpg,image/webp,image/gif');
        picker.click();
        picker.addEventListener('change', async () => {
            const file = picker.files && picker.files[0];
            if (!file) return;
            try {
                let uploadedUrl = '';
                if (typeof bindings.onImageUpload === 'function') {
                    uploadedUrl = await bindings.onImageUpload(file);
                }
                if (!uploadedUrl) throw new Error('Upload response missing URL');
                const range = previewQuill.getSelection(true);
                const at = range ? range.index : previewQuill.getLength();
                previewQuill.insertEmbed(at, 'image', uploadedUrl, 'user');
                previewQuill.setSelection(at + 1, 0, 'user');
            } catch (err) {
                console.error('Visual editor image upload failed:', err);
                notify((err && err.message) || 'Image upload failed.', true);
            }
        }, { once: true });
    }

    function getDefaultToolbarConfig() {
        if (global.QuillDivider && global.QuillDivider.defaultToolbar) {
            return global.QuillDivider.defaultToolbar();
        }
        return [
            [{ header: [1, 2, 3, false] }],
            ['bold', 'italic', 'underline', 'strike'],
            [{ color: [] }, { background: [] }],
            [{ list: 'ordered' }, { list: 'bullet' }],
            ['blockquote', 'code-block'],
            ['link', 'image'],
            ['clean'],
        ];
    }

    function relocatePreviewToolbar(mountEl, toolbarHost) {
        if (!mountEl || !toolbarHost) return;
        const generatedToolbar = mountEl.previousElementSibling;
        if (generatedToolbar && generatedToolbar.classList.contains('ql-toolbar')) {
            toolbarHost.appendChild(generatedToolbar);
        }
    }

    function ensurePreviewEmojiButton(quill) {
        if (!quill) return;
        const toolbar = quill.getModule('toolbar')?.container;
        if (!toolbar || toolbar.querySelector('.emoji-toolbar-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ql-formats emoji-toolbar-btn';
        btn.textContent = '😀';
        btn.setAttribute('aria-label', 'Insert emoji');
        btn.addEventListener('click', () => {
            const insert = (picked) => {
                const range = quill.getSelection(true);
                const at = range ? range.index : quill.getLength();
                quill.insertText(at, picked, 'user');
                quill.setSelection(at + picked.length, 0, 'user');
            };
            if (global.openEmojiPicker && btn) {
                global.openEmojiPicker(btn, insert);
                return;
            }
            const fallback = global.prompt('Enter emoji');
            if (fallback) insert(fallback);
        });
        toolbar.appendChild(btn);
    }

    function initPreviewQuill(mountEl, bindings) {
        destroyPreviewQuill();
        if (!mountEl || !bindings || !bindings.quill || !global.Quill) return false;

        const stage = overlayEl.querySelector('[data-preview-stage]');
        const toolbarHost = stage && stage.querySelector('[data-preview-quill-toolbar]');
        if (!toolbarHost) return false;

        if (global.QuillDivider) global.QuillDivider.register(global.Quill);

        previewQuill = new global.Quill(mountEl, {
            theme: 'snow',
            modules: {
                toolbar: getDefaultToolbarConfig(),
            },
        });

        relocatePreviewToolbar(mountEl, toolbarHost);

        const toolbarModule = previewQuill.getModule('toolbar');
        if (toolbarModule) {
            toolbarModule.addHandler('image', () => handlePreviewImageUpload(bindings));
        }

        if (global.QuillDivider) {
            global.QuillDivider.installExtendedToolbar(previewQuill);
        }

        ensurePreviewEmojiButton(previewQuill);

        const delta = bindings.quill.getContents();
        if (delta) previewQuill.setContents(delta);
        previewQuill.on('text-change', markEditChanged);
        return true;
    }

    function readFieldsFromStage() {
        const stage = overlayEl && overlayEl.querySelector('[data-preview-stage]');
        if (!stage || !currentOptions) return;
        const titleField = stage.querySelector('[data-preview-title]');
        const excerptField = stage.querySelector('[data-preview-excerpt]');
        if (titleField) currentOptions.title = fieldValue(titleField);
        if (excerptField) currentOptions.excerpt = fieldValue(excerptField);
    }

    function syncPreviewToBindings() {
        if (!editableBindings) return;
        readFieldsFromStage();

        if (editableBindings.titleEl) {
            editableBindings.titleEl.value = plainEditText(currentOptions.title);
            editableBindings.titleEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (editableBindings.excerptEl) {
            editableBindings.excerptEl.value = sanitizeExcerptField(currentOptions.excerpt, currentOptions.title);
            editableBindings.excerptEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (previewQuill && editableBindings.quill) {
            editableBindings.quill.setContents(previewQuill.getContents());
        }
    }

    function refreshContentFromBindings() {
        if (!currentOptions || !editableBindings || !editableBindings.quill) return;
        currentOptions.contentHtml = buildContentHtml(editableBindings.quill);
        if (editableBindings.titleEl) currentOptions.title = editableBindings.titleEl.value.trim();
        if (editableBindings.excerptEl) currentOptions.excerpt = editableBindings.excerptEl.value.trim();
    }

    function setEditDirty(dirty) {
        editDirty = !!dirty;
        if (!overlayEl) return;
        const closeBtn = overlayEl.querySelector('[data-preview-close]');
        if (closeBtn) {
            closeBtn.classList.toggle('has-unsaved', editDirty);
            closeBtn.setAttribute('aria-label', editDirty ? 'Close (unsaved changes)' : 'Close');
        }
        const dot = overlayEl.querySelector('[data-preview-dirty-dot]');
        if (dot) dot.hidden = !editDirty;
    }

    function resetEditBaseline() {
        const stage = overlayEl && overlayEl.querySelector('[data-preview-stage]');
        const titleField = stage && stage.querySelector('[data-preview-title]');
        const excerptField = stage && stage.querySelector('[data-preview-excerpt]');
        editBaseline = {
            title: titleField ? fieldValue(titleField) : '',
            excerpt: excerptField ? fieldValue(excerptField) : '',
            deltaJson: previewQuill ? JSON.stringify(previewQuill.getContents()) : '',
        };
        setEditDirty(false);
    }

    function markEditChanged() {
        if (currentMode !== 'edit' || !editBaseline) return;
        readFieldsFromStage();
        const stage = overlayEl && overlayEl.querySelector('[data-preview-stage]');
        const titleField = stage && stage.querySelector('[data-preview-title]');
        const excerptField = stage && stage.querySelector('[data-preview-excerpt]');
        const title = titleField ? fieldValue(titleField) : '';
        const excerpt = excerptField ? fieldValue(excerptField) : '';
        const deltaJson = previewQuill ? JSON.stringify(previewQuill.getContents()) : '';
        const dirty = title !== editBaseline.title
            || excerpt !== editBaseline.excerpt
            || deltaJson !== editBaseline.deltaJson;
        setEditDirty(dirty);
    }

    function wireEditableFields(stage) {
        const titleField = stage && stage.querySelector('[data-preview-title]');
        const excerptField = stage && stage.querySelector('[data-preview-excerpt]');
        if (titleField) {
            titleField.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    if (excerptField) excerptField.focus();
                }
            });
            titleField.addEventListener('input', markEditChanged);
        }
        if (excerptField) excerptField.addEventListener('input', markEditChanged);
    }

    function renderStage(mode) {
        const overlay = ensureOverlay();
        const stage = overlay.querySelector('[data-preview-stage]');
        if (!stage || !currentOptions) return false;

        updateModeUi(mode);

        if (mode === 'edit') {
            if (!editableBindings || !editableBindings.quill || !global.Quill) {
                notify('Editor not ready for visual editing.', true);
                return false;
            }
            stage.innerHTML = renderEditableArticle(currentOptions);
            wireEditableFields(stage);
            const mountEl = stage.querySelector('[data-preview-quill]');
            if (!initPreviewQuill(mountEl, editableBindings)) {
                notify('Could not start visual editor.', true);
                return false;
            }
            initPreviewGrammar(stage);
            resetEditBaseline();
            return true;
        }

        destroyPreviewQuill();
        stage.innerHTML = renderArticle(currentOptions);
        wrapPreviewTables(stage);
        return true;
    }

    function switchMode(mode) {
        if (!overlayEl || !overlayEl.classList.contains('is-open') || !currentOptions) return;
        if (mode === currentMode) return;

        const previousMode = currentMode;
        if (previousMode === 'edit') {
            syncPreviewToBindings();
            refreshContentFromBindings();
        }

        if (mode === 'edit' && (!editableBindings || !editableBindings.quill)) {
            notify('Editor not ready for visual editing.', true);
            return;
        }

        if (!renderStage(mode)) {
            if (mode === 'edit') renderStage('preview');
            return;
        }

        if (mode === 'preview' && previousMode === 'edit') {
            setEditDirty(false);
        }
    }

    function open(options) {
        try {
            const opts = Object.assign({}, options || {});
            const previousUrls = objectUrls.slice();
            objectUrls = [];

            const canEdit = !!(opts.bindings && opts.bindings.quill && global.Quill);
            const requestedMode = opts.mode === 'edit' ? 'edit' : 'preview';
            const mode = (requestedMode === 'edit' && canEdit) ? 'edit' : 'preview';

            editableBindings = canEdit ? opts.bindings : null;
            currentOptions = opts;
            if (editableBindings && editableBindings.quill) {
                currentOptions.contentHtml = buildContentHtml(editableBindings.quill);
            }

            const overlay = ensureOverlay();
            const stage = overlay.querySelector('[data-preview-stage]');
            if (!stage) {
                notify('Preview failed to open.', true);
                return;
            }

            const modeSwitch = overlay.querySelector('[data-preview-mode-switch]');
            if (modeSwitch) modeSwitch.hidden = !canEdit;

            if (!renderStage(mode)) {
                notify('Preview failed to open.', true);
                return;
            }

            overlay.classList.add('is-open');
            overlay.setAttribute('aria-hidden', 'false');
            document.body.classList.add('post-live-preview-open');

            previousUrls.forEach((url) => {
                try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
            });
        } catch (err) {
            console.error('PostPreview.open failed:', err);
            notify((err && err.message) || 'Preview failed to open.', true);
        }
    }

    function close(force) {
        if (!overlayEl) return;
        if (!force && editDirty) {
            const discard = global.confirm('You have unsaved changes in the visual editor. Close anyway? Your edits are already synced to the form.');
            if (!discard) return;
        }
        if (currentMode === 'edit') syncPreviewToBindings();
        destroyPreviewQuill();
        editableBindings = null;
        currentOptions = null;
        currentMode = 'preview';
        editBaseline = null;
        setEditDirty(false);
        overlayEl.classList.remove('is-open', 'is-editable');
        overlayEl.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('post-live-preview-open');
        const stage = overlayEl.querySelector('[data-preview-stage]');
        if (stage) stage.innerHTML = '';
        revokeObjectUrls();
    }

    function objectUrlForFile(file) {
        if (!file) return '';
        const url = URL.createObjectURL(file);
        objectUrls.push(url);
        return url;
    }

    function resolveFeaturedImageUrl({ fileInput, previewEl, removeFlag }) {
        if (removeFlag) return '';
        const file = fileInput && fileInput.files && fileInput.files[0];
        if (file) return objectUrlForFile(file);
        const img = previewEl && previewEl.querySelector('img');
        if (img && img.getAttribute('src')) return img.getAttribute('src');
        return '';
    }

    function resolveAuthorName() {
        try {
            const cache = JSON.parse(localStorage.getItem('authUserCache') || '{}');
            return cache.display_name || cache.username || 'You';
        } catch (_) {
            return 'You';
        }
    }

    function buildPreviewOptionsFromDom(panel, posts) {
        const titleEl = document.getElementById('postTitle');
        const excerptEl = document.getElementById('postExcerpt');
        const statusEl = document.getElementById('postStatus');
        const tagsEl = document.getElementById('postTags');
        const categoryEl = document.getElementById('postCategory');
        const quill = (panel && panel.quillEditor) || (posts && posts.quill);
        const category = (panel && typeof panel.getCategoryValue === 'function')
            ? panel.getCategoryValue()
            : (posts && typeof posts.getCategoryValue === 'function')
                ? posts.getCategoryValue()
                : (categoryEl
                    ? Array.from(categoryEl.options).filter((o) => o.selected && o.value && o.value !== 'Other').map((o) => o.value).join(',')
                    : '');

        const isContributor = !!panel;
        const featuredImageUrl = resolveFeaturedImageUrl({
            fileInput: document.getElementById(isContributor ? 'postFeaturedImage' : 'postImage'),
            previewEl: document.getElementById(isContributor ? 'featuredImagePreview' : 'imagePreview'),
            removeFlag: !!(isContributor ? panel.removeImageFlag : posts && posts.removeImageFlag),
        });

        const bindings = quill ? {
            titleEl,
            excerptEl,
            quill,
            onImageUpload: isContributor
                ? (file) => panel.uploadEditorImageFile(file)
                : (file) => posts.uploadEditorImage(file),
        } : null;

        return {
            title: titleEl ? titleEl.value.trim() : '',
            excerpt: excerptEl ? excerptEl.value.trim() : '',
            category,
            status: statusEl ? statusEl.value : 'draft',
            tags: tagsEl ? tagsEl.value : '',
            contentHtml: quill ? buildContentHtml(quill) : '<p><em>No content yet.</em></p>',
            featuredImageUrl,
            authorName: resolveAuthorName(),
            viewCount: posts && posts._currentPostDetails ? (Number(posts._currentPostDetails.view_count) || 0) : 0,
            bindings,
        };
    }

    function openFromDom(panel, posts, mode) {
        const opts = buildPreviewOptionsFromDom(panel, posts);
        opts.mode = mode;
        open(opts);
    }

    function bindDelegation() {
        if (delegationBound) return;
        delegationBound = true;
        document.addEventListener('click', (event) => {
            const previewBtn = event.target && event.target.closest
                ? event.target.closest('#previewPostBtn, [data-action="preview-post"]')
                : null;
            const visualBtn = event.target && event.target.closest
                ? event.target.closest('#visualEditorBtn, [data-action="visual-editor"]')
                : null;
            if (!previewBtn && !visualBtn) return;
            event.preventDefault();
            event.stopPropagation();
            try {
                const mode = visualBtn ? 'edit' : 'preview';
                if (document.getElementById('contributor-post-form')) {
                    openFromDom(global.contributorPanel, null, mode);
                } else if (document.getElementById('postForm') || document.getElementById('postModal')) {
                    openFromDom(null, global.adminPosts, mode);
                } else {
                    notify('No post editor found.', true);
                }
            } catch (err) {
                console.error('Preview click failed:', err);
                notify((err && err.message) || 'Preview failed.', true);
            }
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && overlayEl && overlayEl.classList.contains('is-open')) {
                close();
            }
        });
    }

    bindDelegation();

    global.PostPreview = {
        open,
        close,
        switchMode,
        objectUrlForFile,
        resolveFeaturedImageUrl,
        resolveAuthorName,
        escapeHtml,
        looksLikeMarkdown,
        markdownToHtmlClient,
        htmlFromEditor,
        buildContentHtml,
        bindDelegation,
        buildPreviewOptionsFromDom,
        openFromDom,
    };
})(window);
