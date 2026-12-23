#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

function walk(dir, files = []) {
    for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        if (fs.statSync(p).isDirectory()) {
            if (name !== 'admin' && name !== 'node_modules') walk(p, files);
        } else if (/\.html$/.test(name)) {
            files.push(p);
        }
    }
    return files;
}

for (const file of walk('public')) {
    if (file.endsWith('notifications.html')) continue;
    let c = fs.readFileSync(file, 'utf8');
    const next = c.replace(
        /<script src="\/js\/notifications\.js(\?v=[^"]*)?"><\/script>/g,
        '<script src="/js/notifications-loader.js?v=1.2.0" defer></script>'
    );
    if (next !== c) {
        fs.writeFileSync(file, next);
        console.log(file);
    }
}
