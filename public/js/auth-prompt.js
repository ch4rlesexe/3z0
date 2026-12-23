/**
 * Shared sign-in prompts (toast.confirm → /login) for pages that load
 * /js/notifications-toast.js before this script.
 */
(function (g) {
    'use strict';

    function loginRedirectUrl() {
        return '/login?redirect=' + encodeURIComponent(g.location.pathname + g.location.search);
    }

    async function toastAlertSafe(message, options) {
        if (g.toast && typeof g.toast.alert === 'function') {
            await g.toast.alert(message, options || {});
        } else {
            g.alert(message);
        }
    }

    async function notifyAuthRequired(detail) {
        const line = detail || 'Please log in first to use this feature.';
        const body = /^please log in first/i.test(String(line).trim())
            ? line
            : 'Please log in first. ' + line;
        if (g.toast && typeof g.toast.confirm === 'function') {
            const go = await g.toast.confirm(
                body + ' Open the sign-in page now?',
                { title: 'Sign in required', confirmText: 'Sign in', cancelText: 'Not now', confirmDanger: false }
            );
            if (go) g.location.href = loginRedirectUrl();
        } else if (g.toast && g.toast.warning) {
            g.toast.warning(body);
        } else {
            g.alert(body);
        }
    }

    async function ensureSignedIn(detailLine) {
        if (g.currentUser) return true;
        if (g.authManager && typeof g.authManager.loadCurrentUser === 'function') {
            try {
                await g.authManager.loadCurrentUser();
            } catch (_) { /* ignore */ }
        }
        if (g.authManager && g.authManager.currentUser) {
            g.currentUser = g.authManager.currentUser;
            return true;
        }
        try {
            const response = await fetch('/api/auth/me', { credentials: 'same-origin' });
            if (response.ok) {
                const userData = await response.json();
                g.currentUser = userData.user;
                return true;
            }
        } catch (_) { /* ignore */ }
        await notifyAuthRequired(detailLine || 'You need an account for this.');
        return false;
    }

    async function handleRestrictedApiError(response, errBody, signInDetail) {
        const msg = String((errBody && errBody.message) || '');
        if (response.status === 401) {
            g.currentUser = null;
            await notifyAuthRequired(signInDetail);
            return;
        }
        if (response.status === 403) {
            if (errBody && errBody.twoFactorEnrollmentRequired) {
                if (g.toast && g.toast.alert) {
                    await g.toast.alert(
                        msg || 'Two-factor authentication is required before you can continue.',
                        { title: 'Security' }
                    );
                }
                return;
            }
            if (/verification required|verify your email|email verification|not verified/i.test(msg)) {
                if (g.toast && g.toast.alert) {
                    await g.toast.alert(msg || 'Please verify your email to use this feature.', { title: 'Account' });
                }
                return;
            }
            if (/invalid token|session expired|access token|authentication required|log in|sign in/i.test(msg)) {
                g.currentUser = null;
                await notifyAuthRequired(signInDetail);
                return;
            }
            if (/could not be verified|refresh the page/i.test(msg)) {
                if (g.toast && g.toast.alert) {
                    await g.toast.alert(msg || 'Please refresh the page and try again.', { title: 'Request blocked' });
                }
                return;
            }
            if (g.toast && g.toast.error) {
                g.toast.error(msg || 'This action was blocked.');
            }
            return;
        }
        if (g.toast && g.toast.error) {
            g.toast.error(msg || 'Something went wrong.');
        }
    }

    g.authPrompt = {
        loginRedirectUrl,
        toastAlertSafe,
        notifyAuthRequired,
        ensureSignedIn,
        handleRestrictedApiError
    };
})(typeof window !== 'undefined' ? window : globalThis);
