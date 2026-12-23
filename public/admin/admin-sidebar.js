// Shared admin sidebar loader

document.addEventListener('DOMContentLoaded', () => {
    const container = document.getElementById('adminSidebarContainer');
    if (!container) return;

    // Use the injected admin base path, falling back to '/admin'
    const basePath = (window.__ADMIN_BASE_PATH__ || '/admin').replace(/\/+$/, '');

    fetch(basePath + '/sidebar.html')
        .then(r => r.text())
        .then(html => {
            if (typeof window.assignHtmlPartial === 'function') {
                window.assignHtmlPartial(container, html);
            } else {
                container.innerHTML = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, '');
            }

            // Highlight active link based on current path
            const path = window.location.pathname;
            const links = container.querySelectorAll('.admin-nav .nav-link');

            links.forEach(link => {
                const href = link.getAttribute('href');
                if (!href) return;

                // Match on basename (e.g. 'posts.html') regardless of admin base path
                const linkBasename = href.split('/').pop();
                const pathBasename = path.split('/').pop();

                if (path === href || (linkBasename && pathBasename && linkBasename === pathBasename)) {
                    link.classList.add('active');
                }
            });

            // Re-bind / ensure mobile nav knows sidebar exists
            if (window.adminPanel && typeof window.adminPanel.initMobileMenu === 'function') {
                window.adminPanel.initMobileMenu();
            }
            document.dispatchEvent(new CustomEvent('admin-sidebar-ready'));
        })
        .catch(err => {
            console.error('Failed to load admin sidebar:', err);
        });
});
