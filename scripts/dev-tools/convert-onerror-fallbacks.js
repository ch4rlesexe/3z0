const fs = require('fs');
const path = require('path');

function walk(dir, out = []) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) {
            if (ent.name === 'node_modules' || ent.name === 'uploads') continue;
            walk(p, out);
        } else if (/\.(html|js|ejs)$/.test(ent.name)) {
            out.push(p);
        }
    }
    return out;
}

const files = walk('public').concat(walk('views'));
let changed = 0;

for (const f of files) {
    let c = fs.readFileSync(f, 'utf8');
    const orig = c;

    c = c.replace(
        /onerror="handleImageError\(this,\s*'([^']+)'\)"/g,
        'data-fallback-src="$1"'
    );
    c = c.replace(
        /onerror="handleImageError\(this,\s*\\"([^\\"]+)\\"\)"/g,
        'data-fallback-src="$1"'
    );
    c = c.replace(
        /onerror="this\.onerror=null;this\.src='([^']+)';"/g,
        'data-fallback-src="$1"'
    );

    if (c !== orig) {
        fs.writeFileSync(f, c);
        changed += 1;
        console.log('updated', f);
    }
}

console.log('files changed', changed);
