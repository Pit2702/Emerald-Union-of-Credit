# Emerald Union of Credit (EUC)

A bank for a Minecraft server, built on CC:Tweaked computers. Members open accounts, hold debit and credit cards, write cheques, hold printed Emerald Notes, and run corporations with treasuries, invoices and payroll. The bank's records live outside Minecraft in the EUC Core, so accounts, interest, statements and the web pages keep working 24/7 while the server is off.

Version 11.4.0.

## Two parts

| Part | Where | What it does |
| --- | --- | --- |
| EUC Core | `core/` (Node.js, TypeScript, PostgreSQL) | Holds members, accounts, ledger, cards, credit, corporations, notes, cheques, statements. Serves the web app and the HTTP API. |
| In-game client | `euc/`, `install.lua`, `manifest.lua` | CC:Tweaked Lua programs for ATM, Mint desk, Pocket POS and public dashboard computers. |

See [docs/PLAN.md](docs/PLAN.md) for the agreed plan and tier numbers, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the parts fit, [docs/PROTOCOL.md](docs/PROTOCOL.md) for the HTTP API and [docs/UI.md](docs/UI.md) for the screens.

## Run the Core

See [core/README.md](core/README.md) and the full database guide in [docs/DATABASE.md](docs/DATABASE.md). Short form for your own PostgreSQL server:

```
cd core
npm install
cp .env.example .env
# set DATABASE_URL and EUC_SECRET in core/.env
npm run build
npm start
```

The Core reads `core/.env` on start. `DATABASE_URL` is a PostgreSQL address such as `postgres://euc:PASSWORD@127.0.0.1:5432/euc`. The Core makes its tables on start. For a local run without PostgreSQL, `npm run dev:local` starts the Core on port 3000 with a database file in `core/data/euc-db`. On the first start it makes `demo` / `demo-password-1`, `bob` / `bob-password-1` and staff `manager` / `manager-password-1` (TOTP secret printed at start). The data stays after a restart. The web pages and the game computers use the same Core, so they share the same data.

To host it 24/7 with Docker Compose (PostgreSQL 17 and the Core together):

```
cd core
cp .env.example .env
# set POSTGRES_PASSWORD, EUC_SECRET and WEB_URL in .env
docker compose up -d --build
docker compose exec app node dist/scripts/create-staff.js manager <password> manager
sh scripts/backup.sh
```

Put a reverse proxy with HTTPS in front of port 3000. Download the web pages over HTTPS only. Step-by-step database setup, backup, restore and troubleshooting are in [docs/DATABASE.md](docs/DATABASE.md).

To host on Railway (free plan, no server of your own), push this repository to GitHub, deploy it on Railway, add the PostgreSQL database and set `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `EUC_SECRET`, `EUC_ADMIN_HANDLE` and `EUC_ADMIN_PASSWORD`. Railway builds the root `Dockerfile` with the root `railway.json` and makes the first manager from the two admin settings. The full steps and the free plan limits are in [docs/DATABASE.md](docs/DATABASE.md), Option C. A PHP-only free host such as InfinityFree cannot run the Core or PostgreSQL.

## Install a game computer

On any CC:Tweaked computer with HTTP enabled:

```
wget https://raw.githubusercontent.com/Pit2702/Emerald-Union-of-Credit/main/install.lua /tmp/install.lua
/tmp/install.lua
```

Pick a role:

| Role | Needs | Use |
| --- | --- | --- |
| ATM | Nothing extra | Members sign in with a card and PIN, or handle and password. Balances, activity, transfers, cheque deposit, note redemption. |
| Mint and cheque desk | Printer (optional), staff pairing code | Prints Emerald Notes and cheques. Staff sign in with handle, password and 6-digit code. |
| Pocket POS | Pocket computer, member pairing code | Shopkeeper takes card payments into their checking account. |
| Public dashboard | Monitor (optional) | Shows members, deposits, notes and credit outstanding, and tier rates. Refreshes every 30 seconds. |

For `mint` and `pos`, the installer shows a pairing code. Approve it in the web app: staff at `/staff` under "Approve a bank computer", members at `/services` under "Pair a pocket POS". The installer sends `kind = "mint"` for a Mint computer (approved by staff) and `kind = "pocket"` for a Pocket POS (approved by its member owner). A Pocket POS needs a pocket computer; the ATM and the public dashboard need no pairing.

Files live in `/.euc/`; `/startup.lua` starts the computer on boot. To update the files later run `/.euc/install.lua update` (or `/tmp/install.lua update` if you kept a copy there). An update keeps the existing pairing and writes the files of the same role again. To change a role, run the installer again and pick the new role; pairing is done again for a role that needs a device key.

The installer checks the Core version from `/health`, downloads only the files of the chosen role from `manifest.lua`, and saves the Core address, role and device key in `/.euc/config.json`.

## Features

- Accounts: checking and savings for each member, double-entry ledger with a hash chain and an audit, daily interest.
- Tiers: Member, Preferred, Private, Business. Auto from deposits, or set by staff. The tier sets card limits, credit line, APR and savings bonus.
- Cards: debit cards spend from an account; credit cards spend on a credit line. Card number and PIN at an ATM or Pocket POS. Freeze, cancel, change PIN, daily limits.
- Credit: monthly statements, minimum due, interest on unpaid balances after the due date, a credit score from 300 to 850.
- Payments: transfers by handle or account, standing payments, cheques, Emerald Notes, invoices.
- Corporations: treasury account, officers, company cards, invoices, payroll.
- Statements: monthly per account, viewable on the web and downloadable as CSV.
- Notifications: in-app list plus an email copy when `RESEND_API_KEY` and `EMAIL_FROM` are set.
- Public dashboard and `/v1/public/stats` for monitors and web widgets.

## Limits in this release

- Loans and certificates of deposit are not built yet (the `GL-LOANS` account is ready).
- No import tool for version 10 data. Old shops, jobs, earnings and scoreboard roles are not in version 11.
- Phone push notices are not built; email uses Resend.
- The in-game roles have no automated tests in this repo. Test them on a CC:Tweaked computer before go-live.

## Licence

See [LICENSE](LICENSE).
