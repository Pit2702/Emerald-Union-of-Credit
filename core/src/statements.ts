import type { Db, Queryable } from "./db.js";
import { fail, formatMoney, newId } from "./util.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";
import { PdfDoc } from "./pdf.js";

export interface StatementRow {
  id: string;
  account_id: string;
  period_start: string;
  period_end: string;
  opening_cents: string;
  closing_cents: string;
  generated_at: string;
}

export function statementView(row: StatementRow) {
  const opening = Number(row.opening_cents);
  const closing = Number(row.closing_cents);
  return {
    id: row.id,
    account_id: row.account_id,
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

const SELECT_STATEMENT = "SELECT id, account_id, period_start::text AS period_start, period_end::text AS period_end, opening_cents, closing_cents, generated_at FROM statements";

export async function listStatements(q: Queryable, accountId: string) {
  const rows = await q.query<StatementRow>(`${SELECT_STATEMENT} WHERE account_id = $1 ORDER BY period_start DESC`, [accountId]);
  return rows.rows.map(statementView);
}

export async function accountStatements(db: Db, accountId: string, memberId: string) {
  const account = await accountRow(db, accountId);
  if (!(await canViewAccount(db, account, memberId))) fail("forbidden", "That account is not yours", 403);
  return { account: accountView(account), statements: await listStatements(db, accountId) };
}

async function entriesFor(q: Queryable, statement: StatementRow) {
  const start = `${statement.period_start}T00:00:00.000Z`;
  const end = new Date(`${statement.period_end}T00:00:00.000Z`).toISOString();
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
  return { filename: `euc-statement-${detail.statement.period_start.slice(0, 7)}-${detail.account.id}.csv`, csv: lines.join("\n") + "\n" };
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
  credit_plus_fee: "Credit Plus fee",
  monthly_fee: "Monthly fee",
  note_issue: "Emerald Note issued",
  note_redeem: "Emerald Note redeemed",
  cheque_clear: "Cheque cleared",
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

function footer(doc: PdfDoc, note: string): void {
  doc.line(48, 790, 547, 790, 0.8);
  doc.text(48, 804, note, { size: 8 });
  doc.right(547, 804, `Page ${doc.page}`, { size: 8 });
}

export async function statementPdf(db: Db, statementId: string, memberId: string): Promise<{ filename: string; pdf: Buffer }> {
  const detail = await getStatement(db, statementId, memberId);
  const st = detail.statement;
  const holder = await holderOf(db, await accountRow(db, st.account_id));
  const doc = new PdfDoc(`EUC statement ${st.period_start.slice(0, 7)} ${st.account_id}`);
  const left = 48;
  const right = 547;
  const startPage = () => {
    doc.addPage();
    doc.text(left, 62, "Emerald Union of Credit", { size: 16, bold: true });
    doc.text(left, 80, "Account statement", { size: 11 });
    doc.right(right, 62, "Online banking, kept outside the game", { size: 8 });
    doc.line(left, 90, right, 90);
    doc.text(left, 112, "Account holder", { size: 8 });
    doc.text(left + 110, 112, holder, { size: 10 });
    doc.text(left, 128, "Account", { size: 8 });
    doc.text(left + 110, 128, `${detail.account.name} / ${detail.account.id} (${detail.account.kind})`, { size: 10 });
    doc.text(left, 144, "Period", { size: 8 });
    doc.text(left + 110, 144, `${st.period_start} to ${st.period_end}`, { size: 10 });
    doc.text(left, 160, "Statement id", { size: 8 });
    doc.text(left + 110, 160, st.id, { size: 10 });
  };
  startPage();
  let y = 190;
  doc.text(left, y, "Opening balance", { size: 10 });
  doc.right(right, y, st.opening, { size: 10 });
  y += 16;
  doc.text(left, y, "Closing balance", { size: 10, bold: true });
  doc.right(right, y, st.closing, { size: 10, bold: true });
  y += 16;
  doc.text(left, y, "Change in the period", { size: 10 });
  doc.right(right, y, st.movement, { size: 10 });
  y += 26;

  const tableHead = (): void => {
    doc.text(left, y, "Date", { size: 8, bold: true });
    doc.text(left + 70, y, "Details", { size: 8, bold: true });
    doc.right(right - 90, y, "Amount", { size: 8, bold: true });
    doc.right(right, y, "Balance", { size: 8, bold: true });
    doc.line(left, y + 4, right, y + 4, 0.8);
    y += 18;
  };
  tableHead();
  if (detail.entries.length === 0) {
    doc.text(left, y, "No entries in this period.", { size: 9 });
    y += 16;
  }
  for (const entry of detail.entries) {
    if (y > 760) {
      footer(doc, "Emerald Union of Credit / statement " + st.id);
      startPage();
      y = 190;
      tableHead();
    }
    const details = kindName(entry.kind) + (entry.memo ? " - " + entry.memo : "");
    const rawDate: unknown = entry.created_at;
    const rowDate = rawDate instanceof Date ? rawDate.toISOString().slice(0, 10) : String(rawDate || "").slice(0, 10);
    doc.text(left, y, rowDate, { size: 9 });
    doc.text(left + 70, y, details.length > 62 ? details.slice(0, 61) + "..." : details, { size: 9 });
    doc.right(right - 90, y, (entry.amount_cents >= 0 ? "+" : "") + entry.amount, { size: 9 });
    doc.right(right, y, entry.balance_after, { size: 9 });
    y += 15;
  }
  y += 10;
  doc.text(left, y, "Every figure in this statement comes from the EUC ledger. Each posting is hash chained.", { size: 8 });
  footer(doc, "Emerald Union of Credit / statement " + st.id);
  return { filename: `euc-statement-${st.period_start.slice(0, 7)}-${detail.account.id}.pdf`, pdf: doc.finish() };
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
  const left = 48;
  const right = 547;
  doc.addPage();
  doc.text(left, 62, "Emerald Union of Credit", { size: 16, bold: true });
  doc.text(left, 80, "Transaction receipt", { size: 11 });
  doc.right(right, 62, "Online banking, kept outside the game", { size: 8 });
  doc.line(left, 90, right, 90);
  const line = (label: string, value: string, y: number, bold = false): void => {
    doc.text(left, y, label, { size: 8 });
    doc.text(left + 120, y, value, { size: 11, bold });
  };
  line("Reference", row.tx_id, 118);
  line("Date", new Date(row.created_at).toISOString().replace("T", " ").slice(0, 19) + " UTC", 138);
  line("Account", `${account.name} / ${account.id}`, 158);
  line("Holder", holder, 178);
  line("Description", kindName(row.kind), 198);
  if (row.memo) line("Memo", row.memo, 218);
  doc.line(left, 238, right, 238, 0.8);
  doc.text(left, 262, "Amount", { size: 10 });
  doc.right(right, 262, (amount >= 0 ? "+" : "") + formatMoney(amount), { size: 14, bold: true });
  doc.text(left, 282, "Balance after", { size: 10 });
  doc.right(right, 282, formatMoney(after), { size: 11 });
  doc.line(left, 300, right, 300, 0.8);
  doc.text(left, 322, "Ledger hash", { size: 8 });
  doc.text(left + 120, 322, row.hash.slice(0, 40), { size: 8 });
  doc.text(left + 120, 336, row.hash.slice(40), { size: 8 });
  doc.text(left, 366, "This receipt was made by the EUC Core from the chained ledger record at the time of the posting.", { size: 8 });
  footer(doc, "Emerald Union of Credit / receipt " + row.tx_id);
  return { filename: `euc-receipt-${row.tx_id}.pdf`, pdf: doc.finish() };
}
