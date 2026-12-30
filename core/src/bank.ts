import crypto from "node:crypto";
import type { Db, Queryable } from "./db.js";
import { fail, formatMoney, isCents, newId, MAX_CENTS } from "./util.js";
import { hashPassword, verifyPassword, dummyPasswordCheck, verifyTotp, pinHash } from "./crypto.js";
import { post, GL, verifyLedger, auditBalances } from "./ledger.js";
import { getSetting, getTier, listTiers, updateTier, toTierView, checkingAccountName, savingsAccountName, PERSONAL_TYPES, type TierRow } from "./tiers.js";
import { createSession, deleteSession, type MemberRow, type StaffRow } from "./auth.js";
import { notify } from "./notifications.js";
import { addEvent } from "./events.js";
import { sectorName } from "./sectors.js";

export interface AccountRow {
  id: string;
  kind: string;
  member_id: string | null;
  corporation_id: string | null;
  tier_id: string | null;
  name: string;
  balance_cents: string;
  status: string;
  opened_at: string;
  closed_at: string | null;
}

export function accountView(a: AccountRow) {
  const cents = Number(a.balance_cents);
  return {
    id: a.id,
    kind: a.kind,
    name: a.name,
    status: a.status,
    balance_cents: cents,
    balance: formatMoney(cents),
    opened_at: a.opened_at,
  };
}

export function memberView(m: MemberRow) {
  return {
    id: m.id,
    handle: m.handle,
    email: m.email,
    name: m.name,
    discord: m.discord,
    mc_name: m.mc_name,
    tier_id: m.tier_override ?? m.tier_id,
    status: m.status,
    credit_score: Number(m.credit_score ?? 600),
    debt_limit_override_cents: (m as unknown as { debt_limit_override_cents?: string | null }).debt_limit_override_cents === null || (m as unknown as { debt_limit_override_cents?: string | null }).debt_limit_override_cents === undefined ? null : Number((m as unknown as { debt_limit_override_cents?: string | null }).debt_limit_override_cents),
    totp_activated: m.totp_activated,
    created_at: m.created_at,
  };
}

export function staffView(s: StaffRow) {
  return { id: s.id, handle: s.handle, role: s.role, totp_activated: s.totp_activated, created_at: s.created_at };
}

export function validPassword(password: unknown): string {
  if (typeof password !== "string" || password.length < 10 || password.length > 200) fail("invalid", "Password must be 10 to 200 characters");
  return password;
}

export function validHandle(handleInput: unknown): string {
  const handle = String(handleInput ?? "").trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(handle)) fail("invalid", "Handle must be 3 to 24 characters: letters, numbers or underscore");
  return handle;
}

export async function newAccountId(q: Queryable): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const id = `ACC-${crypto.randomInt(100000, 1000000)}`;
    const exists = await q.query("SELECT 1 FROM accounts WHERE id = $1", [id]);
    if (!exists.rows[0]) return id;
  }
  return fail("account_id", "Could not make an account number. Try again.", 503);
}

async function openAccounts(q: Queryable, memberId: string, tierId: string): Promise<AccountRow[]> {
  const checkingId = await newAccountId(q);
  const name = checkingAccountName(tierId);
  const checking = await q.query<AccountRow>("INSERT INTO accounts (id, kind, member_id, tier_id, name) VALUES ($1,'checking',$2,$3,$4) RETURNING *", [checkingId, memberId, tierId, name]);
  return [checking.rows[0]];
}

export interface RegisterInput {
  handle?: unknown;
  password?: unknown;
  email?: unknown;
  name?: unknown;
  discord?: unknown;
  mc_name?: unknown;
}

export async function registerMember(db: Db, input: RegisterInput, ttlSec: number, now = new Date()) {
  const handle = validHandle(input.handle);
  const password = validPassword(input.password);
  let email: string | null = null;
  if (input.email !== undefined && input.email !== null && input.email !== "") {
    email = String(input.email).trim().toLowerCase();
    if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("invalid", "Invalid email");
  }
  let name: string | null = null;
  if (input.name !== undefined && input.name !== null && input.name !== "") {
    name = String(input.name).trim();
    if (name.length < 1 || name.length > 80) fail("invalid", "Name must be 80 characters or fewer");
  }
  let discord: string | null = null;
  if (input.discord !== undefined && input.discord !== null && input.discord !== "") {
    discord = String(input.discord).trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_.]{2,32}$/.test(discord)) fail("invalid", "Invalid Discord username");
  }
  let mcName: string | null = null;
  if (input.mc_name !== undefined && input.mc_name !== null && input.mc_name !== "") {
    mcName = String(input.mc_name).trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(mcName)) fail("invalid", "Invalid Minecraft name");
  }
  const passwordHash = await hashPassword(password);
  const memberId = `MEM-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  return db.tx(async (q) => {
    const dupHandle = await q.query("SELECT 1 FROM members WHERE handle = $1", [handle]);
    if (dupHandle.rows[0]) fail("handle_taken", "That handle is already in use", 409);
    if (email) {
      const dupEmail = await q.query("SELECT 1 FROM members WHERE email = $1", [email]);
      if (dupEmail.rows[0]) fail("email_taken", "That email is already in use", 409);
    }
    const inserted = await q.query<MemberRow>(
      "INSERT INTO members (id, handle, email, name, discord, mc_name, password_hash, tier_id) VALUES ($1,$2,$3,$4,$5,$6,$7,'freedom') RETURNING *",
      [memberId, handle, email, name, discord, mcName, passwordHash],
    );
    const accounts = await openAccounts(q, memberId, "freedom");
    const session = await createSession(q, "member", memberId, ttlSec, now);
    return { member: inserted.rows[0], accounts, session };
  });
}

export async function loginMember(db: Db, input: { handle?: unknown; password?: unknown; totp?: unknown }, ttlSec: number, now = new Date()) {
  const handle = String(input.handle ?? "").trim().toLowerCase();
  const password = String(input.password ?? "");
  const rows = await db.query<MemberRow>("SELECT * FROM members WHERE handle = $1", [handle]);
  const member = rows.rows[0];
  if (!member) {
    await dummyPasswordCheck(password);
    fail("invalid_credentials", "Wrong handle or password", 401);
  }
  if (!(await verifyPassword(password, member.password_hash))) fail("invalid_credentials", "Wrong handle or password", 401);
  if (member.status === "closed") fail("account_closed", "This membership is closed", 403);
  if (member.totp_activated) {
    if (!member.totp_secret || !verifyTotp(member.totp_secret, String(input.totp ?? ""), 1, now.getTime())) {
      fail("totp_required", input.totp ? "Wrong sign-in code" : "Enter the 6-digit code from your authenticator app", 401);
    }
  }
  const session = await createSession(db, "member", member.id, ttlSec, now);
  return { member, session };
}

export async function loginStaff(db: Db, input: { handle?: unknown; password?: unknown; totp?: unknown }, ttlSec: number, now = new Date()) {
  const handle = String(input.handle ?? "").trim().toLowerCase();
  const password = String(input.password ?? "");
  const rows = await db.query<StaffRow>("SELECT * FROM staff WHERE handle = $1", [handle]);
  const staff = rows.rows[0];
  if (!staff) {
    await dummyPasswordCheck(password);
    fail("invalid_credentials", "Wrong handle or password", 401);
  }
  if (!(await verifyPassword(password, staff.password_hash))) fail("invalid_credentials", "Wrong handle or password", 401);
  if (staff.status !== "active") fail("forbidden", "This staff account is disabled", 403);
  if (!verifyTotp(staff.totp_secret, String(input.totp ?? ""), 1, now.getTime())) {
    fail("totp_required", input.totp ? "Wrong sign-in code" : "Staff sign-in needs the 6-digit code from your authenticator app", 401);
  }
  if (!staff.totp_activated) await db.query("UPDATE staff SET totp_activated = true WHERE id = $1", [staff.id]);
  const session = await createSession(db, "staff", staff.id, ttlSec, now);
  return { staff, session };
}

export async function logoutToken(db: Db, token: string | null): Promise<void> {
  if (token && !token.startsWith("euc_dev_")) await deleteSession(db, token);
}

export async function getMemberRow(q: Queryable, memberId: string): Promise<MemberRow> {
  const rows = await q.query<MemberRow>("SELECT * FROM members WHERE id = $1", [memberId]);
  if (!rows.rows[0]) fail("member_not_found", "Member not found", 404);
  return rows.rows[0];
}

export async function accountsOf(q: Queryable, memberId: string): Promise<AccountRow[]> {
  const rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 ORDER BY CASE kind WHEN 'checking' THEN 0 ELSE 1 END, opened_at, id", [memberId]);
  return rows.rows;
}

export async function memberProfile(q: Queryable, memberId: string) {
  const member = await getMemberRow(q, memberId);
  const accounts = await accountsOf(q, memberId);
  const tier = await getTier(q, member.tier_override ?? member.tier_id);
  return { member: memberView(member), tier, accounts: accounts.map(accountView) };
}

export async function getAccountOwned(q: Queryable, accountId: string, memberId: string): Promise<AccountRow> {
  const rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [accountId]);
  const account = rows.rows[0];
  if (!account || account.kind === "gl") fail("account_not_found", "Account not found", 404);
  if (account.member_id !== memberId) fail("forbidden", "That account is not yours", 403);
  return account;
}

export async function accountHistory(q: Queryable, accountId: string, limit: number, offset = 0) {
  const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [accountId]);
  const account = accountRows.rows[0];
  if (!account) fail("account_not_found", "Account not found", 404);
  const rows = await q.query<{ id: string; tx_id: string; amount_cents: string; created_at: string; kind: string; memo: string; seq: string }>(
    "SELECT e.id, e.tx_id, e.amount_cents, e.created_at, t.kind, t.memo, t.seq FROM ledger_entries e JOIN ledger_tx t ON t.seq = e.tx_seq WHERE e.account_id = $1 ORDER BY e.id DESC LIMIT $2 OFFSET $3",
    [accountId, limit, offset],
  );
  let running = Number(account.balance_cents);
  if (offset > 0) {
    const boundary = await q.query<{ id: string }>("SELECT id FROM ledger_entries WHERE account_id = $1 ORDER BY id DESC LIMIT 1 OFFSET $2", [accountId, offset - 1]);
    if (boundary.rows[0]) {
      const skipped = await q.query<{ total: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM ledger_entries WHERE account_id = $1 AND id > $2", [accountId, boundary.rows[0].id]);
      running -= Number(skipped.rows[0]?.total ?? 0);
    }
  }
  const entries = rows.rows.map((r) => {
    const amount = Number(r.amount_cents);
    const after = running;
    running -= amount;
    return {
      id: Number(r.id),
      tx_id: r.tx_id,
      seq: Number(r.seq),
      kind: r.kind,
      memo: r.memo,
      amount_cents: amount,
      amount: formatMoney(amount),
      balance_after_cents: after,
      balance_after: formatMoney(after),
      created_at: r.created_at,
    };
  });
  return { account: accountView(account), entries, offset, limit };
}

export async function gameActivity(q: Queryable, accountId: string) {
  const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [accountId]);
  const account = accountRows.rows[0];
  if (!account) fail("account_not_found", "Account not found", 404);
  const kinds = ["atm_withdraw", "card_purchase", "note_redeem"];
  const rows = await q.query<{ id: string; amount_cents: string; created_at: string | Date; kind: string; memo: string }>(
    "SELECT e.id, e.amount_cents, e.created_at, t.kind, t.memo FROM ledger_entries e JOIN ledger_tx t ON t.seq = e.tx_seq WHERE e.account_id = $1 AND t.kind = ANY($2::text[]) AND e.created_at >= now() - interval '180 days' ORDER BY e.id DESC LIMIT 200",
    [accountId, kinds],
  );
  const now = new Date();
  const months: InsightMonth[] = [];
  const byMonth = new Map<string, InsightMonth>();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    const item = { month: key, label: monthLabel(key), in_cents: 0, out_cents: 0 };
    months.push(item);
    byMonth.set(key, item);
  }
  const labels: Record<string, string> = { atm_withdraw: "ATM withdrawal", card_purchase: "Card spending", note_redeem: "Emerald bill redeemed" };
  let total = 0;
  const recent = rows.rows.map((r) => {
    const cents = Number(r.amount_cents);
    const key = monthKey(r.created_at);
    const bucket = byMonth.get(key);
    if (bucket) {
      if (cents >= 0) bucket.in_cents += cents;
      else bucket.out_cents += -cents;
    }
    total += Math.abs(cents);
    return {
      id: Number(r.id),
      tx_id: "",
      kind: r.kind,
      label: labels[r.kind] ?? r.kind,
      memo: r.memo,
      amount_cents: cents,
      amount: formatMoney(cents),
      created_at: r.created_at,
    };
  });
  return { account: accountView(account), months, totals: { count: recent.length, value_cents: total, value: formatMoney(total) }, recent };
}

const INSIGHT_LABELS: Record<string, string> = {
  transfer: "Transfers",
  interest: "Interest",
  issue: "Deposits",
  recall: "Withdrawals",
  card_purchase: "Card spending",
  card_fee: "Card fees",
  cash_advance: "Cash advances",
  credit_payment: "Credit payments",
  credit_interest: "Credit interest",
  credit_late_fee: "Credit late fees",
  credit_plus_fee: "Credit Card Plus fee",
  monthly_fee: "Monthly fees",
  cheque_clear: "Cheques",
  cheque_deposit: "Cheques",
  invoice_payment: "Invoices",
  payroll: "Payroll",
  cheque_certify: "Certified cheques",
  cheque_refund: "Cheque refunds",
  note_redeem: "Emerald bills",
  corp_transfer: "Business transfers",
};

export interface InsightMonth {
  month: string;
  label: string;
  in_cents: number;
  out_cents: number;
}

export interface InsightCategory {
  kind: string;
  label: string;
  out_cents: number;
  in_cents: number;
}

function monthKey(value: unknown): string {
  const date = value instanceof Date ? value : new Date(String(value ?? ""));
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 7);
}

function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, (month || 1) - 1, 1));
  return date.toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
}

export async function accountInsights(q: Queryable, accountId: string) {
  const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [accountId]);
  const account = accountRows.rows[0];
  if (!account) fail("account_not_found", "Account not found", 404);
  const rows = await q.query<{ amount_cents: string; created_at: string | Date; kind: string }>(
    "SELECT e.amount_cents, e.created_at, t.kind FROM ledger_entries e JOIN ledger_tx t ON t.seq = e.tx_seq WHERE e.account_id = $1 AND e.created_at >= now() - interval '180 days' ORDER BY e.id ASC LIMIT 3000",
    [accountId],
  );
  const now = new Date();
  const months: InsightMonth[] = [];
  const byMonth = new Map<string, InsightMonth>();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    const item = { month: key, label: monthLabel(key), in_cents: 0, out_cents: 0 };
    months.push(item);
    byMonth.set(key, item);
  }
  const byKind = new Map<string, InsightCategory>();
  let totalIn = 0;
  let totalOut = 0;
  for (const row of rows.rows) {
    const amount = Number(row.amount_cents);
    const key = monthKey(row.created_at);
    const bucket = byMonth.get(key);
    if (bucket) {
      if (amount >= 0) bucket.in_cents += amount;
      else bucket.out_cents += -amount;
    }
    const kind = row.kind || "other";
    const cat = byKind.get(kind) ?? { kind, label: INSIGHT_LABELS[kind] ?? kind.replace(/_/g, " ").replace(/^./, (ch) => ch.toUpperCase()), out_cents: 0, in_cents: 0 };
    if (amount >= 0) {
      cat.in_cents += amount;
      totalIn += amount;
    } else {
      cat.out_cents += -amount;
      totalOut += -amount;
    }
    byKind.set(kind, cat);
  }
  const categories = [...byKind.values()].sort((a, b) => b.out_cents - a.out_cents || b.in_cents - a.in_cents);
  return { account: accountView(account), months, categories, totals: { in_cents: totalIn, out_cents: totalOut } };
}

function cleanMemo(value: unknown): string {
  if (value === undefined || value === null) return "";
  const memo = String(value).trim();
  if (memo.length > 140) fail("invalid", "Memo must be 140 characters or less");
  return memo;
}

function cleanIdempotencyKey(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const key = String(value);
  if (key.length < 8 || key.length > 100) fail("invalid", "Idempotency key must be 8 to 100 characters");
  return key;
}

export interface TransferInput {
  memberId: string;
  fromAccount?: unknown;
  toAccount?: unknown;
  toHandle?: unknown;
  amountCents?: unknown;
  memo?: unknown;
  idempotencyKey?: unknown;
  corporationId?: string;
  channel?: unknown;
  now?: Date;
}

export async function transfer(db: Db, input: TransferInput) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const memo = cleanMemo(input.memo);
  const clientKey = cleanIdempotencyKey(input.idempotencyKey);
  if (input.toAccount && input.toHandle) fail("invalid", "Pick one destination");
  return db.tx(async (q) => {
    const fromRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? "")]);
    const from = fromRows.rows[0];
    if (!from || from.kind === "gl") fail("account_not_found", "Source account not found", 404);
    if (from.member_id !== input.memberId) {
      let allowed = false;
      if (from.corporation_id && input.corporationId === from.corporation_id) {
        const officer = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [from.corporation_id, input.memberId]);
        allowed = officer.rows[0]?.role === "director" || officer.rows[0]?.role === "treasurer";
      }
      if (!allowed) fail("forbidden", "That account is not yours", 403);
    }
    if (from.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);

    if (from.member_id === input.memberId && Number(from.balance_cents) < amount) fail("insufficient_funds", "Insufficient funds");
    if (from.member_id === input.memberId) {
      const replayKey = clientKey ? `transfer:${input.memberId}:${clientKey}` : null;
      const previous = replayKey ? await q.query("SELECT 1 FROM ledger_tx WHERE idempotency_key = $1", [replayKey]) : null;
      if (!previous?.rows[0]) {
        const tierRow = await q.query<{ tier: string }>("SELECT COALESCE(tier_override, tier_id) AS tier FROM members WHERE id = $1", [input.memberId]);
        const tier = tierRow.rows[0] ? await getTier(q, tierRow.rows[0].tier) : null;
        if (tier) {
          const now = input.now ?? new Date();
          const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
          const used = await q.query<{ total: string }>(
            "SELECT COALESCE(SUM(-e.amount_cents), 0) AS total FROM ledger_entries e JOIN ledger_tx t ON t.seq = e.tx_seq JOIN accounts a ON a.id = e.account_id WHERE t.kind = 'transfer' AND t.actor_type = 'member' AND t.actor_id = $1 AND a.member_id = $1 AND e.amount_cents < 0 AND t.created_at >= $2",
            [input.memberId, startOfDay],
          );
          const limit = tier.transfer_limit_day_cents;
          if (Number(used.rows[0]?.total ?? 0) + amount > limit) fail("transfer_limit", `Your account type can send ${formatMoney(limit)} a day`, 403);
        }
      }
    }

    let to: AccountRow | undefined;
    if (input.toAccount) {
      const rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.toAccount)]);
      to = rows.rows[0];
      if (!to || to.kind === "gl") fail("payee_not_found", "That account does not exist", 404);
      if (to.status === "closed") fail("payee_not_found", "That account is closed", 404);
    } else if (input.toHandle) {
      const handle = String(input.toHandle).trim().replace(/^@/, "").toLowerCase();
      const rows = await q.query<AccountRow>(
        "SELECT a.* FROM accounts a JOIN members m ON m.id = a.member_id WHERE m.handle = $1 AND m.status <> 'closed' AND a.kind = 'checking' AND a.status <> 'closed' ORDER BY a.opened_at, a.id LIMIT 1",
        [handle],
      );
      to = rows.rows[0];
      if (!to) fail("payee_not_found", "No member with that handle has an open checking account", 404);
    } else {
      fail("invalid", "Pick a destination account or handle");
    }
    if (to.id === from.id) fail("same_account", "Pick a different destination account");

    const channel = String(input.channel ?? "web");
    const feeBps = Number(await getSetting<number>(q, "transfer_fee_bps", 0));
    let fee = feeBps > 0 ? Math.floor((amount * feeBps) / 10000) : 0;
    if (channel === "atm" && input.toHandle) fee += Number(await getSetting<number>(q, "atm_transfer_fee_cents", 100));
    const legs = [
      { account: from.id, amount: -(amount + fee) },
      { account: to.id, amount },
    ];
    if (fee > 0) legs.push({ account: GL.fees, amount: fee });

    const res = await post(q, {
      kind: "transfer",
      memo,
      legs,
      idempotencyKey: clientKey ? `transfer:${input.memberId}:${clientKey}` : null,
      actor: { type: "member", id: input.memberId },
      now: input.now,
    });
    if (!res.replayed && to.member_id) {
      await notify(q, to.member_id, "payment_received", "Payment received", `You received ${formatMoney(amount)}${memo ? ` (${memo})` : ""}.`);
    }
    if (!res.replayed) {
      const source = channel === "atm" ? "game" : "web";
      if (from.member_id) {
        await addEvent(q, { kind: "transfer_sent", title: "Transfer sent", body: `${formatMoney(amount)} sent${memo ? ` (${memo})` : ""}${fee > 0 ? `. Fee ${formatMoney(fee)}.` : "."}`, memberId: from.member_id, source });
      }
      if (to.member_id) {
        await addEvent(q, { kind: "transfer_received", title: "Transfer received", body: `${formatMoney(amount)} received${memo ? ` (${memo})` : ""}.`, memberId: to.member_id, source });
      }
    }
    const after = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = ANY($1::text[])", [[from.id, to.id]]);
    const map = new Map(after.rows.map((a) => [a.id, a]));
    const fromAfter = map.get(from.id)!;
    const toAfter = map.get(to.id)!;
    const entry = await q.query<{ id: string }>("SELECT id FROM ledger_entries WHERE tx_id = $1 AND account_id = $2 ORDER BY id ASC LIMIT 1", [res.txId, from.id]);
    return {
      tx_id: res.txId,
      seq: res.seq,
      replayed: res.replayed,
      amount_cents: amount,
      fee_cents: fee,
      memo,
      from: accountView(fromAfter),
      to: accountView(toAfter),
      from_entry_id: entry.rows[0] ? Number(entry.rows[0].id) : null,
    };
  });
}

export async function staffIssue(
  db: Db,
  input: { staffId: string; accountId?: unknown; amountCents?: unknown; reason?: unknown; idempotencyKey?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount === 0) fail("invalid", "Amount must be whole cents and not zero");
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 2 || reason.length > 140) fail("invalid", "Reason must be 2 to 140 characters");
  const key = cleanIdempotencyKey(input.idempotencyKey);
  const accountId = String(input.accountId ?? "");
  return db.tx(async (q) => {
    const rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [accountId]);
    const account = rows.rows[0];
    if (!account || account.kind === "gl") fail("account_not_found", "Account not found", 404);
    const legs = amount > 0
      ? [{ account: GL.treasury, amount: -amount }, { account: account.id, amount }]
      : [{ account: account.id, amount }, { account: GL.treasury, amount: -amount }];
    const res = await post(q, {
      kind: amount > 0 ? "issue" : "recall",
      memo: reason,
      legs,
      idempotencyKey: key ? `staff:${input.staffId}:${key}` : null,
      actor: { type: "staff", id: input.staffId },
      now: input.now,
    });
    const after = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [account.id]);
    return { tx_id: res.txId, seq: res.seq, replayed: res.replayed, amount_cents: amount, account: accountView(after.rows[0]) };
  });
}

export async function setAccountStatus(db: Db, input: { accountId: string; status?: unknown }) {
  const status = String(input.status ?? "");
  if (!["open", "frozen", "closed"].includes(status)) fail("invalid", "Status must be open, frozen or closed");
  const rows = await db.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [input.accountId]);
  const account = rows.rows[0];
  if (!account || account.kind === "gl") fail("account_not_found", "Account not found", 404);
  if (status === "closed" && Number(account.balance_cents) !== 0) fail("balance_not_zero", "Move the balance out before closing the account", 409);
  const updated = await db.query<AccountRow>("UPDATE accounts SET status = $2, closed_at = CASE WHEN $2 = 'closed' THEN now() ELSE NULL END WHERE id = $1 RETURNING *", [account.id, status]);
  return { account: accountView(updated.rows[0]) };
}

export async function openSavings(db: Db, memberId: string) {
  return db.tx(async (q) => {
    const member = await getMemberRow(q, memberId);
    if (member.status !== "active") fail("forbidden", "This membership is not active", 403);
    const existing = await q.query("SELECT 1 FROM accounts WHERE member_id = $1 AND kind = 'savings' AND status <> 'closed'", [memberId]);
    if (existing.rows[0]) fail("savings_exists", "You already have a savings account", 409);
    const typeId = member.tier_override ?? member.tier_id;
    const id = await newAccountId(q);
    const name = savingsAccountName(typeId);
    const rows = await q.query<AccountRow>("INSERT INTO accounts (id, kind, member_id, tier_id, name) VALUES ($1,'savings',$2,$3,$4) RETURNING *", [id, memberId, typeId, name]);
    await notify(q, memberId, "savings_opened", "Savings account opened", `Your ${name} account ${id} is open.`);
    return { account: accountView(rows.rows[0]) };
  });
}

export async function applyMemberType(q: Queryable, memberId: string, typeId: string): Promise<void> {
  await q.query("UPDATE members SET tier_id = $2, tier_override = NULL WHERE id = $1", [memberId, typeId]);
  await q.query(
    "UPDATE accounts SET tier_id = $2, name = CASE WHEN kind = 'checking' THEN $3 WHEN kind = 'savings' THEN $4 ELSE name END WHERE member_id = $1 AND kind IN ('checking','savings')",
    [memberId, typeId, checkingAccountName(typeId), savingsAccountName(typeId)],
  );
}

interface TypeApplicationRow {
  id: string;
  member_id: string;
  requested_type_id: string;
  status: string;
  staff_note: string;
  decided_at: string | null;
  created_at: string;
  type_name?: string | null;
  handle?: string | null;
}

function typeApplicationView(row: TypeApplicationRow) {
  return {
    id: row.id,
    member_id: row.member_id,
    requested_type_id: row.requested_type_id,
    type_name: row.type_name ?? null,
    handle: row.handle ?? null,
    status: row.status,
    staff_note: row.staff_note,
    decided_at: row.decided_at,
    created_at: row.created_at,
  };
}

export async function requestAccountType(db: Db, input: { memberId: string; typeId?: unknown }) {
  const typeId = String(input.typeId ?? "");
  if (!PERSONAL_TYPES.includes(typeId)) fail("invalid", "Pick Freedom Checking, Freedom Plus or Century Checking");
  return db.tx(async (q) => {
    const member = await getMemberRow(q, input.memberId);
    if (member.status !== "active") fail("forbidden", "This membership is not active", 403);
    const current = member.tier_override ?? member.tier_id;
    if (current === typeId) fail("same_type", "You already have that account type");
    const pending = await q.query("SELECT 1 FROM account_type_applications WHERE member_id = $1 AND status = 'pending'", [input.memberId]);
    if (pending.rows[0]) fail("request_pending", "You already have a request with staff", 409);
    const id = newId("ATR", 4);
    const rows = await q.query<TypeApplicationRow>("INSERT INTO account_type_applications (id, member_id, requested_type_id) VALUES ($1,$2,$3) RETURNING *", [id, input.memberId, typeId]);
    const type = await getTier(q, typeId);
    return typeApplicationView({ ...rows.rows[0], type_name: type ? type.name : null });
  });
}

export async function listAccountTypeApplications(q: Queryable, opts: { memberId?: string; status?: string | null; limit?: number } = {}) {
  const params: unknown[] = [opts.limit ?? 50];
  const where: string[] = [];
  if (opts.memberId) {
    params.push(opts.memberId);
    where.push(`r.member_id = $${params.length}`);
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`r.status = $${params.length}`);
  }
  const rows = await q.query<TypeApplicationRow>(
    `SELECT r.*, t.name AS type_name, m.handle FROM account_type_applications r JOIN tiers t ON t.id = r.requested_type_id JOIN members m ON m.id = r.member_id${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY r.created_at DESC LIMIT $1`,
    params,
  );
  return rows.rows.map(typeApplicationView);
}

export async function decideAccountTypeApplication(db: Db, input: { id: string; approve?: unknown; note?: unknown; staffId: string }) {
  return db.tx(async (q) => {
    const rows = await q.query<TypeApplicationRow>("SELECT * FROM account_type_applications WHERE id = $1 FOR UPDATE", [input.id]);
    const app = rows.rows[0];
    if (!app) fail("request_not_found", "Request not found", 404);
    if (app.status !== "pending") fail("request_closed", "That request was already decided", 409);
    const approve = input.approve !== false;
    const note = String(input.note ?? "").trim().slice(0, 200);
    const type = await getTier(q, app.requested_type_id);
    if (approve) await applyMemberType(q, app.member_id, app.requested_type_id);
    await q.query("UPDATE account_type_applications SET status = $2, staff_note = $3, decided_by = $4, decided_at = now() WHERE id = $1", [app.id, approve ? "approved" : "declined", note, input.staffId]);
    if (approve) await notify(q, app.member_id, "account_type", "Account type changed", `Your account type is now ${type ? type.name : app.requested_type_id}.${note ? ` Note from staff: ${note}` : ""}`);
    else await notify(q, app.member_id, "account_type", "Account type request declined", note || "Staff declined your request. You can ask again at any time.");
    return { id: app.id, status: approve ? "approved" : "declined" };
  });
}

export async function withdrawAccountTypeApplication(db: Db, input: { memberId: string; id: string }) {
  const res = await db.query("UPDATE account_type_applications SET status = 'withdrawn', decided_at = now() WHERE id = $1 AND member_id = $2 AND status = 'pending'", [input.id, input.memberId]);
  if (res.rowCount === 0) fail("request_not_found", "Request not found", 404);
  return { id: input.id, status: "withdrawn" };
}

export async function setMemberTier(db: Db, input: { memberId: string; tierId?: unknown }) {
  return db.tx(async (q) => {
    await getMemberRow(q, input.memberId);
    const tierId = String(input.tierId ?? "");
    if (!PERSONAL_TYPES.includes(tierId)) fail("invalid", "Personal members take Freedom Checking, Freedom Plus or Century Checking");
    const type = await getTier(q, tierId);
    if (!type) fail("tier_not_found", "Account type not found", 404);
    await applyMemberType(q, input.memberId, tierId);
    await notify(q, input.memberId, "account_type", "Account type changed", `Staff set your account type to ${type.name}.`);
    return memberProfile(q, input.memberId);
  });
}

export async function staffListMembers(q: Queryable, queryText: string, limit: number) {
  const like = `%${queryText.trim().toLowerCase()}%`;
  const rows = await q.query<MemberRow & { total_cents: string }>(
    "SELECT m.*, COALESCE((SELECT SUM(a.balance_cents) FROM accounts a WHERE a.member_id = m.id AND a.kind IN ('checking','savings') AND a.status <> 'closed'), 0) AS total_cents FROM members m WHERE $1 = '%%' OR lower(m.handle) LIKE $1 OR lower(COALESCE(m.email,'')) LIKE $1 OR lower(COALESCE(m.name,'')) LIKE $1 OR lower(COALESCE(m.discord,'')) LIKE $1 OR lower(COALESCE(m.mc_name,'')) LIKE $1 ORDER BY m.created_at DESC LIMIT $2",
    [like, limit],
  );
  return rows.rows.map((m) => ({
    ...memberView(m),
    total_deposits_cents: Number(m.total_cents),
    total_deposits: formatMoney(Number(m.total_cents)),
  }));
}

export async function staffAudit(q: Queryable) {
  const [ledger, balances] = await Promise.all([verifyLedger(q), auditBalances(q)]);
  return { ok: ledger.ok && balances.ok, ledger, balances };
}

export async function updateTierFields(db: Db, tierId: string, fields: Record<string, unknown>) {
  const tier = await getTier(db, tierId);
  if (!tier) fail("tier_not_found", "Account type not found", 404);
  const patch: Partial<Omit<TierRow, "id">> = {};
  const numeric: (keyof TierRow)[] = [
    "monthly_fee_cents",
    "savings_monthly_fee_cents",
    "checking_apr_bps",
    "savings_apr_bps",
    "transfer_limit_day_cents",
    "debit_daily_limit_cents",
    "min_deposit_cents",
    "rank",
  ];
  for (const key of numeric) {
    if (fields[key] === undefined) continue;
    const value = fields[key];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_CENTS) fail("invalid", `Invalid ${key}`);
    (patch as Record<string, unknown>)[key] = value;
  }
  if (fields.name !== undefined) patch.name = String(fields.name).trim().slice(0, 40) || tier.name;
  if (fields.auto !== undefined) patch.auto = Boolean(fields.auto);
  try {
    return await updateTier(db, tierId, patch);
  } catch (err) {
    return fail("tier_update", (err as Error).message, 404);
  }
}

export async function enrollMemberTotp(db: Db, memberId: string) {
  const { generateTotpSecret, otpauthUrl } = await import("./crypto.js");
  return db.tx(async (q) => {
    const member = await getMemberRow(q, memberId);
    if (member.totp_activated) fail("totp_active", "Two-step sign-in is already on", 409);
    const secret = generateTotpSecret();
    await q.query("UPDATE members SET totp_secret = $2 WHERE id = $1", [member.id, secret]);
    return { secret, otpauth_url: otpauthUrl("Emerald Union of Credit", member.handle, secret) };
  });
}

export async function activateMemberTotp(db: Db, memberId: string, codeInput: unknown, now = new Date()) {
  return db.tx(async (q) => {
    const member = await getMemberRow(q, memberId);
    if (!member.totp_secret) fail("totp_missing", "Start two-step sign-in first", 409);
    if (!verifyTotp(member.totp_secret, String(codeInput ?? ""), 1, now.getTime())) fail("invalid", "Wrong 6-digit code");
    await q.query("UPDATE members SET totp_activated = true WHERE id = $1", [member.id]);
    return { member: memberView({ ...member, totp_activated: true }) };
  });
}

export async function publicBoard(db: Db, version: string) {
  const accountTypes = await listTiers(db);
  const freedom = accountTypes.find((t) => t.id === "freedom");
  const notice = String(await getSetting<string>(db, "notice_of_day", ""));
  const leaderboard = await db.query<{ name: string; sector: string; balance_cents: string }>(
    "SELECT c.name, c.sector, a.balance_cents FROM corporations c JOIN accounts a ON a.id = c.treasury_account_id WHERE c.public_leaderboard = true AND c.status = 'active' AND a.status = 'open' ORDER BY a.balance_cents DESC, c.name LIMIT 10",
  );
  const totals = await db.query<{ deposits: string; credit: string }>(
    "SELECT (SELECT COALESCE(SUM(balance_cents), 0) FROM accounts WHERE kind IN ('checking','savings') AND status <> 'closed') AS deposits, (SELECT COALESCE(-SUM(balance_cents), 0) FROM accounts WHERE id = $1) AS credit",
    [GL.creditReceivable],
  );
  const now = new Date();
  const keys: string[] = [];
  for (let i = 5; i >= 0; i--) keys.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)).toISOString();
  const moveRows = await db.query<{ month: string; dep: string; cr: string }>(
    "SELECT to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, COALESCE(SUM(CASE WHEN a.kind IN ('checking','savings') THEN e.amount_cents ELSE 0 END), 0) AS dep, COALESCE(SUM(CASE WHEN e.account_id = $1 THEN e.amount_cents ELSE 0 END), 0) AS cr FROM ledger_entries e JOIN accounts a ON a.id = e.account_id WHERE e.created_at >= $2 GROUP BY 1",
    [GL.creditReceivable, start],
  );
  const moves = new Map(moveRows.rows.map((r) => [r.month, { dep: Number(r.dep), cr: Number(r.cr) }]));
  let depBalance = Number(totals.rows[0]?.deposits ?? 0);
  let creditBalance = Number(totals.rows[0]?.credit ?? 0);
  const charts: { month: string; label: string; deposits_cents: number; credit_cents: number }[] = [];
  for (let i = keys.length - 1; i >= 0; i--) {
    const key = keys[i];
    charts[i] = { month: key, label: monthLabel(key), deposits_cents: depBalance, credit_cents: creditBalance };
    const mv = moves.get(key) ?? { dep: 0, cr: 0 };
    depBalance -= mv.dep;
    creditBalance -= mv.cr;
  }
  const nextInterest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return {
    generated_at: now.toISOString(),
    core_version: version,
    notice_of_day: notice,
    next_interest_at: nextInterest.toISOString(),
    savings_apr_bps: freedom ? freedom.savings_apr_bps : 600,
    checking_apr_bps: freedom ? freedom.checking_apr_bps : 36,
    leaderboard: leaderboard.rows.map((r) => ({ name: r.name, sector: r.sector, sector_name: sectorName(r.sector), balance_cents: Number(r.balance_cents), balance: formatMoney(Number(r.balance_cents)) })),
    charts,
  };
}

export { listTiers, toTierView, pinHash };
