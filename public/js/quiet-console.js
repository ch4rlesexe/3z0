/** Silence noisy console methods on public pages (production UX). */
(function () {
    var n = function () {};
    console.log = n;
    console.info = n;
    console.debug = n;
    console.warn = n;
})();
