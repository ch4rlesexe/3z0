#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const blogPath = path.join('public', 'blog.html');
const lines = fs.readFileSync(blogPath, 'utf8').split(/\r?\n/);
const cssLines = lines.slice(101, 578);
const css = cssLines.join('\n');
fs.mkdirSync(path.join('public', 'css'), { recursive: true });
fs.writeFileSync(path.join('public', 'css', 'blog-list.css'), css, 'utf8');

const out = [
    ...lines.slice(0, 101),
    '    <link rel="stylesheet" href="/css/blog-list.css?v=1.2.0">',
    ...lines.slice(579),
];
fs.writeFileSync(blogPath, out.join('\n'), 'utf8');
console.log('Extracted blog-list.css and updated blog.html');
