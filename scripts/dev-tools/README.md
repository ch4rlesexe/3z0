# Dev tools

Operator/dev one-shots under `scripts/dev-tools/` and a few root `scripts/dev-*.js` helpers.
These are **not** schema migrations — see `scripts/migrations/README.md`.

## Wired npm scripts

- `npm run seed:social-data` / `seed:chaos-data` / `seed:stats` — social seed helpers
- `npm run load-test` — basic load probe (uses `/blogs/:slug`)

## One-offs (run with `node scripts/dev-tools/…`)

Keep only when useful for ops; prefer deleting discarded experiments rather than leaving broken paths:

- `generate-test-data.js`, `generate-50-users.js`, `create-test-comments.js`, `clean-posts.js` — local seed/cleanup
- `check-table-schema.js`, `check-punishment-history.js`, `test-permissions.js` — inspect helpers
- `extract-blog-css.js`, `rewrite-clean-urls.js`, `use-notifications-loader.js` — historical codemods (safe to ignore unless re-running a migration of static files)

`../dev-maintenance-on.js` / `../dev-maintenance-off.js` toggle maintenance for local MySQL.
