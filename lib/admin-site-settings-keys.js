/**
 * Keys in site_settings that contain secret material. These must never be
 * returned in plaintext from list endpoints, and updates to them should be
 * subject to additional authorization (admin.superuser).
 */
const SECRET_SETTING_KEYS = new Set([
    'EMAIL_PASS', 'EMAIL_PASSWORD', 'EMAIL_HOST', 'EMAIL_PORT', 'EMAIL_USER', 'EMAIL_FROM_ADDRESS',
    'SMTP_PASS', 'SMTP_PASSWORD', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER',
    'JWT_SECRET', 'SESSION_SECRET', 'OAUTH_CLIENT_SECRET',
    'GOOGLE_CLIENT_SECRET', 'GITHUB_CLIENT_SECRET', 'DB_PASSWORD'
]);

/**
 * Allow-list of site_setting keys that admins may set via the admin UI.
 */
const EDITABLE_SETTING_KEYS = new Set([
    'site_name', 'site_tagline', 'site_description',
    'site_theme',
    'contact_requests_open', 'comment_moderation',
    'signup_open', 'email_verification_required',
    'maintenance_mode', 'maintenance_message',
    'ip_lockdown', 'announcement', 'announcement_enabled',
    'og_default_image', 'footer_text',
    'post_default_sort', 'comments_default_sort',
    'require_2fa_admins', 'require_2fa_all',
    'email_host', 'email_port', 'email_user', 'email_pass',
    'email_from_name', 'email_from_address', 'email_secure',
    'email_notifications_enabled',
    'email_notify_contact_reply', 'email_notify_new_user',
    'email_notify_comment', 'email_notify_mention', 'email_notify_follow',
    'admin_ip_lock_enabled', 'admin_ip_allowlist'
]);

function isSecretSettingKey(key) {
    if (!key) return false;
    const upper = String(key).toUpperCase();
    if (SECRET_SETTING_KEYS.has(upper)) return true;
    return /(_SECRET|_PASS|_PASSWORD|_TOKEN|_KEY)$/i.test(key);
}

function maskSecretValue(value) {
    if (value == null) return value;
    const s = String(value);
    if (s.length === 0) return '';
    return '••••••••';
}

module.exports = {
    SECRET_SETTING_KEYS,
    EDITABLE_SETTING_KEYS,
    isSecretSettingKey,
    maskSecretValue,
};