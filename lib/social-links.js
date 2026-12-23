/**
 * Validate and normalize user social_links JSON payloads.
 */
const ALLOWED_SOCIAL_KEYS = [
    'twitter', 'x', 'github', 'linkedin', 'instagram', 'facebook',
    'youtube', 'tiktok', 'mastodon', 'bluesky', 'threads', 'dribbble',
    'behance', 'website', 'blog', 'pinterest', 'reddit', 'discord',
    'twitch', 'telegram', 'spotify', 'steam', 'medium', 'devto',
    'codepen', 'stackoverflow', 'snapchat', 'whatsapp', 'figma',
    'location',
];

const MAX_CUSTOM_LINKS = 10;
const MAX_CUSTOM_LINK_TITLE_LEN = 100;
const MAX_CUSTOM_LINK_URL_LEN = 300;

/**
 * Validate `custom_links: [{ title, url }]` — http(s) URLs only.
 * @param {unknown} raw
 * @returns {{ clean: Array<{title: string, url: string}>|null, error: string|null }}
 */
function sanitizeCustomLinks(raw) {
    if (raw == null) return { clean: null, error: null };
    if (!Array.isArray(raw)) return { clean: null, error: 'Invalid custom links data' };
    if (raw.length > MAX_CUSTOM_LINKS) {
        return { clean: null, error: `At most ${MAX_CUSTOM_LINKS} custom links are allowed` };
    }
    const clean = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            return { clean: null, error: 'Invalid custom link entry' };
        }
        const title = typeof item.title === 'string' ? item.title.trim() : '';
        const url = typeof item.url === 'string' ? item.url.trim() : '';
        if (!title || !url) return { clean: null, error: 'Custom links need a title and a URL' };
        if (title.length > MAX_CUSTOM_LINK_TITLE_LEN) {
            return { clean: null, error: 'Custom link title is too long' };
        }
        if (url.length > MAX_CUSTOM_LINK_URL_LEN) {
            return { clean: null, error: 'Custom link URL is too long' };
        }
        let parsed;
        try {
            parsed = new URL(url);
        } catch (_) {
            return { clean: null, error: 'Invalid custom link URL' };
        }
        if (!['http:', 'https:'].includes(parsed.protocol)) {
            return { clean: null, error: 'Custom link URLs must start with http:// or https://' };
        }
        clean.push({ title, url });
    }
    return { clean, error: null };
}

const MAX_SOCIAL_VALUE_LEN = 300;

/** @type {Record<string, (handle: string) => string>} */
const PLATFORM_PROFILE_URL = {
    github: (h) => `https://github.com/${h}`,
    twitter: (h) => `https://twitter.com/${h}`,
    x: (h) => `https://twitter.com/${h}`,
    instagram: (h) => `https://instagram.com/${h}`,
    linkedin: (h) => `https://linkedin.com/in/${h}`,
    facebook: (h) => `https://facebook.com/${h}`,
    youtube: (h) => `https://youtube.com/${h}`,
    tiktok: (h) => `https://tiktok.com/@${h.replace(/^@/, '')}`,
    mastodon: (h) => (h.includes('@') ? `https://${h.replace(/^@/, '')}` : `https://mastodon.social/@${h}`),
    bluesky: (h) => `https://bsky.app/profile/${h.replace(/^@/, '')}`,
    threads: (h) => `https://threads.net/@${h.replace(/^@/, '')}`,
    pinterest: (h) => `https://pinterest.com/${h}`,
    reddit: (h) => `https://reddit.com/user/${h}`,
    discord: (h) => (h.includes('discord.') ? `https://${h.replace(/^https?:\/\//i, '')}` : `https://discord.com/users/${h}`),
    dribbble: (h) => `https://dribbble.com/${h}`,
    behance: (h) => `https://behance.net/${h}`,
    devto: (h) => `https://dev.to/${h}`,
    medium: (h) => `https://medium.com/@${h.replace(/^@/, '')}`,
    codepen: (h) => `https://codepen.io/${h}`,
    stackoverflow: (h) => `https://stackoverflow.com/users/${h}`,
    twitch: (h) => `https://twitch.tv/${h}`,
    telegram: (h) => `https://t.me/${h.replace(/^@/, '')}`,
    snapchat: (h) => `https://snapchat.com/add/${h}`,
    whatsapp: (h) => `https://wa.me/${h.replace(/\D/g, '')}`,
    spotify: (h) => `https://open.spotify.com/user/${h}`,
    steam: (h) => `https://steamcommunity.com/id/${h}`,
    figma: (h) => `https://figma.com/@${h.replace(/^@/, '')}`,
};

function safeSocialHandle(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim().replace(/^@/, '');
    if (!s) return '';
    return s.replace(/[^A-Za-z0-9_.\-/]/g, '').slice(0, 100);
}

function isHttpUrl(value) {
    return /^https?:\/\//i.test(String(value || '').trim());
}

/**
 * Turn a stored social value (handle or URL) into a safe https href for display.
 * @param {string} platform
 * @param {string} raw
 * @returns {string}
 */
function resolveSocialLinkHref(platform, raw) {
    if (raw == null || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || platform === 'location') return '';

    if (isHttpUrl(trimmed)) {
        try {
            const u = new URL(trimmed);
            if (['http:', 'https:'].includes(u.protocol)) return u.href;
        } catch (_) {
            return '';
        }
        return '';
    }

    if (platform === 'website' || platform === 'blog') {
        if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) {
            return `https://${trimmed.replace(/^\/+/, '')}`;
        }
        return '';
    }

    const handle = safeSocialHandle(trimmed);
    if (!handle) return '';

    const build = PLATFORM_PROFILE_URL[platform];
    if (build) return build(handle);

    return '';
}

/**
 * Normalize social_links for public profile display (handles + JSONB from Postgres).
 * @param {unknown} raw
 * @returns {Record<string, string|Array>}
 */
function normalizeSocialLinksForDisplay(raw) {
    const parsed = parseSocialLinksField(raw);
    const out = {};

    for (const [platform, value] of Object.entries(parsed)) {
        if (platform === 'custom_links') {
            if (Array.isArray(value)) {
                const safe = [];
                for (const item of value.slice(0, MAX_CUSTOM_LINKS)) {
                    const { clean } = sanitizeCustomLinks([item]);
                    if (clean) safe.push(clean[0]);
                }
                if (safe.length) out.custom_links = safe;
            }
            continue;
        }
        if (typeof value !== 'string' || !value.trim()) continue;
        if (platform === 'location') {
            out.location = value.trim();
            continue;
        }
        const href = resolveSocialLinkHref(platform, value);
        if (href) out[platform] = href;
    }

    return out;
}

/**
 * @param {object} socialLinks
 * @returns {{ clean: object|null, error: string|null }}
 */
function sanitizeSocialLinksInput(socialLinks) {
    if (!socialLinks || typeof socialLinks !== 'object' || Array.isArray(socialLinks)) {
        return { clean: null, error: 'Invalid social links data' };
    }

    const clean = {};
    for (const key of ALLOWED_SOCIAL_KEYS) {
        const raw = socialLinks[key];
        if (raw == null || raw === '') continue;
        if (typeof raw !== 'string') {
            return { clean: null, error: `Invalid value for social link "${key}"` };
        }
        const trimmed = raw.trim();
        if (trimmed.length > MAX_SOCIAL_VALUE_LEN) {
            return { clean: null, error: `Social link "${key}" is too long` };
        }
        if (/^https?:\/\//i.test(trimmed)) {
            try {
                const u = new URL(trimmed);
                if (!['http:', 'https:'].includes(u.protocol)) {
                    return { clean: null, error: `Invalid URL for "${key}"` };
                }
            } catch (_) {
                return { clean: null, error: `Invalid URL for "${key}"` };
            }
        } else if (/[<>\s"']/.test(trimmed)) {
            return { clean: null, error: `Invalid characters in "${key}"` };
        }
        clean[key] = trimmed;
    }

    const { clean: customLinks, error: customErr } = sanitizeCustomLinks(socialLinks.custom_links);
    if (customErr) return { clean: null, error: customErr };
    if (customLinks && customLinks.length) clean.custom_links = customLinks;

    const json = JSON.stringify(clean);
    if (json.length > 8000) {
        return { clean: null, error: 'Social links payload is too large' };
    }

    return { clean, error: null };
}

function parseSocialLinksField(raw) {
    if (!raw) return {};
    if (typeof raw === 'object' && !Array.isArray(raw)) return { ...raw };
    try {
        const parsed = JSON.parse(String(raw));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
        return {};
    }
}

module.exports = {
    ALLOWED_SOCIAL_KEYS,
    sanitizeSocialLinksInput,
    parseSocialLinksField,
    resolveSocialLinkHref,
    normalizeSocialLinksForDisplay,
};
