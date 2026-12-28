# Protocol

The in-game client and the web pages use the Core's HTTP JSON API. There is no custom Minecraft network protocol in version 12. All requests go to the Core URL (for example `https://bank.example.com`).

## Format

- Request body and reply are JSON. Amounts are whole cents (`amount_cents`).
- Success: `{ "ok": true, ... }`. Failure: `{ "ok": false, "code": "insufficient_funds", "error": "Insufficient funds" }` with an HTTP status.
- Auth header: `Authorization: Bearer <token>` for a member session, staff session or device key. The web also accepts the `euc_session` cookie.
- Idempotency: `Idempotency-Key` header or `idempotency_key` in the body (8 to 100 characters) on money-moving writes. A retry returns `replayed: true` and the first result.
- Device header: a paired computer also sends `X-EUC-Device: <device key>` on every request (the Core also checks the bearer device key). A suspended device gets 403 `device_suspended` on all routes except `POST /v1/device/sync`.

## Endpoints

Public
- `GET /health` — name, version, ledger sequence and head hash
- `GET /v1/tiers`, `GET /v1/account-types` — account types (Freedom Checking, Freedom Plus, Century Checking, Business at $10.99 a month)
- `GET /v1/business-sectors` — the 10 business sectors (`id`, `name`) for corporation registration and display
- `GET /v1/public/stats` — members, accounts, deposits, bills outstanding, credit outstanding, `account_types` (also as `tiers`), and `rates` (freedom checking and savings APR in bps, transfer fee in bps, credit APR, credit card and Credit Plus caps, Credit Plus fee, card fee, cash advance fee and minimum, credit late fee, rush cheque and returned payment fees, bill values in cents)
- `POST /v1/members/register` — handle, password, optional email and Minecraft name. Opens a Freedom Checking account only.
- `POST /v1/auth/login` — members
- `POST /v1/staff/login` — staff with TOTP code
- `GET /v1/public/board` — public dashboard and Branch board data: `core_version`, `notice_of_day`, `stats`, `charts` (6 months of deposits and credit outstanding), `savings_apr_bps`, `account_types`, `rates`, `leaderboard` (opt-in corporations: name, sector, treasury balance). No auth.
- `POST /v1/cards/signin` — `card_key` (from a card disk) or `card_number`, and `pin`; debit cards only; returns a member session. A credit card disk fails with `not_a_debit_card`. 3 wrong PINs lock the card; later tries fail with `card_locked`.
- `POST /v1/atm/cash-advance` — `card_key`, `pin`, `amount_cents`, optional `idempotency_key`. Credit and Credit Plus disks only. Adds the amount and the cash advance fee to the credit balance and returns the printed Emerald bills. No session is made. A locked card fails with `card_locked`; a big cash advance raises a staff alert.
- `POST /v1/atm/withdraw` — `card_key`, `pin`, `amount_cents`, optional `idempotency_key`. Debit cards only. Pays Emerald bills and debits the checking account, up to the card's daily ATM limit (`card_limit`).
- `POST /v1/atm/pin` — `card_key`, `pin`, `new_pin`. Changes the card PIN. The first change is free; later changes charge the PIN change fee (`fee_cents`).
- `POST /v1/cards/lookup` — `card_key` or `card_number`; returns `holder` (handle, Minecraft name), card summary for POS confirmation, and `express` (`enabled`, `remaining`, `max_cents` 5000, `max_consecutive` 3). No PIN needed.
- `GET /v1/events?since=<id>` — member live feed. Returns `cursor` and `events` newer than `since`: card payments, withdrawals, transfers, bills, staff replies, alerts and staff broadcasts. Each event has `kind`, `title`, `body`, `source` (`game` or `web`), `created_at`.

Pairing
- `POST /v1/pair/start` `{ kind, label }` → `{ device_id, claim_token, code, expires_at }`. Kinds: `pocket` for a Pocket POS, `vending` for a vending machine, `mint`, `atm`, `branch`, `carddesk`, `kiosk`, `viewer`, `scoreboard` for bank computers.
- `POST /v1/pair/approve` `{ code, corporation_id? }` — staff for bank computers. For a `pocket` or `vending` device the caller is a signed-in member who must be a director or treasurer of the corporation in `corporation_id` (required). The device becomes a corporation POS or vending machine with `owner_type = "corporation"` and `owner_id = corporation_id`, and pays into that corporation Treasury Account. A member who is not an officer gets 403; an approval without `corporation_id` fails with 400.
- `POST /v1/pair/claim` `{ device_id, claim_token }` → `{ status: "pending" }` or `{ status: "active", device_key }`
- `GET /v1/device/me` — device key; returns device (with `corporation_id`, `corporation_name`, `suspended`, `update`), `core_version`, `notice_of_day`, `events` since the last sync, `rekeyed` and `device_key` when staff asked to pair again.
- `POST /v1/device/sync` — `{ since?, name?, location?, version?, self_test? }`. `self_test` is `{ ok, printer, drive, monitor, note }`. Saves name, location, version and self-test (a failed self-test raises a staff alert), returns `{ ok, cursor, events, notice_of_day, rekeyed, device_key?, label, name, location, suspended, update?, core_version }`. When `rekeyed` is true the client must save the new `device_key`. When staff queued an update, `update` is `{ version }`. The client downloads `manifest.lua` and its role files from the GitHub raw copy of `main` (or `cfg.updateBase`/`cfg.updateRef`), checks `manifest.version == update.version`, writes only the files for its role, saves `cfg.version` and restarts. The queued update clears when the reported `version` matches.

Member (session)
- `GET /v1/me` — member, tier (account type), accounts
- `POST /v1/accounts/savings` — open the savings account of the member's account type
- Account types: `GET /v1/account-type/requests`, `POST /v1/account-type/requests` `{ type_id }`, `POST /v1/account-type/requests/:id/withdraw`
- `GET /v1/accounts/:id/history?limit=&offset=` — entries include `id` for receipt links; returns `entries`, `limit`, `offset`
- `GET /v1/accounts/:id/game-activity` — in-game activity: ATM withdrawals, card payments and bill redemptions with 6-month `months` in and out, `recent` entries and `totals`
- `POST /v1/transfers` — `from_account`, `to_account` or `to_handle`, `amount_cents`, `memo`, optional `channel` (`web` default, `atm` adds the ATM transfer fee and returns `fee_cents`); returns `from_entry_id`. Transfers from a member's own account count toward the account type limit per UTC day (`transfer_limit_day_cents`). A transfer over the limit fails with `transfer_limit`.
- `POST /v1/me/totp/enroll`, `POST /v1/me/totp/activate`
- Cards: `GET /v1/cards`, `POST /v1/cards` (debit card: `account_id`, `pin`, `label`; charges the card fee from checking), `GET /v1/cards/:id` (full number, CVV, expiry), `POST /v1/cards/:id/pin|freeze|cancel|replace|disk|pay|limits|express|unlock|replace-disk`. `disk` accepts optional `source` and `label`, returns `{ card, card_key, color }` (green debit, blue credit, gold credit_plus) and replaces the old disk key; frozen, cancelled and locked cards are refused. `replace` charges the card fee from checking except for Credit Plus. `limits` takes `daily_limit_cents` and `atm_daily_limit_cents` (debit cards, 0 = account type limit, maximum 500000, values must be multiples of 10000 cents ($100)). `unlock` takes `pin` and `password` (account password) and clears the PIN lock. `replace-disk` takes `pin` and `label`: replaces a lost card (fee applies) and returns the new `card_key`. Card views include `pin_locked`, `pin_changes`, `atm_daily_limit_cents`, `disk_written_at`, `disk_written_by`, `disk_written_label`, `express_pay_enabled`, `express_pay_streak`, `express_pay_remaining` (3 minus the streak), `express_pay_max_cents` (5000) and `express_pay_max_consecutive` (3). `express` takes `enabled` (boolean) and resets the streak; it is refused for cancelled cards.
- Credit: `GET /v1/credit` (accounts, statements, cards, applications, credit_score), `POST /v1/credit/apply` `{ product: "credit"|"credit_plus", requested_limit_cents }`, `POST /v1/credit/applications/:id/accept|withdraw`, `POST /v1/credit/cards` `{ credit_account_id, pin, label }` (charges the card fee), `POST /v1/credit/pay` (returns `from_entry_id`)
- Term deposits: `GET /v1/deposits` (terms, minimum, certificate fee, early penalty percent, deposits), `POST /v1/deposits` `{ from_account, term_days, amount_cents }`, `POST /v1/deposits/:id/withdraw` (close early or pay out at maturity), `POST /v1/deposits/:id/certificate` (order a printed certificate; $5 fee), `GET /v1/deposits/:id/certificate.pdf` (after the certificate is ordered).
- Personal loans: `GET /v1/loans` (loans with schedules, pending cheque list, range and limits), `POST /v1/loans/quote` `{ amount_cents, term_months }`, `POST /v1/loans/apply` `{ amount_cents, term_months, purpose, payout_method: "checking"|"cheque" }` (returns `decision`: `approved`, `review`, `cheque_pending` or `declined`), `GET /v1/loans/cheque-pending`, `GET /v1/loans/:id`, `POST /v1/loans/:id/withdraw`, `POST /v1/loans/:id/payments` `{ from_account, amount_cents, idempotency_key }` (monthly, extra or exact full payoff), `POST /v1/loans/:id/print-cheque` (record and return the certified loan cheque; used by an ATM with a printer).
- Cheques: `GET /v1/cheques` (`issued`, `received`), `POST /v1/cheques` `{ account_id, kind: "personal"|"certified", payee_handle?, amount_cents, memo? }` (write a cheque; `personal` has no payee and anyone who holds it may deposit; `certified` needs `payee_handle`, only that payee may deposit, and the amount moves to the cheques clearing account at issue; cancel or expiry returns it), `POST /v1/cheques/:id/deposit`, `POST /v1/cheques/:id/cancel` (cancel an outstanding or expired cheque; a certified cheque is refunded). Cheque views include `kind` and a nullable `payee_handle`. `received` lists certified cheques payable to the member and all outstanding personal cheques. Cheques expire 180 days after they are written.
- Bills: `POST /v1/notes/redeem` — `serial`, `code`, `account_id`; redeems an Emerald bill issued by an ATM.
- Statements: `GET /v1/accounts/:id/statements`, `GET /v1/statements/:id`, `GET /v1/statements/:id.csv`, `GET /v1/statements/:id.pdf`, `GET /v1/entries/:id/receipt.pdf`
- Account history and charts: `GET /v1/accounts/:id/history?limit=50`, `GET /v1/accounts/:id/history.csv`, `GET /v1/accounts/:id/insights` (months in and out for 6 months, categories, totals). Members and corporation officers can read the accounts of their corporation.
- HelpDesk: `GET /v1/support/tickets`, `POST /v1/support/tickets` `{ subject, category, message }`, `GET /v1/support/tickets/:id`, `POST /v1/support/tickets/:id/messages` `{ message }`, `POST /v1/support/tickets/:id/close`. A ticket from a member who holds an active Credit Plus account is marked `priority: true`.
- Notifications: `GET /v1/notifications`, `POST /v1/notifications/:id/read`, `POST /v1/notifications/read-all`
- Standing payments: `GET /v1/recurring`, `POST /v1/recurring`, `POST /v1/recurring/:id/cancel`
- Corporations: `GET /v1/corporations`, `POST /v1/corporations` (`name`, required `sector` from `GET /v1/business-sectors`), `GET /v1/corporations/:id`, `GET /v1/corporations/:id/overview` (corporation, treasury insights, recent entries, invoice summary, payroll runs), `POST /v1/corporations/:id/officers`, `DELETE /v1/corporations/:id/officers/:memberId`, `POST /v1/corporations/:id/transfers`, `POST /v1/corporations/:id/cards`, `GET|POST /v1/corporations/:id/invoices`, `POST /v1/corporations/:id/invoices/:invoiceId/void`, `POST /v1/corporations/:id/payroll`. Corporation views include `sector` and `sector_name`.
- Vending machines (corporation officers; changes need director or treasurer): `GET /v1/corporations/:id/vending` (linked machines with products, recent sales), `POST /v1/corporations/:id/vending/:deviceId/products` `{ name, price_cents, stock }`, `POST /v1/corporations/:id/vending/products/:productId` `{ name?, price_cents?, stock?, active? }`, `DELETE /v1/corporations/:id/vending/products/:productId` (removes from sale).
- Invoices: `GET /v1/invoices`, `POST /v1/invoices/:id/pay`, `GET /v1/invoices/:id/pdf` (the customer or a corporation officer). Invoice views include `overdue`.
- POS log: `GET /v1/pos/log.csv` — CSV of card payments the corporation's Pocket POS took.
- Corporation leaders board: `POST /v1/corporations/:id/leaderboard` `{ is_public }` (officer).

Devices (device key)
- `POST /v1/pos/pay` — `card_key` or `card_number`, `pin`, `amount_cents`, `memo`, `idempotency_key`; pays the corporation Treasury Account of the device (or adds to the credit balance for credit cards). A POS owned by a member and not a corporation fails with `pos_not_business`. A decline notifies the card holder. With ExpressPay on, a disk payment of up to $50 (5000 cents) with an empty `pin` is allowed up to 3 payments in a row; the 4th needs the PIN. A payment with a correct PIN resets the streak. A new disk, PIN change, unlock, freeze or ExpressPay toggle also resets it. Other cards and payments over $50 need the PIN.
- `GET /v1/device/pos/summary` — today's sales (`today_cents`) and count for the corporation that owns the pocket POS
- `GET /v1/device/vending/catalog` (vending machine) — linked `corporation`, machine `device`, and `products` (`id`, `name`, `price_cents`, `price`, `stock`); fails with `vending_not_business` when the machine is not linked to an open corporation business account
- `POST /v1/vending/buy` (vending machine) — `product_id`, `card_key` or `card_number`, `pin`, optional `idempotency_key`. Takes the product price from the buyer's card (PIN, or ExpressPay for a disk payment up to $50) into the corporation Treasury Account, lowers stock by one, saves the sale and returns `product` (with the new stock) and `sale` (`pickup_code`, `item_name`, `amount_cents`, `tx_id`). Fails with `product_not_found` (404), `sold_out` (409) or `price_changed` (409).
- `GET /v1/device/tickets` (mint), `GET /v1/device/tickets/:id`, `POST /v1/device/tickets/:id/messages` `{ message, close }` (mint) — list and reply to HelpDesk tickets; a reply notifies the member

Staff (session; role in brackets)
- `GET /v1/staff/members?q=`, `GET /v1/staff/members/:id`
- `POST /v1/staff/members/:id/tier` [manager, admin] — set the member's account type directly
- `POST /v1/staff/issue` [teller, manager, admin]
- `POST /v1/staff/accounts/:id/status` [teller, manager, admin]
- `GET /v1/staff/audit`, `GET /v1/staff/ledger/verify` [auditor, manager, admin]
- `PUT /v1/staff/account-types/:id` (and `PUT /v1/staff/tiers/:id`) [manager, admin]
- `GET /v1/staff/account-type-requests?status=`, `POST /v1/staff/account-type-requests/:id/decide` `{ approve, note }` [write: teller, manager, admin]
- `GET /v1/staff/credit/applications?status=`, `POST /v1/staff/credit/applications/:id/decide` `{ action: "approve"|"decline", limit_cents, note }` [write: teller, manager, admin]. A lower `limit_cents` on approve sets the application to `offered` for the member to accept or decline.
- `GET /v1/staff/members/:id/cards`, `POST /v1/staff/cards/:id/disk` [teller, manager, admin] — write a card disk for a member
- `GET /v1/staff/support/tickets?status=`, `GET /v1/staff/support/tickets/:id`, `POST /v1/staff/support/tickets/:id/messages` `{ message, close }`, `POST /v1/staff/support/tickets/:id/close` [write: teller, manager, admin]
- `GET /v1/staff/network` — devices with `name`, `location`, `app_version`, `self_test`, `self_test_at`, `rekey_requested`, `corporation_name`, `suspended`, `update_requested`, `update_version`, open `alerts`, `notice_of_day`, `core_version` [staff]
- `POST /v1/staff/devices/:id/suspend` `{ suspended }` — suspend or turn on again; a suspended device is refused on every route except sync [manager, admin]
- `POST /v1/staff/devices/:id/update` `{ action: "check"|"install", version? }` — `check` queues an update when the device's version is older than `version` (default Core version); `install` queues it at once [manager, admin]
- `POST /v1/staff/devices/update-all` `{ version? }` — queue an update for every active device that is behind [manager, admin]
- `POST /v1/staff/devices/:id/rekey` — pair again: the device gets a new key at its next sync [manager, admin]
- `POST /v1/staff/devices/:id/revoke` [manager, admin]; `GET /v1/staff/devices` [staff]
- `POST /v1/staff/alerts/:id/resolve` [teller, manager, admin], `POST /v1/staff/cards/:id/freeze` `{ frozen }` [teller, manager, admin] (freeze or unfreeze any card, used from alerts)
- `GET|POST /v1/staff/notice` `{ text }` — notice of the day; clear with empty text [write: teller, manager, admin]
- `POST /v1/staff/messages` `{ message, device_id }` or `{ message, kind }` — queued message for one computer or all computers of a kind (`bank` = all bank computers, `atm`, `carddesk`, `mint`, `viewer`, `branch`, `pocket`, `vending`) [teller, manager, admin]
- `GET /v1/staff/audit/activity?source=game|web` — event log with source filter [staff]
- `GET /v1/staff/notes` — list Emerald bills with `denominations` [auditor, teller, manager, admin]. `POST /v1/staff/notes` is disabled: minting is removed and it returns 403 `minting_disabled`; bills come only from ATMs.
- `GET /v1/staff/deposits?status=active|closed` and `GET /v1/staff/deposits/:id/certificate.pdf` — list term deposits and print an ordered certificate [teller, manager, auditor, admin]
- `GET /v1/staff/loans?status=`, `GET /v1/staff/loans/:id` (loan, schedule, payments, credit score, accounts), `POST /v1/staff/loans/:id/decide` `{ action: "approve"|"decline", amount_cents?, note? }`, `POST /v1/staff/loans/:id/note` `{ note }`, `POST /v1/staff/loans/:id/payments` `{ from_account?, amount_cents }`, `POST /v1/staff/loans/:id/payment-plan` `{ payment_cents, note? }`, `POST /v1/staff/loans/:id/clear-default` `{ note? }` [write: teller, manager, admin; read: also auditor]
- `GET|POST /v1/staff/cheques` — write a cheque for a member handle (`account_id`, `kind` optional (`certified` default or `personal`), `payee_handle` needed for certified, `amount_cents`, `memo`); list cheques [same roles]

## Common error codes

`invalid`, `unauthorized`, `forbidden`, `loan_not_found`, `loan_closed`, `loan_limit`, `debt_limit`, `certificate_not_ready`, `certificate_exists`, `not_found` variants, `insufficient_funds`, `account_frozen`, `transfer_limit`, `conflict`, `card_limit`, `card_frozen`, `card_cancelled`, `card_locked`, `not_a_debit_card`, `not_a_credit_card`, `not_eligible`, `application_pending`, `invalid_credentials`, `credit_limit`, `overpayment`, `savings_exists`, `same_type`, `request_pending`, `ticket_closed`, `ticket_not_found`, `note_forged`, `note_spent`, `cheque_spent`, `cheque_expired`, `device_suspended`, `minting_disabled`, `pos_not_business`, `vending_not_business`, `product_not_found`, `sold_out`, `price_changed`, `invoice_closed`, `corp_not_found`, `last_director`, `totp_required`, `code_invalid`, `code_expired`, `rate_limited`.
