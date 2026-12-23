/**
 * Lightweight image lightbox for blog post images.
 * CSP-safe: styles live in CSS; no inline handlers.
 */
(function (global) {
    'use strict';

    const OVERLAY_ID = 'image-lightbox-overlay';
    let overlayEl = null;
    let imgEl = null;
    let captionEl = null;
    let lastFocus = null;

    function ensureOverlay() {
        if (overlayEl && document.body.contains(overlayEl)) return overlayEl;

        overlayEl = document.createElement('div');
        overlayEl.id = OVERLAY_ID;
        overlayEl.className = 'image-lightbox';
        overlayEl.setAttribute('role', 'dialog');
        overlayEl.setAttribute('aria-modal', 'true');
        overlayEl.setAttribute('aria-label', 'Image preview');
        overlayEl.hidden = true;

        overlayEl.innerHTML = [
            '<button type="button" class="image-lightbox-close" aria-label="Close image preview">&times;</button>',
            '<figure class="image-lightbox-figure">',
            '  <img class="image-lightbox-img" alt="" />',
            '  <figcaption class="image-lightbox-caption" hidden></figcaption>',
            '</figure>',
        ].join('');

        document.body.appendChild(overlayEl);
        imgEl = overlayEl.querySelector('.image-lightbox-img');
        captionEl = overlayEl.querySelector('.image-lightbox-caption');

        overlayEl.addEventListener('click', (event) => {
            if (event.target === overlayEl || event.target.closest('.image-lightbox-close')) {
                close();
            }
        });

        document.addEventListener('keydown', (event) => {
            if (!overlayEl || overlayEl.hidden) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                close();
            }
        });

        return overlayEl;
    }

    function open(src, alt) {
        if (!src) return;
        const overlay = ensureOverlay();
        lastFocus = document.activeElement;
        imgEl.src = src;
        imgEl.alt = alt || '';
        if (alt && String(alt).trim()) {
            captionEl.textContent = alt;
            captionEl.hidden = false;
        } else {
            captionEl.textContent = '';
            captionEl.hidden = true;
        }
        overlay.hidden = false;
        document.documentElement.classList.add('image-lightbox-open');
        const closeBtn = overlay.querySelector('.image-lightbox-close');
        if (closeBtn) closeBtn.focus();
    }

    function close() {
        if (!overlayEl || overlayEl.hidden) return;
        overlayEl.hidden = true;
        document.documentElement.classList.remove('image-lightbox-open');
        if (imgEl) {
            imgEl.removeAttribute('src');
            imgEl.alt = '';
        }
        if (lastFocus && typeof lastFocus.focus === 'function') {
            try { lastFocus.focus(); } catch (_) { /* ignore */ }
        }
        lastFocus = null;
    }

    function bind(root) {
        const scope = root || document;
        const images = scope.querySelectorAll('.post-content img, .blog-post .post-image img');
        images.forEach((img) => {
            if (img.dataset.lightboxBound === '1') return;
            if (!img.getAttribute('src')) return;
            img.dataset.lightboxBound = '1';
            img.classList.add('image-lightbox-trigger');
            if (!img.hasAttribute('tabindex')) img.setAttribute('tabindex', '0');
            if (!img.getAttribute('role')) img.setAttribute('role', 'button');
            if (!img.getAttribute('aria-label')) {
                img.setAttribute('aria-label', 'View larger image');
            }

            const activate = (event) => {
                event.preventDefault();
                open(img.currentSrc || img.src, img.alt || '');
            };

            img.addEventListener('click', activate);
            img.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    activate(event);
                }
            });
        });
    }

    global.ImageLightbox = { bind, open, close };
})(typeof window !== 'undefined' ? window : globalThis);
