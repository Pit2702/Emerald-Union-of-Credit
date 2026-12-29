import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { fail, formatMoney, isCents, newId, utcDate } from "./util.js";
import { post, GL } from "./ledger.js";
import { getSetting } from "./tiers.js";
import { notify } from "./notifications.js";
import { addEvent, addAlert } from "./events.js";
import { hmacHex } from "./crypto.js";
import { accountView, type AccountRow } from "./bank.js";

export const PERSONAL_LOAN_MIN_CENTS = 10000;
export const PERSONAL_LOAN_MAX_CENTS = 2500000;
export const PERSONAL_LOAN_AUTO_MAX_CENTS = 1000000;
export const PERSONAL_LOAN_MAX_ACTIVE = 3;
export const PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS = 5000;
export const PERSONAL_LOAN_LATE_FEE_MIN_CENTS = 1500;
export const PERSONAL_LOAN_GRACE_DAYS = 7;
export const LOAN_TERMS_MONTHS = [3, 6, 12, 18, 24, 36, 48, 60] as const;
export const BUSINESS_LOAN_MIN_CENTS = 10000;
export const BUSINESS_LOAN_MAX_CENTS = 10000000;
export const BUSINESS_LOAN_AUTO_MAX_CENTS = 1000000;
export const BUSINESS_LOAN_MAX_ACTIVE = 5;
export const BUSINESS_LOAN_GRACE_DAYS = 14;
export const BUSINESS_LOAN_LATE_FEE_MIN_CENTS = 1000;
export const BUSINESS_LOAN_PAUSE_MAX_MONTHS = 2;
export const BUSINESS_LOAN_DEBT_CAP_CENTS = 10000000;

export interface LoanRow {
  id: string;
  member_id: string | null;
  corporation_id: string | null;
  applying_member_id: string | null;
  account_id: string;
  product: string;
  status: string;
  principal_cents: string;
  balance_cents: string;
  apr_bps: number;
  collateral_cents: string;
  interest_cents: string;
  term_months: number;
  purpose: string;
  payout_method: string;
  payment_cents: string;
  accrued_interest_cents: string;
  fees_cents: string;
  missed_payments: number;
  on_time_payments: number;
  next_due_at: string | Date | null;
  opened_at: string | Date;
  approved_at: string | Date | null;
  disbursed_at: string | Date | null;
  last_accrual_date: string | Date | null;
  defaulted_at: string | Date | null;
  closed_at: string | Date | null;
  plan_note: string;
  staff_note: string;
  cheque_id: string | null;
  pause_months_used: number;
  pause_year: number | null;
  handle?: string | null;
  tier_id?: string | null;
  corporation_name?: string | null;
  applying_handle?: string | null;
}

export interface ScheduleRow {
  id: string;
  loan_id: string;
  due_date: string | Date;
  payment_cents: string;
  principal_paid_cents: string;
  interest_paid_cents: string;
  fee_paid_cents: string;
  status: string;
  paid_at: string | Date | null;
}

export interface LoanPaymentRow {
  id: string;
  loan_id: string;
  account_id: string;
  kind: string;
  amount_cents: string;
  principal_cents: string;
  interest_cents: string;
  fee_cents: string;
  tx_id: string;
  created_at: string | Date;
}

export function totalDebtLimitCents(score: number): number {
  if (score >= 800) return 2500000;
  if (score >= 750) return 2000000;
  if (score >= 700) return 1500000;
  if (score >= 650) return 1000000;
  if (score >= 620) return 500000;
  if (score >= 560) return 250000;
  if (score >= 520) return 150000;
  return 0;
}

export function autoApprovalLimitCents(score: number): number {
  if (score >= 650) return PERSONAL_LOAN_AUTO_MAX_CENTS;
  if (score >= 620) return 500000;
  return 0;
}

export function debtLimitForMember(score: number, overrideCents: number | null | undefined): number {
  if (overrideCents !== null && overrideCents !== undefined && Number(overrideCents) > 0) return Number(overrideCents);
  return totalDebtLimitCents(score);
}

export function totalBusinessDebtLimitCents(score: number, overrideCents?: number | null): number {
  return Math.min(debtLimitForMember(score, overrideCents) * 2, BUSINESS_LOAN_DEBT_CAP_CENTS);
}

export function businessAutoApprovalLimitCents(score: number): number {
  return score >= 620 ? BUSINESS_LOAN_AUTO_MAX_CENTS : 0;
}

export function businessAprBps(score: number, tierId: string, amountCents: number, termMonths: number): number {
  let apr = 999;
  if (score >= 780) apr -= 200;
  else if (score >= 700) apr -= 100;
  else if (score >= 620) apr += 0;
  else if (score >= 560) apr += 150;
  else apr += 300;
  if (tierId === "century") apr -= 200;
  if (amountCents > 2500000) apr -= 100;
  else if (amountCents < 250000) apr += 100;
  if (termMonths === 18) apr += 25;
  else if (termMonths === 24) apr += 50;
  else if (termMonths === 36) apr += 75;
  else if (termMonths === 48) apr += 100;
  else if (termMonths === 60) apr += 125;
  return Math.max(0, apr);
}

export function personalAprBps(score: number, tierId: string, amountCents: number, termMonths: number): number {
  let apr = 1699;
  if (score >= 780) apr -= 400;
  else if (score >= 700) apr -= 200;
  else if (score >= 620) apr += 0;
  else if (score >= 560) apr += 300;
  else apr += 600;
  if (tierId === "century") apr -= 300;
  if (amountCents <= 100000) apr += 100;
  else if (amountCents <= 500000) apr += 0;
  else apr -= 50;
  if (termMonths === 18) apr += 25;
  else if (termMonths === 24) apr += 50;
  else if (termMonths === 36) apr += 75;
  else if (termMonths === 48) apr += 100;
  else if (termMonths === 60) apr += 125;
  return Math.max(699, Math.min(2999, apr));
}

export function monthlyPaymentCents(principalCents: number, aprBps: number, months: number): number {
  if (principalCents <= 0 || months <= 0) return 0;
  const r = aprBps / 10000 / 12;
  if (r <= 0) return Math.ceil(principalCents / months);
  const factor = Math.pow(1 + r, months);
  return Math.max(1, Math.round((principalCents * r * factor) / (factor - 1)));
}

export function loanRepaymentPreview(principalCents: number, aprBps: number, months: number) {
  const paymentCents = monthlyPaymentCents(principalCents, aprBps, months);
  const totalCents = paymentCents * months;
  const interestCents = Math.max(0, totalCents - principalCents);
  return {
    monthly_payment_cents: paymentCents,
    monthly_payment: formatMoney(paymentCents),
    total_interest_cents: interestCents,
    total_interest: formatMoney(interestCents),
    total_repay_cents: totalCents,
    total_repay: formatMoney(totalCents),
  };
}

export function addMonthsUtc(start: Date, months: number): Date {
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const day = start.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month + months, Math.min(day, lastDay)));
}

function daysBetweenDates(start: string | Date, end: string | Date): number {
  const a = new Date(start).getTime();
  const b = new Date(end).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.floor((b - a) / 86400000);
}

function dateOnly(value: string | Date): string {
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function validateAmount(value: unknown, min = PERSONAL_LOAN_MIN_CENTS, max = PERSONAL_LOAN_MAX_CENTS): number {
  if (!isCents(value) || value < min || value > max) fail("invalid", `Amount must be between ${formatMoney(min)} and ${formatMoney(max)}`);
  return value;
}

function validateTerm(value: unknown): number {
  const months = Number(value);
  if (!(LOAN_TERMS_MONTHS as readonly number[]).includes(months)) fail("invalid", "Pick a loan term from the list");
  return months;
}

function validatePayout(value: unknown): "checking" | "cheque" {
  const text = String(value ?? "checking");
  if (text !== "checking" && text !== "cheque") fail("invalid", "Pick checking deposit or cheque");
  return text;
}

async function memberRow(q: Queryable, memberId: string) {
  const rows = await q.query<{ id: string; handle: string; status: string; credit_score: number; tier: string; debt_limit_override_cents: string | null }>(
    "SELECT id, handle, status, credit_score, COALESCE(tier_override, tier_id) AS tier, debt_limit_override_cents FROM members WHERE id = $1",
    [memberId],
  );
  const member = rows.rows[0];
  if (!member) fail("member_not_found", "Member not found", 404);
  return { ...member, credit_score: Number(member.credit_score), debt_limit_override_cents: member.debt_limit_override_cents === null ? null : Number(member.debt_limit_override_cents) };
}

async function debtSummary(q: Queryable, memberId: string, excludeLoanId?: string) {
  const loanRows = excludeLoanId
    ? await q.query<{ total: string; count: string }>(
        "SELECT COALESCE(SUM(balance_cents), 0) AS total, COUNT(*) AS count FROM loans WHERE member_id = $1 AND id <> $2 AND status IN ('active','cheque_pending')",
        [memberId, excludeLoanId],
      )
    : await q.query<{ total: string; count: string }>(
        "SELECT COALESCE(SUM(balance_cents), 0) AS total, COUNT(*) AS count FROM loans WHERE member_id = $1 AND status IN ('active','cheque_pending')",
        [memberId],
      );
  const creditRows = await q.query<{ total: string }>("SELECT COALESCE(SUM(balance_cents), 0) AS total FROM credit_accounts WHERE member_id = $1 AND status = 'active'", [memberId]);
  return {
    loanDebtCents: Number(loanRows.rows[0]?.total ?? 0),
    creditDebtCents: Number(creditRows.rows[0]?.total ?? 0),
    totalDebtCents: Number(loanRows.rows[0]?.total ?? 0) + Number(creditRows.rows[0]?.total ?? 0),
    activeLoans: Number(loanRows.rows[0]?.count ?? 0),
  };
}

interface CorpLoanRow {
  id: string;
  name: string;
  treasury_account_id: string;
  status: string;
  flagged: boolean;
}

async function businessOfficer(q: Queryable, corpId: string, memberId: string, roles: string[] | null = null) {
  const corpRows = await q.query<CorpLoanRow>("SELECT id, name, treasury_account_id, status, flagged FROM corporations WHERE id = $1", [corpId]);
  const corp = corpRows.rows[0];
  if (!corp) fail("corp_not_found", "Corporation not found", 404);
  const roleRows = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [corpId, memberId]);
  const role = roleRows.rows[0]?.role ?? null;
  if (!role) fail("forbidden", "Only an officer of this corporation can do that", 403);
  if (roles && !roles.includes(role)) fail("forbidden", "Only a director or treasurer of this corporation can do that", 403);
  return { ...corp, flagged: Boolean(corp.flagged), role };
}

async function activeDirectorCount(q: Queryable, corpId: string): Promise<number> {
  const rows = await q.query<{ count: string }>(
    "SELECT COUNT(*) AS count FROM corporation_officers o JOIN members m ON m.id = o.member_id WHERE o.corporation_id = $1 AND o.role = 'director' AND m.status = 'active'",
    [corpId],
  );
  return Number(rows.rows[0]?.count ?? 0);
}

async function businessDebtSummary(q: Queryable, corpId: string, excludeLoanId?: string) {
  const loanRows = excludeLoanId
    ? await q.query<{ total: string; count: string }>(
        "SELECT COALESCE(SUM(balance_cents), 0) AS total, COUNT(*) AS count FROM loans WHERE corporation_id = $1 AND product = 'business' AND id <> $2 AND status IN ('active','cheque_pending')",
        [corpId, excludeLoanId],
      )
    : await q.query<{ total: string; count: string }>(
        "SELECT COALESCE(SUM(balance_cents), 0) AS total, COUNT(*) AS count FROM loans WHERE corporation_id = $1 AND product = 'business' AND status IN ('active','cheque_pending')",
        [corpId],
      );
  return {
    debtCents: Number(loanRows.rows[0]?.total ?? 0),
    activeLoans: Number(loanRows.rows[0]?.count ?? 0),
  };
}

async function loanParties(q: Queryable, loan: LoanRow): Promise<string[]> {
  if (loan.product === "business") {
    const ids = new Set<string>();
    if (loan.applying_member_id) ids.add(loan.applying_member_id);
    if (loan.corporation_id) {
      const rows = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1", [loan.corporation_id]);
      for (const row of rows.rows) ids.add(row.member_id);
    }
    return [...ids];
  }
  return loan.member_id ? [loan.member_id] : [];
}

async function notifyLoanParties(q: Queryable, loan: LoanRow, kind: string, title: string, body: string) {
  for (const id of await loanParties(q, loan)) await notify(q, id, kind, title, body);
}

function loanStatusText(status: string): string {
  return status.replace(/_/g, " ");
}

export function loanView(row: LoanRow, now = new Date(), extra: { schedule?: ScheduleRow[]; payments?: LoanPaymentRow[]; earlyFeeCents?: number } = {}) {
  const principal = Number(row.principal_cents);
  const balance = Number(row.balance_cents);
  const accrued = Number(row.accrued_interest_cents);
  const fees = Number(row.fees_cents);
  const aprBps = Number(row.apr_bps);
  const termMonths = Number(row.term_months);
  const payment = Number(row.payment_cents);
  const earlyFee = row.status === "active" ? (row.product === "business" ? 0 : (extra.earlyFeeCents ?? (row.tier_id === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS))) : 0;
  const payoff = balance + accrued + fees + earlyFee;
  return {
    id: row.id,
    member_id: row.member_id,
    handle: row.handle ?? null,
    product: row.product,
    product_name: row.product === "business" ? "EUC Business Loan" : "EUC Personal Loan",
    corporation_id: row.corporation_id,
    corporation_name: row.corporation_name ?? null,
    applying_member_id: row.applying_member_id,
    applying_handle: row.applying_handle ?? null,
    borrower_label: row.product === "business" ? (row.corporation_name ?? row.corporation_id ?? "Corporation") : (row.handle ?? row.member_id ?? "Member"),
    payout_method_label: row.payout_method === "cheque" ? "certified cheque" : row.product === "business" ? "corporation Treasury Account" : "checking",
    payments_paused_this_year: Number(row.pause_months_used ?? 0),
    pause_year: row.pause_year ?? null,
    status: row.status,
    status_label: loanStatusText(row.status),
    principal_cents: principal,
    principal: formatMoney(principal),
    balance_cents: balance,
    balance_left: formatMoney(balance),
    apr_bps: aprBps,
    apr_percent: (aprBps / 100).toFixed(2) + "%",
    term_months: termMonths,
    purpose: row.purpose,
    payout_method: row.payout_method,
    payment_cents: payment,
    monthly_payment: formatMoney(payment),
    accrued_interest_cents: accrued,
    accrued_interest: formatMoney(accrued),
    fees_cents: fees,
    fees: formatMoney(fees),
    early_payoff_fee_cents: earlyFee,
    early_payoff_fee: formatMoney(earlyFee),
    payoff_cents: payoff,
    payoff: formatMoney(payoff),
    missed_payments: Number(row.missed_payments ?? 0),
    on_time_payments: Number(row.on_time_payments ?? 0),
    next_due_at: row.next_due_at,
    next_due_date: row.next_due_at ? dateOnly(row.next_due_at) : null,
    opened_at: row.opened_at,
    approved_at: row.approved_at,
    disbursed_at: row.disbursed_at,
    defaulted_at: row.defaulted_at,
    closed_at: row.closed_at,
    plan_note: row.plan_note,
    staff_note: row.staff_note,
    cheque_id: row.cheque_id,
    schedule: (extra.schedule ?? []).map((s) => ({
      id: Number(s.id),
      due_date: dateOnly(s.due_date),
      payment_cents: Number(s.payment_cents),
      payment: formatMoney(Number(s.payment_cents)),
      principal_paid_cents: Number(s.principal_paid_cents),
      interest_paid_cents: Number(s.interest_paid_cents),
      fee_paid_cents: Number(s.fee_paid_cents),
      status: s.status,
      paid_at: s.paid_at,
    })),
    payments: (extra.payments ?? []).map((p) => ({
      id: p.id,
      kind: p.kind,
      amount_cents: Number(p.amount_cents),
      amount: formatMoney(Number(p.amount_cents)),
      principal_cents: Number(p.principal_cents),
      interest_cents: Number(p.interest_cents),
      fee_cents: Number(p.fee_cents),
      tx_id: p.tx_id,
      created_at: p.created_at,
    })),
  };
}

async function scheduleFor(q: Queryable, loanIds: string[]): Promise<Map<string, ScheduleRow[]>> {
  const map = new Map<string, ScheduleRow[]>();
  if (!loanIds.length) return map;
  const rows = await q.query<ScheduleRow>("SELECT * FROM loan_schedule WHERE loan_id = ANY($1::text[]) ORDER BY due_date ASC, id ASC", [loanIds]);
  for (const row of rows.rows) {
    const list = map.get(row.loan_id) ?? [];
    list.push(row);
    map.set(row.loan_id, list);
  }
  return map;
}

async function paymentsFor(q: Queryable, loanIds: string[]): Promise<Map<string, LoanPaymentRow[]>> {
  const map = new Map<string, LoanPaymentRow[]>();
  if (!loanIds.length) return map;
  const rows = await q.query<LoanPaymentRow>("SELECT * FROM loan_payments WHERE loan_id = ANY($1::text[]) ORDER BY created_at DESC, id DESC", [loanIds]);
  for (const row of rows.rows) {
    const list = map.get(row.loan_id) ?? [];
    list.push(row);
    map.set(row.loan_id, list);
  }
  return map;
}

export async function listLoans(db: Db, memberId: string, now = new Date()) {
  const member = await memberRow(db, memberId);
  const rows = await db.query<LoanRow>("SELECT * FROM loans WHERE member_id = $1 ORDER BY opened_at DESC, id DESC", [memberId]);
  const ids = rows.rows.map((r) => r.id);
  const [schedules, payments] = await Promise.all([scheduleFor(db, ids), paymentsFor(db, ids)]);
  const debt = await debtSummary(db, memberId);
  const limit = debtLimitForMember(member.credit_score, member.debt_limit_override_cents);
  const checks = await db.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'checking' AND status <> 'closed' ORDER BY opened_at, id", [memberId]);
  const savings = await db.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'savings' AND status <> 'closed' ORDER BY opened_at, id", [memberId]);
  const accounts = [...checks.rows, ...savings.rows];
  const earlyFee = member.tier === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS;
  return {
    loans: rows.rows.map((row) =>
      loanView({ ...row, tier_id: member.tier }, now, {
        schedule: schedules.get(row.id),
        payments: payments.get(row.id),
        earlyFeeCents: earlyFee,
      }),
    ),
    summary: {
      credit_score: member.credit_score,
      tier_id: member.tier,
      total_debt_cents: debt.totalDebtCents,
      total_debt: formatMoney(debt.totalDebtCents),
      loan_debt_cents: debt.loanDebtCents,
      credit_debt_cents: debt.creditDebtCents,
      credit_debt: formatMoney(debt.creditDebtCents),
      debt_limit_cents: limit,
      debt_limit: formatMoney(limit),
      debt_limit_override_cents: member.debt_limit_override_cents,
      debt_limit_overridden: member.debt_limit_override_cents !== null,
      available_debt_cents: Math.max(0, limit - debt.totalDebtCents),
      available_debt: formatMoney(Math.max(0, limit - debt.totalDebtCents)),
      active_loans: debt.activeLoans,
      max_active_loans: PERSONAL_LOAN_MAX_ACTIVE,
      auto_approval_limit_cents: autoApprovalLimitCents(member.credit_score),
      auto_approval_limit: formatMoney(autoApprovalLimitCents(member.credit_score)),
      early_payoff_fee_cents: earlyFee,
      early_payoff_fee: formatMoney(earlyFee),
    },
    options: {
      min_cents: PERSONAL_LOAN_MIN_CENTS,
      min: formatMoney(PERSONAL_LOAN_MIN_CENTS),
      max_cents: PERSONAL_LOAN_MAX_CENTS,
      max: formatMoney(PERSONAL_LOAN_MAX_CENTS),
      terms: [...LOAN_TERMS_MONTHS],
      late_fee_min_cents: PERSONAL_LOAN_LATE_FEE_MIN_CENTS,
      late_fee_percent: 2,
      grace_days: PERSONAL_LOAN_GRACE_DAYS,
    },
    accounts: accounts.map(accountView),
    pending_cheques: rows.rows
      .filter((r) => r.status === "cheque_pending")
      .map((r) => ({ id: r.id, amount_cents: Number(r.principal_cents), amount: formatMoney(Number(r.principal_cents)) })),
  };
}

export async function quoteLoan(db: Db, input: { memberId: string; amountCents?: unknown; termMonths?: unknown }) {
  const amount = validateAmount(input.amountCents);
  const term = validateTerm(input.termMonths);
  const member = await memberRow(db, input.memberId);
  const aprBps = personalAprBps(member.credit_score, member.tier, amount, term);
  const preview = loanRepaymentPreview(amount, aprBps, term);
  return {
    amount_cents: amount,
    amount: formatMoney(amount),
    term_months: term,
    apr_bps: aprBps,
    apr_percent: (aprBps / 100).toFixed(2) + "%",
    ...preview,
    auto_approval_limit_cents: autoApprovalLimitCents(member.credit_score),
    debt_limit_cents: debtLimitForMember(member.credit_score, member.debt_limit_override_cents),
  };
}

async function createScheduleRows(q: Queryable, loanId: string, start: Date, termMonths: number, paymentCents: number) {
  for (let i = 1; i <= termMonths; i++) {
    const due = addMonthsUtc(start, i);
    await q.query("INSERT INTO loan_schedule (loan_id, due_date, payment_cents) VALUES ($1,$2,$3) ON CONFLICT (loan_id, due_date) DO NOTHING", [loanId, utcDate(due), paymentCents]);
  }
}

async function activateLoanTx(q: Queryable, loan: LoanRow, now: Date): Promise<LoanRow> {
  const principal = Number(loan.principal_cents);
  const termMonths = Number(loan.term_months);
  const payment = Number(loan.payment_cents);
  const firstDue = addMonthsUtc(now, 1);
  await q.query(
    "UPDATE loans SET status = 'active', disbursed_at = $2, balance_cents = $3, accrued_interest_cents = 0, fees_cents = 0, missed_payments = 0, on_time_payments = 0, last_accrual_date = $4, next_due_at = $5, closed_at = NULL, defaulted_at = NULL WHERE id = $1",
    [loan.id, now, principal, utcDate(now), firstDue],
  );
  await createScheduleRows(q, loan.id, now, termMonths, payment);
  return (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [loan.id])).rows[0];
}

async function approveLoanTx(q: Queryable, loan: LoanRow, opts: { amountCents: number; note?: string; staffId?: string | null; now: Date }) {
  if (loan.status !== "pending_review") fail("loan_closed", "This loan request was already decided", 409);
  const amount = validateAmount(opts.amountCents);
  if (amount > Number(loan.principal_cents)) fail("invalid", "A lower offer cannot be more than the amount requested");
  const member = await memberRow(q, loan.member_id ?? "");
  if (member.status !== "active") fail("forbidden", "This membership is not active", 403);
  const debt = await debtSummary(q, member.id, loan.id);
  if (debt.activeLoans >= PERSONAL_LOAN_MAX_ACTIVE) fail("loan_limit", `A member can hold at most ${PERSONAL_LOAN_MAX_ACTIVE} active personal loans`, 409);
  const limit = debtLimitForMember(member.credit_score, member.debt_limit_override_cents);
  if (debt.totalDebtCents + amount > limit) fail("debt_limit", `The total debt limit for this credit score is ${formatMoney(limit)}`, 409);
  const term = validateTerm(loan.term_months);
  const aprBps = personalAprBps(member.credit_score, member.tier, amount, term);
  const payment = monthlyPaymentCents(amount, aprBps, term);
  const note = String(opts.note ?? "").trim().slice(0, 300);
  const payout = loan.payout_method === "cheque" ? "cheque" : "checking";
  const nextStatus = payout === "checking" ? "active" : "cheque_pending";
  await q.query(
    "UPDATE loans SET principal_cents = $2, balance_cents = $2, apr_bps = $3, payment_cents = $4, status = $5, approved_at = $6, staff_note = CASE WHEN $7 = '' THEN staff_note ELSE $7 END WHERE id = $1",
    [loan.id, amount, aprBps, payment, nextStatus, opts.now, note],
  );
  let updated = (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [loan.id])).rows[0];
  if (payout === "checking") {
    const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [loan.account_id]);
    const account = accountRows.rows[0];
    if (!account || account.kind !== "checking" || account.member_id !== member.id) fail("account_not_found", "Checking account not found", 404);
    if (account.status !== "open") fail("account_frozen", "This checking account cannot receive the loan right now", 403);
    await post(q, {
      kind: "loan_disbursement",
      memo: `Loan ${loan.id} to checking`,
      legs: [{ account: account.id, amount }, { account: GL.loans, amount: -amount }],
      actor: opts.staffId ? { type: "staff", id: opts.staffId } : { type: "system", id: "credify" },
      now: opts.now,
    });
    updated = await activateLoanTx(q, updated, opts.now);
    await notify(q, member.id, "loan_approved", "Personal loan approved", `Loan ${loan.id} for ${formatMoney(amount)} at ${(aprBps / 100).toFixed(2)}% APR is active. Monthly payment ${formatMoney(payment)}. The money went to checking account ${account.id}.`);
  } else {
    await notify(q, member.id, "loan_approved", "Personal loan approved", `Loan ${loan.id} for ${formatMoney(amount)} at ${(aprBps / 100).toFixed(2)}% APR is approved. Sign in at an ATM with a printer to print your loan cheque. Interest starts when the cheque is printed.`);
  }
  await addEvent(q, {
    kind: "loan_approved",
    title: "Personal loan approved",
    body: `Loan ${loan.id} for ${formatMoney(amount)} at ${(aprBps / 100).toFixed(2)}% APR${payout === "cheque" ? " (cheque pending)" : ""}.`,
    memberId: member.id,
  });
  return { loan: updated, member, aprBps, payment, amount };
}

async function approveBusinessLoanTx(q: Queryable, loan: LoanRow, opts: { amountCents: number; note?: string; staffId?: string | null; now: Date }) {
  if (loan.status !== "pending_review") fail("loan_closed", "This loan request was already decided", 409);
  if (loan.product !== "business" || !loan.corporation_id) fail("loan_not_found", "Business loan not found", 404);
  const amount = validateAmount(opts.amountCents, BUSINESS_LOAN_MIN_CENTS, BUSINESS_LOAN_MAX_CENTS);
  if (amount > Number(loan.principal_cents)) fail("invalid", "A lower offer cannot be more than the amount requested");
  const corpRows = await q.query<CorpLoanRow>("SELECT id, name, treasury_account_id, status, flagged FROM corporations WHERE id = $1", [loan.corporation_id]);
  const corp = corpRows.rows[0];
  if (!corp) fail("corp_not_found", "Corporation not found", 404);
  if (corp.status !== "active") fail("forbidden", "This corporation is not active", 403);
  if ((await activeDirectorCount(q, corp.id)) < 1) fail("last_director", "The corporation needs at least one active director", 409);
  const officer = await memberRow(q, loan.applying_member_id ?? "");
  if (officer.status !== "active") fail("forbidden", "The applying officer is not an active member", 403);
  const debt = await businessDebtSummary(q, corp.id, loan.id);
  if (debt.activeLoans >= BUSINESS_LOAN_MAX_ACTIVE) fail("loan_limit", `A corporation can hold at most ${BUSINESS_LOAN_MAX_ACTIVE} active business loans`, 409);
  const limit = totalBusinessDebtLimitCents(officer.credit_score, officer.debt_limit_override_cents);
  if (debt.debtCents + amount > limit) fail("debt_limit", `The total business debt limit for this credit score is ${formatMoney(limit)}`, 409);
  const term = validateTerm(loan.term_months);
  const aprBps = businessAprBps(officer.credit_score, officer.tier, amount, term);
  const payment = monthlyPaymentCents(amount, aprBps, term);
  const note = String(opts.note ?? "").trim().slice(0, 300);
  const payout = loan.payout_method === "cheque" ? "cheque" : "treasury";
  const nextStatus = payout === "treasury" ? "active" : "cheque_pending";
  await q.query(
    "UPDATE loans SET principal_cents = $2, balance_cents = $2, apr_bps = $3, payment_cents = $4, status = $5, approved_at = $6, staff_note = CASE WHEN $7 = '' THEN staff_note ELSE $7 END WHERE id = $1",
    [loan.id, amount, aprBps, payment, nextStatus, opts.now, note],
  );
  let updated = (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [loan.id])).rows[0];
  if (payout === "treasury") {
    const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [loan.account_id]);
    const account = accountRows.rows[0];
    if (!account || account.corporation_id !== corp.id || account.kind !== "checking") fail("account_not_found", "Corporation Treasury Account not found", 404);
    if (account.status === "closed") fail("account_closed", "This Treasury Account is closed", 409);
    await post(q, {
      kind: "loan_disbursement",
      memo: `Business loan ${loan.id} to treasury`,
      legs: [{ account: account.id, amount }, { account: GL.loans, amount: -amount }],
      actor: opts.staffId ? { type: "staff", id: opts.staffId } : { type: "system", id: "credify" },
      now: opts.now,
    });
    updated = await activateLoanTx(q, updated, opts.now);
    await notifyLoanParties(q, updated, "loan_approved", "Business loan approved", `Business loan ${loan.id} for ${corp.name} for ${formatMoney(amount)} at ${(aprBps / 100).toFixed(2)}% APR is active. Monthly payment ${formatMoney(payment)} from Treasury Account ${account.id}.`);
  } else {
    await notifyLoanParties(q, updated, "loan_approved", "Business loan approved", `Business loan ${loan.id} for ${corp.name} for ${formatMoney(amount)} at ${(aprBps / 100).toFixed(2)}% APR is approved. The applying officer must sign in at an ATM with a printer to print the loan cheque. Interest starts when the cheque is printed.`);
  }
  await addEvent(q, {
    kind: "loan_approved",
    title: "Business loan approved",
    body: `Business loan ${loan.id} for ${corp.name} for ${formatMoney(amount)} at ${(aprBps / 100).toFixed(2)}% APR${payout === "cheque" ? " (cheque pending)" : ""}.`,
    memberId: loan.applying_member_id,
  });
  return { loan: updated, member: officer, corp, aprBps, payment, amount };
}

export async function applyLoan(
  db: Db,
  input: { memberId: string; amountCents?: unknown; purpose?: unknown; termMonths?: unknown; payoutMethod?: unknown; now?: Date },
) {
  const amount = validateAmount(input.amountCents);
  const term = validateTerm(input.termMonths);
  const purpose = String(input.purpose ?? "").trim();
  if (purpose.length < 2 || purpose.length > 140) fail("invalid", "Enter a purpose for the loan (2 to 140 characters)");
  const payout = validatePayout(input.payoutMethod);
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const member = await memberRow(q, input.memberId);
    if (member.status !== "active") fail("forbidden", "This membership is not active", 403);
    const checking = await q.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'checking' AND status = 'open' ORDER BY opened_at, id LIMIT 1", [input.memberId]);
    if (!checking.rows[0]) fail("account_not_found", "Open a checking account before you apply for a loan", 404);
    const debt = await debtSummary(q, input.memberId);
    if (debt.activeLoans >= PERSONAL_LOAN_MAX_ACTIVE) fail("loan_limit", `You can hold at most ${PERSONAL_LOAN_MAX_ACTIVE} active personal loans`, 409);
    const limit = debtLimitForMember(member.credit_score, member.debt_limit_override_cents);
    const aprBps = personalAprBps(member.credit_score, member.tier, amount, term);
    const preview = loanRepaymentPreview(amount, aprBps, term);
    const id = newId("LN", 6);
    let status = "pending_review";
    let note = "";
    if (member.credit_score < 520) {
      status = "declined";
      note = "Declined at once by Credify. The credit score is below 520.";
    } else if (amount <= autoApprovalLimitCents(member.credit_score) && debt.totalDebtCents + amount <= limit) {
      status = "pending_review";
    }
    const inserted = await q.query<LoanRow>(
      "INSERT INTO loans (id, member_id, account_id, product, status, principal_cents, balance_cents, apr_bps, term_months, purpose, payout_method, payment_cents, staff_note) VALUES ($1,$2,$3,'personal',$4,$5,$5,$6,$7,$8,$9,$10,$11) RETURNING *",
      [id, input.memberId, checking.rows[0].id, status, amount, aprBps, term, purpose, payout, preview.monthly_payment_cents, note],
    );
    let row = inserted.rows[0];
    if (status === "pending_review" && amount <= autoApprovalLimitCents(member.credit_score) && debt.totalDebtCents + amount <= limit) {
      const approved = await approveLoanTx(q, row, { amountCents: amount, note: "Approved at once by Credify.", staffId: null, now });
      row = approved.loan;
    } else if (status === "declined") {
      await notify(q, input.memberId, "loan_declined", "Personal loan declined", `Loan request ${id} for ${formatMoney(amount)} was declined by Credify. Your credit score is below 520.`);
    } else {
      await notify(q, input.memberId, "loan_application", "Loan request received", `Your request ${id} for ${formatMoney(amount)} over ${term} months is with staff for review.`);
    }
    const schedule = await scheduleFor(q, [id]);
    return {
      loan: loanView({ ...row, tier_id: member.tier, handle: member.handle }, now, {
        schedule: schedule.get(id),
        earlyFeeCents: member.tier === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS,
      }),
      decision: row.status === "pending_review" ? "review" : row.status === "declined" ? "declined" : row.status === "cheque_pending" ? "cheque_pending" : "approved",
      apr_bps: Number(row.apr_bps),
      apr_percent: (Number(row.apr_bps) / 100).toFixed(2) + "%",
      ...loanRepaymentPreview(amount, Number(row.apr_bps), term),
    };
  });
}

export async function getLoan(db: Db, memberId: string, loanId: string, now = new Date()) {
  const member = await memberRow(db, memberId);
  const rows = await db.query<LoanRow>("SELECT * FROM loans WHERE id = $1 AND member_id = $2", [loanId, memberId]);
  const row = rows.rows[0];
  if (!row) fail("loan_not_found", "Loan not found", 404);
  const [schedules, payments] = await Promise.all([scheduleFor(db, [row.id]), paymentsFor(db, [row.id])]);
  return {
    loan: loanView({ ...row, tier_id: member.tier, handle: member.handle }, now, {
      schedule: schedules.get(row.id),
      payments: payments.get(row.id),
      earlyFeeCents: member.tier === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS,
    }),
  };
}

export async function withdrawLoanApplication(db: Db, input: { memberId: string; id: string }) {
  const res = await db.query("UPDATE loans SET status = 'withdrawn', closed_at = now() WHERE id = $1 AND member_id = $2 AND status = 'pending_review'", [input.id, input.memberId]);
  if (res.rowCount === 0) fail("loan_not_found", "Open loan request not found", 404);
  return { id: input.id, status: "withdrawn" };
}

function validateBusinessPayout(value: unknown): "treasury" | "cheque" {
  const text = String(value ?? "treasury");
  if (text === "treasury" || text === "checking") return "treasury";
  if (text !== "cheque") fail("invalid", "Pick the Treasury Account or a certified cheque");
  return "cheque";
}

export async function listBusinessLoans(db: Db, corpId: string, memberId: string, now = new Date()) {
  const q = db;
  const corp = await businessOfficer(q, corpId, memberId);
  const officer = await memberRow(q, memberId);
  const rows = await q.query<LoanRow>(
    "SELECT l.*, c.name AS corporation_name, am.handle AS applying_handle FROM loans l JOIN corporations c ON c.id = l.corporation_id LEFT JOIN members am ON am.id = l.applying_member_id WHERE l.corporation_id = $1 AND l.product = 'business' ORDER BY l.opened_at DESC, l.id DESC",
    [corpId],
  );
  const ids = rows.rows.map((r) => r.id);
  const [schedules, payments] = await Promise.all([scheduleFor(q, ids), paymentsFor(q, ids)]);
  const debt = await businessDebtSummary(q, corpId);
  const limit = totalBusinessDebtLimitCents(officer.credit_score, officer.debt_limit_override_cents);
  const autoLimit = businessAutoApprovalLimitCents(officer.credit_score);
  const treasuryRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [corp.treasury_account_id]);
  const treasury = treasuryRows.rows[0];
  if (!treasury) fail("account_not_found", "Corporation treasury not found", 404);
  const chequeRows = await q.query<{ id: string; amount_cents: string; memo: string; issued_at: string | Date; status: string }>(
    "SELECT id, amount_cents, memo, issued_at, status FROM cheques WHERE payee_corporation_id = $1 AND kind = 'certified' AND status = 'outstanding' ORDER BY issued_at DESC",
    [corpId],
  );
  return {
    corporation: {
      id: corp.id,
      name: corp.name,
      role: corp.role,
      status: corp.status,
      flagged: corp.flagged,
      treasury: accountView(treasury),
    },
    loans: rows.rows.map((row) =>
      loanView({ ...row, tier_id: officer.tier }, now, { schedule: schedules.get(row.id), payments: payments.get(row.id), earlyFeeCents: 0 }),
    ),
    summary: {
      credit_score: officer.credit_score,
      tier_id: officer.tier,
      business_debt_cents: debt.debtCents,
      business_debt: formatMoney(debt.debtCents),
      debt_limit_cents: limit,
      debt_limit: formatMoney(limit),
      debt_limit_override_cents: officer.debt_limit_override_cents,
      debt_limit_overridden: officer.debt_limit_override_cents !== null,
      available_debt_cents: Math.max(0, limit - debt.debtCents),
      available_debt: formatMoney(Math.max(0, limit - debt.debtCents)),
      active_loans: debt.activeLoans,
      max_active_loans: BUSINESS_LOAN_MAX_ACTIVE,
      auto_approval_limit_cents: autoLimit,
      auto_approval_limit: formatMoney(autoLimit),
      early_payoff_fee_cents: 0,
      early_payoff_fee: formatMoney(0),
      pause_max_months: BUSINESS_LOAN_PAUSE_MAX_MONTHS,
    },
    options: {
      min_cents: BUSINESS_LOAN_MIN_CENTS,
      min: formatMoney(BUSINESS_LOAN_MIN_CENTS),
      max_cents: BUSINESS_LOAN_MAX_CENTS,
      max: formatMoney(BUSINESS_LOAN_MAX_CENTS),
      terms: [...LOAN_TERMS_MONTHS],
      late_fee_min_cents: BUSINESS_LOAN_LATE_FEE_MIN_CENTS,
      late_fee_percent: 1,
      grace_days: BUSINESS_LOAN_GRACE_DAYS,
      pause_max_months: BUSINESS_LOAN_PAUSE_MAX_MONTHS,
    },
    pending_cheques: chequeRows.rows.map((c) => ({ id: c.id, amount_cents: Number(c.amount_cents), amount: formatMoney(Number(c.amount_cents)), memo: c.memo, issued_at: c.issued_at, status: c.status })),
  };
}

export async function quoteBusinessLoan(db: Db, input: { memberId: string; corpId: string; amountCents?: unknown; termMonths?: unknown }) {
  const amount = validateAmount(input.amountCents, BUSINESS_LOAN_MIN_CENTS, BUSINESS_LOAN_MAX_CENTS);
  const term = validateTerm(input.termMonths);
  const corp = await businessOfficer(db, input.corpId, input.memberId);
  const officer = await memberRow(db, input.memberId);
  const aprBps = businessAprBps(officer.credit_score, officer.tier, amount, term);
  const preview = loanRepaymentPreview(amount, aprBps, term);
  const debt = await businessDebtSummary(db, corp.id);
  return {
    amount_cents: amount,
    amount: formatMoney(amount),
    term_months: term,
    apr_bps: aprBps,
    apr_percent: (aprBps / 100).toFixed(2) + "%",
    ...preview,
    auto_approval_limit_cents: businessAutoApprovalLimitCents(officer.credit_score),
    debt_limit_cents: totalBusinessDebtLimitCents(officer.credit_score, officer.debt_limit_override_cents),
    business_debt_cents: debt.debtCents,
    available_debt_cents: Math.max(0, totalBusinessDebtLimitCents(officer.credit_score, officer.debt_limit_override_cents) - debt.debtCents),
  };
}

export async function applyBusinessLoan(
  db: Db,
  input: { memberId: string; corpId: string; amountCents?: unknown; purpose?: unknown; termMonths?: unknown; payoutMethod?: unknown; now?: Date },
) {
  const amount = validateAmount(input.amountCents, BUSINESS_LOAN_MIN_CENTS, BUSINESS_LOAN_MAX_CENTS);
  const term = validateTerm(input.termMonths);
  const purpose = String(input.purpose ?? "").trim();
  if (purpose.length < 2 || purpose.length > 140) fail("invalid", "Enter a purpose for the loan (2 to 140 characters)");
  const payout = validateBusinessPayout(input.payoutMethod);
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const officer = await memberRow(q, input.memberId);
    if (officer.status !== "active") fail("forbidden", "This membership is not active", 403);
    const corp = await businessOfficer(q, input.corpId, input.memberId, ["director", "treasurer"]);
    if (corp.status !== "active") fail("forbidden", "This corporation is not active", 403);
    if (corp.flagged) fail("corp_flagged", "This corporation has a loan in default. Staff must review it before it can borrow again.", 409);
    if ((await activeDirectorCount(q, corp.id)) < 1) fail("last_director", "The corporation needs at least one active director", 409);
    const debt = await businessDebtSummary(q, corp.id);
    if (debt.activeLoans >= BUSINESS_LOAN_MAX_ACTIVE) fail("loan_limit", `A corporation can hold at most ${BUSINESS_LOAN_MAX_ACTIVE} active business loans`, 409);
    const limit = totalBusinessDebtLimitCents(officer.credit_score, officer.debt_limit_override_cents);
    if (debt.debtCents + amount > limit) fail("debt_limit", `The total business debt limit for this credit score is ${formatMoney(limit)}`, 409);
    const treasuryRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [corp.treasury_account_id]);
    const treasury = treasuryRows.rows[0];
    if (!treasury || treasury.corporation_id !== corp.id) fail("account_not_found", "Corporation Treasury Account not found", 404);
    if (payout === "treasury" && treasury.status === "closed") fail("account_closed", "The Treasury Account is closed", 409);
    const aprBps = businessAprBps(officer.credit_score, officer.tier, amount, term);
    const preview = loanRepaymentPreview(amount, aprBps, term);
    const id = newId("LN", 6);
    const inserted = await q.query<LoanRow>(
      "INSERT INTO loans (id, member_id, corporation_id, applying_member_id, account_id, product, status, principal_cents, balance_cents, apr_bps, term_months, purpose, payout_method, payment_cents) VALUES ($1,NULL,$2,$3,$4,'business','pending_review',$5,$5,$6,$7,$8,$9,$10) RETURNING *",
      [id, corp.id, input.memberId, treasury.id, amount, aprBps, term, purpose, payout, preview.monthly_payment_cents],
    );
    let row = inserted.rows[0];
    const autoLimit = businessAutoApprovalLimitCents(officer.credit_score);
    if (autoLimit > 0 && amount <= autoLimit) {
      const approved = await approveBusinessLoanTx(q, row, { amountCents: amount, note: "Approved at once by Credify.", staffId: null, now });
      row = approved.loan;
    } else {
      await notifyLoanParties(q, row, "loan_application", "Business loan request received", `Business loan request ${id} for ${corp.name} for ${formatMoney(amount)} over ${term} months is with staff for review.`);
      await addEvent(q, { kind: "loan_application", title: "Business loan request", body: `Business loan request ${id} for ${corp.name} for ${formatMoney(amount)} over ${term} months.`, memberId: input.memberId });
    }
    const schedule = await scheduleFor(q, [id]);
    return {
      loan: loanView({ ...row, tier_id: officer.tier, handle: officer.handle, corporation_name: corp.name, applying_handle: officer.handle }, now, {
        schedule: schedule.get(id),
        earlyFeeCents: 0,
      }),
      decision: row.status === "pending_review" ? "review" : row.status === "declined" ? "declined" : row.status === "cheque_pending" ? "cheque_pending" : "approved",
      apr_bps: Number(row.apr_bps),
      apr_percent: (Number(row.apr_bps) / 100).toFixed(2) + "%",
      ...loanRepaymentPreview(amount, Number(row.apr_bps), term),
    };
  });
}

export async function withdrawBusinessLoan(db: Db, input: { memberId: string; corpId: string; id: string; now?: Date }) {
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    await businessOfficer(q, input.corpId, input.memberId, ["director", "treasurer"]);
    const res = await q.query("UPDATE loans SET status = 'withdrawn', closed_at = $3 WHERE id = $1 AND corporation_id = $2 AND product = 'business' AND status = 'pending_review'", [input.id, input.corpId, now]);
    if (res.rowCount === 0) fail("loan_not_found", "Open business loan request not found", 404);
    return { id: input.id, status: "withdrawn" };
  });
}

export async function payBusinessLoan(
  db: Db,
  input: { memberId: string; corpId: string; loanId: string; fromAccount?: unknown; amountCents?: unknown; idempotencyKey?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const rawKey = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 && input.idempotencyKey.length <= 100 ? input.idempotencyKey : null;
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const corp = await businessOfficer(q, input.corpId, input.memberId, ["director", "treasurer"]);
    const rows = await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1 AND corporation_id = $2 AND product = 'business' FOR UPDATE", [input.loanId, corp.id]);
    const loan = rows.rows[0];
    if (!loan) fail("loan_not_found", "Business loan not found", 404);
    if (loan.status !== "active") fail("loan_closed", loan.status === "paid" ? "This loan is already paid" : "This loan is not active", 409);
    const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? loan.account_id)]);
    const account = accountRows.rows[0];
    if (!account || account.kind === "gl") fail("account_not_found", "Treasury Account not found", 404);
    if (account.corporation_id !== corp.id) fail("forbidden", "Only the corporation Treasury Account can pay this loan", 403);
    if (account.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    if (Number(account.balance_cents) < amount) fail("insufficient_funds", "Insufficient funds");
    const key = rawKey ? `loanpay:${loan.id}:${rawKey}` : null;
    const res = await makeLoanPaymentTx(q, loan, { account, amountCents: amount, kind: "extra", idempotencyKey: key, actor: { type: "member", id: input.memberId }, now });
    await addEvent(q, { kind: res.payoff ? "loan_payoff" : "loan_payment", title: res.payoff ? "Business loan paid off" : "Business loan payment", body: `Business loan ${loan.id} for ${corp.name}: ${formatMoney(amount)} paid from ${account.id}.`, memberId: input.memberId });
    return res;
  });
}

async function accrueLoanTx(q: Queryable, loan: LoanRow, now: Date): Promise<LoanRow> {
  if (loan.status !== "active" || Number(loan.balance_cents) <= 0) return loan;
  const today = utcDate(now);
  if (!loan.last_accrual_date) {
    const updated = (await q.query<LoanRow>("UPDATE loans SET last_accrual_date = $2 WHERE id = $1 RETURNING *", [loan.id, today])).rows[0];
    return updated;
  }
  const days = daysBetweenDates(loan.last_accrual_date, today);
  if (days <= 0) return loan;
  const daily = Math.floor((Number(loan.balance_cents) * Number(loan.apr_bps)) / 10000 / 365);
  const add = daily * days;
  const updated = (await q.query<LoanRow>("UPDATE loans SET accrued_interest_cents = accrued_interest_cents + $2, last_accrual_date = $3 WHERE id = $1 RETURNING *", [loan.id, add, today])).rows[0];
  return updated;
}

interface PaymentOptions {
  account: AccountRow;
  amountCents: number;
  kind: "scheduled" | "extra" | "payoff" | "staff";
  scheduleId?: number | null;
  idempotencyKey?: string | null;
  actor?: { type: string; id: string } | null;
  now: Date;
}

async function makeLoanPaymentTx(q: Queryable, loan: LoanRow, opts: PaymentOptions) {
  let current = await accrueLoanTx(q, loan, opts.now);
  if (!["active"].includes(current.status)) fail("loan_closed", "This loan is not active", 409);
  const balance = Number(current.balance_cents);
  const accrued = Number(current.accrued_interest_cents);
  const fees = Number(current.fees_cents);
  const today = utcDate(opts.now);
  const pending = await q.query<ScheduleRow>("SELECT * FROM loan_schedule WHERE loan_id = $1 AND status = 'pending' ORDER BY due_date ASC, id ASC", [current.id]);
  const hasFuture = pending.rows.length > 0;
  const isBusiness = current.product === "business";
  let tierId: string | null = null;
  if (!isBusiness && current.member_id) {
    const tier = await q.query<{ tier: string }>("SELECT COALESCE(tier_override, tier_id) AS tier FROM members WHERE id = $1", [current.member_id]);
    tierId = tier.rows[0]?.tier ?? null;
  }
  const earlyFee = isBusiness ? 0 : tierId === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS;
  const totalDue = balance + accrued + fees;
  let amount = opts.amountCents;
  let payoff = false;
  let earlyFeePaid = 0;
  if (opts.kind === "scheduled") {
    amount = Math.min(amount, totalDue);
    payoff = amount >= totalDue;
  } else if (amount >= totalDue) {
    const required = totalDue + (hasFuture ? earlyFee : 0);
    if (amount < required) fail("invalid", `A full payoff is ${formatMoney(required)} including the ${formatMoney(earlyFee)} early payoff fee`);
    if (amount > required) fail("overpayment", `You can pay at most ${formatMoney(required)}`);
    amount = required;
    payoff = true;
    earlyFeePaid = required - totalDue;
  }
  if (amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  if (!payoff && amount > totalDue) fail("overpayment", `You can pay at most ${formatMoney(totalDue)}`);
  let rem = amount - earlyFeePaid;
  const interestPaid = Math.min(accrued, rem);
  rem -= interestPaid;
  const feePaid = Math.min(fees, rem);
  rem -= feePaid;
  const principalPaid = Math.min(balance, rem);
  rem -= principalPaid;
  if (rem !== 0) fail("overpayment", "Amount is more than the loan balance");
  const legs = [
    { account: opts.account.id, amount: -amount },
    { account: GL.loans, amount: principalPaid },
    { account: GL.interestIncome, amount: interestPaid },
    { account: GL.fees, amount: feePaid + earlyFeePaid },
  ];
  const res = await post(q, {
    kind: payoff ? "loan_payoff" : "loan_payment",
    memo: opKindMemo(opts.kind, current.id),
    legs,
    idempotencyKey: opts.idempotencyKey ?? null,
    actor: opts.actor ?? { type: "system", id: "loans" },
    now: opts.now,
  });
  if (res.replayed) fail("idempotency_conflict", "That payment was already made", 409);
  const newBalance = balance - principalPaid;
  const newAccrued = accrued - interestPaid;
  const newFees = fees - feePaid;
  if (payoff || newBalance <= 0) {
    await q.query("UPDATE loans SET balance_cents = 0, accrued_interest_cents = 0, fees_cents = 0, status = 'paid', closed_at = $2, next_due_at = NULL, last_accrual_date = $3 WHERE id = $1", [current.id, opts.now, today]);
    if (opts.scheduleId) {
      await q.query("UPDATE loan_schedule SET status = 'paid', paid_at = $2, payment_cents = $3, principal_paid_cents = $4, interest_paid_cents = $5, fee_paid_cents = $6 WHERE id = $1", [opts.scheduleId, opts.now, amount, principalPaid, interestPaid, feePaid + earlyFeePaid]);
    }
    await q.query("UPDATE loan_schedule SET status = 'cancelled' WHERE loan_id = $1 AND status = 'pending'", [current.id]);
  } else {
    const next = await q.query<{ due_date: string }>("SELECT due_date::text AS due_date FROM loan_schedule WHERE loan_id = $1 AND status = 'pending' ORDER BY due_date ASC LIMIT 1", [current.id]);
    await q.query("UPDATE loans SET balance_cents = $2, accrued_interest_cents = $3, fees_cents = $4, next_due_at = $5, last_accrual_date = $6 WHERE id = $1", [current.id, newBalance, newAccrued, newFees, next.rows[0]?.due_date ?? null, today]);
    if (opts.scheduleId) {
      await q.query("UPDATE loan_schedule SET status = 'paid', paid_at = $2, principal_paid_cents = $3, interest_paid_cents = $4, fee_paid_cents = $5 WHERE id = $1", [opts.scheduleId, opts.now, principalPaid, interestPaid, feePaid]);
    }
  }
  await q.query(
    "INSERT INTO loan_payments (id, loan_id, account_id, kind, amount_cents, principal_cents, interest_cents, fee_cents, tx_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    [newId("LP", 6), current.id, opts.account.id, payoff ? "payoff" : opts.kind, amount, principalPaid, interestPaid, feePaid + earlyFeePaid, res.txId, opts.now],
  );
  if (payoff) {
    const wasEarly = hasFuture && !(opts.kind === "scheduled" && pending.rows.length === 1);
    if (wasEarly && !isBusiness && current.member_id) {
      await q.query("UPDATE members SET credit_score = LEAST(850, credit_score + 5) WHERE id = $1", [current.member_id]);
    }
    await notifyLoanParties(q, current, "loan_paid", isBusiness ? "Business loan paid off" : "Loan paid off", `${isBusiness ? `Business loan ${current.id} is` : `Loan ${current.id} is`} fully paid. Total paid now ${formatMoney(amount)}.${earlyFeePaid > 0 ? ` Early payoff fee ${formatMoney(earlyFeePaid)}.` : ""}`);
  } else if (opts.kind === "scheduled") {
    await q.query("UPDATE loans SET on_time_payments = on_time_payments + 1 WHERE id = $1", [current.id]);
    if (!isBusiness && current.member_id) {
      const otp = Number(current.on_time_payments ?? 0) + 1;
      if (otp % 6 === 0) {
        await q.query("UPDATE members SET credit_score = LEAST(850, credit_score + 2) WHERE id = $1", [current.member_id]);
        await notify(q, current.member_id, "loan_credit_score", "Credit score went up", "Six on-time loan payments added 2 points to your credit score.");
      }
    }
    await notifyLoanParties(q, current, "loan_payment", isBusiness ? "Business loan payment received" : "Loan payment received", `${isBusiness ? `Business loan ${current.id}` : `Loan ${current.id}`} payment of ${formatMoney(amount)} was taken from ${opts.account.id}. Interest ${formatMoney(interestPaid)}, principal ${formatMoney(principalPaid)}. Balance left ${formatMoney(newBalance)}.`);
  } else {
    await notifyLoanParties(q, current, "loan_payment", isBusiness ? "Extra business loan payment received" : "Extra loan payment received", `${isBusiness ? `Business loan ${current.id}` : `Loan ${current.id}`} got ${formatMoney(amount)}. Interest ${formatMoney(interestPaid)}, principal ${formatMoney(principalPaid)}. Balance left ${formatMoney(newBalance)}.`);
  }
  const after = (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [current.id])).rows[0];
  const afterAccount = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [opts.account.id])).rows[0];
  const entry = await q.query<{ id: string }>("SELECT id FROM ledger_entries WHERE tx_id = $1 AND account_id = $2 ORDER BY id ASC LIMIT 1", [res.txId, opts.account.id]);
  return {
    tx_id: res.txId,
    replayed: res.replayed,
    amount_cents: amount,
    amount: formatMoney(amount),
    principal_cents: principalPaid,
    interest_cents: interestPaid,
    fee_cents: feePaid + earlyFeePaid,
    early_fee_cents: earlyFeePaid,
    payoff,
    loan: loanView({ ...after, tier_id: tierId }, opts.now, { earlyFeeCents: earlyFee }),
    account: afterAccount ? accountView(afterAccount) : null,
    from_entry_id: entry.rows[0] ? Number(entry.rows[0].id) : null,
  };
}

function opKindMemo(kind: PaymentOptions["kind"], loanId: string): string {
  if (kind === "scheduled") return `Loan ${loanId} monthly payment`;
  if (kind === "staff") return `Loan ${loanId} staff payment`;
  return `Loan ${loanId} payment`;
}

export async function payLoan(
  db: Db,
  input: { memberId: string; loanId: string; fromAccount?: unknown; amountCents?: unknown; idempotencyKey?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const rawKey = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 && input.idempotencyKey.length <= 100 ? input.idempotencyKey : null;
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1 AND member_id = $2 FOR UPDATE", [input.loanId, input.memberId]);
    const loan = rows.rows[0];
    if (!loan) fail("loan_not_found", "Loan not found", 404);
    if (loan.status !== "active") fail("loan_closed", loan.status === "paid" ? "This loan is already paid" : "This loan is not active", 409);
    const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? "")]);
    const account = accountRows.rows[0];
    if (!account || account.kind === "gl") fail("account_not_found", "Payment account not found", 404);
    if (account.member_id !== input.memberId) fail("forbidden", "That account is not yours", 403);
    if (account.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    if (Number(account.balance_cents) < amount) fail("insufficient_funds", "Insufficient funds");
    const key = rawKey ? `loanpay:${loan.id}:${rawKey}` : null;
    const res = await makeLoanPaymentTx(q, loan, { account, amountCents: amount, kind: "extra", idempotencyKey: key, actor: { type: "member", id: input.memberId }, now });
    await addEvent(q, { kind: res.payoff ? "loan_payoff" : "loan_payment", title: res.payoff ? "Loan paid off" : "Loan payment", body: `Loan ${loan.id}: ${formatMoney(amount)} paid from ${account.id}.`, memberId: input.memberId });
    return res;
  });
}

export async function listPendingLoanCheques(db: Db, memberId: string) {
  const rows = await db.query<LoanRow>(
    "SELECT l.*, c.name AS corporation_name FROM loans l LEFT JOIN corporations c ON c.id = l.corporation_id WHERE (l.member_id = $1 OR (l.product = 'business' AND l.applying_member_id = $1)) AND l.status = 'cheque_pending' ORDER BY l.approved_at ASC, l.id ASC",
    [memberId],
  );
  return rows.rows.map((r) => ({
    id: r.id,
    amount_cents: Number(r.principal_cents),
    amount: formatMoney(Number(r.principal_cents)),
    apr_bps: Number(r.apr_bps),
    term_months: Number(r.term_months),
    product: r.product,
    corporation_name: r.corporation_name ?? null,
  }));
}

export async function printLoanCheque(db: Db, config: Config, input: { memberId: string; loanId: string; now?: Date }) {
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<LoanRow>(
      "SELECT * FROM loans WHERE id = $1 AND (member_id = $2 OR (product = 'business' AND applying_member_id = $2)) FOR UPDATE",
      [input.loanId, input.memberId],
    );
    const loan = rows.rows[0];
    if (!loan) fail("loan_not_found", "Loan not found", 404);
    if (loan.status !== "cheque_pending") fail("loan_closed", "This loan has no cheque waiting to print", 409);
    const member = await memberRow(q, input.memberId);
    if (member.status !== "active") fail("forbidden", "This membership is not active", 403);
    const isBusiness = loan.product === "business";
    let payeeCorporationId: string | null = null;
    let payeeHandle: string | null = member.handle;
    let payeeName = `@${member.handle}`;
    let corporationName: string | null = null;
    let depositNote = "Deposit it to checking in online banking or at an ATM.";
    if (isBusiness) {
      const corp = await businessOfficer(q, loan.corporation_id ?? "", input.memberId, ["director", "treasurer"]);
      payeeCorporationId = corp.id;
      payeeHandle = null;
      payeeName = corp.name;
      corporationName = corp.name;
      depositNote = "Deposit it to the corporation Treasury Account in online banking on the Business loans tab.";
    }
    const amount = Number(loan.principal_cents);
    const series = await getSetting<string>(q, "cheque_series", "2027");
    const chequeId = newId("CQ", 4);
    const payeeKey = payeeCorporationId ? `corp:${payeeCorporationId}` : member.handle;
    const sig = hmacHex(config.secret, `cheque|${chequeId}|${GL.chequesClearing}|certified|${payeeKey}|${amount}|${series}`);
    await post(q, {
      kind: "loan_disbursement",
      memo: `${isBusiness ? "Business loan" : "Loan"} ${loan.id} cheque printed`,
      legs: [{ account: GL.chequesClearing, amount }, { account: GL.loans, amount: -amount }],
      actor: { type: "member", id: input.memberId },
      now,
    });
    await q.query(
      "INSERT INTO cheques (id, issuer_account_id, payee_handle, payee_corporation_id, kind, amount_cents, memo, series, issued_at, sig) VALUES ($1,$2,$3,$4,'certified',$5,$6,$7,$8,$9)",
      [chequeId, GL.chequesClearing, payeeHandle, payeeCorporationId, amount, `Loan ${loan.id}`, series, now, sig],
    );
    await q.query("UPDATE loans SET cheque_id = $2 WHERE id = $1", [loan.id, chequeId]);
    const active = await activateLoanTx(q, loan, now);
    await notifyLoanParties(q, active, "loan_cheque", isBusiness ? "Business loan cheque printed" : "Loan cheque printed", `Certified cheque ${chequeId} for ${formatMoney(amount)} was printed for ${isBusiness ? "business " : ""}loan ${loan.id}. ${depositNote} Interest starts today.`);
    await addEvent(q, { kind: "loan_cheque", title: isBusiness ? "Business loan cheque printed" : "Loan cheque printed", body: `Cheque ${chequeId} for ${formatMoney(amount)} for loan ${loan.id}.`, memberId: member.id, source: "game" });
    return {
      loan: loanView({ ...active, tier_id: member.tier, handle: member.handle, corporation_name: corporationName, applying_handle: isBusiness ? member.handle : null }, now, { earlyFeeCents: isBusiness ? 0 : member.tier === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS }),
      cheque: {
        id: chequeId,
        issuer_handle: "Emerald Union of Credit",
        issuer_account_id: GL.chequesClearing,
        kind: "certified",
        payee_handle: payeeHandle,
        payee_corporation_id: payeeCorporationId,
        payee_name: payeeName,
        amount_cents: amount,
        amount: formatMoney(amount),
        memo: `Loan ${loan.id}`,
        series,
        issued_at: now.toISOString(),
        deposit_note: depositNote,
      },
    };
  });
}

export async function runLoanDaily(db: Db, now = new Date()) {
  const today = utcDate(now);
  const loans = await db.query<LoanRow>("SELECT * FROM loans WHERE status = 'active' AND balance_cents > 0 ORDER BY id");
  const summary = { date: today, attempted: 0, paid: 0, missed: 0, defaulted: 0, paid_cents: 0, late_fees_cents: 0 };
  for (const row of loans.rows) {
    await db.tx(async (q) => {
      let loan = (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1 FOR UPDATE", [row.id])).rows[0];
      if (!loan || loan.status !== "active") return;
      const isBusiness = loan.product === "business";
      loan = await accrueLoanTx(q, loan, now);
      const due = await q.query<ScheduleRow>("SELECT * FROM loan_schedule WHERE loan_id = $1 AND status = 'pending' AND due_date <= $2::date ORDER BY due_date ASC, id ASC LIMIT 1", [loan.id, today]);
      const schedule = due.rows[0];
      if (!schedule) return;
      const dueDate = dateOnly(schedule.due_date);
      const graceDays = isBusiness ? BUSINESS_LOAN_GRACE_DAYS : PERSONAL_LOAN_GRACE_DAYS;
      const graceDate = new Date(`${dueDate}T00:00:00.000Z`);
      graceDate.setUTCDate(graceDate.getUTCDate() + graceDays);
      const graceEnd = utcDate(graceDate);
      const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [loan.account_id]);
      const account = accountRows.rows[0];
      const ownsAccount = Boolean(account && (isBusiness ? account.corporation_id === loan.corporation_id : account.member_id === loan.member_id));
      const totalDue = Number(loan.balance_cents) + Number(loan.accrued_interest_cents) + Number(loan.fees_cents);
      const amount = Math.min(Number(schedule.payment_cents), totalDue);
      if (today <= graceEnd) {
        summary.attempted++;
        if (account && account.status === "open" && ownsAccount && Number(account.balance_cents) >= amount) {
          const res = await makeLoanPaymentTx(q, loan, { account, amountCents: amount, kind: "scheduled", scheduleId: Number(schedule.id), now });
          summary.paid++;
          summary.paid_cents += res.amount_cents;
          await addEvent(q, { kind: "loan_payment", title: isBusiness ? "Business loan payment" : "Loan payment", body: `${isBusiness ? "Business loan" : "Loan"} ${loan.id}: monthly payment of ${formatMoney(res.amount_cents)} taken from ${account.id}.`, memberId: loan.member_id ?? loan.applying_member_id });
        }
        return;
      }
      const lateFee = isBusiness
        ? Math.max(BUSINESS_LOAN_LATE_FEE_MIN_CENTS, Math.floor((Number(schedule.payment_cents) * 100) / 10000))
        : Math.max(PERSONAL_LOAN_LATE_FEE_MIN_CENTS, Math.floor((Number(schedule.payment_cents) * 200) / 10000));
      const missed = Number(loan.missed_payments ?? 0) + 1;
      await q.query("UPDATE loan_schedule SET status = 'missed' WHERE id = $1", [schedule.id]);
      const next = await q.query<{ due_date: string }>("SELECT due_date::text AS due_date FROM loan_schedule WHERE loan_id = $1 AND status = 'pending' ORDER BY due_date ASC LIMIT 1", [loan.id]);
      await q.query("UPDATE loans SET missed_payments = $2, fees_cents = fees_cents + $3, next_due_at = $4, last_accrual_date = $5 WHERE id = $1", [loan.id, missed, lateFee, next.rows[0]?.due_date ?? null, today]);
      if (!isBusiness && loan.member_id) await q.query("UPDATE members SET credit_score = GREATEST(300, credit_score - 25) WHERE id = $1", [loan.member_id]);
      summary.missed++;
      summary.late_fees_cents += lateFee;
      const missedBody = isBusiness
        ? `The ${formatMoney(Number(schedule.payment_cents))} payment for business loan ${loan.id} due ${dueDate} was not paid in the ${graceDays} day grace period. Late fee ${formatMoney(lateFee)}.`
        : `The ${formatMoney(Number(schedule.payment_cents))} payment for loan ${loan.id} due ${dueDate} was not paid in the ${graceDays} day grace period. Late fee ${formatMoney(lateFee)}. Your credit score went down 25 points.`;
      await notifyLoanParties(q, loan, "loan_missed", isBusiness ? "Business loan payment missed" : "Loan payment missed", missedBody);
      await addEvent(q, { kind: "loan_missed", title: isBusiness ? "Business loan payment missed" : "Loan payment missed", body: `${isBusiness ? "Business loan" : "Loan"} ${loan.id} missed payment due ${dueDate}. Late fee ${formatMoney(lateFee)}.`, memberId: loan.member_id ?? loan.applying_member_id });
      if (missed >= 2) {
        await q.query("UPDATE loans SET status = 'defaulted', defaulted_at = $2 WHERE id = $1", [loan.id, now]);
        if (isBusiness && loan.corporation_id) {
          const corpRows = await q.query<{ name: string }>("SELECT name FROM corporations WHERE id = $1", [loan.corporation_id]);
          const corpName = corpRows.rows[0]?.name ?? loan.corporation_id;
          await q.query("UPDATE corporations SET flagged = true WHERE id = $1", [loan.corporation_id]);
          await q.query("UPDATE accounts SET status = 'frozen' WHERE corporation_id = $1 AND status = 'open'", [loan.corporation_id]);
          await notifyLoanParties(q, loan, "loan_default", "Business loan in default", `Business loan ${loan.id} for ${corpName} is in default after ${missed} missed payments. The corporation is flagged and its Treasury Account is frozen: it can receive money but cannot send it. Officers' personal accounts are not frozen. Staff will review the loan.`);
          await addAlert(q, { kind: "loan_default", title: "Business loan default", body: `Business loan ${loan.id} for ${corpName} (${loan.corporation_id}) is in default after ${missed} missed payments. The corporation is flagged and the Treasury Account is frozen for review.`, memberId: loan.applying_member_id, accountId: loan.account_id });
          await addEvent(q, { kind: "loan_default", title: "Business loan default", body: `Business loan ${loan.id} for ${corpName} is in default. Corporation flagged and Treasury Account frozen.`, memberId: loan.member_id ?? loan.applying_member_id });
        } else if (loan.member_id) {
          await q.query("UPDATE accounts SET status = 'frozen' WHERE member_id = $1 AND kind IN ('checking','savings') AND status = 'open'", [loan.member_id]);
          await q.query("UPDATE members SET credit_score = GREATEST(300, credit_score - 50) WHERE id = $1", [loan.member_id]);
          await notifyLoanParties(q, loan, "loan_default", "Loan in default", `Loan ${loan.id} is in default after ${missed} missed payments. Your checking and savings accounts are frozen: they can receive money but cannot send it. Staff will review the loan.`);
          await addAlert(q, { kind: "loan_default", title: "Personal loan default", body: `Loan ${loan.id} for member ${loan.member_id} is in default after ${missed} missed payments. Checking and savings accounts are frozen for review.`, memberId: loan.member_id, accountId: loan.account_id });
          await addEvent(q, { kind: "loan_default", title: "Loan default", body: `Loan ${loan.id} is in default. Accounts frozen for review.`, memberId: loan.member_id });
        }
        summary.defaulted++;
      }
    });
  }
  return summary;
}

export async function listStaffLoans(db: Db, status: string | null, limit = 200, now = new Date()) {
  const params: unknown[] = [limit];
  let where = "";
  if (status) {
    params.push(status);
    where = " WHERE l.status = $2";
  }
  const rows = await db.query<LoanRow>(
    `SELECT l.*, m.handle, COALESCE(m.tier_override, m.tier_id) AS tier_id, c.name AS corporation_name, am.handle AS applying_handle FROM loans l LEFT JOIN members m ON m.id = l.member_id LEFT JOIN corporations c ON c.id = l.corporation_id LEFT JOIN members am ON am.id = l.applying_member_id${where} ORDER BY l.opened_at DESC, l.id DESC LIMIT $1`,
    params,
  );
  const ids = rows.rows.map((r) => r.id);
  const schedules = await scheduleFor(db, ids);
  return rows.rows.map((row) =>
    loanView(row, now, {
      schedule: schedules.get(row.id),
      earlyFeeCents: row.product === "business" ? 0 : row.tier_id === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS,
    }),
  );
}

export async function getStaffLoan(db: Db, loanId: string, now = new Date()) {
  const rows = await db.query<LoanRow>(
    "SELECT l.*, m.handle, m.status AS member_status, COALESCE(m.tier_override, m.tier_id) AS tier_id, m.credit_score, c.name AS corporation_name, c.status AS corporation_status, COALESCE(c.flagged, false) AS corporation_flagged, am.handle AS applying_handle, am.status AS applying_status, am.credit_score AS applying_credit_score FROM loans l LEFT JOIN members m ON m.id = l.member_id LEFT JOIN corporations c ON c.id = l.corporation_id LEFT JOIN members am ON am.id = l.applying_member_id WHERE l.id = $1",
    [loanId],
  );
  const row = rows.rows[0];
  if (!row) fail("loan_not_found", "Loan not found", 404);
  const [schedules, payments] = await Promise.all([scheduleFor(db, [loanId]), paymentsFor(db, [loanId])]);
  const accounts = row.product === "business"
    ? await db.query<AccountRow>("SELECT * FROM accounts WHERE corporation_id = $1 ORDER BY kind, id", [row.corporation_id])
    : await db.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 ORDER BY kind, id", [row.member_id]);
  const extra = row as unknown as { member_status?: string; credit_score?: number; corporation_status?: string; corporation_flagged?: boolean; applying_status?: string; applying_credit_score?: number };
  const isBusiness = row.product === "business";
  return {
    loan: loanView(row, now, {
      schedule: schedules.get(loanId),
      payments: payments.get(loanId),
      earlyFeeCents: isBusiness ? 0 : row.tier_id === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS,
    }),
    member_status: isBusiness ? (extra.applying_status ?? null) : (extra.member_status ?? null),
    credit_score: Number(isBusiness ? (extra.applying_credit_score ?? 0) : (extra.credit_score ?? 0)),
    corporation_status: isBusiness ? (extra.corporation_status ?? null) : null,
    corporation_flagged: isBusiness ? Boolean(extra.corporation_flagged) : false,
    accounts: accounts.rows.map(accountView),
  };
}

export async function staffDecideLoan(
  db: Db,
  input: { id: string; action?: unknown; amountCents?: unknown; note?: unknown; staffId: string; now?: Date },
) {
  const action = String(input.action ?? "");
  if (action !== "approve" && action !== "decline") fail("invalid", "Pick approve or decline");
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1 FOR UPDATE", [input.id]);
    const loan = rows.rows[0];
    if (!loan) fail("loan_not_found", "Loan not found", 404);
    if (loan.status !== "pending_review") fail("loan_closed", "This loan request was already decided", 409);
    const note = String(input.note ?? "").trim().slice(0, 300);
    const isBusiness = loan.product === "business";
    if (action === "decline") {
      await q.query("UPDATE loans SET status = 'declined', closed_at = $2, staff_note = $3 WHERE id = $1", [loan.id, now, note]);
      const title = isBusiness ? "Business loan declined" : "Personal loan declined";
      await notifyLoanParties(q, loan, "loan_declined", title, `${isBusiness ? "Business loan" : "Loan"} request ${loan.id} was declined.${note ? ` Note from staff: ${note}` : ""}`);
      await addEvent(q, { kind: "loan_declined", title, body: `${isBusiness ? "Business loan" : "Loan"} ${loan.id} declined.${note ? ` ${note}` : ""}`, memberId: loan.member_id ?? loan.applying_member_id, staff: false });
      const updated = (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [loan.id])).rows[0];
      return { loan: loanView(updated, now), status: "declined" };
    }
    if (isBusiness) {
      const amount = input.amountCents === undefined || input.amountCents === null || input.amountCents === "" ? Number(loan.principal_cents) : validateAmount(input.amountCents, BUSINESS_LOAN_MIN_CENTS, BUSINESS_LOAN_MAX_CENTS);
      const res = await approveBusinessLoanTx(q, loan, { amountCents: amount, note, staffId: input.staffId, now });
      return { loan: loanView({ ...res.loan, tier_id: res.member.tier, handle: res.member.handle, corporation_name: res.corp.name, applying_handle: res.member.handle }, now, { earlyFeeCents: 0 }), status: res.loan.status };
    }
    const amount = input.amountCents === undefined || input.amountCents === null || input.amountCents === "" ? Number(loan.principal_cents) : validateAmount(input.amountCents);
    const res = await approveLoanTx(q, loan, { amountCents: amount, note, staffId: input.staffId, now });
    return { loan: loanView({ ...res.loan, tier_id: res.member.tier, handle: res.member.handle }, now, { earlyFeeCents: res.member.tier === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS }), status: res.loan.status };
  });
}

export async function staffLoanNote(db: Db, input: { id: string; note?: unknown }) {
  const note = String(input.note ?? "").trim();
  if (note.length < 1 || note.length > 500) fail("invalid", "Note must be 1 to 500 characters");
  const res = await db.query("UPDATE loans SET staff_note = $2 WHERE id = $1", [input.id, note]);
  if (res.rowCount === 0) fail("loan_not_found", "Loan not found", 404);
  return { id: input.id, staff_note: note };
}

export async function staffTakeLoanPayment(
  db: Db,
  input: { id: string; fromAccount?: unknown; amountCents?: unknown; staffId: string; now?: Date },
) {
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1 FOR UPDATE", [input.id]);
    const loan = rows.rows[0];
    if (!loan) fail("loan_not_found", "Loan not found", 404);
    if (loan.status !== "active") fail("loan_closed", "This loan is not active", 409);
    const amount = input.amountCents === undefined || input.amountCents === null || input.amountCents === "" ? Number(loan.payment_cents) : input.amountCents;
    if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
    const isBusiness = loan.product === "business";
    const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? loan.account_id)]);
    const account = accountRows.rows[0];
    if (!account || account.kind === "gl") fail("account_not_found", "Payment account not found", 404);
    if (isBusiness ? account.corporation_id !== loan.corporation_id : account.member_id !== loan.member_id) fail("forbidden", isBusiness ? "That account does not belong to the corporation" : "That account does not belong to the borrower", 403);
    if (account.status !== "open") fail("account_frozen", "This account cannot send money right now", 409);
    if (Number(account.balance_cents) < amount) fail("insufficient_funds", "Insufficient funds");
    const res = await makeLoanPaymentTx(q, loan, { account, amountCents: amount, kind: "staff", actor: { type: "staff", id: input.staffId }, now });
    await addEvent(q, { kind: "loan_payment", title: isBusiness ? "Business loan payment taken by staff" : "Loan payment taken by staff", body: `${isBusiness ? "Business loan" : "Loan"} ${loan.id}: ${formatMoney(amount)} taken from ${account.id}.`, memberId: loan.member_id ?? loan.applying_member_id, staff: false });
    return res;
  });
}

export async function staffSetDebtLimit(
  db: Db,
  input: { memberId: string; limitCents?: unknown; note?: unknown; staffId: string },
) {
  const note = String(input.note ?? "").trim().slice(0, 300);
  return db.tx(async (q) => {
    const member = await memberRow(q, input.memberId);
    let override: number | null = null;
    if (input.limitCents !== undefined && input.limitCents !== null && input.limitCents !== "" && input.limitCents !== 0) {
      if (!isCents(input.limitCents) || input.limitCents <= 0) fail("invalid", "Debt limit must be whole cents above zero, or empty to use the credit score limit");
      if (input.limitCents > 100000000) fail("invalid", "The most staff can set the debt limit to is $1,000,000.00");
      override = input.limitCents;
    }
    await q.query("UPDATE members SET debt_limit_override_cents = $2 WHERE id = $1", [member.id, override]);
    const personal = debtLimitForMember(member.credit_score, override);
    const business = totalBusinessDebtLimitCents(member.credit_score, override);
    const effective = override === null ? "The credit score limit is in force again." : `The personal debt limit is ${formatMoney(personal)} and the business debt limit is ${formatMoney(business)}.`;
    await notify(q, member.id, "debt_limit", "Debt limit changed", `Staff ${override === null ? "removed" : "set"} a debt limit for your membership. ${effective}${note ? ` Note from staff: ${note}` : ""}`);
    await addEvent(q, { kind: "debt_limit", title: "Debt limit override changed", body: `@${member.handle} debt limit override ${override === null ? "cleared" : formatMoney(override)}.`, memberId: member.id, staff: false });
    return { member_id: member.id, debt_limit_override_cents: override, debt_limit_override: override === null ? null : formatMoney(override), debt_limit_cents: personal, debt_limit: formatMoney(personal), business_debt_limit_cents: business, business_debt_limit: formatMoney(business) };
  });
}

export async function staffSetPaymentPlan(
  db: Db,
  input: { id: string; paymentCents?: unknown; note?: unknown; staffId: string; now?: Date },
) {
  const note = String(input.note ?? "").trim().slice(0, 300);
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1 FOR UPDATE", [input.id]);
    const loan = rows.rows[0];
    if (!loan) fail("loan_not_found", "Loan not found", 404);
    if (!["active", "defaulted"].includes(loan.status)) fail("loan_closed", "This loan is not open for a payment plan", 409);
    const balance = Number(loan.balance_cents);
    if (balance <= 0) fail("loan_closed", "This loan has no balance left for a payment plan", 409);
    let payment = Number(loan.payment_cents);
    if (input.paymentCents !== undefined && input.paymentCents !== null && input.paymentCents !== "") {
      if (!isCents(input.paymentCents) || input.paymentCents <= 0) fail("invalid", "Payment must be whole cents above zero");
      payment = input.paymentCents;
    }
    const monthlyRate = Number(loan.apr_bps) / 10000 / 12;
    const firstInterest = Math.floor(balance * monthlyRate);
    if (payment <= firstInterest) fail("invalid", `The monthly payment must be more than the monthly interest on the balance (${formatMoney(firstInterest)}). Raise the payment or clear the loan another way.`);
    const firstPending = (await q.query<{ due_date: string }>("SELECT due_date::text AS due_date FROM loan_schedule WHERE loan_id = $1 AND status = 'pending' ORDER BY due_date ASC LIMIT 1", [loan.id])).rows[0];
    const firstDue = firstPending ? new Date(`${firstPending.due_date}T00:00:00.000Z`) : addMonthsUtc(now, 1);
    const plan: { due: string; amount: number }[] = [];
    let left = balance;
    for (let i = 0; i < 600 && left > 0; i++) {
      const interest = Math.floor(left * monthlyRate);
      const pay = Math.min(payment, left + interest);
      if (pay <= interest && left > pay) fail("invalid", "The monthly payment does not cover the interest on the balance");
      left -= pay - interest;
      plan.push({ due: utcDate(addMonthsUtc(firstDue, i)), amount: pay });
    }
    if (left > 0) fail("invalid", "That payment is too small to repay this loan within 50 years");
    await q.query("DELETE FROM loan_schedule WHERE loan_id = $1 AND status = 'pending'", [loan.id]);
    for (const row of plan) {
      await q.query("INSERT INTO loan_schedule (loan_id, due_date, payment_cents) VALUES ($1,$2,$3) ON CONFLICT (loan_id, due_date) DO UPDATE SET payment_cents = EXCLUDED.payment_cents, status = 'pending', paid_at = NULL, principal_paid_cents = 0, interest_paid_cents = 0, fee_paid_cents = 0", [loan.id, row.due, row.amount]);
    }
    await q.query("UPDATE loans SET payment_cents = $2, plan_note = $3, next_due_at = $4 WHERE id = $1", [loan.id, payment, note, plan[0]?.due ?? null]);
    const isBusiness = loan.product === "business";
    await notifyLoanParties(q, loan, "loan_plan", isBusiness ? "Business loan payment plan updated" : "Payment plan updated", `${isBusiness ? "Business loan" : "Loan"} ${loan.id} has a new payment plan. Monthly payment ${formatMoney(payment)}. ${plan.length} payment${plan.length === 1 ? "" : "s"} left, first due ${plan[0]?.due ?? "not set"}, last due ${plan[plan.length - 1]?.due ?? "not set"}.${note ? ` Staff note: ${note}` : ""}`);
    const updated = (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [loan.id])).rows[0];
    const schedule = await scheduleFor(q, [loan.id]);
    return { loan: loanView(updated, now, { schedule: schedule.get(loan.id), earlyFeeCents: isBusiness ? 0 : updated.tier_id === "century" ? 0 : PERSONAL_LOAN_EARLY_PAYOFF_FEE_CENTS }), payment_cents: payment, payment: formatMoney(payment), plan_note: note, remaining_payments: plan.length, final_due_date: plan[plan.length - 1]?.due ?? null };
  });
}

export async function staffClearLoanDefault(db: Db, input: { id: string; note?: unknown; staffId: string }) {
  const note = String(input.note ?? "").trim().slice(0, 300);
  return db.tx(async (q) => {
    const rows = await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1 FOR UPDATE", [input.id]);
    const loan = rows.rows[0];
    if (!loan) fail("loan_not_found", "Loan not found", 404);
    if (loan.status !== "defaulted") fail("loan_closed", "This loan is not in default", 409);
    await q.query("UPDATE loans SET status = 'active', missed_payments = 0, defaulted_at = NULL, closed_at = NULL, plan_note = CASE WHEN $2 = '' THEN plan_note ELSE $2 END WHERE id = $1", [loan.id, note]);
    const isBusiness = loan.product === "business";
    if (isBusiness && loan.corporation_id) {
      await q.query("UPDATE accounts SET status = 'open' WHERE corporation_id = $1 AND status = 'frozen'", [loan.corporation_id]);
      await q.query("UPDATE corporations SET flagged = false WHERE id = $1", [loan.corporation_id]);
      await notifyLoanParties(q, loan, "loan_default_cleared", "Business loan default cleared", `Staff cleared the default on business loan ${loan.id}. The corporation flag is removed and the Treasury Account is open again.${note ? ` Note from staff: ${note}` : ""}`);
    } else {
      await q.query("UPDATE accounts SET status = 'open' WHERE member_id = $1 AND kind IN ('checking','savings') AND status = 'frozen'", [loan.member_id]);
      await notifyLoanParties(q, loan, "loan_default_cleared", "Loan default cleared", `Staff cleared the default on loan ${loan.id}. Your checking and savings accounts are open again.${note ? ` Note from staff: ${note}` : ""}`);
    }
    const updated = (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [loan.id])).rows[0];
    return { loan: loanView(updated, new Date()), status: "active" };
  });
}

export async function staffPauseLoan(db: Db, input: { id: string; months?: unknown; note?: unknown; staffId: string; now?: Date }) {
  const months = Number(input.months ?? 1);
  if (months !== 1 && months !== 2) fail("invalid", "Pause must be 1 or 2 months");
  const note = String(input.note ?? "").trim().slice(0, 300);
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1 FOR UPDATE", [input.id]);
    const loan = rows.rows[0];
    if (!loan) fail("loan_not_found", "Loan not found", 404);
    if (loan.product !== "business") fail("invalid", "A payment pause is only for business loans");
    if (loan.status !== "active") fail("loan_closed", "This loan is not active", 409);
    const year = now.getUTCFullYear();
    const used = Number(loan.pause_year) === year ? Number(loan.pause_months_used ?? 0) : 0;
    if (used + months > BUSINESS_LOAN_PAUSE_MAX_MONTHS) fail("pause_limit", `A business loan can pause at most ${BUSINESS_LOAN_PAUSE_MAX_MONTHS} months in one year`, 409);
    const pending = await q.query<ScheduleRow>("SELECT * FROM loan_schedule WHERE loan_id = $1 AND status = 'pending' ORDER BY due_date DESC, id DESC", [loan.id]);
    if (!pending.rows.length) fail("loan_closed", "There are no payments left to pause", 409);
    for (const row of pending.rows) {
      const shifted = addMonthsUtc(new Date(`${dateOnly(row.due_date)}T00:00:00.000Z`), months);
      await q.query("UPDATE loan_schedule SET due_date = $2 WHERE id = $1", [row.id, utcDate(shifted)]);
    }
    const next = await q.query<{ due_date: string }>("SELECT due_date::text AS due_date FROM loan_schedule WHERE loan_id = $1 AND status = 'pending' ORDER BY due_date ASC LIMIT 1", [loan.id]);
    const nextDue = next.rows[0]?.due_date ?? null;
    await q.query("UPDATE loans SET pause_months_used = $2, pause_year = $3, next_due_at = $4, plan_note = CASE WHEN $5 = '' THEN plan_note ELSE $5 END WHERE id = $1", [loan.id, used + months, year, nextDue, note]);
    await notifyLoanParties(q, loan, "loan_pause", "Business loan payment pause", `Payments on business loan ${loan.id} are paused for ${months} month${months === 1 ? "" : "s"}. The next payment date is ${nextDue ?? "not set"}.${note ? ` Staff note: ${note}` : ""}`);
    await addEvent(q, { kind: "loan_pause", title: "Business loan payment pause", body: `Business loan ${loan.id} paused for ${months} month${months === 1 ? "" : "s"}. Next payment ${nextDue ?? "not set"}.`, memberId: loan.applying_member_id, staff: false });
    const updated = (await q.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [loan.id])).rows[0];
    return { loan: loanView(updated, now), pause_months: months, paused_months_this_year: used + months, pause_year: year, next_due_date: nextDue };
  });
}
