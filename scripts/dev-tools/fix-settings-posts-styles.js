const fs = require('fs');

function fix(file, pairs) {
    let c = fs.readFileSync(file, 'utf8');
    let n = c;
    for (const [a, b] of pairs) n = n.split(a).join(b);
    if (n !== c) {
        fs.writeFileSync(file, n);
        console.log('fixed', file);
    } else {
        console.log('nochange', file);
    }
}

fix('public/admin/settings.html', [
    ['<hr style="border:none;border-top:1px solid rgba(255,255,255,0.06);margin:1.5rem 0;">', '<hr class="settings-hr">'],
    ['<h3 style="font-size:1.1rem;margin:0;"><i class="fas fa-shield-alt" style="margin-right:0.4rem;"></i>', '<h3 class="settings-section-title"><i class="fas fa-shield-alt"></i>'],
    ['<p class="text-muted" style="margin-bottom:1rem;font-size:0.85rem;">', '<p class="text-muted settings-help">'],
    ['placeholder="e.g. 203.0.113.50&#10;198.51.100.14" style="resize:vertical;font-family:monospace;font-size:0.85rem;"', 'placeholder="e.g. 203.0.113.50&#10;198.51.100.14" class="form-control settings-mono-textarea"'],
    ['<div id="ipLockWarning" style="background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:#fca5a5;padding:0.6rem 0.9rem;border-radius:8px;font-size:0.83rem;margin-bottom:1rem;display:none;">', '<div id="ipLockWarning" class="settings-ip-warn d-none">'],
    ['<h3 style="font-size:1.1rem;margin:0;"><i class="fas fa-envelope" style="margin-right:0.4rem;"></i>Email / SMTP Configuration <span id="emailSourceBadge" style="font-size:0.7rem;padding:2px 8px;border-radius:4px;margin-left:0.5rem;background:rgba(99,102,241,0.15);color:#a5b4fc;"></span></h3>', '<h3 class="settings-section-title"><i class="fas fa-envelope"></i>Email / SMTP Configuration <span id="emailSourceBadge" class="settings-badge"></span></h3>'],
    ['<div style="display:grid;grid-template-columns:1fr 1fr;gap:1rem;">', '<div class="settings-grid-2">'],
    ['<div class="form-group" style="margin-top:1rem;">', '<div class="form-group m-t-1rem">'],
    ['<div style="display:flex; gap:0.5rem; align-items:center;">', '<div class="settings-row-flex">'],
    ['class="btn btn-outline" style="white-space:nowrap;"', 'class="btn btn-outline btn-nowrap"'],
    ['<div id="testEmailResult" style="font-size:0.85rem; margin-top:0.5rem;"></div>', '<div id="testEmailResult" class="fs-sm m-t-sm"></div>'],
    ['<h3 style="font-size:1.1rem;margin:0;"><i class="fas fa-bell" style="margin-right:0.4rem;"></i>', '<h3 class="settings-section-title"><i class="fas fa-bell"></i>'],
]);

fix('public/admin/posts.html', [
    ['class="import-pdf-disclaimer" style="margin: -0.25rem 0 1rem; font-size: 0.85rem; color: var(--light-text, #94a3b8); max-width: 52rem;"', 'class="import-pdf-disclaimer import-pdf-note"'],
    ['<div id="editor" style="min-height: 180px; height: 350px; max-height: 45vh;"></div>', '<div id="editor" class="editor-min-h"></div>'],
    ['<small style="display:block;margin-top:0.45rem;color:var(--admin-text-muted);">', '<small class="fs-xs-muted">'],
    ['<small style="color: var(--admin-text-muted); font-size: 0.8rem; margin-top: 0.25rem;">', '<small class="fs-hint">'],
    ['placeholder="Or type a custom category" style="display: none; margin-top: 0.5rem;" class="form-control"', 'placeholder="Or type a custom category" class="form-control d-none-m-t-sm"'],
    ['<i class="fas fa-image" style="font-size: 1.5rem; margin-bottom: 0.25rem;"></i>', '<i class="fas fa-image icon-upload-hint"></i>'],
    ['<div id="coauthorList" style="margin-bottom: 0.75rem;"></div>', '<div id="coauthorList" class="m-b-075"></div>'],
    ['<p style="margin: 0 0 0.75rem; font-size: 0.85rem; opacity: 0.8;">', '<p class="opacity-soft">'],
]);

fix('views/blog-post.ejs', [
    ['style="color: var(--primary-color); text-decoration: none;"', 'class="text-none link-primary"'],
]);
