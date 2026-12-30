# Changelog

## 12.13.0

Features
- Credit limit qualification check: a request for a higher credit limit now goes through a qualification check at once. The check uses the member credit score (650 or higher) or the requesting officer credit score for a business card (620 or higher) and the account payment history (no overdue unpaid statement). If the request qualifies, the limit goes up at once and the new credit account replaces the old account as before.
- Manual credit limit requests: if the request does not qualify, it goes to staff for review. The old credit account stays active with its current limit while staff review the request. A member or company cannot send another request for the same card while one is pending. Staff see the requests in the new Credit limit requests panel in the staff console, and can approve or decline each request with an optional note. Approval applies the higher limit and replaces the old account; decline keeps the old account active. Members and officers get a notification for every decision.
- New endpoints: `GET /v1/staff/credit-limit-requests` and `POST /v1/staff/credit-limit-requests/:id/decide`. `GET /v1/credit` and `GET /v1/corporations/:id/credit` now include `limit_requests`. `POST /v1/credit/limit` and `POST /v1/corporations/:id/credit/limit` return `decision` (`approved` or `review`) and `request`. Schema version 12 adds the `credit_limit_requests` table.
- Tests: `test/api-banking.test.ts` covers the manual request, the active old account while pending, the refused duplicate request, staff approval and staff decline, and the automatic increase. Core and client version 12.13.0.

## 12.12.0

Features
- Credit limit increase: members can request a higher limit on an active credit account from Credit Cards, and directors or treasurers can do the same for a business credit account from Business, Credit Cards. New endpoints `POST /v1/credit/limit` and `POST /v1/corporations/:id/credit/limit`. The new limit must be higher than the current limit and within the product cap. The new credit account replaces the old account: the old account is closed, the balance and unpaid statements move to the new account, and active cards are linked to it. Cancelled cards stay on the old account. The old account appears in the Archive as a replaced credit account.
- Archive: a new Archive section in online banking keeps cancelled cards, closed loans (paid, withdrawn or declined), closed term deposits and replaced credit accounts for your records. The Cards, Loans and Term deposits pages now show only current items.
- Mobile layout: online banking has a separate mobile layout up to 760 px wide. It has a fixed bottom tab bar (Home, Move, Cards, Credit, More), a More sheet with all sections, no desktop side menu or quick jump bar, compact cards, two-column fact grids and full-width action buttons.
- Credit card limits: credit cards no longer show a card spending limit slider. The spending limit slider and the ATM limit slider stay on debit cards. Credit card spending is set by the credit limit.
- Tests: `test/api-banking.test.ts` covers the credit limit increase, the closed old account, the moved card and the refused lower limit. Core and client version 12.12.0.

## 12.11.0

Features
- Account opening: `POST /v1/members/register` accepts optional `name` and `discord` fields. The Open an account form has Name and Discord username fields, both optional. The member record stores them, the member view returns them, and staff can see and search them. Schema version 11 adds `name` and `discord` to the members table. Core and client version 12.11.0.

## 12.10.0

Features
- Credit applications removed: `POST /v1/credit/apply` and `POST /v1/corporations/:id/credit/apply` now open the credit account at once with no staff review, no offer and no staff queue. The limit chosen is the credit limit, up to the card cap for the member account type or business product. The `credit_applications` table, member accept and withdraw routes, staff credit application routes and staff Credit applications screen are removed. Schema version 10 drops the table and adds `business_credit` to the credit account product check.
- Card names: the product codes stay the same where possible. `credit` is Credit Card Classic (standard blue disk), `credit_plus` is Credit Card Plus (gold disk), new `business_credit` is Credit Card Business (blue disk, up to $25,000), and `business_cashline` is Credit Card Business Plus (gold disk, up to $100,000). Company debit cards are Debit Business. Card labels, statements, notifications, fees, HelpDesk, public pages, docs and in-game screens use the new names.
- Business credit cards: a director or treasurer opens Credit Card Business or Credit Card Business Plus directly in Business, Credit Cards, and the corporation can hold both. Each account has a pay form and card issuing form. Business, Cards lists Debit Business cards and credit cards with their product name, freeze, replace, PIN, limits, ExpressPay, unlock and cancel controls.
- Member site: the Credit page is now Credit Cards with direct open forms for Credit Card Classic and Credit Card Plus, no request list. Cards, HelpDesk, business Analytics and business Cards use the new names.
- Public site: pages, rates and HelpDesk cover Credit Card Classic, Credit Card Plus, Credit Card Business, Credit Card Business Plus and Debit Business, and direct opening with no staff approval. Public stats add `business_credit_max_cents`.
- Tests: `test/banking.test.ts`, `test/api-banking.test.ts`, `test/v12-9.test.ts` and `test/features.test.ts` updated for direct credit opening and the new card names. Core and client version 12.10.0.

## 12.9.0

Features
- CashLine: the credit line was renamed from Credit Plus in the member site, cards, statements, in-game screens, docs and public pages. Product code `credit_plus` is unchanged. Century Checking CashLine limits go up to $100,000; Freedom Plus uses the CashLine setting cap of $50,000; Business CashLine goes up to $100,000.
- Staff debt limit override: staff can set a member maximum debt at any value up to $1,000,000, with a note, or clear the override to return to the credit score limit. The business debt limit uses twice the personal limit, capped at $100,000. The override is saved in `members.debt_limit_override_cents`, shown to staff and on the member Loans page, and used by personal and business loans.
- Business CashLine: directors and treasurers apply for a corporation credit line, staff approve or offer a lower limit, and the corporation accepts or declines. The balance is paid from the Treasury Account. Directors and treasurers can issue Business CashLine credit cards to company officers. New Business CashLine tab with account summary, payment, cards, requests and statements.
- Business cards: full card management for company debit cards and Business CashLine credit cards. Directors and treasurers can see full card details and recent activity, freeze and unfreeze, change the PIN, set daily limits, turn ExpressPay on or off, unlock a PIN lock, replace a card and cancel it. Company card replacement is free and keeps the corporation link. Credit cards now honor the card spending limit and update the credit balance when used to pay a member.
- Business analytics: a 12-month cash flow chart, monthly breakdown, spending by category, invoice collection rate, top customers, payroll total, vending sales, business loan debt, Business CashLine use and card totals.
- Custom statements: members and business treasurers can generate a statement for any date range up to 10 years at any time, with an optional label, and download it as PDF or CSV. Monthly statements stay as before. New `statements.kind` and `statements.title` columns with a partial unique index for monthly statements.
- Term deposit earnings calculator: members can calculate interest at maturity, total payout, maturity date, daily interest and early-closure checkpoints and penalty before opening a term deposit.
- Payment plan fix: staff can change a payment plan on active or defaulted loans. The rest of the schedule is rebuilt from the next due date with the new monthly payment, the final due date is updated, and a payment that does not cover the monthly interest is refused.
- Website redesign: grouped collapsible member side menu, scrolling quick jump bars, horizontal scrolling business tabs, an "On this page" table of contents with active section highlight, a reading progress bar, scroll reveal animations, back-to-top button, refreshed 2010s-style glossy cards, tables, forms and footer, and mobile layouts. Public pages and HelpDesk cover CashLine, Business CashLine, business cards, analytics, custom statements and the calculator.
- New endpoints: `POST /v1/staff/members/:id/debt-limit`, `POST /v1/deposits/quote`, `GET /v1/cards/:id/transactions`, `POST /v1/accounts/:id/statements`, `GET /v1/corporations/:id/analytics`, `GET /v1/corporations/:id/credit`, `POST /v1/corporations/:id/credit/apply|pay|cards`, `POST /v1/corporations/:id/credit/applications/:appId/accept|withdraw`. Public stats add `credit_plus_century_max_cents` and `business_cashline_max_cents`. Schema version 9.
- Member site: Credit page renamed Credit & CashLine, CashLine cap text by account type, card activity and limits on all card kinds, custom statement generator, term deposit calculator, debt override notice and updated HelpDesk. Business site adds Analytics, Business CashLine and full Cards tabs, plus treasury custom statements. Staff console adds the debt limit override form, Business CashLine application details and payment plans for defaulted loans.
- Tests: new `test/v12-9.test.ts` covers caps, Business CashLine, corporate credit cards, card limits and balance updates, staff replacement, analytics, debt limit override, custom statements, deposit quotes and payment plan rebuilds. Core and client version 12.9.0.

## 12.8.0

Features
- Business loans: a director or treasurer applies for a corporation from the Business, Loans tab. Borrow $100 to $100,000 (within the business debt limit) over 3 to 60 months, up to 5 active business loans per corporation. Base APR is 9.99% and moves with the applying officer's credit score (half the personal changes), a Century Checking applying officer (-2.00%), amounts over $25,000 (-1.00%), amounts under $2,500 (+1.00%) and the same term changes as personal loans. Requests up to $10,000 are approved at once when the applying officer's score is 620 or more and the limit allows; other requests go to staff review. The business debt limit is twice the personal limit for the applying officer's score, capped at $100,000, and counts principal left on active business loans. Money goes to the corporation Treasury Account or a certified loan cheque printed by the applying officer at an ATM (interest starts at print, and the cheque is deposited to the Treasury Account in Business, Loans). Monthly payments come from the Treasury Account with a 14-day grace period, a late fee of the larger of $10 or 1%, free early payoff, and up to 2 months of payment pause once a year with staff approval. Two missed payments put the loan in default: the corporation is flagged, the Treasury Account is frozen (it can receive but cannot send), officers get a notice and staff get an alert. Officers' personal accounts are not frozen. Staff can approve the requested or a lower amount, decline, add notes, take payments, set a payment plan, pause payments and clear a default. A corporation needs at least one active director. Business loan payments do not change personal credit scores.
- New endpoints: `GET /v1/corporations/:id/loans`, `POST /v1/corporations/:id/loans/quote|apply`, `POST /v1/corporations/:id/loans/:loanId/withdraw|payments`, `POST /v1/staff/loans/:id/pause`. `GET /v1/staff/loans` and `GET /v1/staff/loans/:id` now include business loans with the corporation and applying officer. `GET /v1/loans/cheque-pending` and `POST /v1/loans/:id/print-cheque` cover business loan cheques payable to the corporation. Schema version 8 adds `loans.pause_months_used`, `loans.pause_year`, `corporations.flagged` and `cheques.payee_corporation_id`.
- Member site Business adds a Loans tab with quote, apply, payments, payoff, withdraw, cheque deposit and payment schedule. The staff console Loans screen shows personal and business loans, with pause payments, and default review that unfreezes the Treasury Account and removes the corporation flag. ATMs print certified loan cheques with the payee name for a corporation. Public pages, HelpDesk, README and docs cover business loans. Core and client version 12.8.0.

## 12.7.0

Features
- Term deposits: six terms (30, 90, 180, 365, 730 and 1,095 days) from $50 at fixed simple daily interest rates of 7.50% to 14.00% a year. Interest and principal are paid at maturity to savings, or to checking when there is no savings account. No automatic renewal. Early closure keeps 25% of accrued interest for Century members and 50% for other members. A printed certificate costs $5 from an open account. Members open, close and download certificates on the Term deposits page. Staff see all term deposits and print ordered certificates as PDF. Settlement runs once a day in the scheduler.
- Personal loans: $100 to $25,000 over 3 to 60 months, up to 3 active loans. APR comes from the credit score, amount and term. Credify auto-approves requests within the credit score auto limit and the total debt limit; other requests go to staff review, and scores below 520 are declined at once. Money goes to checking or a certified loan cheque printed at an ATM with a printer (interest starts at print). Monthly payments come from checking, with a 7-day grace period, a late fee of the larger of $15 or 2%, and default after 2 missed payments. Default freezes checking and savings for staff review. Early payoff costs $50, free for Century members. Credit score changes: +2 for each 6 on-time payments, +5 early payoff, -25 late, -50 default. Staff can approve the requested or a lower amount, decline, add notes, take payments, set a payment plan and clear a default.
- New endpoints: `GET|POST /v1/deposits`, `POST /v1/deposits/:id/withdraw|certificate`, `GET /v1/deposits/:id/certificate.pdf`, `GET /v1/loans`, `POST /v1/loans/quote|apply`, `GET /v1/loans/cheque-pending`, `GET /v1/loans/:id`, `POST /v1/loans/:id/withdraw|payments|print-cheque`, `GET /v1/staff/deposits`, `GET /v1/staff/deposits/:id/certificate.pdf`, `GET /v1/staff/loans`, `GET /v1/staff/loans/:id`, `POST /v1/staff/loans/:id/decide|note|payments|payment-plan|clear-default`. Schema version 7 adds certificate columns, loan columns, `loan_schedule` and `loan_payments`.
- Member site adds Term deposits and Loans pages. Staff console adds Term deposits and Personal loans lists with a loan detail view. ATMs offer to print a waiting certified loan cheque after debit card sign-in when a printer is attached.
- Mobile layout: the public site main menu folds into a Menu button, member and staff navigation scrolls sideways on small screens, forms stack, tables scroll, tap targets are larger and inputs use 16px text to stop browser zoom.
- Public pages, HelpDesk and README now cover term deposits and personal loans. Core and client version 12.7.0.

## 12.6.0

Features
- Vending machines are back as the `vending` role. A vending machine is a paired CC:Tweaked computer with a touch screen, best on a 2 by 3 monitor. It must be linked to a corporation to work. A director or treasurer pairs it in Settings and picks the corporation, like a Pocket POS. The machine shows the items the corporation puts on sale. A buyer taps an item, pays with any Emerald card disk or card number (PIN, or ExpressPay for disk payments up to $50), and the price goes to the corporation Treasury Account. Stock drops by one, the sale is saved, and the screen shows a pickup code. A printer prints a sales slip if attached, and the computer sends a short redstone pulse on its back side to trigger a dispenser. A sold-out item cannot be bought. Business officers manage items, prices and stock in the Business page, Vending tab, and see recent sales.
- Business accounts now pick one business sector when they register. There are 10 general sectors: Agriculture and Food, Mining and Resources, Construction and Property, Manufacturing and Crafts, Retail and Trade, Transport and Logistics, Technology and Media, Finance and Professional Services, Health and Education, and Leisure and Entertainment. `POST /v1/corporations` requires `sector`; the old free-text industry field is gone. Existing corporations keep a mapped sector after the migration. `GET /v1/business-sectors` lists the sectors.
- New endpoints: `GET /v1/business-sectors`, `GET /v1/device/vending/catalog`, `POST /v1/vending/buy`, `GET /v1/corporations/:id/vending`, `POST /v1/corporations/:id/vending/:deviceId/products`, `POST /v1/corporations/:id/vending/products/:productId`, `DELETE /v1/corporations/:id/vending/products/:productId`. Schema version 6 adds `corporations.sector`, `vending_products` and `vending_sales`.
- Staff network lists vending machines with the corporation name, and staff can send a message to all vending machines.

## 12.5.3

Fixes
- Printed papers now print all their lines. The printer `write` call does not make a new line for `\n`, so every line was written on the first row. `ui.printPaper` now puts each line on its own row with `setCursorPos(1, row)`. Long lines wrap to the printer page width (25 characters), and papers longer than one page (21 rows) continue on more pages with "(1/2)" style page numbers in the title. If the printer runs out of ink or paper, the call returns false so the screen shows the print error. This fixes ATM receipts, Emerald bills, cheques and cheque desk papers.

## 12.5.2

Fixes
- Card Desk now renames the floppy disk to the card name and the cardholder name, for example "Main card - Steve". It uses the card label (or the card type when the label is empty) and the member's Minecraft name (or @handle when no Minecraft name is set). If the drive cannot rename the disk, the screen says so. New `disk.setLabel` helper in `euc/lib/disk.lua`.
- ATM Sign out now goes back to the start screen at once. The logout call runs in the background, so a slow or unreachable Core no longer holds the signed-in menu. The Card Desk and cheque desk use the same `httpc.logout` helper.

## 12.5.1

Fixes
- Public dashboard and Branch board no longer stop with `attempt to call field 'restore' (a nil value)`. The shared screen code now restores the normal terminal with `term.redirect` after the board is drawn or after an error. `boot.lua` also goes back to the terminal screen before it shows an error.
- Monitors now use the largest text scale that still gives at least 30 by 12 characters. Text is no longer forced to the smallest 0.5 scale. A large monitor gets larger text and uses the full screen.
- The public dashboard and Branch board now fill the screen width and rotate through short pages: the public dashboard has 7 pages (overview, two chart pages, leaders, rates and fees, account types, notice of the day) and the Branch board has 5 pages (rates and fees, Emerald bills and totals, account types, news, leaders). Pages advance every 8 seconds (dashboard) or 10 seconds (Branch board), or at once on tap or key press. No page needs the "Tap for more" scroll hint on a 30 by 12 screen.
- Fixed a crash on the board screens: `Boolean` is not a Lua function in CC:Tweaked.

## 12.5.0

Features
- Pocket POS units link only to a corporation business account. When a member approves a POS pairing code in Settings, they must pick a corporation where they are a director or treasurer. Payments, the daily summary and the CSV log belong to the corporation Treasury Account. Old member-owned POS units stop with a "not linked to a business account" message.
- Business account type costs $10.99 a month (was $15.00). The Core migration applies the new fee once to existing databases.
- Cheques written by members: `POST /v1/cheques` writes a cheque from the member's account. A personal cheque has no payee and anyone who holds it may deposit it. A certified cheque names the payee; only that payee may deposit it, and the amount moves to the cheques clearing account at issue and is refunded if the cheque is cancelled or expires. ATMs offer "Write a cheque" when a printer is attached and print the cheque with the ATM printer. Staff can write both kinds at the cheque desk.
- Minting is removed. The Mint desk is now the cheque desk: it writes cheques and card disks and answers HelpDesk tickets. `POST /v1/staff/notes` returns 403 `minting_disabled`; paper bills come only from ATM cash withdrawals and cash advances, and are redeemed on the web as before.
- Card Desk disk writing is simpler: sign in, pick a card, and the disk is written in one step when a disk is in the drive. Replacing a lost card and writing the new disk stays one flow. The web Cards page "Write disk" now shows instructions for the Card Desk.
- ATM names and locations now show on the staff page. ATMs and Card Desks now send `POST /v1/device/sync` with name, location, version and self-test; the installer asks for a computer name and a location label.
- Staff can check for updates and update machines from the staff page. "Check for updates" marks computers whose version is behind the Core; "Update now" and "Update all" queue an update. At its next sync the computer downloads `manifest.lua` and its role files from the GitHub raw copy of `main`, checks the version matches the target, writes the files and restarts (`euc/lib/update.lua`). Sync now sends the computer name and returns `suspended` and `update`.
- Staff can suspend a single ATM or other computer and turn it back on. A suspended device gets 403 `device_suspended` on every route except `/v1/device/sync` (the client sends `X-EUC-Device`), and its screen shows that bank staff suspended it.
- New endpoints: `POST /v1/cheques` (member), `POST /v1/staff/devices/:id/suspend`, `POST /v1/staff/devices/:id/update` (`action: check|install`), `POST /v1/staff/devices/update-all`. Schema adds device columns `corporation_id`, `suspended`, `suspended_at`, `suspended_by`, `update_requested`, `update_version`, and cheque column `kind` (`personal` or `certified`; `payee_handle` may be empty for personal cheques).

Fixes
- Web Cheques: Deposit and Cancel buttons now work for outstanding cheques (they checked a status that was never set), and certified cheque refunds show the right text.
- Staff network suite shows each computer's name, location, version, Core status, corporation for POS units, suspended state and update state, with Update now, Suspend, Turn on again, Pair again and Revoke buttons.

## 12.4.0

Fixes
- In-game HTTP: every request failed with "The bank is not reachable" because the method name was passed where CC:Tweaked expects the binary flag. The client now uses the request options table (`url`, `body`, `headers`, `method`, `timeout`) with a fallback for older CC versions. HTTP error replies now show the bank message instead of a timeout. This fixes the ATM, Card Desk, Pocket POS, Mint desk, public dashboard and Branch board.

Features
- New shared in-game touch interface (`euc/lib/ui.lua`): tap buttons, on-screen keyboard for text and number keypad for amounts, PINs and codes, tap-to-scroll text, mouse wheel scrolling, and keyboard input with number hotkeys. A twisted cursor, button flash, waiting spinner and page timers give light motion.
- The screens adapt to the terminal size: full layout, compact layout, and a 1x1 mode where a tap selects the highlighted menu item (the highlight cycles), the keys type input, and a tap confirms.
- The in-game programs cannot be ended with Ctrl+T: they catch the terminate event and keep running. "Stop" menu items are removed; signing out returns to the start screen.
- Public dashboard and Branch board now show pages with tap or key advance and timed rotation; both keep running when the Core is unreachable and warn about old versions.
- Website Cards: "Show details" now replaces the dots on the card with the real card number and adds the CVV beside the expiry. The card hides again after 2 minutes and shows a countdown. Daily limit sliders snap in steps of $100, show readable values on the dark card, and the API refuses limits that are not a multiple of $100. Text contrast is higher on the public pages and in online banking.

## 12.3.0

Features
- ExpressPay: a member can turn ExpressPay on or off for each card under Cards in online banking (`POST /v1/cards/:id/express`). With ExpressPay on, a Pocket POS card disk payment of up to $50 needs no PIN, for up to 3 payments in a row. The 4th payment, any payment over $50, and card-number payments need the PIN. A payment with a correct PIN resets the row. A new disk, PIN change, unlock, card freeze or ExpressPay toggle also resets it.
- Pocket POS reads ExpressPay from `POST /v1/cards/lookup` and skips the PIN prompt when the payment qualifies. It shows how many ExpressPay payments are left in the row.
- Cards show ExpressPay state and the payments left in the row. Card views include `express_pay_enabled`, `express_pay_streak`, `express_pay_remaining`, `express_pay_max_cents` and `express_pay_max_consecutive`. Schema version 5 adds `cards.express_pay_enabled` and `cards.express_pay_streak`.
- New endpoint: `POST /v1/cards/:id/express` `{ enabled }`.

## 12.2.0

Features
- ATM: greet by Minecraft name; notice of the day; show checking, savings and credit balances, credit limit and next statement date; cash withdrawal from a debit card up to the card's daily ATM limit, paid in Emerald Notes; last 5 transactions per page with paging; send money to another member for a $1 fee; change the card PIN (first change free, then the PIN change fee); print a receipt on request. Every deposit of a cheque, note redemption and card use gives a short event on the member feed.
- Card security: 3 wrong PINs lock the card. The holder unlocks it under Cards in online banking with the card PIN and account password. The Card Desk and disk writing refuse frozen, cancelled and locked cards. Card Desk can replace a lost card and write the new disk in one step, with the card fee.
- Card limits: per-card daily spending and ATM withdrawal sliders up to $5,000 for debit cards. A value of 0 uses the account type limit. Cards show where and when the disk was last written (web, Card Desk, Mint desk, with the computer location label). The Emerald Card spending limit maximum is $5,000.
- Mint desk: shows and replies to HelpDesk tickets; shows the member's balance and account type before a note, cheque or card disk; notes the channel (game); shows the disk source and location.
- Pocket POS: shows today's sales and count; looks up the card and asks the cashier to confirm the holder name before payment; keeps a local `euc-pos-log.csv` and the same log is on the website (`GET /v1/pos/log.csv`). Declined payments notify the member.
- Public dashboard and new Branch board (`branch` role): chart of deposits and credit outstanding, opt-in corporation leaders board, notice of the day, and a warning when the Core is unreachable or old. The Branch board rotates 3 pages.
- Live activity: the member feed (`GET /v1/events`) updates on the page without a reload; game computers refresh on web changes at their menus without extra network load.
- Staff console: bank computer network suite with location, version, self-test results, "Pair again" (new device key at the next sync) and revoke; open alerts with one-click Freeze account and Freeze card; notice of the day form; message one computer or all computers of a type; activity log with game and web filter.
- Devices: `POST /v1/device/sync` sends location, app version and a self-test. A failed self-test or an odd in-game event (PIN lock, big cash advance, note surge) raises an alert. Staff can freeze a card from an alert.
- Business: corporations opt in to the public leaders board from the Business Overview.
- New endpoints: `GET /v1/public/board`, `POST /v1/cards/lookup`, `POST /v1/cards/:id/limits|unlock|replace-disk`, `POST /v1/atm/withdraw`, `POST /v1/atm/pin`, `GET /v1/pos/log.csv`, `GET /v1/events`, `GET /v1/accounts/:id/game-activity`, `POST /v1/corporations/:id/leaderboard`, `POST /v1/device/sync`, `GET /v1/device/tickets`, `POST /v1/device/tickets/:id/messages`, `GET /v1/device/pos/summary`, `GET /v1/staff/network`, `POST /v1/staff/devices/:id/rekey`, `POST /v1/staff/alerts/:id/resolve`, `GET|POST /v1/staff/notice`, `POST /v1/staff/messages`, `POST /v1/staff/cards/:id/freeze`, `GET /v1/staff/audit/activity`. Schema version 4 adds `events` and `alerts`, card PIN lock and limit columns, device location, version, self-test and rekey columns, and `corporations.public_leaderboard`.
- In-game Lua: new `branch` role; `lib/sync.lua` (self-test, device sync, staff message popup and notice); ATM, Card Desk, Pocket POS, Mint desk and public dashboard rewritten for the features above. The installer asks for a location label and pairs every role that has a device key.

## 12.1.0

Features
- Business banking now lives inside the online banking dashboard at `/app#business`. `/business` redirects there, and the separate business page is gone. The section has a company list, Start a corporation, Invoices to pay, and a workspace with tabs: Overview, Money, Invoices, Payroll, Cards and Officers.
- Business charts: treasury money in and out by month, where the treasury money went, recent treasury activity with receipt PDFs, monthly statements with PDF and CSV links, and a CSV export of all activity.
- Business extras: invoice PDF downloads, overdue invoice status, and payroll run history with the transaction reference.
- Member charts: new Account insights card on Accounts with a balance trend line, money in and out bars and a spending donut. Account picker, CSV activity download, and a credit limit meter on each credit account. Statements also offer the CSV download.
- Branded colour PDFs: statements, receipts and the new invoice PDF (`GET /v1/invoices/:id/pdf`) now use the EUC green and gold header, logo mark, coloured summary tiles, striped tables and a footer.
- New API: `GET /v1/accounts/:id/insights`, `GET /v1/accounts/:id/history.csv`, `GET /v1/corporations/:id/overview`, `GET /v1/invoices/:id/pdf`. Corporation officers can now read the history and insights of the treasury account.
- Website motion: cards, tiles and boxes fade and rise in while scrolling; buttons have a gloss shine on hover; cards, tiles, boxes and accounts lift on hover; the header drifts slowly; page heads have a sheen; live stats count up; tabs and sections animate. All motion stops when the user asks for reduced motion.
- Readability: larger base font, more line height, larger table and form text, darker muted text, larger inputs and buttons, and a wider content area.

Fixes
- PDF text no longer loses letters. A bad text filter replaced many normal letters and symbols with `?` in statements, receipts and invoices. The filter now keeps all printable ASCII and Latin-1 text.

## 12.0.0

Account types, cards on disks, credit requests, Credit Plus, cash advances, PDFs, new dashboard and HelpDesk
- Account types replace tiers. Freedom Checking (standard) with optional Freedom Savings, Freedom Plus with optional Freedom Savings, Century Checking with optional Century Savings, and Business for corporations. New members open with Freedom Checking only and add savings from Accounts. Members request a change under Account types; staff approve or decline it, or set the type directly. Existing members are mapped: Member to Freedom, Preferred to Freedom Plus, Private to Century. Account and savings names follow the type.
- Rates and fees: Freedom Checking 0.36% APR and Freedom Savings 6.00%, Freedom Plus the same with the Plus name, Century Checking 0.91% and Century Savings 11.30%. Monthly checking fees $2.99, $9.99 and $49.99; savings monthly fee $1.99 except Century Savings (free). Monthly fees come from the accounts on day 1. Credit APR 18.99% for both credit products. Card fee $15 each time a card is made or replaced (Credit Plus replacement free). Credit late fee $15. Cash advance fee 5%, minimum $10, interest from that day. Rush cheque and returned payment fees stay $0. The automatic tier review is removed.
- Cards are floppy disks: green for the Emerald Card (debit), blue for the Credit Card, gold for Credit Plus. A card disk holds a random card key (`POST /v1/cards/:id/disk`, staff at `/v1/staff/cards/:id/disk`); writing a new disk stops the old disk. The card PIN is needed for every use. The Cards page keeps the full number, expiry and CVV.
- ATM: debit disk sign-in only for members (credit disks fail with `not_a_debit_card`). Credit and Credit Plus disks offer a cash advance (`POST /v1/atm/cash-advance`) that adds the fee to the credit balance and prints Emerald Notes in the note values. The printer must be present. The ATM no longer signs in with handle and password.
- Credit: members send a request (`POST /v1/credit/apply`) for the Emerald Credit Card (up to $5,000) or Credit Plus (up to $50,000, Freedom Plus and Century Checking only). Staff approve at the requested limit or offer a lower limit the member accepts or declines. A member can hold both credit lines. Credit Plus costs $29.99 a month from checking, has priority HelpDesk, no daily cash advance limit and free card replacement. New tables: `credit_applications`, `account_type_applications`, `support_tickets`, `support_messages`. Schema version 3.
- Cheques are paper items written and printed by staff at the mint desk only; members deposit or cancel them on the website.
- Customer site: one dashboard at `/app` with a side menu: Accounts, Transfers, Cards, Credit, Cheques, Statements, HelpDesk, Settings. Transfers use a four-step wizard (From, To, Amount and memo, Review) for own accounts, member handles or account numbers, with a receipt PDF link. `/cards` and `/services` redirect here.
- PDFs: dependency-free PDF writer in `core/src/pdf.ts`. Monthly statements download as PDF and CSV; every account entry has a receipt PDF (`GET /v1/statements/:id.pdf`, `GET /v1/entries/:id/receipt.pdf`).
- HelpDesk replaces Support on the public site (`/helpdesk`, `/help` redirects). Members send tickets and read replies under HelpDesk in online banking; staff answer in the staff console. Tickets from Credit Plus members are marked priority.
- Staff console: account type table, account type requests, credit applications (approve, lower-limit offer, decline), HelpDesk tickets (reply, send and close, close), member cards with Write card disk, and card disk writing.
- In-game Lua: new `carddesk` role (member sign-in, write `disk/euc.card` on a floppy disk); ATM rewritten for debit disk sign-in and credit cash advances with a printer; Pocket POS reads the card disk (card number fallback); Mint desk writes card disks; public dashboard shows account types. New `lib/disk.lua`. Installer offers the Card Desk role.
- In-game client fixes: `lib/http.lua` now sends the request with `http.request(url, body, headers, method)` and waits for the `http_success` or `http_error` event with a 20 second timeout. This fixes the start error `lib/http.lua:34: attempt to index local 'res' (a boolean value)`. The installer uses the same transport. The printer check now catches missing paper before a cash advance and reports a failed page. Members approve a Pocket POS pairing code under Settings in online banking.
- Docs: README, Core README, CHANGELOG, `docs/PROTOCOL.md` and `docs/UI.md` updated for version 12.0.0.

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
