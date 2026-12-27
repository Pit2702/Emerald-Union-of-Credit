import type { Db, Queryable } from "./db.js";
import { fail, formatMoney, isCents, newId } from "./util.js";
import { post, GL } from "./ledger.js";
import { getTier } from "./tiers.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";
import { issueCreditCard, cardView, type CardRow } from "./cards.js";
import type { Config } from "./config.js";

export interface CreditAccountRow {
  id: string;
  member_id: string | null;
  corporation_id: string | null;
  credit_limit_cents: string;
  apr_bps: number;
  statement_day: number;
  balance_cents: string;
  status: string;
  opened_at: string;
}

export interface CreditStatementRow {
  id: string;
  credit_account_id: string;
  period_start: string;
  period_end: string;
  statement_balance_cents: string;
  minimum_due_cents: string;
  due_at: string;
  paid_cents: string;
  interest_charged_cents: string;
  scored_at: string | null;
  created_at: string;
}

export function creditView(row: CreditAccountRow) {
  const limit = Number(row.credit_limit_cents);
  const balance = Number(row.balance_cents);
  return {
    id: row.id,
    credit_limit_cents: limit,
    credit_limit: formatMoney(limit),
    balance_cents: balance,
    balance: formatMoney(balance),
    available_cents: limit - balance,
    available: formatMoney(limit - balance),
    apr_bps: row.apr_bps,
    statement_day: row.statement_day,
    status: row.status,
    opened_at: row.opened_at,
  };
}

export function creditStatementView(row: CreditStatementRow, now = new Date(), latest = true) {
  const balance = Number(row.statement_balance_cents);
  const paid = Number(row.paid_cents);
  const due = new Date(row.due_at);
  const status = paid >= balance ? "paid" : !latest ? "carried" : due.getTime() < now.getTime() ? "overdue" : "open";
  return {
    id: row.id,
    credit_account_id: row.credit_account_id,
    period_start: row.period_start,
    period_end: row.period_end,
    statement_balance_cents: balance,
    statement_balance: formatMoney(balance),
    minimum_due_cents: Number(row.minimum_due_cents),
    minimum_due: formatMoney(Number(row.minimum_due_cents)),
    due_at: row.due_at,
    paid_cents: paid,
    paid: formatMoney(paid),
    remaining_cents: Math.max(0, balance - paid),
    remaining: formatMoney(Math.max(0, balance - paid)),
    interest_charged_cents: Number(row.interest_charged_cents),
    status,
    created_at: row.created_at,
  };
}

export async function adjustCreditScore(q: Queryable, memberId: string | null, delta: number): Promise<void> {
  if (!memberId || delta === 0) return;
  await q.query("UPDATE members SET credit_score = LEAST(850, GREATEST(300, credit_score + $2)) WHERE id = $1", [memberId, delta]);
}

export async function openCreditAccount(db: Db, input: { memberId: string; statementDay?: number }) {
  return db.tx(async (q) => {
    const existing = await q.query("SELECT 1 FROM credit_accounts WHERE member_id = $1 AND status = 'active'", [input.memberId]);
    if (existing.rows[0]) fail("credit_exists", "You already have a credit account", 409);
    const member = await q.query<{ tier: string }>("SELECT COALESCE(tier_override, tier_id) AS tier FROM members WHERE id = $1", [input.memberId]);
    if (!member.rows[0]) fail("member_not_found", "Member not found", 404);
    const tier = await getTier(q, member.rows[0].tier);
    if (!tier) fail("tier_not_found", "Tier not found", 404);
    const day = Math.min(28, Math.max(1, input.statementDay ?? 1));
    const id = newId("CRA", 4);
    const rows = await q.query<CreditAccountRow>(
      "INSERT INTO credit_accounts (id, member_id, credit_limit_cents, apr_bps, statement_day) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [id, input.memberId, tier.credit_limit_cents, tier.credit_apr_bps, day],
    );
    return creditView(rows.rows[0]);
  });
}

export async function openCreditWithCard(db: Db, config: Config, input: { memberId: string; pin?: unknown; label?: unknown; statementDay?: number }) {
  if (!/^\d{4}$/.test(String(input.pin ?? ""))) fail("invalid", "PIN must be 4 digits");
  const credit = await openCreditAccount(db, { memberId: input.memberId, statementDay: input.statementDay });
  const card = await issueCreditCard(db, config, { memberId: input.memberId, creditAccountId: credit.id, pin: input.pin, label: input.label });
  return { credit, card };
}

export async function listCredit(q: Queryable, memberId: string) {
  const accounts = await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE member_id = $1 ORDER BY opened_at DESC", [memberId]);
  const ids = accounts.rows.map((a) => a.id);
  let statements: CreditStatementRow[] = [];
  if (ids.length > 0) {
    const rows = await q.query<CreditStatementRow>("SELECT id, credit_account_id, period_start::text AS period_start, period_end::text AS period_end, statement_balance_cents, minimum_due_cents, due_at, paid_cents, interest_charged_cents, scored_at, created_at FROM credit_statements WHERE credit_account_id = ANY($1::text[]) ORDER BY period_start DESC, id DESC", [ids]);
    statements = rows.rows;
  }
  const cards = await q.query<CardRow>("SELECT * FROM cards WHERE member_id = $1 AND kind = 'credit' ORDER BY created_at DESC", [memberId]);
  const member = await q.query<{ credit_score: number }>("SELECT credit_score FROM members WHERE id = $1", [memberId]);
  const latestByAccount = new Map<string, string>();
  for (const s of statements) if (!latestByAccount.has(s.credit_account_id)) latestByAccount.set(s.credit_account_id, s.id);
  return {
    accounts: accounts.rows.map(creditView),
    statements: statements.map((s) => creditStatementView(s, new Date(), latestByAccount.get(s.credit_account_id) === s.id)),
    cards: cards.rows.map(cardView),
    credit_score: member.rows[0] ? Number(member.rows[0].credit_score) : null,
  };
}

export async function payCredit(
  db: Db,
  input: { memberId: string; creditAccountId?: unknown; fromAccount?: unknown; amountCents?: unknown; idempotencyKey?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const key = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 ? `creditpay:${input.memberId}:${input.idempotencyKey}` : null;
  return db.tx(async (q) => {
    const creditRows = await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1 FOR UPDATE", [String(input.creditAccountId ?? "")]);
    const credit = creditRows.rows[0];
    if (!credit || credit.member_id !== input.memberId) fail("account_not_found", "Credit account not found", 404);
    if (credit.status !== "active") fail("account_frozen", "This credit account is not active", 403);
    const owed = Number(credit.balance_cents);
    if (amount > owed) fail("overpayment", `You can pay at most ${formatMoney(owed)}`, 409);
    const sourceRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? "")]);
    const source = sourceRows.rows[0];
    if (!source || source.kind === "gl") fail("account_not_found", "Source account not found", 404);
    if (source.member_id !== input.memberId) fail("forbidden", "That account is not yours", 403);
    if (source.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    if (Number(source.balance_cents) < amount) fail("insufficient_funds", "Insufficient funds");

    const res = await post(q, {
      kind: "credit_payment",
      memo: "Credit card payment",
      legs: [{ account: source.id, amount: -amount }, { account: GL.creditReceivable, amount }],
      idempotencyKey: key,
      actor: { type: "member", id: input.memberId },
      now: input.now,
    });
    if (!res.replayed) {
      await q.query("UPDATE credit_accounts SET balance_cents = balance_cents - $2 WHERE id = $1", [credit.id, amount]);
      let remaining = amount;
      const statements = await q.query<{ id: string; statement_balance_cents: string; paid_cents: string }>(
        "SELECT id, statement_balance_cents, paid_cents FROM credit_statements WHERE credit_account_id = $1 AND paid_cents < statement_balance_cents ORDER BY period_start DESC",
        [credit.id],
      );
      for (const st of statements.rows) {
        if (remaining <= 0) break;
        const left = Number(st.statement_balance_cents) - Number(st.paid_cents);
        const apply = Math.min(left, remaining);
        await q.query("UPDATE credit_statements SET paid_cents = paid_cents + $2 WHERE id = $1", [st.id, apply]);
        remaining -= apply;
      }
      await notify(q, input.memberId, "credit_payment", "Credit card payment received", `We received ${formatMoney(amount)} toward your credit card.`);
    }
    const afterCredit = (await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1", [credit.id])).rows[0];
    const afterSource = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [source.id])).rows[0];
    return { tx_id: res.txId, seq: res.seq, replayed: res.replayed, amount_cents: amount, amount: formatMoney(amount), credit: creditView(afterCredit), from: accountView(afterSource) };
  });
}

export async function runCreditStatements(db: Db, now = new Date()) {
  const day = now.getUTCDate();
  const periodStart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const periodEnd = now.toISOString().slice(0, 10);
  const dueAt = new Date(now.getTime() + 21 * 86400 * 1000);
  const summary = { date: periodEnd, statements: 0, interest_cents: 0, score_changes: 0 };

  const accounts = await db.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE status = 'active' AND statement_day = $1", [day]);
  for (const account of accounts.rows) {
    await db.tx(async (q) => {
      const locked = (await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1 FOR UPDATE", [account.id])).rows[0];
      if (!locked || locked.status !== "active") return;
      const memberId = locked.member_id;
      let balance = Number(locked.balance_cents);
      const previous = await q.query<CreditStatementRow>("SELECT id, credit_account_id, period_start::text AS period_start, period_end::text AS period_end, statement_balance_cents, minimum_due_cents, due_at, paid_cents, interest_charged_cents, scored_at, created_at FROM credit_statements WHERE credit_account_id = $1 ORDER BY period_start DESC LIMIT 1", [locked.id]);
      for (const st of previous.rows) {
        if (st.scored_at) continue;
        const statementBalance = Number(st.statement_balance_cents);
        const paid = Number(st.paid_cents);
        const due = new Date(st.due_at);
        if (paid >= statementBalance) {
          await adjustCreditScore(q, memberId, 10);
          await q.query("UPDATE credit_statements SET scored_at = $2 WHERE id = $1", [st.id, now]);
          summary.score_changes++;
          continue;
        }
        if (now.getTime() > due.getTime()) {
          const unpaid = statementBalance - paid;
          const interest = Math.floor((unpaid * Number(locked.apr_bps)) / 10000 / 12);
          if (interest > 0) {
            await post(q, {
              kind: "credit_interest",
              memo: `Interest on statement ${st.id}`,
              legs: [{ account: GL.creditReceivable, amount: -interest }, { account: GL.interestIncome, amount: interest }],
              idempotencyKey: `creditinterest:${st.id}`,
              actor: { type: "system", id: "credit" },
              now,
            });
            await q.query("UPDATE credit_accounts SET balance_cents = balance_cents + $2 WHERE id = $1", [locked.id, interest]);
            balance += interest;
            summary.interest_cents += interest;
          }
          await adjustCreditScore(q, memberId, -25);
          await q.query("UPDATE credit_statements SET interest_charged_cents = $2, scored_at = $3 WHERE id = $1", [st.id, interest, now]);
          summary.score_changes++;
        }
      }
      if (balance <= 0) return;
      const exists = await q.query("SELECT 1 FROM credit_statements WHERE credit_account_id = $1 AND period_start = $2", [locked.id, periodStart]);
      if (exists.rows[0]) return;
      const minimum = Math.min(balance, Math.max(1000, Math.floor(balance * 0.05)));
      const id = newId("CST", 4);
      await q.query(
        "INSERT INTO credit_statements (id, credit_account_id, period_start, period_end, statement_balance_cents, minimum_due_cents, due_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [id, locked.id, periodStart, periodEnd, balance, minimum, dueAt, now],
      );
      summary.statements++;
      await notify(q, memberId, "credit_statement", "Credit card statement is ready", `Statement balance ${formatMoney(balance)}. Minimum due ${formatMoney(minimum)} by ${dueAt.toISOString().slice(0, 10)}.`);
    });
  }
  return summary;
}
