# 3Z0 v2.0.2 — Open Source Release

First release published to the public repository. MIT licensed.

## Highlights

- React **reader + admin shell** (`frontend-2`) as the production UI
- Express API with MySQL or PostgreSQL, optional Redis
- Auth (incl. 2FA and OAuth), RBAC, contributor tools, comments, reactions, analytics
- Security fixes: `mysql2` 3.27, `sanitize-html` 2.19, magic-byte upload checks; `npm audit` clean
- CORS defaults follow your `BASE_URL`, so self-hosting needs no extra CORS config
- Much faster startup on sites with many posts

See [CHANGELOG](../CHANGELOG.md) for the full list.

## Fresh install

Requires **Node.js 22.12+** and MySQL 8 or PostgreSQL 14+.

```bash
git clone https://github.com/ch4rlesexe/3z0.git
cd 3z0
git checkout v2.0.2
cp env.example .env   # set DB, BASE_URL, JWT_SECRET, SETUP_SECRET
npm install
npm run build:frontend
npm run init-db
npm run migrate:all
npm start
```

Then open `/setup` and enter your `SETUP_SECRET` to create the first admin. Production also needs `SESSION_SECRET` and `VIEW_SALT`; see the README.

## Docs

- [README](../README.md)
- [CHANGELOG](../CHANGELOG.md)
- [CONTRIBUTING](../CONTRIBUTING.md)
- [SECURITY](../SECURITY.md)
- [docs/](../docs/README.md)

## License

MIT
