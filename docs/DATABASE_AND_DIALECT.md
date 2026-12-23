# Database and SQL dialect

How a single codebase talks to **MySQL** or **PostgreSQL**, and how schema is created or evolved.

## Driver selection

**`DB_DRIVER`** in **`.env`** is normalized in **`lib/db-dialect.js`** (`mysql` vs `postgres` / `pg`). **`config/database.js`** exports a **`pool`** object whose **`execute(sql, params)`** method is what almost all routes use.

Application code should **not** branch on driver in every route; prefer portable SQL with **`?`** placeholders. The PostgreSQL wrapper rewrites placeholders via **`preparePostgresSql`** so most existing **`pool.execute('... ? ...', [v])`** calls keep working.

## Insert IDs and affected rows

PostgreSQL returns **`RETURNING id`** for inserts where the wrapper detects a simple **`INSERT ... VALUES`** pattern (`appendReturningId` in **`config/database.js`**). Results are shaped to resemble **`mysql2`**’s **`ResultSetHeader`** (**`insertId`**, **`affectedRows`**) so callers can stay dialect-agnostic.

## When code still branches

Some admin or diagnostic queries are engine-specific (for example **`information_schema`** vs **`pg_stat_user_tables`**). Those files **`require('../lib/db-dialect')`** and use **`getDriver()`** or **`isPostgres()`** only at those boundaries.

## Schema bootstrap vs migrations

| Mechanism | Role |
|-----------|------|
| **`npm run init-db`** → **`scripts/init-database.js`** (and Postgres variant) | Creates the baseline schema for an empty database; respects **`DB_DRIVER`**. |
| **`scripts/migrations/*.js`** | One-off or incremental changes (often written with MySQL in mind—read each script before running on Postgres). |

**`npm run setup`** (CLI wizard) writes **`.env`** and runs **`init-db`**; it does **not** replace migrations.

## Connection pools

- **MySQL** — `mysql2/promise` pool; connection limit scales with **`NODE_ENV`**.
- **PostgreSQL** — `pg` **`Pool`** with a thin **`execute`** adapter.

## Redis (optional, adjacent to DB)

**`REDIS_URL`** does not change SQL. It is used for distributed **rate limits**, **email** recipient slots (optional path), **cached site settings** (for example 2FA policy), **public post read cache** (`lib/post-public-cache.js`), and **analytics write batching** (`lib/analytics-queue.js`). See **`docs/ARCHITECTURE.md`** and **`docs/SCALING.md`** for where Redis plugs into the request path.

## Social schema notes

- **`user_mutes`** — Per-user ignore/block relationships (API **`/api/ignore`**, module **`routes/ignore.js`**). Created by **`init-db`** and ensured at startup via **`lib/ensure-mutes-schema.js`**. Distinct from staff **`users.is_muted`** posting bans.

## Safety conventions

- Prefer **`pool.execute`** with **bound parameters** everywhere.
- Avoid string-concatenating user input into SQL identifiers; use validated identifiers or dedicated helpers (**`lib/safe-sql-ident.js`**) where dynamic table/column names are unavoidable.
