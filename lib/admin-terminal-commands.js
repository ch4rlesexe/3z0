/**
 * Admin dashboard command terminal router (pure JS).
 * @module lib/admin-terminal-commands
 */

const crypto = require('crypto');
const pool = require('../config/database');
const { normalizeUsername } = require('./user-lookup');
const { assertTerminalCommandPermission } = require('./admin-terminal-rbac');
const { logStaffAction } = require('../utils/activityLogger');
const { bumpAndInvalidateUserSessions } = require('./session-invalidate');
const { applyBan, liftBan } = require('./account-restrictions');
const { getDriver, isPostgres } = require('./db-dialect');
const { sendContactReplyEmail } = require('../config/email');
const { logPunishmentHistory } = require('./log-punishment-history');
const { sha256Hex } = require('./sha256-hex');
const {
    ensureCanActOnUser,
    ensureCanAssignRole,
    ensureCanGrantRole,
    isUserPrivileged,
} = require('./admin-moderation-guards');
const { userHasPermission } = require('./permissions');
const {
    EDITABLE_SETTING_KEYS,
    isSecretSettingKey,
    maskSecretValue,
} = require('./admin-site-settings-keys');

async function findUserByIdentifier(identifier) {
    if (!identifier) return null;

    // Numeric identifier: treat as user ID
    if (/^\d+$/.test(identifier)) {
        const [users] = await pool.execute(
            'SELECT id, username, is_banned FROM users WHERE id = ?',
            [parseInt(identifier, 10)]
        );
        return users[0] || null;
    }

    const normalized = normalizeUsername(identifier);
    const [users] = await pool.execute(
        'SELECT id, username, is_banned FROM users WHERE LOWER(username) = ?',
        [normalized]
    );
    return users[0] || null;
}

async function executeAdminCommand(rawCommand, req) {
    const command = (rawCommand || '').trim();
    if (!command) {
        return {
            success: false,
            message: 'No command provided. Type /help for usage.'
        };
    }

    const parts = command.split(/\s+/);
    const keyword = parts[0].startsWith('/') ? parts[0].slice(1).toLowerCase() : parts[0].toLowerCase();
    const args = parts.slice(1);

    const permGate = await assertTerminalCommandPermission(keyword, req.user && req.user.id);
    if (!permGate.ok) {
        return { success: false, message: permGate.message };
    }

    switch (keyword) {
        case 'help':
            return {
                success: true,
                message:
                    'Available commands:\n' +
                    'User moderation:\n' +
                    '  /warn <user> <reason>\n' +
                    '  /ban <user> [reason]\n' +
                    '  /unban <user> [reason]\n' +
                    '  /tempban <user> <hours> <reason>\n' +
                    '  /clearwarnings <user>\n' +
                    '  /hidecontent <user>\n' +
                    '  /resetpassword <user>\n' +
                    '  /userdelete <user>\n' +
                    'User info:\n' +
                    '  /userinfo <user>\n' +
                    '  /find <query>\n' +
                    '  /exportusers\n' +
                    'Roles & permissions:\n' +
                    '  /addrole <user> <role>\n' +
                    '  /removerole <user> <role>\n' +
                    '  /listroles\n' +
                    '  /listuserroles <user>\n' +
                    'Posts & comments:\n' +
                    '  /postpublish <postId>\n' +
                    '  /postunpublish <postId>\n' +
                    '  /commentapprove <commentId>\n' +
                    '  /commenthide <commentId>\n' +
                    'Settings & system:\n' +
                    '  /settingsget <key>\n' +
                    '  /settingsset <key> <value>\n' +
                    '  /maintenance on|off\n' +
                    '  /iplockdown on|off\n' +
                    '  /announce <message>\n' +
                    '  /purgeanalytics <days>\n' +
                    '  /dbstats\n' +
                    '  /recentlogins\n' +
                    '  /whoami\n' +
                    '  /stats\n' +
                    'Contact:\n' +
                    '  /contactassign <reqId> [staffId]\n' +
                    '  /contactreply <reqId> <message>\n' +
                    '  /contactclose <reqId>\n' +
                    '  /listcontactstaff',
            };

        case 'whoami': {
            const u = req.user;
            return {
                success: true,
                message: `You are ${u.username} (id=${u.id}). Admin=${!!u.is_admin}`,
            };
        }

        case 'stats': {
            const [userStats] = await pool.execute(
                `SELECT 
                    COUNT(*) as total_users,
                    COUNT(CASE WHEN is_banned = 1 THEN 1 END) as banned_users
                 FROM users`
            );
            const [postStats] = await pool.execute(
                `SELECT 
                    COUNT(*) as total_posts,
                    COUNT(CASE WHEN status = 'published' THEN 1 END) as published_posts
                 FROM posts`
            );
            const u = userStats[0] || {};
            const p = postStats[0] || {};
            return {
                success: true,
                message:
                    `Users: ${u.total_users || 0} (banned: ${u.banned_users || 0})\n` +
                    `Posts: ${p.total_posts || 0} (published: ${p.published_posts || 0})`,
            };
        }

        case 'warn': {
            if (args.length < 2) {
                return { success: false, message: 'Usage: /warn <username|userId> <reason>' };
            }
            const identifier = args[0];
            const reason = args.slice(1).join(' ');

            const user = await findUserByIdentifier(identifier);
            if (!user) {
                return { success: false, message: `User '${identifier}' not found.` };
            }

            const guard = await ensureCanActOnUser(req, user.id);
            if (!guard.ok) return { success: false, message: guard.message };

            await logPunishmentHistory(user.id, req.user.id, 'warning', { reason }, req);

            try {
                await pool.execute(
                    `INSERT INTO notifications (user_id, from_user_id, type, title, message, created_at)
                     VALUES (?, ?, ?, ?, ?, NOW())`,
                    [user.id, req.user.id, 'warning', 'Warning Issued', `You have received a warning: ${reason}`]
                );
            } catch (notificationError) {
                console.error('Terminal: Error sending warning notification:', notificationError);
            }

            await logStaffAction(
                req.user.id,
                'warning_terminal',
                `Issued warning to user ${user.username} (${user.id})`,
                user.id,
                null,
                req,
                { reason }
            );

            return {
                success: true,
                message: `Warning issued to ${user.username} (${user.id}). Reason: ${reason}`,
            };
        }

        case 'clearwarnings': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /clearwarnings <username|userId>' };
            }
            const identifier = args[0];
            const user = await findUserByIdentifier(identifier);
            if (!user) {
                return { success: false, message: `User '${identifier}' not found.` };
            }

            const guard = await ensureCanActOnUser(req, user.id, { allowSelf: true });
            if (!guard.ok) return { success: false, message: guard.message };

            await pool.execute(
                `DELETE FROM punishment_history 
                 WHERE user_id = ? AND action_type = 'warning'`,
                [user.id]
            );

            await logStaffAction(
                req.user.id,
                'clear_warnings_terminal',
                `Cleared warnings for user ${user.username} (${user.id})`,
                user.id,
                null,
                req
            );

            return {
                success: true,
                message: `All warnings cleared for ${user.username} (${user.id}).`,
            };
        }

        case 'hidecontent': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /hidecontent <username|userId>' };
            }
            const identifier = args[0];
            const user = await findUserByIdentifier(identifier);
            if (!user) {
                return { success: false, message: `User '${identifier}' not found.` };
            }

            const guard = await ensureCanActOnUser(req, user.id);
            if (!guard.ok) return { success: false, message: guard.message };

            const userId = user.id;

            // Keep status_before_disable before status: MySQL evaluates SET assignments left-to-right.
            await pool.execute(
                `UPDATE posts SET status_before_disable = CASE WHEN staff_disabled = 1 THEN status_before_disable ELSE status END,
                 status = 'draft', staff_disabled = 1
                 WHERE author_id = ?`,
                [userId]
            );
            await pool.execute(`UPDATE comments SET is_hidden = 1 WHERE user_id = ?`, [userId]);
            await pool.execute(`UPDATE wall_messages SET is_hidden = 1 WHERE author_id = ?`, [userId]);

            await logStaffAction(
                req.user.id,
                'hide_user_content_terminal',
                `Hid all content from user ${user.username} (${user.id})`,
                userId,
                null,
                req
            );

            return {
                success: true,
                message: `All content from ${user.username} (${user.id}) has been hidden.`,
            };
        }

        case 'ban': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /ban <username|userId> [reason]' };
            }
            const identifier = args[0];
            const reason = args.slice(1).join(' ') || 'Banned via admin terminal';

            const user = await findUserByIdentifier(identifier);
            if (!user) {
                return { success: false, message: `User '${identifier}' not found.` };
            }

            const guard = await ensureCanActOnUser(req, user.id);
            if (!guard.ok) return { success: false, message: guard.message };

            await applyBan(user.id, { reason });
            await logPunishmentHistory(user.id, req.user.id, 'ban', { reason }, req);

            await logStaffAction(
                req.user.id,
                'user_banned_terminal',
                `Banned user ${user.username} (${user.id})`,
                user.id,
                null,
                req,
                { reason }
            );

            return {
                success: true,
                message: `User ${user.username} (${user.id}) has been banned. Reason: ${reason}`
            };
        }

        case 'unban': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /unban <username|userId> [reason]' };
            }
            const identifier = args[0];
            const reason = args.slice(1).join(' ') || 'Unbanned via admin terminal';

            const user = await findUserByIdentifier(identifier);
            if (!user) {
                return { success: false, message: `User '${identifier}' not found.` };
            }

            const guard = await ensureCanActOnUser(req, user.id);
            if (!guard.ok) return { success: false, message: guard.message };

            await liftBan(user.id);
            await logPunishmentHistory(user.id, req.user.id, 'unban', { reason }, req);

            await logStaffAction(
                req.user.id,
                'user_unbanned_terminal',
                `Unbanned user ${user.username} (${user.id})`,
                user.id,
                null,
                req,
                { reason }
            );

            return {
                success: true,
                message: `User ${user.username} (${user.id}) has been unbanned.`
            };
        }

        case 'tempban': {
            if (args.length < 2) {
                return { success: false, message: 'Usage: /tempban <username|userId> <hours> <reason>' };
            }
            const identifier = args[0];
            const hoursRaw = args[1];
            const durationHours = parseInt(hoursRaw, 10);
            if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24 * 365 * 5) {
                return { success: false, message: 'Duration hours must be a positive integer (max 5 years).' };
            }
            const reason = args.slice(2).join(' ') || `Temporary ban for ${durationHours}h via terminal`;

            const user = await findUserByIdentifier(identifier);
            if (!user) {
                return { success: false, message: `User '${identifier}' not found.` };
            }

            const guard = await ensureCanActOnUser(req, user.id);
            if (!guard.ok) return { success: false, message: guard.message };

            const banExpiresAt = new Date(Date.now() + durationHours * 60 * 60 * 1000);
            await applyBan(user.id, { reason, expiresAt: banExpiresAt });

            await logPunishmentHistory(user.id, req.user.id, 'temp_ban', {
                reason,
                duration_hours: durationHours,
                expires_at: banExpiresAt.toISOString(),
            }, req);

            await logStaffAction(
                req.user.id,
                'temp_ban_terminal',
                `Issued temporary ban to user ${user.username} (${user.id})`,
                user.id,
                null,
                req,
                {
                    reason,
                    duration_hours: durationHours,
                    expires_at: banExpiresAt.toISOString(),
                }
            );

            return {
                success: true,
                message: `Temporary ban applied to ${user.username} (${user.id}) for ${durationHours}h. Reason: ${reason}`,
            };
        }

        case 'addrole': {
            if (args.length < 2) {
                return { success: false, message: 'Usage: /addrole <username|userId> <roleName> [reason]' };
            }
            const identifier = args[0];
            const roleName = args[1];
            const reason = args.slice(2).join(' ') || 'Role added via admin terminal';

            const user = await findUserByIdentifier(identifier);
            if (!user) {
                return { success: false, message: `User '${identifier}' not found.` };
            }

            const [roles] = await pool.execute(
                'SELECT id, name FROM roles WHERE name = ?',
                [roleName]
            );
            if (roles.length === 0) {
                return { success: false, message: `Role '${roleName}' not found.` };
            }
            const role = roles[0];

            // Privilege-escalation guards, the same ones as POST /users/:id/roles
            const roleGuard = await ensureCanGrantRole(req, role.id, user.id);
            if (!roleGuard.ok) return { success: false, message: roleGuard.message };
            const actGuard = await ensureCanActOnUser(req, user.id, { allowSelf: true });
            if (!actGuard.ok) return { success: false, message: actGuard.message };

            const [existing] = await pool.execute(
                'SELECT id FROM user_roles WHERE user_id = ? AND role_id = ?',
                [user.id, role.id]
            );
            if (existing.length > 0) {
                return { success: false, message: `User already has role '${role.name}'.` };
            }

            await pool.execute(
                'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)',
                [user.id, role.id]
            );
            await bumpAndInvalidateUserSessions(user.id);

            await logStaffAction(
                req.user.id,
                'user_role_added_terminal',
                `Added role '${role.name}' to user ${user.username} (${user.id})`,
                user.id,
                role.id,
                req,
                { reason }
            );

            return {
                success: true,
                message: `Role '${role.name}' added to user ${user.username} (${user.id}).`
            };
        }

        case 'removerole': {
            if (args.length < 2) {
                return { success: false, message: 'Usage: /removerole <username|userId> <roleName> [reason]' };
            }
            const identifier = args[0];
            const roleName = args[1];
            const reason = args.slice(2).join(' ') || 'Role removed via admin terminal';

            const user = await findUserByIdentifier(identifier);
            if (!user) {
                return { success: false, message: `User '${identifier}' not found.` };
            }

            const [roles] = await pool.execute(
                'SELECT id, name FROM roles WHERE name = ?',
                [roleName]
            );
            if (roles.length === 0) {
                return { success: false, message: `Role '${roleName}' not found.` };
            }
            const role = roles[0];

            // Privilege-escalation guards, the same ones as DELETE /users/:id/roles/:roleId
            const roleGuard = await ensureCanAssignRole(req, role.id);
            if (!roleGuard.ok) return { success: false, message: roleGuard.message };
            const actGuard = await ensureCanActOnUser(req, user.id, { allowSelf: true });
            if (!actGuard.ok) return { success: false, message: actGuard.message };

            const [result] = await pool.execute(
                'DELETE FROM user_roles WHERE user_id = ? AND role_id = ?',
                [user.id, role.id]
            );

            if (result.affectedRows === 0) {
                return { success: false, message: `User does not have role '${role.name}'.` };
            }
            await bumpAndInvalidateUserSessions(user.id);

            await logStaffAction(
                req.user.id,
                'user_role_removed_terminal',
                `Removed role '${role.name}' from user ${user.username} (${user.id})`,
                user.id,
                role.id,
                req,
                { reason }
            );

            return {
                success: true,
                message: `Role '${role.name}' removed from user ${user.username} (${user.id}).`
            };
        }

        case 'postpublish': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /postpublish <postId>' };
            }
            const id = parseInt(args[0], 10);
            if (!Number.isFinite(id)) {
                return { success: false, message: 'postId must be a number.' };
            }

            const [result] = await pool.execute(
                'UPDATE posts SET status = \'published\', staff_disabled = 0 WHERE id = ?',
                [id]
            );

            if (result.affectedRows === 0) {
                return { success: false, message: `Post ${id} not found.` };
            }

            await logStaffAction(
                req.user.id,
                'post_published_terminal',
                `Published post ${id}`,
                null,
                id,
                req
            );

            return { success: true, message: `Post ${id} published.` };
        }

        case 'postunpublish': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /postunpublish <postId>' };
            }
            const id = parseInt(args[0], 10);
            if (!Number.isFinite(id)) {
                return { success: false, message: 'postId must be a number.' };
            }

            const [result] = await pool.execute(
                'UPDATE posts SET status = \'draft\' WHERE id = ?',
                [id]
            );

            if (result.affectedRows === 0) {
                return { success: false, message: `Post ${id} not found.` };
            }

            await logStaffAction(
                req.user.id,
                'post_unpublished_terminal',
                `Unpublished post ${id}`,
                null,
                id,
                req
            );

            return { success: true, message: `Post ${id} set to draft.` };
        }

        case 'commentapprove': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /commentapprove <commentId>' };
            }
            const id = parseInt(args[0], 10);
            if (!Number.isFinite(id)) {
                return { success: false, message: 'commentId must be a number.' };
            }

            const [result] = await pool.execute(
                'UPDATE comments SET is_approved = 1, is_hidden = 0 WHERE id = ?',
                [id]
            );
            if (result.affectedRows === 0) {
                return { success: false, message: `Comment ${id} not found.` };
            }

            await logStaffAction(
                req.user.id,
                'comment_approved_terminal',
                `Approved comment ${id}`,
                null,
                id,
                req
            );

            return { success: true, message: `Comment ${id} approved.` };
        }

        case 'commenthide': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /commenthide <commentId>' };
            }
            const id = parseInt(args[0], 10);
            if (!Number.isFinite(id)) {
                return { success: false, message: 'commentId must be a number.' };
            }

            const [result] = await pool.execute(
                'UPDATE comments SET is_hidden = 1 WHERE id = ?',
                [id]
            );
            if (result.affectedRows === 0) {
                return { success: false, message: `Comment ${id} not found.` };
            }

            await logStaffAction(
                req.user.id,
                'comment_hidden_terminal',
                `Hid comment ${id}`,
                null,
                id,
                req
            );

            return { success: true, message: `Comment ${id} hidden.` };
        }

        case 'settingsget': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /settingsget <key>' };
            }
            const key = args[0];
            const [rows] = await pool.execute(
                'SELECT value FROM site_settings WHERE `key` = ?',
                [key]
            );
            if (rows.length === 0) {
                return { success: false, message: `Setting '${key}' not found.` };
            }
            // Never echo secret settings (e.g. SMTP password) to the terminal.
            const value = isSecretSettingKey(key) ? maskSecretValue(rows[0].value) : rows[0].value;
            return { success: true, message: `${key} = ${value}` };
        }

        case 'settingsset': {
            if (args.length < 2) {
                return { success: false, message: 'Usage: /settingsset <key> <value>' };
            }
            const key = args[0];
            const value = args.slice(1).join(' ');

            if (!EDITABLE_SETTING_KEYS.has(key)) {
                return { success: false, message: `Setting '${key}' is not editable via terminal. Allowed keys: ${Array.from(EDITABLE_SETTING_KEYS).join(', ')}` };
            }
            if (isSecretSettingKey(key)) {
                const canManageSecrets = await userHasPermission(req.user.id, 'settings.manage_secret')
                    || await userHasPermission(req.user.id, 'admin.superuser');
                if (!canManageSecrets) {
                    return {
                        success: false,
                        message: `Permission settings.manage_secret required to change '${key}'.`,
                    };
                }
                if (process.env.NODE_ENV === 'production' && key === 'email_pass') {
                    return {
                        success: false,
                        message: 'email_pass cannot be changed from the terminal in production. Set EMAIL_PASS in the environment.',
                    };
                }
                if (!value || value === '••••••••') {
                    return { success: false, message: 'Refusing to store an empty or masked secret.' };
                }
            }
            if (key === 'site_theme') {
                const { isValidThemeId, listThemes } = require('./site-themes');
                if (!isValidThemeId(value)) {
                    const ids = listThemes().map((t) => t.id).join(', ');
                    return { success: false, message: `Invalid theme '${value}'. Available: ${ids}` };
                }
            }
            if (value.length > 8000) {
                return { success: false, message: 'Value too long (max 8000 chars).' };
            }

            await pool.execute(
                'INSERT INTO site_settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
                [key, value]
            );
            try { await require('../lib/shared-site-settings-cache').invalidateSiteSettingsCache(); } catch (_) { /* ignore */ }
            if (String(key).startsWith('email_')) {
                try { require('../config/email').invalidateEmailCache(); } catch (_) { /* ignore */ }
            }

            await logStaffAction(
                req.user.id,
                'settings_updated_terminal',
                `Updated setting '${key}' via terminal`,
                null,
                null,
                req,
                { key }
            );

            return { success: true, message: `Setting '${key}' updated.` };
        }

        // Contact requests
        case 'contactassign': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /contactassign <requestId> [staffUserId|null]' };
            }
            const requestId = parseInt(args[0], 10);
            if (!Number.isFinite(requestId)) {
                return { success: false, message: 'requestId must be a number.' };
            }
            const assignedArg = args[1];
            const assignedTo = !assignedArg || assignedArg.toLowerCase() === 'null'
                ? null
                : parseInt(assignedArg, 10);
            if (assignedTo !== null && (!Number.isFinite(assignedTo) || assignedTo <= 0)) {
                return { success: false, message: 'staffUserId must be a positive integer or "null".' };
            }

            // Reuse same checks as API route
            if (assignedTo !== null) {
                const [staff] = await pool.execute(
                    `SELECT u.id FROM users u
                     JOIN user_roles ur ON u.id = ur.user_id
                     JOIN role_permissions rp ON ur.role_id = rp.role_id
                     JOIN permissions p ON rp.permission_id = p.id
                     WHERE p.name = 'contact.manage' AND u.id = ?`,
                    [assignedTo]
                );
                if (staff.length === 0) {
                    return { success: false, message: 'User does not have contact.manage permission.' };
                }
            }

            const [result] = await pool.execute(
                'UPDATE contact_requests SET assigned_to = ?, assigned_at = CASE WHEN ? IS NOT NULL THEN NOW() ELSE NULL END WHERE id = ?',
                [assignedTo, assignedTo, requestId]
            );
            if (result.affectedRows === 0) {
                return { success: false, message: `Contact request ${requestId} not found.` };
            }

            await logStaffAction(
                req.user.id,
                'contact_request_assigned_terminal',
                `Assigned contact request ${requestId} to ${assignedTo || 'unassigned'}`,
                assignedTo,
                requestId,
                req
            );

            return {
                success: true,
                message: assignedTo
                    ? `Contact request ${requestId} assigned to user ${assignedTo}.`
                    : `Contact request ${requestId} unassigned.`,
            };
        }

        case 'contactclose': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /contactclose <requestId>' };
            }
            const requestId = parseInt(args[0], 10);
            if (!Number.isFinite(requestId)) {
                return { success: false, message: 'requestId must be a number.' };
            }

            const [result] = await pool.execute(
                'UPDATE contact_requests SET status = ? WHERE id = ?',
                ['closed', requestId]
            );
            if (result.affectedRows === 0) {
                return { success: false, message: `Contact request ${requestId} not found.` };
            }

            await logStaffAction(
                req.user.id,
                'contact_request_status_terminal',
                `Marked contact request ${requestId} as closed`,
                null,
                requestId,
                req
            );

            return { success: true, message: `Contact request ${requestId} marked as closed.` };
        }

        case 'contactreply': {
            if (args.length < 2) {
                return { success: false, message: 'Usage: /contactreply <requestId> <message>' };
            }
            const requestId = parseInt(args[0], 10);
            if (!Number.isFinite(requestId)) {
                return { success: false, message: 'requestId must be a number.' };
            }
            const message = args.slice(1).join(' ').trim();
            if (!message) {
                return { success: false, message: 'Response message cannot be empty.' };
            }

            const [existing] = await pool.execute(
                'SELECT id, email, subject, thread_token FROM contact_requests WHERE id = ?',
                [requestId]
            );
            if (existing.length === 0) {
                return { success: false, message: `Contact request ${requestId} not found.` };
            }
            const reqRow = existing[0];

            await pool.execute(
                'INSERT INTO contact_request_responses (contact_request_id, responded_by, is_from_requester, message) VALUES (?, ?, 0, ?)',
                [requestId, req.user.id, message]
            );

            await logStaffAction(
                req.user.id,
                'contact_request_responded_terminal',
                `Responded to contact request ${requestId}`,
                null,
                requestId,
                req
            );

            if (reqRow.thread_token && reqRow.email) {
                // security fix to prevent Host Header Injection by forcing the .env variable
                const baseUrl = (process.env.BASE_URL || '').trim();
                if (!baseUrl) {
                    console.error('CRITICAL: BASE_URL is not defined in .env');
                    return {
                        success: true,
                        message: `Reply added to contact request ${requestId}, but email was skipped (BASE_URL not configured).`
                    };
                }
                const threadUrl = `${baseUrl.replace(/\/+$/, '')}/contact/thread/${reqRow.thread_token}`;
                try {
                    await sendContactReplyEmail(reqRow.email, reqRow.subject, message.trim(), threadUrl);
                } catch (emailErr) {
                    console.error('Terminal: Contact reply email failed:', emailErr);
                }
            }

            return { success: true, message: `Reply added to contact request ${requestId}.` };
        }

        // Listing helpers
        case 'listroles': {
            const [roles] = await pool.execute(
                `SELECT id, name, is_system_role 
                 FROM roles 
                 ORDER BY is_system_role DESC, name`
            );
            if (!roles || roles.length === 0) {
                return { success: true, message: 'No roles found.' };
            }
            const lines = roles.map(r => `${r.id}: ${r.name}${r.is_system_role ? ' (system)' : ''}`);
            return { success: true, message: lines.join('\n') };
        }

        case 'listuserroles': {
            if (args.length < 1) {
                return { success: false, message: 'Usage: /listuserroles <username|userId>' };
            }
            const user = await findUserByIdentifier(args[0]);
            if (!user) {
                return { success: false, message: `User '${args[0]}' not found.` };
            }
            const [roles] = await pool.execute(
                `SELECT r.id, r.name, r.is_system_role
                 FROM user_roles ur
                 JOIN roles r ON ur.role_id = r.id
                 WHERE ur.user_id = ?
                 ORDER BY r.is_system_role DESC, r.name`,
                [user.id]
            );
            if (!roles || roles.length === 0) {
                return { success: true, message: `User ${user.username} (${user.id}) has no roles.` };
            }
            const lines = roles.map(r => `${r.id}: ${r.name}${r.is_system_role ? ' (system)' : ''}`);
            return {
                success: true,
                message: `Roles for ${user.username} (${user.id}):\n` + lines.join('\n'),
            };
        }

        case 'listcontactstaff': {
            const [users] = await pool.execute(`
                SELECT DISTINCT u.id, u.username, u.display_name, u.email
                FROM users u
                INNER JOIN user_roles ur ON u.id = ur.user_id
                INNER JOIN role_permissions rp ON ur.role_id = rp.role_id
                INNER JOIN permissions p ON rp.permission_id = p.id AND p.name = 'contact.manage'
                WHERE (u.is_banned = 0 OR u.is_banned IS NULL)
                  AND (u.is_deactivated = 0 OR u.is_deactivated IS NULL)
                ORDER BY COALESCE(u.display_name, u.username), u.username
            `);
            if (!users || users.length === 0) {
                return { success: true, message: 'No contact-manage staff found.' };
            }
            const lines = users.map(
                u => `${u.id}: ${u.display_name || u.username} <${u.email}>`
            );
            return { success: true, message: lines.join('\n') };
        }

        case 'userinfo': {
            if (args.length < 1) return { success: false, message: 'Usage: /userinfo <username|userId>' };
            const user = await findUserByIdentifier(args[0]);
            if (!user) return { success: false, message: `User '${args[0]}' not found.` };

            const [details] = await pool.execute(
                `SELECT u.id, u.username, u.email, u.display_name, u.is_admin, u.is_banned, u.ban_reason,
                        u.is_deactivated, u.is_verified, u.email_verified, u.login_count, u.last_login_at,
                        u.created_at, u.registration_ip
                 FROM users u WHERE u.id = ?`, [user.id]
            );
            if (!details.length) return { success: false, message: 'User details not found.' };
            const d = details[0];

            const [roles] = await pool.execute(
                `SELECT r.name FROM roles r JOIN user_roles ur ON r.id = ur.role_id WHERE ur.user_id = ?`, [user.id]
            );
            const roleNames = roles.map(r => r.name).join(', ') || 'none';

            return {
                success: true,
                message:
                    `User: ${d.username} (id=${d.id})\n` +
                    `Email: ${d.email}\n` +
                    `Display: ${d.display_name || '—'}\n` +
                    `Roles: ${roleNames}\n` +
                    `Admin: ${d.is_admin ? 'Yes' : 'No'} | Verified: ${d.email_verified ? 'Yes' : 'No'}\n` +
                    `Banned: ${d.is_banned ? 'Yes' : 'No'}${d.ban_reason ? ' (' + d.ban_reason + ')' : ''}\n` +
                    `Deactivated: ${d.is_deactivated ? 'Yes' : 'No'}\n` +
                    `Newsletter Subscribed: ${d.newsletter_subscribed ? 'Yes' : 'No'}\n` +
                    `Logins: ${d.login_count || 0} | Last: ${d.last_login_at || 'never'}\n` +
                    `Created: ${d.created_at}\n` +
                    `Registration IP: ${d.registration_ip || '—'}`
            };
        }

        case 'userdelete': {
            if (args.length < 1) return { success: false, message: 'Usage: /userdelete <username|userId>' };
            const user = await findUserByIdentifier(args[0]);
            if (!user) return { success: false, message: `User '${args[0]}' not found.` };

            if (user.id === req.user.id) return { success: false, message: 'You cannot delete your own account via terminal.' };

            const guard = await ensureCanActOnUser(req, user.id);
            if (!guard.ok) return { success: false, message: guard.message };

            // Prevent removing the last privileged user (lockout protection).
            const targetPriv = await isUserPrivileged(user.id);
            if (targetPriv) {
                const [cnt] = await pool.execute(
                    `SELECT COUNT(DISTINCT ur.user_id) as cnt
                     FROM user_roles ur
                     JOIN role_permissions rp ON ur.role_id = rp.role_id
                     JOIN permissions p ON rp.permission_id = p.id
                     WHERE p.name = 'admin.access'`
                );
                const [flagCnt] = await pool.execute('SELECT COUNT(*) as cnt FROM users WHERE is_admin = 1');
                const adminCount = (cnt[0].cnt || 0) + (flagCnt[0].cnt || 0);
                if (adminCount <= 1) {
                    return { success: false, message: 'Refusing to delete the last remaining admin account.' };
                }
            }

            const [result] = await pool.execute('DELETE FROM users WHERE id = ?', [user.id]);
            if (result.affectedRows === 0) return { success: false, message: 'Delete failed — user may already be gone.' };

            await logStaffAction(req.user.id, 'user_deleted_terminal', `Permanently deleted user ${user.username} (${user.id})`, user.id, null, req);

            return { success: true, message: `User ${user.username} (${user.id}) has been permanently deleted.` };
        }

        case 'find': {
            if (args.length < 1) return { success: false, message: 'Usage: /find <query>' };
            const q = '%' + args.join(' ') + '%';
            const [users] = await pool.execute(
                `SELECT id, username, email, display_name, is_banned, is_deactivated, newsletter_subscribed
                 FROM users WHERE username LIKE ? OR email LIKE ? OR display_name LIKE ? LIMIT 10`,
                [q, q, q]
            );
            if (!users.length) return { success: true, message: 'No users found.' };
            const lines = users.map(u => {
                let flags = [];
                if (u.is_banned) flags.push('BANNED');
                if (u.is_deactivated) flags.push('DEACTIVATED');
                if (u.newsletter_subscribed) flags.push('SUBSCRIBED');
                return `${u.id}: ${u.username} (${u.display_name || '—'}) <${u.email}>${flags.length ? ' [' + flags.join(', ') + ']' : ''}`;
            });
            return { success: true, message: `Found ${users.length} user(s):\n` + lines.join('\n') };
        }

        case 'dbstats': {
            try {
                let tables;
                if (getDriver() === 'postgres') {
                    [tables] = await pool.execute(`
                        SELECT relname AS table_name,
                               COALESCE(n_live_tup, 0)::bigint AS table_rows,
                               ROUND((pg_total_relation_size(format('%I.%I', schemaname, relname)::regclass)::numeric) / 1024, 1) AS data_kb
                        FROM pg_stat_user_tables
                        WHERE schemaname = 'public'
                        ORDER BY n_live_tup DESC NULLS LAST
                    `);
                } else {
                    [tables] = await pool.execute(
                        `SELECT table_name, table_rows, ROUND(data_length / 1024, 1) as data_kb
                         FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_rows DESC`
                    );
                }
                const lines = tables.map(t => `${t.table_name}: ${t.table_rows || 0} rows (${t.data_kb || 0} KB)`);
                let extra = '';
                try {
                    const { getAnalyticsQueueStats } = require('./analytics-queue');
                    const q = await getAnalyticsQueueStats();
                    if (q) {
                        extra = `\n\nAnalytics Redis queues:\n` +
                            `  page_views: ${q.page_views} (failed ${q.failed.page_views})\n` +
                            `  events: ${q.events} (failed ${q.failed.events})\n` +
                            `  search_queries: ${q.search_queries} (failed ${q.failed.search_queries})`;
                    }
                } catch (_) { /* optional */ }
                return { success: true, message: `Database tables:\n` + lines.join('\n') + extra };
            } catch (e) {
                console.error('Terminal dbstats:', e);
                return { success: false, message: 'Could not fetch DB stats.' };
            }
        }

        case 'recentlogins': {
            try {
                const [logins] = await pool.execute(
                    `SELECT u.id, u.username, u.last_login_at, u.registration_ip
                     FROM users u WHERE u.last_login_at IS NOT NULL
                     ORDER BY u.last_login_at DESC LIMIT 10`
                );
                if (!logins.length) return { success: true, message: 'No login records found.' };
                const lines = logins.map(l => `${l.username} (${l.id}): ${l.last_login_at} from ${l.registration_ip || '—'}`);
                return { success: true, message: `Recent logins:\n` + lines.join('\n') };
            } catch (e) {
                console.error('Terminal recentlogins:', e);
                return { success: false, message: 'Could not load recent logins.' };
            }
        }

        case 'maintenance': {
            if (args.length < 1) return { success: false, message: 'Usage: /maintenance on|off' };
            const val = args[0].toLowerCase() === 'on' ? '1' : '0';
            await pool.execute(
                "INSERT INTO site_settings (`key`, value) VALUES ('maintenance_mode', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
                [val]
            );
            try { await require('../lib/shared-site-settings-cache').invalidateSiteSettingsCache(); } catch (_) { /* ignore */ }
            await logStaffAction(req.user.id, 'maintenance_toggle_terminal', `Maintenance mode ${val === '1' ? 'enabled' : 'disabled'} via terminal`, null, null, req);
            return { success: true, message: `Maintenance mode ${val === '1' ? 'ENABLED' : 'DISABLED'}.` };
        }

        case 'iplockdown': {
            if (args.length < 1) return { success: false, message: 'Usage: /iplockdown on|off' };
            const val = args[0].toLowerCase() === 'on' ? '1' : '0';
            await pool.execute(
                "INSERT INTO site_settings (`key`, value) VALUES ('admin_ip_lock_enabled', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
                [val]
            );
            try { await require('../lib/shared-site-settings-cache').invalidateSiteSettingsCache(); } catch (_) { /* ignore */ }
            await logStaffAction(req.user.id, 'ip_lockdown_toggle_terminal', `Admin IP lock ${val === '1' ? 'enabled' : 'disabled'} via terminal`, null, null, req);
            return { success: true, message: `Admin IP lockdown ${val === '1' ? 'ENABLED' : 'DISABLED'}. Manage allowed IPs in Settings.` };
        }

        case 'announce': {
            if (args.length < 1) return { success: false, message: 'Usage: /announce <message>' };
            const message = args.join(' ');
            await pool.execute(
                `INSERT INTO announcements (title, message, created_by, created_at) VALUES ('Announcement', ?, ?, NOW())`,
                [message, req.user.id]
            );
            await logStaffAction(req.user.id, 'announcement_terminal', `Created announcement via terminal`, null, null, req);
            return { success: true, message: `Announcement created: "${message}"` };
        }

        case 'purgeanalytics': {
            if (args.length < 1) return { success: false, message: 'Usage: /purgeanalytics <days>' };
            const days = parseInt(args[0], 10);
            if (!Number.isFinite(days) || days < 1) return { success: false, message: 'Days must be a positive number.' };

            let deleted = 0;
            const ALLOWED_TABLES = new Set(['post_analytics', 'page_views', 'user_engagement', 'post_view_dedup']);
            const tables = ['post_analytics', 'page_views', 'user_engagement', 'post_view_dedup'];
            for (const table of tables) {
                if (!ALLOWED_TABLES.has(table)) continue; // defense-in-depth
                try {
                    const sql = isPostgres()
                        ? `DELETE FROM ${table} WHERE created_at < (NOW() - (?::integer * INTERVAL '1 day'))`
                        : `DELETE FROM ${table} WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)`;
                    const [r] = await pool.execute(sql, [days]);
                    deleted += r.affectedRows || 0;
                } catch (e) {
                    console.warn(`purgeanalytics: delete from ${table} failed:`, e && e.message ? e.message : e);
                }
            }
            await logStaffAction(req.user.id, 'purge_analytics_terminal', `Purged analytics data older than ${days} days (${deleted} rows)`, null, null, req);
            return { success: true, message: `Purged ${deleted} analytics records older than ${days} days.` };
        }

        case 'resetpassword': {
            if (args.length < 1) return { success: false, message: 'Usage: /resetpassword <username|userId>' };
            const user = await findUserByIdentifier(args[0]);
            if (!user) return { success: false, message: `User '${args[0]}' not found.` };

            const guard = await ensureCanActOnUser(req, user.id);
            if (!guard.ok) return { success: false, message: guard.message };

            // Issue a one-time reset token and email the user a reset link.
            // Do NOT return plaintext passwords to the terminal caller — the
            // response is visible in browser history / logs.
            const resetToken = crypto.randomBytes(32).toString('hex');
            const resetTokenHash = sha256Hex(resetToken);
            const resetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
            try {
                await pool.execute(
                    'UPDATE users SET reset_token = ?, reset_token_expires = ?, token_version = COALESCE(token_version, 0) + 1 WHERE id = ?',
                    [resetTokenHash, resetExpires, user.id]
                );
            } catch (_) {
                await pool.execute(
                    'UPDATE users SET reset_token = ?, reset_token_expires = ? WHERE id = ?',
                    [resetTokenHash, resetExpires, user.id]
                );
            }

            try {
                const { sendTemplatedEmail } = require('../config/email');
                const [rows] = await pool.execute('SELECT email FROM users WHERE id = ?', [user.id]);
                const email = rows[0] && rows[0].email;
                if (email) {
                    const rawBase = (process.env.BASE_URL || '').trim();
                    if (!rawBase) {
                        console.error('Terminal resetpassword: BASE_URL is not configured — skipping email.');
                    } else {
                    const base = rawBase.replace(/\/$/, '');
                    const resetUrl = `${base}/reset-password#token=${resetToken}`;
                    await sendTemplatedEmail({
                        to: email,
                        subject: 'Password Reset by Administrator',
                        title: 'Password Reset',
                        preheader: 'An administrator initiated a password reset for your account.',
                        body: `
                            <h2>Password Reset</h2>
                            <p>An administrator has reset your password. Use the link below within 1 hour to choose a new password.</p>
                            <div class="btn-wrapper"><a href="${resetUrl}" class="btn">Reset Password</a></div>
                            <p style="color:#888;font-size:13px">If the button doesn't work, paste this link into your browser: ${resetUrl}</p>
                        `
                    });
                    } // end else
                }
            } catch (emailErr) {
                console.error('Terminal resetpassword email error:', emailErr);
            }

            await logStaffAction(req.user.id, 'password_reset_terminal', `Reset password for ${user.username} (${user.id})`, user.id, null, req);

            return { success: true, message: `Password reset email queued for ${user.username} (${user.id}). The user must complete the reset via the emailed link.` };
        }

        case 'exportusers': {
            // CSV-escape to prevent formula injection when opened in Excel/Sheets.
            // Fields starting with =, +, -, @, \t, \r are prefixed with a single-quote.
            const csvEsc = (v) => {
                let s = String(v == null ? '' : v).replace(/"/g, '""');
                if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
                return '"' + s + '"';
            };
            const [users] = await pool.execute(
                `SELECT u.id, u.username, u.email, u.display_name, u.created_at, u.newsletter_subscribed,
                        GROUP_CONCAT(r.name) as roles
                 FROM users u
                 LEFT JOIN user_roles ur ON u.id = ur.user_id
                 LEFT JOIN roles r ON ur.role_id = r.id
                 GROUP BY u.id ORDER BY u.id`
            );
            const header = 'id,username,email,display_name,created_at,newsletter_subscribed,roles';
            const rows = users.map(u => [u.id, u.username, u.email, u.display_name || '', u.created_at, u.newsletter_subscribed ? 1 : 0, u.roles || ''].map(csvEsc).join(','));
            return { success: true, message: header + '\n' + rows.join('\n') };
        }

        default:
            return {
                success: false,
                message: `Unknown command '${keyword}'. Type /help for a list of commands.`
            };
    }
}
module.exports = { executeAdminCommand, findUserByIdentifier };
