/**
 * One-shot: convert inline onclick="obj.method(args)" in admin JS templates
 * to data-action="admin-call" attributes.
 */
const fs = require('fs');
const path = require('path');

function convertOnclick(html, mode) {
    let out = html.replace(
        /\sonclick="this\.closest\('\.modal'\)\.remove\(\)"/g,
        ' data-action="remove-closest-modal"'
    );

    out = out.replace(
        /\sonclick="([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\(([^)]*)\)"/g,
        (m, target, method, argsRaw) => {
            const parts = [];
            const trimmed = String(argsRaw || '').trim();
            if (trimmed) {
                const args = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
                args.forEach((a, i) => {
                    let v = a;
                    if (
                        (v.startsWith("'") && v.endsWith("'"))
                        || (v.startsWith('"') && v.endsWith('"'))
                        || (v.startsWith('`') && v.endsWith('`'))
                    ) {
                        v = v.slice(1, -1);
                    }
                    parts.push(` data-arg-${i}="${v.replace(/"/g, '&quot;')}"`);
                });
            }
            if (mode === 'public') {
                return ` data-action="call" data-target="${target}" data-method="${method}"${parts.join('')}`;
            }
            return ` data-action="admin-call" data-target="${target}" data-method="${method}"${parts.join('')}`;
        }
    );

    return out;
}

const adminFiles = [
    'public/admin/admin-users.js',
    'public/admin/admin-posts.js',
    'public/admin/admin.js',
    'public/admin/admin-comments.js',
    'public/admin/admin-roles.js',
    'public/admin/admin-wall-comments.js',
];

const publicFiles = [
    'public/js/user-profile.js',
    'public/user.html',
    'public/account.html',
];

for (const f of adminFiles) {
    const p = path.join(process.cwd(), f);
    let c = fs.readFileSync(p, 'utf8');
    const before = (c.match(/onclick=/g) || []).length;
    c = convertOnclick(c, 'admin');
    const after = (c.match(/onclick=/g) || []).length;
    fs.writeFileSync(p, c);
    console.log(f, 'onclick', before, '->', after);
}

for (const f of publicFiles) {
    const p = path.join(process.cwd(), f);
    let c = fs.readFileSync(p, 'utf8');
    const before = (c.match(/onclick=/g) || []).length;
    c = convertOnclick(c, 'public');
    const after = (c.match(/onclick=/g) || []).length;
    fs.writeFileSync(p, c);
    console.log(f, 'onclick', before, '->', after);
}
