/**
 * Spelling and grammar checker for the contributor post editor.
 */
(function () {
    const FIELD_LABELS = {
        title: 'Title',
        excerpt: 'Excerpt',
        content: 'Content',
    };

    function escapeHtml(value) {
        return String(value || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    class GrammarChecker {
        constructor(options = {}) {
            this.quill = options.quill || null;
            this.titleInput = options.titleInput || null;
            this.excerptInput = options.excerptInput || null;
            this.resultsEl = options.resultsEl || null;
            this.checkBtn = options.checkBtn || null;
            this.lastSnapshot = null;
            this.isChecking = false;
        }

        init() {
            if (this.checkBtn) {
                this.checkBtn.addEventListener('click', () => this.runCheck());
            }
            if (this.titleInput) {
                this.titleInput.setAttribute('spellcheck', 'true');
            }
            if (this.excerptInput) {
                this.excerptInput.setAttribute('spellcheck', 'true');
            }
            if (this.quill && this.quill.root) {
                this.quill.root.setAttribute('spellcheck', 'true');
            }
        }

        collectFields() {
            const fields = [];
            if (this.titleInput) {
                const text = this.titleInput.value || '';
                if (text.trim()) fields.push({ id: 'title', text, element: this.titleInput });
            }
            if (this.excerptInput) {
                const text = this.excerptInput.value || '';
                if (text.trim()) fields.push({ id: 'excerpt', text, element: this.excerptInput });
            }
            if (this.quill) {
                const text = (this.quill.getText() || '').replace(/\n$/, '');
                if (text.trim()) fields.push({ id: 'content', text, element: this.quill });
            }
            return fields;
        }

        setLoading(isLoading) {
            this.isChecking = isLoading;
            if (this.checkBtn) {
                this.checkBtn.disabled = isLoading;
                this.checkBtn.innerHTML = isLoading
                    ? '<i class="fas fa-spinner fa-spin"></i> Checking...'
                    : '<i class="fas fa-spell-check"></i> Check spelling &amp; grammar';
            }
        }

        async runCheck() {
            if (this.isChecking) return;

            const fields = this.collectFields();
            if (!fields.length) {
                this.renderMessage('Add a title, excerpt, or content before running a check.', 'info');
                return;
            }

            this.setLoading(true);
            this.renderMessage('Checking spelling and grammar...', 'loading');

            try {
                const response = await fetch('/api/posts/grammar-check', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                    body: JSON.stringify({
                        fields: fields.map((field) => ({ id: field.id, text: field.text })),
                    }),
                });

                const data = await response.json().catch(() => ({}));
                if (!response.ok) {
                    throw new Error(data.message || 'Grammar check failed');
                }

                this.lastSnapshot = {
                    fields: fields.map((field) => ({
                        id: field.id,
                        text: field.text,
                        element: field.element,
                    })),
                };

                this.renderResults(data.results || [], data.truncated);
            } catch (error) {
                console.error('GrammarChecker:', error);
                this.renderMessage(error.message || 'Grammar check failed. Please try again.', 'error');
            } finally {
                this.setLoading(false);
            }
        }

        renderMessage(message, type) {
            if (!this.resultsEl) return;
            this.resultsEl.hidden = false;
            this.resultsEl.className = `grammar-results grammar-results--${type}`;
            this.resultsEl.innerHTML = `<p class="grammar-results__message">${escapeHtml(message)}</p>`;
        }

        renderSection(section) {
            const label = FIELD_LABELS[section.id] || section.id;
            const items = (section.matches || []).map((match, index) => this.renderMatch(section.id, match, index)).join('');
            return `
                <section class="grammar-results__section">
                    <h4 class="grammar-results__section-title">${escapeHtml(label)}</h4>
                    <ul class="grammar-results__list">${items}</ul>
                </section>
            `;
        }

        renderMatch(fieldId, match, index) {
            const contextText = match.context && match.context.text
                ? match.context.text
                : '';
            const replacements = (match.replacements || [])
                .slice(0, 3)
                .map((replacement, replacementIndex) => `
                    <button
                        type="button"
                        class="grammar-results__replacement"
                        data-grammar-action="apply"
                        data-field="${escapeHtml(fieldId)}"
                        data-match="${index}"
                        data-replacement="${replacementIndex}"
                    >${escapeHtml(replacement.value)}</button>
                `)
                .join('');

            return `
                <li class="grammar-results__item">
                    <p class="grammar-results__issue">${escapeHtml(match.message || match.shortMessage || 'Possible issue')}</p>
                    ${contextText ? `<p class="grammar-results__context"><code>${escapeHtml(contextText)}</code></p>` : ''}
                    <div class="grammar-results__actions">
                        <button
                            type="button"
                            class="btn btn-sm btn-outline"
                            data-grammar-action="highlight"
                            data-field="${escapeHtml(fieldId)}"
                            data-match="${index}"
                        >Go to</button>
                        ${replacements}
                    </div>
                </li>
            `;
        }

        findFieldSnapshot(fieldId) {
            if (!this.lastSnapshot || !Array.isArray(this.lastSnapshot.fields)) return null;
            return this.lastSnapshot.fields.find((field) => field.id === fieldId) || null;
        }

        handleAction(event) {
            const btn = event.currentTarget;
            const action = btn.getAttribute('data-grammar-action');
            const fieldId = btn.getAttribute('data-field');
            const matchIndex = Number(btn.getAttribute('data-match'));
            const replacementIndex = Number(btn.getAttribute('data-replacement'));

            const field = this.findFieldSnapshot(fieldId);
            if (!field) return;

            const resultsSection = (this._lastResults || []).find((section) => section.id === fieldId);
            const match = resultsSection && resultsSection.matches
                ? resultsSection.matches[matchIndex]
                : null;
            if (!match) return;

            if (action === 'highlight') {
                this.highlightMatch(field, match);
                return;
            }

            if (action === 'apply') {
                const replacement = match.replacements && match.replacements[replacementIndex];
                if (!replacement || !replacement.value) return;
                this.applyReplacement(field, match, replacement.value);
                this.runCheck();
            }
        }

        highlightMatch(field, match) {
            if (field.id === 'content' && this.quill) {
                this.quill.setSelection(match.offset, match.length, 'user');
                this.quill.focus();
                return;
            }

            const input = field.element;
            if (!input || typeof input.setSelectionRange !== 'function') return;
            input.focus();
            input.setSelectionRange(match.offset, match.offset + match.length);
        }

        applyReplacement(field, match, replacement) {
            if (field.id === 'content' && this.quill) {
                this.quill.deleteText(match.offset, match.length, 'user');
                this.quill.insertText(match.offset, replacement, 'user');
                this.quill.setSelection(match.offset + replacement.length, 0, 'user');
                return;
            }

            const input = field.element;
            if (!input || typeof input.value !== 'string') return;
            const before = input.value.slice(0, match.offset);
            const after = input.value.slice(match.offset + match.length);
            input.value = before + replacement + after;
            const caret = match.offset + replacement.length;
            if (typeof input.setSelectionRange === 'function') {
                input.setSelectionRange(caret, caret);
            }
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }

        renderResults(results, truncated) {
            this._lastResults = results;
            if (!this.resultsEl) return;

            const totalIssues = results.reduce((sum, section) => sum + (section.matches?.length || 0), 0);
            this.resultsEl.hidden = false;
            this.resultsEl.className = 'grammar-results';

            if (!totalIssues) {
                let message = 'No spelling or grammar issues found.';
                if (truncated) {
                    message += ' Note: very long content was only partially checked.';
                }
                this.renderMessage(message, 'success');
                return;
            }

            const sectionsHtml = results
                .filter((section) => section.matches && section.matches.length)
                .map((section) => this.renderSection(section))
                .join('');

            const truncatedNote = truncated
                ? '<p class="grammar-results__note">Very long content was truncated for checking. Review the rest manually.</p>'
                : '';

            this.resultsEl.innerHTML = `
                <div class="grammar-results__header">
                    <strong>${totalIssues} issue${totalIssues === 1 ? '' : 's'} found</strong>
                    <button type="button" class="grammar-results__dismiss" aria-label="Dismiss results">&times;</button>
                </div>
                ${truncatedNote}
                <div class="grammar-results__sections">${sectionsHtml}</div>
            `;

            this.resultsEl.querySelector('.grammar-results__dismiss')?.addEventListener('click', () => {
                this.resultsEl.hidden = true;
            });

            this.resultsEl.querySelectorAll('[data-grammar-action]').forEach((btn) => {
                btn.addEventListener('click', (event) => this.handleAction(event));
            });
        }
    }

    window.GrammarChecker = GrammarChecker;
})();
