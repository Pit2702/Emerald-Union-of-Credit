# Screens

## Web pages (Core)

Plain HTML, CSS and JavaScript from `core/web/`, served by the Core. Early-2010s online banking look, drawn sharp: solid green and gold bars, tab-like navigation with a gold underline on the current page, gradient panel headers, crisp buttons, thin 1px lines and serif headings and balance figures. There is no logo or emblem; the header shows the name "Emerald Union of Credit", a small "Member banking" tag, the main menu and the sign in and open account buttons. Every page has a four-column footer.

The pages use light motion: cards rise in when a page loads, cards and buttons lift or change on hover, messages fade in, and the hero has a slow gold sheen. The browser setting for reduced motion turns all of it off. Text stays crisp on high-density screens.

### Public site

The public pages are for visitors. They have a dark utility bar (Help, Contact, Security, Legal, Staff console), the masthead menu (Personal, Business, Rates & Fees, Membership, Emerald Card, Borrowing, About) and a sidebar of boxes beside the main text. Rates, limits, tier tables, note values and the member and deposit counts come from `GET /v1/public/stats` when the page loads, so they always show the live schedule.

- `/` Home: hero with the sign in form, quick facts (members, accounts, deposits, read time), three product tiles, the services overview, rates at a glance with the tier table, and how the Union works.
- `/personal` Personal banking: Everyday Checking, Emerald Savings, Emerald Card, Credit Line, cheques and Emerald Notes, standing payments, statements, and what you need to join.
- `/business-banking` Business banking: Treasury Account, officers, company cards, invoices, payroll and who can use it.
- `/rates` Rates & Fees: live savings and checking base rates, transfer fee, tier schedule, fee table, note values, and how credit interest and the minimum payment work.
- `/membership` Membership and tiers: joining steps, the four tiers, how a tier is set, and what a tier changes.
- `/emerald-card` The Emerald Card: debit card, credit card, card limits and credit by tier, safety.
- `/borrowing` Borrowing: the Credit Line, limits and rates by tier, the credit score, due dates.
- `/security` Security: passwords and sign-in, two-step codes, cards and accounts, game computers, the ledger, and what we ask of members.
- `/about` About the Union: what the Union is, where the books live, how money moves, the parts of the Union, members and staff.
- `/help` Help: common questions with answers on accounts, tiers, interest, transfers, cards, credit, cheques, notes, business and game computers.
- `/contact` Contact: how members reach staff at the Branch, what staff can do, and where staff sign in.
- `/legal` Legal and privacy: membership, payments, cheques and notes, interest and credit, privacy, and the game-money notice.
- `/signin` Sign in and `/open` Open an account: the same forms as before, on their own pages.

To change the public pages, edit the shell in `tools/site_shell.mjs` (header, footer, sidebars, sign in form), the copy in `tools/site_gen.mjs` and `tools/site_pages2.mjs`, then run `node tools/site_gen.mjs` from the repository root. It writes the HTML files into `core/web/`. The shared script `core/web/public.js` fills the live rates, tier tables and counts; `core/web/index.js` handles the sign in and open account forms. The in-app pages below keep their own top bar.

### Online banking and staff

- `/app` Member accounts: summary line with tier and handle, then the account cards full width, then activity and notifications on the left and move money and security on the right.
- `/cards` Cards and credit: a subnav (Your cards, Credit account, Statements, Pay credit card). Your cards list with debit card form and extra credit card form; credit account, credit statements and how credit works; pay credit card and open a credit account. Show or hide the full card number, CVV and expiry, freeze, cancel, change PIN.
- `/services` Payments and services: a subnav (Cheques, Standing payments, Emerald Notes, Statements, Pair a pocket POS, Notifications). Cheques you write, cancel or deposit, standing payments, redeem an Emerald Note, monthly statements with view and CSV download, pair a pocket POS, notifications.
- `/business` Corporations: a subnav (Corporations, Start a corporation, Invoices to pay, Corporation books). Register a corporation, open its books, officers, treasury balance, company cards (issue, freeze, cancel), send from treasury, invoices sent (create, void), payroll by list, invoices to pay.
- `/mint` Staff mint and cheque desk: staff sign-in; print Emerald Notes and cheques for a member (shows the printed page text); notes and cheque registries with status filter.
- `/staff` Staff console: member search, member detail (accounts, freeze, issue and recall, tier), approve a bank computer by code, paired devices and revoke, audit and ledger check, tier table.

## In-game computers (CC:Tweaked)

Each computer runs `/.euc/boot.lua` from `/startup.lua`. Input is through the computer terminal; the public dashboard can draw on an attached monitor. On color terminals every screen starts with a two-line header: a green `EUC ONLINE BANKING` strip above a light strip with the screen name. On a monochrome terminal the header is one text line.

- **ATM** (`atm`): no pairing. Sign in with card number and PIN or handle and password (asks for the 6-digit code when two-step sign-in is on). Menu: balances, recent activity, send money, deposit a cheque, redeem an Emerald Note, sign out.
- **Mint and cheque desk** (`mint`): needs a staff pairing code. Staff sign-in with handle, password and 6-digit code. Menu: print an Emerald Note (pick value, member handle, optional account), write a cheque for a member, recent notes, recent cheques, sign out. Printed pages go to a printer when one is attached; the text stays on screen otherwise.
- **Pocket POS** (`pos`): pocket computer with a member pairing code. Asks for amount, card number, PIN and optional memo; sends the card payment; shows paid amount, card last four and the shopkeeper's new balance; declines show the reason.
- **Public dashboard** (`viewer`): no pairing. Shows members, accounts, deposits, notes outstanding, credit outstanding and the tier table (two lines per tier); refreshes every 30 seconds. With a monitor attached it draws on the monitor.

## Installer

Run `install.lua` on a CC:Tweaked computer with HTTP enabled. It asks for a role, asks for the Core address, checks `/health` and shows the Core version, and then downloads only the files of that role from `manifest.lua`. `mint` and `pos` computers get a pairing code on screen (they send `kind = "mint"` and `kind = "pocket"` to `/v1/pair/start`). Approve the code in the web app: `/staff` under "Approve a bank computer" for `mint`, `/services` under "Pair a pocket POS" for `pos`. The code expires after 10 minutes. The installer saves role, Core address and device key in `/.euc/config.json`; a paired role does not need the computer label.

To update, run `/.euc/install.lua update`. An update keeps the existing pairing and writes the role files again. It says when the computer already has the manifest version. To change the role, run the installer and pick the role again.

`euc status` style commands do not exist in version 11; the installer (`update`) and the web pages cover setup and operation.
