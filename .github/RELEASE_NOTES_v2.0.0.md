# 3Z0 v2.0.0 — Open Source Release

First public MIT release of the current 3Z0 platform.

## Highlights

- React **reader + admin shell** (`frontend-2`) as the production UI
- Express API with MySQL or PostgreSQL, optional Redis
- Auth, RBAC, contributor tools, comments, reactions, analytics
- Archive filtering by any catalog category
- Mobile-ready Research lab section

## Upgrade / fresh install

```bash
git clone https://github.com/ch4rlesexe/3z0.git
cd 3z0
git checkout v2.0.0
cp env.example .env   # set secrets + DB
npm install
npm run build:frontend
npm run init-db
npm run migrate:all
npm start
```

Then open `/setup` to create the first admin (`SETUP_SECRET` required in production).

## Docs

- [README](../README.md)
- [CHANGELOG](../CHANGELOG.md)
- [CONTRIBUTING](../CONTRIBUTING.md)
- [SECURITY](../SECURITY.md)
- [docs/](../docs/README.md)

## License

MIT
