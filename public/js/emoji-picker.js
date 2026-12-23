/**
 * Shared emoji picker — fixed-position popover, curated sets, search.
 * Fixes scroll-to-close while browsing, viewport clipping, and lost caret.
 */
(function () {
    let activePicker = null;
    let activeButton = null;
    let outsideHandler = null;
    let escHandler = null;
    let scrollHandler = null;
    let resizeHandler = null;
    let currentPickHandler = null;
    let savedSelection = null;

    const CATEGORIES = [
        {
            id: 'smileys',
            label: 'Smileys',
            emojis: [
                '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '😉', '😊',
                '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😙', '🥲', '😋', '😛', '😜',
                '🤪', '😝', '🤑', '🤗', '🤭', '🤫', '🤔', '🤐', '🤨', '😐', '😑', '😶',
                '😏', '😒', '🙄', '😬', '😮‍💨', '🤥', '😌', '😔', '😪', '🤤', '😴', '😷',
                '🤒', '🤕', '🤢', '🤮', '🥴', '😵', '🤯', '🤠', '🥳', '🥸', '😎', '🤓',
                '🧐', '😕', '😟', '🙁', '☹️', '😮', '😯', '😲', '😳', '🥺', '😦', '😧',
                '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓', '😩', '😫',
                '🥱', '😤', '😡', '😠', '🤬', '😈', '👿', '💀', '☠️', '💩', '🤡', '👹',
                '👺', '👻', '👽', '👾', '🤖', '👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌',
                '🤏', '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆', '🖕', '👇', '☝️',
                '👍', '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '👐', '🤲', '🤝', '🙏',
                '💪', '🦾', '🫀', '🧠', '👀', '👁️', '👅', '👄', '💋', '🩸',
            ],
        },
        {
            id: 'hearts',
            label: 'Hearts',
            emojis: [
                '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕',
                '💞', '💓', '💗', '💖', '💘', '💝', '💟', '♥️', '💌', '💋', '💯', '💢',
                '💥', '💫', '💦', '💨', '🕳️', '💬', '🗨️', '🗯️', '💭', '💤', '✨', '⭐',
                '🌟', '💫', '⚡', '🔥', '💥', '🎉', '🎊', '🎈', '🎁', '🏆', '🥇', '🥈',
                '🥉', '🏅', '🎖️', '🏵️', '🎗️', '🎫', '🎟️',
            ],
        },
        {
            id: 'nature',
            label: 'Nature',
            emojis: [
                '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮',
                '🐷', '🐸', '🐵', '🙈', '🙉', '🙊', '🐒', '🐔', '🐧', '🐦', '🐤', '🐣',
                '🐥', '🦆', '🦅', '🦉', '🦇', '🐺', '🐗', '🐴', '🦄', '🐝', '🪱', '🐛',
                '🦋', '🐌', '🐞', '🐜', '🪰', '🪲', '🪳', '🦟', '🦗', '🕷️', '🕸️', '🦂',
                '🐢', '🐍', '🦎', '🦖', '🦕', '🐙', '🦑', '🦐', '🦞', '🦀', '🐡', '🐠',
                '🐟', '🐬', '🐳', '🐋', '🦈', '🐊', '🐅', '🐆', '🦓', '🦍', '🦧', '🐘',
                '🌸', '💮', '🏵️', '🌹', '🥀', '🌺', '🌻', '🌼', '🌷', '🌱', '🪴', '🌲',
                '🌳', '🌴', '🌵', '🌾', '🌿', '☘️', '🍀', '🍁', '🍂', '🍃', '🌍', '🌎',
                '🌏', '🌐', '🗺️', '🧭', '🏔️', '⛰️', '🌋', '🗻', '🏕️', '🏖️', '🏜️', '🏝️',
            ],
        },
        {
            id: 'food',
            label: 'Food',
            emojis: [
                '🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐', '🍈', '🍒',
                '🍑', '🥭', '🍍', '🥥', '🥝', '🍅', '🍆', '🥑', '🥦', '🥬', '🥒', '🌶️',
                '🫑', '🌽', '🥕', '🫒', '🧄', '🧅', '🥔', '🍠', '🥐', '🥯', '🍞', '🥖',
                '🥨', '🧀', '🥚', '🍳', '🧈', '🥞', '🧇', '🥓', '🥩', '🍗', '🍖', '🦴',
                '🌭', '🍔', '🍟', '🍕', '🫓', '🥪', '🥙', '🧆', '🌮', '🌯', '🫔', '🥗',
                '🥘', '🫕', '🥫', '🍝', '🍜', '🍲', '🍛', '🍣', '🍱', '🥟', '🦪', '🍤',
                '🍙', '🍚', '🍘', '🍥', '🥠', '🥮', '🍢', '🍡', '🍧', '🍨', '🍦', '🥧',
                '🧁', '🍰', '🎂', '🍮', '🍭', '🍬', '🍫', '🍿', '🍩', '🍪', '🌰', '🥜',
                '🍯', '🥛', '🍼', '☕', '🫖', '🍵', '🧃', '🥤', '🧋', '🍶', '🍺', '🍻',
                '🥂', '🍷', '🥃', '🍸', '🍹', '🧉', '🍾', '🧊',
            ],
        },
        {
            id: 'activity',
            label: 'Activity',
            emojis: [
                '⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🏐', '🏉', '🥏', '🎱', '🪀', '🏓',
                '🏸', '🏒', '🏑', '🥍', '🏏', '🪃', '🥅', '⛳', '🪁', '🏹', '🎣', '🤿',
                '🥊', '🥋', '🎽', '🛹', '🛼', '🛷', '⛸️', '🥌', '🎿', '⛷️', '🏂', '🪂',
                '🏋️', '🤼', '🤸', '⛹️', '🤺', '🤾', '🏌️', '🏇', '🧘', '🏄', '🏊', '🤽',
                '🚣', '🧗', '🚴', '🚵', '🎪', '🎭', '🩰', '🎨', '🎬', '🎤', '🎧', '🎼',
                '🎹', '🥁', '🪘', '🎷', '🎺', '🪗', '🎸', '🪕', '🎻', '🎲', '♟️', '🎯',
                '🎳', '🎮', '🎰', '🧩',
            ],
        },
        {
            id: 'objects',
            label: 'Objects',
            emojis: [
                '⌚', '📱', '📲', '💻', '⌨️', '🖥️', '🖨️', '🖱️', '🖲️', '🕹️', '🗜️', '💽',
                '💾', '💿', '📀', '📼', '📷', '📸', '📹', '🎥', '📽️', '🎞️', '📞', '☎️',
                '📟', '📠', '📺', '📻', '🎙️', '🎚️', '🎛️', '🧭', '⏱️', '⏲️', '⏰', '🕰️',
                '⌛', '⏳', '📡', '🔋', '🔌', '💡', '🔦', '🕯️', '🪔', '🧯', '🛢️', '💸',
                '💵', '💴', '💶', '💷', '🪙', '💰', '💳', '💎', '⚖️', '🪜', '🧰', '🪛',
                '🔧', '🔨', '⚒️', '🛠️', '⛏️', '🪚', '🔩', '⚙️', '🪤', '🧱', '⛓️', '🧲',
                '🔫', '💣', '🧨', '🪓', '🔪', '🗡️', '⚔️', '🛡️', '🚬', '⚰️', '🪦', '⚱️',
                '🏺', '🔮', '📿', '🧿', '💈', '⚗️', '🔭', '🔬', '🕳️', '🩹', '🩺', '💊',
                '💉', '🩸', '🧬', '🦠', '🧫', '🧪', '🌡️', '🧹', '🪠', '🧺', '🧻', '🚽',
                '🚰', '🚿', '🛁', '🛀', '🧼', '🪥', '🪒', '🧽', '🪣', '🧴', '🛎️', '🔑',
                '🗝️', '🚪', '🪑', '🛋️', '🛏️', '🛌', '🧸', '🖼️', '🪞', '🪟', '🛍️', '🛒',
                '🎁', '🎈', '🎏', '🎀', '🪄', '🪅', '🎊', '🎉', '🎎', '🏮', '🎐', '🧧',
                '✉️', '📩', '📨', '📧', '💌', '📥', '📤', '📦', '🏷️', '🪧', '📪', '📫',
                '📬', '📭', '📮', '📯', '📜', '📃', '📄', '📑', '🧾', '📊', '📈', '📉',
                '🗒️', '🗓️', '📆', '📅', '🗑️', '📇', '🗃️', '🗳️', '🗄️', '📋', '📁', '📂',
                '🗂️', '🗞️', '📰', '📓', '📔', '📒', '📕', '📗', '📘', '📙', '📚', '📖',
                '🔖', '🧷', '🔗', '📎', '🖇️', '📐', '📏', '🧮', '📌', '📍', '✂️', '🖊️',
                '🖋️', '✒️', '🖌️', '🖍️', '📝', '✏️', '🔍', '🔎', '🔏', '🔐', '🔒', '🔓',
            ],
        },
        {
            id: 'symbols',
            label: 'Symbols',
            emojis: [
                '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕',
                '✅', '☑️', '✔️', '❌', '❎', '➕', '➖', '➗', '✖️', '♾️', '‼️', '⁉️',
                '❓', '❔', '❕', '❗', '〰️', '💱', '💲', '⚕️', '♻️', '⚜️', '🔱', '📛',
                '🔰', '⭕', '✅', '☑️', '✔️', '❌', '❎', '➰', '➿', '〽️', '✳️', '✴️',
                '❇️', '©️', '®️', '™️', '#️⃣', '*️⃣', '0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣',
                '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟', '🔠', '🔡', '🔢', '🔣', '🔤', '🅰️', '🆎',
                '🅱️', '🆑', '🆒', '🆓', 'ℹ️', '🆔', 'Ⓜ️', '🆕', '🆖', '🅾️', '🆗', '🅿️',
                '🆘', '🆙', '🆚', '🈁', '🈂️', '🈷️', '🈶', '🈯', '🉐', '🈹', '🈚', '🈲',
                '🉑', '🈸', '🈴', '🈳', '㊗️', '㊙️', '🈺', '🈵', '🔴', '🟠', '🟡', '🟢',
                '🔵', '🟣', '🟤', '⚫', '⚪', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '🟫',
                '⬛', '⬜', '◼️', '◻️', '◾', '◽', '▪️', '▫️', '🔶', '🔷', '🔸', '🔹',
                '🔺', '🔻', '💠', '🔘', '🔳', '🔲', '▪️', '▫️',
            ],
        },
    ];

    function closeActivePicker() {
        if (outsideHandler) {
            document.removeEventListener('mousedown', outsideHandler, true);
            outsideHandler = null;
        }
        if (escHandler) {
            document.removeEventListener('keydown', escHandler, true);
            escHandler = null;
        }
        if (scrollHandler) {
            window.removeEventListener('scroll', scrollHandler, true);
            scrollHandler = null;
        }
        if (resizeHandler) {
            window.removeEventListener('resize', resizeHandler, true);
            resizeHandler = null;
        }
        if (activePicker && activePicker.parentNode) {
            activePicker.parentNode.removeChild(activePicker);
        }
        if (activeButton) activeButton.classList.remove('emoji-toolbar-btn-active');
        activeButton = null;
        currentPickHandler = null;
        savedSelection = null;
        activePicker = null;
    }

    function uniqueEmojis(list) {
        const seen = new Set();
        const out = [];
        list.forEach((e) => {
            if (!e || seen.has(e)) return;
            seen.add(e);
            out.push(e);
        });
        return out;
    }

    function positionPicker(picker, button) {
        const rect = button.getBoundingClientRect();
        const margin = 8;
        const width = Math.min(360, window.innerWidth - margin * 2);
        picker.style.width = `${width}px`;
        picker.style.maxHeight = `${Math.min(420, window.innerHeight - margin * 2)}px`;

        // Force layout so we can measure height after content is in.
        picker.style.visibility = 'hidden';
        picker.style.left = '0px';
        picker.style.top = '0px';
        const ph = picker.offsetHeight || 320;
        const pw = picker.offsetWidth || width;

        let left = rect.left;
        if (left + pw > window.innerWidth - margin) {
            left = Math.max(margin, window.innerWidth - pw - margin);
        }
        if (left < margin) left = margin;

        const spaceBelow = window.innerHeight - rect.bottom - margin;
        const spaceAbove = rect.top - margin;
        let top;
        if (spaceBelow >= Math.min(ph, 240) || spaceBelow >= spaceAbove) {
            top = rect.bottom + 6;
            if (top + ph > window.innerHeight - margin) {
                top = Math.max(margin, window.innerHeight - ph - margin);
            }
        } else {
            top = Math.max(margin, rect.top - ph - 6);
        }

        picker.style.left = `${Math.round(left)}px`;
        picker.style.top = `${Math.round(top)}px`;
        picker.style.visibility = 'visible';
    }

    function buildPickerShell(onPick) {
        const picker = document.createElement('div');
        picker.className = 'emoji-picker-popover emoji-picker-popover--fixed';
        picker.setAttribute('role', 'dialog');
        picker.setAttribute('aria-label', 'Emoji picker');

        const header = document.createElement('div');
        header.className = 'emoji-picker-header';

        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'emoji-picker-search';
        search.placeholder = 'Search emoji…';
        search.setAttribute('aria-label', 'Search emoji');
        search.autocomplete = 'off';

        const tabs = document.createElement('div');
        tabs.className = 'emoji-picker-tabs';
        tabs.setAttribute('role', 'tablist');

        const body = document.createElement('div');
        body.className = 'emoji-picker-body';

        let activeCategory = CATEGORIES[0].id;

        function renderGrid(filterText) {
            body.innerHTML = '';
            const q = String(filterText || '').trim().toLowerCase();
            const sections = q
                ? CATEGORIES.map((cat) => ({
                    ...cat,
                    emojis: uniqueEmojis(cat.emojis).filter((e) => e.includes(q) || cat.label.toLowerCase().includes(q)),
                })).filter((cat) => cat.emojis.length)
                : CATEGORIES.filter((cat) => cat.id === activeCategory).map((cat) => ({
                    ...cat,
                    emojis: uniqueEmojis(cat.emojis),
                }));

            if (!sections.length) {
                const empty = document.createElement('div');
                empty.className = 'emoji-picker-empty';
                empty.textContent = 'No matches';
                body.appendChild(empty);
                return;
            }

            sections.forEach((cat) => {
                if (q) {
                    const title = document.createElement('div');
                    title.className = 'emoji-picker-section-title';
                    title.textContent = cat.label;
                    body.appendChild(title);
                }
                const grid = document.createElement('div');
                grid.className = 'emoji-picker-grid';
                const frag = document.createDocumentFragment();
                cat.emojis.forEach((emoji) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'emoji-picker-btn';
                    btn.textContent = emoji;
                    btn.dataset.emoji = emoji;
                    btn.setAttribute('aria-label', `Insert ${emoji}`);
                    frag.appendChild(btn);
                });
                grid.appendChild(frag);
                body.appendChild(grid);
            });
        }

        CATEGORIES.forEach((cat, idx) => {
            const tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'emoji-picker-tab' + (idx === 0 ? ' is-active' : '');
            tab.setAttribute('role', 'tab');
            tab.dataset.category = cat.id;
            tab.textContent = cat.emojis[0] || '•';
            tab.title = cat.label;
            tab.setAttribute('aria-label', cat.label);
            tab.addEventListener('click', () => {
                activeCategory = cat.id;
                tabs.querySelectorAll('.emoji-picker-tab').forEach((t) => t.classList.remove('is-active'));
                tab.classList.add('is-active');
                search.value = '';
                renderGrid('');
            });
            tabs.appendChild(tab);
        });

        search.addEventListener('input', () => {
            const q = search.value.trim();
            tabs.style.display = q ? 'none' : '';
            renderGrid(q);
        });

        body.addEventListener('click', (event) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            const btn = target.closest('.emoji-picker-btn');
            if (!btn) return;
            const chosen = btn.dataset.emoji || btn.textContent;
            if (!chosen || typeof currentPickHandler !== 'function') return;
            currentPickHandler(chosen);
            closeActivePicker();
        });

        header.appendChild(search);
        picker.appendChild(header);
        picker.appendChild(tabs);
        picker.appendChild(body);
        renderGrid('');
        return picker;
    }

    /**
     * @param {Element} targetButton
     * @param {(emoji: string) => void} onPick
     * @param {{ input?: HTMLTextAreaElement|HTMLInputElement }} [options]
     */
    function openEmojiPicker(targetButton, onPick, options) {
        if (!(targetButton instanceof Element) || typeof onPick !== 'function') return;
        if (activePicker && activeButton === targetButton) {
            closeActivePicker();
            return;
        }
        closeActivePicker();

        const input = options && options.input;
        if (input && typeof input.selectionStart === 'number') {
            savedSelection = {
                input,
                start: input.selectionStart,
                end: input.selectionEnd,
            };
        } else {
            savedSelection = null;
        }

        currentPickHandler = (emoji) => {
            if (savedSelection && savedSelection.input) {
                try {
                    const { input: el, start, end } = savedSelection;
                    el.focus();
                    if (typeof el.setSelectionRange === 'function') {
                        el.setSelectionRange(start, end);
                    }
                } catch (_) { /* ignore */ }
            }
            onPick(emoji);
        };

        const picker = buildPickerShell(onPick);
        document.body.appendChild(picker);
        activePicker = picker;
        activeButton = targetButton;
        activeButton.classList.add('emoji-toolbar-btn-active');
        positionPicker(picker, targetButton);

        outsideHandler = (event) => {
            const t = event.target;
            if (!activePicker) return;
            if (activePicker.contains(t) || targetButton.contains(t)) return;
            closeActivePicker();
        };
        escHandler = (event) => {
            if (event.key === 'Escape') closeActivePicker();
        };
        // Close on page scroll/resize, but ignore scrolls inside the picker itself.
        scrollHandler = (event) => {
            if (activePicker && event && activePicker.contains(event.target)) return;
            closeActivePicker();
        };
        resizeHandler = () => {
            if (activePicker && activeButton) positionPicker(activePicker, activeButton);
        };

        setTimeout(() => {
            document.addEventListener('mousedown', outsideHandler, true);
            document.addEventListener('keydown', escHandler, true);
            window.addEventListener('scroll', scrollHandler, true);
            window.addEventListener('resize', resizeHandler, true);
            const searchEl = picker.querySelector('.emoji-picker-search');
            if (searchEl) searchEl.focus();
        }, 0);
    }

    window.openEmojiPicker = openEmojiPicker;
    window.closeEmojiPicker = closeActivePicker;
})();
