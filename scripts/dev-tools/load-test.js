#!/usr/bin/env node
/**
 * HTTP load test — simulates many virtual users browsing the public site.
 *
 * Usage:
 *   node scripts/dev-tools/load-test.js
 *   node scripts/dev-tools/load-test.js --users 1000 --base-url http://127.0.0.1:3000
 *   npm run load-test -- --users 500 --concurrency 100
 *
 * Tips:
 * - Server must be running (npm start / npm run dev).
 * - For realistic per-user rate limits, set TRUST_PROXY=true and use --simulate-ip (default on).
 * - To measure raw throughput without 429s, set RATE_LIMIT_ENABLED=false in .env (local only).
 */

require('dotenv').config();

const DEFAULT_BASE = (process.env.LOAD_TEST_URL || process.env.SMOKE_URL || 'http://127.0.0.1:3000')
    .trim()
    .replace(/\/+$/, '');

function parseArgs(argv) {
    const opts = {
        users: 1000,
        concurrency: 50,
        baseUrl: DEFAULT_BASE,
        simulateIp: true,
        warmup: true,
        timeoutMs: 30_000,
    };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--users' && argv[i + 1]) opts.users = Math.max(1, parseInt(argv[++i], 10) || opts.users);
        else if (a === '--concurrency' && argv[i + 1]) opts.concurrency = Math.max(1, parseInt(argv[++i], 10) || opts.concurrency);
        else if ((a === '--base-url' || a === '--url') && argv[i + 1]) opts.baseUrl = String(argv[++i]).replace(/\/+$/, '');
        else if (a === '--no-simulate-ip') opts.simulateIp = false;
        else if (a === '--simulate-ip') opts.simulateIp = true;
        else if (a === '--no-warmup') opts.warmup = false;
        else if (a === '--timeout' && argv[i + 1]) opts.timeoutMs = Math.max(1000, parseInt(argv[++i], 10) || opts.timeoutMs);
        else if (a === '--help' || a === '-h') {
            console.log(`
Load test — simulate concurrent site visitors.

Options:
  --users N           Virtual users (default 1000)
  --concurrency N     Max users in flight at once (default 50)
  --base-url URL      Target origin (default ${DEFAULT_BASE})
  --simulate-ip       Send unique X-Forwarded-For per user (default on; needs TRUST_PROXY=true)
  --no-simulate-ip    All traffic from one IP (hits rate limits quickly)
  --no-warmup         Skip seed fetch before the run
  --timeout MS        Per-request timeout (default 30000)
`);
            process.exit(0);
        }
    }
    return opts;
}

function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

function syntheticIp(userIndex) {
    const n = userIndex + 1;
    return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
}

function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

async function request(baseUrl, path, { method = 'GET', body, userIndex, simulateIp, timeoutMs, stats }) {
    const url = `${baseUrl}${path}`;
    const headers = {
        Accept: 'application/json',
        'User-Agent': `3Z0-LoadTest/1.0 (user-${userIndex})`,
    };
    if (simulateIp) headers['X-Forwarded-For'] = syntheticIp(userIndex);
    if (body) headers['Content-Type'] = 'application/json';

    const started = performance.now();
    let status = 0;
    let ok = false;
    try {
        const res = await fetch(url, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(timeoutMs),
        });
        status = res.status;
        ok = res.ok;
        await res.arrayBuffer();
    } catch (err) {
        status = err.name === 'TimeoutError' ? 408 : 0;
        stats.errors.push(`${method} ${path}: ${err.message}`);
    }
    const ms = performance.now() - started;
    stats.latencies.push(ms);
    stats.total++;
    if (ok) stats.ok++;
    stats.byStatus[status] = (stats.byStatus[status] || 0) + 1;
    return { ok, status, ms };
}

async function fetchSeed(baseUrl, opts) {
    const headers = { Accept: 'application/json' };
    if (opts.simulateIp) headers['X-Forwarded-For'] = '10.0.0.1';

    const listRes = await fetch(`${baseUrl}/api/posts?limit=20&page=1`, {
        headers,
        signal: AbortSignal.timeout(opts.timeoutMs),
    });
    if (!listRes.ok) {
        throw new Error(`Seed failed: GET /api/posts → ${listRes.status}`);
    }
    const list = await listRes.json();
    const posts = (list.posts || []).filter((p) => p && (p.slug || p.id));
    if (!posts.length) {
        throw new Error('No published posts in DB — publish at least one post before load testing.');
    }

    const usernames = [...new Set(posts.map((p) => p.author_username).filter(Boolean))];
    return { posts, usernames };
}

function buildSession(seed, userIndex) {
    const post = pick(seed.posts);
    const slug = post.slug;
    const id = post.id;
    const username = seed.usernames.length ? pick(seed.usernames) : 'admin';
    const sessionId = `load_${userIndex}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const pagePath = slug ? `/blogs/${slug}` : `/blog-post?id=${id}`;

    const steps = [
        { method: 'GET', path: '/health' },
        { method: 'GET', path: '/api/posts?limit=12&page=1' },
        { method: 'GET', path: '/api/posts/trending' },
        { method: 'GET', path: '/api/posts/featured' },
        { method: 'GET', path: slug ? `/api/posts/${encodeURIComponent(slug)}` : `/api/posts/id/${id}` },
        { method: 'GET', path: `/api/posts/${id}/comments?limit=20` },
        { method: 'GET', path: `/api/posts/${id}/reactions` },
        { method: 'GET', path: `/api/users/${encodeURIComponent(username)}/profile` },
        { method: 'GET', path: `/api/users/${encodeURIComponent(username)}/posts?limit=10` },
        { method: 'GET', path: `/api/users/search?q=${encodeURIComponent(pick(['node', 'blog', 'test', 'api', 'web']))}` },
        { method: 'GET', path: '/api/announcements/active' },
        {
            method: 'POST',
            path: '/api/analytics/track',
            body: {
                page_url: pagePath,
                session_id: sessionId,
                view_duration: Math.floor(Math.random() * 120) + 5,
                device_type: pick(['desktop', 'mobile', 'tablet']),
                browser: pick(['Chrome', 'Firefox', 'Safari', 'Edge']),
                os: pick(['Windows', 'macOS', 'Linux', 'Android', 'iOS']),
            },
        },
        {
            method: 'POST',
            path: '/api/analytics/event',
            body: {
                session_id: sessionId,
                event_type: pick(['scroll_depth', 'click', 'time_on_page', 'page_visible']),
                event_data: { load_test: true, depth: Math.floor(Math.random() * 100) },
            },
        },
    ];

    if (Math.random() < 0.35) {
        steps.push({ method: 'GET', path: '/api/posts/filters' });
    }
    if (Math.random() < 0.25) {
        steps.push({ method: 'GET', path: `/api/users/${encodeURIComponent(username)}/wall?limit=15` });
    }
    if (Math.random() < 0.2) {
        const page = 1 + Math.floor(Math.random() * 3);
        steps.push({ method: 'GET', path: `/api/posts?limit=12&page=${page}&sort=most_reactions` });
    }

    return steps;
}

async function runUserSession(seed, userIndex, opts, stats) {
    const steps = buildSession(seed, userIndex);
    for (const step of steps) {
        await request(opts.baseUrl, step.path, {
            method: step.method,
            body: step.body,
            userIndex,
            simulateIp: opts.simulateIp,
            timeoutMs: opts.timeoutMs,
            stats,
        });
    }
}

async function runPool(tasks, concurrency) {
    let index = 0;
    async function worker() {
        while (index < tasks.length) {
            const i = index++;
            await tasks[i]();
        }
    }
    const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
    await Promise.all(workers);
}

function printReport(opts, stats, elapsedMs) {
    const sorted = [...stats.latencies].sort((a, b) => a - b);
    const rps = stats.total / (elapsedMs / 1000);
    const successPct = stats.total ? ((stats.ok / stats.total) * 100).toFixed(1) : '0';

    console.log('\n═══════════════════════════════════════');
    console.log('  3Z0 load test results');
    console.log('═══════════════════════════════════════');
    console.log(`Target:        ${opts.baseUrl}`);
    console.log(`Virtual users: ${opts.users}`);
    console.log(`Concurrency:   ${opts.concurrency}`);
    console.log(`Simulate IP:   ${opts.simulateIp ? 'yes (X-Forwarded-For per user)' : 'no'}`);
    console.log(`Duration:      ${(elapsedMs / 1000).toFixed(2)}s`);
    console.log(`Requests:      ${stats.total} (${rps.toFixed(1)} req/s)`);
    console.log(`Success (2xx): ${stats.ok} (${successPct}%)`);
    console.log('\nLatency (ms):');
    console.log(`  p50:  ${percentile(sorted, 50).toFixed(1)}`);
    console.log(`  p95:  ${percentile(sorted, 95).toFixed(1)}`);
    console.log(`  p99:  ${percentile(sorted, 99).toFixed(1)}`);
    console.log(`  max:  ${sorted.length ? sorted[sorted.length - 1].toFixed(1) : 0}`);

    const statusLines = Object.entries(stats.byStatus)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([code, n]) => `  ${code}: ${n}`);
    if (statusLines.length) {
        console.log('\nStatus codes:');
        console.log(statusLines.join('\n'));
    }

    if (stats.byStatus[429]) {
        console.log('\nNote: Many 429 responses — rate limits are working.');
        console.log('  Use TRUST_PROXY=true + --simulate-ip, or RATE_LIMIT_ENABLED=false for local throughput tests.');
    }

    const uniqueErrors = [...new Set(stats.errors)].slice(0, 8);
    if (uniqueErrors.length) {
        console.log('\nSample errors:');
        uniqueErrors.forEach((e) => console.log(`  - ${e}`));
        if (stats.errors.length > uniqueErrors.length) {
            console.log(`  … and ${stats.errors.length - uniqueErrors.length} more`);
        }
    }
    console.log('═══════════════════════════════════════\n');
}

async function main() {
    const opts = parseArgs(process.argv);
    const stats = {
        total: 0,
        ok: 0,
        latencies: [],
        byStatus: {},
        errors: [],
    };

    console.log(`\n🔥 Load test → ${opts.baseUrl}`);
    console.log(`   ${opts.users} users, concurrency ${opts.concurrency}\n`);

    try {
        const health = await fetch(`${opts.baseUrl}/health`, { signal: AbortSignal.timeout(8000) });
        if (!health.ok) throw new Error(`/health returned ${health.status}`);
    } catch (e) {
        console.error(`Cannot reach server at ${opts.baseUrl}: ${e.message}`);
        console.error('Start the app first: npm start');
        process.exit(1);
    }

    let seed;
    if (opts.warmup) {
        process.stdout.write('Seeding post/usernames from API… ');
        try {
            seed = await fetchSeed(opts.baseUrl, opts);
            console.log(`ok (${seed.posts.length} posts)\n`);
        } catch (e) {
            console.error(`\n${e.message}`);
            process.exit(1);
        }
    }

    const started = performance.now();
    const tasks = Array.from({ length: opts.users }, (_, userIndex) => () =>
        runUserSession(seed, userIndex, opts, stats)
    );
    await runPool(tasks, opts.concurrency);
    const elapsedMs = performance.now() - started;

    printReport(opts, stats, elapsedMs);

    const failRate = stats.total ? (stats.total - stats.ok) / stats.total : 0;
    process.exit(failRate > 0.15 ? 1 : 0);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
