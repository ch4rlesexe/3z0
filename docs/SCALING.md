# Scaling guide (10k+ users)

This app can serve tens of thousands of registered users and high read traffic when deployed with the checklist below. Single-node dev (`REDIS_URL` empty, in-memory rate limits) is not production-scale.

## Production requirements

| Requirement | Why |
|-------------|-----|
| **PostgreSQL** (or tuned MySQL) with enough `max_connections` | Pool default: 15 connections per Node process (`PG_POOL_MAX`) |
| **Redis** (`REDIS_URL`) | Shared rate limits, job locks, settings cache, post list/detail cache, analytics queue |
| **1 cron leader** or Redis job locks | Background jobs in `server.js` must not run N times for N replicas |
| **Reverse proxy** (nginx/Caddy) + TLS | `TRUST_PROXY=true`, gzip/brotli for text assets; CDN optional for static JS/CSS (app sends long `max-age` on those files) |
| **Run migrations** | `npm run migrate:all` — indexes in `add-query-performance-indexes`, `performance-pack` |

### Connection budget

```
DB_max_connections >= (app_replicas × PG_POOL_MAX) + admin + migrations + 10
```

Example: 4 Node processes × 15 = 60 connections; set Postgres `max_connections` ≥ 100.

## Environment (production)

```env
REDIS_URL=redis://your-redis:6379
RATE_LIMIT_ENABLED=true
TRUST_PROXY=true
PG_POOL_MAX=15
POST_PUBLIC_CACHE_TTL_SEC=120
POST_LIST_CACHE_TTL_SEC=90
NODE_ENV=production
```

Leave `REDIS_URL` empty only for local single-process dev.

## Known bottlenecks (prioritized)

### 1. Post list reaction/comment counts (resolved)

`posts.reaction_count` and `posts.comment_count` are maintained on write (`lib/post-counts.js`). Run `npm run migrate:post-counts` on existing databases to backfill.

### 2. Per-request auth DB hits (mitigated)

`lib/auth-user-cache.js` caches the user row by `userId:token_version` (Redis + in-process, `AUTH_USER_CACHE_TTL_SEC`). RBAC uses `PERM_CACHE_TTL_MS`. Both invalidate via `invalidateUserSessions()` on logout / password change / role change. With Redis, `lib/cache-invalidate-bus.js` pub/sub clears in-process Maps on every replica (Redis keys are deleted by the originating process).

### 3. Analytics writes (mitigated)

When `REDIS_URL` is set, page views and events are queued (`lib/analytics-queue.js`) and flushed in batches. Ingest is rate-limited with silent **204** responses when capped (`lib/analytics-ingest.js`). Tune `ANALYTICS_SAMPLE_RATE` (e.g. `0.5`) under extreme load.

### 4. Profile stats query (resolved)

`users.posts_count`, `wall_messages_count`, `followers_count`, `following_count` are denormalized (`lib/profile-stats.js`). Run `npm run migrate:profile-stats` on existing DBs.

### 5. Public HTML and post reads (mitigated)

- **Post API + SSR** — `lib/post-public-cache.js` caches hot list/detail/filter reads and SSR payloads in Redis + in-process memory; invalidation uses version counters (`invalidatePostPublic`, `bumpListVersion`) so publishes/edits do not require key scans.
- **Static assets** — Files of the build (`public/app-shell/assets/`) have a hash in their name and get **`Cache-Control: public, max-age=31536000, immutable`**; other files under `public/` are cached for a day (`lib/static-cache-headers.js`).
- **Pages** — `lib/reader-shell.js` keeps the built page in memory and fills in the site settings per request. Pages are sent with **`no-cache`**: keep it that way at a CDN, or visitors get old pages that ask for files of the previous release.
- **Old addresses** — `/page.html` requests 301 to `/page` (`lib/public-clean-urls.js`).

## Horizontal scaling checklist

- [ ] Redis enabled
- [x] Session store: Redis when `REDIS_URL` is set (`lib/session-store.js`)
- [ ] Job locks: `lib/job-lock.js` wraps scheduled tasks when `REDIS_URL` is set
- [ ] Do not run multiple replicas without Redis rate limiting
- [ ] Readiness: `GET /ready` with `READINESS_TOKEN` for load balancers
- [ ] Separate worker process for cron (optional): only one instance runs `setInterval` jobs

## Security at scale

- Granular admin permissions (`users.manage`, `users.ban`, `comments.delete`, etc.) — not only `admin.access`
- Keep `JWT_SECRET` ≥ 32 chars; rotate via `token_version` on password change / ban
- Never set `ENABLE_DEV_TOKEN_ROUTES=true` in production

## Monitoring

Watch:

- Postgres: active connections, slow queries, pool wait time
- Redis: memory, connected clients, command latency
- HTTP 429 rate (rate limits working)
- `PostgreSQL pool client error` logs (transient; should retry)

## Quick wins already in the codebase

- Layered rate limits (`lib/rate-limit.js`, `lib/route-rate-limits.js`)
- PG query retry on transient disconnects (`config/database.js`)
- Batched comment/wall loads (no N+1 on threads)
- Site settings Redis bundle (`lib/shared-site-settings-cache.js`)
- Public post read cache (`lib/post-public-cache.js`)
- Long-lived static asset headers (`lib/static-cache-headers.js`)
- Soft-delete columns ensured on startup (`lib/ensure-soft-delete-schema.js`)
- Health vs readiness endpoints
