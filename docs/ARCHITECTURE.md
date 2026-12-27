# Architecture

## Parts

1. **EUC Core** (`core/`, Node.js 20+, TypeScript, Fastify, PostgreSQL or a local database file). The only place that holds money records, and the only program that talks to the database. It serves:
   - the JSON API under `/v1/...`,
   - the web pages (`/`, `/app`, `/cards`, `/services`, `/business`, `/mint`, `/staff`),
   - a background scheduler that posts daily interest, reviews tiers, makes credit statements and monthly statements, runs standing payments, flushes the email outbox and cleans old rows.
2. **In-game client** (`euc/`, installed to `/.euc/`). Small Lua programs that call the Core over HTTPS with `http.request`. No money logic lives in the game; every rule is enforced by the Core.
3. **Web users**. The same API with a session cookie.

All three share one database. Game computers and browsers call the Core API; no browser and no game computer holds bank records. The Core uses PostgreSQL when `DATABASE_URL` starts with `postgres://`. With `DATABASE_URL=pglite` (the default outside production) it uses a local database file in `EUC_DATA_DIR` (default `data/euc-db`), and only that one Core process may open the folder. The Core reads `core/.env` on start; real environment variables override it. Setup steps are in [DATABASE.md](DATABASE.md).

## Sign-in and identity

- **Members** sign in with handle and password (plus a TOTP code when turned on) or with card number and PIN. A session token (`euc_sess_...`) is returned; the web uses the `euc_session` cookie.
- **Staff** sign in with handle, password and a TOTP code. Roles: teller, manager, auditor, admin.
- **Devices** (pairing): a computer asks `POST /v1/pair/start` for a short code, a person approves the code for a member (`pos`) or as staff (`mint`), then the computer claims its key (`euc_dev_...`) at `POST /v1/pair/claim`. Device keys are shown once and stored hashed. Devices can be revoked by managers.

## Money model

- Amounts are integer cents.
- Every balance change is a posting in `ledger_tx` with two or more entries in `ledger_entries` that sum to zero. Postings are hash-chained; `verifyLedger` checks the chain, `auditBalances` checks every cached balance against its entries.
- Customer accounts cannot go below zero. Frozen accounts can receive but not send.
- A member's own transfers count toward the tier limit per UTC day (`transfer_limit_day_cents`). Transfers from a corporation treasury do not count toward a member's limit.
- Closed members cannot use an existing session.
- Writes accept an idempotency key (body `idempotency_key` or `Idempotency-Key` header); a repeat returns the first result.
- General ledger accounts (`GL-...`): opening, treasury, interest expense, interest income, fees, notes outstanding, cheques clearing, loans (unused), credit receivable.

## Main tables

`members`, `staff`, `sessions`, `tiers`, `settings`, `accounts`, `ledger_tx`, `ledger_entries`, `ledger_state`, `devices`, `cards`, `card_tx`, `credit_accounts`, `credit_statements`, `notes`, `cheques`, `corporations`, `corporation_officers`, `invoices`, `payroll_runs`, `statements`, `recurring`, `notifications`, `email_outbox`. Schema is in `core/src/schema.ts`; `migrate()` applies it on each start and seeds tiers and GL accounts.

## Background jobs (`core/src/jobs.ts`)

- Daily interest and tier review.
- Credit statements on each account's statement day.
- Monthly statements: runs on the first run after start and on day 1 of each UTC month for the previous month.
- Standing payments every tick (limit 50 per tick). A payment that fails, for example for lack of funds, does not use up one of its remaining payments; it is tried again at its next run time.
- Email outbox flush (needs `RESEND_API_KEY` and `EMAIL_FROM`).
- Hourly cleanup of expired sessions and pairing codes.

## Deploy shape

Docker Compose runs PostgreSQL 17 (`db`, volume `euc-db`) and the Core (`app`); the port is bound to `127.0.0.1:3000` and a reverse proxy with HTTPS sits in front. The app container gets `DATABASE_URL=postgres://euc:<POSTGRES_PASSWORD>@db:5432/euc`. Backups: `core/scripts/backup.sh` (pg_dump, gzip, keeps 14 by default). For your own PostgreSQL server, set `DATABASE_URL` in `core/.env` and run `npm run build && npm start`. See [DATABASE.md](DATABASE.md).

For a single computer without PostgreSQL, `npm run dev:local` runs the same Core with `DATABASE_URL=pglite` and a database file in `core/data/euc-db`. Back up that folder while the Core is stopped.
