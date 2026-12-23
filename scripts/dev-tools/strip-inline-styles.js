/**
 * Convert common static style="..." attributes to utility classes.
 * Dynamic/computed styles are left for a second pass (CSSOM / data-attrs).
 */
const fs = require('fs');
const path = require('path');

function walk(dir, out = []) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) {
            if (ent.name === 'node_modules' || ent.name === 'uploads') continue;
            walk(p, out);
        } else if (/\.(html|js|ejs|css)$/.test(ent.name)) {
            out.push(p);
        }
    }
    return out;
}

function ensureClass(attrs, className) {
    if (/\bclass\s*=\s*"/i.test(attrs)) {
        return attrs.replace(/\bclass\s*=\s*"/i, `class="${className} `);
    }
    return ` class="${className}"` + attrs;
}

function convertStyles(src) {
    let out = src;
    const replacements = [
        [/style="text-decoration:\s*none;?"/gi, 'class', 'text-none'],
        [/style="display:\s*none;?"/gi, 'class', 'd-none'],
        [/style="display:\s*none;\s*"/gi, 'class', 'd-none'],
        [/style="display:\s*block;?"/gi, 'class', 'd-block'],
        [/style="text-align:\s*center;?"/gi, 'class', 'text-center'],
        [/style="margin-top:\s*2rem;?"/gi, 'class', 'm-t-2rem'],
        [/style="margin-top:\s*0\.25rem;?"/gi, 'class', 'm-t-xs'],
        [/style="margin-top:\s*0\.5rem;?"/gi, 'class', 'm-t-sm'],
        [/style="margin-bottom:\s*0\.5rem;?"/gi, 'class', 'm-b-sm'],
        [/style="margin-bottom:\s*1rem;?"/gi, 'class', 'm-b-1rem'],
        [/style="font-size:\s*0\.875rem;?"/gi, 'class', 'fs-sm'],
        [/style="font-size:\s*0\.875rem;\s*margin-bottom:\s*1rem;?"/gi, 'class', 'fs-sm m-b-1rem'],
        [/style="color:\s*var\(--text-muted\);?"/gi, 'class', 'text-muted'],
        [/style="color:\s*var\(--admin-text-muted\);?"/gi, 'class', 'text-muted'],
        [/style="color:\s*var\(--text-muted\);\s*"/gi, 'class', 'text-muted'],
    ];

    // Attribute-level replacements that may sit next to class=
    out = out.replace(
        /(\s)style="text-decoration:\s*none;?"/gi,
        (m, sp, offset, str) => {
            // Prefer merging into nearby class on same tag — simple append class attr
            return `${sp}class="text-none"`;
        }
    );
    out = out.replace(/(\s)style="display:\s*none;?"/gi, '$1class="d-none"');
    out = out.replace(/(\s)style="display:\s*block;?"/gi, '$1class="d-block"');
    out = out.replace(/(\s)style="text-align:\s*center;?"/gi, '$1class="text-center"');
    out = out.replace(/(\s)style="margin-top:\s*2rem;?"/gi, '$1class="m-t-2rem"');
    out = out.replace(/(\s)style="margin-top:\s*0\.25rem;?"/gi, '$1class="m-t-xs"');
    out = out.replace(/(\s)style="margin-top:\s*0\.5rem;?"/gi, '$1class="m-t-sm"');
    out = out.replace(/(\s)style="margin-bottom:\s*0\.5rem;?"/gi, '$1class="m-b-sm"');
    out = out.replace(/(\s)style="margin-bottom:\s*1rem;?"/gi, '$1class="m-b-1rem"');
    out = out.replace(/(\s)style="font-size:\s*0\.875rem;\s*margin-bottom:\s*1rem;?"/gi, '$1class="fs-sm m-b-1rem"');
    out = out.replace(/(\s)style="font-size:\s*0\.875rem;?"/gi, '$1class="fs-sm"');
    out = out.replace(/(\s)style="color:\s*var\(--(?:admin-)?text-muted\);?"/gi, '$1class="text-muted"');
    out = out.replace(/(\s)style="max-width:\s*400px;?"/gi, '$1class="w-max-400"');

    // Merge duplicate class attributes created by naive replace
    out = out.replace(/\sclass="([^"]*)"([^>]*)\sclass="([^"]*)"/g, (m, a, mid, b) => {
        const merged = `${a} ${b}`.replace(/\s+/g, ' ').trim();
        return ` class="${merged}"${mid}`;
    });
    // Run merge twice for tags that got 3 class attrs
    out = out.replace(/\sclass="([^"]*)"([^>]*)\sclass="([^"]*)"/g, (m, a, mid, b) => {
        const merged = `${a} ${b}`.replace(/\s+/g, ' ').trim();
        return ` class="${merged}"${mid}`;
    });

    return out;
}

const roots = ['public', 'views'];
let changed = 0;
for (const root of roots) {
    for (const f of walk(root)) {
        if (f.endsWith('.css')) continue;
        const orig = fs.readFileSync(f, 'utf8');
        const next = convertStyles(orig);
        if (next !== orig) {
            fs.writeFileSync(f, next);
            changed += 1;
            console.log('updated', f);
        }
    }
}
console.log('files changed', changed);
