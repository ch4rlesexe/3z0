/**
 * Client-side password policy — keep in sync with lib/password-strength.js
 */
(function (global) {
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

    function validatePasswordStrength(password, context) {
        context = context || {};
        if (!password || typeof password !== 'string') {
            return { ok: false, reason: 'Password is required.' };
        }
        if (password.length < 8) {
            return { ok: false, reason: 'Password must be at least 8 characters.' };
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
        if (COMMON_PASSWORDS.has(password.toLowerCase())) {
            return { ok: false, reason: 'This password is too common. Please choose a more unique password.' };
        }
        if (context.username) {
            const lower = password.toLowerCase();
            const uLower = String(context.username).toLowerCase();
            if (uLower.length >= 3 && lower.includes(uLower)) {
                return { ok: false, reason: 'Password must not contain your username.' };
            }
        }
        if (context.email) {
            const lower = password.toLowerCase();
            const localPart = String(context.email).split('@')[0].toLowerCase();
            if (localPart.length >= 3 && lower.includes(localPart)) {
                return { ok: false, reason: 'Password must not contain your email address.' };
            }
        }
        return { ok: true };
    }

    function getPasswordStrengthLevel(password) {
        let level = 0;
        if (password.length >= 8) level++;
        if (/[a-z]/.test(password)) level++;
        if (/[A-Z]/.test(password)) level++;
        if (/[0-9]/.test(password)) level++;
        if (/[^A-Za-z0-9]/.test(password)) level++;
        const labels = ['', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong'];
        return { level: Math.min(level, 4), label: labels[Math.min(level, 4)] || '' };
    }

    global.validatePasswordStrength = validatePasswordStrength;
    global.getPasswordStrengthLevel = getPasswordStrengthLevel;
})(typeof window !== 'undefined' ? window : global);
