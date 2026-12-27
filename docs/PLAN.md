# Emerald Union of Credit: agreed plan

Agreed with the owner on 2026-12-27.

## Decisions

- The bank's records live outside Minecraft, in the hosted EUC Core (Node.js, TypeScript, PostgreSQL). The web works 24/7. One in-game Branch computer links ATMs, POS, kiosks, the mint and dashboards to the Core.
- Full rename in version 11: command `euc`, data folder `/.euc`, Emerald Notes, EUC Treasury, release 11.0.0. A migration tool imports version 10 and keeps PINs and notes valid.
- Physical items stay printed pages, not floppy disks. Bills are printed notes. Cheques are printed pages that the payee deposits.
- First extra features: notifications (email or phone), statements and CSV export, invoices and payroll for corporations, credit score and credit builder.
- Customers are members. Tiers: Member, Preferred, Private, Business.

## Tiers

Amounts are in cents. Tiers are stored in the database and can be changed by staff.

| Tier | Monthly fee | Savings bonus | Transfer limit per day | Debit limit per day | Credit limit | Credit APR | Auto from deposits |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Member | $0 | +0.00% | $10,000 | $2,000 | $500 | 22.99% | $0 |
| Preferred | $5 | +2.00% | $100,000 | $20,000 | $5,000 | 18.99% | $10,000 |
| Private | $25 | +4.00% | $10,000,000 | $100,000 | $50,000 | 14.99% | $100,000 |
| Business | $15 | +1.00% | $1,000,000 | $200,000 | $25,000 | 17.99% | staff only |

Base rates: savings 24.00% a year, checking 3.60% a year. Interest posts once a day. Transfer fee: 0 by default.

## Phases

1. Core: schema for every product, double-entry money posting, hash-chained ledger, members and staff sign-in with two-step codes, device pairing, daily interest and tier jobs, HTTP API, tests.
2. Web app and first deploy: member site, staff console, public rates page, HTTPS, backups, monitoring. Test 24/7 with the world stopped.
3. In-game cutover: Branch role, new pairing, clients on the Core, version 10 import with an audit before the switch.
4. Tiers, debit cards, credit cards, statements, card payments at POS, ATM and web.
5. Corporations, Emerald Notes and cheques, invoices, payroll, notifications, credit score.
6. Full rename, docs, installer, manifest, release 11.0.0.

## Money rules

Every balance change is a balanced posting of two or more entries that sum to zero. Entries live in `ledger_entries`. Each posting is one row in `ledger_tx`, chained by hash to the one before it. Account balances are kept in `accounts.balance_cents` and must equal the sum of their entries. Customer accounts cannot go below zero. A frozen account can receive money but cannot send it. A repeated request with the same idempotency key returns the first result and never posts twice.
