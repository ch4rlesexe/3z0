# Permissions and roles

How role-based access control (RBAC) works and how it relates to the legacy **`users.is_admin`** column.

## Data model (conceptual)

- **`permissions`** — Named capabilities (e.g. **`posts.create`**, **`admin.access`**, **`users.manage`**).
- **`roles`** — Named groupings; may be marked system roles in the schema.
- **`role_permissions`** — Many-to-many: which permissions each role grants.
- **`user_roles`** — Many-to-many: which roles each user has.

The middleware **`requirePermission('some.permission')`** checks membership with a single joined query:

**`permissions` → `role_permissions` → `user_roles` → current `user_id`**.

Shared helper: **`lib/permissions.js`** (`userHasPermission`, `userHasAdminAccess`, `attachAdminContext`).

## Middleware (`middleware/auth.js`)

| Middleware | Behavior |
|------------|----------|
| **`authenticateToken`** | Must run first; sets **`req.user`** from JWT + DB row. Calls **`attachAdminContext`** so **`req.user.is_admin`** reflects **`admin.access`**, not the DB column alone. |
| **`requireAdmin`** | Alias for **`requirePermission('admin.access')`**. |
| **`requirePermission(name)`** | Requires the permission via RBAC; **no** bypass for **`users.is_admin = 1`**. |
| **`requireAdminAccess`** | Same as **`requirePermission('admin.access')`**. |
| **`requireVerified`** | Requires **`is_verified`** on the user (email verification gate for contributors, etc.). |
| **`optionalAuth`** | Attaches **`req.user`** when a valid token is present; does not fail if absent. |

**`hasPermission(userId, name)`** is exported for ad-hoc checks inside route handlers (uses **`lib/permissions.js`** only).

## Legacy `users.is_admin` column

The column still exists for historical and bootstrap reasons:

| Use | Purpose |
|-----|---------|
| **First-run `/setup`** | Inserts the initial user with **`is_admin = TRUE`**. |
| **Setup detection** | If no user has the **`admin`** RBAC role, server may treat any **`is_admin`** user as “setup complete”. |
| **Super-admin toggle** | **`PUT /api/admin/users/:id/role`** (legacy) can flip the column; requires **`admin.superuser`**. |
| **Analytics** | Dashboard counts may include “admin users” from the column. |

**Authorization must not depend on this column.** Staff need the right **roles and permissions** (typically the seeded **`admin`** role includes **`admin.access`**, **`users.manage`**, etc.).

**`req.user.is_admin`** on each request is set from **`admin.access`** only (`attachAdminContext`), mainly for:

- Site-wide **2FA required for admins** policy (`require_2fa_admins`).
- A few client hints (admin UI badges).

## Admin panel gate (`server.js`)

**`requireAdminAuth`** (HTML admin UI and **`{ADMIN_BASE_PATH}/api`**) allows access when **`userHasAdminAccess(user.id)`** is true—that is, the user holds **`admin.access`** through RBAC. It does **not** check only the role name **`admin`** or the **`users.is_admin`** column.

## Admin route hardening (`routes/admin.js`)

Beyond **`requirePermission`**, admin handlers use **`userHasPermission`** from **`lib/permissions.js`** (no implicit grant from **`users.is_admin`**), plus helpers such as **`getUserPermissionNames`**, **`ensureCanActOnUser`**, and sets like **`PRIVILEGED_PERMISSIONS`** / **`PROTECTED_ROLE_NAMES`** so that:

- Low-privilege staff cannot grant themselves **superuser**-class permissions.
- Actions on **privileged** users require **`admin.superuser`**.
- Assigning **privileged** roles requires **`admin.superuser`**.

Examples:

| Action | Typical permission |
|--------|-------------------|
| Open admin panel | **`admin.access`** |
| Edit/ban users, MFA disable, verify email | **`users.manage`** |
| Site settings | **`settings.manage`** (secrets: **`settings.manage_secret`**) |
| Admin terminal | **`admin.terminal`** |

## Typical route patterns

```text
router.post('/something',
  authenticateToken,
  requirePermission('feature.do_thing'),
  handler
);
```

Staff-only JSON:

```text
authenticateToken,
requirePermission('admin.access'),  // or a more specific permission
handler
```

## Site-wide 2FA policy

Enforcement of “must enroll TOTP” is **not** a permission string; it lives in **`middleware/auth.js`** using cached **site settings** (`lib/shared-site-settings-cache.js`). When **`require_2fa_admins`** is on, users with **`req.user.is_admin`** (i.e. **`admin.access`**) must enroll. See **`docs/SECURITY.md`** for the allowlist of URLs that still work without 2FA.

## Where to extend

- **New permission** — Insert into **`permissions`**, attach to roles via **`role_permissions`**, then use **`requirePermission('your.key')`** on routes.
- **New role** — Admin UI / migrations; ensure **`user_roles`** assignments exist for staff who need access.
- **New staff member** — Assign a role in **Admin → Users**; do not set **`users.is_admin`** manually unless you understand the legacy toggle endpoint.
