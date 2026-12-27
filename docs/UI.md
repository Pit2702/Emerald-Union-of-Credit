# Screens

## Web pages (Core)

Plain HTML, CSS and JavaScript from `core/web/`, served by the Core. Early-2010s online banking look, drawn sharp: solid green and gold bars, tab-like navigation with a gold underline on the current page, gradient panel headers, crisp buttons, thin 1px lines and serif headings and balance figures. There is no logo or emblem; the header shows the name "Emerald Union of Credit", a small "Member banking" tag, the main menu and the sign in and open account buttons. Every page has a four-column footer.

The pages use light motion: cards rise in when a page loads, cards and buttons lift or change on hover, messages fade in, and the hero has a slow gold sheen. The browser setting for reduced motion turns all of it off. Text stays crisp on high-density screens.

### Public site

The public pages are for visitors. They have a dark utility bar (HelpDesk, Contact, Security, Legal, Staff console), the masthead menu (Personal, Business, Rates & Fees, Account types, Cards, Borrowing, HelpDesk, About) and a sidebar of boxes beside the main text. Rates, limits, account type tables, note values and the member and deposit counts come from `GET /v1/public/stats` when the page loads, so they always show the live schedule.

- `/` Home: hero with the sign in form, quick facts (members, accounts, deposits, read time), three product tiles, the services overview, rates at a glance with the account type table, and how the Union works.
- `/personal` Personal banking: Freedom Checking, savings, account types, cards on disks, credit and Credit Plus, paper cheques and Emerald Notes, transfers, PDF statements and HelpDesk, and what you need to join.
- `/business-banking` Business banking: Treasury Account, officers, company cards, invoices, payroll and who can use it.
- `/rates` Rates & Fees: live Freedom savings and checking rates, credit APR, transfer fee, account type table, limits table, fee table (card fee, Credit Plus fee, cash advance fee, late credit payment, rush cheque, returned payment), note values, and how credit, Credit Plus and cash advances work.
- `/membership` Account types: joining steps, the account types, how to change type, and what an account type sets.
- `/emerald-card` Cards on floppy disks: green, blue and gold disks, writing a disk, Pocket POS, cash advances, fees and replacement, limits, safety.
- `/borrowing` Borrowing: Credit Card and Credit Plus, how to apply, statements, late fee, interest, cash advances, limits, the credit score.
- `/security` Security: passwords and sign-in, two-step codes, cards and disks, game computers, the ledger, and what we ask of members.
- `/about` About the Union: what the Union is, where the books live, how money moves, the parts of the Union, members and staff.
- `/helpdesk` HelpDesk (also at `/helpdesk`): common questions with answers on accounts, account types, interest and fees, transfers, PDFs, cards and disks, cash advances, cheques, notes, business, tickets and game computers. Signed-in members send tickets from HelpDesk in online banking. `/help` redirects here.
- `/contact` Contact: HelpDesk tickets, the Branch, what staff can do, and where staff sign in.
- `/legal` Legal and privacy: membership, payments, cheques and notes, interest and credit, privacy, and the game-money notice.
- `/signin` Sign in and `/open` Open an account: the same forms as before, on their own pages.

To change the public pages, edit the shell in `tools/site_shell.mjs` (header, footer, sidebars, sign in form), the copy in `tools/site_gen.mjs` and `tools/site_pages2.mjs`, then run `node tools/site_gen.mjs` from the repository root. It writes the HTML files into `core/web/`. The shared script `core/web/public.js` fills the live rates, account type tables and counts; `core/web/index.js` handles the sign in and open account forms.

### Online banking, staff and mint (web)

- `/app` Member dashboard: top bar, side menu and one section at a time. The side menu shows the member handle and account type, and links Accounts, Transfers, Cards, Credit, Business, Cheques, Statements, HelpDesk and Settings. `/cards` and `/services` redirect here.
  - Accounts: greeting, quick facts (credit score, monthly fee, APRs), account cards with an "Open savings account" button when there is no savings account, an Account insights card with an account picker, a balance trend line chart, money in and out bars for 6 months, a spending donut and a CSV activity download, then the account type table with the current type marked, a form to request another account type, pending requests with Withdraw, and notifications with "Mark all as read".
  - Transfers: the "Move money" wizard (1 From, 2 To, 3 Amount and memo, 4 Review), with own account, member handle or account number as the destination, a result screen with a receipt PDF link, and recurring payments (list, stop, create).
  - Cards: new Emerald Card (debit) form and new credit card form, card list drawn in disk colours (green debit, blue credit, gold Credit Plus) with Show details (number, expiry, CVV), Freeze, Change PIN, Replace card, Write disk (shows the `disk/euc.card` JSON and disk colour), Cancel card.
  - Credit: credit score and rates, each credit account with limit, balance, available, APR, statement day, a credit limit meter and a pay form with a receipt PDF link; apply form for Credit Card and Credit Plus; credit requests list with Accept offer, Decline offer and Withdraw; credit statements table.
  - Business: company list, Start a corporation, Invoices to pay, and a workspace with tabs Overview (summary facts, treasury money in and out chart, spending donut, recent activity), Money (send from treasury, statements, CSV export, recent activity), Invoices (table with PDF and Void, new invoice form), Payroll (run history, payroll list form), Cards (company cards with Freeze and Cancel, issue form) and Officers (list, remove, add or change).
  - Cheques: cheques received (Deposit into an account) and cheques written (Cancel). Notes that cheques are paper items written at the mint desk.
  - Statements: account picker, monthly statements table with PDF and CSV links, and account activity with a receipt PDF link on each entry and a CSV activity download.
  - HelpDesk: FAQ, a form that creates a ticket, the ticket list, and a ticket view with messages, reply, and Close ticket. Priority tickets show a priority badge.
  - Settings: membership details, two-step sign-in setup, Pair a pocket POS (approve a pairing code from a pocket computer), and links to business banking and the public HelpDesk.
- `/business` redirects to `/app#business` (Business banking is part of the member dashboard).
- PDFs: statements, receipts and invoices download as colour PDFs with the EUC green and gold header, logo mark, coloured tiles, striped tables and footer.
- `/mint` Staff mint and cheque desk: staff sign-in; print Emerald Notes and write cheques for a member (shows the printed page text); notes and cheque registries with status filter.
- `/staff` Staff console: member search, member detail (accounts, freeze, issue and recall, account type, cards list with Write card disk), account type requests (approve or decline with a note), credit applications (approve at the requested or a lower limit, or decline, with a note), HelpDesk tickets (list, open, reply, send and close, close), approve a bank computer by code, paired devices and revoke, audit and ledger check, and the account type table.

## In-game computers (CC:Tweaked)

Each computer runs `/.euc/boot.lua` from `/startup.lua`. Input is through the computer terminal; the public dashboard can draw on an attached monitor. On color terminals every screen starts with a two-line header: a green `EUC ONLINE BANKING` strip above a light strip with the screen name. On a monochrome terminal the header is one text line.

- **ATM** (`atm`): no pairing. Needs a disk drive. Start menu: "Sign in with debit card disk", "Credit card cash advance", "Stop". Debit sign-in reads `disk/euc.card` from a green Emerald Card disk and asks for the card PIN, then the menu: balances, recent activity, send money, deposit a cheque, redeem an Emerald Note, sign out. Credit cards (blue and gold disks) use "Credit card cash advance": reads the disk, asks for the PIN and the amount, needs a printer, and prints one Emerald Note page per note in the payout. Debit disks are refused for a cash advance.
- **Card Desk** (`carddesk`): no pairing. Needs a disk drive. The member signs in with handle and password (asks for the 6-digit code when two-step sign-in is on), picks one of their cards, puts a floppy disk of the right colour in the drive and confirms. The computer writes `disk/euc.card` with the new card key. The old disk for that card stops working.
- **Mint and cheque desk** (`mint`): needs a staff pairing code. Staff sign-in with handle, password and 6-digit code. Menu: print an Emerald Note (pick value, member handle, optional account), write a cheque for a member, write a card disk for a member (needs a disk drive; pick the member, the card and confirm), recent notes, recent cheques, sign out. Printed pages go to a printer when one is attached; the text stays on screen otherwise.
- **Pocket POS** (`pos`): pocket computer with a member pairing code. Asks for the amount, reads the card disk when one is in the drive (or asks for the card number when there is none), asks for the PIN and an optional memo, and sends the card payment. Shows the paid amount, card last four and the shopkeeper's new balance or the credit balance; declines show the reason.
- **Public dashboard** (`viewer`): no pairing. Shows members, accounts, deposits, notes outstanding, credit outstanding, the account types (checking and savings APR and fees) and the credit APR and card fee; refreshes every 30 seconds. With a monitor attached it draws on the monitor.

## Disk file

A card disk holds `disk/euc.card` with JSON: `{"euc":1,"id":"CRD-...","key":"euc_card_...","kind":"debit|credit|credit_plus","last4":"1234","label":"..."}`. The colour of the floppy disk is visual: green for debit, blue for credit, gold for Credit Plus.

## Installer

Run `install.lua` on a CC:Tweaked computer with HTTP enabled. It asks for a role, asks for the Core address, checks `/health` and shows the Core version, and then downloads only the files of that role from `manifest.lua`. `mint` and `pos` computers get a pairing code on screen (they send `kind = "mint"` and `kind = "pocket"` to `/v1/pair/start`). Approve the code in the web app: `/staff` under "Approve a bank computer" for `mint`, `/app` under Settings, "Pair a pocket POS" for `pos`. The code expires after 10 minutes. The installer saves role, Core address and device key in `/.euc/config.json`; a paired role does not need the computer label.

To update, run `/.euc/install.lua update`. An update keeps the existing pairing and writes the role files again. It says when the computer already has the manifest version. To change the role, run the installer and pick the role again.
