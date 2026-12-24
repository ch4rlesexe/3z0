/**
 * Serves the built frontend (public/app-shell/index.html) for every page of the site.
 *
 * The React UI sets style attributes (motion, the landing stage) and GSAP
 * injects style elements. Those need style-src / style-src-attr
 * 'unsafe-inline' on this document only. Script policy stays as Helmet set
 * it: no inline event handlers, scripts only from this origin.
 *
 * The shell's own <head> carries generic site tags. A route that knows what
 * the page is about (an article) passes `meta`, and those tags are swapped
 * for page-specific ones (title, description, canonical, Open Graph, Twitter,
 * JSON-LD) for link previews and search results.
 */
const fs = require('fs');
const path = require('path');
const { getSiteIdentity } = require('./shared-site-settings-cache');
const { DEFAULT_SITE_NAME, DEFAULT_SITE_TAGLINE } = require('./site-settings');
const { getCanonicalBaseUrl } = require('./base-url');
const { resolveDefaultOpenGraphUrl } = require('./html-seo');
const { safeJsonForHtml } = require('./safe-json-html');

const shellIndex = path.join(__dirname, '..', 'public', 'app-shell', 'index.html');

let cached = { mtimeMs: 0, html: '' };

/** The built page, or null when the frontend has not been built. Read again when a new build replaces it. */
function readShell() {
    try {
        const { mtimeMs } = fs.statSync(shellIndex);
        if (mtimeMs !== cached.mtimeMs) cached = { mtimeMs, html: fs.readFileSync(shellIndex, 'utf8') };
        return cached.html;
    } catch (_) {
        return null;
    }
}

const NOT_BUILT_HTML = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Not built yet</title></head>'
    + '<body><p>The site has not been built yet. Run <code>npm run build:frontend</code> on the server.</p></body></html>';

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

/** Insert into <head>. A function replacement: titles may contain "$&" and the like. */
function addToHead(html, tags, { first = false } = {}) {
    const block = tags.join('\n    ');
    return first
        ? html.replace(/<head[^>]*>/i, (open) => `${open}\n    ${block}`)
        : html.replace(/<\/head>/i, () => `    ${block}\n  </head>`);
}

/**
 * Put the saved site name, tagline, theme and sign-up switch into the shell. The
 * app reads them from here (frontend/src/lib/site.ts), so they are right from the
 * first paint. Until staff change the name or tagline, the built-in head stays.
 *
 * @param {ReturnType<typeof getSiteIdentity>} site
 */
function applySiteIdentity(html, site) {
    const customTagline = site.site_tagline !== DEFAULT_SITE_TAGLINE ? site.site_tagline : '';
    const tags = [
        `<meta name="application-name" content="${escapeAttr(site.site_name)}" />`,
        `<meta name="z0-tagline" content="${escapeAttr(customTagline)}" />`,
        `<meta name="z0-signup" content="${site.signup_open === '0' ? 'closed' : 'open'}" />`,
    ];
    let out = html.replace(/<html([^>]*)>/i, (_, attrs) => `<html${attrs} data-site-theme="${escapeAttr(site.site_theme)}">`);
    if (site.site_name !== DEFAULT_SITE_NAME || customTagline) {
        const title = customTagline ? `${site.site_name} - ${customTagline}` : site.site_name;
        out = out
            .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
            .replace(/<meta\s+name="description"[^>]*>\s*/gi, '')
            .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, '');
        tags.push(
            `<title>${escapeAttr(title)}</title>`,
            `<meta name="description" content="${escapeAttr(site.site_tagline)}" />`,
            `<meta property="og:site_name" content="${escapeAttr(site.site_name)}" />`,
            `<meta property="og:title" content="${escapeAttr(title)}" />`,
            `<meta property="og:description" content="${escapeAttr(site.site_tagline)}" />`,
            '<meta property="og:type" content="website" />'
        );
    }
    return addToHead(out, tags);
}

/** The picture link previews show for pages that have none of their own. */
function addShareImage(html) {
    const image = resolveDefaultOpenGraphUrl(getCanonicalBaseUrl());
    if (!image) return html;
    return addToHead(html, [
        `<meta property="og:image" content="${escapeAttr(image)}" />`,
        '<meta name="twitter:card" content="summary_large_image" />',
    ]);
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
 * @param {string} [siteName]           og:site_name
 */
function applyPageMeta(html, meta, nonce, siteName = DEFAULT_SITE_NAME) {
    if (!meta || !meta.title) return html;
    const out = html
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
    add(`<meta property="og:site_name" content="${escapeAttr(siteName)}" />`);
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
        add(`<script type="application/ld+json"${nonceAttr}>${safeJsonForHtml(meta.jsonLd)}</script>`);
    }

    return addToHead(out, tags);
}

/**
 * Send the page.
 *
 * `opts.adminBase` is only passed on staff panel routes, after
 * requireAdminAuth has run, so the panel's address is never published to
 * readers. Those pages are also marked noindex.
 */
function sendReaderShell(req, res, status = 200, meta = null, opts = {}) {
    const shell = readShell();
    if (!shell) {
        console.error('public/app-shell/index.html is missing. Run: npm run build:frontend');
        res.status(503).set('Cache-Control', 'no-store').type('html').send(NOT_BUILT_HTML);
        return;
    }
    const site = getSiteIdentity();
    let html = applySiteIdentity(shell, site);
    if (!meta) html = addShareImage(html);
    else html = applyPageMeta(html, meta, res.locals && res.locals.cspNonce, site.site_name);
    const { adminBase, noindex } = opts || {};
    if (adminBase || noindex) {
        const tags = ['<meta name="robots" content="noindex, nofollow" />'];
        if (adminBase) {
            const base = String(adminBase).replace(/\/+$/, '') || '/admin';
            tags.unshift(`<meta name="z0-admin-base" content="${escapeAttr(base)}" />`);
        }
        html = addToHead(html, tags, { first: true });
    }
    const csp = res.getHeader('Content-Security-Policy');
    if (csp) res.setHeader('Content-Security-Policy', relaxStyleCsp(csp));
    res.status(status);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.send(html);
}

module.exports = { sendReaderShell, applyPageMeta, applySiteIdentity };
