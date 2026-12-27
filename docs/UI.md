# Screens

## Web pages (Core)

Plain HTML, CSS and JavaScript from `core/web/`, served by the Core. Early-2010s online banking look: glossy green and gold bars, tab-like navigation, gradient panel headers, glossy buttons, light grid background, serif headings and serif balance figures. Every page has the "Online Banking" tag by the brand and a footer. Works on desktop and phone.

- `/` Public page: what the union offers, sign in, open a membership, tier and rate table.
- `/app` Member accounts: balances, activity per account, transfer form, notifications, two-step sign-in setup.
- `/cards` Cards and credit: debit and credit cards (show or hide full number, CVV and expiry), freeze, cancel, change PIN, make a debit card, open a credit account, make another credit card, credit balances, statement list, pay credit card, credit score.
- `/services` Payments and services: notifications, write and cancel cheques, deposit cheques, redeem Emerald Notes, monthly statements with view and CSV download, standing payments, pair a pocket POS.
- `/business` Corporations: register a corporation, open its books, officers, treasury balance, company cards (issue, freeze, cancel), send from treasury, invoices sent (create, void), payroll by list, invoices to pay.
- `/mint` Staff mint and cheque desk: staff sign-in; print Emerald Notes and cheques for a member (shows the printed page text and sends it to a printer peripheral from a Mint computer); notes and cheque registries with status filter.
- `/staff` Staff console: member search, member detail (accounts, freeze, issue and recall, tier), approve a bank computer by code, paired devices and revoke, audit and ledger check, tier table.

## In-game computers (CC:Tweaked)

Each computer runs `/.euc/boot.lua` from `/startup.lua`. Input is through the computer terminal; the public dashboard can draw on an attached monitor. On color terminals every screen starts with a two-line header: a green `EUC ONLINE BANKING` bar above a light strip with the screen name.

- **ATM** (`atm`): sign in with card number and PIN or handle and password (asks for the 6-digit code when two-step sign-in is on). Menu: balances, recent activity, send money, deposit a cheque, redeem an Emerald Note, sign out.
- **Mint and cheque desk** (`mint`): staff sign-in with handle, password and 6-digit code. Menu: print an Emerald Note (pick value, member handle, optional account), write a cheque for a member, recent notes, recent cheques, sign out. Printed pages go to a printer when one is attached; the text stays on screen otherwise.
- **Pocket POS** (`pos`): asks for amount, card number, PIN and optional memo; sends the card payment; shows paid amount, card last four and the shopkeeper's new balance; declines show the reason.
- **Public dashboard** (`viewer`): shows members, accounts, deposits, notes outstanding, credit outstanding and the tier table; refreshes every 30 seconds.

`euc status` style commands do not exist in version 11; the installer (`update`) and the web pages cover setup and operation.
