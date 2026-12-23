# Authentication and tokens

How login, cookies, JWTs, sessions, OAuth, and admin HTML auth relate to each other.

## Two complementary mechanisms

### 1. JWT access token (primary API auth)

- **Issued on** successful password login (and OAuth completion flows that mint the same style of token), and on **token refresh** where implemented.
- **Stored** in an **`httpOnly`** cookie named **`authToken`** for browser clients (`routes/auth.js`). **`sameSite: 'strict'`** reduces CSRF risk. The **`Secure`** flag uses **`lib/cookie-secure.js`**, the same rule as the Express **`sid`** session cookie (**`SESSION_COOKIE_SECURE`** + **`NODE_ENV`**), so JWT and session cookies stay aligned behind HTTP-only or TLS-terminated proxies.
- **Also accepted** as **`Authorization: Bearer <token>`** for non-browser or API tooling (`middleware/auth.js`).

**Claims** intentionally avoid embedding privilege flags that can go stale. The payload includes **`userId`** / **`username`** and a **`tv`** (token version) claim when the DB supports **`token_version`**. On each request, **`authenticateToken`** loads the user row and checks ban/deactivation, **token version**, and optional **2FA enrollment** requirements.

**Logout** clears the **`authToken`** cookie (`routes/auth.js`).

### 2. Express session (OAuth and session-backed flows)

**`passport`** uses **`express-session`** (see `server.js`) for the OAuth dance (state, temporary profile). OAuth strategies are defined in **`config/passport.js`**; callback URLs are derived from **`BASE_URL`**.

The **JWT cookie** remains the main credential for **`/api/*`** JSON after login; session is not a second bearer token for those routes.

## Login flow (password)

1. **`POST /api/auth/login`** — rate-limited; may return **`twoFactorRequired`** with a partial session pattern until TOTP is satisfied (see `routes/auth.js`).
2. **Account lockout** — Failed attempts update per-user counters (`routes/auth.js`); see **`docs/SECURITY.md`**.
3. On success, JWT is created with **`JWT_EXPIRY`** or longer “remember me” lifetime, cookie **`maxAge`** aligned, and a safe **`user`** object returned (no password hash).

## Email verification and password reset

- **Verification** — **`POST /api/auth/verify`** (public). Token is delivered in JSON body (`{ token }`) from the **`/verify-email`** page (file **`public/verify-email.html`**) after capturing the URL hash and scrubbing it from history. The page sends **`X-Requested-With`** (this route is **not** CSRF-exempt).
- **Reset** — **`POST /api/auth/forgot-password`** (public) sends mail; **`POST /api/auth/reset-password`** applies the new password with body token (`{ token, password }`). Reset links land on **`/reset-password`** (hash fragment). Legacy path-form API tokens return **410**.

## Admin panel HTML vs `/api/*`

- **`ADMIN_BASE_PATH`** in **`env.example`** (default **`/admin`**) is the URL prefix for the admin UI and its companion JSON mount. **`server.js`** normalizes it to a single path segment (cannot collide with **`/api`**).
- Most **JSON** under **`/api/admin`** uses **`authenticateToken`** plus **`requirePermission`**, **`requireAdmin`**, or **`requireAdminAccess`** as documented in **`docs/PERMISSIONS_AND_ROLES.md`**.
- The same **`requireAdminAuth`** middleware used for HTML admin pages also protects **`{ADMIN_BASE_PATH}/api`** (for example **`/admin/api`** when the default path is unchanged). It verifies the JWT (cookie or bearer), requires **`admin.access`** via **`userHasAdminAccess`** (`lib/permissions.js`), and can enforce **2FA for admins** with redirects or JSON **`twoFactorEnrollmentRequired`** depending on **`Accept`**.
- After **`authenticateToken`** loads **`req.user`**, **`attachAdminContext`** sets **`req.user.is_admin`** from the **`admin.access`** permission (not from the legacy **`users.is_admin`** column). **`requireAdmin`** is an alias for **`requirePermission('admin.access')`**.

If you add new admin client code, prefer **`/api/admin`** + **`X-Requested-With`**. Use **`{ADMIN_BASE_PATH}/api`** only for the bundled admin client’s legacy-relative calls (see **`window.__ADMIN_BASE_PATH__`** injected in **`server.js`** / **`public/admin/`** loaders).

## Refresh

**`POST /api/auth/refresh`** (with valid existing token) can issue a renewed JWT/cookie. It is **not** in the CSRF exempt list—clients must send **`X-Requested-With`**.

## Where to read the code

| Concern | Location |
|---------|----------|
| Login, cookies, verify, reset | `routes/auth.js` |
| JWT verify, 2FA gate, permissions | `middleware/auth.js` |
| OAuth strategies | `config/passport.js` |
| Admin `{ADMIN_BASE_PATH}/api` gate | `server.js` (`requireAdminAuth`) |
