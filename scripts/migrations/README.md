# Database migrations

## Source of truth (pick one path per situation)

| Situation | Command / mechanism | Notes |
|-----------|---------------------|--------|
| **Fresh install** | `npm run init-db` (or `npm run setup`) | Applies the current schema from `scripts/init-database.js` + drivers under `config/`. |
| **Existing DB upgrade** | `npm run migrate:all` | Runs every supported `migrate:*` script in `package.json` in order. Prefer this on deploys that already have data. |
| **Runtime self-heal** | `server.js` startup + `lib/ensure-*` | Idempotent column/table guards so older DBs keep working if a migrate was skipped. Not a substitute for `migrate:all` on intentional upgrades. |

Do **not** invent a fourth path. One-off SQL against production should become a `scripts/migrations/*.js` script and be wired into `migrate:all` when it must run for everyone.

## Supported upgrade scripts

Scripts in this folder that appear in `package.json` `migrate:*` (and `migrate:all`) are the supported set. Run individually for targeted fixes; use `migrate:all` for full catch-up.

## Archive

`archive/` holds older one-off migrations kept for historical/operator use on very old databases (often MySQL-era). Prefer `init-db` / `migrate:all` / startup ensure helpers for normal deploys. Do not add new production-required migrations only under `archive/`.

## Dev helpers

`scripts/dev-tools/` and root `scripts/dev-*.js` are operator/dev one-shots (seed data, load tests, local maintenance toggles). They are not part of schema upgrades — see `scripts/dev-tools/README.md`.
