/**
 * HTML page serving helpers: disk cache, CSP nonce injection, sendHtml pipeline.
 * @module lib/send-html
 */

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const htmlFileCache = new Map(); // filepath -> { mtimeMs, content }
const HTML_CACHE_MAX_ENTRIES = 64;

function readHtmlCached(filepath) {
    try {
        const stat = fs.statSync(filepath);
        const cached = htmlFileCache.get(filepath);
        if (cached && cached.mtimeMs === stat.mtimeMs) {
            htmlFileCache.delete(filepath);
            htmlFileCache.set(filepath, cached);
            return cached.content;
        }
        const content = fs.readFileSync(filepath, 'utf8');
        if (htmlFileCache.size >= HTML_CACHE_MAX_ENTRIES) {
            const firstKey = htmlFileCache.keys().next().value;
            if (firstKey) htmlFileCache.delete(firstKey);
        }
        htmlFileCache.set(filepath, { mtimeMs: stat.mtimeMs, content });
        return content;
    } catch (err) {
        return null;
    }
}

function injectNonce(html, nonce) {
    return html
        .replace(/<script(\s[^>]*)?>/gi, (match, attrs) => {
            if (/\snonce=/i.test(match)) return match;
            const typeMatch = (attrs || '').match(/\stype\s*=\s*(["'])([^"']+)\1/i)
                || (attrs || '').match(/\stype\s*=\s*([^\s>]+)/i);
            if (typeMatch) {
                const t = String(typeMatch[2] || typeMatch[1] || '').trim().toLowerCase();
                if (t && t !== 'module' && t !== 'text/javascript' && t !== 'application/javascript' && t !== 'javascript') {
                    return match;
                }
            }
            return `<script${attrs || ''} nonce="${nonce}">`;
        })
        .replace(/<style(\s[^>]*)?>/gi, (match, attrs) => {
            if (/\snonce=/i.test(match)) return match;
            return `<style${attrs || ''} nonce="${nonce}">`;
        });
}

function injectCspNonceMeta(html, nonce) {
    if (!nonce || !html || html.includes('name="csp-nonce"')) return html;
    const esc = String(nonce).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const meta = `<meta name="csp-nonce" content="${esc}">`;
    if (/<head[^>]*>/i.test(html)) {
        return html.replace(/<head[^>]*>/i, (open) => open + meta);
    }
    return meta + html;
}

/**
 * @param {object} deps
 * @param {string} deps.publicDir
 * @param {string} deps.adminBasePath
 * @param {(req: import('express').Request) => string|null} deps.ensureCsrfToken
 * @param {(req: import('express').Request) => string} deps.getPublicBaseUrl
 * @param {(html: string, baseUrl: string) => string} deps.applyPublicHtmlSeo
 * @param {(html: string) => string} deps.injectAssetVersion
 * @param {(html: string) => string} deps.rewritePublicHtmlLinks
 */
function createSendHtml(deps) {
    const {
        publicDir,
        adminBasePath,
        ensureCsrfToken,
        getPublicBaseUrl,
        applyPublicHtmlSeo,
        injectAssetVersion,
        rewritePublicHtmlLinks,
    } = deps;

    function injectCsrfMeta(html, req) {
        if (!html || !req) return html;
        try {
            const token = ensureCsrfToken(req);
            if (!token) return html;
            const esc = String(token).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
            const meta = `<meta name="csrf-token" content="${esc}">`;
            if (html.includes('name="csrf-token"')) {
                return html.replace(/<meta\s+name="csrf-token"\s+content="[^"]*"\s*\/?>/i, meta);
            }
            if (/<head[^>]*>/i.test(html)) {
                return html.replace(/<head[^>]*>/i, (open) => open + meta);
            }
            return meta + html;
        } catch (_) {
            return html;
        }
    }

    function sendHtml(req, res, relPath, statusCode) {
        const absPath = path.isAbsolute(relPath) ? relPath : path.join(publicDir, relPath);
        const normalized = path.normalize(absPath);
        const rootWithSep = publicDir.endsWith(path.sep) ? publicDir : publicDir + path.sep;
        if (normalized !== publicDir && !normalized.startsWith(rootWithSep)) {
            res.status(404).end();
            return;
        }
        let content = readHtmlCached(normalized);
        if (content == null) {
            res.status(404).end();
            return;
        }

        content = applyPublicHtmlSeo(content, getPublicBaseUrl(req));
        content = injectAssetVersion(content);
        content = rewritePublicHtmlLinks(content);

        if (adminBasePath !== '/admin') {
            const cleanBase = adminBasePath.replace(/\/+$/, '');
            content = content.replace(/\/admin\//g, cleanBase + '/');
            content = content.replace(/href="\/admin"/g, `href="${cleanBase}"`);
        }

        const adminPathScript = `<script>window.__ADMIN_BASE_PATH__="${adminBasePath.replace(/\/+$/, '')}";</script>`;
        if (/<head[^>]*>/i.test(content)) {
            content = content.replace(/<head[^>]*>/i, (open) => open + adminPathScript);
        }

        const nonce = res.locals.cspNonce || crypto.randomBytes(16).toString('base64');
        let body = injectCspNonceMeta(injectNonce(content, nonce), nonce);
        body = injectCsrfMeta(body, req);
        if (!/\/js\/quiet-console\.js/i.test(body) && /<head[^>]*>/i.test(body)) {
            body = body.replace(/<head[^>]*>/i, (open) => `${open}<script src="/js/quiet-console.js"></script>`);
        }
        if (/<\/body>/i.test(body)) {
            let inject = '';
            if (!/\/js\/csrf\.js/i.test(body)) inject += '<script src="/js/csrf.js" defer></script>';
            if (!/\/js\/api-client\.js/i.test(body)) inject += '<script src="/js/api-client.js" defer></script>';
            if (inject) body = body.replace(/<\/body>/i, `${inject}</body>`);
        }
        res.set('Content-Type', 'text/html; charset=utf-8');
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
        if (statusCode) res.status(statusCode);
        res.send(body);
    }

    return { sendHtml, injectCsrfMeta };
}

module.exports = {
    createSendHtml,
    readHtmlCached,
    injectNonce,
    injectCspNonceMeta,
};