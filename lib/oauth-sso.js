/**
 * Helpers for OAuth / SSO (Google, GitHub) — email trust, redirects, naming.
 */

/**
 * Normalize a browser-supplied relative return path (?next=...) for SSO.
 * Rejects schemes, protocol-relative URLs, and non-root-relative paths.
 * @param {unknown} raw
 * @returns {string} Safe path beginning with '/', or ''.
 */
function sanitizeOAuthRelativeNext(raw) {
    if (typeof raw !== 'string') return '';
    let t = raw.trim();
    try {
        t = decodeURIComponent(t).trim();
    } catch (_) {
        return '';
    }
    if (!t || t.length > 512) return '';
    if (/[\r\n\u0000]/.test(t)) return '';
    if (t.includes('://') || t.startsWith('//') || t.startsWith('/\\') || t.startsWith('\\') || t.includes('\\')) return '';
    if (!t.startsWith('/')) return '';
    return t;
}

/** Strip control chars / HTML-ish markup from IdP display names before storage. */
function sanitizeOAuthDisplayName(raw, { max = 100 } = {}) {
    if (typeof raw !== 'string') return 'User';
    const cleaned = raw
        .replace(/[\u0000-\u001f\u007f<>`"']/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
    return cleaned || 'User';
}

/**
 * Human-facing display handle from IdP payload (avoid split() on undefined).
 */
function coerceDisplayParts(profile) {
    const name = profile && profile.name;
    const dnRaw = typeof profile.displayName === 'string' ? profile.displayName.trim() : '';
    if (dnRaw) {
        const dn = sanitizeOAuthDisplayName(dnRaw);
        const parts = dn.split(/\s+/).filter(Boolean);
        const first = sanitizeOAuthDisplayName(parts[0] || dn, { max: 50 });
        const last = sanitizeOAuthDisplayName(parts.length > 1 ? parts.slice(1).join(' ') : '', { max: 50 });
        return { displayName: dn, firstName: first === 'User' && parts[0] ? parts[0] : first, lastName: last === 'User' ? '' : last };
    }
    const given = name && typeof name.givenName === 'string' ? sanitizeOAuthDisplayName(name.givenName, { max: 50 }) : '';
    const family = name && typeof name.familyName === 'string' ? sanitizeOAuthDisplayName(name.familyName, { max: 50 }) : '';
    if (given || family) {
        const dn2 = sanitizeOAuthDisplayName(`${given} ${family}`.trim());
        return { displayName: dn2 || given || family || 'User', firstName: given || dn2 || 'User', lastName: family === 'User' ? '' : family };
    }
    const uname = typeof profile.username === 'string' ? sanitizeOAuthDisplayName(profile.username, { max: 50 }) : '';
    if (uname && uname !== 'User') {
        return { displayName: uname, firstName: uname, lastName: '' };
    }
    return { displayName: 'User', firstName: 'User', lastName: '' };
}

/**
 * Returns a canonical lowercased email from the IdP, or signals failure codes for passport callbacks.
 *
 * Trust model: Google — require email_verified. GitHub — require primary verified email only.
 *
 * @param {'google'|'github'} provider
 * @param {import('passport').Profile} profile
 * @returns {{ ok: true, email: string, photoUrl: string|null } | { ok: false, code: string }}
 */
function pickVerifiedOAuthEmail(provider, profile) {
    if (!profile) return { ok: false, code: 'oauth_failed' };

    const photoFromPassport =
        profile.photos && profile.photos[0] && typeof profile.photos[0].value === 'string'
            ? profile.photos[0].value.trim()
            : '';
    const jj = profile._json || {};

    if (provider === 'google') {
        const emails = profile.emails || [];
        const raw = emails[0] && typeof emails[0].value === 'string' ? emails[0].value.trim() : '';
        const verified = !!(profile._json && (profile._json.email_verified === true || profile._json.email_verified === 'true'));
        if (!raw || !verified) return { ok: false, code: raw ? 'oauth_unverified_email' : 'oauth_no_public_email' };
        const pic =
            photoFromPassport
            || (typeof jj.picture === 'string' && jj.picture.trim())
            || null;
        return { ok: true, email: raw.toLowerCase(), photoUrl: pic };
    }

    if (provider === 'github') {
        const list = Array.isArray(profile.emails) ? profile.emails : [];
        /** @type {{ value?: string; verified?: boolean; primary?: boolean }[]} */
        const emails = list;
        const primaryVerified = emails.find((e) => e && e.primary === true && e.verified === true && e.value);
        if (!primaryVerified || typeof primaryVerified.value !== 'string') {
            return { ok: false, code: 'oauth_unverified_email' };
        }
        const raw = primaryVerified.value.trim();
        if (!raw) return { ok: false, code: 'oauth_no_public_email' };
        const pic =
            photoFromPassport
            || (typeof jj.avatar_url === 'string' && jj.avatar_url.trim())
            || null;
        return { ok: true, email: raw.toLowerCase(), photoUrl: pic };
    }

    return { ok: false, code: 'oauth_failed' };
}

/**
 * Prompt values for Google's authorization screen (`prompt` query param).
 * Unset env → select_account for safer multi-account handoff on shared browsers.
 */
function googleOAuthPrompt() {
    const raw = process.env.GOOGLE_OAUTH_PROMPT;
    if (raw === undefined || raw === null) return 'select_account';
    const v = String(raw).trim();
    if (!v || v.toLowerCase() === 'none') return undefined;
    return v;
}

module.exports = {
    sanitizeOAuthRelativeNext,
    sanitizeOAuthDisplayName,
    coerceDisplayParts,
    pickVerifiedOAuthEmail,
    googleOAuthPrompt,
};
