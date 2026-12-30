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

export const CREDIT_PRODUCT_NAMES: Record<string, string> = { credit: "Credit Card Classic", credit_plus: "Credit Card Plus", business_credit: "Credit Card Business", business_cashline: "Credit Card Business Plus" };
export const CASH_LINE_CENTURY_MAX_CENTS = 10000000;
export const BUSINESS_CREDIT_MAX_CENTS = 2500000;
export const BUSINESS_CASHLINE_MAX_CENTS = 10000000;
export const CREDIT_LIMIT_AUTO_SCORE = 650;
export const BUSINESS_CREDIT_LIMIT_AUTO_SCORE = 620;

export function cashLineCap(tier: string | null | undefined, settingCap: number): number {
  return tier === "century" ? Math.max(settingCap, CASH_LINE_CENTURY_MAX_CENTS) : settingCap;
}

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

export interface CreditLimitRequestRow {
  id: string;
  credit_account_id: string;
  requested_by: string;
  requested_limit_cents: string;
  status: string;
  staff_note: string;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
  requester_handle?: string | null;
  product?: string;
  current_limit_cents?: string;
  account_status?: string;
  account_handle?: string | null;
  corporation_id?: string | null;
  corporation_name?: string | null;
}

export function creditLimitRequestView(row: CreditLimitRequestRow) {
  const limit = Number(row.requested_limit_cents);
  return {
    id: row.id,
    credit_account_id: row.credit_account_id,
    requested_by: row.requested_by,
    requested_limit_cents: limit,
    requested_limit: formatMoney(limit),
    status: row.status,
    staff_note: row.staff_note,
    decided_by: row.decided_by,
    decided_at: row.decided_at,
    created_at: row.created_at,
  };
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

export function nextStatementDate(day: number, now = new Date()): string {
  const safeDay = Math.min(28, Math.max(1, day || 1));
  const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), safeDay));
  const next = thisMonth.getTime() > now.getTime() ? thisMonth : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, safeDay));
  return next.toISOString().slice(0, 10);
}

export function creditView(row: CreditAccountRow) {
  const limit = Number(row.credit_limit_cents);
  const balance = Number(row.balance_cents);
  const product = ["credit", "credit_plus", "business_credit", "business_cashline"].includes(row.product) ? row.product : "credit";
  return {
    id: row.id,
    member_id: row.member_id,
    corporation_id: row.corporation_id,
    product,
    product_name: CREDIT_PRODUCT_NAMES[product],
    credit_limit_cents: limit,
    credit_limit: formatMoney(limit),
    balance_cents: balance,
    balance: formatMoney(balance),
    available_cents: limit - balance,
    available: formatMoney(limit - balance),
    apr_bps: row.apr_bps,
    apr_percent: (row.apr_bps / 100).toFixed(2) + "%",
    statement_day: row.statement_day,
    next_statement_date: nextStatementDate(row.statement_day),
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

async function createCreditAccount(q: Queryable, memberId: string | null, product: string, limit: number, statementDay: number, corporationId: string | null = null): Promise<CreditAccountRow> {
  const apr = Number(await getSetting<number>(q, "credit_apr_bps", 1899));
  const day = Math.min(28, Math.max(1, statementDay || 1));
  const id = newId("CRL", 4);
  const rows = await q.query<CreditAccountRow>(
    "INSERT INTO credit_accounts (id, member_id, corporation_id, credit_limit_cents, apr_bps, statement_day, product) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
    [id, memberId, corporationId, limit, apr, day, product],
  );
  return rows.rows[0];
}

export async function applyCredit(db: Db, input: { memberId: string; product?: unknown; requestedLimitCents?: unknown; statementDay?: number }) {
  const product = String(input.product ?? "");
  if (product !== "credit" && product !== "credit_plus") fail("invalid", "Pick Credit Card Classic or Credit Card Plus");
  const amount = input.requestedLimitCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Enter the credit limit you ask for");
  return db.tx(async (q) => {
    const member = await q.query<{ tier: string; status: string }>("SELECT COALESCE(tier_override, tier_id) AS tier, status FROM members WHERE id = $1", [input.memberId]);
    const m = member.rows[0];
    if (!m) fail("member_not_found", "Member not found", 404);
    if (m.status !== "active") fail("forbidden", "This membership is not active", 403);
    const classicCap = Number(await getSetting<number>(q, "credit_card_max_cents", 500000));
    const plusCap = Number(await getSetting<number>(q, "credit_plus_max_cents", 5000000));
    if (product === "credit_plus" && !["freedom_plus", "century"].includes(m.tier)) fail("not_eligible", "Credit Card Plus is open to Freedom Plus and Century Checking members", 403);
    const max = product === "credit_plus" ? cashLineCap(m.tier, plusCap) : classicCap;
    if (amount > max) fail("invalid", `The most you can ask for is ${formatMoney(max)}`);
    const active = await q.query("SELECT 1 FROM credit_accounts WHERE member_id = $1 AND product = $2 AND status <> 'closed'", [input.memberId, product]);
    if (active.rows[0]) fail("credit_exists", `You already have a ${CREDIT_PRODUCT_NAMES[product]} account`, 409);
    const account = await createCreditAccount(q, input.memberId, product, amount, input.statementDay ?? 1);
    await notify(q, input.memberId, "credit_opened", `${CREDIT_PRODUCT_NAMES[product]} opened`, `Your ${CREDIT_PRODUCT_NAMES[product]} is open with a limit of ${formatMoney(amount)}. Make a card on the Cards page and write a disk at the Card Desk.`);
    return creditView(account);
  });
}

async function replaceCreditAccountTx(q: Queryable, old: CreditAccountRow, product: string, newLimit: number): Promise<CreditAccountRow> {
  const next = await createCreditAccount(q, old.member_id, product, newLimit, old.statement_day, old.corporation_id);
  const balance = Number(old.balance_cents);
  if (balance > 0) await q.query("UPDATE credit_accounts SET balance_cents = balance_cents + $2 WHERE id = $1", [next.id, balance]);
  await q.query("UPDATE credit_accounts SET status = 'closed', balance_cents = 0 WHERE id = $1", [old.id]);
  await q.query("UPDATE cards SET credit_account_id = $2 WHERE credit_account_id = $1 AND status <> 'cancelled'", [old.id, next.id]);
  await q.query("UPDATE credit_statements SET credit_account_id = $2 WHERE credit_account_id = $1", [old.id, next.id]);
  return (await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1", [next.id])).rows[0];
}

async function overdueCreditStatements(q: Queryable, creditAccountId: string): Promise<number> {
  const rows = await q.query<{ count: string }>("SELECT COUNT(*) AS count FROM credit_statements WHERE credit_account_id = $1 AND paid_cents < statement_balance_cents AND due_at < now()", [creditAccountId]);
  return Number(rows.rows[0]?.count ?? 0);
}

async function pendingLimitRequest(q: Queryable, creditAccountId: string): Promise<boolean> {
  const rows = await q.query("SELECT 1 FROM credit_limit_requests WHERE credit_account_id = $1 AND status = 'pending'", [creditAccountId]);
  return Boolean(rows.rows[0]);
}

function qualifiesForAutoIncrease(creditScore: number, minScore: number, overdueCount: number): boolean {
  return creditScore >= minScore && overdueCount === 0;
}

async function insertLimitRequest(q: Queryable, creditAccountId: string, requestedBy: string, amount: number): Promise<CreditLimitRequestRow> {
  const id = newId("CLR", 4);
  const rows = await q.query<CreditLimitRequestRow>(
    "INSERT INTO credit_limit_requests (id, credit_account_id, requested_by, requested_limit_cents) VALUES ($1,$2,$3,$4) RETURNING *",
    [id, creditAccountId, requestedBy, amount],
  );
  return rows.rows[0];
}

async function approveLimitRequestTx(q: Queryable, old: CreditAccountRow, productName: string, newLimit: number, requesterIds: string[], holderName: string) {
  const next = await replaceCreditAccountTx(q, old, old.product, newLimit);
  for (const id of requesterIds) {
    await notify(q, id, "credit_limit_increase", `${productName} limit increased`, `${holderName}${productName} limit went from ${formatMoney(Number(old.credit_limit_cents))} to ${formatMoney(newLimit)}. The new account replaces the old account. ${old.corporation_id ? "Its" : "Your"} balance and active cards moved to it.`);
  }
  return next;
}

export async function requestCreditLimitIncrease(db: Db, input: { memberId: string; creditAccountId?: unknown; requestedLimitCents?: unknown }) {
  const amount = input.requestedLimitCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Enter the new credit limit you want");
  return db.tx(async (q) => {
    const member = await q.query<{ tier: string; status: string; credit_score: number }>("SELECT COALESCE(tier_override, tier_id) AS tier, status, credit_score FROM members WHERE id = $1", [input.memberId]);
    const m = member.rows[0];
    if (!m) fail("member_not_found", "Member not found", 404);
    if (m.status !== "active") fail("forbidden", "This membership is not active", 403);
    const rows = await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1 FOR UPDATE", [String(input.creditAccountId ?? "")]);
    const old = rows.rows[0];
    if (!old || old.member_id !== input.memberId) fail("account_not_found", "Credit account not found", 404);
    if (old.status !== "active") fail("credit_not_active", "This credit account is not active", 409);
    if (old.product !== "credit" && old.product !== "credit_plus") fail("invalid", "This credit account cannot change its limit");
    if (amount <= Number(old.credit_limit_cents)) fail("invalid", "The new limit must be higher than your current limit of " + formatMoney(Number(old.credit_limit_cents)));
    const classicCap = Number(await getSetting<number>(q, "credit_card_max_cents", 500000));
    const plusCap = Number(await getSetting<number>(q, "credit_plus_max_cents", 5000000));
    if (old.product === "credit_plus" && !["freedom_plus", "century"].includes(m.tier)) fail("not_eligible", "Credit Card Plus is open to Freedom Plus and Century Checking members", 403);
    const max = old.product === "credit_plus" ? cashLineCap(m.tier, plusCap) : classicCap;
    if (amount > max) fail("invalid", `The most your ${CREDIT_PRODUCT_NAMES[old.product]} can have is ${formatMoney(max)}`);
    if (await pendingLimitRequest(q, old.id)) fail("request_pending", "You already have a limit request with staff for this card", 409);
    const productName = CREDIT_PRODUCT_NAMES[old.product];
    const overdue = await overdueCreditStatements(q, old.id);
    const request = await insertLimitRequest(q, old.id, input.memberId, amount);
    if (qualifiesForAutoIncrease(Number(m.credit_score), CREDIT_LIMIT_AUTO_SCORE, overdue)) {
      const next = await approveLimitRequestTx(q, old, productName, amount, [input.memberId], "Your ");
      await q.query("UPDATE credit_limit_requests SET status = 'approved', staff_note = 'Approved at once by the qualification check.', decided_at = now() WHERE id = $1", [request.id]);
      const updated = (await q.query<CreditLimitRequestRow>("SELECT * FROM credit_limit_requests WHERE id = $1", [request.id])).rows[0];
      return { decision: "approved", credit: creditView(next), previous_id: old.id, request: creditLimitRequestView(updated) };
    }
    await notify(q, input.memberId, "credit_limit_request", `${productName} limit request sent to staff`, `You asked for a limit of ${formatMoney(amount)}. Your current account and limit of ${formatMoney(Number(old.credit_limit_cents))} stay active while staff review your request.`);
    return { decision: "review", credit: creditView(old), request: creditLimitRequestView(request) };
  });
}

export async function requestBusinessCreditLimitIncrease(db: Db, input: { memberId: string; corpId: string; creditAccountId?: unknown; requestedLimitCents?: unknown }) {
  const amount = input.requestedLimitCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Enter the new credit limit you want");
  return db.tx(async (q) => {
    const role = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [input.corpId, input.memberId]);
    if (!role.rows[0] || !["director", "treasurer"].includes(role.rows[0].role)) fail("forbidden", "Only a director or treasurer of this corporation can change a company credit limit", 403);
    const rows = await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1 FOR UPDATE", [String(input.creditAccountId ?? "")]);
    const old = rows.rows[0];
    if (!old || old.corporation_id !== input.corpId) fail("account_not_found", "Company credit account not found", 404);
    if (old.status !== "active") fail("credit_not_active", "This credit account is not active", 409);
    if (old.product !== "business_credit" && old.product !== "business_cashline") fail("invalid", "This credit account cannot change its limit");
    if (amount <= Number(old.credit_limit_cents)) fail("invalid", "The new limit must be higher than the current limit of " + formatMoney(Number(old.credit_limit_cents)));
    const access = await canUseBusinessCashLine(q, input.corpId, input.memberId);
    const cap = old.product === "business_credit" ? BUSINESS_CREDIT_MAX_CENTS : BUSINESS_CASHLINE_MAX_CENTS;
    if (amount > cap) fail("invalid", `The most a ${CREDIT_PRODUCT_NAMES[old.product]} can have is ${formatMoney(cap)}`);
    if (await pendingLimitRequest(q, old.id)) fail("request_pending", "This corporation already has a limit request with staff for this card", 409);
    const productName = CREDIT_PRODUCT_NAMES[old.product];
    const officer = (await q.query<{ credit_score: number }>("SELECT credit_score FROM members WHERE id = $1", [input.memberId])).rows[0];
    const overdue = await overdueCreditStatements(q, old.id);
    const officers = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1", [input.corpId]);
    const ids = [...new Set([...officers.rows.map((o) => o.member_id), input.memberId])];
    const request = await insertLimitRequest(q, old.id, input.memberId, amount);
    if (qualifiesForAutoIncrease(Number(officer?.credit_score ?? 0), BUSINESS_CREDIT_LIMIT_AUTO_SCORE, overdue)) {
      const next = await approveLimitRequestTx(q, old, productName, amount, ids, `${access.corp.name} `);
      await q.query("UPDATE credit_limit_requests SET status = 'approved', staff_note = 'Approved at once by the qualification check.', decided_at = now() WHERE id = $1", [request.id]);
      const updated = (await q.query<CreditLimitRequestRow>("SELECT * FROM credit_limit_requests WHERE id = $1", [request.id])).rows[0];
      return { decision: "approved", credit: creditView(next), previous_id: old.id, request: creditLimitRequestView(updated) };
    }
    for (const id of ids) await notify(q, id, "credit_limit_request", `${productName} limit request sent to staff`, `${access.corp.name} asked for a limit of ${formatMoney(amount)}. The current account and limit of ${formatMoney(Number(old.credit_limit_cents))} stay active while staff review the request.`);
    return { decision: "review", credit: creditView(old), request: creditLimitRequestView(request) };
  });
}

export async function listCreditLimitRequests(q: Queryable, opts: { status?: string | null; limit?: number } = {}) {
  const params: unknown[] = [opts.limit ?? 100];
  const where: string[] = [];
  if (opts.status) {
    params.push(opts.status);
    where.push(`r.status = $${params.length}`);
  }
  const rows = await q.query<CreditLimitRequestRow>(
    `SELECT r.*, req.handle AS requester_handle, ca.product, ca.credit_limit_cents AS current_limit_cents, ca.status AS account_status, ca.member_id, ca.corporation_id, own.handle AS account_handle, corp.name AS corporation_name
     FROM credit_limit_requests r
     JOIN credit_accounts ca ON ca.id = r.credit_account_id
     JOIN members req ON req.id = r.requested_by
     LEFT JOIN members own ON own.id = ca.member_id
     LEFT JOIN corporations corp ON corp.id = ca.corporation_id${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
     ORDER BY r.created_at DESC LIMIT $1`,
    params,
  );
  return rows.rows.map((row) => ({
    ...creditLimitRequestView(row),
    requester_handle: row.requester_handle ?? null,
    product: row.product,
    product_name: CREDIT_PRODUCT_NAMES[row.product ?? "credit"] ?? row.product,
    current_limit_cents: Number(row.current_limit_cents ?? 0),
    current_limit: formatMoney(Number(row.current_limit_cents ?? 0)),
    account_status: row.account_status,
    account_handle: row.account_handle ?? null,
    corporation_id: row.corporation_id ?? null,
    corporation_name: row.corporation_name ?? null,
  }));
}

export async function decideCreditLimitRequest(db: Db, input: { id: string; approve?: unknown; note?: unknown; staffId: string }) {
  return db.tx(async (q) => {
    const rows = await q.query<CreditLimitRequestRow>("SELECT * FROM credit_limit_requests WHERE id = $1 FOR UPDATE", [input.id]);
    const req = rows.rows[0];
    if (!req) fail("request_not_found", "Request not found", 404);
    if (req.status !== "pending") fail("request_closed", "That request was already decided", 409);
    const approve = input.approve !== false;
    const note = String(input.note ?? "").trim().slice(0, 200);
    const accRows = await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1 FOR UPDATE", [req.credit_account_id]);
    const old = accRows.rows[0];
    if (!old) fail("account_not_found", "Credit account not found", 404);
    const productName = CREDIT_PRODUCT_NAMES[old.product] ?? "Credit card";
    const amount = Number(req.requested_limit_cents);
    if (!approve) {
      await q.query("UPDATE credit_limit_requests SET status = 'declined', staff_note = $2, decided_by = $3, decided_at = now() WHERE id = $1", [req.id, note, input.staffId]);
      const recipients: string[] = [];
      let holder = "Your ";
      if (old.corporation_id) {
        const officers = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1", [old.corporation_id]);
        recipients.push(...officers.rows.map((o) => o.member_id), req.requested_by);
        const corp = (await q.query<{ name: string }>("SELECT name FROM corporations WHERE id = $1", [old.corporation_id])).rows[0];
        holder = (corp?.name ?? "The corporation") + " ";
      } else if (old.member_id) {
        recipients.push(old.member_id);
      }
      for (const id of [...new Set(recipients)]) {
        await notify(q, id, "credit_limit_request", `${productName} limit request declined`, `${holder}request for a limit of ${formatMoney(amount)} was declined by staff. The current account and limit of ${formatMoney(Number(old.credit_limit_cents))} stay the same.${note ? ` Note from staff: ${note}` : ""}`);
      }
      const updated = (await q.query<CreditLimitRequestRow>("SELECT * FROM credit_limit_requests WHERE id = $1", [req.id])).rows[0];
      return { decision: "declined", request: creditLimitRequestView(updated) };
    }
    if (old.status !== "active") fail("credit_not_active", "This credit account is not active", 409);
    if (old.product !== "credit" && old.product !== "credit_plus" && old.product !== "business_credit" && old.product !== "business_cashline") fail("invalid", "This credit account cannot change its limit");
    if (amount <= Number(old.credit_limit_cents)) fail("invalid", "The new limit must be higher than the current limit of " + formatMoney(Number(old.credit_limit_cents)));
    let recipients: string[] = [];
    let holder = "Your ";
    if (old.corporation_id) {
      const cap = old.product === "business_credit" ? BUSINESS_CREDIT_MAX_CENTS : BUSINESS_CASHLINE_MAX_CENTS;
      if (amount > cap) fail("invalid", `The most a ${productName} can have is ${formatMoney(cap)}`);
      const officers = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1", [old.corporation_id]);
      recipients = [...new Set([...officers.rows.map((o) => o.member_id), req.requested_by])];
      const corp = (await q.query<{ name: string }>("SELECT name FROM corporations WHERE id = $1", [old.corporation_id])).rows[0];
      holder = (corp?.name ?? "The corporation") + " ";
    } else if (old.member_id) {
      const m = (await q.query<{ tier: string }>("SELECT COALESCE(tier_override, tier_id) AS tier FROM members WHERE id = $1", [old.member_id])).rows[0];
      if (!m) fail("member_not_found", "Member not found", 404);
      if (old.product === "credit_plus" && !["freedom_plus", "century"].includes(m.tier)) fail("not_eligible", "Credit Card Plus is open to Freedom Plus and Century Checking members", 403);
      const classicCap = Number(await getSetting<number>(q, "credit_card_max_cents", 500000));
      const plusCap = Number(await getSetting<number>(q, "credit_plus_max_cents", 5000000));
      const max = old.product === "credit_plus" ? cashLineCap(m.tier, plusCap) : classicCap;
      if (amount > max) fail("invalid", `The most your ${productName} can have is ${formatMoney(max)}`);
      recipients = [old.member_id];
    }
    const next = await approveLimitRequestTx(q, old, productName, amount, recipients, holder);
    await q.query("UPDATE credit_limit_requests SET status = 'approved', staff_note = $2, decided_by = $3, decided_at = now() WHERE id = $1", [req.id, note, input.staffId]);
    const updated = (await q.query<CreditLimitRequestRow>("SELECT * FROM credit_limit_requests WHERE id = $1", [req.id])).rows[0];
    return { decision: "approved", request: creditLimitRequestView(updated), credit: creditView(next), previous_id: old.id };
  });
}

async function canUseBusinessCashLine(q: Queryable, corpId: string, applyingMemberId: string): Promise<{ corp: { id: string; name: string; status: string; flagged: boolean }; officer: { id: string; status: string; handle: string } }> {
  const corpRows = await q.query<{ id: string; name: string; status: string; flagged: boolean }>("SELECT id, name, status, flagged FROM corporations WHERE id = $1", [corpId]);
  const corp = corpRows.rows[0];
  if (!corp) fail("corp_not_found", "Corporation not found", 404);
  if (corp.status !== "active") fail("forbidden", "This corporation is not active", 403);
  if (corp.flagged) fail("corp_flagged", "This corporation has a loan in default. Staff must review it before it can get new business credit.", 409);
  const officerRows = await q.query<{ id: string; status: string; handle: string }>("SELECT id, status, handle FROM members WHERE id = $1", [applyingMemberId]);
  const officer = officerRows.rows[0];
  if (!officer || officer.status !== "active") fail("forbidden", "The applying officer is not an active member", 403);
  const directors = await q.query<{ count: string }>("SELECT COUNT(*) AS count FROM corporation_officers o JOIN members m ON m.id = o.member_id WHERE o.corporation_id = $1 AND o.role = 'director' AND m.status = 'active'", [corp.id]);
  if (Number(directors.rows[0]?.count ?? 0) < 1) fail("last_director", "The corporation needs at least one active director", 409);
  return { corp: { id: corp.id, name: corp.name, status: corp.status, flagged: Boolean(corp.flagged) }, officer };
}

export async function applyBusinessCredit(db: Db, input: { memberId: string; corpId: string; product?: unknown; requestedLimitCents?: unknown; statementDay?: number }) {
  const product = String(input.product ?? "business_credit");
  if (product !== "business_credit" && product !== "business_cashline") fail("invalid", "Pick Credit Card Business or Credit Card Business Plus");
  const amount = input.requestedLimitCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Enter the credit limit you ask for");
  const name = CREDIT_PRODUCT_NAMES[product];
  const cap = product === "business_credit" ? BUSINESS_CREDIT_MAX_CENTS : BUSINESS_CASHLINE_MAX_CENTS;
  if (amount > cap) fail("invalid", `The most a ${name} can have is ${formatMoney(cap)}`);
  return db.tx(async (q) => {
    const role = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [input.corpId, input.memberId]);
    if (!role.rows[0] || !["director", "treasurer"].includes(role.rows[0].role)) fail("forbidden", `Only a director or treasurer of this corporation can open a ${name}`, 403);
    const access = await canUseBusinessCashLine(q, input.corpId, input.memberId);
    const active = await q.query("SELECT 1 FROM credit_accounts WHERE corporation_id = $1 AND product = $2 AND status <> 'closed'", [input.corpId, product]);
    if (active.rows[0]) fail("credit_exists", `This corporation already has a ${name} account`, 409);
    const account = await createCreditAccount(q, null, product, amount, input.statementDay ?? 1, input.corpId);
    const officers = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1", [input.corpId]);
    const ids = new Set(officers.rows.map((o) => o.member_id));
    ids.add(input.memberId);
    for (const id of ids) await notify(q, id, "corp_credit_opened", `${name} opened`, `${access.corp.name} opened a ${name} with a limit of ${formatMoney(amount)}. Issue cards to company officers on the Business Credit Cards tab.`);
    return creditView(account);
  });
}

export async function listBusinessCredit(db: Db, corpId: string, memberId: string) {
  const role = await db.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [corpId, memberId]);
  if (!role.rows[0]) fail("forbidden", "Only an officer of this corporation can see its credit", 403);
  const corp = (await db.query<{ id: string; name: string; status: string; flagged: boolean; treasury_account_id: string }>("SELECT id, name, status, flagged, treasury_account_id FROM corporations WHERE id = $1", [corpId])).rows[0];
  if (!corp) fail("corp_not_found", "Corporation not found", 404);
  const accounts = await db.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE corporation_id = $1 ORDER BY opened_at DESC", [corpId]);
  const ids = accounts.rows.map((a) => a.id);
  let statements: CreditStatementRow[] = [];
  if (ids.length) {
    const rows = await db.query<CreditStatementRow>("SELECT id, credit_account_id, period_start::text AS period_start, period_end::text AS period_end, statement_balance_cents, minimum_due_cents, due_at, paid_cents, interest_charged_cents, scored_at, created_at FROM credit_statements WHERE credit_account_id = ANY($1::text[]) ORDER BY period_start DESC, id DESC", [ids]);
    statements = rows.rows;
  }
  const cards = await db.query<CardRow>("SELECT * FROM cards WHERE corporation_id = $1 AND kind IN ('credit','credit_plus') ORDER BY created_at DESC", [corpId]);
  const accountsTreasury = await db.query<AccountRow>("SELECT * FROM accounts WHERE corporation_id = $1 AND kind = 'checking' ORDER BY id", [corpId]);
  const latestByAccount = new Map<string, string>();
  for (const s of statements) if (!latestByAccount.has(s.credit_account_id)) latestByAccount.set(s.credit_account_id, s.id);
  const requestRows = await db.query<CreditLimitRequestRow>("SELECT r.* FROM credit_limit_requests r JOIN credit_accounts ca ON ca.id = r.credit_account_id WHERE ca.corporation_id = $1 ORDER BY r.created_at DESC LIMIT 20", [corpId]);
  const settings = await Promise.all([getSetting<number>(db, "credit_apr_bps", 1899)]);
  const products = [
    { id: "business_credit", name: CREDIT_PRODUCT_NAMES.business_credit, max_limit_cents: BUSINESS_CREDIT_MAX_CENTS, max_limit: formatMoney(BUSINESS_CREDIT_MAX_CENTS), disk: "blue", disk_color: "Blue" },
    { id: "business_cashline", name: CREDIT_PRODUCT_NAMES.business_cashline, max_limit_cents: BUSINESS_CASHLINE_MAX_CENTS, max_limit: formatMoney(BUSINESS_CASHLINE_MAX_CENTS), disk: "gold", disk_color: "Gold" },
  ];
  return {
    corporation: { id: corp.id, name: corp.name, status: corp.status, flagged: Boolean(corp.flagged), role: role.rows[0].role, treasury_account_id: corp.treasury_account_id },
    accounts: accounts.rows.map(creditView),
    statements: statements.map((s) => creditStatementView(s, new Date(), latestByAccount.get(s.credit_account_id) === s.id)),
    cards: cards.rows.map(cardView),
    limit_requests: requestRows.rows.map(creditLimitRequestView),
    credit_products: products,
    treasury_accounts: accountsTreasury.rows.map(accountView),
    apr_bps: settings[0],
    max_limit_cents: BUSINESS_CASHLINE_MAX_CENTS,
    max_limit: formatMoney(BUSINESS_CASHLINE_MAX_CENTS),
    can_manage: ["director", "treasurer"].includes(role.rows[0].role),
  };
}

export async function payBusinessCredit(
  db: Db,
  input: { memberId: string; corpId: string; creditAccountId?: unknown; fromAccount?: unknown; amountCents?: unknown; idempotencyKey?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const key = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 ? `creditpay:corp:${input.corpId}:${input.idempotencyKey}` : null;
  return db.tx(async (q) => {
    const role = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [input.corpId, input.memberId]);
    if (!role.rows[0] || !["director", "treasurer"].includes(role.rows[0].role)) fail("forbidden", "Only a director or treasurer can pay a company credit card", 403);
    const creditRows = await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1 FOR UPDATE", [String(input.creditAccountId ?? "")]);
    const credit = creditRows.rows[0];
    if (!credit || credit.corporation_id !== input.corpId) fail("account_not_found", "Company credit account not found", 404);
    if (credit.status !== "active") fail("account_frozen", "This credit account is not active", 403);
    const owed = Number(credit.balance_cents);
    if (amount > owed) fail("overpayment", `The corporation can pay at most ${formatMoney(owed)}`, 409);
    const sourceRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? "")]);
    const source = sourceRows.rows[0];
    if (!source || source.kind === "gl") fail("account_not_found", "Treasury Account not found", 404);
    if (source.corporation_id !== input.corpId) fail("forbidden", "Only this corporation's Treasury Account can pay a company credit card", 403);
    if (source.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    if (Number(source.balance_cents) < amount) fail("insufficient_funds", "Insufficient funds");
    const res = await post(q, {
      kind: "credit_payment",
      memo: `${CREDIT_PRODUCT_NAMES[credit.product] ?? "Company credit card"} payment`,
      legs: [{ account: source.id, amount: -amount }, { account: GL.creditReceivable, amount }],
      idempotencyKey: key,
      actor: { type: "member", id: input.memberId },
      now: input.now,
    });
    if (!res.replayed) {
      await q.query("UPDATE credit_accounts SET balance_cents = balance_cents - $2 WHERE id = $1", [credit.id, amount]);
      let remaining = amount;
      const statements = await q.query<{ id: string; statement_balance_cents: string; paid_cents: string }>("SELECT id, statement_balance_cents, paid_cents FROM credit_statements WHERE credit_account_id = $1 AND paid_cents < statement_balance_cents ORDER BY period_start DESC", [credit.id]);
      for (const st of statements.rows) {
        if (remaining <= 0) break;
        const left = Number(st.statement_balance_cents) - Number(st.paid_cents);
        const apply = Math.min(left, remaining);
        await q.query("UPDATE credit_statements SET paid_cents = paid_cents + $2 WHERE id = $1", [st.id, apply]);
        remaining -= apply;
      }
      const officers = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1", [input.corpId]);
      for (const officer of officers.rows) await notify(q, officer.member_id, "credit_payment", "Company credit card payment received", `The corporation paid ${formatMoney(amount)} toward its ${CREDIT_PRODUCT_NAMES[credit.product] ?? "company credit card"} from ${source.id}.`);
    }
    const afterCredit = (await q.query<CreditAccountRow>("SELECT * FROM credit_accounts WHERE id = $1", [credit.id])).rows[0];
    const afterSource = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [source.id])).rows[0];
    return { tx_id: res.txId, seq: res.seq, replayed: res.replayed, amount_cents: amount, amount: formatMoney(amount), credit: creditView(afterCredit), from: accountView(afterSource) };
  });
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
  const requestRows = ids.length
    ? await q.query<CreditLimitRequestRow>("SELECT * FROM credit_limit_requests WHERE requested_by = $1 OR credit_account_id = ANY($2::text[]) ORDER BY created_at DESC LIMIT 20", [memberId, ids])
    : await q.query<CreditLimitRequestRow>("SELECT * FROM credit_limit_requests WHERE requested_by = $1 ORDER BY created_at DESC LIMIT 20", [memberId]);
  return {
    accounts: accounts.rows.map(creditView),
    statements: statements.map((s) => creditStatementView(s, new Date(), latestByAccount.get(s.credit_account_id) === s.id)),
    cards: cards.rows.map(cardView),
    limit_requests: requestRows.rows.map(creditLimitRequestView),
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
      const productName = CREDIT_PRODUCT_NAMES[locked.product] ?? "Credit card";
      if ((locked.product === "business_cashline" || locked.product === "business_credit") && locked.corporation_id) {
        const officers = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1 AND role IN ('director','treasurer')", [locked.corporation_id]);
        for (const officer of officers.rows) await notify(q, officer.member_id, "credit_statement", `${productName} statement is ready`, `Statement balance ${formatMoney(balance)}. Minimum due ${formatMoney(minimum)} by ${dueAt.toISOString().slice(0, 10)}.`);
      } else if (memberId) {
        await notify(q, memberId, "credit_statement", `${productName} statement is ready`, `Statement balance ${formatMoney(balance)}. Minimum due ${formatMoney(minimum)} by ${dueAt.toISOString().slice(0, 10)}.`);
      }
    });
  }
  return summary;
}
