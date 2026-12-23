const {
    TERMINAL_COMMAND_PERMISSIONS,
    TERMINAL_SELF_ONLY_COMMANDS,
    assertTerminalCommandPermission,
} = require('../lib/admin-terminal-rbac');

describe('admin terminal RBAC map', () => {
    it('maps ban/warn/publish commands to concrete permissions', () => {
        expect(TERMINAL_COMMAND_PERMISSIONS.get('ban')).toBe('users.ban');
        expect(TERMINAL_COMMAND_PERMISSIONS.get('warn')).toBe('users.ban');
        expect(TERMINAL_COMMAND_PERMISSIONS.get('postpublish')).toBe('posts.publish');
        expect(TERMINAL_COMMAND_PERMISSIONS.get('commentapprove')).toBe('comments.approve');
        expect(TERMINAL_COMMAND_PERMISSIONS.get('settingsget')).toBe('settings.manage');
    });

    it('treats help/whoami as self-only', () => {
        expect(TERMINAL_SELF_ONLY_COMMANDS.has('help')).toBe(true);
        expect(TERMINAL_SELF_ONLY_COMMANDS.has('whoami')).toBe(true);
    });

    it('denies unknown commands without a DB round-trip', async () => {
        const result = await assertTerminalCommandPermission('notarealcommand', 1);
        expect(result.ok).toBe(false);
        expect(result.message).toMatch(/Unknown or unauthorized/);
    });

    it('allows help without permission lookup side effects', async () => {
        const result = await assertTerminalCommandPermission('help', null);
        expect(result.ok).toBe(true);
    });
});
