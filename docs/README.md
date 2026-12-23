# Documentation index

In-repo guides go beyond **`env.example`** comments and the high-level **README**. Use these when you need to understand *why* something behaves the way it does.

## Core guides

| Guide | What it covers |
|--------|----------------|
| **[SECURITY.md](./SECURITY.md)** | CSRF-style checks, CORS, cookies, JWT, rate limits, lockout, 2FA, Turnstile, uploads, CSP, health/readiness, and operational knobs. |
| **[ARCHITECTURE.md](./ARCHITECTURE.md)** | How `server.js` wires middleware and routes, clean public URLs, static/post caching, auth, database, optional Redis, and where to change behavior safely. |

## How subsystems fit together

| Guide | What it covers |
|--------|----------------|
| **[AUTH_AND_TOKENS.md](./AUTH_AND_TOKENS.md)** | JWT **`authToken`** cookie vs `Bearer`, login and refresh, OAuth + sessions, **`ADMIN_BASE_PATH`** HTML + `{ADMIN_BASE_PATH}/api` gate vs **`/api/admin`**, verification/reset flows. |
| **[EMAIL.md](./EMAIL.md)** | SMTP from `.env` vs **`site_settings`**, cache/TTL, **`invalidateEmailCache`**, recipient/global rate limits, helper functions and call sites. |
| **[PERMISSIONS_AND_ROLES.md](./PERMISSIONS_AND_ROLES.md)** | Tables, **`requirePermission`**, legacy **`is_admin`**, admin escalation guards. |
| **[DATABASE_AND_DIALECT.md](./DATABASE_AND_DIALECT.md)** | **`DB_DRIVER`**, **`pool.execute`**, Postgres placeholder rewriting, init vs migrations, pool behavior. |
| **[SCALING.md](./SCALING.md)** | Production checklist, Redis, connection budgets, post/analytics caching, static asset headers, horizontal scaling. |

## Also useful

- **[SETUP_GUIDE.md](./SETUP_GUIDE.md)** — First-time install and checklist.
- **[../README.md](../README.md)** — Full feature list, env table, API overview, deployment.

## Automated checks

- **`npm test`** — Jest integration/unit suites under **`tests/`** (e.g. API smoke, RBAC, post public cache, clean URLs, static cache headers, grammar check, mutes, token version, cookie **`Secure`** policy). Requires a configured database for most suites.
- **`npm run ci-smoke`** — Static fragments in **`server.js`**, **`npm audit`** (production deps, high+).
- **`npm run verify:prod-env`** — Validates production **`.env`** expectations before deploy.
