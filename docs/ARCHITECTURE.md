# Architecture

How the Express app is structured, in request order and by responsibility. File paths are relative to the repository root.

## Request lifecycle (simplified)

```mermaid
flowchart TD
  A[Incoming HTTP] --> B[Trust proxy / HTTPS redirect]
  B --> C[Helmet + security headers]
  C --> D[CORS + cookies + body parsers]
  D --> E[General /api rate limit]
  E --> F[CSRF-style X-Requested-With for mutating /api]
  F --> G[Route-specific limiters and routers]
  G --> H{Response type}
  H -->|Static JS/CSS/images| I[Long-lived Cache-Control]
  H -->|Legacy /page.html| J[301 to clean URL]
  H -->|HTML page| K[sendHtml + CSP nonce + link rewrite]
  H -->|/blogs/:slug| L[SSR EJS + post cache]
  H -->|/api/*| M[JSON]
  I --> N[404 or global error handler]
  J --> N
  K --> N
  L --> N
  M --> N
```

Not every request hits every step (e.g. static assets short-circuit before HTML handling), but **`server.js`** defines the overall order.

## Main entry: `server.js`

Responsibilities include:

- **Express `trust proxy`** — Set to **`1`** only when **`TRUST_PROXY=true`**, so `X-Forwarded-*` is trusted from one hop (see Express docs). Needed for correct **`req.ip`** and secure cookies behind nginx, Cloudflare, etc.
- **Helmet** — CSP, HSTS (production), and related headers.
- **CORS** — Allow-list logic and **`credentials: true`** for cookie-based auth.
- **Body parsing** — JSON and urlencoded with a **256 KB** cap; **multipart** is skipped so Multer on individual routes can parse uploads.
- **Session** — `express-session` configuration and cookie options.
- **Rate limits** — Broad `/api/` limiter plus tighter buckets for auth, contact writes, CSP reports, etc.
- **CSRF-style gate** — `X-Requested-With` on state-changing `/api` requests (see **`docs/SECURITY.md`**).
- **Maintenance mode** — Middleware that can return **503** for HTML navigations when a site setting is enabled, while still allowing assets and admin/auth APIs through.
- **Clean public URLs** — **`lib/public-clean-urls.js`** maps legacy **`/page.html`** paths to extensionless routes (e.g. **`/blog`**, **`/account`**) via **`publicHtmlRedirectMiddleware`** (301). Admin pages under **`/admin/`** and partials under **`/styling/`** keep **`.html`** paths. **`sendHtml`** runs **`rewritePublicHtmlLinks`** so served HTML links and canonicals point at clean URLs.
- **Static files** — **`express.static`** on **`public/`** and **`/uploads`**. JS, CSS, fonts, and images get long-lived **`Cache-Control`** via **`lib/static-cache-headers.js`**; HTML still flows through **`sendHtml`** (CSP nonces, no long-lived HTML cache).
- **HTML pages** — Explicit **`app.get('/blog', …)`** routes and a catch-all for clean paths call **`sendHtml`** to read **`public/*.html`**, inject CSP nonces, and rewrite links.
- **Blog SSR** — **`GET /blogs/:slug`** renders **`views/blog-post.ejs`** for published posts (co-authors, comment lock, view counts). Hot reads use **`lib/post-public-cache.js`** (Redis + in-process, version-based invalidation).
- **API mounts** — **`/api/auth`**, **`/api/posts`**, **`/api/admin`**, **`/api/users`**, **`/api/ignore`**, analytics, notifications, follows, comments, **`/api/2fa`**, announcements, and **`/api/contact`** (contact is mounted with its own read/write limiters earlier in the file).
- **Scheduled work** — A timer publishes **scheduled** posts when **`published_at`** is due (non-test environments).

## Route modules (`routes/`)

| Prefix | Module | Role |
|--------|--------|------|
| `/api/auth` | `auth.js` | Register, login, logout, refresh, verify email, password reset, OAuth callbacks. |
| `/api/posts` | `posts.js` | Public listing, CRUD, reactions, co-author flows, Multer for featured images. |
| `/api/admin` | `admin.js` | Staff dashboard APIs, moderation, settings, terminal-style commands, exports. |
| `/api/users` | `users.js` | Profiles, wall, uploads, account settings. |
| `/api/comments` | `comments.js` | Comment CRUD and moderation hooks. |
| `/api/follows` | `follows.js` | Follow graph and privacy-aware queries. |
| `/api/notifications` | `notifications.js` | In-app notifications. |
| `/api/analytics` | `analytics.js` | Public ingest + reporting endpoints (role-gated where needed). |
| `/api/2fa` | `two-factor.js` | TOTP setup, verify, disable, backup codes. |
| `/api/contact` | `contact.js` | Contact form and thread token flows (mounted in `server.js` with extra limiters). |
| `/api/announcements` | `announcements.js` | Site announcements. |
| `/api/ignore` | `ignore.js` | Per-user ignore list; filters feeds, notifications, and interactions via **`lib/user-mutes.js`**. |

**`POST /api/posts/grammar-check`** (in **`posts.js`**) proxies **LanguageTool** for contributors with **`posts.create`**; see **`lib/grammar-check.js`** and **`LANGUAGETOOL_*`** in **`env.example`**.

Admin UI static assets live under **`public/admin/`** (URLs still use **`.html`**, e.g. **`/admin/dashboard.html`**). **`server.js`** serves HTML at **`ADMIN_BASE_PATH`** (default **`/admin`**) and mounts **`${ADMIN_BASE_PATH}/api`** with **`requireAdminAuth`** so in-process admin XHR can share the same JWT + role + 2FA checks as the panel shell.

## Authentication middleware (`middleware/auth.js`)

- **`authenticateToken`** — Reads JWT from cookie or `Authorization`, verifies signature/claims, loads user, checks ban/deactivation, **`attachEffectiveAdmin`**, optional **token_version**, and **2FA enforcement** against cached site settings.
- **Permission helpers** — **`requirePermission`**, **`requireAdmin`**, etc., for fine-grained RBAC used by posts and admin routes.

## Database (`config/database.js`)

- **`DB_DRIVER`** selects **MySQL** or **PostgreSQL** pool implementation.
- **`lib/db-dialect.js`** helps a few code paths branch on the active driver (for example admin terminal stats).

## Optional Redis (`config/redis.js`, `lib/rate-limit.js`, caches)

When **`REDIS_URL`** is set, rate limit keys can be shared across processes, **`lib/shared-site-settings-cache.js`** can share site settings (including 2FA policy) across instances, **`lib/post-public-cache.js`** can cache public post lists/detail/SSR payloads, and **`lib/analytics-queue.js`** can batch analytics writes. When Redis is unavailable, code falls back to in-memory behavior where implemented.

Tune cache TTLs with **`POST_LIST_CACHE_TTL_SEC`**, **`POST_PUBLIC_CACHE_TTL_SEC`**, **`POST_FILTERS_CACHE_TTL_SEC`**, and **`ANALYTICS_*`** vars in **`env.example`**.

## First-run setup

- **`setup.js`** (CLI) writes a starter **`.env`** and runs **`init-db`**; it does **not** create an admin user.
- **`POST /api/setup`** (browser wizard) creates the first admin when no admin exists; it uses a bounded JSON body and **requires** the same **`X-Requested-With: XMLHttpRequest`** CSRF header as other mutating API routes (see **`public/setup.html`**).

## Tests

**`npm test`** runs Jest suites under **`tests/`** (API smoke, RBAC, post cache, clean URLs, static cache headers, grammar check, ignores, token version, etc.). Most integration tests load **`server.js`** without listening and require a reachable database configured in **`.env`**. The global error handler returns generic JSON for **`/api/*`** failures and minimal HTML for typical browser **`Accept: text/html`** errors.

## Related guides

- **[AUTH_AND_TOKENS.md](./AUTH_AND_TOKENS.md)** — JWT cookie, OAuth session, admin auth.
- **[EMAIL.md](./EMAIL.md)** — SMTP stack and rate limits.
- **[PERMISSIONS_AND_ROLES.md](./PERMISSIONS_AND_ROLES.md)** — RBAC and admin guards.
- **[DATABASE_AND_DIALECT.md](./DATABASE_AND_DIALECT.md)** — **`pool.execute`** and schema lifecycle.
- **[SCALING.md](./SCALING.md)** — Production Redis, caching, and horizontal scaling.
