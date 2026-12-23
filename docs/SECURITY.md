# Security model

This document describes the main security controls in this codebase and where they live. It is aimed at operators and contributors who need to reason about threats without reading every file.

## Layers

1. **Network / TLS** — Terminate TLS in front of the app (reverse proxy or platform). Optional **`ENFORCE_HTTPS`** in `server.js` redirects HTTP to HTTPS in production when enabled; it prefers **`BASE_URL`** so the redirect target is not driven by a forged `Host` header alone.
2. **HTTP headers** — **Helmet** configures CSP (with nonces for inline script where applicable), HSTS in production, and related headers. See `server.js` around the `helmet` setup.
3. **CORS** — Not a substitute for auth. The server uses an **allow-list** of `Origin` values. If **`CORS_ALLOWED_ORIGINS`** is empty, **built-in defaults** apply: in development, `http://localhost:3000` and `http://127.0.0.1:3000`; in production, the origin of **`BASE_URL`** plus its `www`/apex counterpart (falling back to the reference `3z0.org` hosts only if `BASE_URL` is unset or invalid). Cross-origin browser calls from any other origin will not receive `Access-Control-Allow-Origin` and the browser will block the response. Set **`CORS_ALLOWED_ORIGINS`** explicitly for custom domains or dev servers on other ports.
4. **Rate limiting** — **Enabled by default** (`RATE_LIMIT_ENABLED` unset, `true`, or `1`). Set **`RATE_LIMIT_ENABLED=false`** only for local debugging. All `createLimiter()` middleware and outbound email caps in `config/email.js` honor this flag. Limits are layered (global `/api/*`, per-router, handler-specific) and can use **`REDIS_URL`** with **`TRUST_PROXY=true`** behind a reverse proxy. Public analytics ingest paths (**`/api/analytics/track`**, **`/event`**, **`/search`**) are excluded from the generic API write cap and use dedicated limiters that respond with **204** when capped so browsers do not log **429** errors (`lib/analytics-ingest.js`, `lib/route-rate-limits.js`).
5. **Body size** — Default JSON/urlencoded body cap is **256 KB** (`server.js`). **`POST /api/setup`** uses a smaller JSON cap. Large content should use multipart uploads where routes define **Multer** limits (typically **5 MB** per file).
6. **SQL** — Route handlers use parameterized **`pool.execute`** queries. Do not concatenate user input into SQL strings.
7. **Error responses** — Unhandled errors hit a global handler in **`server.js`** that logs the stack server-side. **`/api/*`** and JSON-typical **`Accept`** values get a generic **`{ "message": "Something went wrong!" }`** body; browser navigations that prefer HTML get a minimal HTML error page instead.

## Authentication and sessions

- **JWT** — Access tokens are signed with **`JWT_SECRET`** (minimum length enforced in `server.js`). Verification pins algorithm **HS256** (`middleware/auth.js`). Tokens can be sent in an **httpOnly cookie** (`authToken`) or **`Authorization: Bearer`**. A **`token_version`** claim can invalidate old tokens after password change or forced logout when the DB column exists.
- **Express session** — Used for OAuth state and session-backed flows; **`SESSION_SECRET`**, **`SESSION_COOKIE_MAX_AGE_MS`**, and optional **`SESSION_COOKIE_SECURE`** are documented in **`env.example`**. Production requires a strong **`SESSION_SECRET`**. The JWT **`authToken`** cookie uses the same **`Secure`** rule via **`lib/cookie-secure.js`** so both cookies behave consistently.
- **OAuth** — Google/GitHub strategies are registered in **`config/passport.js`** when client ID/secret env vars are set. Callback URLs are derived from **`BASE_URL`**. Existing local accounts are **linked by email** when the IdP returns the same address; operators should treat IdP email integrity as part of their trust model.

## CSRF mitigation for cookie-based API calls

For **POST**, **PUT**, **PATCH**, and **DELETE** under **`/api/`**, the app accepts either:

1. A session-bound **`X-CSRF-Token`** (issued by **`GET /api/csrf`** and injected as `<meta name="csrf-token">` on HTML via `sendHtml`), or
2. Legacy **`X-Requested-With: XMLHttpRequest`** (same-origin custom header; still useful for older clients).

First-party pages load **`/js/csrf.js`**, which prefers the meta token / `/api/csrf` and attaches **`X-CSRF-Token`** together with **`X-Requested-With`**. Browsers do not send arbitrary cross-origin custom headers without a successful CORS preflight; disallowed origins do not get ACAO, so simple malicious sites cannot drive state-changing requests with the user’s cookies alone.

**Exemptions** (still reviewed case-by-case) include, among others:

- **`/api/security/csp-report`** (browser reports may not set custom headers)
- Public analytics ingest and **`/api/analytics/session/end`** (beacon cannot set headers). Ingest endpoints return **204** on success and when rate-limited (no JSON **429** in the browser console). The client batches routine events in **`public/js/analytics.js`**.

**Not exempt:** login, register, forgot-password, reset-password, and verify — same-origin pages must send **`X-Requested-With`** (see **`public/js/auth.js`**, **`public/forgot-password.html`**, **`public/reset-password.html`**, **`public/verify-email.html`**). Legacy **`GET /api/auth/reset-password/:token`** and **`GET /api/auth/reactivate/:token`** return **410**; tokens belong in the URL **hash** on static pages, not in API path segments (access logs redact legacy path patterns).

First-party front-end code should send **`X-Requested-With`** on all state-changing API calls (see `public/js/auth.js`, `public/js/main.js`, admin common helpers, **`public/setup.html`**, etc.).

## First-run setup

- **`POST /api/setup`** creates the initial admin when no admin exists. It is **not** CSRF-exempt: **`public/setup.html`** sends **`X-Requested-With`**.
- In **production**, **`SETUP_SECRET`** must be set; the client sends the same value as **`setup_secret`** (JSON) or **`X-Setup-Secret`**. Wrong secret → **403**; missing server config → **503**.
- **`setupLimiter`** caps attempts (8/hour per IP). See **`README.md`** → *First-run setup*.

## Account lockout

Per-account failed password attempts are tracked in **`routes/auth.js`** with constants **`LOCKOUT_THRESHOLD`**, **`LOCKOUT_WINDOW_MS`**, and **`LOCKOUT_DURATION_MS`**. This complements IP-based rate limits. Lockout is best-effort: DB errors updating counters are swallowed so login is not bricked.

## Two-factor authentication (TOTP)

- **Enrollment and verification** — **`routes/two-factor.js`**. Secrets and backup codes are stored server-side; QR and manual entry material are shown only during setup.
- **Enforcement** — **`middleware/auth.js`** can require 2FA for all users or admins based on **site settings** (cached via **`lib/shared-site-settings-cache.js`**, Redis-aware). Certain paths are **allow-listed** so users can reach **`/api/2fa/*`**, logout, and minimal public config without already having 2FA satisfied.

## Registration CAPTCHA (Turnstile)

When **`TURNSTILE_SECRET_KEY`** and **`TURNSTILE_SITE_KEY`** are set, registration verifies the Turnstile token server-side (`lib/captcha.js`, `routes/auth.js`). The signup page loads the widget and CSP allows the Cloudflare script where configured.

## File uploads

- **Multer** validates type/size per route; non-multer errors should go through **`lib/upload-error.js`** so clients get stable messages without raw internal errors.
- **Magic bytes** — after Multer (memory storage), **`lib/upload-magic.js`** rejects buffers that are not real JPEG/PNG/GIF/WebP (or `%PDF-` for PDF import). Image persistence still runs through **`utils/image-optimizer.js`** (sharp + a second magic-byte check) with server-generated filenames.
- **Admin profile pictures** use server-generated filenames; user-controlled names are not trusted in URLs.

## Content Security Policy (CSP)

Per-response nonces are applied to static `script` and `style` tags in HTML via **`injectNonce`** / **`injectCspNonceMeta`** in **`lib/send-html.js`** (wired through **`createSendHtml`** from **`server.js`**). The meta tag **`csp-nonce`** lets client scripts (for example **`public/js/notifications-toast.js`**) attach the same nonce to dynamically created `style` elements, satisfying **`style-src-elem`** without **`unsafe-inline`** for those blocks.

**`script-src-attr`** and **`style-src-attr`** are both **`'none'`**: inline **`on*`** handlers use delegated **`data-action`** listeners, and **`style="..."`** attributes are replaced with CSS utility classes. Dynamic colors/backgrounds are declared with **`data-color`**, **`data-bg-color`**, **`data-border-color`**, and **`data-bg-image`** and applied through the CSSOM by **`public/js/image-fallback.js`** (**`applyDataStyles`**). Quill post colors follow the same path (**`lib/quill-content.js`** emits data attrs; **`lib/sanitize.js`** migrates legacy **`style="color/background-color"`**). Do not reintroduce **`style="..."`** in HTML or JS templates. Defense in depth for user HTML remains **`lib/sanitize.js`** on the server.

Violations may be **POST**ed to **`/api/security/csp-report`**, rate-limited, parsed best-effort, and summarized via **`lib/security-log.js`**. The endpoint is exempt from the **`X-Requested-With`** requirement so browsers can report.

## Health and readiness

- **`GET /health`** — Liveness; does not hit the database.
- **`GET /api/health`** — Legacy-friendly check that pings the database. Returns **`{ status, timestamp }`**; on failure the status is **`unhealthy`** with the same timestamp shape only (no dependency-specific error strings in the JSON body—details stay in server logs).
- **`GET /ready`** — Database and optional Redis. **`databaseError` / `redisError`** strings are only included when **`READINESS_TOKEN`** is set **and** the caller supplies a matching **`?token=`** or **`Authorization: Bearer`** value. Without a configured token, only boolean status is returned (no raw dependency diagnostics to anonymous callers).

## Registration and email verification tokens

New accounts are created with **`verification_token_hash`** + **`verification_token_expires`** (and a one-time plaintext token is only sent in email, not stored as the sole secret). If the schema cannot store hashed verification material after an automatic repair attempt, registration returns **503** with a generic message—operators should run **`npm run init-db`** / migrations rather than expecting a legacy plaintext-token fallback.

## Admin terminal RBAC

Terminal commands are **deny-by-default**. Only `/help` and `/whoami` run with `admin.terminal` alone; every other keyword maps to the same permission as the equivalent REST API (see `TERMINAL_COMMAND_PERMISSIONS` in `lib/admin-terminal-rbac.js`). Command implementations live in **`lib/admin-terminal-commands.js`**.

## LanguageTool outbound URL

`LANGUAGETOOL_API_URL` is allowlisted (`api.languagetool.org` / `api.languagetoolplus.com` plus optional `LANGUAGETOOL_ALLOW_HOSTS`). Private and link-local resolved IPs are blocked (`lib/safe-fetch-url.js`).

## Disclosure

**`SECURITY_CONTACT`** drives **`/.well-known/security.txt`** and the **`/security`** page. Keep it current for production deployments.

## Related guides

- **[AUTH_AND_TOKENS.md](./AUTH_AND_TOKENS.md)** — Cookie vs Bearer, OAuth, admin auth paths.
- **[EMAIL.md](./EMAIL.md)** — SMTP configuration and outbound rate limits.
- **[PERMISSIONS_AND_ROLES.md](./PERMISSIONS_AND_ROLES.md)** — RBAC and privilege checks.
