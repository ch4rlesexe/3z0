# Contributing to 3Z0

Thanks for helping improve 3Z0. This guide covers local setup and how we take changes.

## Development setup

1. Fork and clone the repo.
2. Use **Node.js 22.12+**.
3. Copy env and install:

```bash
cp env.example .env
npm install
npm run build:frontend
```

4. Configure database credentials in `.env`, then:

```bash
npm run init-db
npm run migrate:all
npm run dev
```

5. Open the app, complete `/setup` once if no admin exists.

More detail: **[docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md)** and **[docs/README.md](docs/README.md)**.

## Project layout (short)

| Path | Role |
|------|------|
| `server.js`, `routes/`, `lib/` | Express API and server |
| `frontend-2/` | Production reader + admin UI (Vite/React) → builds to `public/app-shell/` |
| `public/` | Static assets and built shell |
| `docs/` | Architecture and operator docs |
| `tests/` | Jest suites |

`frontend-idea/` is an experimental prototype, not the live shell.

## Making changes

- Create a branch from `main`.
- Prefer small, focused PRs.
- Match existing style; don’t reformat unrelated files.
- For UI work, rebuild the shell: `npm run build:frontend`.
- Don’t commit secrets, `.env`, uploads, or personal deploy keys.

## Tests

```bash
npm run test:unit
npm run ci-smoke
# With a local DB (see .github/workflows/ci.yml):
npm run test:integration
```

Full `npm test` needs a configured database (see CI workflow). `frontend-idea/` is optional and not required to run or ship the product.

## Pull requests

- Describe **why** the change exists and how you verified it.
- Link related issues when applicable.
- Call out migrations, env vars, or breaking API changes.

## Security

Report vulnerabilities privately — see **[SECURITY.md](SECURITY.md)**.

## License

By contributing, you agree your contributions are licensed under the MIT License (see **[LICENSE](LICENSE)**).
