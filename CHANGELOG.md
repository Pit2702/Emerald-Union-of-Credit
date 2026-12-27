# Changelog

## 11.5.1

Fix
- The ATM, Pocket POS and public dashboard stopped at start with `lib/ui.lua:5: bad argument #1 (number expected, got nil)` on color terminals. They asked for `colors.gold`, which is not a ComputerCraft color. They now use `colors.yellow` for the "Emerald Union of Credit" line.
- `ui.paint` and the header bar in `lib/ui.lua` now fall back to white on black when a color is missing, so a missing color cannot stop a computer again.
- On a computer that already runs the old files: run `/.euc/install.lua update` to download the fixed `lib/ui.lua` and role files.

## 11.5.0

Public website
- New multi-page public site on the Core, with its own header (utility bar, masthead menu, sign in and open account buttons), sidebar boxes and a four-column footer. Pages: `/personal`, `/business-banking`, `/rates`, `/membership`, `/emerald-card`, `/borrowing`, `/security`, `/about`, `/help`, `/contact`, `/legal`, `/signin` and `/open`. Home (`/`) is rewritten to point to them, with the sign in form in the hero.
- `/v1/public/stats` now also returns `rates`: savings and checking base APR, transfer fee and Emerald Note values. The home, rates, membership, personal, card and borrowing pages fill their rate boards, tier tables and counts from it, so they show the live schedule.
- Fees page lists only what the system charges today: the transfer fee and the tier schedule. Interest, minimum payment, due date, cheque life and note values on the public pages match the Core code.
- New `core/web/public.js` fills live data; `core/web/index.js` now binds the sign in form and the open account form on any page. New CSS for the public layout.
- Public pages are generated from `tools/site_shell.mjs`, `tools/site_gen.mjs` and `tools/site_pages2.mjs` with `node tools/site_gen.mjs`. `docs/UI.md` describes every public page.

## 11.4.0

Hosting
- Railway deploy: root `Dockerfile`, root `.dockerignore` and root `railway.json` (Dockerfile build, `/health` health check, restart on failure, no sleep setting). The Core and PostgreSQL can run on the Railway free plan.
- New `EUC_ADMIN_HANDLE` and `EUC_ADMIN_PASSWORD` settings. On a PostgreSQL database with no staff, the Core makes the first manager on start and prints the handle and the two-step (TOTP) secret in the log. This covers hosts without a shell, such as Railway.
- `docs/DATABASE.md` has a new Option C with Railway steps, free plan limits, the first manager, backups and troubleshooting. README, Core README and `.env.example` updated.
- Note for the shared host: InfinityFree free hosting has PHP and MySQL only. It cannot run the Node.js Core or PostgreSQL, and its free MySQL cannot be used from outside.

## 11.3.0

Look and feel
- Web pages restyled sharper with the early-2010s online banking look kept: solid bars, thin 1px lines, a sticky top bar, serif headings, a crisp grid background and clean text on high-density screens.
- The logo and the favicon picture are removed. The header now shows the name and the small tag only.
- Light motion on the web pages: cards rise in on load, cards and buttons react on hover, messages fade in, the hero has a slow gold sheen. Reduced-motion browser settings turn the motion off.
- Pages are grouped better. The public page has a clear sign in and open membership block, a services overview and the rate table. The member pages got a subnav and a tidier order: accounts first on `/app`, cards and credit separated on `/cards`, cheques, notes, statements and pairing grouped on `/services`.

Core fixes
- Tier daily transfer limit is now enforced for transfers from a member's own accounts (`transfer_limit`).
- A closed member can no longer keep using an open session.
- A standing payment that fails no longer uses up one of its remaining payments; it is tried again at its next run.
- Opening a credit account with a card now checks the PIN before the credit account is made.
- Duplicate values that reach the database now return a 409 `conflict` reply instead of a server error. A bad session cookie no longer causes a server error. The rate-limit table clears old entries.
- Note checks use a constant-time compare. Dead code removed.

In game
- Fixed Pocket POS pairing: the installer sent `kind = "pos"`, which the Core does not accept. It now sends `kind = "pocket"` and stores the device key for POS, so Pocket POS can finish pairing.
- The installer says when the computer already has the manifest version and prints the update command `/.euc/install.lua update`.
- The public dashboard shows each tier on two lines, so long tier numbers fit narrow screens.

Docs
- README, Core README, UI notes, protocol, architecture notes and this changelog updated for the new web layout, pairing kinds, device update steps and the transfer limit.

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
