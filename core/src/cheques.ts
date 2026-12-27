import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { fail, formatMoney, isCents, newId } from "./util.js";
import { hmacHex } from "./crypto.js";
import { post } from "./ledger.js";
import { getSetting } from "./tiers.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";

const CHEQUE_VALID_DAYS = 180;

interface ChequeRow {
  id: string;
  issuer_account_id: string;
  payee_handle: string;
  amount_cents: string;
  memo: string;
  series: string;
  status: string;
  issued_at: string;
  cleared_at: string | null;
  clearing_account_id: string | null;
  sig: string;
}

function chequeView(row: ChequeRow, extra: { issuer_handle?: string | null } = {}) {
  const cents = Number(row.amount_cents);
  return {
    id: row.id,
    issuer_account_id: row.issuer_account_id,
    issuer_handle: extra.issuer_handle ?? null,
    payee_handle: row.payee_handle,
    amount_cents: cents,
    amount: formatMoney(cents),
    memo: row.memo,
    series: row.series,
    status: row.status,
    issued_at: row.issued_at,
    cleared_at: row.cleared_at,
    clearing_account_id: row.clearing_account_id,
  };
}

async function handleOf(q: Queryable, memberId: string): Promise<string> {
  const rows = await q.query<{ handle: string }>("SELECT handle FROM members WHERE id = $1", [memberId]);
  if (!rows.rows[0]) fail("member_not_found", "Member not found", 404);
  return rows.rows[0].handle;
}

async function checkingFor(q: Queryable, memberId: string, accountId?: unknown): Promise<AccountRow> {
  let rows;
  if (accountId) rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(accountId)]);
  else rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'checking' AND status <> 'closed' ORDER BY opened_at, id LIMIT 1", [memberId]);
  const account = rows.rows[0];
  if (!account || account.kind === "gl") fail("account_not_found", "Checking account not found", 404);
  if (account.member_id !== memberId) fail("forbidden", "That account is not yours", 403);
  if (account.kind !== "checking") fail("invalid", "Cheques are drawn on a checking account");
  return account;
}

export async function issueCheque(
  db: Db,
  config: Config,
  input: { memberId: string; accountId?: unknown; payeeHandle?: unknown; amountCents?: unknown; memo?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const memo = String(input.memo ?? "").trim().slice(0, 140);
  const payeeHandle = String(input.payeeHandle ?? "").trim().replace(/^@/, "").toLowerCase();
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const account = await checkingFor(q, input.memberId, input.accountId);
    if (account.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    const issuer = await handleOf(q, input.memberId);
    if (payeeHandle === issuer) fail("invalid", "You cannot write a cheque to yourself");
    const payee = await q.query<{ id: string; handle: string }>("SELECT id, handle FROM members WHERE handle = $1 AND status = 'active'", [payeeHandle]);
    if (!payee.rows[0]) fail("payee_not_found", "No active member has that handle", 404);
    const series = await getSetting<string>(q, "cheque_series", "2027");
    const id = newId("CQ", 4);
    const sig = hmacHex(config.secret, `cheque|${id}|${account.id}|${payeeHandle}|${amount}|${series}`);
    await q.query(
      "INSERT INTO cheques (id, issuer_account_id, payee_handle, amount_cents, memo, series, issued_at, sig) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [id, account.id, payeeHandle, amount, memo, series, now, sig],
    );
    await notify(q, payee.rows[0].id, "cheque_written", "A cheque was written to you", `@${issuer} wrote you a cheque for ${formatMoney(amount)} (${id}). Deposit it at an ATM or in your account.`);
    return {
      cheque: { id, issuer_handle: issuer, issuer_account_id: account.id, payee_handle: payeeHandle, amount_cents: amount, amount: formatMoney(amount), memo, series, issued_at: now.toISOString(), sig },
    };
  });
}

export async function depositCheque(db: Db, input: { memberId: string; chequeId?: unknown; accountId?: unknown; now?: Date }) {
  const chequeId = String(input.chequeId ?? "").trim().toUpperCase();
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<ChequeRow>("SELECT * FROM cheques WHERE id = $1 FOR UPDATE", [chequeId]);
    const cheque = rows.rows[0];
    if (!cheque) fail("cheque_not_found", "Cheque not found", 404);
    const handle = await handleOf(q, input.memberId);
    if (cheque.payee_handle !== handle) fail("forbidden", "This cheque is made out to another member", 403);
    if (cheque.status !== "outstanding") fail("cheque_spent", `This cheque is ${cheque.status}`, 409);
    const ageDays = (now.getTime() - new Date(cheque.issued_at).getTime()) / 86400000;
    if (ageDays > CHEQUE_VALID_DAYS) {
      await q.query("UPDATE cheques SET status = 'expired' WHERE id = $1", [cheque.id]);
      fail("cheque_expired", "This cheque is more than 180 days old", 410);
    }
    let account: AccountRow | undefined;
    if (input.accountId) {
      const found = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.accountId)]);
      account = found.rows[0];
      if (!account || account.member_id !== input.memberId) fail("account_not_found", "Account not found", 404);
      if (account.status !== "open") fail("account_frozen", "This account cannot receive money right now", 403);
    } else {
      account = await checkingFor(q, input.memberId);
    }
    const issuerRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [cheque.issuer_account_id]);
    const issuer = issuerRows.rows[0];
    const issuerOwner = issuer?.member_id ? issuer.member_id : null;
    const cents = Number(cheque.amount_cents);
    const res = await post(q, {
      kind: "cheque_clear",
      memo: `Cheque ${cheque.id}`,
      legs: [{ account: cheque.issuer_account_id, amount: -cents }, { account: account.id, amount: cents }],
      actor: { type: "member", id: input.memberId },
      now,
    });
    await q.query("UPDATE cheques SET status = 'cleared', cleared_at = $2, clearing_account_id = $3 WHERE id = $1", [cheque.id, now, account.id]);
    await notify(q, input.memberId, "cheque_cleared", "Cheque deposited", `${formatMoney(cents)} from cheque ${cheque.id} went to your account ${account.id}.`);
    if (issuerOwner) await notify(q, issuerOwner, "cheque_paid", "Cheque cleared", `Cheque ${cheque.id} for ${formatMoney(cents)} to @${handle} cleared your account.`);
    const after = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [account.id])).rows[0];
    return { tx_id: res.txId, replayed: res.replayed, cheque_id: cheque.id, amount_cents: cents, amount: formatMoney(cents), account: accountView(after) };
  });
}

export async function cancelCheque(db: Db, input: { memberId: string; chequeId: string }) {
  return db.tx(async (q) => {
    const rows = await q.query<ChequeRow>("SELECT * FROM cheques WHERE id = $1 FOR UPDATE", [input.chequeId.toUpperCase()]);
    const cheque = rows.rows[0];
    if (!cheque) fail("cheque_not_found", "Cheque not found", 404);
    const owner = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [cheque.issuer_account_id]);
    if (!owner.rows[0] || owner.rows[0].member_id !== input.memberId) fail("forbidden", "Only the writer can cancel a cheque", 403);
    if (cheque.status !== "outstanding") fail("cheque_spent", `This cheque is ${cheque.status}`, 409);
    await q.query("UPDATE cheques SET status = 'void' WHERE id = $1", [cheque.id]);
    return { cheque_id: cheque.id, status: "void" };
  });
}

export async function listCheques(q: Queryable, memberId: string) {
  const handle = await handleOf(q, memberId);
  const issued = await q.query<ChequeRow & { issuer_handle: string }>(
    "SELECT c.*, m.handle AS issuer_handle FROM cheques c JOIN accounts a ON a.id = c.issuer_account_id LEFT JOIN members m ON m.id = a.member_id WHERE a.member_id = $1 ORDER BY c.issued_at DESC LIMIT 50",
    [memberId],
  );
  const received = await q.query<ChequeRow & { issuer_handle: string }>(
    "SELECT c.*, m.handle AS issuer_handle FROM cheques c JOIN accounts a ON a.id = c.issuer_account_id LEFT JOIN members m ON m.id = a.member_id WHERE c.payee_handle = $1 ORDER BY c.issued_at DESC LIMIT 50",
    [handle],
  );
  return {
    issued: issued.rows.map((c) => chequeView(c)),
    received: received.rows.map((c) => chequeView(c)),
  };
}

export async function listAllCheques(q: Queryable, status: string | null, limit: number) {
  const params: unknown[] = [limit];
  let where = "";
  if (status) {
    where = " WHERE c.status = $2";
    params.push(status);
  }
  const rows = await q.query<ChequeRow & { issuer_handle: string }>(
    `SELECT c.*, m.handle AS issuer_handle FROM cheques c JOIN accounts a ON a.id = c.issuer_account_id LEFT JOIN members m ON m.id = a.member_id${where} ORDER BY c.issued_at DESC LIMIT $1`,
    params,
  );
  return rows.rows.map((c) => chequeView(c));
}
