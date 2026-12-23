// Apply theme immediately to prevent flash
(function() {
    // Default to dark mode for new users
    if (!localStorage.getItem('theme')) {
        localStorage.setItem('theme', 'dark');
    }
    
    // Get the current theme and apply it immediately
    const currentTheme = localStorage.getItem('theme') || 'dark';
    document.documentElement.setAttribute('data-theme', currentTheme);

    // Site-wide visual pack (admin-chosen). Orthogonal to dark/light above.
    // Cached value avoids FOUC; site-settings.js refreshes from the API.
    try {
        const siteTheme = localStorage.getItem('site_theme') || 'classic';
        document.documentElement.setAttribute('data-site-theme', siteTheme);
    } catch (_) {
        document.documentElement.setAttribute('data-site-theme', 'classic');
    }
})();

// Theme Toggle Functionality
document.addEventListener('DOMContentLoaded', () => {
    const safeClosest = (target, selector) => {
        if (!target) return null;
        if (target instanceof Element) return target.closest(selector);
        if (target.parentElement) return target.parentElement.closest(selector);
        return null;
    };

    // Initialize theme icon
    updateThemeIcon(document.documentElement.getAttribute('data-theme') || 'light');

    // Add click event listener to theme toggle button
    document.addEventListener('click', (event) => {
        if (safeClosest(event.target, '.theme-toggle')) {
            toggleTheme();
        }
    });
});

function updateThemeIcon(theme) {
    const themeToggle = document.querySelector('.theme-toggle');
    if (themeToggle) {
        const icon = themeToggle.querySelector('i');
        if (icon) {
            icon.className = theme === 'light' ? 'fas fa-moon' : 'fas fa-sun';
        }
    }
}

function toggleTheme() {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
    const newTheme = currentTheme === 'light' ? 'dark' : 'light';
    
    // Set the theme
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('theme', newTheme);
    
    // Update the icon
    updateThemeIcon(newTheme);
    
    // Add a smooth transition effect
    document.body.style.transition = 'background-color 0.3s ease, color 0.3s ease';
    
    // Force a repaint to ensure styles are applied
    document.body.offsetHeight; // Trigger reflow
    
    // Remove transition after animation completes
    setTimeout(() => {
        document.body.style.transition = '';
    }, 300);
}

/**
 * Assign same-origin HTML partials (navbar, footer) with defense in depth:
 * strips <script>…</script> so a compromised static file cannot execute JS.
 */
(function (g) {
    if (!g || typeof g.assignHtmlPartial === 'function') return;
    g.assignHtmlPartial = function (el, html) {
        if (!el) return;
        const s = String(html == null ? '' : html).replace(/<script[\s\S]*?<\/script>/gi, '');
        el.innerHTML = s;
    };
})(typeof window !== 'undefined' ? window : globalThis);