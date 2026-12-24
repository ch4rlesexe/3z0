# 3Z0 v2.0.3

Security and reliability release. MIT licensed.

## Highlights

- **Signed-in devices** in Account → Security, with sign-out per device or for all others
- **Security emails** for new-browser sign-ins and for password, email, two-factor and staff changes
- Unsaved post text survives a reload, a crash or signing in again
- The old HTML frontend is gone: every page is the built React app, and the main script went from 1.39 MB to 0.19 MB
- Fixes for bans, comment holds, revision restore, startup during a database outage, and the homepage scroll animation
- Security: staff can only grant permissions they hold, unpublished posts no longer leak comments or co-authors, OAuth is tied to the browser that started it, and request-size limits guard against expensive content

See [CHANGELOG](../CHANGELOG.md) for the full list.

## Upgrading from v2.0.2

Read **Notes for operators** in the [CHANGELOG](../CHANGELOG.md) first. In short:

- Startup adds the `auth_sessions` table and a few columns by itself; nobody is signed out
- `signup_open` is enforced now: if it is saved as `0`, sign-ups close after the update
- Security and verification emails need SMTP and a public `BASE_URL`
- Custom pages or scripts that loaded files from `/js`, `/css` or `/styling` must stop doing so

```bash
git fetch --tags
git checkout v2.0.3
npm ci
npm run build:frontend
npm start
```

## Fresh install

Requires **Node.js 22.12+** and MySQL 8 or PostgreSQL 14+.

```bash
git clone https://github.com/ch4rlesexe/3z0.git
cd 3z0
git checkout v2.0.3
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
