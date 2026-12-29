import type { Db, Queryable } from "./db.js";
import { fail, formatMoney, isCents, newId, MAX_CENTS } from "./util.js";
import { post, GL } from "./ledger.js";
import { notify } from "./notifications.js";
import { addEvent } from "./events.js";
import { accountView, type AccountRow } from "./bank.js";
import { PdfDoc, COLORS } from "./pdf.js";

export const TERM_DEPOSIT_MIN_CENTS = 5000;
export const CERTIFICATE_FEE_CENTS = 500;
export const TERM_DEPOSIT_TERMS = [
  { days: 7, label: "7 days", apr_bps: 750 },
  { days: 14, label: "14 days", apr_bps: 850 },
  { days: 30, label: "1 month", apr_bps: 950 },
  { days: 90, label: "3 months", apr_bps: 1100 },
  { days: 180, label: "6 months", apr_bps: 1250 },
  { days: 365, label: "1 year", apr_bps: 1400 },
] as const;

export interface CertificateRow {
  id: string;
  member_id: string;
  source_account_id: string;
  principal_cents: string;
  apr_bps: number;
  term_days: number;
  opened_at: string | Date;
  matures_at: string | Date;
  redeemed_at: string | Date | null;
  paid_cents: string;
  early_withdrawn_at: string | Date | null;
  penalty_cents: string;
  payout_account_id: string | null;
  certificate_requested_at: string | Date | null;
  certificate_fee_cents: string;
  handle?: string | null;
}

function termOf(days: number) {
  return TERM_DEPOSIT_TERMS.find((t) => t.days === days);
}

function daysBetween(start: string | Date, end: string | Date): number {
  const a = new Date(start).getTime();
  const b = new Date(end).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.floor((b - a) / 86400000);
}

function simpleInterest(principal: number, aprBps: number, days: number): number {
  if (principal <= 0 || aprBps <= 0 || days <= 0) return 0;
  return Math.floor((principal * aprBps * days) / 10000 / 365);
}

function earlyPenaltyBps(tierId: string | null | undefined): number {
  return tierId === "century" ? 2500 : 5000;
}

export function certificateView(row: CertificateRow, tierId: string | null | undefined, now = new Date()) {
  const principal = Number(row.principal_cents);
  const aprBps = Number(row.apr_bps);
  const termDays = Number(row.term_days);
  const opened = new Date(row.opened_at);
  const matures = new Date(row.matures_at);
  const redeemed = row.redeemed_at !== null && row.redeemed_at !== undefined;
  const early = row.early_withdrawn_at !== null && row.early_withdrawn_at !== undefined;
  const elapsed = Math.max(0, Math.min(termDays, daysBetween(opened, now)));
  const accruedCents = redeemed ? Number(row.paid_cents) : simpleInterest(principal, aprBps, elapsed);
  const maturityInterestCents = simpleInterest(principal, aprBps, termDays);
  const penaltyCents = floorPenalty(accruedCents, earlyPenaltyBps(tierId));
  const status = redeemed ? (early ? "withdrawn_early" : "matured") : now.getTime() >= matures.getTime() ? "matured" : "active";
  const earlyTotalCents = redeemed ? principal + Number(row.paid_cents) : principal + accruedCents - penaltyCents;
  const maturityTotalCents = principal + maturityInterestCents;
  return {
    id: row.id,
    member_id: row.member_id,
    handle: row.handle ?? null,
    term_days: termDays,
    term_label: termOf(termDays)?.label ?? `${termDays} days`,
    apr_bps: aprBps,
    apr_percent: (aprBps / 100).toFixed(2) + "%",
    principal_cents: principal,
    principal: formatMoney(principal),
    source_account_id: row.source_account_id,
    payout_account_id: row.payout_account_id,
    opened_at: row.opened_at,
    matures_at: row.matures_at,
    maturity_date: matures.toISOString().slice(0, 10),
    days_left: redeemed ? 0 : Math.max(0, Math.ceil((matures.getTime() - now.getTime()) / 86400000)),
    status,
    matured: status === "matured",
    redeemed_at: row.redeemed_at,
    early_withdrawn_at: row.early_withdrawn_at,
    accrued_interest_cents: accruedCents,
    accrued_interest: formatMoney(accruedCents),
    maturity_interest_cents: maturityInterestCents,
    maturity_interest: formatMoney(maturityInterestCents),
    maturity_total_cents: maturityTotalCents,
    maturity_total: formatMoney(maturityTotalCents),
    early_penalty_cents: penaltyCents,
    early_penalty: formatMoney(penaltyCents),
    early_return_cents: earlyTotalCents,
    early_return: formatMoney(earlyTotalCents),
    penalty_cents: Number(row.penalty_cents),
    paid_cents: Number(row.paid_cents),
    paid: formatMoney(Number(row.paid_cents)),
    certificate_requested_at: row.certificate_requested_at,
    certificate_fee_cents: Number(row.certificate_fee_cents),
  };
}

function floorPenalty(interest: number, bps: number): number {
  return Math.max(0, Math.floor((interest * bps) / 10000));
}

async function memberTier(q: Queryable, memberId: string): Promise<string | null> {
  const rows = await q.query<{ tier: string }>("SELECT COALESCE(tier_override, tier_id) AS tier FROM members WHERE id = $1", [memberId]);
  return rows.rows[0]?.tier ?? null;
}

async function pickPayoutAccount(q: Queryable, memberId: string, preferred?: string | null): Promise<AccountRow> {
  if (preferred) {
    const rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1 AND member_id = $2 AND status = 'open'", [preferred, memberId]);
    if (rows.rows[0]) return rows.rows[0];
  }
  const savings = await q.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'savings' AND status = 'open' ORDER BY opened_at, id LIMIT 1", [memberId]);
  if (savings.rows[0]) return savings.rows[0];
  const checking = await q.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'checking' AND status = 'open' ORDER BY opened_at, id LIMIT 1", [memberId]);
  if (checking.rows[0]) return checking.rows[0];
  fail("account_not_found", "You have no open account for the payout", 404);
}

export async function quoteTermDeposit(db: Db, input: { memberId?: string | null; termDays?: unknown; amountCents?: unknown; now?: Date }) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount < TERM_DEPOSIT_MIN_CENTS) fail("invalid", `The minimum term deposit is ${formatMoney(TERM_DEPOSIT_MIN_CENTS)}`);
  if (amount > MAX_CENTS) fail("invalid", "Amount is too large");
  const termDays = Number(input.termDays);
  const term = termOf(termDays);
  if (!term) fail("invalid", "Pick a term deposit length");
  const now = input.now ?? new Date();
  const tierId = input.memberId ? await memberTier(db, input.memberId) : null;
  const interest = simpleInterest(amount, term.apr_bps, term.days);
  const total = amount + interest;
  const penaltyBps = earlyPenaltyBps(tierId);
  const matures = new Date(now.getTime() + term.days * 86400000);
  const checkpoints = [7, 30, 90, Math.floor(term.days / 2), term.days - 1].filter((d, i, a) => d > 0 && d < term.days && a.indexOf(d) === i).sort((a, b) => a - b).map((days) => {
    const gross = simpleInterest(amount, term.apr_bps, days);
    const penalty = floorPenalty(gross, penaltyBps);
    return { days, elapsed: `${days} day${days === 1 ? "" : "s"}`, gross_interest_cents: gross, gross_interest: formatMoney(gross), penalty_cents: penalty, penalty: formatMoney(penalty), net_interest_cents: gross - penalty, net_interest: formatMoney(gross - penalty), value_cents: amount + gross - penalty, value: formatMoney(amount + gross - penalty) };
  });
  return {
    term_days: term.days,
    term_label: term.label,
    apr_bps: term.apr_bps,
    apr_percent: (term.apr_bps / 100).toFixed(2) + "%",
    principal_cents: amount,
    principal: formatMoney(amount),
    maturity_date: matures.toISOString().slice(0, 10),
    daily_interest_cents: Math.floor((amount * term.apr_bps) / 10000 / 365),
    maturity_interest_cents: interest,
    maturity_interest: formatMoney(interest),
    maturity_total_cents: total,
    maturity_total: formatMoney(total),
    early_penalty_percent: penaltyBps / 100,
    certificate_fee_cents: CERTIFICATE_FEE_CENTS,
    certificate_fee: formatMoney(CERTIFICATE_FEE_CENTS),
    early_checkpoints: checkpoints,
  };
}

export async function listTermDeposits(db: Db, memberId: string, now = new Date()) {
  const member = await db.query<{ tier: string; credit_score: number }>("SELECT COALESCE(tier_override, tier_id) AS tier, credit_score FROM members WHERE id = $1", [memberId]);
  const tierId = member.rows[0]?.tier ?? null;
  const rows = await db.query<CertificateRow>("SELECT * FROM certificates WHERE member_id = $1 ORDER BY opened_at DESC, id DESC", [memberId]);
  const accounts = await db.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND status <> 'closed'", [memberId]);
  const accountNames = new Map(accounts.rows.map((a) => [a.id, a.name]));
  const deposits = rows.rows.map((row) => ({
    ...certificateView(row, tierId, now),
    source_account_name: accountNames.get(row.source_account_id) ?? null,
    payout_account_name: row.payout_account_id ? accountNames.get(row.payout_account_id) ?? null : null,
  }));
  return {
    terms: TERM_DEPOSIT_TERMS.map((t) => ({
      days: t.days,
      label: t.label,
      apr_bps: t.apr_bps,
      apr_percent: (t.apr_bps / 100).toFixed(2) + "%",
    })),
    min_cents: TERM_DEPOSIT_MIN_CENTS,
    min: formatMoney(TERM_DEPOSIT_MIN_CENTS),
    certificate_fee_cents: CERTIFICATE_FEE_CENTS,
    certificate_fee: formatMoney(CERTIFICATE_FEE_CENTS),
    early_penalty_percent: tierId === "century" ? 25 : 50,
    default_payout_kind: accounts.rows.some((a) => a.kind === "savings" && a.status === "open") ? "savings" : "checking",
    deposits,
  };
}

export async function openTermDeposit(
  db: Db,
  input: { memberId: string; fromAccount?: unknown; termDays?: unknown; amountCents?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount < TERM_DEPOSIT_MIN_CENTS) fail("invalid", `The minimum term deposit is ${formatMoney(TERM_DEPOSIT_MIN_CENTS)}`);
  if (amount > MAX_CENTS) fail("invalid", "Amount is too large");
  const termDays = Number(input.termDays);
  const term = termOf(termDays);
  if (!term) fail("invalid", "Pick a term deposit length");
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const member = await q.query<{ status: string; tier: string }>("SELECT status, COALESCE(tier_override, tier_id) AS tier FROM members WHERE id = $1", [input.memberId]);
    const m = member.rows[0];
    if (!m) fail("member_not_found", "Member not found", 404);
    if (m.status !== "active") fail("forbidden", "This membership is not active", 403);
    const sourceRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? "")]);
    const source = sourceRows.rows[0];
    if (!source || source.kind === "gl") fail("account_not_found", "Source account not found", 404);
    if (source.member_id !== input.memberId) fail("forbidden", "That account is not yours", 403);
    if (!["checking", "savings"].includes(source.kind)) fail("invalid", "Fund a term deposit from checking or savings");
    if (source.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    if (Number(source.balance_cents) < amount) fail("insufficient_funds", "Insufficient funds");
    const payout = await pickPayoutAccount(q, input.memberId);
    const id = newId("TD", 6);
    const matures = new Date(now.getTime() + term.days * 86400000);
    await post(q, {
      kind: "term_deposit_open",
      memo: `Term deposit ${id} open`,
      legs: [{ account: source.id, amount: -amount }, { account: GL.termDeposits, amount }],
      actor: { type: "member", id: input.memberId },
      now,
    });
    const inserted = await q.query<CertificateRow>(
      "INSERT INTO certificates (id, member_id, source_account_id, principal_cents, apr_bps, term_days, opened_at, matures_at, payout_account_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",
      [id, input.memberId, source.id, amount, term.apr_bps, term.days, now, matures, payout.id],
    );
    const payoutKind = payout.kind === "savings" ? "savings" : "checking";
    await notify(
      q,
      input.memberId,
      "term_deposit",
      "Term deposit opened",
      `${formatMoney(amount)} is in term deposit ${id} for ${term.label} at ${(term.apr_bps / 100).toFixed(2)}%. It matures on ${matures.toISOString().slice(0, 10)}. Payout goes to your ${payoutKind} account ${payout.id}.`,
    );
    await addEvent(q, {
      kind: "term_deposit_open",
      title: "Term deposit opened",
      body: `${formatMoney(amount)} for ${term.label} at ${(term.apr_bps / 100).toFixed(2)}%.`,
      memberId: input.memberId,
    });
    return {
      deposit: {
        ...certificateView(inserted.rows[0], m.tier, now),
        source_account_name: source.name,
        payout_account_name: payout.name,
      },
      payout_note: `Interest and principal will go to your ${payoutKind} account ${payout.id}.`,
    };
  });
}

async function closeDepositTx(q: Queryable, cert: CertificateRow, tierId: string | null, now: Date) {
  const principal = Number(cert.principal_cents);
  const aprBps = Number(cert.apr_bps);
  const termDays = Number(cert.term_days);
  const matures = new Date(cert.matures_at);
  const atOrAfterMaturity = now.getTime() >= matures.getTime();
  const elapsed = Math.max(0, Math.min(termDays, daysBetween(cert.opened_at, atOrAfterMaturity ? matures : now)));
  const grossInterest = simpleInterest(principal, aprBps, atOrAfterMaturity ? termDays : elapsed);
  const early = now.getTime() < matures.getTime();
  const penalty = early ? floorPenalty(grossInterest, earlyPenaltyBps(tierId)) : 0;
  const netInterest = grossInterest - penalty;
  const payout = await pickPayoutAccount(q, cert.member_id, cert.payout_account_id);
  const total = principal + netInterest;
  const legs = [
    { account: GL.termDeposits, amount: -principal },
    { account: GL.interestExpense, amount: -grossInterest },
    { account: payout.id, amount: total },
  ];
  if (penalty > 0) legs.push({ account: GL.fees, amount: penalty });
  await post(q, {
    kind: early ? "term_deposit_withdraw" : "term_deposit_maturity",
    memo: early ? `Term deposit ${cert.id} early withdrawal` : `Term deposit ${cert.id} maturity`,
    legs,
    actor: { type: early ? "member" : "system", id: early ? cert.member_id : "deposits" },
    now,
  });
  await q.query(
    "UPDATE certificates SET redeemed_at = $2, paid_cents = $3, penalty_cents = $4, early_withdrawn_at = $5, payout_account_id = $6 WHERE id = $1",
    [cert.id, now, netInterest, penalty, early ? now : null, payout.id],
  );
  const body = early
    ? `Term deposit ${cert.id} closed early. Principal ${formatMoney(principal)}, interest ${formatMoney(netInterest)} after a ${formatMoney(penalty)} penalty. Paid to account ${payout.id}.`
    : `Term deposit ${cert.id} matured. Principal ${formatMoney(principal)} and interest ${formatMoney(netInterest)} went to account ${payout.id}.`;
  await notify(q, cert.member_id, early ? "term_deposit_withdraw" : "term_deposit_maturity", early ? "Term deposit closed early" : "Term deposit matured", body);
  await addEvent(q, {
    kind: early ? "term_deposit_withdraw" : "term_deposit_maturity",
    title: early ? "Term deposit closed early" : "Term deposit matured",
    body: `${formatMoney(principal)} ${early ? "closed early" : "matured"}; interest ${formatMoney(netInterest)}, penalty ${formatMoney(penalty)}.`,
    memberId: cert.member_id,
  });
  const after = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [payout.id]);
  const updated = await q.query<CertificateRow>("SELECT * FROM certificates WHERE id = $1", [cert.id]);
  return {
    deposit: certificateView(updated.rows[0], tierId, now),
    payout_account: after.rows[0] ? accountView(after.rows[0]) : null,
    early,
    penalty_cents: penalty,
    net_interest_cents: netInterest,
    maturity_interest_cents: grossInterest,
    total_cents: total,
    total: formatMoney(total),
    payout_note: `Paid to account ${payout.id}.`,
  };
}

export async function withdrawTermDeposit(db: Db, input: { memberId: string; id: string; now?: Date }) {
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<CertificateRow>("SELECT * FROM certificates WHERE id = $1 AND member_id = $2 FOR UPDATE", [input.id, input.memberId]);
    const cert = rows.rows[0];
    if (!cert) fail("deposit_not_found", "Term deposit not found", 404);
    if (cert.redeemed_at) fail("deposit_closed", "This term deposit is already closed", 409);
    const tierId = await memberTier(q, input.memberId);
    const res = await closeDepositTx(q, cert, tierId, now);
    return res;
  });
}

export async function runTermDeposits(db: Db, now = new Date()) {
  const due = await db.query<CertificateRow>("SELECT * FROM certificates WHERE redeemed_at IS NULL AND matures_at <= $1 ORDER BY matures_at, id", [now]);
  let processed = 0;
  let interestCents = 0;
  let penaltyCents = 0;
  for (const row of due.rows) {
    await db.tx(async (q) => {
      const locked = (await q.query<CertificateRow>("SELECT * FROM certificates WHERE id = $1 FOR UPDATE", [row.id])).rows[0];
      if (!locked || locked.redeemed_at || new Date(locked.matures_at).getTime() > now.getTime()) return;
      const tierId = await memberTier(q, locked.member_id);
      const res = await closeDepositTx(q, locked, tierId, now);
      processed++;
      interestCents += res.net_interest_cents;
      penaltyCents += res.penalty_cents;
    });
  }
  return { processed, interest_cents: interestCents, penalty_cents: penaltyCents };
}

export async function requestCertificate(db: Db, input: { memberId: string; id: string; now?: Date }) {
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<CertificateRow>("SELECT * FROM certificates WHERE id = $1 AND member_id = $2 FOR UPDATE", [input.id, input.memberId]);
    const cert = rows.rows[0];
    if (!cert) fail("deposit_not_found", "Term deposit not found", 404);
    if (cert.certificate_requested_at) fail("certificate_exists", "A certificate was already ordered for this deposit", 409);
    const accounts = await q.query<AccountRow>(
      "SELECT * FROM accounts WHERE member_id = $1 AND status = 'open' AND kind IN ('checking','savings') ORDER BY CASE kind WHEN 'checking' THEN 0 ELSE 1 END, opened_at, id",
      [input.memberId],
    );
    const payer = accounts.rows.find((a) => Number(a.balance_cents) >= CERTIFICATE_FEE_CENTS);
    if (!payer) fail("insufficient_funds", `You need ${formatMoney(CERTIFICATE_FEE_CENTS)} in an open account for the certificate fee`);
    await post(q, {
      kind: "certificate_fee",
      memo: `Term deposit ${cert.id} certificate fee`,
      legs: [{ account: payer.id, amount: -CERTIFICATE_FEE_CENTS }, { account: GL.fees, amount: CERTIFICATE_FEE_CENTS }],
      actor: { type: "member", id: input.memberId },
      now,
    });
    await q.query("UPDATE certificates SET certificate_requested_at = $2, certificate_fee_cents = $3 WHERE id = $1", [cert.id, now, CERTIFICATE_FEE_CENTS]);
    await notify(q, input.memberId, "certificate", "Term deposit certificate ready", `Your printed certificate for term deposit ${cert.id} is ready. Staff can print it at the cheque desk, or download it from Term deposits. The ${formatMoney(CERTIFICATE_FEE_CENTS)} fee came from account ${payer.id}.`);
    const updated = (await q.query<CertificateRow>("SELECT * FROM certificates WHERE id = $1", [cert.id])).rows[0];
    const tierId = await memberTier(q, input.memberId);
    return { deposit: certificateView(updated, tierId, now), fee_cents: CERTIFICATE_FEE_CENTS, fee: formatMoney(CERTIFICATE_FEE_CENTS), from_account_id: payer.id };
  });
}

export async function staffListDeposits(db: Db, status: string | null, limit = 200, now = new Date()) {
  const params: unknown[] = [limit];
  let where = "";
  if (status === "active") where = " WHERE c.redeemed_at IS NULL";
  else if (status === "closed") where = " WHERE c.redeemed_at IS NOT NULL";
  const rows = await db.query<CertificateRow>(
    `SELECT c.*, m.handle, COALESCE(m.tier_override, m.tier_id) AS tier_id FROM certificates c JOIN members m ON m.id = c.member_id${where} ORDER BY c.opened_at DESC LIMIT $1`,
    params,
  );
  return rows.rows.map((row) => ({
    ...certificateView(row, (row as unknown as { tier_id?: string }).tier_id, now),
    source_account_id: row.source_account_id,
    payout_account_id: row.payout_account_id,
  }));
}

export async function certificatePdf(db: Db, certId: string, memberId: string | null): Promise<{ filename: string; pdf: Buffer }> {
  const rows = await db.query<CertificateRow & { handle: string; tier_id: string; source_name: string | null; payout_name: string | null }>(
    `SELECT c.*, m.handle, COALESCE(m.tier_override, m.tier_id) AS tier_id,
       (SELECT name FROM accounts WHERE id = c.source_account_id) AS source_name,
       (SELECT name FROM accounts WHERE id = c.payout_account_id) AS payout_name
     FROM certificates c JOIN members m ON m.id = c.member_id WHERE c.id = $1`,
    [certId],
  );
  const row = rows.rows[0];
  if (!row) fail("deposit_not_found", "Term deposit not found", 404);
  if (memberId && row.member_id !== memberId) fail("forbidden", "That term deposit is not yours", 403);
  if (!row.certificate_requested_at) fail("certificate_not_ready", "Order the printed certificate from Term deposits first", 409);
  const view = certificateView(row, row.tier_id);
  const doc = new PdfDoc(`EUC Term Deposit Certificate ${row.id}`);
  const left = 44;
  const right = 551;
  doc.addPage();
  doc.brandHeader("Term deposit certificate", row.id, "@" + row.handle);
  doc.rect(left, 132, right - left, 110, { fill: COLORS.green, stroke: COLORS.greenDark, lineWidth: 0.6 });
  doc.text(left + 16, 158, "EUC TERM DEPOSIT", { size: 9, bold: true, color: COLORS.gold2 });
  doc.text(left + 16, 192, view.principal, { size: 30, bold: true, color: COLORS.white });
  doc.text(left + 16, 220, `${view.term_label} at ${view.apr_percent} a year`, { size: 11, color: COLORS.mint });
  doc.rect(left + 300, 150, right - left - 316, 74, { fill: COLORS.goldLight, stroke: COLORS.gold, lineWidth: 0.6 });
  doc.text(left + 314, 170, "CERTIFICATE NUMBER", { size: 7.5, bold: true, color: COLORS.muted });
  doc.text(left + 314, 186, row.id, { size: 12, bold: true, color: COLORS.greenDark });
  doc.text(left + 314, 206, "MEMBER", { size: 7.5, bold: true, color: COLORS.muted });
  doc.text(left + 314, 220, "@" + row.handle, { size: 11, bold: true, color: COLORS.ink });
  const fields: [string, string][] = [
    ["Opened", new Date(row.opened_at).toISOString().slice(0, 10)],
    ["Matures", view.maturity_date],
    ["Term", view.term_label],
    ["Annual rate", view.apr_percent],
    ["Maturity interest", view.maturity_interest],
    ["Maturity value", view.maturity_total],
    ["Source account", `${row.source_name || "Account"} / ${row.source_account_id}`],
    ["Payout account", `${row.payout_name || "Account"} / ${row.payout_account_id || "-"}`],
    ["Status", view.status.replace(/_/g, " ")],
  ];
  let y = 282;
  fields.forEach(([label, value], index) => {
    if (index % 2 === 0) doc.rect(left, y - 15, right - left, 28, { fill: COLORS.mintLight });
    doc.text(left + 12, y + 2, label.toUpperCase(), { size: 7.5, bold: true, color: COLORS.green2 });
    doc.text(left + 170, y + 2, value, { size: 10, bold: label === "Maturity value" || label === "Certificate number", color: COLORS.ink });
    y += 28;
  });
  y += 8;
  doc.rect(left, y, right - left, 76, { fill: COLORS.cream, stroke: COLORS.gold, lineWidth: 0.6 });
  doc.text(left + 12, y + 20, "TERMS", { size: 8, bold: true, color: COLORS.green2 });
  doc.paragraph(left + 12, y + 36, "Interest is simple interest on the principal. At maturity the principal and interest go to the payout account shown above. An early withdrawal returns the principal and cuts the interest earned by 25% for Century Checking members and by 50% for all other members. The penalty stayed in the bank as fee income. The term deposit does not renew by itself.", 86, { size: 9, color: COLORS.ink });
  doc.text(left, y + 110, "This certificate was made by the EUC Core from the ledger record for this term deposit.", { size: 8, color: COLORS.muted });
  doc.brandFooter("Emerald Union of Credit / term deposit " + row.id);
  return { filename: `euc-term-deposit-${row.id}.pdf`, pdf: doc.finish() };
}

