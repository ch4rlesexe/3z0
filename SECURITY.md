# Security Policy

## Supported versions

| Version | Supported |
|---------|-----------|
| 2.x     | Yes       |
| 1.x     | Best-effort fixes for critical issues |

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security bugs.

Email **security@3z0.org** (or the address in your deployment’s `SECURITY_CONTACT`) with:

- A short description of the issue
- Steps to reproduce (PoC if possible)
- Affected version / commit if known
- Your preferred contact for follow-up

We aim to acknowledge reports within **72 hours** and to share a remediation plan or fix timeline after triage.

For how the app’s controls are designed (CSP, CSRF, auth, rate limits, uploads), see **[docs/SECURITY.md](docs/SECURITY.md)**.

## Safe defaults for operators

Before exposing an instance to the internet:

1. Set strong `JWT_SECRET`, `SESSION_SECRET`, `SETUP_SECRET`, and `VIEW_SALT` (see `env.example`).
2. Use `NODE_ENV=production`, HTTPS termination, and prefer `TRUST_PROXY=true` + `ENFORCE_HTTPS=true` behind a reverse proxy.
3. Keep `RATE_LIMIT_ENABLED` on (default).
4. Never commit `.env`, TLS keys, or database dumps.
5. Run `npm run verify:prod-env` before deploy.
