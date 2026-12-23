/**
 * Searchable multi-category selector.
 *
 * Progressive enhancement over a native `<select multiple>`: the native element
 * stays in the DOM as the single source of truth (form code keeps reading
 * `select.options` / `option.selected`), while this widget renders a searchable,
 * chip-based UI on top of it. Users can filter existing categories and add
 * custom ones inline.
 *
 * Usage: add `data-category-select` to a `<select multiple>` element. The widget
 * auto-initializes on DOMContentLoaded and re-renders whenever the select fires
 * a `change` or `categories:refresh` event (dispatch the latter after you
 * programmatically add/select options).
 */
(function () {
    'use strict';

    const IGNORED_VALUES = new Set(['', 'other']);

    function isSelectableOption(opt) {
        if (!opt || opt.disabled) return false;
        const v = String(opt.value || '').trim().toLowerCase();
        return !IGNORED_VALUES.has(v);
    }

    class CategorySelect {
        constructor(select) {
            this.select = select;
            this.open = false;
            this.query = '';
            const parsedMax = parseInt(select.dataset.categoryMax, 10);
            this.max = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 3;
            this.build();
            this.render();
            this.bind();
        }

        atLimit() {
            return this.selectedOptions().length >= this.max;
        }

        notifyLimit() {
            const msg = `You can select up to ${this.max} categories.`;
            if (window.toast && typeof window.toast.warning === 'function') {
                window.toast.warning(msg);
            }
            if (this.el && this.el.limit) {
                this.el.limit.textContent = msg;
                this.el.limit.style.display = 'block';
            }
        }

        build() {
            const wrap = document.createElement('div');
            wrap.className = 'cms';

            const control = document.createElement('div');
            control.className = 'cms-control';
            control.tabIndex = 0;

            const chips = document.createElement('div');
            chips.className = 'cms-chips';

            const search = document.createElement('input');
            search.type = 'text';
            search.className = 'cms-search';
            search.setAttribute('autocomplete', 'off');
            search.setAttribute('spellcheck', 'false');
            search.placeholder = 'Search or add a category…';

            const caret = document.createElement('i');
            caret.className = 'fas fa-chevron-down cms-caret';
            caret.setAttribute('aria-hidden', 'true');

            control.appendChild(chips);
            control.appendChild(search);
            control.appendChild(caret);

            const menu = document.createElement('div');
            menu.className = 'cms-menu';
            const options = document.createElement('div');
            options.className = 'cms-options';
            const addRow = document.createElement('button');
            addRow.type = 'button';
            addRow.className = 'cms-add';
            const empty = document.createElement('div');
            empty.className = 'cms-empty';
            empty.textContent = 'No categories found';
            const limit = document.createElement('div');
            limit.className = 'cms-limit';
            limit.style.display = 'none';
            menu.appendChild(options);
            menu.appendChild(addRow);
            menu.appendChild(empty);
            menu.appendChild(limit);

            wrap.appendChild(control);
            wrap.appendChild(menu);

            // Hide the native select but keep it in the DOM/form.
            // Drop `required` from the now-hidden control: browsers refuse to
            // submit a form with an invalid non-focusable required field
            // ("not focusable" error). Category presence is validated in JS
            // (contributor panel) and on the server.
            this.select.required = false;
            this.select.classList.add('cms-native-hidden');
            this.select.setAttribute('aria-hidden', 'true');
            this.select.tabIndex = -1;
            this.select.parentNode.insertBefore(wrap, this.select.nextSibling);

            this.el = { wrap, control, chips, search, caret, menu, options, addRow, empty, limit };
        }

        bind() {
            const { control, search, menu, addRow } = this.el;

            control.addEventListener('click', (e) => {
                if (e.target.closest('.cms-chip-remove')) return;
                this.openMenu();
                search.focus();
            });

            search.addEventListener('input', () => {
                this.query = search.value;
                this.openMenu();
                this.renderMenu();
            });

            search.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    this.handleEnter();
                } else if (e.key === 'Escape') {
                    this.closeMenu();
                } else if (e.key === 'Backspace' && !search.value) {
                    const selected = this.selectedOptions();
                    if (selected.length) this.toggleValue(selected[selected.length - 1].value, false);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    this.openMenu();
                }
            });

            addRow.addEventListener('click', () => this.addCustom(this.query.trim()));

            menu.addEventListener('click', (e) => {
                const optEl = e.target.closest('.cms-option');
                if (!optEl) return;
                this.toggleValue(optEl.dataset.value, !optEl.classList.contains('selected'));
                search.focus();
            });

            this._onDocClick = (e) => {
                if (!this.el.wrap.contains(e.target)) this.closeMenu();
            };
            document.addEventListener('click', this._onDocClick);

            // Re-render when external code mutates the native select.
            this.select.addEventListener('change', () => this.render());
            this.select.addEventListener('categories:refresh', () => this.render());
        }

        openMenu() {
            if (this.open) { this.renderMenu(); return; }
            this.open = true;
            this.el.menu.classList.add('show');
            this.el.wrap.classList.add('open');
            this.renderMenu();
        }

        closeMenu() {
            this.open = false;
            this.query = '';
            this.el.search.value = '';
            this.el.menu.classList.remove('show');
            this.el.wrap.classList.remove('open');
        }

        allOptions() {
            return Array.from(this.select.options).filter(isSelectableOption);
        }

        selectedOptions() {
            return this.allOptions().filter((o) => o.selected);
        }

        toggleValue(value, selected) {
            const opt = Array.from(this.select.options).find((o) => o.value === value);
            if (!opt) return;
            if (selected && !opt.selected && this.atLimit()) {
                this.notifyLimit();
                return;
            }
            opt.selected = !!selected;
            if (this.el && this.el.limit) this.el.limit.style.display = 'none';
            this.select.dispatchEvent(new Event('change', { bubbles: true }));
            this.render();
        }

        addCustom(name) {
            const clean = String(name || '').trim();
            if (!clean) return;
            const existing = Array.from(this.select.options)
                .find((o) => o.value.toLowerCase() === clean.toLowerCase());
            if (existing && existing.selected) { this.el.search.value = ''; this.query = ''; this.render(); return; }
            if (this.atLimit()) {
                this.notifyLimit();
                return;
            }
            if (existing) {
                existing.selected = true;
            } else {
                const opt = document.createElement('option');
                opt.value = clean;
                opt.textContent = clean;
                opt.selected = true;
                // Insert before any trailing "Other" option to keep ordering tidy.
                const other = Array.from(this.select.options).find((o) => String(o.value).toLowerCase() === 'other');
                if (other) this.select.insertBefore(opt, other);
                else this.select.appendChild(opt);
            }
            this.el.search.value = '';
            this.query = '';
            this.select.dispatchEvent(new Event('change', { bubbles: true }));
            this.render();
            this.el.search.focus();
        }

        handleEnter() {
            const q = this.query.trim();
            if (!q) return;
            const matches = this.filteredOptions();
            const exact = matches.find((o) => o.textContent.trim().toLowerCase() === q.toLowerCase());
            if (exact) {
                this.toggleValue(exact.value, !exact.selected);
            } else {
                this.addCustom(q);
            }
        }

        filteredOptions() {
            const q = this.query.trim().toLowerCase();
            const all = this.allOptions();
            if (!q) return all;
            return all.filter((o) => o.textContent.toLowerCase().includes(q));
        }

        render() {
            this.renderChips();
            if (this.open) this.renderMenu();
        }

        renderChips() {
            const { chips, search } = this.el;
            chips.innerHTML = '';
            const selected = this.selectedOptions();
            selected.forEach((o) => {
                const chip = document.createElement('span');
                chip.className = 'cms-chip';
                const label = document.createElement('span');
                label.textContent = o.textContent;
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'cms-chip-remove';
                remove.setAttribute('aria-label', `Remove ${o.textContent}`);
                remove.innerHTML = '&times;';
                remove.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.toggleValue(o.value, false);
                });
                chip.appendChild(label);
                chip.appendChild(remove);
                chips.appendChild(chip);
            });
            search.placeholder = selected.length ? 'Add another…' : 'Search or add a category…';
        }

        renderMenu() {
            const { options, addRow, empty } = this.el;
            const q = this.query.trim();
            const matches = this.filteredOptions();

            options.innerHTML = '';
            matches.forEach((o) => {
                const item = document.createElement('div');
                item.className = 'cms-option' + (o.selected ? ' selected' : '');
                item.dataset.value = o.value;
                item.setAttribute('role', 'option');
                const check = document.createElement('i');
                check.className = 'fas fa-check cms-option-check';
                const text = document.createElement('span');
                text.textContent = o.textContent;
                item.appendChild(check);
                item.appendChild(text);
                options.appendChild(item);
            });

            const limited = this.atLimit();
            const hasExact = matches.some((o) => o.textContent.trim().toLowerCase() === q.toLowerCase());
            if (q && !hasExact && !limited) {
                addRow.style.display = 'flex';
                addRow.innerHTML = `<i class="fas fa-plus"></i><span>Add &ldquo;${escapeHtml(q)}&rdquo;</span>`;
            } else {
                addRow.style.display = 'none';
            }

            empty.style.display = (!matches.length && !(q && !hasExact)) ? 'block' : 'none';

            if (this.el.limit) {
                if (limited) {
                    this.el.limit.textContent = `Maximum ${this.max} categories selected.`;
                    this.el.limit.style.display = 'block';
                } else {
                    this.el.limit.style.display = 'none';
                }
            }
        }
    }

    function escapeHtml(s) {
        return String(s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function initAll(root) {
        const scope = root || document;
        scope.querySelectorAll('select[data-category-select]').forEach((select) => {
            if (select.__cms) return;
            select.__cms = new CategorySelect(select);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => initAll());
    } else {
        initAll();
    }

    window.CategorySelect = CategorySelect;
    window.initCategorySelects = initAll;
})();
