/**
 * Password strength validation utility.
 *
 * Enforces minimum complexity requirements beyond a simple length check.
 * Requirements:
 *   - At least 8 characters
 *   - At least one uppercase letter
 *   - At least one lowercase letter
 *   - At least one digit
 *   - Not a commonly-breached password (top ~200 list)
 *
 * Returns { ok: true } or { ok: false, reason: string }.
 */

/** Top ~50 most common passwords — quick local check before any DB save. */
const COMMON_PASSWORDS = new Set([
    'password', 'password1', 'password123', '12345678', '123456789',
    '1234567890', 'qwerty123', 'qwertyuiop', 'abc12345', 'abcdef123',
    'letmein01', 'welcome1', 'iloveyou1', 'sunshine1', 'princess1',
    'football1', 'charlie1', 'shadow123', 'master123', 'dragon123',
    'monkey123', 'trustno1', 'whatever1', 'passw0rd', 'p@ssword',
    'p@ssw0rd', 'password!', 'admin123', 'administrator', 'changeme',
    'changeme1', 'welcome123', 'login1234', 'qwerty1234', 'abc123456',
    '!@#$%^&*', 'aa123456', 'access14', 'iloveyou', '1q2w3e4r',
    '1qaz2wsx', 'baseball1', 'michael1', 'jordan23', 'superman1',
    'batman123', 'starwars1', 'hello123', 'freedom1', 'thunder1',
]);

/**
 * @param {string} password
 * @param {{ username?: string, email?: string }} [context]
 * @returns {{ ok: boolean, reason?: string }}
 */
function validatePasswordStrength(password, context = {}) {
    if (!password || typeof password !== 'string') {
        return { ok: false, reason: 'Password is required.' };
    }

    if (password.length < 8) {
        return { ok: false, reason: 'Password must be at least 8 characters.' };
    }

    // SEC-008: Cap length to prevent bcrypt CPU exhaustion from very long inputs.
    if (password.length > 128) {
        return { ok: false, reason: 'Password must be 128 characters or fewer.' };
    }

    if (!/[a-z]/.test(password)) {
        return { ok: false, reason: 'Password must contain at least one lowercase letter.' };
    }

    if (!/[A-Z]/.test(password)) {
        return { ok: false, reason: 'Password must contain at least one uppercase letter.' };
    }

    if (!/[0-9]/.test(password)) {
        return { ok: false, reason: 'Password must contain at least one number.' };
    }

    // Check against common passwords (case-insensitive)
    if (COMMON_PASSWORDS.has(password.toLowerCase())) {
        return { ok: false, reason: 'This password is too common. Please choose a more unique password.' };
    }

    // Check if password contains the username or email local part
    if (context.username) {
        const lower = password.toLowerCase();
        const uLower = context.username.toLowerCase();
        if (uLower.length >= 3 && lower.includes(uLower)) {
            return { ok: false, reason: 'Password must not contain your username.' };
        }
    }
    if (context.email) {
        const lower = password.toLowerCase();
        const localPart = context.email.split('@')[0].toLowerCase();
        if (localPart.length >= 3 && lower.includes(localPart)) {
            return { ok: false, reason: 'Password must not contain your email address.' };
        }
    }

    return { ok: true };
}

module.exports = { validatePasswordStrength };
