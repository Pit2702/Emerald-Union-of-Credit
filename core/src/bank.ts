import crypto from "node:crypto";
import type { Db, Queryable } from "./db.js";
import { fail, formatMoney, isCents, MAX_CENTS } from "./util.js";
import { hashPassword, verifyPassword, dummyPasswordCheck, verifyTotp, pinHash } from "./crypto.js";
import { post, GL, verifyLedger, auditBalances } from "./ledger.js";
import { getSetting, getTier, listTiers, updateTier, toTierView, type TierRow } from "./tiers.js";
import { createSession, deleteSession, type MemberRow, type StaffRow } from "./auth.js";
import { notify } from "./notifications.js";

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
    mc_name: m.mc_name,
    tier_id: m.tier_override ?? m.tier_id,
    status: m.status,
    credit_score: Number(m.credit_score ?? 600),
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
  let savingsId = await newAccountId(q);
  while (savingsId === checkingId) savingsId = await newAccountId(q);
  const rows: AccountRow[] = [
    { id: checkingId, kind: "checking", member_id: memberId, corporation_id: null, tier_id: tierId, name: "Everyday Checking", balance_cents: "0", status: "open", opened_at: new Date().toISOString(), closed_at: null },
    { id: savingsId, kind: "savings", member_id: memberId, corporation_id: null, tier_id: tierId, name: "Emerald Savings", balance_cents: "0", status: "open", opened_at: new Date().toISOString(), closed_at: null },
  ];
  const checking = await q.query<AccountRow>("INSERT INTO accounts (id, kind, member_id, tier_id, name) VALUES ($1,'checking',$2,$3,$4) RETURNING *", [checkingId, memberId, tierId, rows[0].name]);
  const savings = await q.query<AccountRow>("INSERT INTO accounts (id, kind, member_id, tier_id, name) VALUES ($1,'savings',$2,$3,$4) RETURNING *", [savingsId, memberId, tierId, rows[1].name]);
  return [checking.rows[0], savings.rows[0]];
}

export interface RegisterInput {
  handle?: unknown;
  password?: unknown;
  email?: unknown;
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
      "INSERT INTO members (id, handle, email, mc_name, password_hash, tier_id) VALUES ($1,$2,$3,$4,$5,'member') RETURNING *",
      [memberId, handle, email, mcName, passwordHash],
    );
    const accounts = await openAccounts(q, memberId, "member");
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

export async function accountHistory(q: Queryable, accountId: string, limit: number) {
  const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [accountId]);
  const account = accountRows.rows[0];
  if (!account) fail("account_not_found", "Account not found", 404);
  const rows = await q.query<{ id: string; tx_id: string; amount_cents: string; created_at: string; kind: string; memo: string; seq: string }>(
    "SELECT e.id, e.tx_id, e.amount_cents, e.created_at, t.kind, t.memo, t.seq FROM ledger_entries e JOIN ledger_tx t ON t.seq = e.tx_seq WHERE e.account_id = $1 ORDER BY e.id DESC LIMIT $2",
    [accountId, limit],
  );
  let running = Number(account.balance_cents);
  const entries = rows.rows.map((r) => {
    const amount = Number(r.amount_cents);
    const after = running;
    running -= amount;
    return {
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
  return { account: accountView(account), entries };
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
          if (Number(used.rows[0]?.total ?? 0) + amount > limit) fail("transfer_limit", `Your tier can send ${formatMoney(limit)} a day`, 403);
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

    const feeBps = Number(await getSetting<number>(q, "transfer_fee_bps", 0));
    const fee = feeBps > 0 ? Math.floor((amount * feeBps) / 10000) : 0;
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
    const after = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = ANY($1::text[])", [[from.id, to.id]]);
    const map = new Map(after.rows.map((a) => [a.id, a]));
    const fromAfter = map.get(from.id)!;
    const toAfter = map.get(to.id)!;
    return {
      tx_id: res.txId,
      seq: res.seq,
      replayed: res.replayed,
      amount_cents: amount,
      fee_cents: fee,
      memo,
      from: accountView(fromAfter),
      to: accountView(toAfter),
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

export async function setMemberTier(db: Db, input: { memberId: string; tierId?: unknown; auto?: unknown }) {
  return db.tx(async (q) => {
    const member = await getMemberRow(q, input.memberId);
    let override: string | null = null;
    if (input.auto !== true) {
      const tierId = String(input.tierId ?? "");
      if (!(await getTier(q, tierId))) fail("tier_not_found", "Tier not found", 404);
      override = tierId;
    }
    const effective = override ?? member.tier_id;
    await q.query("UPDATE members SET tier_override = $2 WHERE id = $1", [member.id, override]);
    await q.query("UPDATE accounts SET tier_id = $2 WHERE member_id = $1", [member.id, effective]);
    return memberProfile(q, member.id);
  });
}

export async function staffListMembers(q: Queryable, queryText: string, limit: number) {
  const like = `%${queryText.trim().toLowerCase()}%`;
  const rows = await q.query<MemberRow & { total_cents: string }>(
    "SELECT m.*, COALESCE((SELECT SUM(a.balance_cents) FROM accounts a WHERE a.member_id = m.id AND a.kind IN ('checking','savings') AND a.status <> 'closed'), 0) AS total_cents FROM members m WHERE $1 = '%%' OR lower(m.handle) LIKE $1 OR lower(COALESCE(m.email,'')) LIKE $1 OR lower(COALESCE(m.mc_name,'')) LIKE $1 ORDER BY m.created_at DESC LIMIT $2",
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
  if (!tier) fail("tier_not_found", "Tier not found", 404);
  const patch: Partial<Omit<TierRow, "id">> = {};
  const numeric: (keyof TierRow)[] = [
    "monthly_fee_cents",
    "savings_bonus_bps",
    "transfer_limit_day_cents",
    "debit_daily_limit_cents",
    "credit_limit_cents",
    "credit_apr_bps",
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

export { listTiers, toTierView, pinHash };
