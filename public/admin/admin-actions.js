/**
 * Delegated click actions for admin pages — replaces inline onclick handlers.
 * Supports:
 *   data-action="admin-logout"
 *   data-action="test-token-refresh"
 *   data-action="admin-call" data-target="adminUsers" data-method="foo" data-arg-0="1"
 *   data-action="admin-call" ... data-args='[1,true,"x"]'
 *   data-action="remove-closest-modal"
 */
(function (global) {
    'use strict';

    if (global.__adminActionsBound) return;
    global.__adminActionsBound = true;

    function parseArg(raw) {
        if (raw === 'true') return true;
        if (raw === 'false') return false;
        if (raw === 'null') return null;
        if (raw === 'undefined') return undefined;
        if (raw !== '' && /^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
        return raw;
    }

    function collectArgs(el) {
        var rawJson = el.getAttribute('data-args');
        if (rawJson) {
            try {
                var parsed = JSON.parse(rawJson);
                return Array.isArray(parsed) ? parsed : [];
            } catch (_) {
                return [];
            }
        }
        var args = [];
        for (var i = 0; i < 8; i++) {
            var key = 'data-arg-' + i;
            if (!el.hasAttribute(key)) break;
            args.push(parseArg(el.getAttribute(key)));
        }
        return args;
    }

    function callTarget(targetName, methodName, args) {
        var target = global[targetName];
        if (!target || typeof target[methodName] !== 'function') return false;
        target[methodName].apply(target, args);
        return true;
    }

    document.addEventListener('click', function (event) {
        var target = event.target instanceof Element ? event.target : null;
        if (!target) return;

        var actionEl = target.closest('[data-action]');
        if (!actionEl) return;

        var action = actionEl.getAttribute('data-action');
        if (!action) return;

        switch (action) {
            case 'admin-logout':
                event.preventDefault();
                if (global.adminPanel && typeof global.adminPanel.logout === 'function') {
                    global.adminPanel.logout();
                }
                break;
            case 'test-token-refresh':
                event.preventDefault();
                if (typeof global.testTokenRefresh === 'function') {
                    global.testTokenRefresh();
                }
                break;
            case 'remove-closest-modal':
                event.preventDefault();
                var modal = actionEl.closest('.modal');
                if (modal) modal.remove();
                break;
            case 'admin-call':
                event.preventDefault();
                callTarget(
                    actionEl.getAttribute('data-target'),
                    actionEl.getAttribute('data-method'),
                    collectArgs(actionEl)
                );
                break;
            default:
                break;
        }
    });
}(typeof window !== 'undefined' ? window : globalThis));
