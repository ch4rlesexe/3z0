# Authentication and tokens

How login, cookies, JWTs, sessions, OAuth, and admin HTML auth relate to each other.

## Two complementary mechanisms

### 1. JWT access token (primary API auth)

- **Issued on** successful password login (and OAuth completion flows that mint the same style of token), and on **token refresh** where implemented.
- **Stored** in an **`httpOnly`** cookie named **`authToken`** for browser clients (`routes/auth.js`). **`sameSite: 'strict'`** reduces CSRF risk. The **`Secure`** flag uses **`lib/cookie-secure.js`**, the same rule as the Express **`sid`** session cookie (**`SESSION_COOKIE_SECURE`** + **`NODE_ENV`**), so JWT and session cookies stay aligned behind HTTP-only or TLS-terminated proxies.
- **Also accepted** as **`Authorization: Bearer <token>`** for non-browser or API tooling (`middleware/auth.js`).

**Claims** intentionally avoid embedding privilege flags that can go stale. The payload includes **`userId`** / **`username`**, **`tv`** (the account's **`token_version`**), **`sid`** (the row in **`auth_sessions`**, see below) and **`rm`** (“remember me”). On each request, **`authenticateToken`** loads the user row and checks ban/deactivation, **token version**, that the session still exists, and optional **2FA enrollment** requirements.

**Logout** ends the session of that device and clears the **`authToken`** cookie (`routes/auth.js`).

**`lib/auth-session.js`** is the only place that issues this cookie. Each sign-in adds a row to **`auth_sessions`** (browser, IP address, method, last use). Deleting the row signs that device out; raising **`users.token_version`** signs out all of them. Tokens from before the table have no **`sid`** and work until they expire.

| Route | What it does |
|-------|--------------|
| **`GET /api/auth/sessions`** | The account's signed-in devices, this one first |
| **`DELETE /api/auth/sessions/:id`** | Sign one of them out |
| **`POST /api/auth/sessions/revoke-others`** | Sign out all but this one |

### 2. Express session (OAuth and session-backed flows)

**`passport`** uses **`express-session`** (see `server.js`) for the temporary profile during OAuth. OAuth strategies are defined in **`config/passport.js`**; callback URLs are derived from **`BASE_URL`**. The OAuth **`state`** is kept in a short-lived signed cookie (**`lib/oauth-state-store.js`**), so a callback only works in the browser that started it.

The **JWT cookie** remains the main credential for **`/api/*`** JSON after login; session is not a second bearer token for those routes.

## Login flow (password)

1. **`POST /api/auth/login`** — rate-limited; may return **`twoFactorRequired`** with a partial session pattern until TOTP is satisfied (see `routes/auth.js`).
2. **Account lockout** — Failed attempts update per-user counters (`routes/auth.js`); see **`docs/SECURITY.md`**.
3. On success, JWT is created with **`JWT_EXPIRY`** or longer “remember me” lifetime, cookie **`maxAge`** aligned, and a safe **`user`** object returned (no password hash).

## Email verification and password reset

- **Verification** — **`POST /api/auth/verify`** (public). Token is delivered in JSON body (`{ token }`) from the **`/verify-email`** page after capturing the URL hash and scrubbing it from history. The page sends **`X-Requested-With`** (this route is **not** CSRF-exempt).
- **Resend** — **`POST /api/auth/resend-verification`** (`{ email }`) sends a new link. The answer is the same whether or not the address has an account.
- **Reset** — **`POST /api/auth/forgot-password`** (public) sends mail; **`POST /api/auth/reset-password`** applies the new password with body token (`{ token, password }`). Reset links land on **`/reset-password`** (hash fragment). Legacy path-form API tokens return **410**.

## Email change and security emails

Changing the email address needs the current password, or a code sent to the current address for accounts that sign in with Google or GitHub only (**`lib/account-confirm.js`**, **`lib/email-change.js`**). A code sent to the new address then confirms it. Turning on two-factor needs the same proof (**`POST /api/2fa/setup`** with `password` or `code`).

**`lib/security-alerts.js`** emails the account owner about a sign-in from a browser the account has not used before (a **`known_device`** cookie remembers those that have), unless it comes from an IP address the account has signed in from, and about password, email and two-factor changes. Email-change alerts go to the old address. They need SMTP and a public **`BASE_URL`**; without them sign-in still works, only the email is skipped.

## Admin panel HTML vs `/api/*`

- **`ADMIN_BASE_PATH`** in **`env.example`** (default **`/admin`**) is the URL prefix for the admin UI and its companion JSON mount. **`server.js`** normalizes it to a single path segment (cannot collide with **`/api`**).
- Most **JSON** under **`/api/admin`** uses **`authenticateToken`** plus **`requirePermission`**, **`requireAdmin`**, or **`requireAdminAccess`** as documented in **`docs/PERMISSIONS_AND_ROLES.md`**.
- The same **`requireAdminAuth`** middleware used for HTML admin pages also protects **`{ADMIN_BASE_PATH}/api`** (for example **`/admin/api`** when the default path is unchanged). It verifies the JWT (cookie or bearer), requires **`admin.access`** via **`userHasAdminAccess`** (`lib/permissions.js`), and can enforce **2FA for admins** with redirects or JSON **`twoFactorEnrollmentRequired`** depending on **`Accept`**.
- After **`authenticateToken`** loads **`req.user`**, **`attachAdminContext`** sets **`req.user.is_admin`** from the **`admin.access`** permission (not from the legacy **`users.is_admin`** column). **`requireAdmin`** is an alias for **`requirePermission('admin.access')`**.

If you add new admin client code, use **`/api/admin`** + **`X-Requested-With`**.

## Refresh

**`POST /api/auth/refresh`** (with valid existing token) can issue a renewed JWT/cookie. It is **not** in the CSRF exempt list—clients must send **`X-Requested-With`**.

## Where to read the code

| Concern | Location |
|---------|----------|
| Login, cookies, verify, reset | `routes/auth.js` |
| JWT verify, 2FA gate, permissions | `middleware/auth.js` |
| Sessions, cookies, devices | `lib/auth-session.js` |
| Security emails | `lib/security-alerts.js` |
| OAuth strategies | `config/passport.js`, `lib/oauth-state-store.js` |
| Admin `{ADMIN_BASE_PATH}/api` gate | `server.js` (`requireAdminAuth`) |
