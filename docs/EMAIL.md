# Email delivery

How outbound mail is configured, cached, rate-limited, and consumed by auth, admin, and notifications.

## Configuration sources (two layers)

**`config/email.js`** builds effective SMTP settings in this order:

1. **Environment** — **`EMAIL_*`** variables from **`.env`** (defaults when nothing else is present).
2. **Database** — Rows in **`site_settings`** (keys such as `email_host`, `email_port`, `email_user`, …). Non-empty DB values override `.env` for those fields.

So operators can start with `.env` only, then move SMTP to the **admin settings** UI without redeploying; the next send picks up DB values after the cache refreshes or is invalidated.

## Caching

- **`getEmailSettings()`** and **`getTransporter()`** memoize results for **`CACHE_TTL`** (5 minutes) to avoid hammering **`site_settings`** and recreating Nodemailer transports on every request.
- **`invalidateEmailCache()`** clears that memo. It is called from admin flows after saving email settings (for example **`POST /api/admin/test-email`** invalidates before testing) so the next send uses fresh credentials.

## Rate limits (anti-abuse)

At the SMTP choke point, **`sendEmail`** (and related helpers) enforce caps **before** Nodemailer runs:

- **Per recipient + category** — Categories include **`critical`** (verification, password reset, reactivation; tightest), **`security`** (alerts), **`admin`**, **`notification`**, and **`default`**. This limits mailbox-DoS via your own “forgot password” or notification spam to a single address.
- **Global** — Total sends per hour across all recipients, protecting provider reputation and quotas.

In-memory counters are used by default; when Redis is enabled, **`lib/email-rate-limit-redis.js`** can participate in recipient slot checks (see `tryConsumeEmailSlots` usage in `config/email.js`).

## High-level send helpers

| Helper | Typical caller | Category |
|--------|----------------|----------|
| **`sendVerificationEmail`** | Registration / resend | `critical` |
| **`sendPasswordResetEmail`** | Forgot password | `critical` |
| **`sendSecurityAlert`** (`lib/security-alerts.js`) | New sign-in, password, email and 2FA changes | `security` |
| **`sendContactReplyEmail`** | Admin contact reply | `admin` |
| **`sendNotificationEmail`** | Comments, mentions, follows (if email channel on) | `notification` |
| **`sendTestEmail`** | Admin “test SMTP” | `admin` |

All funnel through **`sendTemplatedEmail`** / **`sendEmail`**, which apply rate limits, build HTML with **`emailTemplate`**, and escape user-controlled fragments where appropriate (**`escapeHtml`**).

## Interaction with auth and URLs

- **`routes/auth.js`** builds verification and reset links using **`BASE_URL`** (or safe fallbacks). Those URLs must match what users see in the browser and what is allowed in CORS for API flows.
- If SMTP is not configured (**`getTransporter()`** returns **`null`**), sends no-op fail gracefully; registration may still create the user but verification email will not leave the server until SMTP is fixed.

## Operational tips

- After rotating **`EMAIL_PASS`** in `.env`, either wait for cache TTL or trigger a path that calls **`invalidateEmailCache()`**.
- Use **`READINESS_TOKEN`**-protected **`GET /ready`** for dependency checks; email health is not exposed as a separate endpoint—use admin **test email** or logs.
- User-facing copy (registration, password reset, email change, account disable) reminds people to check **spam/junk** folders; set up SPF/DKIM on your sending domain to improve deliverability.
