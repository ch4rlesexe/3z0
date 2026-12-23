/**
 * Loads notifications.js only when the user may be logged in (saves ~25KB+ parse on every page for guests).
 */
(function () {
    var loaded = false;


    function loadNotificationsScript() {
        if (loaded || window.notificationManager) return;
        loaded = true;
        var s = document.createElement('script');
        s.src = '/js/notifications.js?v=1.2.3';
        s.async = true;
        document.body.appendChild(s);
    }

    document.addEventListener('auth-verified', loadNotificationsScript);
    document.addEventListener('DOMContentLoaded', function () {
        try {
            if (localStorage.getItem('authUserCache')) {
                loadNotificationsScript();
            }
        } catch (_) { /* ignore */ }
    });
})();
