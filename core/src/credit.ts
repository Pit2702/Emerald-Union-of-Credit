import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { fail, formatMoney, isCents, newId } from "./util.js";
import { post, GL } from "./ledger.js";
import { getSetting } from "./tiers.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";
import { cardView, cardByKey, cardExpired, verifyCardPin, LOCKED_MESSAGE, CARD_KIND_NAMES, type CardRow } from "./cards.js";
import { noteDenominations, noteCode, noteSig } from "./notes.js";
import { addEvent, addAlert } from "./events.js";

export const CREDIT_PRODUCT_NAMES: Record<string, string> = { credit: "Credit Card", credit_plus: "Credit Plus" };

export interface CreditAccountRow {
  id: string;
  member_id: string | null;
  corporation_id: string | null;
  credit_limit_cents: string;
  apr_bps: number;
  statement_day: number;
  balance_cents: string;
  product: string;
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

export interface CreditApplicationRow {
  id: string;
  member_id: string;
  product: string;
  requested_limit_cents: string;
  approved_limit_cents: string | null;
  status: string;
  staff_note: string;
  decided_by: string | null;
  decided_at: string | null;
  accepted_at: string | null;
  created_at: string;
  handle?: string | null;
}

export function nextStatementDate(day: number, now = new Date()): string {
  const safeDay = Math.min(28, Math.max(1, day || 1));
  const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), safeDay));
  const next = thisMonth.getTime() > now.getTime() ? thisMonth : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, safeDay));
  return next.toISOString().slice(0, 10);
}

export function creditView(row: CreditAccountRow) {
  const limit = Number(row.credit_limit_cents);
  const balance = Number(row.balance_cents);
  const product = row.product === "credit_plus" ? "credit_plus" : "credit";
  return {
    id: row.id,
    product,
    product_name: CREDIT_PRODUCT_NAMES[product],
    credit_limit_cents: limit,
    credit_limit: formatMoney(limit),
    balance_cents: balance,
    balance: formatMoney(balance),
    available_cents: limit - balance,
    available: formatMoney(limit - balance),
    apr_bps: row.apr_bps,
    statement_day: row.statement_day,
    next_statement_date: nextStatementDate(row.statement_day),
    status: row.status,
    opened_at: row.opened_at,
  };
}

export function creditApplicationView(row: CreditApplicationRow) {
  const requested = Number(row.requested_limit_cents);
  const approved = row.approved_limit_cents === null ? null : Number(row.approved_limit_cents);
  return {
    id: row.id,
    member_id: row.member_id,
    handle: row.handle ?? null,
    product: row.product,
    product_name: CREDIT_PRODUCT_NAMES[row.product] ?? row.product,
    requested_limit_cents: requested,
    requested_limit: formatMoney(requested),
    approved_limit_cents: approved,
    approved_limit: approved === null ? null : formatMoney(approved),
    status: row.status,
    staff_note: row.staff_note,
    decided_at: row.decided_at,
    accepted_at: row.accepted_at,
    created_at: row.created_at,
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

async function createCreditAccount(q: Queryable, memberId: string, product: string, limit: number, statementDay: number): Promise<CreditAccountRow> {
  const apr = Number(await getSetting<number>(q, "credit_apr_bps", 1899));
  const day = Math.min(28, Math.max(1, statementDay || 1));
  const id = newId("CRL", 4);
  const rows = await q.query<CreditAccountRow>(
    "INSERT INTO credit_accounts (id, member_id, credit_limit_cents, apr_bps, statement_day, product) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    [id, memberId, limit, apr, day, product],
  );
  return rows.rows[0];
}

export async function applyCredit(db: Db, input: { memberId: string; product?: unknown; requestedLimitCents?: unknown }) {
  const product = String(input.product ?? "");
  if (product !== "credit" && product !== "credit_plus") fail("invalid", "Pick Credit Card or Credit Plus");
  const amount = input.requestedLimitCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Enter the credit limit you ask for");
  return db.tx(async (q) => {
    const member = await q.query<{ tier: string; status: string }>("SELECT COALESCE(tier_override, tier_id) AS tier, status FROM members WHERE id = $1", [input.memberId]);
    const m = member.rows[0];
    if (!m) fail("member_not_found", "Member not found", 404);
    if (m.status !== "active") fail("forbidden", "This membership is not active", 403);
    const blueCap = Number(await getSetting<number>(q, "credit_card_max_cents", 500000));
    const goldCap = Number(await getSetting<number>(q, "credit_plus_max_cents", 5000000));
    if (product === "credit_plus" && !["freedom_plus", "century"].includes(m.tier)) fail("not_eligible", "Credit Plus is open to Freedom Plus and Century Checking members", 403);
    const max = product === "credit_plus" ? goldCap : blueCap;
    if (amount > max) fail("invalid", `The most you can ask for is ${formatMoney(max)}`);
    const active = await q.query("SELECT 1 FROM credit_accounts WHERE member_id = $1 AND product = $2 AND status <> 'closed'", [input.memberId, product]);
    if (active.rows[0]) fail("credit_exists", `You already have a ${CREDIT_PRODUCT_NAMES[product]} account`, 409);
    const pending = await q.query("SELECT 1 FROM credit_applications WHERE member_id = $1 AND product = $2 AND status IN ('pending','offered')", [input.memberId, product]);
    if (pending.rows[0]) fail("application_pending", "You already have a request for this card type", 409);
    const id = newId("CAP", 4);
    const rows = await q.query<CreditApplicationRow>("INSERT INTO credit_applications (id, member_id, product, requested_limit_cents) VALUES ($1,$2,$3,$4) RETURNING *", [id, input.memberId, product, amount]);
    return creditApplicationView(rows.rows[0]);
  });
}

export async function listCreditApplications(q: Queryable, opts: { memberId?: string; status?: string | null; limit?: number } = {}) {
  const params: unknown[] = [opts.limit ?? 50];
  const where: string[] = [];
  if (opts.memberId) {
    params.push(opts.memberId);
    where.push(`a.member_id = $${params.length}`);
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`a.status = $${params.length}`);
  }
  const rows = await q.query<CreditApplicationRow>(
    `SELECT a.*, m.handle FROM credit_applications a JOIN members m ON m.id = a.member_id${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY a.created_at DESC LIMIT $1`,
    params,
  );
  return rows.rows.map(creditApplicationView);
}

export async function decideCreditApplication(
  db: Db,
  input: { id: string; action?: unknown; limitCents?: unknown; note?: unknown; staffId: string; statementDay?: number },
) {
  const action = String(input.action ?? "");
  if (action !== "approve" && action !== "decline") fail("invalid", "Pick approve or decline");
  return db.tx(async (q) => {
    const rows = await q.query<CreditApplicationRow>("SELECT * FROM credit_applications WHERE id = $1 FOR UPDATE", [input.id]);
    const app = rows.rows[0];
    if (!app) fail("application_not_found", "Request not found", 404);
    if (app.status !== "pending") fail("application_closed", "That request was already decided", 409);
    const note = String(input.note ?? "").trim().slice(0, 200);
    const name = CREDIT_PRODUCT_NAMES[app.product] ?? app.product;
    if (action === "decline") {
      await q.query("UPDATE credit_applications SET status = 'declined', staff_note = $2, decided_by = $3, decided_at = now() WHERE id = $1", [app.id, note, input.staffId]);
      await notify(q, app.member_id, "credit_application", `${name} request declined`, note || "Staff declined your request. You can apply again later.");
      return { id: app.id, status: "declined" };
    }
    const requested = Number(app.requested_limit_cents);
    const cap = Number(await getSetting<number>(q, app.product === "credit_plus" ? "credit_plus_max_cents" : "credit_card_max_cents", app.product === "credit_plus" ? 5000000 : 500000));
    let limit = requested;
    if (input.limitCents !== undefined && input.limitCents !== null) {
      const value = input.limitCents;
      if (!isCents(value) || value <= 0) fail("invalid", "Enter a valid credit limit");
      if (value > requested) fail("invalid", `You cannot approve more than the member asked for (${formatMoney(requested)})`);
      if (value > cap) fail("invalid", `The most this card can have is ${formatMoney(cap)}`);
      limit = value;
    }
    if (limit === requested) {
      await q.query("UPDATE credit_applications SET status = 'approved', approved_limit_cents = $2, staff_note = $3, decided_by = $4, decided_at = now(), accepted_at = now() WHERE id = $1", [app.id, limit, note, input.staffId]);
      const account = await createCreditAccount(q, app.member_id, app.product, limit, input.statementDay ?? 1);
      await notify(q, app.member_id, "credit_application", `${name} approved`, `Your ${name} is approved with a limit of ${formatMoney(limit)}. Open the Credit page to make your card.${note ? ` Note from staff: ${note}` : ""}`);
      return { id: app.id, status: "approved", credit: creditView(account) };
    }
    await q.query("UPDATE credit_applications SET status = 'offered', approved_limit_cents = $2, staff_note = $3, decided_by = $4, decided_at = now() WHERE id = $1", [app.id, limit, note, input.staffId]);
    await notify(q, app.member_id, "credit_application", "A lower limit is offered", `Staff can offer you ${formatMoney(limit)} instead of ${formatMoney(requested)}. Accept or decline it on the Credit page.${note ? ` Note from staff: ${note}` : ""}`);
    return { id: app.id, status: "offered", approved_limit_cents: limit, approved_limit: formatMoney(limit) };
  });
}

export async function acceptCreditOffer(db: Db, input: { memberId: string; id: string; statementDay?: number }) {
  return db.tx(async (q) => {
    const rows = await q.query<CreditApplicationRow>("SELECT * FROM credit_applications WHERE id = $1 AND member_id = $2 FOR UPDATE", [input.id, input.memberId]);
    const app = rows.rows[0];
    if (!app) fail("application_not_found", "Request not found", 404);
    if (app.status !== "offered" || app.approved_limit_cents === null) fail("application_closed", "There is no offer to accept", 409);
    const limit = Number(app.approved_limit_cents);
    const account = await createCreditAccount(q, app.member_id, app.product, limit, input.statementDay ?? 1);
    await q.query("UPDATE credit_applications SET status = 'approved', accepted_at = now() WHERE id = $1", [app.id]);
    const name = CREDIT_PRODUCT_NAMES[app.product] ?? app.product;
    await notify(q, app.member_id, "credit_application", `${name} approved`, `You accepted the offer. Your ${name} has a limit of ${formatMoney(limit)}.`);
    return { id: app.id, status: "approved", credit: creditView(account) };
  });
}

export async function withdrawCreditApplication(db: Db, input: { memberId: string; id: string }) {
  const res = await db.query("UPDATE credit_applications SET status = 'withdrawn', decided_at = now() WHERE id = $1 AND member_id = $2 AND status IN ('pending','offered')", [input.id, input.memberId]);
  if (res.rowCount === 0) fail("application_not_found", "Request not found", 404);
  return { id: input.id, status: "withdrawn" };
}

export async function listCredit(q: Queryable, memberId: string) {
  const accounts = await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE member_id = $1 ORDER BY opened_at DESC", [memberId]);
  const ids = accounts.rows.map((a) => a.id);
  let statements: CreditStatementRow[] = [];
  if (ids.length > 0) {
    const rows = await q.query<CreditStatementRow>("SELECT id, credit_account_id, period_start::text AS period_start, period_end::text AS period_end, statement_balance_cents, minimum_due_cents, due_at, paid_cents, interest_charged_cents, scored_at, created_at FROM credit_statements WHERE credit_account_id = ANY($1::text[]) ORDER BY period_start DESC, id DESC", [ids]);
    statements = rows.rows;
  }
  const cards = await q.query<CardRow>("SELECT * FROM cards WHERE member_id = $1 AND kind IN ('credit','credit_plus') ORDER BY created_at DESC", [memberId]);
  const member = await q.query<{ credit_score: number }>("SELECT credit_score FROM members WHERE id = $1", [memberId]);
  const latestByAccount = new Map<string, string>();
  for (const s of statements) if (!latestByAccount.has(s.credit_account_id)) latestByAccount.set(s.credit_account_id, s.id);
  return {
    accounts: accounts.rows.map(creditView),
    statements: statements.map((s) => creditStatementView(s, new Date(), latestByAccount.get(s.credit_account_id) === s.id)),
    cards: cards.rows.map(cardView),
    applications: await listCreditApplications(q, { memberId }),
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
      memo: "Credit payment",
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
    const entry = await q.query<{ id: string }>("SELECT id FROM ledger_entries WHERE tx_id = $1 AND account_id = $2 ORDER BY id ASC LIMIT 1", [res.txId, source.id]);
    return {
      tx_id: res.txId,
      seq: res.seq,
      replayed: res.replayed,
      amount_cents: amount,
      amount: formatMoney(amount),
      credit: creditView(afterCredit),
      from: accountView(afterSource),
      from_entry_id: entry.rows[0] ? Number(entry.rows[0].id) : null,
    };
  });
}

export async function cashAdvance(
  db: Db,
  config: Config,
  input: { cardKey?: unknown; pin?: unknown; amountCents?: unknown; idempotencyKey?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const keyText = typeof input.cardKey === "string" ? input.cardKey.trim() : "";
  const pin = String(input.pin ?? "");
  if (!keyText || !/^\d{4}$/.test(pin)) fail("invalid_credentials", "Wrong card or PIN", 401);
  const now = input.now ?? new Date();
  const rawKey = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 && input.idempotencyKey.length <= 100 ? input.idempotencyKey : null;
  const result = await db.tx<any>(async (q) => {
    const card = await cardByKey(q, config, keyText, true);
    if (!card) fail("invalid_credentials", "Wrong card or PIN", 401);
    if (card.kind === "debit") fail("not_a_credit_card", "Use a credit card for a cash advance", 403);
    if (card.pin_locked) fail("card_locked", LOCKED_MESSAGE, 403);
    if (card.status === "frozen") fail("card_frozen", "This card is frozen", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 403);
    if (cardExpired(card, now)) fail("card_expired", "This card has expired", 403);
    const pinCheck = await verifyCardPin(q, config, card, pin);
    if (!pinCheck.ok) return { pinFailed: true, locked: pinCheck.locked };

    const idemKey = rawKey ? `cashadv:${card.id}:${rawKey}` : null;
    if (idemKey) {
      const prev = await q.query<{ id: string }>("SELECT id FROM ledger_tx WHERE idempotency_key = $1", [idemKey]);
      if (prev.rows[0]) {
        const legs = await q.query<{ account_id: string; amount_cents: string }>("SELECT account_id, amount_cents FROM ledger_entries WHERE tx_id = $1", [prev.rows[0].id]);
        const amountLeg = legs.rows.find((l) => l.account_id === GL.notesOutstanding);
        const feeLeg = legs.rows.find((l) => l.account_id === GL.fees);
        const noteRows = await q.query<{ serial: string; denomination_cents: string; series: string; sig: string }>("SELECT serial, denomination_cents, series, sig FROM notes WHERE issue_tx_id = $1 ORDER BY serial", [prev.rows[0].id]);
        const creditRow = (await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1", [card.credit_account_id])).rows[0];
        const amt = Number(amountLeg?.amount_cents ?? 0);
        const fee = Number(feeLeg?.amount_cents ?? 0);
        return {
          tx_id: prev.rows[0].id,
          replayed: true,
          amount_cents: amt,
          fee_cents: fee,
          total_cents: amt + fee,
          credit: creditRow ? creditView(creditRow) : null,
          notes: noteRows.rows.map((n) => ({
            serial: n.serial,
            denomination_cents: Number(n.denomination_cents),
            denomination: formatMoney(Number(n.denomination_cents)),
            series: n.series,
            code: noteCode(n.sig),
          })),
        };
      }
    }

    const creditRows = await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1 FOR UPDATE", [card.credit_account_id]);
    const credit = creditRows.rows[0];
    if (!credit || credit.status !== "active") fail("account_frozen", "This credit account is not active", 403);

    const denominations = (await noteDenominations(q)).slice().sort((a, b) => b - a);
    const plan: { denom: number; count: number }[] = [];
    let left = amount;
    for (const d of denominations) {
      const count = Math.floor(left / d);
      if (count > 0) {
        plan.push({ denom: d, count });
        left -= count * d;
      }
    }
    if (left !== 0 || plan.length === 0) fail("invalid", "The amount must fit the note values");

    const feeBps = Number(await getSetting<number>(q, "cash_advance_fee_bps", 500));
    const minFee = Number(await getSetting<number>(q, "cash_advance_min_fee_cents", 1000));
    const fee = Math.max(minFee, Math.floor((amount * feeBps) / 10000));
    const limit = Number(credit.credit_limit_cents);
    if (Number(credit.balance_cents) + amount + fee > limit) fail("credit_limit", "This cash advance is over the credit limit", 403);

    const res = await post(q, {
      kind: "cash_advance",
      memo: "Cash advance",
      legs: [{ account: GL.creditReceivable, amount: -(amount + fee) }, { account: GL.notesOutstanding, amount }, { account: GL.fees, amount: fee }],
      idempotencyKey: idemKey,
      actor: { type: "card", id: card.id },
      now,
    });
    if (res.replayed) fail("idempotency_conflict", "That request was already used", 409);
    await q.query("UPDATE credit_accounts SET balance_cents = balance_cents + $2 WHERE id = $1", [credit.id, amount + fee]);
    const series = await getSetting<string>(q, "note_series", "2027");
    const checking = await q.query<{ id: string }>("SELECT id FROM accounts WHERE member_id = $1 AND kind = 'checking' ORDER BY opened_at, id LIMIT 1", [card.member_id]);
    const issued: { serial: string; denomination_cents: number; denomination: string; series: string; code: string }[] = [];
    for (const part of plan) {
      for (let i = 0; i < part.count; i++) {
        const serial = newId("EN", 6);
        const sig = noteSig(config.secret, serial, part.denom, series);
        await q.query(
          "INSERT INTO notes (serial, denomination_cents, series, issuer_account_id, member_id, issued_at, sig, issue_tx_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
          [serial, part.denom, series, checking.rows[0]?.id ?? null, card.member_id, now, sig, res.txId],
        );
        issued.push({ serial, denomination_cents: part.denom, denomination: formatMoney(part.denom), series, code: noteCode(sig) });
      }
    }
    await q.query(
      "INSERT INTO card_tx (id, card_id, kind, amount_cents, credit_account_id, tx_id, created_at) VALUES ($1,$2,'cash_advance',$3,$4,$5,$6)",
      [newId("CTX", 6), card.id, amount + fee, credit.id, res.txId, now],
    );
    const after = (await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1", [credit.id])).rows[0];
    await notify(q, card.member_id, "cash_advance", "Cash advance", `You took a cash advance of ${formatMoney(amount)} with your ${CARD_KIND_NAMES[card.kind] || "card"}. Fee ${formatMoney(fee)}. New credit balance ${formatMoney(Number(after.balance_cents))}.`);
    if (card.member_id) await addEvent(q, { kind: "cash_advance", title: "Cash advance", body: `${formatMoney(amount)} cash advance with card ending ${card.last4}. Fee ${formatMoney(fee)}.`, memberId: card.member_id, source: "game" });
    const alertAt = Number(await getSetting<number>(q, "alert_cash_advance_cents", 50000));
    if (alertAt > 0 && amount >= alertAt) {
      await addAlert(q, { kind: "big_cash_advance", title: "Big cash advance", body: `${formatMoney(amount)} cash advance on card ${card.id} ending ${card.last4} by member ${card.member_id ?? "?"}.`, memberId: card.member_id, cardId: card.id });
    }
    return { tx_id: res.txId, replayed: false, amount_cents: amount, fee_cents: fee, total_cents: amount + fee, credit: creditView(after), notes: issued };
  });
  if ("pinFailed" in result) {
    if (result.locked) fail("card_locked", LOCKED_MESSAGE, 403);
    fail("invalid_credentials", "Wrong card or PIN", 401);
  }
  return result;
}

export async function runCreditStatements(db: Db, now = new Date()) {
  const day = now.getUTCDate();
  const periodStart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const periodEnd = now.toISOString().slice(0, 10);
  const dueAt = new Date(now.getTime() + 21 * 86400 * 1000);
  const summary = { date: periodEnd, statements: 0, interest_cents: 0, late_fees: 0, score_changes: 0 };
  const lateFee = Number(await getSetting<number>(db, "credit_late_fee_cents", 1500));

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
          if (lateFee > 0) {
            const feeRes = await post(q, {
              kind: "credit_late_fee",
              memo: `Late fee on statement ${st.id}`,
              legs: [{ account: GL.creditReceivable, amount: -lateFee }, { account: GL.fees, amount: lateFee }],
              idempotencyKey: `latefee:${st.id}`,
              actor: { type: "system", id: "credit" },
              now,
            });
            if (!feeRes.replayed) {
              await q.query("UPDATE credit_accounts SET balance_cents = balance_cents + $2 WHERE id = $1", [locked.id, lateFee]);
              balance += lateFee;
              summary.late_fees++;
            }
          }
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
