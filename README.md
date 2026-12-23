# 3Z0

Blog and research publishing platform. Node/Express API, MySQL or PostgreSQL, optional Redis, and a Vite/React reader + admin shell (`frontend-2` builds into `public/app-shell/`).

**Live:** [3z0.org](https://3z0.org)  
**License:** [MIT](LICENSE) · **Release:** [v2.0.2](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

If you want the long form (auth flows, email, RBAC, scaling), start at [`docs/README.md`](docs/README.md). This file is the on-ramp.

---

## Features

**Publishing**
- Posts with rich text, categories, tags, slugs, drafts / publish / schedule
- Co-authors and contributor invites
- Comments (nested), reactions, wall messages on profiles
- Follows, notifications, user ignore/block

**Site**
- Scroll-driven homepage stack (WebGL when the GPU is there; animated SVG fallback when it isn’t)
- Research lab / archive desks, category filters across the catalog
- Clean public URLs (`/blog`, `/user/:username`, …) plus sitemap / RSS hooks

**Admin**
- RBAC (roles + permissions), moderation, punishments, activity log
- Analytics dashboard, settings, announcements
- In-app admin terminal (`/warn`, `/tempban`, etc.)
- Optional Cloudflare Turnstile, Google/GitHub OAuth, LanguageTool grammar check

**Ops**
- `DB_DRIVER=mysql` or `postgres`
- Optional Redis for shared sessions, rate limits, and caches
- CSP, CSRF-style checks, rate limits, 2FA/TOTP for staff-capable accounts

---

## Requirements

| Need | Notes |
|------|--------|
| Node.js | **22.12+** (`package.json` → `engines`) |
| Database | MySQL 8+ / MariaDB 10.4+, **or** PostgreSQL 14+ |
| Optional | Redis, SMTP, Turnstile, OAuth apps |

---

## Quick start

```bash
git clone https://github.com/ch4rlesexe/3z0.git
cd 3z0
cp env.example .env
```

Edit `.env` at least for:

- `DB_HOST` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` / `DB_PORT`
- `DB_DRIVER` — `mysql` (default) or `postgres`
- `JWT_SECRET` — ≥ 32 characters
- `BASE_URL` — e.g. `http://localhost:3000` (no trailing slash)
- `SETUP_SECRET` — any long random string; the `/setup` wizard asks for it (see [First-run / setup secret](#first-run--setup-secret))

```bash
npm install
npm run build:frontend
npm run init-db
npm run migrate:all
npm run dev
```

Open http://localhost:3000 → **`/setup`** to create the first admin.

Production also needs `SESSION_SECRET` (≥ 32) and `VIEW_SALT` (≥ 16); the server won't start without them. In development a missing `SESSION_SECRET` is replaced with a random one, so sessions reset on restart.

More guided path: [`docs/SETUP_GUIDE.md`](docs/SETUP_GUIDE.md).  
CLI helper that writes a fuller `.env` and runs init/migrate: `npm run setup` (still use the browser `/setup` for the admin user).

### PostgreSQL

```env
DB_DRIVER=postgres
DB_PORT=5432
# optional: DB_POSTGRES_ADMIN_DB=postgres
```

Same `init-db` + `migrate:all` after that. TLS and pool knobs are documented in `env.example`.

### First-run / setup secret

| Env | When |
|-----|------|
| `SETUP_SECRET` | **Required** if `NODE_ENV=production`. Sent from the `/setup` form (or `X-Setup-Secret`). |
| `ALLOW_OPEN_SETUP=true` | Dev only — lets you skip the secret locally. Never in production. |

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## Configuration (high signal)

Canonical reference: **`env.example`** (comments on every variable). The ones people usually trip on:

| Variable | Why it matters |
|----------|----------------|
| `BASE_URL` | Email links, RSS, OAuth redirect URIs — must match the public origin |
| `JWT_SECRET` / `SESSION_SECRET` | Auth + sessions; production enforces length |
| `VIEW_SALT` | Post view dedup hashing; required in production |
| `TRUST_PROXY` | Set `true` behind nginx/Cloudflare or rate limits see the proxy IP |
| `ENFORCE_HTTPS` | Only with a correct proxy + `TRUST_PROXY`, or you get redirect loops |
| `CORS_ALLOWED_ORIGINS` | Optional. Defaults to localhost:3000 in development and your `BASE_URL` host (plus its `www`/apex twin) in production |
| `ADMIN_BASE_PATH` | Default `/admin`; change if you want a quieter admin URL |
| `REDIS_URL` | Multi-instance sessions, shared rate limits, read caches |
| `EMAIL_*` | Verification / reset mail; app runs without SMTP, links just won’t send |
| `TURNSTILE_*` / `GOOGLE_*` / `GITHUB_*` | Optional captcha + OAuth |

Authorization is **permission-based** (e.g. `admin.access`, `posts.create`). The `users.is_admin` column still exists for legacy/setup checks — don’t use it as your real ACL. See [`docs/PERMISSIONS_AND_ROLES.md`](docs/PERMISSIONS_AND_ROLES.md).

---

## Day-to-day commands

| Command | Purpose |
|---------|---------|
| `npm run dev` | Dev server (nodemon) |
| `npm start` | Production entry |
| `npm run build:frontend` | Rebuild reader/admin into `public/app-shell/` |
| `npm run init-db` | Create/upgrade schema + seed roles/permissions |
| `npm run migrate:all` | Idempotent migrations for existing DBs |
| `npm run wipe-db` | Destroy and recreate DB (dev only) |
| `npm run test:unit` | Jest without a database |
| `npm run test:integration` | DB-backed suites (schema required) |
| `npm run ci-smoke` | Static checks + production `npm audit` |
| `npm run verify:prod-env` | Operator check against a local `prod.env` |

Default ports: app **3000**, MySQL **3306**, Postgres **5432**.

- Site: `http://localhost:3000`
- Admin: `http://localhost:3000/admin` (or your `ADMIN_BASE_PATH`)
- Setup: `http://localhost:3000/setup` (only while no admin exists)

---

## Project layout

```
server.js                 Express entry
routes/                   HTTP API
lib/                      Shared logic (auth helpers, caches, dialect, …)
middleware/               Auth, mutes, …
config/                   DB, Redis, email, passport
frontend-2/               Production React UI (source)
public/app-shell/         Built UI (committed for simple deploys)
public/                   Other static / legacy pages
docs/                     Architecture, security, email, scaling, …
scripts/                  init-db, migrations, smoke tools
tests/                    Jest
uploads/                  User media (gitignored contents)
frontend-idea/            Experimental UI — not what production serves
```

After UI changes under `frontend-2/`, always `npm run build:frontend` before you expect `public/app-shell/` to change.

---

## Docs map

| Guide | Contents |
|-------|----------|
| [SETUP_GUIDE.md](docs/SETUP_GUIDE.md) | Install checklist |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Middleware order, routes, caching |
| [SECURITY.md](docs/SECURITY.md) | CSP, CSRF-style checks, cookies, lockout, uploads |
| [AUTH_AND_TOKENS.md](docs/AUTH_AND_TOKENS.md) | JWT cookie vs Bearer, OAuth, admin path |
| [EMAIL.md](docs/EMAIL.md) | SMTP vs `site_settings`, rate limits |
| [PERMISSIONS_AND_ROLES.md](docs/PERMISSIONS_AND_ROLES.md) | RBAC model |
| [DATABASE_AND_DIALECT.md](docs/DATABASE_AND_DIALECT.md) | mysql vs postgres quirks |
| [SCALING.md](docs/SCALING.md) | Redis, pools, horizontal notes |

Root [SECURITY.md](SECURITY.md) is for **reporting vulnerabilities** (email, not public issues).

---

## Deploy sketch

1. Copy `env.example` → production secrets; `NODE_ENV=production`
2. `npm ci` (or `npm install`) + `npm run build:frontend`
3. `npm run init-db` once on a new DB, then `npm run migrate:all` on upgrades
4. Process manager runs `npm start` (or `node server.js`) behind TLS-terminating proxy
5. Set `TRUST_PROXY=true`; register OAuth callbacks against your real `BASE_URL`

There’s no magic PaaS button in-repo — it’s a normal Node app plus a database.

---

## Contributing

Fork, branch off `main`, keep PRs focused. Run `npm run test:unit` (and integration if you touched DB/API). See [CONTRIBUTING.md](CONTRIBUTING.md).

Security: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) — Copyright (c) 2026 Charlie / 3Z0
