# 3Z0 Blog Platform — Setup Guide

This guide matches the current repository layout and scripts. For a full variable reference, see **`env.example`** and the **Configuration** section in **`README.md`**. For deeper interconnection docs, start at **[docs/README.md](./docs/README.md)** (security, architecture, auth, email, permissions, database).

## Prerequisites

- **Node.js** 22.12 or newer (see `package.json` → `engines`)
- **npm**
- **MySQL** 8+ or **MariaDB** 10.4+, **or** **PostgreSQL** 14+
- **Git**

Optional: **Redis** (distributed rate limits + shared settings cache), **Cloudflare Turnstile** (signup CAPTCHA), SMTP for email.

## Quick start

### 1. Install dependencies

```bash
npm install
npm run build:frontend
```

The frontend build writes the production reader/admin shell into `public/app-shell/`.

### 2. Environment file

```bash
cp env.example .env
```

Edit `.env` with your database credentials, `JWT_SECRET` (≥32 characters), `BASE_URL`, and `SETUP_SECRET` (needed by the `/setup` wizard in step 6; generate one with the command shown there). In production, set `SESSION_SECRET` (≥32 characters) and `VIEW_SALT` (≥16 characters) as well; the server refuses to start without them when `NODE_ENV=production`. In development a missing `SESSION_SECRET` is replaced with a random one (sessions reset on restart).

### 3. Database

**MySQL (default)** — `DB_DRIVER=mysql` (or omit). Ensure `DB_NAME` exists or can be created; then:

```bash
npm run init-db
```

**PostgreSQL** — set `DB_DRIVER=postgres`, `DB_PORT=5432`, and a PostgreSQL user/database in `.env`. Then:

```bash
npm run init-db
```

This creates the database if needed and the schema (see `scripts/init-database.js` and `scripts/postgres/bootstrap.sql`).

### 3b. Migrations (both drivers)

```bash
npm run migrate:all
```

Idempotent: safe on a fresh database and on upgrades. Re-run it after every `git pull`.

**Wipe** (destructive):

```bash
npm run wipe-db
```

### 4. Interactive setup (optional)

```bash
npm run setup
```

Prompts for DB driver, credentials, secrets, email, Redis, optional Turnstile/OAuth, and production proxy settings; writes a full `.env` from **`env.example`** (including auto-generated **`SETUP_SECRET`**, **`VIEW_SALT`**, **`SECURITY_CONTACT`**, email From fields, **`TOTP_ISSUER`**, **`SEO_DEFAULT_OG_IMAGE`**, etc.), runs `npm install`, optional wipe, **`init-db`**, then **`migrate:all`**. It does **not** create the first admin user.

### 5. Run the server

```bash
npm run dev
```

### 6. First admin account

Open **`/setup`** in the browser when no admin user exists. The wizard:

1. Waits until the server finishes its first-run check (no more bounce to `/` mid-start).
2. Asks for admin username, email, password, and optional site name/tagline.
3. Asks for **`SETUP_SECRET`** when your `.env` has one (always in production).

If you used **`npm run setup`**, the CLI prints **`SETUP_SECRET`** in a box at the end — paste that into the wizard.

**Production:** `SETUP_SECRET` is required. Generate one if you did not use the CLI:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Local shortcut:** `ALLOW_OPEN_SETUP=true` (non-production only) skips the secret field. Prefer setting `SETUP_SECRET` anyway.

Then sign in and open the admin UI at **`ADMIN_BASE_PATH`** (default **`/admin`**, see **`env.example`**). Panel access requires the **`admin.access`** permission (the setup flow assigns the **`admin`** role).

### Permissions (not `is_admin`)

Staff capabilities come from **roles and permissions** (`user_roles` → `role_permissions` → `permissions`), checked with **`requirePermission`** in code. The **`users.is_admin`** column is only for bootstrap/setup detection; grant access by assigning roles in the admin UI. See **`docs/PERMISSIONS_AND_ROLES.md`**.

## Google and GitHub sign-in (optional)

Each button appears once its two values are in `.env` and the server has been restarted. Replace `https://example.com` with your **`BASE_URL`**; the address must match exactly, including `https` and `www`.

**Google** — [console.cloud.google.com](https://console.cloud.google.com/) → APIs & Services → Credentials → Create credentials → OAuth client ID → Web application:

- Authorized redirect URI: `https://example.com/api/auth/google/callback`
- Put the client ID and secret in **`GOOGLE_CLIENT_ID`** and **`GOOGLE_CLIENT_SECRET`**
- On the consent screen, publish the app. While it is in testing, only the test users you list can sign in

**GitHub** — Settings → Developer settings → OAuth Apps → New OAuth App:

- Authorization callback URL: `https://example.com/api/auth/github/callback`
- Put the client ID and a generated secret in **`GITHUB_CLIENT_ID`** and **`GITHUB_CLIENT_SECRET`**

For local work, make a second client or app with `http://localhost:3000` instead.

## Production: uploads folder permissions

The app writes user images (avatars, banners, post media) to **`uploads/`** at the project root. If this directory is missing or not writable by the process user, uploads fail with permission errors (often HTTP 500 from Sharp/Multer).

**Before first run on a VPS:**

```bash
cd /var/www/3z0   # or your deploy path
sudo mkdir -p uploads
sudo chown -R www-data:www-data uploads
sudo chmod 755 uploads
```

Use the same Unix user your systemd unit runs as (`User=` in the service file — commonly **`www-data`** on Ubuntu).

**After every deploy** where you copy files as root (`scp`, `rsync`, etc.), reset ownership if anything under **`uploads/`** was recreated:

```bash
sudo chown -R www-data:www-data /var/www/3z0/uploads
```

The server logs a startup warning if **`uploads/`** is not writable. Fix permissions before going live.

## Security checklist (short)

- Strong **`JWT_SECRET`** and **`SESSION_SECRET`** (production).
- Set **`BASE_URL`** to your public HTTPS origin (email links, RSS, sitemap, OAuth callbacks).
- Set **`TRUST_PROXY=true`** behind a reverse proxy so rate limits and HTTPS detection are correct.
- Set **`CORS_ALLOWED_ORIGINS`** if the browser origin is not the built-in localhost pair (dev) or your `BASE_URL` host and its `www`/apex counterpart (production); otherwise API calls from another host will fail CORS.
- Optional **`READINESS_TOKEN`** for **`GET /ready`**: leave it unset for anonymous boolean checks (no `databaseError` / `redisError` strings). Set it to require `?token=` or `Bearer` on every call; a valid token is the only case where those diagnostic fields may appear.
- **`GET /health`** for simple TCP/liveness; **`GET /api/health`** if monitors need a DB ping (response omits dependency-specific error strings); **`GET /ready`** for DB + optional Redis dependency state.
- Optional **`REDIS_URL`** for multi-instance **settings cache**, **post read cache**, **analytics queue**, and shared rate-limit counters (limits are on by default; set **`RATE_LIMIT_ENABLED=false`** only to disable).
- Configure **`SECURITY_CONTACT`** for `/.well-known/security.txt` and `/security`.

## Project layout (high level)

| Path | Role |
|------|------|
| `server.js` | Express app entry |
| `config/` | Database, Redis, email, Passport |
| `lib/` | Shared logic, caches, helpers |
| `routes/` | REST API handlers |
| `frontend/` | The site and staff panel (Vite + React) |
| `public/` | The built frontend (`app-shell/`) and images |
| `content/documents/` | Legal and policy texts |
| `docs/` | Security, architecture, scaling guides |
| `scripts/init-database.js` | Schema bootstrap (branches on driver) |
| `env.example` | Environment template |

## Further reading

- **`README.md`** — installation, configuration table, API overview, deployment.
- **`docs/SECURITY.md`** — CSRF-style headers, CORS, JWT/sessions, rate limits, 2FA, Turnstile, health endpoints.
- **`docs/ARCHITECTURE.md`** — middleware order, `routes/` map, DB/Redis, setup wizard vs CLI setup.
- **`docs/AUTH_AND_TOKENS.md`** — `authToken` cookie, Bearer, OAuth, **`ADMIN_BASE_PATH`** + `{ADMIN_BASE_PATH}/api` vs `/api/admin`.
- **`docs/EMAIL.md`** — `.env` vs `site_settings`, cache, SMTP rate limits, spam-folder UX.
- **`docs/PERMISSIONS_AND_ROLES.md`** — `requirePermission`, roles, `is_admin` legacy.
- **`docs/DATABASE_AND_DIALECT.md`** — `DB_DRIVER`, placeholders, init-db vs migrations.
- **`docs/SCALING.md`** — Redis, post/analytics caching, production connection budgets.
- **`npm run ci-smoke`** — audit + static checks for CI.
