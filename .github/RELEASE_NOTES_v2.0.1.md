# 3Z0 v2.0.1 — Open Source Release

Patch on the MIT open-source packaging line. Prefer this tag over `v2.0.0` for clones and GitHub Releases.

## Highlights

- React **reader + admin shell** (`frontend-2`) as the production UI
- Express API with MySQL or PostgreSQL, optional Redis
- Auth, RBAC, contributor tools, comments, reactions, analytics
- Animated SVG stack fallback when WebGL is unavailable
- CI-hardened MySQL/Postgres schema bootstrap

## Upgrade / fresh install

```bash
git clone https://github.com/ch4rlesexe/3z0.git
cd 3z0
git checkout v2.0.1
cp env.example .env   # set secrets + DB
npm install
npm run build:frontend
npm run init-db
npm run migrate:all
npm start
```

Then open `/setup` to create the first admin (`SETUP_SECRET` required in production).

If you already cloned at `v2.0.0`, pull `main` or check out `v2.0.1` and re-run `npm run init-db` / migrations as needed.

## Docs

- [README](../README.md)
- [CHANGELOG](../CHANGELOG.md)
- [CONTRIBUTING](../CONTRIBUTING.md)
- [SECURITY](../SECURITY.md)
- [docs/](../docs/README.md)

## License

MIT
