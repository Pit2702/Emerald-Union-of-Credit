import type { Db, Queryable } from "./db.js";
import { fail, formatMoney, newId } from "./util.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";
import { PdfDoc, COLORS } from "./pdf.js";
import { accountHistory } from "./bank.js";
import { sectorName } from "./sectors.js";

export interface StatementRow {
  id: string;
  account_id: string;
  period_start: string;
  period_end: string;
  opening_cents: string;
  closing_cents: string;
  generated_at: string;
  kind?: string;
  title?: string;
}

export function statementView(row: StatementRow) {
  const opening = Number(row.opening_cents);
  const closing = Number(row.closing_cents);
  return {
    id: row.id,
    account_id: row.account_id,
    kind: row.kind ?? "monthly",
    title: row.title ?? "",
    period_start: row.period_start,
    period_end: row.period_end,
    opening_cents: opening,
    opening: formatMoney(opening),
    closing_cents: closing,
    closing: formatMoney(closing),
    movement_cents: closing - opening,
    movement: formatMoney(closing - opening),
    generated_at: row.generated_at,
  };
}

async function accountRow(q: Queryable, accountId: string): Promise<AccountRow> {
  const rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [accountId]);
  if (!rows.rows[0] || rows.rows[0].kind === "gl") fail("account_not_found", "Account not found", 404);
  return rows.rows[0];
}

export async function canViewAccount(q: Queryable, account: AccountRow, memberId: string): Promise<boolean> {
  if (account.member_id === memberId) return true;
  if (account.corporation_id) {
    const rows = await q.query("SELECT 1 FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [account.corporation_id, memberId]);
    return Boolean(rows.rows[0]);
  }
  return false;
}

const SELECT_STATEMENT = "SELECT id, account_id, kind, title, period_start::text AS period_start, period_end::text AS period_end, opening_cents, closing_cents, generated_at FROM statements";

export async function listStatements(q: Queryable, accountId: string) {
  const rows = await q.query<StatementRow>(`${SELECT_STATEMENT} WHERE account_id = $1 ORDER BY generated_at DESC, period_start DESC`, [accountId]);
  return rows.rows.map(statementView);
}

function validDate(value: unknown, name: string): string {
  const text = String(value ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(new Date(`${text}T00:00:00.000Z`).getTime()) || new Date(`${text}T00:00:00.000Z`).toISOString().slice(0, 10) !== text) fail("invalid", `Enter a valid ${name} date`);
  return text;
}

export async function createCustomStatement(db: Db, input: { accountId: string; memberId: string; startDate?: unknown; endDate?: unknown; title?: unknown; now?: Date }) {
  const now = input.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const start = validDate(input.startDate ?? today, "start");
  const end = validDate(input.endDate ?? today, "end");
  if (start > end) fail("invalid", "The start date must be on or before the end date");
  if (end > today) fail("invalid", "The end date cannot be in the future");
  if ((new Date(`${end}T00:00:00.000Z`).getTime() - new Date(`${start}T00:00:00.000Z`).getTime()) / 86400000 > 3660) fail("invalid", "A statement can cover at most 10 years");
  const title = String(input.title ?? "").trim().slice(0, 80);
  return db.tx(async (q) => {
    const account = await accountRow(q, input.accountId);
    if (!(await canViewAccount(q, account, input.memberId))) fail("forbidden", "That account is not yours", 403);
    const startIso = `${start}T00:00:00.000Z`;
    const endExclusive = new Date(`${end}T00:00:00.000Z`);
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    const endIso = endExclusive.toISOString();
    const openingRows = await q.query<{ total: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM ledger_entries WHERE account_id = $1 AND created_at < $2", [account.id, startIso]);
    const movementRows = await q.query<{ total: string; count: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total, COUNT(*) AS count FROM ledger_entries WHERE account_id = $1 AND created_at >= $2 AND created_at < $3", [account.id, startIso, endIso]);
    const opening = Number(openingRows.rows[0]?.total ?? 0);
    const movement = Number(movementRows.rows[0]?.total ?? 0);
    const closing = opening + movement;
    const id = newId("STM", 6);
    const inserted = await q.query<StatementRow>("INSERT INTO statements (id, account_id, period_start, period_end, opening_cents, closing_cents, generated_at, kind, title) VALUES ($1,$2,$3,$4,$5,$6,$7,'custom',$8) RETURNING id, account_id, kind, title, period_start::text AS period_start, period_end::text AS period_end, opening_cents, closing_cents, generated_at", [id, account.id, start, end, opening, closing, now, title]);
    await notify(q, input.memberId, "statement", "Statement ready", `Your statement for ${account.name} (${account.id}) from ${start} to ${end} is ready. Closing balance ${formatMoney(closing)}, ${movementRows.rows[0]?.count ?? 0} entries.`);
    return { statement: statementView(inserted.rows[0]), account: accountView(account) };
  });
}

export async function accountForMember(q: Queryable, accountId: string, memberId: string): Promise<AccountRow> {
  const account = await accountRow(q, accountId);
  if (!(await canViewAccount(q, account, memberId))) fail("forbidden", "That account is not yours", 403);
  return account;
}

export async function historyCsv(db: Db, accountId: string, memberId: string): Promise<{ filename: string; csv: string }> {
  const account = await accountForMember(db, accountId, memberId);
  const history = await accountHistory(db, accountId, 1000);
  const lines = ["date,tx_id,kind,memo,amount,balance_after"];
  for (const e of [...history.entries].reverse()) {
    lines.push([e.created_at, e.tx_id, csvCell(e.kind), csvCell(e.memo ?? ""), csvMoney(e.amount_cents), csvMoney(e.balance_after_cents)].join(","));
  }
  return { filename: `euc-activity-${account.id}.csv`, csv: lines.join("\n") + "\n" };
}

export async function accountStatements(db: Db, accountId: string, memberId: string) {
  const account = await accountRow(db, accountId);
  if (!(await canViewAccount(db, account, memberId))) fail("forbidden", "That account is not yours", 403);
  return { account: accountView(account), statements: await listStatements(db, accountId) };
}

async function entriesFor(q: Queryable, statement: StatementRow) {
  const start = `${statement.period_start}T00:00:00.000Z`;
  const endDate = new Date(`${statement.period_end}T00:00:00.000Z`);
  if (statement.kind === "custom") endDate.setUTCDate(endDate.getUTCDate() + 1);
  const end = endDate.toISOString();
  const rows = await q.query<{ id: string; tx_id: string; created_at: string; kind: string; memo: string; amount_cents: string }>(
    "SELECT e.id, e.tx_id, e.created_at, t.kind, t.memo, e.amount_cents FROM ledger_entries e JOIN ledger_tx t ON t.seq = e.tx_seq WHERE e.account_id = $1 AND e.created_at >= $2 AND e.created_at < $3 ORDER BY e.id ASC",
    [statement.account_id, start, end],
  );
  let running = Number(statement.opening_cents);
  return rows.rows.map((r) => {
    const amount = Number(r.amount_cents);
    running += amount;
    return {
      id: Number(r.id),
      tx_id: r.tx_id,
      created_at: r.created_at,
      kind: r.kind,
      memo: r.memo,
      amount_cents: amount,
      amount: formatMoney(amount),
      balance_after_cents: running,
      balance_after: formatMoney(running),
    };
  });
}

export async function getStatement(db: Db, statementId: string, memberId: string) {
  const rows = await db.query<StatementRow>(`${SELECT_STATEMENT} WHERE id = $1`, [statementId]);
  const statement = rows.rows[0];
  if (!statement) fail("statement_not_found", "Statement not found", 404);
  const account = await accountRow(db, statement.account_id);
  if (!(await canViewAccount(db, account, memberId))) fail("forbidden", "That statement is not yours", 403);
  return { statement: statementView(statement), account: accountView(account), entries: await entriesFor(db, statement) };
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function csvMoney(cents: number): string {
  return (cents / 100).toFixed(2);
}

export async function statementCsv(db: Db, statementId: string, memberId: string): Promise<{ filename: string; csv: string }> {
  const detail = await getStatement(db, statementId, memberId);
  const lines = ["date,tx_id,kind,memo,amount,balance_after"];
  for (const e of detail.entries) {
    lines.push([e.created_at, e.tx_id, csvCell(e.kind), csvCell(e.memo ?? ""), csvMoney(e.amount_cents), csvMoney(e.balance_after_cents)].join(","));
  }
  const stamp = detail.statement.kind === "custom" ? detail.statement.period_start : detail.statement.period_start.slice(0, 7);
  return { filename: `euc-statement-${stamp}-${detail.account.id}${detail.statement.kind === "custom" ? "-custom" : ""}.csv`, csv: lines.join("\n") + "\n" };
}

export async function runMonthlyStatements(db: Db, now = new Date()) {
  const thisMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const periodStart = prevStart.toISOString().slice(0, 10);
  const periodEnd = thisMonthStart.toISOString().slice(0, 10);
  const summary = { period: periodStart.slice(0, 7), created: 0, accounts: 0 };
  const accounts = await db.query<AccountRow>("SELECT * FROM accounts WHERE kind IN ('checking','savings') AND status <> 'closed' ORDER BY id");
  for (const account of accounts.rows) {
    summary.accounts++;
    await db.tx(async (q) => {
      const exists = await q.query("SELECT 1 FROM statements WHERE account_id = $1 AND period_start = $2", [account.id, periodStart]);
      if (exists.rows[0]) return;
      const openingRows = await q.query<{ total: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM ledger_entries WHERE account_id = $1 AND created_at < $2", [account.id, prevStart]);
      const closingRows = await q.query<{ total: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM ledger_entries WHERE account_id = $1 AND created_at < $2", [account.id, thisMonthStart]);
      const opening = Number(openingRows.rows[0]?.total ?? 0);
      const closing = Number(closingRows.rows[0]?.total ?? 0);
      await q.query(
        "INSERT INTO statements (id, account_id, period_start, period_end, opening_cents, closing_cents, generated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [newId("STM", 4), account.id, periodStart, periodEnd, opening, closing, now],
      );
      summary.created++;
      const title = "Statement ready";
      const body = `Your ${account.kind} account ${account.id} statement for ${periodStart.slice(0, 7)} is ready. Closing balance ${formatMoney(closing)}.`;
      if (account.member_id) await notify(q, account.member_id, "statement", title, body);
      else if (account.corporation_id) {
        const officers = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1 AND role IN ('director','treasurer')", [account.corporation_id]);
        for (const officer of officers.rows) await notify(q, officer.member_id, "statement", title, body);
      }
    });
  }
  return summary;
}

const KIND_LABELS: Record<string, string> = {
  transfer: "Transfer",
  interest: "Interest",
  issue: "Deposit",
  recall: "Withdrawal",
  deposit: "Deposit",
  withdraw: "Withdrawal",
  card_purchase: "Card purchase",
  card_fee: "Card fee",
  cash_advance: "Cash advance",
  credit_payment: "Credit payment",
  credit_interest: "Credit interest",
  credit_late_fee: "Credit late fee",
  credit_plus_fee: "Credit Card Plus fee",
  monthly_fee: "Monthly fee",
  note_issue: "Emerald bill issued",
  note_redeem: "Emerald bill redeemed",
  cheque_clear: "Cheque cleared",
  cheque_certify: "Certified cheque funded",
  cheque_refund: "Cheque refund",
  invoice_payment: "Invoice payment",
  payroll: "Payroll",
};

export function kindName(kind: string): string {
  if (KIND_LABELS[kind]) return KIND_LABELS[kind];
  if (!kind) return "Entry";
  return kind.replace(/_/g, " ").replace(/^./, (ch) => ch.toUpperCase());
}

async function holderOf(q: Queryable, account: AccountRow): Promise<string> {
  if (account.member_id) {
    const rows = await q.query<{ handle: string }>("SELECT handle FROM members WHERE id = $1", [account.member_id]);
    return rows.rows[0] ? `@${rows.rows[0].handle}` : account.member_id;
  }
  if (account.corporation_id) {
    const rows = await q.query<{ name: string }>("SELECT name FROM corporations WHERE id = $1", [account.corporation_id]);
    return rows.rows[0] ? rows.rows[0].name : account.corporation_id;
  }
  return "";
}

function dateText(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value || "").slice(0, 10);
}

export async function statementPdf(db: Db, statementId: string, memberId: string): Promise<{ filename: string; pdf: Buffer }> {
  const detail = await getStatement(db, statementId, memberId);
  const st = detail.statement;
  const account = await accountRow(db, st.account_id);
  const holder = await holderOf(db, account);
  const doc = new PdfDoc(`EUC statement ${st.period_start} ${st.account_id}`);
  const left = 44;
  const right = 551;
  const startPage = () => {
    doc.addPage();
    doc.brandHeader("Account statement", `${st.period_start} to ${st.period_end}`, holder);
    doc.rect(left, 130, right - left, 92, { fill: COLORS.mint, stroke: COLORS.line, lineWidth: 0.6 });
    const label = (x: number, y: number, text: string): void => {
      doc.text(x, y, text, { size: 7.5, bold: true, color: COLORS.green2 });
    };
    const value = (x: number, y: number, text: string, bold = false): void => {
      doc.text(x, y, text, { size: 10, bold, color: COLORS.ink });
    };
    label(58, 150, "ACCOUNT HOLDER");
    value(58, 164, holder, true);
    label(330, 150, "STATEMENT ID");
    value(330, 164, st.id, true);
    label(58, 184, "ACCOUNT");
    value(58, 198, `${detail.account.name} / ${detail.account.id} (${detail.account.kind})`);
    label(330, 184, "GENERATED");
    value(330, 198, dateText(st.generated_at));
  };
  const tiles = (): void => {
    const w = (right - left - 20) / 3;
    const y = 238;
    doc.rect(left, y, w, 58, { fill: COLORS.white, stroke: COLORS.line, lineWidth: 0.6 });
    doc.text(left + 12, y + 18, "OPENING BALANCE", { size: 7.5, bold: true, color: COLORS.muted });
    doc.text(left + 12, y + 42, st.opening, { size: 15, bold: true, color: COLORS.greenDark });
    doc.rect(left + w + 10, y, w, 58, { fill: COLORS.green, stroke: COLORS.greenDark, lineWidth: 0.6 });
    doc.text(left + w + 22, y + 18, "CLOSING BALANCE", { size: 7.5, bold: true, color: COLORS.gold2 });
    doc.text(left + w + 22, y + 42, st.closing, { size: 15, bold: true, color: COLORS.white });
    doc.rect(left + (w + 10) * 2, y, w, 58, { fill: COLORS.goldLight, stroke: COLORS.gold, lineWidth: 0.6 });
    doc.text(left + (w + 10) * 2 + 12, y + 18, "CHANGE IN THE PERIOD", { size: 7.5, bold: true, color: COLORS.muted });
    doc.text(left + (w + 10) * 2 + 12, y + 42, st.movement, { size: 15, bold: true, color: st.movement_cents >= 0 ? COLORS.ok : COLORS.danger });
  };
  startPage();
  tiles();
  let y = 316;
  let rowIndex = 0;

  const tableHead = (): void => {
    doc.rect(left, y, right - left, 20, { fill: COLORS.green2 });
    doc.text(left + 8, y + 14, "DATE", { size: 7.5, bold: true, color: COLORS.white });
    doc.text(left + 78, y + 14, "DETAILS", { size: 7.5, bold: true, color: COLORS.white });
    doc.right(right - 100, y + 14, "AMOUNT", { size: 7.5, bold: true, color: COLORS.white });
    doc.right(right - 8, y + 14, "BALANCE", { size: 7.5, bold: true, color: COLORS.white });
    y += 30;
  };
  tableHead();
  if (detail.entries.length === 0) {
    doc.text(left, y, "No entries in this period.", { size: 9, color: COLORS.muted });
    y += 16;
  }
  for (const entry of detail.entries) {
    if (y > 770) {
      doc.brandFooter("Emerald Union of Credit / statement " + st.id);
      startPage();
      y = 316;
      rowIndex = 0;
      tableHead();
    }
    if (rowIndex % 2 === 1) doc.rect(left, y - 12, right - left, 17, { fill: COLORS.mintLight });
    const details = kindName(entry.kind) + (entry.memo ? " - " + entry.memo : "");
    doc.text(left + 8, y, dateText(entry.created_at), { size: 8.5, color: COLORS.muted });
    doc.text(left + 78, y, details.length > 60 ? details.slice(0, 59) + "..." : details, { size: 8.5, color: COLORS.ink });
    const amountText = (entry.amount_cents >= 0 ? "+" : "") + entry.amount;
    doc.right(right - 100, y, amountText, { size: 8.5, bold: true, color: entry.amount_cents >= 0 ? COLORS.ok : COLORS.danger });
    doc.right(right - 8, y, entry.balance_after, { size: 8.5, bold: true, color: COLORS.ink });
    y += 17;
    rowIndex++;
  }
  if (y > 758) {
    doc.brandFooter("Emerald Union of Credit / statement " + st.id);
    startPage();
    y = 316;
  }
  y += 12;
  doc.rect(left, y - 10, right - left, 34, { fill: COLORS.cream, stroke: COLORS.gold, lineWidth: 0.6 });
  doc.text(left + 10, y + 4, "Every figure in this statement comes from the EUC ledger. Each posting is hash chained.", { size: 8, color: COLORS.ink });
  doc.text(left + 10, y + 17, "Questions? Open HelpDesk in EUC Online Banking.", { size: 8, color: COLORS.muted });
  doc.brandFooter("Emerald Union of Credit / statement " + st.id);
  const stamp = st.kind === "custom" ? st.period_start : st.period_start.slice(0, 7);
  return { filename: `euc-statement-${stamp}-${detail.account.id}${st.kind === "custom" ? "-custom" : ""}.pdf`, pdf: doc.finish() };
}

export async function receiptPdf(db: Db, entryId: number, memberId: string): Promise<{ filename: string; pdf: Buffer }> {
  if (!Number.isSafeInteger(entryId) || entryId <= 0) fail("not_found", "Receipt not found", 404);
  const rows = await db.query<{ id: string; tx_id: string; account_id: string; amount_cents: string; created_at: string; kind: string; memo: string; hash: string }>(
    "SELECT e.id, e.tx_id, e.account_id, e.amount_cents, e.created_at, t.kind, t.memo, t.hash FROM ledger_entries e JOIN ledger_tx t ON t.seq = e.tx_seq WHERE e.id = $1",
    [entryId],
  );
  const row = rows.rows[0];
  if (!row) fail("not_found", "Receipt not found", 404);
  const account = (await db.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [row.account_id])).rows[0];
  if (!account || account.kind === "gl") fail("not_found", "Receipt not found", 404);
  if (!(await canViewAccount(db, account, memberId))) fail("forbidden", "That receipt is not yours", 403);
  const holder = await holderOf(db, account);
  const afterRows = await db.query<{ total: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM ledger_entries WHERE account_id = $1 AND id <= $2", [account.id, row.id]);
  const amount = Number(row.amount_cents);
  const after = Number(afterRows.rows[0]?.total ?? 0);
  const doc = new PdfDoc(`EUC receipt ${row.tx_id}`);
  const left = 44;
  const right = 551;
  doc.addPage();
  doc.brandHeader("Transaction receipt", row.tx_id);
  doc.rect(left, 130, right - left, 86, { fill: COLORS.green, stroke: COLORS.greenDark, lineWidth: 0.6 });
  doc.text(left + 16, 152, "AMOUNT", { size: 8, bold: true, color: COLORS.gold2 });
  doc.text(left + 16, 192, (amount >= 0 ? "+" : "") + formatMoney(amount), { size: 26, bold: true, color: COLORS.white });
  doc.text(left + 300, 152, "BALANCE AFTER", { size: 8, bold: true, color: COLORS.gold2 });
  doc.right(right - 16, 190, formatMoney(after), { size: 16, bold: true, color: COLORS.white });
  doc.rect(right - 96, 200, 78, 14, { fill: COLORS.gold });
  doc.text(right - 88, 210, "POSTED TO LEDGER", { size: 6.5, bold: true, color: COLORS.greenDark });
  const fields: [string, string][] = [
    ["Reference", row.tx_id],
    ["Date", new Date(row.created_at).toISOString().replace("T", " ").slice(0, 19) + " UTC"],
    ["Account", `${account.name} / ${account.id}`],
    ["Holder", holder],
    ["Description", kindName(row.kind)],
  ];
  if (row.memo) fields.push(["Memo", row.memo]);
  let y = 242;
  fields.forEach(([label, value], index) => {
    if (index % 2 === 0) doc.rect(left, y - 12, right - left, 24, { fill: COLORS.mintLight });
    doc.text(left + 12, y + 3, label.toUpperCase(), { size: 7.5, bold: true, color: COLORS.green2 });
    doc.text(left + 140, y + 3, value, { size: 10, bold: label === "Reference" || label === "Description", color: COLORS.ink });
    y += 24;
  });
  y += 10;
  doc.rect(left, y, right - left, 46, { fill: COLORS.goldLight, stroke: COLORS.gold, lineWidth: 0.6 });
  doc.text(left + 12, y + 16, "LEDGER HASH", { size: 7.5, bold: true, color: COLORS.green2 });
  doc.text(left + 12, y + 29, row.hash.slice(0, 64), { size: 7.5, color: COLORS.ink });
  doc.text(left + 12, y + 40, row.hash.slice(64), { size: 7.5, color: COLORS.ink });
  doc.text(left, y + 68, "This receipt was made by the EUC Core from the chained ledger record at the time of the posting.", { size: 8, color: COLORS.muted });
  doc.brandFooter("Emerald Union of Credit / receipt " + row.tx_id);
  return { filename: `euc-receipt-${row.tx_id}.pdf`, pdf: doc.finish() };
}

export async function invoicePdf(db: Db, invoiceId: string, memberId: string): Promise<{ filename: string; pdf: Buffer }> {
  const rows = await db.query<{
    id: string;
    corporation_id: string;
    number: string;
    amount_cents: string;
    memo: string;
    status: string;
    issued_at: string | Date;
    due_at: string | Date | null;
    paid_at: string | Date | null;
    payment_tx_id: string | null;
    customer_member_id: string | null;
    customer_handle: string | null;
    corp_name: string;
    registration: string;
    sector: string;
    treasury_account_id: string;
  }>(
    "SELECT i.*, m.handle AS customer_handle, c.name AS corp_name, c.registration, c.sector, c.treasury_account_id FROM invoices i JOIN corporations c ON c.id = i.corporation_id LEFT JOIN members m ON m.id = i.customer_member_id WHERE i.id = $1",
    [invoiceId],
  );
  const inv = rows.rows[0];
  if (!inv) fail("invoice_not_found", "Invoice not found", 404);
  const officer = await db.query("SELECT 1 FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [inv.corporation_id, memberId]);
  if (!officer.rows[0] && inv.customer_member_id !== memberId) fail("forbidden", "That invoice is not yours", 403);
  const amount = Number(inv.amount_cents);
  const overdue = inv.status === "open" && inv.due_at !== null && new Date(inv.due_at).getTime() < Date.now();
  const doc = new PdfDoc(`EUC invoice ${inv.number} ${inv.corp_name}`);
  const left = 44;
  const right = 551;
  doc.addPage();
  doc.brandHeader("Invoice", inv.number, inv.corp_name.slice(0, 46));
  const badgeText = overdue ? "OVERDUE" : inv.status.toUpperCase();
  const badgeColor = inv.status === "paid" ? COLORS.ok : overdue ? COLORS.danger : inv.status === "void" ? COLORS.muted : COLORS.green2;
  doc.rect(right - 100, 130, 100, 26, { fill: badgeColor });
  doc.right(right - 10, 147, badgeText, { size: 10, bold: true, color: COLORS.white });
  doc.rect(left, 130, 240, 132, { fill: COLORS.mint, stroke: COLORS.line, lineWidth: 0.6 });
  doc.text(left + 12, 150, "FROM", { size: 7.5, bold: true, color: COLORS.green2 });
  doc.text(left + 12, 168, inv.corp_name, { size: 13, bold: true, color: COLORS.greenDark });
  doc.text(left + 12, 188, `Registration ${inv.registration}`, { size: 9, color: COLORS.ink });
  doc.text(left + 12, 204, sectorName(inv.sector), { size: 9, color: COLORS.muted });
  doc.text(left + 12, 226, "Treasury account", { size: 7.5, bold: true, color: COLORS.green2 });
  doc.text(left + 12, 240, inv.treasury_account_id, { size: 9, bold: true, color: COLORS.ink });
  doc.rect(left + 254, 130, right - left - 254, 132, { fill: COLORS.goldLight, stroke: COLORS.gold, lineWidth: 0.6 });
  doc.text(left + 266, 150, "BILL TO", { size: 7.5, bold: true, color: COLORS.green2 });
  doc.text(left + 266, 168, inv.customer_handle ? `@${inv.customer_handle}` : "Customer", { size: 13, bold: true, color: COLORS.greenDark });
  doc.text(left + 266, 190, "Issued", { size: 7.5, bold: true, color: COLORS.muted });
  doc.text(left + 340, 190, dateText(inv.issued_at), { size: 9, color: COLORS.ink });
  doc.text(left + 266, 208, "Due", { size: 7.5, bold: true, color: COLORS.muted });
  doc.text(left + 340, 208, inv.due_at ? dateText(inv.due_at) : "On receipt", { size: 9, bold: overdue, color: overdue ? COLORS.danger : COLORS.ink });
  if (inv.status === "paid" && inv.paid_at) {
    doc.text(left + 266, 226, "Paid", { size: 7.5, bold: true, color: COLORS.muted });
    doc.text(left + 340, 226, dateText(inv.paid_at), { size: 9, color: COLORS.ink });
  }
  doc.rect(left, 286, right - left, 22, { fill: COLORS.green2 });
  doc.text(left + 10, 301, "DESCRIPTION", { size: 7.5, bold: true, color: COLORS.white });
  doc.right(right - 10, 301, "AMOUNT", { size: 7.5, bold: true, color: COLORS.white });
  doc.rect(left, 308, right - left, 30, { fill: COLORS.white, stroke: COLORS.line, lineWidth: 0.6 });
  doc.text(left + 10, 327, inv.memo || "Invoice " + inv.number, { size: 10, color: COLORS.ink });
  doc.right(right - 10, 327, formatMoney(amount), { size: 11, bold: true, color: COLORS.ink });
  doc.rect(right - 180, 350, 180, 44, { fill: COLORS.green, stroke: COLORS.greenDark, lineWidth: 0.6 });
  doc.text(right - 168, 368, "TOTAL DUE", { size: 8, bold: true, color: COLORS.gold2 });
  doc.right(right - 12, 384, formatMoney(amount), { size: 16, bold: true, color: COLORS.white });
  doc.rect(left, 414, right - left, 68, { fill: COLORS.cream, stroke: COLORS.gold, lineWidth: 0.6 });
  doc.text(left + 12, 434, "HOW TO PAY", { size: 8, bold: true, color: COLORS.green2 });
  doc.paragraph(left + 12, 450, "Sign in to EUC Online Banking and open Business, then Invoices to pay. Pay from any open account. The corporation gets the money and the invoice closes at once.", 84, { size: 9, color: COLORS.ink });
  if (inv.status === "paid" && inv.payment_tx_id) {
    doc.text(left, 504, "Payment reference", { size: 8, bold: true, color: COLORS.muted });
    doc.text(left + 120, 504, inv.payment_tx_id, { size: 9, bold: true, color: COLORS.ink });
  }
  doc.text(left, 530, "This invoice was made by the EUC Core for the corporation named above.", { size: 8, color: COLORS.muted });
  doc.brandFooter("Emerald Union of Credit / invoice " + inv.number);
  return { filename: `euc-invoice-${inv.number}-${inv.id}.pdf`, pdf: doc.finish() };
}
