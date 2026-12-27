import type { Db, Queryable } from "./db.js";
import { fail, formatMoney, isCents, newId } from "./util.js";
import { transfer, type AccountRow } from "./bank.js";

interface RecurringRow {
  id: string;
  member_id: string;
  from_account_id: string;
  to_account_id: string;
  amount_cents: string;
  memo: string;
  interval_sec: number;
  next_run_at: string;
  remaining: number;
  active: boolean;
  created_at: string;
}

export function recurringView(row: RecurringRow) {
  const cents = Number(row.amount_cents);
  return {
    id: row.id,
    from_account_id: row.from_account_id,
    to_account_id: row.to_account_id,
    amount_cents: cents,
    amount: formatMoney(cents),
    memo: row.memo,
    interval_sec: Number(row.interval_sec),
    next_run_at: row.next_run_at,
    remaining: Number(row.remaining),
    active: Boolean(row.active),
    created_at: row.created_at,
  };
}

export async function createRecurring(
  db: Db,
  input: { memberId: string; fromAccount?: unknown; toAccount?: unknown; toHandle?: unknown; amountCents?: unknown; intervalSec?: unknown; remaining?: unknown; memo?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const interval = Number(input.intervalSec);
  if (!Number.isSafeInteger(interval) || interval < 3600 || interval > 30 * 86400) fail("invalid", "Interval must be 1 hour to 30 days");
  const remaining = Number(input.remaining);
  if (!Number.isSafeInteger(remaining) || remaining < 1 || remaining > 365) fail("invalid", "Remaining payments must be 1 to 365");
  const memo = String(input.memo ?? "").trim().slice(0, 140);
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const from = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? "")])).rows[0];
    if (!from || from.kind === "gl") fail("account_not_found", "Source account not found", 404);
    if (from.member_id !== input.memberId) fail("forbidden", "That account is not yours", 403);
    if (from.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    let target: AccountRow | undefined;
    if (input.toAccount) {
      target = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.toAccount)])).rows[0];
    } else if (input.toHandle) {
      const handle = String(input.toHandle).trim().replace(/^@/, "").toLowerCase();
      target = (
        await q.query<AccountRow>(
          "SELECT a.* FROM accounts a JOIN members m ON m.id = a.member_id WHERE m.handle = $1 AND m.status <> 'closed' AND a.kind = 'checking' AND a.status <> 'closed' ORDER BY a.opened_at, a.id LIMIT 1",
          [handle],
        )
      ).rows[0];
    }
    if (!target || target.kind === "gl" || target.status === "closed") fail("payee_not_found", "No open destination account found", 404);
    if (target.id === from.id) fail("same_account", "Pick a different destination account");
    const id = newId("REC", 4);
    const nextRun = new Date(now.getTime() + interval * 1000);
    const rows = await q.query<RecurringRow>(
      "INSERT INTO recurring (id, member_id, from_account_id, to_account_id, amount_cents, memo, interval_sec, next_run_at, remaining, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *",
      [id, input.memberId, from.id, target.id, amount, memo, interval, nextRun, remaining, now],
    );
    return recurringView(rows.rows[0]);
  });
}

export async function listRecurring(q: Queryable, memberId: string) {
  const rows = await q.query<RecurringRow>("SELECT * FROM recurring WHERE member_id = $1 AND active = true ORDER BY next_run_at ASC", [memberId]);
  return rows.rows.map(recurringView);
}

export async function cancelRecurring(db: Db, input: { memberId: string; id: string }) {
  const rows = await db.query<{ id: string }>("SELECT r.id FROM recurring r JOIN accounts a ON a.id = r.from_account_id WHERE r.id = $1 AND (r.member_id = $2 OR a.member_id = $2)", [input.id, input.memberId]);
  if (!rows.rows[0]) fail("recurring_not_found", "Recurring payment not found", 404);
  await db.query("UPDATE recurring SET active = false WHERE id = $1", [input.id]);
  return { id: input.id, active: false };
}

export async function runRecurring(db: Db, now = new Date()) {
  const rows = await db.query<RecurringRow>("SELECT * FROM recurring WHERE active = true AND remaining > 0 AND next_run_at <= $1 ORDER BY next_run_at ASC LIMIT 50", [now]);
  let paid = 0;
  let skipped = 0;
  for (const r of rows.rows) {
    let done = false;
    try {
      await transfer(db, {
        memberId: r.member_id,
        fromAccount: r.from_account_id,
        toAccount: r.to_account_id,
        amountCents: Number(r.amount_cents),
        memo: r.memo,
        idempotencyKey: `recurring:${r.id}:${new Date(r.next_run_at).getTime()}`,
      });
      paid++;
      done = true;
    } catch (err) {
      skipped++;
    }
    const remaining = Math.max(0, r.remaining - (done ? 1 : 0));
    const next = new Date(new Date(r.next_run_at).getTime() + r.interval_sec * 1000);
    await db.query("UPDATE recurring SET remaining = $2, next_run_at = $3, active = $4 WHERE id = $1", [r.id, remaining, next, remaining > 0]);
  }
  return { processed: rows.rows.length, paid, skipped };
}
