import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { fail, formatMoney, isCents, newId } from "./util.js";
import { post } from "./ledger.js";
import { getTier } from "./tiers.js";
import { notify } from "./notifications.js";
import { accountView, accountInsights, accountHistory, newAccountId, transfer, type AccountRow } from "./bank.js";
import { createCard, cardDetail, cardView, type CardRow } from "./cards.js";
import { addEvent } from "./events.js";
import { requireSector, sectorName } from "./sectors.js";

interface CorpRow {
  id: string;
  name: string;
  registration: string;
  industry: string;
  sector: string;
  tier_id: string;
  treasury_account_id: string;
  status: string;
  public_leaderboard: boolean;
  created_at: string;
}

interface InvoiceRow {
  id: string;
  corporation_id: string;
  number: string;
  customer_member_id: string | null;
  amount_cents: string;
  memo: string;
  status: string;
  issued_at: string;
  due_at: string | null;
  paid_at: string | null;
  payment_tx_id: string | null;
}

export function invoiceView(row: InvoiceRow, extra: { customer_handle?: string | null; corporation_name?: string | null } = {}) {
  const cents = Number(row.amount_cents);
  const dueTime = row.due_at ? new Date(row.due_at).getTime() : NaN;
  return {
    id: row.id,
    corporation_id: row.corporation_id,
    corporation_name: extra.corporation_name ?? null,
    number: row.number,
    customer_handle: extra.customer_handle ?? null,
    amount_cents: cents,
    amount: formatMoney(cents),
    memo: row.memo,
    status: row.status,
    overdue: row.status === "open" && !Number.isNaN(dueTime) && dueTime < Date.now(),
    issued_at: row.issued_at,
    due_at: row.due_at,
    paid_at: row.paid_at,
  };
}

async function corpRow(q: Queryable, corpId: string): Promise<CorpRow> {
  const rows = await q.query<CorpRow>("SELECT * FROM corporations WHERE id = $1", [corpId]);
  if (!rows.rows[0]) fail("corp_not_found", "Corporation not found", 404);
  return rows.rows[0];
}

export async function corpRole(q: Queryable, corpId: string, memberId: string): Promise<string | null> {
  const rows = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [corpId, memberId]);
  return rows.rows[0]?.role ?? null;
}

async function requireOfficer(q: Queryable, corpId: string, memberId: string, roles: string[]): Promise<CorpRow> {
  const corp = await corpRow(q, corpId);
  const role = await corpRole(q, corpId, memberId);
  if (!role || !roles.includes(role)) fail("forbidden", "Only a director or treasurer of this corporation can do that", 403);
  return corp;
}

async function treasuryOf(q: Queryable, corp: CorpRow): Promise<AccountRow> {
  const rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [corp.treasury_account_id]);
  if (!rows.rows[0]) fail("account_not_found", "Corporation treasury not found", 404);
  return rows.rows[0];
}

export async function corpDetail(q: Queryable, corpId: string) {
  const corp = await corpRow(q, corpId);
  const treasury = await treasuryOf(q, corp);
  const officers = await q.query<{ member_id: string; role: string; title: string; handle: string }>(
    "SELECT o.member_id, o.role, o.title, m.handle FROM corporation_officers o JOIN members m ON m.id = o.member_id WHERE o.corporation_id = $1 ORDER BY CASE o.role WHEN 'director' THEN 0 WHEN 'treasurer' THEN 1 ELSE 2 END, m.handle",
    [corp.id],
  );
  const cards = await q.query<CardRow & { handle: string | null }>(
    "SELECT c.*, m.handle FROM cards c LEFT JOIN members m ON m.id = c.member_id WHERE c.corporation_id = $1 ORDER BY c.created_at DESC",
    [corp.id],
  );
  return {
    id: corp.id,
    name: corp.name,
    registration: corp.registration,
    sector: corp.sector,
    sector_name: sectorName(corp.sector),
    tier_id: corp.tier_id,
    status: corp.status,
    public_leaderboard: Boolean(corp.public_leaderboard),
    created_at: corp.created_at,
    treasury: accountView(treasury),
    officers: officers.rows.map((o) => ({ member_id: o.member_id, handle: o.handle, role: o.role, title: o.title })),
    cards: cards.rows.map((c) => ({ ...cardView(c), holder_handle: c.handle })),
  };
}

export async function createCorporation(db: Db, input: { memberId: string; name?: unknown; sector?: unknown }) {
  const name = String(input.name ?? "").trim();
  if (name.length < 2 || name.length > 60) fail("invalid", "Corporation name must be 2 to 60 characters");
  const sector = requireSector(input.sector);
  return db.tx(async (q) => {
    const member = await q.query<{ handle: string }>("SELECT handle FROM members WHERE id = $1 AND status = 'active'", [input.memberId]);
    if (!member.rows[0]) fail("member_not_found", "Member not found", 404);
    const existing = await q.query("SELECT 1 FROM corporations WHERE lower(name) = lower($1)", [name]);
    if (existing.rows[0]) fail("corp_name_taken", "A corporation with that name already exists", 409);
    const id = newId("CORP", 4);
    const registration = newId("REG", 4);
    const treasuryId = await newAccountId(q);
    await q.query("INSERT INTO corporations (id, name, registration, sector, tier_id, treasury_account_id) VALUES ($1,$2,$3,$4,'business',$5)", [id, name, registration, sector, treasuryId]);
    await q.query("INSERT INTO accounts (id, kind, corporation_id, tier_id, name) VALUES ($1, 'checking', $2, 'business', $3)", [treasuryId, id, `${name} Treasury`]);
    await q.query("INSERT INTO corporation_officers (corporation_id, member_id, role, title) VALUES ($1,$2,'director','Founder')", [id, input.memberId]);
    await notify(q, input.memberId, "corp_created", "Corporation chartered", `${name} is now registered with the Emerald Union of Credit. Treasury account ${treasuryId}.`);
    return corpDetail(q, id);
  });
}

export async function listMyCorporations(q: Queryable, memberId: string) {
  const rows = await q.query<CorpRow & { role: string; treasury_balance: string }>(
    "SELECT c.*, o.role, COALESCE(a.balance_cents, 0) AS treasury_balance FROM corporations c JOIN corporation_officers o ON o.corporation_id = c.id JOIN accounts a ON a.id = c.treasury_account_id WHERE o.member_id = $1 ORDER BY c.name",
    [memberId],
  );
  return rows.rows.map((c) => ({
    id: c.id,
    name: c.name,
    registration: c.registration,
    sector: c.sector,
    sector_name: sectorName(c.sector),
    status: c.status,
    role: c.role,
    treasury_account_id: c.treasury_account_id,
    treasury_balance_cents: Number(c.treasury_balance),
    treasury_balance: formatMoney(Number(c.treasury_balance)),
  }));
}

export async function getCorporation(db: Db, corpId: string, memberId: string) {
  const detail = await corpDetail(db, corpId);
  const role = await corpRole(db, corpId, memberId);
  if (!role) fail("forbidden", "You are not an officer of that corporation", 403);
  return { ...detail, your_role: role };
}

export async function addOfficer(db: Db, input: { actorMemberId: string; corpId: string; handle?: unknown; memberId?: unknown; role?: unknown; title?: unknown }) {
  const role = String(input.role ?? "employee");
  if (!["director", "treasurer", "employee"].includes(role)) fail("invalid", "Role must be director, treasurer or employee");
  const title = String(input.title ?? "").trim().slice(0, 40);
  return db.tx(async (q) => {
    await requireOfficer(q, input.corpId, input.actorMemberId, ["director"]);
    const handle = input.handle ? String(input.handle).trim().replace(/^@/, "").toLowerCase() : null;
    const target = input.memberId
      ? await q.query<{ id: string; status: string }>("SELECT id, status FROM members WHERE id = $1", [String(input.memberId)])
      : await q.query<{ id: string; status: string }>("SELECT id, status FROM members WHERE handle = $1", [handle ?? ""]);
    const member = target.rows[0];
    if (!member || member.status !== "active") fail("member_not_found", "No active member with that handle", 404);
    const current = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [input.corpId, member.id]);
    if (current.rows[0]?.role === "director" && role !== "director") await ensureAnotherDirector(q, input.corpId, member.id);
    await q.query(
      "INSERT INTO corporation_officers (corporation_id, member_id, role, title) VALUES ($1,$2,$3,$4) ON CONFLICT (corporation_id, member_id) DO UPDATE SET role = EXCLUDED.role, title = EXCLUDED.title",
      [input.corpId, member.id, role, title],
    );
    await notify(q, member.id, "corp_officer", "Corporation role", `You are now ${role} of ${(await corpRow(q, input.corpId)).name}.`);
    return corpDetail(q, input.corpId);
  });
}

async function ensureAnotherDirector(q: Queryable, corpId: string, excludedMemberId: string): Promise<void> {
  const rows = await q.query<{ count: string }>("SELECT COUNT(*) AS count FROM corporation_officers WHERE corporation_id = $1 AND role = 'director' AND member_id <> $2", [corpId, excludedMemberId]);
  if (Number(rows.rows[0]?.count ?? 0) === 0) fail("last_director", "A corporation needs at least one director", 409);
}

export async function removeOfficer(db: Db, input: { actorMemberId: string; corpId: string; memberId: string }) {
  return db.tx(async (q) => {
    await requireOfficer(q, input.corpId, input.actorMemberId, ["director"]);
    const current = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [input.corpId, input.memberId]);
    if (!current.rows[0]) fail("officer_not_found", "That member is not an officer", 404);
    if (current.rows[0].role === "director") await ensureAnotherDirector(q, input.corpId, input.memberId);
    await q.query("DELETE FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [input.corpId, input.memberId]);
    return corpDetail(q, input.corpId);
  });
}

export async function corpTransfer(
  db: Db,
  input: { actorMemberId: string; corpId: string; fromAccount?: unknown; toAccount?: unknown; toHandle?: unknown; amountCents?: unknown; memo?: unknown; idempotencyKey?: unknown; now?: Date },
) {
  const corp = await requireOfficer(db, input.corpId, input.actorMemberId, ["director", "treasurer"]);
  let fromAccount = input.fromAccount;
  if (!fromAccount) fromAccount = corp.treasury_account_id;
  const rows = await db.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(fromAccount)]);
  if (!rows.rows[0] || rows.rows[0].corporation_id !== corp.id) fail("account_not_found", "That is not this corporation's account", 404);
  return transfer(db, {
    memberId: input.actorMemberId,
    fromAccount,
    toAccount: input.toAccount,
    toHandle: input.toHandle,
    amountCents: input.amountCents,
    memo: input.memo,
    idempotencyKey: input.idempotencyKey,
    corporationId: corp.id,
    now: input.now,
  });
}

export async function issueCorpCard(
  db: Db,
  config: Config,
  input: { actorMemberId: string; corpId: string; handle?: unknown; pin?: unknown; label?: unknown; dailyLimitCents?: unknown },
) {
  if (!/^\d{4}$/.test(String(input.pin ?? ""))) fail("invalid", "PIN must be 4 digits");
  return db.tx(async (q) => {
    const corp = await requireOfficer(q, input.corpId, input.actorMemberId, ["director", "treasurer"]);
    const handle = String(input.handle ?? "").trim().replace(/^@/, "").toLowerCase();
    const target = await q.query<{ id: string }>("SELECT id FROM members WHERE handle = $1 AND status = 'active'", [handle]);
    if (!target.rows[0]) fail("member_not_found", "No active member with that handle", 404);
    const treasury = await treasuryOf(q, corp);
    if (treasury.status !== "open") fail("account_frozen", "The treasury account is not open", 403);
    const tier = await getTier(q, "business");
    const businessLimit = tier ? tier.debit_daily_limit_cents : 0;
    let limit = 0;
    if (input.dailyLimitCents !== undefined) {
      const requested = input.dailyLimitCents;
      if (!isCents(requested) || requested <= 0) fail("invalid", "Invalid daily limit");
      limit = Math.min(requested, businessLimit);
    }
    const card = await createCard(q, config, {
      kind: "debit",
      memberId: target.rows[0].id,
      accountId: treasury.id,
      corporationId: corp.id,
      label: input.label ? String(input.label) : `${corp.name} card`,
      pin: String(input.pin),
      dailyLimitCents: limit,
    });
    await notify(q, target.rows[0].id, "corp_card", "Company card issued", `${corp.name} gave you a company card ending ${card.last4}.`);
    return { ...cardDetail(config, card), holder_handle: handle };
  });
}

export async function createInvoice(
  db: Db,
  input: { actorMemberId: string; corpId: string; customerHandle?: unknown; amountCents?: unknown; memo?: unknown; dueDays?: unknown; now?: Date },
) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const memo = String(input.memo ?? "").trim().slice(0, 140);
  const dueDays = Math.min(365, Math.max(1, Number(input.dueDays ?? 30) || 30));
  const now = input.now ?? new Date();
  const customerHandle = String(input.customerHandle ?? "").trim().replace(/^@/, "").toLowerCase();
  return db.tx(async (q) => {
    const corp = await requireOfficer(q, input.corpId, input.actorMemberId, ["director", "treasurer"]);
    const customer = await q.query<{ id: string; handle: string }>("SELECT id, handle FROM members WHERE handle = $1 AND status = 'active'", [customerHandle]);
    if (!customer.rows[0]) fail("member_not_found", "No active member with that handle", 404);
    const count = await q.query<{ count: string }>("SELECT COUNT(*) AS count FROM invoices WHERE corporation_id = $1", [corp.id]);
    const number = `INV-${String(Number(count.rows[0]?.count ?? 0) + 1).padStart(4, "0")}`;
    const id = newId("INV", 4);
    const dueAt = new Date(now.getTime() + dueDays * 86400 * 1000);
    const rows = await q.query<InvoiceRow>(
      "INSERT INTO invoices (id, corporation_id, number, customer_member_id, amount_cents, memo, issued_at, due_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [id, corp.id, number, customer.rows[0].id, amount, memo, now, dueAt],
    );
    await notify(q, customer.rows[0].id, "invoice", `Invoice ${number} from ${corp.name}`, `${formatMoney(amount)} is due by ${dueAt.toISOString().slice(0, 10)}${memo ? `: ${memo}` : ""}.`);
    return invoiceView(rows.rows[0], { customer_handle: customer.rows[0].handle, corporation_name: corp.name });
  });
}

export async function listCorpInvoices(q: Queryable, corpId: string) {
  const rows = await q.query<InvoiceRow & { customer_handle: string | null; corporation_name: string }>(
    "SELECT i.*, m.handle AS customer_handle, c.name AS corporation_name FROM invoices i JOIN corporations c ON c.id = i.corporation_id LEFT JOIN members m ON m.id = i.customer_member_id WHERE i.corporation_id = $1 ORDER BY i.issued_at DESC LIMIT 100",
    [corpId],
  );
  return rows.rows.map((r) => invoiceView(r, { customer_handle: r.customer_handle, corporation_name: r.corporation_name }));
}

export async function listMyInvoices(q: Queryable, memberId: string) {
  const rows = await q.query<InvoiceRow & { customer_handle: string | null; corporation_name: string }>(
    "SELECT i.*, m.handle AS customer_handle, c.name AS corporation_name FROM invoices i JOIN corporations c ON c.id = i.corporation_id LEFT JOIN members m ON m.id = i.customer_member_id WHERE i.customer_member_id = $1 ORDER BY i.issued_at DESC LIMIT 100",
    [memberId],
  );
  return rows.rows.map((r) => invoiceView(r, { customer_handle: r.customer_handle, corporation_name: r.corporation_name }));
}

export async function payInvoice(db: Db, input: { memberId: string; invoiceId?: unknown; fromAccount?: unknown; idempotencyKey?: unknown; now?: Date }) {
  const key = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 ? `invoice:${input.memberId}:${input.idempotencyKey}` : null;
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const rows = await q.query<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 FOR UPDATE", [String(input.invoiceId ?? "")]);
    const invoice = rows.rows[0];
    if (!invoice) fail("invoice_not_found", "Invoice not found", 404);
    if (invoice.customer_member_id !== input.memberId) fail("forbidden", "This invoice is not yours to pay", 403);
    const corp = await corpRow(q, invoice.corporation_id);
    if (key) {
      const prev = await q.query<{ id: string }>("SELECT id FROM ledger_tx WHERE idempotency_key = $1", [key]);
      if (prev.rows[0]) {
        const srcRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? "")]);
        const sourceView = srcRows.rows[0] && srcRows.rows[0].member_id === input.memberId ? accountView(srcRows.rows[0]) : null;
        return { tx_id: prev.rows[0].id, replayed: true, invoice: invoiceView(invoice, { corporation_name: corp.name }), amount_cents: Number(invoice.amount_cents), from: sourceView };
      }
    }
    if (invoice.status !== "open") fail("invoice_closed", `This invoice is ${invoice.status}`, 409);
    const treasury = await treasuryOf(q, corp);
    const sourceRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.fromAccount ?? "")]);
    const source = sourceRows.rows[0];
    if (!source || source.kind === "gl") fail("account_not_found", "Source account not found", 404);
    if (source.member_id !== input.memberId) fail("forbidden", "That account is not yours", 403);
    if (source.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    if (Number(source.balance_cents) < Number(invoice.amount_cents)) fail("insufficient_funds", "Insufficient funds");
    const amount = Number(invoice.amount_cents);
    const res = await post(q, {
      kind: "invoice_payment",
      memo: `Invoice ${invoice.number} - ${corp.name}`,
      legs: [{ account: source.id, amount: -amount }, { account: treasury.id, amount }],
      idempotencyKey: key,
      actor: { type: "member", id: input.memberId },
      now,
    });
    let updated = invoice;
    if (!res.replayed) {
      updated = (await q.query<InvoiceRow>("UPDATE invoices SET status = 'paid', paid_at = $2, payment_tx_id = $3 WHERE id = $1 RETURNING *", [invoice.id, now, res.txId])).rows[0];
      await notify(q, input.memberId, "invoice_paid", `Invoice ${invoice.number} paid`, `You paid ${formatMoney(amount)} to ${corp.name}.`);
      const officers = await q.query<{ member_id: string }>("SELECT member_id FROM corporation_officers WHERE corporation_id = $1 AND role IN ('director','treasurer')", [corp.id]);
      const payerHandle = (await q.query<{ handle: string }>("SELECT handle FROM members WHERE id = $1", [input.memberId])).rows[0]?.handle ?? "A member";
      for (const officer of officers.rows) {
        await notify(q, officer.member_id, "invoice_paid", `Invoice ${invoice.number} paid`, `@${payerHandle} paid ${formatMoney(amount)} to ${corp.name}.`);
        await addEvent(q, { kind: "invoice_paid", title: `Invoice ${invoice.number} paid`, body: `@${payerHandle} paid ${formatMoney(amount)} to ${corp.name}.`, memberId: officer.member_id });
      }
      await addEvent(q, { kind: "invoice_paid", title: `Invoice ${invoice.number} paid`, body: `You paid ${formatMoney(amount)} to ${corp.name} (invoice ${invoice.number}).`, memberId: input.memberId });
    }
    const after = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [source.id])).rows[0];
    return {
      tx_id: res.txId,
      replayed: res.replayed,
      invoice: invoiceView(updated, { corporation_name: corp.name }),
      amount_cents: amount,
      from: accountView(after),
    };
  });
}

export async function voidInvoice(db: Db, input: { actorMemberId: string; corpId: string; invoiceId: string }) {
  return db.tx(async (q) => {
    await requireOfficer(q, input.corpId, input.actorMemberId, ["director", "treasurer"]);
    const rows = await q.query<InvoiceRow>("SELECT * FROM invoices WHERE id = $1 FOR UPDATE", [input.invoiceId]);
    const invoice = rows.rows[0];
    if (!invoice || invoice.corporation_id !== input.corpId) fail("invoice_not_found", "Invoice not found", 404);
    if (invoice.status !== "open") fail("invoice_closed", `This invoice is ${invoice.status}`, 409);
    const updated = await q.query<InvoiceRow>("UPDATE invoices SET status = 'void' WHERE id = $1 RETURNING *", [invoice.id]);
    return invoiceView(updated.rows[0]);
  });
}

export async function setCorpLeaderboard(db: Db, input: { actorMemberId: string; corpId: string; isPublic?: unknown }) {
  return db.tx(async (q) => {
    await requireOfficer(q, input.corpId, input.actorMemberId, ["director", "treasurer"]);
    const updated = await q.query<CorpRow>("UPDATE corporations SET public_leaderboard = $2 WHERE id = $1 RETURNING *", [input.corpId, Boolean(input.isPublic)]);
    await notify(q, input.actorMemberId, "corp_leaderboard", "Public leaderboard changed", Boolean(input.isPublic) ? "Your corporation is now shown on the public leaders board." : "Your corporation is no longer shown on the public leaders board.");
    return corpDetail(q, updated.rows[0].id);
  });
}

export async function runPayroll(
  db: Db,
  input: { actorMemberId: string; corpId: string; items?: unknown; idempotencyKey?: unknown; now?: Date },
) {
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 50) fail("invalid", "Payroll needs 1 to 50 items");
  const key = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 ? `payroll:${input.corpId}:${input.idempotencyKey}` : null;
  const now = input.now ?? new Date();
  const items = input.items.map((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const handle = String(item.handle ?? "").trim().replace(/^@/, "").toLowerCase();
    const amount = item.amount_cents;
    if (!/^[a-z0-9_]{3,24}$/.test(handle)) fail("invalid", "Invalid handle in payroll");
    if (!isCents(amount) || amount <= 0) fail("invalid", "Invalid amount in payroll");
    return { handle, amountCents: amount, memo: String(item.memo ?? "").trim().slice(0, 100) };
  });
  const total = items.reduce((sum, i) => sum + i.amountCents, 0);
  return db.tx(async (q) => {
    const corp = await requireOfficer(q, input.corpId, input.actorMemberId, ["director", "treasurer"]);
    const treasury = await treasuryOf(q, corp);
    if (treasury.status !== "open") fail("account_frozen", "The treasury account is not open", 403);
    const legs = [{ account: treasury.id, amount: -total }];
    const paid: { handle: string; member_id: string; amount_cents: number }[] = [];
    for (const item of items) {
      const payee = await q.query<{ id: string }>("SELECT id FROM members WHERE handle = $1 AND status = 'active'", [item.handle]);
      if (!payee.rows[0]) fail("payee_not_found", `No active member with handle ${item.handle}`, 404);
      const accounts = await q.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'checking' AND status <> 'closed' ORDER BY opened_at, id LIMIT 1", [payee.rows[0].id]);
      if (!accounts.rows[0]) fail("payee_not_found", `@${item.handle} has no open checking account`, 404);
      legs.push({ account: accounts.rows[0].id, amount: item.amountCents });
      paid.push({ handle: item.handle, member_id: payee.rows[0].id, amount_cents: item.amountCents });
    }
    if (Number(treasury.balance_cents) < total) fail("insufficient_funds", "The treasury does not have enough funds for this payroll");
    const res = await post(q, {
      kind: "payroll",
      memo: `Payroll - ${corp.name}`,
      legs,
      idempotencyKey: key,
      actor: { type: "member", id: input.actorMemberId },
      now,
    });
    if (!res.replayed) {
      await q.query("INSERT INTO payroll_runs (id, corporation_id, actor_member_id, total_cents, recipient_count, tx_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)", [newId("PAY", 4), corp.id, input.actorMemberId, total, paid.length, res.txId, now]);
      for (const p of paid) await notify(q, p.member_id, "payroll", "Payroll received", `${corp.name} paid you ${formatMoney(p.amount_cents)}.`);
    }
    return { tx_id: res.txId, replayed: res.replayed, total_cents: total, total: formatMoney(total), count: paid.length, items: paid.map((p) => ({ handle: p.handle, amount_cents: p.amount_cents, amount: formatMoney(p.amount_cents) })) };
  });
}

export async function corpOverview(db: Db, corpId: string, memberId: string) {
  const corporation = await getCorporation(db, corpId, memberId);
  const treasuryId = corporation.treasury.id;
  const insights = await accountInsights(db, treasuryId);
  const recent = await accountHistory(db, treasuryId, 8);
  const invRows = await db.query<{ status: string; count: string; total: string; overdue_count: string; overdue_total: string }>(
    "SELECT status, COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS total, COUNT(*) FILTER (WHERE due_at IS NOT NULL AND due_at < now()) AS overdue_count, COALESCE(SUM(amount_cents) FILTER (WHERE due_at IS NOT NULL AND due_at < now()), 0) AS overdue_total FROM invoices WHERE corporation_id = $1 GROUP BY status",
    [corpId],
  );
  const summary = {
    open_count: 0,
    open_cents: 0,
    open: formatMoney(0),
    overdue_count: 0,
    overdue_cents: 0,
    overdue: formatMoney(0),
    paid_count: 0,
    paid_cents: 0,
    paid: formatMoney(0),
    void_count: 0,
    void_cents: 0,
    void: formatMoney(0),
  };
  for (const row of invRows.rows) {
    const count = Number(row.count);
    const total = Number(row.total);
    if (row.status === "open") {
      summary.open_count = count;
      summary.open_cents = total;
      summary.open = formatMoney(total);
      summary.overdue_count = Number(row.overdue_count);
      summary.overdue_cents = Number(row.overdue_total);
      summary.overdue = formatMoney(Number(row.overdue_total));
    } else if (row.status === "paid") {
      summary.paid_count = count;
      summary.paid_cents = total;
      summary.paid = formatMoney(total);
    } else if (row.status === "void") {
      summary.void_count = count;
      summary.void_cents = total;
      summary.void = formatMoney(total);
    }
  }
  const payroll = await db.query<{ id: string; total_cents: string; recipient_count: number; tx_id: string; created_at: string | Date }>(
    "SELECT id, total_cents, recipient_count, tx_id, created_at FROM payroll_runs WHERE corporation_id = $1 ORDER BY created_at DESC LIMIT 12",
    [corpId],
  );
  return {
    corporation,
    treasury_insights: insights,
    recent_entries: recent.entries,
    invoices_summary: summary,
    payroll_runs: payroll.rows.map((p) => {
      const cents = Number(p.total_cents);
      return { id: p.id, total_cents: cents, total: formatMoney(cents), recipient_count: Number(p.recipient_count), tx_id: p.tx_id, created_at: p.created_at };
    }),
  };
}
