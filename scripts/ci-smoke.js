#!/usr/bin/env node
/**
 * Lightweight CI checks that do not require a running DB/Redis.
 * - npm audit (high+ on production deps)
 * - Static asserts on security-sensitive server wiring
 *
 * Optional: SMOKE_URL=http://127.0.0.1:3000 hits GET /health and /ready.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function fail(msg) {
    console.error('[ci-smoke]', msg);
    process.exit(1);
}

function ok(msg) {
    console.log('[ci-smoke]', msg);
}

async function main() {
    const root = path.join(__dirname, '..');
    const serverPath = path.join(root, 'server.js');
    const serverSrc = fs.readFileSync(serverPath, 'utf8');

    const mustHave = [
        ['helmet', 'helmet() CSP wrapper'],
        ['express-rate-limit', 'rate limiting dependency'],
        ['/health', 'liveness route'],
        ['/ready', 'readiness route'],
        ['contentSecurityPolicy', 'CSP configuration'],
        ['manifestSrc', 'CSP manifest-src lockdown'],
    ];

    for (const [needle, label] of mustHave) {
        if (!serverSrc.includes(needle)) {
            fail(`server.js missing expected fragment for ${label}: ${needle}`);
        }
    }
    ok('server.js static security fragments present');

    const auditCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const audit = spawnSync(auditCmd, ['audit', '--omit=dev', '--audit-level=high'], {
        cwd: root,
        stdio: 'inherit',
        shell: false,
        windowsHide: true,
    });
    if (audit.error && process.platform === 'win32') {
        const fallback = spawnSync('npm', ['audit', '--omit=dev', '--audit-level=high'], {
            cwd: root,
            stdio: 'inherit',
            shell: true,
        });
        if (fallback.error) {
            fail(`npm audit could not run: ${fallback.error.message}`);
        }
        if (fallback.status !== 0) {
            fail('npm audit reported high (or critical) issues on production dependencies');
        }
    } else if (audit.error) {
        fail(`npm audit could not run: ${audit.error.message}`);
    } else if (audit.status !== 0) {
        fail('npm audit reported high (or critical) issues on production dependencies');
    }
    ok('npm audit --omit=dev --audit-level=high passed');

    const smokeUrl = (process.env.SMOKE_URL || '').trim().replace(/\/+$/, '');
    if (smokeUrl) {
        const health = await fetch(`${smokeUrl}/health`, { signal: AbortSignal.timeout(8000) });
        if (!health.ok) {
            fail(`SMOKE_URL /health expected 2xx, got ${health.status}`);
        }
        ok(`SMOKE_URL /health -> ${health.status}`);
        const ready = await fetch(`${smokeUrl}/ready`, { signal: AbortSignal.timeout(8000) });
        if (ready.status !== 200 && ready.status !== 401 && ready.status !== 503) {
            fail(`SMOKE_URL /ready unexpected status ${ready.status}`);
        }
        ok(`SMOKE_URL /ready -> ${ready.status} (401 when READINESS_TOKEN is set is expected)`);
    } else {
        ok('SMOKE_URL not set — skipping live HTTP smoke');
    }
}

main().catch((e) => {
    fail(e && e.message ? e.message : String(e));
});
