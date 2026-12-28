import { fail, newId, sha256Hex, MAX_CENTS } from "./util.js";
import type { Queryable } from "./db.js";

export const GL = {
  opening: "GL-OPENING",
  treasury: "GL-TREASURY",
  interestExpense: "GL-INTEREST-EXPENSE",
  interestIncome: "GL-INTEREST-INCOME",
  fees: "GL-FEES",
  notesOutstanding: "GL-NOTES-OUTSTANDING",
  chequesClearing: "GL-CHEQUES-CLEARING",
  loans: "GL-LOANS",
  creditReceivable: "GL-CREDIT-RECEIVABLE",
  termDeposits: "GL-TERM-DEPOSITS",
} as const;

const GL_NAMES: Record<string, string> = {
  [GL.opening]: "Opening balances",
  [GL.treasury]: "EUC Treasury",
  [GL.interestExpense]: "Interest expense",
  [GL.interestIncome]: "Interest income",
  [GL.fees]: "Fee income",
  [GL.notesOutstanding]: "Emerald Notes outstanding",
  [GL.chequesClearing]: "Cheques in clearing",
  [GL.loans]: "Loans receivable",
  [GL.creditReceivable]: "Credit card balances owed",
  [GL.termDeposits]: "Term deposit principal and interest owed",
};

export async function seedGlAccounts(q: Queryable): Promise<void> {
  for (const [id, name] of Object.entries(GL_NAMES)) {
    await q.query("INSERT INTO accounts (id, kind, name, status) VALUES ($1, 'gl', $2, 'open') ON CONFLICT (id) DO NOTHING", [id, name]);
  }
}

export interface Leg {
  account: string;
  amount: number;
}

export interface PostInput {
  kind: string;
  memo?: string;
  legs: Leg[];
  idempotencyKey?: string | null;
  actor?: { type: string; id: string } | null;
  now?: Date;
}

export interface PostResult {
  txId: string;
  seq: number;
  hash: string;
  replayed: boolean;
}

function legsJson(legs: Leg[]): [string, number][] {
  const sorted = [...legs].sort((a, b) => (a.account < b.account ? -1 : a.account > b.account ? 1 : a.amount - b.amount));
  return sorted.map((l) => [l.account, l.amount]);
}

export function canonicalHash(prevHash: string, id: string, kind: string, memo: string, legs: Leg[]): string {
  return sha256Hex(`${prevHash}\n${JSON.stringify([id, kind, memo, legsJson(legs)])}`);
}

function fingerprint(kind: string, memo: string, legs: Leg[]): string {
  return sha256Hex(JSON.stringify([kind, memo, legsJson(legs)]));
}

export async function post(q: Queryable, input: PostInput): Promise<PostResult> {
  const merged = new Map<string, number>();
  for (const l of input.legs) {
    if (!Number.isSafeInteger(l.amount) || Math.abs(l.amount) > MAX_CENTS) fail("invalid_amount", "Amount must be whole cents");
    if (l.amount === 0) continue;
    merged.set(l.account, (merged.get(l.account) ?? 0) + l.amount);
  }
  const legs: Leg[] = [...merged.entries()].filter(([, amount]) => amount !== 0).map(([account, amount]) => ({ account, amount })).sort((a, b) => (a.account < b.account ? -1 : 1));
  if (legs.length < 2) fail("invalid_posting", "A posting needs at least two entries");
  const total = legs.reduce((sum, l) => sum + l.amount, 0);
  if (total !== 0) fail("unbalanced_posting", "Posting entries must sum to zero");

  const memo = (input.memo ?? "").slice(0, 200);
  const fp = fingerprint(input.kind, memo, legs);

  const state = await q.query<{ seq: string; head_hash: string }>("SELECT seq, head_hash FROM ledger_state WHERE id = 1 FOR UPDATE");
  if (!state.rows[0]) throw new Error("ledger_state is missing");

  if (input.idempotencyKey) {
    const previous = await q.query<{ id: string; seq: string; hash: string; idempotency_hash: string }>(
      "SELECT id, seq, hash, idempotency_hash FROM ledger_tx WHERE idempotency_key = $1",
      [input.idempotencyKey],
    );
    if (previous.rows[0]) {
      if (previous.rows[0].idempotency_hash !== fp) fail("idempotency_conflict", "That idempotency key was used for a different request", 409);
      return { txId: previous.rows[0].id, seq: Number(previous.rows[0].seq), hash: previous.rows[0].hash, replayed: true };
    }
  }

  const ids = legs.map((l) => l.account);
  const rows = await q.query<{ id: string; kind: string; balance_cents: string; status: string }>(
    "SELECT id, kind, balance_cents, status FROM accounts WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE",
    [ids],
  );
  const accounts = new Map(rows.rows.map((r) => [r.id, r]));
  if (accounts.size !== ids.length) fail("account_not_found", "An account in this posting does not exist");

  const next = new Map<string, number>();
  for (const l of legs) {
    const account = accounts.get(l.account)!;
    const after = Number(account.balance_cents) + l.amount;
    if (account.status === "closed") fail("account_closed", `Account ${account.id} is closed`);
    if (account.kind !== "gl") {
      if (account.status === "frozen" && l.amount < 0) fail("account_frozen", `Account ${account.id} is frozen`);
      if (after < 0) fail("insufficient_funds", "Insufficient funds");
    }
    next.set(account.id, after);
  }

  const seq = Number(state.rows[0].seq) + 1;
  const txId = newId("LTX", 8);
  const prevHash = state.rows[0].head_hash;
  const hash = canonicalHash(prevHash, txId, input.kind, memo, legs);
  const now = input.now ?? new Date();

  await q.query(
    "INSERT INTO ledger_tx (seq, id, kind, memo, idempotency_key, idempotency_hash, actor_type, actor_id, prev_hash, hash, entry_count, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
    [seq, txId, input.kind, memo, input.idempotencyKey ?? null, input.idempotencyKey ? fp : null, input.actor?.type ?? null, input.actor?.id ?? null, prevHash, hash, legs.length, now],
  );
  for (const l of legs) {
    await q.query("INSERT INTO ledger_entries (tx_seq, tx_id, account_id, amount_cents, created_at) VALUES ($1,$2,$3,$4,$5)", [seq, txId, l.account, l.amount, now]);
  }
  for (const [id, balance] of next) {
    await q.query("UPDATE accounts SET balance_cents = $2 WHERE id = $1", [id, balance]);
  }
  await q.query("UPDATE ledger_state SET seq = $1, head_hash = $2 WHERE id = 1", [seq, hash]);
  return { txId, seq, hash, replayed: false };
}

export interface VerifyResult {
  ok: boolean;
  transactions: number;
  entries: number;
  head: string;
  error?: string;
}

export async function verifyLedger(q: Queryable): Promise<VerifyResult> {
  const st = await q.query<{ seq: string; head_hash: string }>("SELECT seq, head_hash FROM ledger_state WHERE id = 1");
  const head = st.rows[0]?.head_hash ?? "";
  const rows = await q.query<{ seq: string; id: string; kind: string; memo: string; prev_hash: string; hash: string; entry_count: number; account_id: string; amount_cents: string }>(
    "SELECT t.seq, t.id, t.kind, t.memo, t.prev_hash, t.hash, t.entry_count, e.account_id, e.amount_cents FROM ledger_tx t JOIN ledger_entries e ON e.tx_seq = t.seq ORDER BY t.seq, e.account_id, e.amount_cents",
  );
  let prev = "0".repeat(64);
  let expected = 1;
  let txCount = 0;
  let entryCount = 0;
  let i = 0;
  const bad = (error: string): VerifyResult => ({ ok: false, transactions: txCount, entries: entryCount, head, error });
  while (i < rows.rows.length) {
    const seq = Number(rows.rows[i].seq);
    const tx = rows.rows[i];
    const legs: Leg[] = [];
    while (i < rows.rows.length && Number(rows.rows[i].seq) === seq) {
      legs.push({ account: rows.rows[i].account_id, amount: Number(rows.rows[i].amount_cents) });
      i++;
    }
    if (seq !== expected) return bad(`Missing transaction at sequence ${expected}`);
    if (tx.prev_hash !== prev) return bad(`Broken chain at sequence ${seq}`);
    if (tx.entry_count !== legs.length) return bad(`Entry count mismatch at sequence ${seq}`);
    if (legs.reduce((sum, l) => sum + l.amount, 0) !== 0) return bad(`Unbalanced posting at sequence ${seq}`);
    if (canonicalHash(prev, tx.id, tx.kind, tx.memo, legs) !== tx.hash) return bad(`Hash mismatch at sequence ${seq}`);
    prev = tx.hash;
    expected++;
    txCount++;
    entryCount += legs.length;
  }
  if (expected - 1 !== Number(st.rows[0]?.seq ?? 0)) return bad("Ledger state sequence does not match");
  if (prev !== head) return bad("Head hash does not match");
  return { ok: true, transactions: txCount, entries: entryCount, head };
}

export interface AuditResult {
  ok: boolean;
  accounts: number;
  mismatched: { id: string; balance_cents: number; entries_cents: number }[];
  total_entries_cents: number;
}

export async function auditBalances(q: Queryable): Promise<AuditResult> {
  const rows = await q.query<{ id: string; balance_cents: string; total: string }>(
    "SELECT a.id, a.balance_cents, COALESCE((SELECT SUM(e.amount_cents) FROM ledger_entries e WHERE e.account_id = a.id), 0) AS total FROM accounts a ORDER BY a.id",
  );
  const mismatched: AuditResult["mismatched"] = [];
  let total = 0;
  for (const r of rows.rows) {
    const balance = Number(r.balance_cents);
    const entries = Number(r.total);
    total += entries;
    if (balance !== entries) mismatched.push({ id: r.id, balance_cents: balance, entries_cents: entries });
  }
  return { ok: total === 0 && mismatched.length === 0, accounts: rows.rows.length, mismatched, total_entries_cents: total };
}
