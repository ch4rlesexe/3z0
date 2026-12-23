const fs = require('fs');

const files = [
    'public/user.html',
    'public/js/user-profile.js',
    'public/admin/admin.js',
    'public/admin/admin-users.js',
    'public/admin/admin-posts.js',
    'public/admin/admin-comments.js',
    'public/admin/admin-roles.js',
    'public/admin/admin-announcements.js',
    'public/admin/admin-contributors.js',
    'public/js/coauthor-manager.js',
    'public/js/contact.js',
];

for (const f of files) {
    if (!fs.existsSync(f)) continue;
    let c = fs.readFileSync(f, 'utf8');
    const orig = c;

    c = c.replace(
        /style="font-size:0\.75rem;color:var\(--light-text\);font-style:italic;"/g,
        'class="text-italic-muted"'
    );
    c = c.replace(
        /style="background:none;border:none;color:var\(--light-text\);cursor:pointer;padding:2px 6px;font-size:0\.8rem;"/g,
        'class="edit-icon-btn"'
    );
    c = c.replace(
        /style="background:none;border:none;color:var\(--light-text\);cursor:pointer;padding:2px 4px;font-size:0\.8rem;"/g,
        'class="edit-icon-btn"'
    );
    c = c.replace(
        /class="role-badge" style="border-color: var\(--danger-color\); color: var\(--danger-color\); background: rgba\(239, 68, 68, 0\.1\);"/g,
        'class="role-badge role-badge-banned"'
    );
    c = c.replace(
        /class="role-badge" style="border-color: #9CA3AF; color: #9CA3AF; background: rgba\(156, 163, 175, 0\.1\);"/g,
        'class="role-badge role-badge-deactivated"'
    );

    // Dynamic color/border templates → data-* for applyDataStyles
    c = c.replace(
        /style="border-color:\s*\$\{([^}]+)\};\s*color:\s*\$\{([^}]+)\}"/g,
        'data-border-color="${$1}" data-color="${$2}"'
    );
    c = c.replace(
        /style="color:\s*\$\{([^}]+)\};?"/g,
        'data-color="${$1}"'
    );
    c = c.replace(
        /style="color: \$\{([^}]+)\};?"/g,
        'data-color="${$1}"'
    );

    // Merge class onto tags that only got data-color
    c = c.replace(
        /class="(fs-3-5rem m-b-24|fs-3rem m-b-16)" data-color=/g,
        'class="$1" data-color='
    );

    if (c !== orig) {
        fs.writeFileSync(f, c);
        console.log('updated', f);
    }
}
