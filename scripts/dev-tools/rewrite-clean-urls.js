#!/usr/bin/env node
/** One-off: rewrite public page .html links to clean URLs in source files. */
const fs = require('fs');
const path = require('path');
const { PUBLIC_HTML_TO_CLEAN } = require('../../lib/public-clean-urls');

function walk(dir, files = []) {
    for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        if (fs.statSync(p).isDirectory()) {
            if (name === 'admin' || name === 'node_modules') continue;
            walk(p, files);
        } else if (/\.(html|js|ejs)$/.test(name)) {
            files.push(p);
        }
    }
    return files;
}

const pairs = Object.entries(PUBLIC_HTML_TO_CLEAN);
const roots = ['public', 'views', 'routes', 'config'];
const files = roots.flatMap((r) => (fs.existsSync(r) ? walk(path.join(process.cwd(), r)) : []));

let count = 0;
for (const file of files) {
    let c = fs.readFileSync(file, 'utf8');
    const orig = c;
    for (const [html, clean] of pairs) {
        if (html === '/index.html') continue;
        c = c.split(`href="${html}`).join(`href="${clean}`);
        c = c.split(`href='${html}`).join(`href='${clean}`);
        c = c.split(`'${html}'`).join(`'${clean}'`);
        c = c.split(`"${html}"`).join(`"${clean}"`);
        c = c.split(`https://3z0.org${html}`).join(`https://3z0.org${clean === '/' ? '' : clean}`);
        c = c.split(`https://www.3z0.org${html}`).join(`https://www.3z0.org${clean === '/' ? '' : clean}`);
    }
    c = c.split('href="/index.html"').join('href="/"');
    if (c !== orig) {
        fs.writeFileSync(file, c);
        console.log(path.relative(process.cwd(), file));
        count += 1;
    }
}
console.log(`Updated ${count} files`);
