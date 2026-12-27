import type { Db, Queryable } from "./db.js";
import { fail, formatMoney, newId } from "./util.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";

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
  const rows = await q.query<{ tx_id: string; created_at: string; kind: string; memo: string; amount_cents: string }>(
    "SELECT e.tx_id, e.created_at, t.kind, t.memo, e.amount_cents FROM ledger_entries e JOIN ledger_tx t ON t.seq = e.tx_seq WHERE e.account_id = $1 AND e.created_at >= $2 AND e.created_at < $3 ORDER BY e.id ASC",
    [statement.account_id, start, end],
  );
  let running = Number(statement.opening_cents);
  return rows.rows.map((r) => {
    const amount = Number(r.amount_cents);
    running += amount;
    return {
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
