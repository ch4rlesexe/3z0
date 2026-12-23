/**
 * HTML sanitizer for rich text (Quill output, comments, announcements) to prevent XSS.
 * Uses a strict allowlist of tags, attributes, and CSS classes.
 */
const sanitizeHtml = require('sanitize-html');

/**
 * Allow-list of Quill / editor CSS classes.
 * Anything not in this list is stripped from `class=""` attributes
 * to prevent CSS-based UI redressing and class-based attacks.
 */
const ALLOWED_CLASS_PREFIXES = ['ql-'];
const ALLOWED_CLASSES = new Set([
    'blockquote',
    'code-block',
    'image-wrapper',
    'video-wrapper',
    'post-content-image',
    'table-scroll',
    'text-center', 'text-left', 'text-right', 'text-justify'
]);

function filterClassAttr(value) {
    if (typeof value !== 'string') return undefined;
    const kept = value
        .split(/\s+/)
        .filter(Boolean)
        .filter(c =>
            ALLOWED_CLASSES.has(c) ||
            ALLOWED_CLASS_PREFIXES.some(p => c.startsWith(p))
        );
    return kept.length ? kept.join(' ') : undefined;
}

const SAFE_COLOR_RE = [
    /^[a-zA-Z]+$/,
    /^#[0-9a-fA-F]{3,8}$/,
    /^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/,
    /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*[\d.]+\s*\)$/,
];

function normalizeSafeColor(value) {
    const v = String(value || '').trim();
    if (!v) return '';
    return SAFE_COLOR_RE.some((re) => re.test(v)) ? v : '';
}

/**
 * Move color / background-color from style="" onto data-color / data-bg-color
 * so style-src-attr 'none' still allows display via CSSOM (image-fallback.js).
 */
function migrateStyleColorsToDataAttrs(attribs) {
    const out = { ...attribs };
    const style = typeof out.style === 'string' ? out.style : '';
    if (style) {
        const colorMatch = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
        const bgMatch = style.match(/(?:^|;)\s*background-color\s*:\s*([^;]+)/i);
        if (colorMatch && !out['data-color']) {
            const c = normalizeSafeColor(colorMatch[1]);
            if (c) out['data-color'] = c;
        }
        if (bgMatch && !out['data-bg-color']) {
            const c = normalizeSafeColor(bgMatch[1]);
            if (c) out['data-bg-color'] = c;
        }
    }
    delete out.style;
    if (out['data-color']) {
        const c = normalizeSafeColor(out['data-color']);
        if (c) out['data-color'] = c; else delete out['data-color'];
    }
    if (out['data-bg-color']) {
        const c = normalizeSafeColor(out['data-bg-color']);
        if (c) out['data-bg-color'] = c; else delete out['data-bg-color'];
    }
    return out;
}

const defaultOptions = {
    allowedTags: [
        'p', 'br', 'strong', 'em', 'u', 's', 'a', 'ul', 'ol', 'li',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code',
        'img', 'span', 'div', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'
    ],
    disallowedTagsMode: 'discard',
    allowedAttributes: {
        a: ['href', 'title', 'target', 'rel', 'class'],
        img: ['src', 'alt', 'title', 'width', 'height', 'class', 'loading', 'decoding'],
        // style is allowed only so transformTags can migrate colors → data-*; it is always stripped.
        span: ['class', 'style', 'data-color', 'data-bg-color'],
        div: ['class', 'style', 'data-color', 'data-bg-color'],
        p: ['class', 'style', 'data-color', 'data-bg-color'],
        blockquote: ['class'],
        pre: ['class'],
        code: ['class'],
        ul: ['class'],
        ol: ['class'],
        li: ['class'],
        table: ['class'],
        thead: ['class'],
        tbody: ['class'],
        tr: ['class'],
        th: ['class'],
        td: ['class'],
        h1: ['class'], h2: ['class'], h3: ['class'],
        h4: ['class'], h5: ['class'], h6: ['class']
    },
    // HTTP/HTTPS only — `mailto:` on anchors allowed explicitly below; no `data:` or `javascript:`.
    // Only color properties may appear on style= before transform migrates them
    // to data-color / data-bg-color (and strips style) for style-src-attr 'none'.
    allowedStyles: {
        '*': {
            color: SAFE_COLOR_RE,
            'background-color': SAFE_COLOR_RE,
        },
    },
    allowedSchemes: ['http', 'https'],
    allowedSchemesByTag: {
        a: ['http', 'https', 'mailto'],
        img: ['http', 'https']
    },
    // Include action/formaction/poster/background so URI-scheme policy covers
    // attributes historically used for javascript: / data: XSS bypasses.
    allowedSchemesAppliedToAttributes: ['href', 'src', 'cite', 'action', 'formaction', 'poster', 'background'],
    allowProtocolRelative: false,
    transformTags: {
        // Force every anchor to be safe:
        // - rel="noopener noreferrer nofollow ugc" to prevent reverse-tabnabbing
        //   and SEO abuse from user-submitted content.
        // - target="_blank" for external links.
        a: (tagName, attribs) => {
            const out = { ...attribs };
            if (out.class) {
                const filtered = filterClassAttr(out.class);
                if (filtered) out.class = filtered; else delete out.class;
            }
            out.rel = 'noopener noreferrer nofollow ugc';
            if (out.href && /^https?:\/\//i.test(out.href)) {
                out.target = '_blank';
            } else {
                delete out.target;
            }
            return { tagName: 'a', attribs: out };
        }
    },
    exclusiveFilter: (frame) => {
        // Drop elements whose href/src didn't make it through sanitization
        if (frame.tag === 'a' && !frame.attribs.href) return true;
        return false;
    }
};

// sanitize-html supports `filter` on attributes via transformTags, but for broad
// class-filtering across every tag we post-process by passing a custom allowedAttributes
// function. Unfortunately sanitize-html only accepts arrays for allowedAttributes,
// so we instead register a global transform for every tag that accepts `class`.
const classFilteringTags = Object.keys(defaultOptions.allowedAttributes);
classFilteringTags.forEach(tag => {
    if (tag === 'a') return; // handled by its own transform above
    const existing = defaultOptions.transformTags[tag];
    const migratesColors = tag === 'span' || tag === 'div' || tag === 'p';
    defaultOptions.transformTags[tag] = (tagName, attribs) => {
        let out = existing ? existing(tagName, attribs).attribs : { ...attribs };
        if (migratesColors) out = migrateStyleColorsToDataAttrs(out);
        if (out.class) {
            const filtered = filterClassAttr(out.class);
            if (filtered) out.class = filtered; else delete out.class;
        }
        return { tagName, attribs: out };
    };
});

/**
 * Sanitize HTML string for safe display.
 * @param {string} dirty - Raw HTML
 * @param {object} [options] - Override sanitize-html options for this call
 * @returns {string} Sanitized HTML
 */
function sanitize(dirty, options = {}) {
    if (typeof dirty !== 'string') return '';
    return sanitizeHtml(dirty, { ...defaultOptions, ...options });
}

/**
 * Strict sanitizer: plain text only, for fields that should never contain HTML
 * (e.g. usernames, display names, bios, titles when echoed in emails).
 * Strips tags only — does not entity-encode (& stays as &, not &amp;).
 * @param {string} dirty - Raw input
 * @returns {string} Text with all HTML stripped
 */
function sanitizeText(dirty) {
    if (typeof dirty !== 'string') return '';
    let out = dirty.replace(/\0/g, '');
    // Innermost-first (`[^<>]*`) so <scr<a>ipt> collapses to <script> then empty.
    for (let i = 0; i < 8; i++) {
        const next = out.replace(/<[^<>]*>/g, '');
        if (next === out) break;
        out = next;
    }
    return out.replace(/[<>]/g, '');
}

/**
 * Decode HTML entities in stored plain-text fields (legacy rows saved before
 * sanitizeText stopped entity-encoding via sanitize-html).
 * @param {string} text
 * @returns {string}
 */
function decodeHtmlEntities(text) {
    if (typeof text !== 'string') return '';
    return text
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/gi, "'")
        .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

module.exports = { sanitize, sanitizeHtml, sanitizeText, decodeHtmlEntities };
