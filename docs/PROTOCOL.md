# Protocol

The in-game client and the web pages use the Core's HTTP JSON API. There is no custom Minecraft network protocol in version 11. All requests go to the Core URL (for example `https://bank.example.com`).

## Format

- Request body and reply are JSON. Amounts are whole cents (`amount_cents`).
- Success: `{ "ok": true, ... }`. Failure: `{ "ok": false, "code": "insufficient_funds", "error": "Insufficient funds" }` with an HTTP status.
- Auth header: `Authorization: Bearer <token>` for a member session, staff session or device key. The web also accepts the `euc_session` cookie.
- Idempotency: `Idempotency-Key` header or `idempotency_key` in the body (8 to 100 characters) on money-moving writes. A retry returns `replayed: true` and the first result.

## Endpoints

Public
- `GET /health`
- `GET /v1/tiers`
- `GET /v1/public/stats` — members, accounts, deposits, notes outstanding, credit outstanding, tiers, and `rates` (savings and checking base APR in bps, transfer fee in bps, note values in cents). The public web pages read this to show the live schedule.
- `POST /v1/members/register` — handle, password, optional email and Minecraft name
- `POST /v1/auth/login` — members
- `POST /v1/staff/login` — staff with TOTP code
- `POST /v1/cards/signin` — card number and PIN; returns a member session

Pairing
- `POST /v1/pair/start` `{ kind, label }` → `{ device_id, claim_token, code, expires_at }`. Kinds: `pocket` for a Pocket POS (approved by a member), and `mint`, `atm`, `branch`, `kiosk`, `viewer`, `scoreboard` for bank computers (approved by staff). The installer sends `mint` for the Mint desk and `pocket` for Pocket POS.
- `POST /v1/pair/approve` `{ code }` — a signed-in member (pocket devices) or staff (bank computers)
- `POST /v1/pair/claim` `{ device_id, claim_token }` → `{ status: "pending" }` or `{ status: "active", device_key }`
- `GET /v1/device/me` — device key

Member (session)
- `GET /v1/me` — member, tier, accounts
- `GET /v1/accounts/:id/history?limit=`
- `POST /v1/transfers` — `from_account`, `to_account` or `to_handle`, `amount_cents`, `memo`. Transfers from a member's own account count toward the tier limit per UTC day (`transfer_limit_day_cents`). A transfer over the limit fails with `transfer_limit`.
- `POST /v1/me/totp/enroll`, `POST /v1/me/totp/activate`
- Cards: `GET /v1/cards`, `POST /v1/cards` (debit card: `account_id`, `pin`, `label`), `GET /v1/cards/:id` (full number, CVV, expiry), `POST /v1/cards/:id/pin|freeze|cancel|pay`
- Credit: `GET /v1/credit`, `POST /v1/credit/open` (also makes the first card), `POST /v1/credit/cards`, `POST /v1/credit/pay`
- Cheques: `GET /v1/cheques`, `POST /v1/cheques`, `POST /v1/cheques/:id/deposit`, `POST /v1/cheques/:id/cancel`
- Notes: `POST /v1/notes/redeem` — `serial`, `code`, `account_id`
- Statements: `GET /v1/accounts/:id/statements`, `GET /v1/statements/:id`, `GET /v1/statements/:id.csv`
- Notifications: `GET /v1/notifications`, `POST /v1/notifications/:id/read`, `POST /v1/notifications/read-all`
- Standing payments: `GET /v1/recurring`, `POST /v1/recurring`, `POST /v1/recurring/:id/cancel`
- Corporations: `GET /v1/corporations`, `POST /v1/corporations`, `GET /v1/corporations/:id`, `POST /v1/corporations/:id/officers`, `DELETE /v1/corporations/:id/officers/:memberId`, `POST /v1/corporations/:id/transfers`, `POST /v1/corporations/:id/cards`, `GET|POST /v1/corporations/:id/invoices`, `POST /v1/corporations/:id/invoices/:invoiceId/void`, `POST /v1/corporations/:id/payroll`
- Invoices: `GET /v1/invoices`, `POST /v1/invoices/:id/pay`

Devices (device key)
- `POST /v1/pos/pay` — `card_number`, `pin`, `amount_cents`, `memo`; pays the pocket owner's checking account

Staff (session; role in brackets)
- `GET /v1/staff/members?q=`, `GET /v1/staff/members/:id`
- `POST /v1/staff/members/:id/tier` [manager, admin]
- `POST /v1/staff/issue` [teller, manager, admin]
- `POST /v1/staff/accounts/:id/status` [teller, manager, admin]
- `GET /v1/staff/audit`, `GET /v1/staff/ledger/verify` [auditor, manager, admin]
- `PUT /v1/staff/tiers/:id` [manager, admin]
- `GET /v1/staff/devices`, `POST /v1/staff/devices/:id/revoke` [manager, admin]
- `GET|POST /v1/staff/notes` — issue an Emerald Note for a member handle; list notes with `denominations` [write: teller, manager, admin; read: also auditor]
- `GET|POST /v1/staff/cheques` — write a cheque for a member handle; list cheques [same roles]

## Common error codes

`invalid`, `unauthorized`, `forbidden`, `not_found` variants, `insufficient_funds`, `account_frozen`, `transfer_limit`, `conflict`, `card_limit`, `card_frozen`, `card_cancelled`, `invalid_credentials`, `credit_limit`, `overpayment`, `note_forged`, `note_spent`, `cheque_spent`, `cheque_expired`, `invoice_closed`, `corp_not_found`, `last_director`, `totp_required`, `code_invalid`, `code_expired`, `rate_limited`.
