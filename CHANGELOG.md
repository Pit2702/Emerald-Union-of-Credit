# Changelog

## 11.2.0

Database
- PostgreSQL setup is checked end to end: the Core starts against a real PostgreSQL server, creates its tables, runs the scheduler and keeps data after a restart. The full test suite can run against PostgreSQL with `TEST_DATABASE_URL`.
- The Core now reads `core/.env` on start (environment variables win). `npm run staff:create` reads the same file.
- Start and staff logs show the PostgreSQL host, port and database name, never the password.
- New database guide [docs/DATABASE.md](docs/DATABASE.md): Docker Compose, your own PostgreSQL server, settings, checks, backup, restore and troubleshooting. README, Core README, architecture notes and `.env.example` updated to match.
- Needs Node.js 20.12 or later for built-in `.env` reading.

In game
- The installer shows the Core version from `/health` and hints at the Core address format.

## 11.1.0

Database
- One database for the whole system: the web pages and the game computers both call the Core, and the Core is the only program that talks to the database.
- Local mode now keeps its data in a database file (`core/data/euc-db`, set with `EUC_DATA_DIR`). `npm run dev` and `npm run dev:local` start the normal Core with this file database, the daily jobs and the demo accounts. Data stays after a restart. `DATABASE_URL=pglite` is the switch; `EUC_DATA_DIR=memory` keeps nothing.
- PostgreSQL stays the 24/7 database (`DATABASE_URL=postgres://...`). `staff:create` works with either database.

Look and feel
- Web pages restyled with an early-2010s online banking look: glossy green and gold bars, tab-like buttons, gradient panel headers, light grid background, serif headings and glossy account cards. Every page header shows the "Online Banking" tag and a footer.
- In-game screens show a two-line header: a green `EUC ONLINE BANKING` strip above a light title strip.

## 11.0.0

The bank is now the Emerald Union of Credit (EUC). Bank records moved out of Minecraft into the EUC Core, a Node.js and PostgreSQL service that runs 24/7. Game computers talk to the Core over HTTP with their own device keys.

Core (new, in `core/`)
- Members, checking and savings accounts, tiers (Member, Preferred, Private, Business), daily interest, tier review.
- Staff console with TOTP sign-in, member lookup, issue and recall, account freeze, tier edits, audit and ledger check.
- Debit and credit cards: Luhn card numbers, encrypted card data, PIN, freeze, cancel, daily card limits, card sign-in at ATMs, card payments at Pocket POS.
- Credit accounts with statements, minimum payment, monthly interest on unpaid balances, payments, and a credit score (300 to 850) that rises and falls with statement results.
- Emerald Notes and cheques as printed pages with serials and signed codes. Notes are printed by staff or a Mint computer and redeemed into an account. Cheques are written by a member or at the Mint and deposited by the payee; they expire after 180 days.
- Corporations: registration, treasury account on the Business tier, officers (director, treasurer, employee), company cards, invoices, payroll runs.
- Monthly account statements with CSV download, standing payments, notifications with an email outbox (Resend), and a public stats endpoint.
- Web pages: `/` public page, `/app` member accounts, `/cards` cards and credit, `/services` cheques, notes, statements, standing payments and pairing, `/business` corporations, `/mint` staff mint and cheque desk, `/staff` staff console.
- Docker Compose deploy kit (`core/docker-compose.yml`), backup script, `.env.example`.

In game (new `euc/` tree)
- Compact Lua client on the Core HTTP API. Roles: `atm`, `mint`, `pos`, `viewer`.
- Installer picks a role, asks for the Core address, downloads only that role, and pairs `mint` and `pos` computers with a code approved in the web app.
- `euc` boot at `/.euc/boot.lua` with `/startup.lua` hook. Data folder `/.euc`.

Removed
- The version 10 in-game server and its roles (shop, admin, scoreboard, earnings), the old wireless protocol, the old Lua test suite, `vrb/` code and `tools/gen_protocol.lua`.

Not included in this release
- Import of a version 10 database, loans and certificates of deposit, phone push notices (email only).
