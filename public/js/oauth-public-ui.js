/**
 * Shows Google/GitHub OAuth buttons only when the server exposes them via
 * GET /api/config/public (credentials are configured). Hides the "or" divider
 * when neither provider is available so the form does not look broken.
 *
 * Supports ?next=/relative/path on the login/signup page — forwarded through
 * the OAuth dance so operators can deep-link return URLs safely (server-validated).
 */
(function () {
    function nextQueryFromPage() {
        try {
            var qp = new URLSearchParams(window.location.search || '');
            var n = qp.get('next');
            if (!n || n.charAt(0) !== '/') return '';
            return '?next=' + encodeURIComponent(n);
        } catch (e) {
            return '';
        }
    }

    function apply() {
        var wrap = document.querySelector('.social-auth');
        var nq = nextQueryFromPage();
        if (!wrap) return;

        fetch('/api/config/public', { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (cfg) {
                var oauth = (cfg && cfg.oauth) || {};
                var g = wrap.querySelector('.btn-google');
                var gh = wrap.querySelector('.btn-github');
                var gBase = oauth.googleUrl || '/api/auth/google';
                var ghBase = oauth.githubUrl || '/api/auth/github';

                if (g) {
                    g.style.display = oauth.google ? '' : 'none';
                    if (oauth.google) {
                        g.onclick = function () {
                            window.location.href = gBase + nq;
                        };
                    }
                }
                if (gh) {
                    gh.style.display = oauth.github ? '' : 'none';
                    if (oauth.github) {
                        gh.onclick = function () {
                            window.location.href = ghBase + nq;
                        };
                    }
                }
                if (!oauth.google && !oauth.github) {
                    wrap.style.display = 'none';
                    var prev = wrap.previousElementSibling;
                    if (prev && prev.classList && prev.classList.contains('auth-divider')) {
                        prev.style.display = 'none';
                    }
                }
            })
            .catch(function () {
                var g = wrap.querySelector('.btn-google');
                var gh = wrap.querySelector('.btn-github');
                if (g) {
                    g.onclick = function () {
                        window.location.href = '/api/auth/google' + nq;
                    };
                }
                if (gh) {
                    gh.onclick = function () {
                        window.location.href = '/api/auth/github' + nq;
                    };
                }
            });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', apply);
    } else {
        apply();
    }
})();
