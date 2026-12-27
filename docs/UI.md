# Screens

## Web pages (Core)

Plain HTML, CSS and JavaScript from `core/web/`, served by the Core. Early-2010s online banking look, drawn sharp: solid green and gold bars, a sticky top bar, tab-like navigation with a gold underline on the current page, gradient panel headers, crisp buttons, thin 1px lines and serif headings and balance figures. There is no logo or emblem; the header shows the name "Emerald Union of Credit" and a small "Online Banking" tag (or "Staff" on staff pages). Every page has a footer with the same links as the top bar.

The pages use light motion: cards rise in when a page loads, cards and buttons lift or change on hover, messages fade in, and the hero has a slow gold sheen. The browser setting for reduced motion turns all of it off. Text stays crisp on high-density screens.

- `/` Public page: hero with sign in and open membership buttons, three feature cards, the sign in and open membership forms side by side, a "What the union offers" overview, and the rates and tiers table.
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
