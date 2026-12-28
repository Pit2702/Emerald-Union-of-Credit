# EUC Core

The Emerald Union of Credit bank service. It runs outside Minecraft, 24/7. It holds members, accounts, the ledger, cards, credit, corporations, notes, cheques and statements in one database. The Core is the only program that talks to that database. The web pages and the in-game computers both use its HTTP API, so they always share the same data.

Node.js 20.12 or later, PostgreSQL 14 or later (or no PostgreSQL for a local run). Version 12.0.0.

## Run

```
npm install
cp .env.example .env
# edit .env: set DATABASE_URL and EUC_SECRET
npm run build
npm start
```

The Core reads `.env` from the folder you start it in (normally `core/`). Real environment variables override the file. `DATABASE_URL` is a PostgreSQL address: `postgres://USER:PASSWORD@HOST:PORT/DATABASE`. Percent-encode special characters in the password; add `?sslmode=require` when the server needs TLS. `EUC_SECRET` must be 32 characters or more. It protects card data, note and cheque signatures and PIN hashes. Keep it safe and do not change it after go-live without a re-key. The Core creates its tables and seed rows on each start.

The full guide (Docker Compose, your own PostgreSQL server, backup, restore, checks, troubleshooting) is in [../docs/DATABASE.md](../docs/DATABASE.md).

Optional settings: `NODE_ENV`, `PORT`, `HOST`, `WEB_URL`, `RESEND_API_KEY` and `EMAIL_FROM` (email copies of notifications), `EUC_ADMIN_HANDLE` and `EUC_ADMIN_PASSWORD` (first manager on a hosted database with no staff), `SESSION_TTL_SEC`, `PAIR_TTL_SEC`, `STATEMENT_DAY`, `COOKIE_SECURE`.

To run without PostgreSQL on one computer:

```
npm install
npm run dev:local
```

This uses `DATABASE_URL=pglite` and a database file in `data/euc-db` (set `EUC_DATA_DIR` to change the folder). Use PostgreSQL for real money and 24/7 service. The local file database is not imported into PostgreSQL automatically.

Create the first staff account:

```
npm run staff:create -- <handle> <password> [teller|manager|auditor|admin]
```

It prints a two-step (TOTP) secret and an authenticator link. Staff sign-in always needs a 6-digit code from that secret.

## Run with Docker

```
cp .env.example .env
# set POSTGRES_PASSWORD, EUC_SECRET, WEB_URL and COOKIE_SECURE in .env
docker compose up -d --build
docker compose logs app
docker compose exec app node dist/scripts/create-staff.js manager <password> manager
```

The Compose file builds `DATABASE_URL` for the app container from `POSTGRES_PASSWORD` and connects to the `db` service. The log must show `Database: PostgreSQL at db:5432/euc`.

Railway builds the root `Dockerfile` using the root `railway.json`. In the service variables set `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `EUC_SECRET`, `EUC_ADMIN_HANDLE` and `EUC_ADMIN_PASSWORD`. On the first start with no staff in the database the Core makes a manager from the two admin settings and prints the handle and TOTP secret in the deploy log. Remove `EUC_ADMIN_PASSWORD` after that. Steps and free plan limits: [../docs/DATABASE.md](../docs/DATABASE.md), Option C.

- `db` is PostgreSQL 17 with a named volume `euc-db`.
- `app` listens on `127.0.0.1:3000`; put a reverse proxy with HTTPS in front of it.
- Migrations and seeds run on each app start.
- Backups: `sh scripts/backup.sh` writes `backups/euc-<UTC time>.sql.gz` and keeps the newest 14 (`BACKUP_DIR`, `BACKUP_KEEP`). Run it from cron, for example `15 3 * * * cd /srv/euc/core && sh scripts/backup.sh`. Restore with the command the script prints.

## Web pages

The Core serves the pages from `web/`:

- `/` public page: sign in, open a membership, what the union offers, rates and tiers
- `/app` member dashboard with a side menu: Accounts (cards, Account insights charts, in-game activity, live activity feed, account types, notifications), Transfers, Cards (limits, unlock, disk source), Credit, Business, Cheques, Statements, HelpDesk and Settings (POS log CSV)
- `/app#business` business banking: corporations, treasury with charts and statements, officers, company cards, invoices with PDF, payroll history and runs, invoices to pay (also `/business`, which redirects here)
- `/cards` and `/services` redirect to `/app`
- `/mint` staff mint and cheque desk: print Emerald Notes and cheques, registries
- `/staff` staff console: find members, freeze accounts, issue or recall funds, tiers, approve a bank computer, network suite (location, version, self-test, Pair again, alerts with freeze, notice of the day, staff messages), activity log, devices, audit

The pages are plain HTML, CSS and JavaScript. They call the same API as the game computers and use the `euc_session` cookie. The Core must be reachable over HTTPS in production, and the session cookie is marked `Secure` when `NODE_ENV=production`.

## Local database and demo

`npm run dev:local` (or `npm run dev`) starts the Core on port 3000 with a local database file in `data/euc-db` and no PostgreSQL server. Set `EUC_DATA_DIR` to change the folder, or `EUC_DATA_DIR=memory` to keep nothing. The data stays after a restart. On the first start the Core makes a demo member (`demo` / `demo-password-1`), a second member (`bob` / `bob-password-1`) and a manager (`manager` / `manager-password-1`) with a TOTP secret printed at start.

The web pages and the in-game computers both use this Core, so they read and write the same database. Give the game computer the Core address in the installer (`http://<host>:3000`, or the HTTPS address in front of it). Only one Core process may use a local database folder; stop the Core before you run `npm run staff:create` against the same folder. For 24/7 service and backups, use PostgreSQL.

## Tests

```
npm test
npm run typecheck
```

Tests use an in-process PostgreSQL (PGlite). They need no database server. Put `--test-concurrency=1` (already in `npm test`): PGlite can crash when test files run at the same time.

To run the same tests against a real PostgreSQL database, set `TEST_DATABASE_URL` to an empty test database, for example `TEST_DATABASE_URL=postgres://euc:pw@127.0.0.1:5432/euc_test npm test`. The tests wipe and rebuild the `public` schema of that database; never point it at live data.

## API

All replies are JSON. Errors look like `{ "ok": false, "code": "insufficient_funds", "error": "Insufficient funds" }`. Amounts are whole cents.

Sign in with `POST /v1/auth/login` (members) or `POST /v1/staff/login` (staff). The reply sets an `euc_session` cookie and also returns the session token. Send it as `Authorization: Bearer <token>` for API clients. Devices get their own key from the pairing flow and send it the same way.

| Method | Path | Who | What |
| --- | --- | --- | --- |
| GET | `/health` | public | Status and ledger head |
| GET | `/v1/tiers` | public | Tier table and rates |
| GET | `/v1/public/stats` | public | Members, accounts, deposits, notes and credit outstanding, tiers |
| POST | `/v1/members/register` | public | Open a membership with checking and savings |
| POST | `/v1/auth/login` | public | Member sign-in (with TOTP code when turned on) |
| POST | `/v1/staff/login` | public | Staff sign-in with TOTP code |
| POST | `/v1/auth/logout` | signed in | Sign out |
| GET | `/v1/me` | member | Profile, tier and accounts |
| GET | `/v1/accounts/:id/history` | member or corporation officer | Entries with running balance |
| POST | `/v1/transfers` | member | Pay an account id or a member handle; counts toward the tier daily transfer limit |
| POST | `/v1/me/totp/enroll`, `/v1/me/totp/activate` | member | Turn on two-step sign-in |
| GET/POST | `/v1/cards` | member | List cards / make a debit card |
| GET | `/v1/cards/:id` | member or corporation officer | Card with full number, CVV and expiry |
| POST | `/v1/cards/:id/pin`, `/freeze`, `/cancel`, `/pay` | member or corporation officer | Card actions |
| POST | `/v1/cards/signin` | public | Sign in with card number and PIN |
| POST | `/v1/pos/pay` | pocket device | Card payment to the pocket owner's checking |
| GET | `/v1/device/pos/summary`, `/v1/pos/log.csv` | pocket device / member | Today's POS sales / POS payments CSV |
| POST | `/v1/cards/lookup`, `/v1/atm/withdraw`, `/v1/atm/pin` | public (card disk) | POS holder lookup, ATM cash withdrawal, ATM PIN change |
| POST | `/v1/cards/:id/limits`, `/unlock`, `/replace-disk`, `/v1/staff/cards/:id/freeze` | member / staff | Card limits, unlock, lost-card replace with disk, staff freeze |
| GET | `/v1/events`, `/v1/accounts/:id/game-activity`, `/v1/public/board` | member / public | Live feed, in-game activity, public dashboard and branch board |
| POST | `/v1/device/sync`, `/v1/staff/devices/:id/rekey` | device / manager | Device self-test and message sync / pair again |
| GET | `/v1/staff/network`, `/v1/staff/audit/activity` | staff | Network suite, alerts, activity log |
| POST | `/v1/staff/notice`, `/v1/staff/messages`, `/v1/staff/alerts/:id/resolve` | teller, manager, admin | Notice of the day, staff messages, resolve alert |
| GET/POST | `/v1/device/tickets`, `/v1/device/tickets/:id/messages` | mint device | HelpDesk tickets at the mint desk |
| GET | `/v1/credit` | member | Credit accounts, statements, credit cards, score |
| POST | `/v1/credit/open`, `/v1/credit/cards`, `/v1/credit/pay` | member | Open credit with a card, more cards, pay |
| GET/POST | `/v1/cheques` | member | List / write cheques |
| POST | `/v1/cheques/:id/deposit`, `/cancel` | member | Deposit as payee / cancel as writer |
| POST | `/v1/notes/redeem` | member | Redeem an Emerald Note into an account |
| GET | `/v1/accounts/:id/statements`, `/v1/statements/:id`, `/v1/statements/:id.csv`, `/v1/statements/:id.pdf`, `/v1/entries/:id/receipt.pdf` | member or corporation officer | Monthly statements and receipts as branded PDF or CSV |
| GET | `/v1/accounts/:id/history`, `/v1/accounts/:id/history.csv`, `/v1/accounts/:id/insights` | member or corporation officer | Activity, CSV export and chart data |
| GET/POST | `/v1/notifications`, `/v1/notifications/read-all`, `/v1/notifications/:id/read` | member | Notifications |
| GET/POST | `/v1/recurring`, `/v1/recurring/:id/cancel` | member | Standing payments |
| GET/POST | `/v1/corporations`, `/v1/corporations/:id`, `/v1/corporations/:id/overview`, officers, transfers, cards, invoices, payroll | member (officer) | Corporations |
| GET/POST | `/v1/invoices`, `/v1/invoices/:id/pay`, `/v1/invoices/:id/pdf` | member | Invoices made out to you |
| GET | `/v1/staff/members`, `/v1/staff/members/:id` | staff | Find and view members |
| POST | `/v1/staff/members/:id/tier` | manager, admin | Set or clear a tier override |
| POST | `/v1/staff/issue` | teller, manager, admin | Issue or recall funds from the treasury |
| POST | `/v1/staff/accounts/:id/status` | teller, manager, admin | Open, freeze or close an account |
| GET | `/v1/staff/audit`, `/v1/staff/ledger/verify` | auditor, manager, admin | Balance audit and ledger chain check |
| PUT | `/v1/staff/tiers/:id` | manager, admin | Change tier numbers |
| GET | `/v1/staff/devices` | staff | List computers and phones |
| POST | `/v1/staff/devices/:id/revoke` | manager, admin | Revoke a device key |
| GET/POST | `/v1/staff/notes`, `/v1/staff/cheques` | teller, manager, admin (read: also auditor) | Issue notes and cheques for a member; registries |
| POST | `/v1/pair/start`, `/v1/pair/approve`, `/v1/pair/claim` | see plan | Pair a computer or pocket device |
| GET | `/v1/device/me` | device key | Device identity |

Full details are in [../docs/PROTOCOL.md](../docs/PROTOCOL.md).

Writes that change money accept an idempotency key (`idempotency_key` in the body or an `Idempotency-Key` header, 8 to 100 characters). A retry with the same key and the same request returns the first result and does not post again. The same key with a different request fails with `idempotency_conflict`.

## Money rules

Every balance change is a posting of entries that sum to zero. Each posting is hash-chained to the one before it. Client accounts cannot go below zero. A frozen account can receive money but cannot send it. The audit checks that every cached balance equals the sum of its entries and that all entries sum to zero.

The scheduler in `src/jobs.ts` runs daily interest, daily tier review, credit statements on each account's statement day, monthly account statements (first run and day 1, for the previous month), standing payments every tick, the email outbox flush and hourly cleanup. Each step is isolated so one failure does not stop the others.

## Email

When `RESEND_API_KEY` and `EMAIL_FROM` are set, notifications for members with an email address are also queued in `email_outbox` and sent through the Resend HTTP API on each scheduler tick. Without the keys the queue stays idle and in-app notifications still work.
