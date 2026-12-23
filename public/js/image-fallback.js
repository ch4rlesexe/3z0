/**
 * CSP-safe image fallbacks (script-src-attr 'none' blocks onerror= attributes).
 * Use data-fallback-src="/path.svg" on <img>; capture-phase error handles it.
 */
(function (global) {
    'use strict';

    if (global.__imageFallbackBound) return;
    global.__imageFallbackBound = true;

    document.addEventListener('error', function (event) {
        var t = event.target;
        if (!t || t.tagName !== 'IMG') return;

        if (t.getAttribute('data-fallback-icon') === 'user') {
            t.removeAttribute('data-fallback-icon');
            var parent = t.parentElement;
            t.remove();
            if (parent && !parent.querySelector('i.fa-user, i.fas.fa-user')) {
                var i = document.createElement('i');
                i.className = 'fas fa-user';
                parent.appendChild(i);
            }
            return;
        }

        var fb = t.getAttribute('data-fallback-src');
        if (!fb) return;
        t.removeAttribute('data-fallback-src');
        t.src = fb;
    }, true);

    /*
     * CSP-safe dynamic styling (style-src-attr 'none' blocks style="..." attributes).
     * Markup rendered via innerHTML cannot carry inline styles, so dynamic values
     * are declared with data attributes and applied through the CSSOM (which CSP
     * allows) as soon as the nodes are inserted:
     *   data-color         -> style.color
     *   data-bg-color      -> style.backgroundColor
     *   data-border-color  -> style.borderColor
     *   data-bg-image      -> style.backgroundImage (url value only)
     * Invalid CSS values are ignored by the browser.
     */
    var DATA_STYLE_MAP = {
        'data-color': 'color',
        'data-bg-color': 'backgroundColor',
        'data-border-color': 'borderColor',
        'data-bg-image': 'backgroundImage'
    };
    var DATA_STYLE_SELECTOR = '[data-color],[data-bg-color],[data-border-color],[data-bg-image]';

    function migrateBlockedStyleAttr(el) {
        // Legacy Quill HTML may still carry style="color:...". CSP style-src-attr
        // 'none' blocks attribute application; re-apply safe colors via CSSOM.
        if (!el || el.nodeType !== 1 || !el.hasAttribute('style')) return;
        var raw = el.getAttribute('style') || '';
        var colorMatch = raw.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
        var bgMatch = raw.match(/(?:^|;)\s*background-color\s*:\s*([^;]+)/i);
        if (colorMatch && colorMatch[1]) el.style.color = colorMatch[1].trim();
        if (bgMatch && bgMatch[1]) el.style.backgroundColor = bgMatch[1].trim();
    }

    function applyDataStyle(el) {
        if (!el || el.nodeType !== 1) return;
        migrateBlockedStyleAttr(el);
        for (var attr in DATA_STYLE_MAP) {
            if (!Object.prototype.hasOwnProperty.call(DATA_STYLE_MAP, attr) || !el.hasAttribute(attr)) continue;
            var val = el.getAttribute(attr);
            if (!val) continue;
            if (attr === 'data-bg-image') val = 'url(' + JSON.stringify(val) + ')';
            el.style[DATA_STYLE_MAP[attr]] = val;
        }
    }

    function applyDataStyles(root) {
        if (!root || root.nodeType !== 1) return;
        applyDataStyle(root);
        var nodes = root.querySelectorAll(DATA_STYLE_SELECTOR);
        for (var i = 0; i < nodes.length; i++) applyDataStyle(nodes[i]);
    }

    /*
     * Markup that used to start hidden with style="display:none" now starts with
     * the .d-none class (display:none !important), which would also defeat legacy
     * `el.style.display = 'block' | 'flex' | ...` toggles done through the CSSOM.
     * When script assigns a visible inline display to a .d-none element, drop the
     * class so the assigned display takes effect. Hiding keeps working as-is.
     */
    function syncDisplayWithHiddenClass(el) {
        if (!el || el.nodeType !== 1 || !el.classList || !el.classList.contains('d-none')) return;
        var d = el.style.display;
        if (d && d !== 'none') el.classList.remove('d-none');
    }

    global.applyDataStyles = function (root) {
        applyDataStyles(root || document.documentElement);
    };

    if (typeof MutationObserver !== 'undefined') {
        new MutationObserver(function (mutations) {
            for (var m = 0; m < mutations.length; m++) {
                var mu = mutations[m];
                if (mu.type === 'attributes') {
                    if (mu.attributeName === 'style') {
                        syncDisplayWithHiddenClass(mu.target);
                    } else {
                        applyDataStyle(mu.target);
                    }
                    continue;
                }
                for (var n = 0; n < mu.addedNodes.length; n++) applyDataStyles(mu.addedNodes[n]);
            }
        }).observe(document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: Object.keys(DATA_STYLE_MAP).concat('style')
        });
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { global.applyDataStyles(); });
    } else {
        global.applyDataStyles();
    }

    global.handleImageError = function (img, fallbackSrc) {
        if (!img) return;
        try {
            img.onerror = null;
            if (fallbackSrc) img.src = fallbackSrc;
        } catch (_) { /* ignore */ }
    };
}(typeof window !== 'undefined' ? window : globalThis));
