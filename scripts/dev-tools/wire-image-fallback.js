const fs = require('fs');
const path = require('path');

function walk(dir, out = []) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) {
            if (ent.name === 'node_modules') continue;
            walk(p, out);
        } else if (ent.name.endsWith('.html') || ent.name.endsWith('.ejs')) {
            out.push(p);
        }
    }
    return out;
}

const files = walk('public').concat(walk('views'));
let n = 0;

for (const f of files) {
    let c = fs.readFileSync(f, 'utf8');
    if (c.includes('image-fallback.js')) continue;
    let next = c;
    if (c.includes('/js/theme.js')) {
        next = c.replace(
            /(<script src="\/js\/theme\.js[^"]*"><\/script>)/,
            '$1\n    <script src="/js/image-fallback.js"></script>'
        );
    } else if (c.includes('/admin/admin-common.js')) {
        next = c.replace(
            /(<script src="\/admin\/admin-common\.js[^"]*"><\/script>)/,
            '$1\n    <script src="/js/image-fallback.js"></script>'
        );
    } else if (c.includes('/js/auth.js')) {
        next = c.replace(
            /(<script src="\/js\/auth\.js[^"]*"><\/script>)/,
            '<script src="/js/image-fallback.js"></script>\n    $1'
        );
    }
    if (next !== c) {
        fs.writeFileSync(f, next);
        n += 1;
        console.log('wired', f);
    }
}

console.log('wired count', n);
