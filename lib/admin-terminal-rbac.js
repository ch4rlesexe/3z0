/**
 * Deny-by-default permission map for admin terminal slash commands.
 * Keep in sync with REST requirePermission() names.
 */
const { userHasPermission } = require('./permissions');

const TERMINAL_COMMAND_PERMISSIONS = new Map([
    ['warn', 'users.ban'],
    ['ban', 'users.ban'],
    ['unban', 'users.ban'],
    ['tempban', 'users.ban'],
    ['clearwarnings', 'users.ban'],
    ['hidecontent', 'users.ban'],
    ['resetpassword', 'users.manage'],
    ['userdelete', 'users.delete'],
    ['userinfo', 'users.view'],
    ['find', 'users.view'],
    ['exportusers', 'users.export'],
    ['addrole', 'users.manage_roles'],
    ['removerole', 'users.manage_roles'],
    ['listroles', 'users.view'],
    ['listuserroles', 'users.view'],
    ['postpublish', 'posts.publish'],
    ['postunpublish', 'posts.publish'],
    ['commentapprove', 'comments.approve'],
    ['commenthide', 'comments.edit'],
    ['settingsget', 'settings.manage'],
    ['settingsset', 'settings.manage'],
    ['maintenance', 'settings.manage'],
    ['iplockdown', 'settings.manage'],
    ['announce', 'announcements.manage'],
    ['purgeanalytics', 'analytics.manage'],
    ['dbstats', 'analytics.view'],
    ['recentlogins', 'system.logs'],
    ['stats', 'analytics.view'],
    ['contactassign', 'contact.manage'],
    ['contactclose', 'contact.manage'],
    ['contactreply', 'contact.manage'],
    ['listcontactstaff', 'contact.manage'],
]);

const TERMINAL_SELF_ONLY_COMMANDS = new Set(['help', 'whoami']);

/**
 * @param {string} keyword
 * @param {number|string|null|undefined} userId
 * @returns {Promise<{ ok: true } | { ok: false, message: string }>}
 */
async function assertTerminalCommandPermission(keyword, userId) {
    const key = String(keyword || '').toLowerCase();
    if (TERMINAL_SELF_ONLY_COMMANDS.has(key)) {
        return { ok: true };
    }
    const requiredPermission = TERMINAL_COMMAND_PERMISSIONS.get(key);
    if (!requiredPermission) {
        return {
            ok: false,
            message: `Unknown or unauthorized terminal command: /${key}`,
        };
    }
    const allowed = await userHasPermission(userId, requiredPermission)
        || await userHasPermission(userId, 'admin.superuser');
    if (!allowed) {
        return {
            ok: false,
            message: `Permission ${requiredPermission} required for /${key}.`,
        };
    }
    return { ok: true };
}

module.exports = {
    TERMINAL_COMMAND_PERMISSIONS,
    TERMINAL_SELF_ONLY_COMMANDS,
    assertTerminalCommandPermission,
};
