# Emerald Union of Credit (EUC)

A bank for a Minecraft server, built on CC:Tweaked computers. Members open checking and savings accounts under an account type, hold cards on floppy disks (Emerald Card, Credit Card Classic, Credit Card Plus, Credit Card Business, Credit Card Business Plus, Debit Business), open credit cards, personal loans and business loans, cash advances, open term deposits, keep paper cheques and printed Emerald bills, and run corporations with treasuries, invoices and payroll. The bank's records live outside Minecraft in the EUC Core, so accounts, interest, statements and the web pages keep working 24/7 while the server is off.

Version 12.11.0.

## Two parts

| Part | Where | What it does |
| --- | --- | --- |
| EUC Core | `core/` (Node.js, TypeScript, PostgreSQL) | Holds members, accounts, ledger, cards, credit, term deposits, personal and business loans, corporations, notes, cheques, statements. Serves the web app and the HTTP API. |
| In-game client | `euc/`, `install.lua`, `manifest.lua` | CC:Tweaked Lua programs for ATM, Card Desk, cheque desk, Pocket POS, vending machine, public dashboard and Branch board computers. |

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
| ATM | Disk drive, staff pairing code | Members sign in with their debit card disk (green) and card PIN. Credit card disks only offer a cash advance. Balances, credit, cash withdrawal in Emerald bills, activity with paging, transfers ($1 fee), PIN change, write a personal or certified cheque (needs a printer), cheque deposit, bill redemption, optional receipt. |
| Card Desk | Disk drive, staff pairing code | Members sign in with handle and password, pick a card and write its key on a floppy disk in one step, or replace a lost card and write the new disk. |
| Cheque desk (`mint`) | Printer (optional), disk drive for card disks, staff pairing code | Writes personal and certified paper cheques and card disks for members, and shows and replies to HelpDesk tickets. It does not print bills. |
| Pocket POS | Pocket computer, member pairing code | Corporation officer pairs it to one corporation. Reads the card disk, confirms the holder name and takes card payments into the corporation Treasury Account. Shows today's sales and keeps a local CSV log. |
| Vending machine | Monitor (a 2 by 3 monitor is best), disk drive (optional), member pairing code | Corporation officer pairs it to one corporation and picks its sector on the Business page. The touch screen shows the items on sale. Buyers tap an item and pay with any Emerald card; the price goes to the Treasury Account and stock drops by one. A printer prints a sales slip if attached, and the computer pulses redstone on its back side to trigger a dispenser. |
| Public dashboard | Monitor (optional), staff pairing code | Shows members, deposits, notes and credit outstanding, charts, the leaders board, the notice of the day and the rates. Warns when the Core is offline or old. |
| Branch board | Monitor (optional), staff pairing code | Rotates 3 pages: charts and totals, leaders board, rates and the notice of the day. |

For `mint`, `pos` and `vending`, the installer shows a pairing code. Approve it in the web app: staff at `/staff` under "Approve a bank computer"; a Pocket POS or vending machine at `/app` under Settings, "Pair a pocket POS or vending machine", where the approver must be a director or treasurer of a corporation and picks that corporation. A Pocket POS and a vending machine pay only into a corporation business account; old member-owned POS units stop with "not linked to a business account". A Pocket POS needs a pocket computer. The installer asks for a computer name and a location label so staff can find each computer in the network suite at `/staff`.

In-game screens work by touch (or mouse): tap buttons, type with the on-screen keyboard or keypad, and tap text to scroll. Keyboard input and number hotkeys still work. The screens adapt to small terminals, down to 1x1, where a tap selects the highlighted option and the keys type input. The programs cannot be ended with Ctrl+T; they keep running and restart on error.

Files live in `/.euc/`; `/startup.lua` starts the computer on boot. To update the files later run `/.euc/install.lua update` (or `/tmp/install.lua update` if you kept a copy there). An update keeps the existing pairing and writes the files of the same role again. Staff can also update machines from the staff console: "Check for updates" shows which computers are behind, "Update now" or "Update all" queues an update, and the computer updates itself at its next sync and restarts. Staff can suspend a single computer, which stops it until staff turn it on again. To change a role, run the installer again and pick the new role; pairing is done again for a role that needs a device key.

The installer checks the Core version from `/health`, downloads only the files of the chosen role from `manifest.lua`, and saves the Core address, role and device key in `/.euc/config.json`.

## Features

- Accounts: checking per member, with an optional savings account, double-entry ledger with a hash chain and an audit, daily interest, monthly fees on day 1.
- Account types: Freedom Checking, Freedom Plus, Century Checking and Business ($10.99 a month for corporations). Each sets checking and savings APR, monthly fees, limits and access to Credit Card Plus. Members request a change in online banking; staff approve or decline it.
- Cards on floppy disks: green disk for the Emerald Card (debit), blue for Credit Card Classic and Credit Card Business, gold for Credit Card Plus and Credit Card Business Plus, and green for Debit Business. A disk holds a random card key; the card PIN is needed for every use. A $15 card fee comes from checking each time a card is made or replaced (Credit Card Plus replacement is free).
- ATM and POS: debit disk sign-in at the ATM, cash withdrawal up to the card's daily ATM limit, credit disk cash advances with a printer paying out Emerald bills (5% fee, minimum $10, interest from that day), PIN change at the ATM, member transfers with a $1 fee, Pocket POS payments with any card disk into a corporation business account, and linked vending machines that sell items by card on a touch screen.
- Card safety and controls: 3 wrong PINs lock the card; unlock in online banking with the card PIN and account password. Daily spending limits on all cards (debit and credit), ATM withdrawal sliders on debit cards, up to $5,000 in steps of $100, and a card activity list. Card details replace the dots with the full number, expiry and CVV, then hide again after 2 minutes. Locked, frozen and cancelled cards cannot get a disk. Card disks show where and when they were written. Directors and treasurers get the same controls for Debit Business and business credit cards, with free company card replacement.
- Network suite for staff: every bank computer with name, location, version, corporation and self-test, "Check for updates" and "Update now" or "Update all", suspend and turn on again, "Pair again", revoke, open alerts with one-click freeze of an account or card, notice of the day, staff messages to a computer or a group, and an activity log filtered by game or web.
- Live activity feed in online banking, an in-game activity chart per account, a leaders board that corporations can opt in to, and HelpDesk tickets at the cheque desk.
- Credit cards: direct apply with no staff approval (the limit you choose is your credit at once), monthly statements, $15 late fee, interest on unpaid balances after the due date, cash advances, a credit score from 300 to 850. Credit Card Classic is the standard blue card up to $5,000. Credit Card Plus is the gold card, up to $50,000 (up to $100,000 for Century Checking), Freedom Plus and Century Checking only, $29.99 a month from checking, priority HelpDesk, no daily cash advance limit, free card replacement. Staff can set or clear a maximum debt limit override for a member up to $1,000,000; the business limit is twice the personal limit, capped at $100,000.
- Term deposits: six terms from 30 days to 3 years from $50, fixed simple daily interest, payout at maturity to savings (or checking when there is no savings), early closure penalty from interest, an optional $5 printed PDF certificate and an earnings calculator before opening.
- Loans: personal loans ($100 to $25,000, up to 3 active, 7-day grace, $50 early payoff fee free for Century, auto decision up to the limit) and business loans for corporations (base APR 9.99%, up to 5 active, Treasury Account or certified cheque payout, 14-day grace, free early payoff, up to 2 months payment pause once a year, and default that freezes the Treasury Account only). Staff can change a payment plan on active or defaulted loans; the pending schedule is rebuilt from the next due date and payments that do not cover monthly interest are refused.
- Cheques and bills: members write personal cheques (anyone may deposit) or certified cheques (only the named payee may deposit) at an ATM when it has a printer; staff write cheques at the cheque desk. Cheques are deposited or cancelled on the website; certified cheque funds are set aside at issue and refunded on cancel or expiry. Emerald bills come only from ATM cash withdrawals and cash advances and are redeemed on the website. The mint desk no longer prints bills.
- Payments: multi-step transfer wizard (own account, member handle, account number) with a review step, standing payments, invoices.
- Corporations: a required business sector from 10 general sectors, treasury account, officers, Debit Business cards, Credit Card Business up to $25,000 on a blue disk, Credit Card Business Plus up to $100,000 on a gold disk, both paid from the Treasury Account, invoices, payroll, vending machines with items, stock, sales and pickup codes, and an Analytics tab with cash flow, categories, invoices, top customers, payroll, vending, debt and cards.
- Statements, receipts and invoices: monthly statements plus custom statements for any date range up to 10 years at any time (member accounts and business treasuries), branded colour PDF files (statements, a receipt for every entry, invoices), CSV statement and activity exports, and charts in online banking for balances, money in and out and spending.
- HelpDesk: FAQ and support tickets sent to staff; Credit Card Plus tickets get priority.
- Notifications: in-app list plus an email copy when `RESEND_API_KEY` and `EMAIL_FROM` are set.
- Public dashboard and `/v1/public/stats` for monitors and web widgets.

## Limits in this release

- No import tool for version 10 data. Old shops, jobs, earnings and scoreboard roles are not in version 12. Vending machines in version 12 are new paired machines; old shop data is not imported.
- Phone push notices are not built; email uses Resend.
- The in-game roles have no automated tests in this repo. Test them on a CC:Tweaked computer before go-live.

## Licence

See [LICENSE](LICENSE).
