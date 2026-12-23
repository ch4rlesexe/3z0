/**
 * Serves the built frontend-2 shell for public reader routes.
 *
 * The React UI sets style attributes (motion, the landing stage) and GSAP
 * injects style elements. Those need style-src / style-src-attr
 * 'unsafe-inline' on this document only. Script policy stays as Helmet set
 * it: no inline event handlers, scripts only from this origin.
 *
 * The shell's own <head> carries generic site tags. A route that knows what
 * the page is about (an article) passes `meta`, and those tags are swapped
 * for page-specific ones (title, description, canonical, Open Graph, Twitter,
 * JSON-LD) so link previews and search results stay as they were with the
 * server-rendered pages.
 */
const fs = require('fs');
const path = require('path');

const shellIndex = path.join(__dirname, '..', 'public', 'app-shell', 'index.html');

function readerShellReady() {
    try {
        return fs.existsSync(shellIndex);
    } catch (_) {
        return false;
    }
}

function relaxStyleCsp(header) {
    return String(header)
        .split(';')
        .map((part) => {
            const p = part.trim();
            if (!p) return '';
            if (p.startsWith('style-src-attr')) return "style-src-attr 'unsafe-inline'";
            if (p.startsWith('style-src-elem')) return "style-src-elem 'self' 'unsafe-inline'";
            if (/^style-src(\s|$)/.test(p)) return "style-src 'self' 'unsafe-inline'";
            return p;
        })
        .filter(Boolean)
        .join('; ');
}

function escapeAttr(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** JSON for a <script type="application/ld+json"> block, safe inside HTML. */
function jsonForScript(value) {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .split(String.fromCharCode(0x2028)).join('\\u2028')
        .split(String.fromCharCode(0x2029)).join('\\u2029');
}

/**
 * Swap the shell's generic head tags for page-specific ones.
 *
 * @param {string} html
 * @param {object} meta
 * @param {string} meta.title
 * @param {string} [meta.shareTitle]  og:/twitter: title when it differs from <title>
 * @param {string} [meta.description]
 * @param {string} [meta.canonicalUrl]
 * @param {string} [meta.image]         Absolute URL for og:image / twitter:image
 * @param {string} [meta.type]          og:type (default "website")
 * @param {string} [meta.author]
 * @param {string[]} [meta.keywords]
 * @param {string} [meta.publishedTime] ISO date (articles)
 * @param {string} [meta.modifiedTime]  ISO date (articles)
 * @param {string} [meta.section]       Article section (category)
 * @param {string} [meta.robots]
 * @param {object} [meta.jsonLd]        Structured data object
 * @param {string} [nonce]              CSP nonce for the JSON-LD block
 */
function applyPageMeta(html, meta, nonce) {
    if (!meta || !meta.title) return html;
    let out = html
        .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
        .replace(/<meta\s+name="description"[^>]*>\s*/gi, '')
        .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, '');

    const tags = [`<title>${escapeAttr(meta.title)}</title>`];
    const add = (tag) => tags.push(tag);
    if (meta.description) add(`<meta name="description" content="${escapeAttr(meta.description)}" />`);
    if (meta.keywords && meta.keywords.length) {
        add(`<meta name="keywords" content="${escapeAttr(meta.keywords.slice(0, 24).join(', '))}" />`);
    }
    if (meta.author) add(`<meta name="author" content="${escapeAttr(meta.author)}" />`);
    add(`<meta name="robots" content="${escapeAttr(meta.robots || 'index, follow, max-image-preview:large')}" />`);
    if (meta.canonicalUrl) add(`<link rel="canonical" href="${escapeAttr(meta.canonicalUrl)}" />`);
    add(`<meta property="og:type" content="${escapeAttr(meta.type || 'website')}" />`);
    add('<meta property="og:site_name" content="3Z0" />');
    if (meta.canonicalUrl) add(`<meta property="og:url" content="${escapeAttr(meta.canonicalUrl)}" />`);
    add(`<meta property="og:title" content="${escapeAttr(meta.shareTitle || meta.title)}" />`);
    if (meta.description) add(`<meta property="og:description" content="${escapeAttr(meta.description)}" />`);
    if (meta.image) add(`<meta property="og:image" content="${escapeAttr(meta.image)}" />`);
    if (meta.publishedTime) add(`<meta property="article:published_time" content="${escapeAttr(meta.publishedTime)}" />`);
    if (meta.modifiedTime) add(`<meta property="article:modified_time" content="${escapeAttr(meta.modifiedTime)}" />`);
    if (meta.section) add(`<meta property="article:section" content="${escapeAttr(meta.section)}" />`);
    add(`<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}" />`);
    if (meta.canonicalUrl) add(`<meta name="twitter:url" content="${escapeAttr(meta.canonicalUrl)}" />`);
    add(`<meta name="twitter:title" content="${escapeAttr(meta.shareTitle || meta.title)}" />`);
    if (meta.description) add(`<meta name="twitter:description" content="${escapeAttr(meta.description)}" />`);
    if (meta.image) add(`<meta name="twitter:image" content="${escapeAttr(meta.image)}" />`);
    if (meta.jsonLd) {
        const nonceAttr = nonce ? ` nonce="${escapeAttr(nonce)}"` : '';
        add(`<script type="application/ld+json"${nonceAttr}>${jsonForScript(meta.jsonLd)}</script>`);
    }

    out = out.replace(/<\/head>/i, `    ${tags.join('\n    ')}\n  </head>`);
    return out;
}

/**
 * Send the shell. Returns false when the build is missing so the caller can
 * fall back to the legacy HTML page.
 *
 * `opts.adminBase` is only passed on staff panel routes, after
 * requireAdminAuth has run, so the panel's address is never published to
 * readers. Those pages are also marked noindex.
 */
function sendReaderShell(req, res, status = 200, meta = null, opts = {}) {
    if (!readerShellReady()) return false;
    let html = fs.readFileSync(shellIndex, 'utf8');
    if (meta) html = applyPageMeta(html, meta, res.locals && res.locals.cspNonce);
    if (opts && opts.adminBase) {
        const base = String(opts.adminBase).replace(/\/+$/, '') || '/admin';
        html = html.replace(
            /<head([^>]*)>/i,
            (open) => `${open}
    <meta name="z0-admin-base" content="${escapeAttr(base)}" />
    <meta name="robots" content="noindex, nofollow" />`
        );
    }
    if (opts && opts.noindex && !(opts && opts.adminBase)) {
        html = html.replace(/<head([^>]*)>/i, (open) => `${open}
    <meta name="robots" content="noindex, nofollow" />`);
    }
    const csp = res.getHeader('Content-Security-Policy');
    if (csp) res.setHeader('Content-Security-Policy', relaxStyleCsp(csp));
    res.status(status);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.send(html);
    return true;
}

module.exports = { readerShellReady, sendReaderShell, applyPageMeta };
