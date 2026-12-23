class MentionSystem {
    constructor() {
        this.users = [];
        this.currentMentionStart = -1;
        this.currentMentionEnd = -1;
        this.mentionDropdown = null;
        this.activeTextarea = null;
        this.init();
    }

    async init() {
        await this.loadUsers();
        this.setupEventListeners();
        this.createMentionDropdown();
    }

    async loadUsers() {
        try {
            const response = await fetch('/api/users/search', {
                credentials: 'same-origin'
            });
            
            if (response.ok) {
                const data = await response.json();
                this.users = data.users || [];
            }
        } catch (error) {
            console.error('Error loading users for mentions:', error);
        }
    }

    setupEventListeners() {
        const safeClosest = (target, selector) => {
            if (!target) return null;
            if (target instanceof Element) return target.closest(selector);
            if (target.parentElement) return target.parentElement.closest(selector);
            return null;
        };

        // Listen for @ keypress in textareas and contenteditable elements
        document.addEventListener('keydown', (e) => {
            if (e.key === '@') {
                this.handleMentionTrigger(e);
            }
        });

        // Listen for typing after @
        document.addEventListener('input', (e) => {
            if (e.target.matches('textarea, [contenteditable="true"]')) {
                this.handleMentionInput(e);
            }
        });

        // Listen for clicks on existing mentions
        document.addEventListener('click', (e) => {
            if (e.target.classList.contains('mention')) {
                e.preventDefault();
                this.handleMentionClick(e.target);
            }
        });

        // Hide dropdown when clicking outside
        document.addEventListener('click', (e) => {
            if (!safeClosest(e.target, '.mention-dropdown') && !safeClosest(e.target, 'textarea, [contenteditable="true"]')) {
                this.hideMentionDropdown();
            }
        });
    }

    handleMentionTrigger(e) {
        const textarea = e.target;
        if (!textarea.matches('textarea, [contenteditable="true"]')) return;

        this.activeTextarea = textarea;
        const cursorPos = this.getCursorPosition(textarea);
        
        // Check if @ is at the beginning or after whitespace
        const textBeforeCursor = this.getTextBeforeCursor(textarea, cursorPos);
        const lastSpaceIndex = textBeforeCursor.lastIndexOf(' ');
        const textAfterLastSpace = textBeforeCursor.substring(lastSpaceIndex + 1);
        
        if (textAfterLastSpace === '' || textAfterLastSpace.match(/^@[a-zA-Z0-9_]*$/)) {
            this.currentMentionStart = cursorPos;
            this.currentMentionEnd = cursorPos;
            this.showMentionDropdown(textarea, cursorPos);
        }
    }

    handleMentionInput(e) {
        const textarea = e.target;
        if (this.currentMentionStart === -1) return;

        const cursorPos = this.getCursorPosition(textarea);
        const textBeforeCursor = this.getTextBeforeCursor(textarea, cursorPos);
        
        // Find the current mention text
        const mentionText = textBeforeCursor.substring(this.currentMentionStart);
        const mentionMatch = mentionText.match(/^@([a-zA-Z0-9_]*)/);
        
        if (mentionMatch) {
            this.currentMentionEnd = cursorPos;
            const searchTerm = mentionMatch[1].toLowerCase();
            this.filterAndShowMentions(searchTerm);
        } else {
            this.hideMentionDropdown();
        }
    }

    handleMentionClick(mentionElement) {
        const username = mentionElement.getAttribute('data-username');
        if (username) {
            window.location.href = `/user/${username}`;
        }
    }

    getCursorPosition(textarea) {
        if (textarea.tagName === 'TEXTAREA') {
            return textarea.selectionStart;
        } else {
            // For contenteditable elements
            const selection = window.getSelection();
            if (selection.rangeCount > 0) {
                const range = selection.getRangeAt(0);
                return range.startOffset;
            }
            return 0;
        }
    }

    getTextBeforeCursor(textarea, cursorPos) {
        if (textarea.tagName === 'TEXTAREA') {
            return textarea.value.substring(0, cursorPos);
        } else {
            // For contenteditable elements
            const textNode = textarea.firstChild;
            return textNode ? textNode.textContent.substring(0, cursorPos) : '';
        }
    }

    createMentionDropdown() {
        this.mentionDropdown = document.createElement('div');
        this.mentionDropdown.className = 'mention-dropdown d-none';
        document.body.appendChild(this.mentionDropdown);
        document.body.appendChild(this.mentionDropdown);
    }

    showMentionDropdown(textarea, cursorPos) {
        const rect = textarea.getBoundingClientRect();
        const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
        
        this.mentionDropdown.style.setProperty('--dropdown-top', (rect.bottom + scrollTop + 5) + 'px');
        this.mentionDropdown.style.setProperty('--dropdown-left', rect.left + 'px');
        this.mentionDropdown.classList.remove('d-none');
        this.mentionDropdown.classList.add('d-block');
        
        this.filterAndShowMentions('');
    }

    hideMentionDropdown() {
        if (this.mentionDropdown) {
            this.mentionDropdown.classList.remove('d-block');
            this.mentionDropdown.classList.add('d-none');
        }
        this.currentMentionStart = -1;
        this.currentMentionEnd = -1;
        this.activeTextarea = null;
    }

    filterAndShowMentions(searchTerm) {
        if (!this.mentionDropdown) return;

        const filteredUsers = this.users.filter(user => 
            user.username.toLowerCase().includes(searchTerm) ||
            user.display_name?.toLowerCase().includes(searchTerm)
        ).slice(0, 10); // Limit to 10 results

        this.mentionDropdown.innerHTML = '';
        filteredUsers.forEach((user) => {
            const option = document.createElement('div');
            option.className = 'mention-option';
            option.setAttribute('data-username', user.username);

            const avatarWrap = document.createElement('div');
            avatarWrap.className = 'mention-avatar';

            if (user.avatar) {
                const avatar = document.createElement('img');
                avatar.src = user.avatar;
                avatar.alt = user.username;
                avatarWrap.appendChild(avatar);
            } else {
                const icon = document.createElement('i');
                icon.className = 'fas fa-user';
                avatarWrap.appendChild(icon);
            }

            const info = document.createElement('div');
            info.className = 'mention-info';

            const usernameEl = document.createElement('div');
            usernameEl.className = 'mention-username';
            usernameEl.textContent = `@${user.username}`;

            const nameEl = document.createElement('div');
            nameEl.className = 'mention-name';
            nameEl.textContent = user.display_name || user.first_name || '';

            info.appendChild(usernameEl);
            info.appendChild(nameEl);

            option.appendChild(avatarWrap);
            option.appendChild(info);

            this.mentionDropdown.appendChild(option);
        });

        // mousedown on container so blur does not cancel selection; whole row is clickable
        if (!this._mentionMouseBound) {
            this._mentionMouseBound = true;
            this.mentionDropdown.addEventListener('mousedown', (e) => {
                const option = e.target.closest('.mention-option');
                if (!option) return;
                e.preventDefault();
                this.selectMention(option.getAttribute('data-username'));
            });
        }

        // Add keyboard navigation
        this.setupKeyboardNavigation();
    }

    selectMention(username) {
        if (!this.activeTextarea || this.currentMentionStart === -1) return;

        const mentionText = `@${username}`;
        
        if (this.activeTextarea.tagName === 'TEXTAREA') {
            const beforeMention = this.activeTextarea.value.substring(0, this.currentMentionStart);
            const afterMention = this.activeTextarea.value.substring(this.currentMentionEnd);
            this.activeTextarea.value = beforeMention + mentionText + afterMention;
            
            // Set cursor position after mention
            const newCursorPos = this.currentMentionStart + mentionText.length;
            this.activeTextarea.setSelectionRange(newCursorPos, newCursorPos);
        } else {
            // For contenteditable elements
            const range = document.createRange();
            range.setStart(this.activeTextarea.firstChild, this.currentMentionStart);
            range.setEnd(this.activeTextarea.firstChild, this.currentMentionEnd);
            range.deleteContents();
            
            const mentionSpan = document.createElement('span');
            mentionSpan.className = 'mention';
            mentionSpan.setAttribute('data-username', username);
            mentionSpan.textContent = mentionText;
            range.insertNode(mentionSpan);
            
            // Move cursor after mention
            range.setStartAfter(mentionSpan);
            range.setEndAfter(mentionSpan);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }

        this.hideMentionDropdown();
        this.activeTextarea.focus();
    }

    setupKeyboardNavigation() {
        let selectedIndex = -1;
        
        const handleKeyDown = (e) => {
            if (!this.mentionDropdown || this.mentionDropdown.classList.contains('d-none')) return;
            
            const options = this.mentionDropdown.querySelectorAll('.mention-option');
            
            switch (e.key) {
                case 'ArrowDown':
                    e.preventDefault();
                    selectedIndex = Math.min(selectedIndex + 1, options.length - 1);
                    this.highlightOption(options, selectedIndex);
                    break;
                case 'ArrowUp':
                    e.preventDefault();
                    selectedIndex = Math.max(selectedIndex - 1, 0);
                    this.highlightOption(options, selectedIndex);
                    break;
                case 'Enter':
                    e.preventDefault();
                    if (selectedIndex >= 0 && options[selectedIndex]) {
                        this.selectMention(options[selectedIndex].getAttribute('data-username'));
                    }
                    break;
                case 'Escape':
                    e.preventDefault();
                    this.hideMentionDropdown();
                    break;
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        
        // Remove listener when dropdown is hidden
        const originalHide = this.hideMentionDropdown.bind(this);
        this.hideMentionDropdown = () => {
            document.removeEventListener('keydown', handleKeyDown);
            originalHide();
        };
    }

    highlightOption(options, index) {
        options.forEach((option, i) => {
            option.classList.toggle('highlighted', i === index);
        });
    }

    // Method to process mentions in text and convert them to clickable elements
    processMentions(text) {
        return text.replace(/@([a-zA-Z0-9_]+)/g, (match, username) => {
            return `<span class="mention" data-username="${username}">${match}</span>`;
        });
    }

    // Method to extract mentions from text
    extractMentions(text) {
        const mentions = [];
        const mentionRegex = /@([a-zA-Z0-9_]+)/g;
        let match;
        
        while ((match = mentionRegex.exec(text)) !== null) {
            mentions.push(match[1]);
        }
        
        return [...new Set(mentions)]; // Remove duplicates
    }
}

// Initialize mention system when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    window.mentionSystem = new MentionSystem();
});
