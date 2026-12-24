# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.3] - 2026-12-23

### Added

- **Signed-in devices** in Account → Security: see each one, sign out one or all others
- **Security emails** for a sign-in from a new browser, password, email and two-factor changes, and changes made by staff
- **Resend the verification email** from the sign-in, sign-up and verify screens
- Unsaved post text is kept in the writer's browser (14 days) and comes back after a reload, a crash or signing in again
- A switch for sign-ups in the staff settings, and a sign-in link for staff on the maintenance page
- CI type-checks and builds the frontend

### Changed

- The old HTML frontend is gone (`public/*.html`, `public/js`, `public/admin`, `views/`): every page is the built app. Legal texts live in `content/documents/`
- Post lists send an excerpt and the reading time instead of whole articles
- Pages load their own script: the main one went from 1.39 MB to 0.19 MB
- Changing your email address, and turning on two-factor, needs your password or a code sent to the current address
- Staff cannot ask for the code that removes someone's two-factor for 7 days after staff changed that account's email address
- Enabling a post that staff disabled puts it back as it was: a draft stays a draft
- "Sign out" ends the session on that device only
- Site name, tagline and theme reach the public site on MySQL too, page titles and texts included; the retired `classic` theme shows as `ocean`
- The Content-Security-Policy allows no CDNs any more

### Fixed

- Temporary bans end on time, and Unban lifts every kind of ban
- "Hold comments for review" holds comments
- Signing in a day after the last visit no longer signs you straight out
- Restoring a revision puts it in the editor instead of changing the live post
- A database outage at startup no longer sends visitors to `/setup`
- A failed staff request can no longer stop the server
- Unpublished posts stay hidden when Redis is off
- Searching posts works without the full-text index
- On MySQL, mutes, unmutes and temporary deactivations reach the punishment history, and people are told they were muted
- "Sign out" says so when the server could not end the session
- The phone menu is readable over the page and closes with Escape
- The homepage starts at the top and its scenes follow scrolling, instead of playing through on load

### Security

- Comments, reactions and co-authors of unpublished posts are only sent to people who may open the post
- Muted people can no longer edit earlier comments and wall messages
- Wall messages notify at most ten mentioned people, and hidden ones stay out of the feed
- Limits on the work that posts, comments and revision comparisons can cause
- Staff can only hand out permissions they have themselves
- Ids in staff requests must be plain numbers
- Google and GitHub sign-in is tied to the browser that started it (`state`)

### Notes for operators

- Startup adds the `auth_sessions` table and a few columns by itself, and on MySQL turns `notifications.type` and `punishment_history.action_type` into text columns. People stay signed in, but sign-ins from before the update are not in the device list
- Security and verification emails need SMTP and a public `BASE_URL`
- `signup_open` is enforced now: if it is saved as `0`, sign-ups are closed after the update
- Run `npm run migrate:performance-pack` once if you never have, for fast search
- Custom pages or scripts that loaded files from `/js`, `/css` or `/styling` must stop doing so

## [2.0.2] - 2026-12-22

First release published to the public repository.

### Security

- `mysql2` 3.27 (SQL injection under `NO_BACKSLASH_ESCAPES`, GHSA-f763-mv98-7rv9)
- `sanitize-html` 2.19 with `htmlparser2` 12 / `domutils` 4.1 (deep-nesting and quadratic-time advisories); dropped the old `htmlparser2` override
- Upload hardening: image and PDF uploads are checked by magic bytes, not just extension and MIME type
- `npm audit` is clean for production and dev dependencies

### Fixed

- Startup post-count backfill is one set-based `UPDATE` of drifted rows instead of two queries per post (boot went from ~28s to ~4s on 314 posts)
- `public/app-shell` rebuilt from current `frontend-2` source and lockfile (includes DOMPurify 3.5.1)
- Fresh development installs no longer return HTTP 500 ("secret option required for sessions") when `SESSION_SECRET` is unset; the session middleware is created after the dev fallback secret is applied
- `npm run build:frontend` uses `npm ci`, so it no longer rewrites `frontend-2/package.json`
- MySQL 8 without TLS works again after the `mysql2` upgrade: the server's RSA key is fetched automatically over loopback (`localhost`, `127.0.0.1`, `::1`); remote hosts should use `DB_SSL` or set `DB_MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL=true`
- Post revisions are readable: changes are highlighted word by word instead of whole paragraphs, each save opens in a wide dialog labelled with what it changed, and the full snapshot is collapsed by default
- Mobile layout: the site header's buttons now sit at the right edge on phones (they floated mid-bar, and the menu button nearly touched the edge at 320px); admin Roles shows a permission count on phones instead of a very tall tag list; pagination labels no longer wrap or overflow; the admin "Sign out" no longer wraps; keyboard hints are hidden in the search palette on phones
- Setup docs: `SETUP_SECRET` is listed in the quick start, and `migrate:all` is documented for both MySQL and PostgreSQL

### Changed

- Production CORS defaults derive from `BASE_URL` (plus its `www`/apex twin) instead of hard-coded 3z0.org hosts, so self-hosted instances work without `CORS_ALLOWED_ORIGINS`
- Node.js **22.12+** required (sanitizer dependencies are ESM-only)
- Added `CODE_OF_CONDUCT.md` and GitHub issue templates

## [2.0.1] - 2026-12-12

Patch release on top of the open-source packaging line.

### Fixed

- MySQL `npm run init-db` under mysql2 (`USE` / JSON defaults) so CI and fresh installs bootstrap
- Postgres `wall_messages` / `comments` engagement + soft-delete columns in bootstrap and startup ensures
- Shared DB pool surviving `jest.resetModules` (avoids Postgres “too many clients” in CI)
- Author post create with omitted `excerpt` (mysql2 rejects `undefined` binds)
- CI smoke: raise Postgres `max_connections`, run DB integration suites separately from unit

### Changed

- Animated SVG stack fallback (`StackStill`) so layer-split works without WebGL
- Public README rewritten for operators (shorter, less template noise)
- Package / clone URLs point at `github.com/ch4rlesexe/3z0`

## [2.0.0] - 2026-12-05

First public open-source release of the current 3Z0 platform.

### Added

- **frontend-2** reader and admin shell (Vite/React) served from `public/app-shell/`
- Scroll-driven homepage stack, research lab instruments, archive desks, and account flows
- MIT `LICENSE`, root `SECURITY.md`, `CONTRIBUTING.md`, and this changelog
- Category filters for every catalog desk (including empty desks and multi-value post categories)
- Mobile-friendly Research lab (vertical disclosure timeline; hex panel no longer clips)

### Changed

- Production UI path is **frontend-2**, not the legacy HTML/vanilla admin surfaces alone
- Homepage SEO title uses a plain hyphen: `3Z0 - Think beyond the surface`
- Stack find labels spread across layers when several featured posts share a desk

### Security

- SMTP admin save skips blank masked secret fields
- Hardening retained from the 1.x line (CSP, CSRF helpers, RBAC, rate limits) — see `docs/SECURITY.md`

### Notes for operators

- Node.js **22+**
- Copy `env.example` → `.env`; never commit secrets
- After pull: `npm install && npm run build:frontend && npm run migrate:all`

## [1.0.1] - 2026

Pre-open-source production line (Express API, MySQL/Postgres, Redis options, contributor tools, security hardening). See git history on `main` for detail.
