// Admin Terminal Page JavaScript

class AdminTerminalPage {
    constructor() {
        this.commandHistory = [];
        this.historyIndex = -1;
        this.init();
    }

    init() {
        this.initTerminal();
    }

    initTerminal() {
        const form = document.getElementById('adminTerminalForm');
        const input = document.getElementById('adminTerminalInput');
        const output = document.getElementById('adminTerminalOutput');

        if (!form || !input || !output) {
            console.warn('AdminTerminalPage: Terminal elements not found, skipping init');
            return;
        }

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const raw = (input.value || '').trim();
            if (!raw) return;

            this.appendTerminalLine(output, `$ ${raw}`, 'admin-terminal-system');

            // Track history
            this.commandHistory.push(raw);
            this.historyIndex = this.commandHistory.length;

            input.value = '';

            try {
                const response = await window.adminPanel.fetchWithRetry('/api/admin/terminal/execute', {
                    method: 'POST',
                    body: JSON.stringify({ command: raw })
                });

                const text = await response.text();
                let data;
                try {
                    data = text ? JSON.parse(text) : null;
                } catch (parseErr) {
                    console.error('AdminTerminalPage: Failed to parse terminal JSON:', parseErr, 'Raw:', text);
                    data = null;
                }

                if (!response.ok || !data) {
                    const fallbackMsg = `Unexpected response from server (status ${response.status}).`;
                    this.appendTerminalLine(output, fallbackMsg, 'admin-terminal-error');
                    if (text) {
                        this.appendTerminalLine(
                            output,
                            text.slice(0, 200),
                            'admin-terminal-error'
                        );
                    }
                    return;
                }

                const message = data.message || 'No response message.';
                const lines = String(message).split('\n');
                const cssClass = data.success ? 'admin-terminal-success' : 'admin-terminal-error';
                lines.forEach(line => {
                    if (line.trim()) {
                        this.appendTerminalLine(output, line, cssClass);
                    }
                });
            } catch (err) {
                console.error('AdminTerminalPage: Terminal command error:', err);
                this.appendTerminalLine(
                    output,
                    'Failed to execute command. Please try again.',
                    'admin-terminal-error'
                );
            }
        });

        input.addEventListener('keydown', (e) => {
            if (this.commandHistory.length === 0) return;

            if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (this.historyIndex > 0) {
                    this.historyIndex -= 1;
                }
                input.value = this.commandHistory[this.historyIndex] || '';
                input.setSelectionRange(input.value.length, input.value.length);
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (this.historyIndex < this.commandHistory.length - 1) {
                    this.historyIndex += 1;
                    input.value = this.commandHistory[this.historyIndex] || '';
                } else {
                    this.historyIndex = this.commandHistory.length;
                    input.value = '';
                }
                input.setSelectionRange(input.value.length, input.value.length);
            }
        });
    }

    appendTerminalLine(outputEl, text, extraClass = '') {
        if (!outputEl) return;
        const line = document.createElement('div');
        line.className = `admin-terminal-line ${extraClass}`.trim();

        const content = document.createElement('span');
        content.textContent = text;
        line.appendChild(content);

        outputEl.appendChild(line);
        outputEl.scrollTop = outputEl.scrollHeight;
    }
}

// Initialize terminal page when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    const initTerminalPage = () => {
        if (window.adminPanel && window.adminPanel.isReady) {
            window.adminTerminalPage = new AdminTerminalPage();
        } else {
            setTimeout(initTerminalPage, 100);
        }
    };

    // Only initialize on the terminal page
    if (window.location.pathname.includes('terminal')) {
        setTimeout(initTerminalPage, 500);
    }
});

