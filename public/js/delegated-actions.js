/**
 * Generic delegated click actions for public pages (account, profile, etc.).
 *   data-action="call" data-target="profileWall" data-method="setWallSort" data-arg-0="newest"
 *   data-action="call" data-target="window" data-method="addCustomLink"
 *   data-action="call-this" data-method="removeCustomLink"  → method(thisElement)
 */
(function (global) {
    'use strict';

    if (global.__delegatedActionsBound) return;
    global.__delegatedActionsBound = true;

    function parseArg(raw) {
        if (raw === 'true') return true;
        if (raw === 'false') return false;
        if (raw === 'null') return null;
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

    function resolveTarget(name) {
        if (!name || name === 'window' || name === 'global') return global;
        return global[name];
    }

    document.addEventListener('click', function (event) {
        var node = event.target instanceof Element ? event.target : null;
        if (!node) return;

        var actionEl = node.closest('[data-action]');
        if (!actionEl) return;

        var action = actionEl.getAttribute('data-action');
        if (!action) return;

        if (action === 'call' || action === 'call-this') {
            event.preventDefault();
            var target = resolveTarget(actionEl.getAttribute('data-target'));
            var methodName = actionEl.getAttribute('data-method');
            if (!target || !methodName) return;

            var fn = target[methodName];
            if (typeof fn !== 'function') {
                // Allow dotted paths like messageCenter.backToList on window
                if (methodName.indexOf('.') !== -1) {
                    var parts = methodName.split('.');
                    var ctx = target;
                    for (var p = 0; p < parts.length - 1; p++) {
                        ctx = ctx && ctx[parts[p]];
                    }
                    fn = ctx && ctx[parts[parts.length - 1]];
                    target = ctx;
                }
            }
            if (typeof fn !== 'function') return;

            var args = collectArgs(actionEl);
            if (action === 'call-this') args = [actionEl].concat(args);
            fn.apply(target, args);
        }
    });
}(typeof window !== 'undefined' ? window : globalThis));
