import crypto from "node:crypto";
import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { AppError, fail, formatMoney, isCents, newId, randomToken } from "./util.js";
import { encryptSecret, decryptSecret, pinHash, safeEqual, hmacHex, verifyPassword } from "./crypto.js";
import { post, GL } from "./ledger.js";
import { getTier, getSetting } from "./tiers.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";
import { createSession, type MemberRow } from "./auth.js";
import { addEvent, addAlert } from "./events.js";

export const CARD_LIMIT_MAX_CENTS = 500000;
export const EXPRESS_PAY_MAX_CENTS = 5000;
export const EXPRESS_PAY_MAX_CONSECUTIVE = 3;
export const LOCKED_MESSAGE = "This card is locked after wrong PIN tries. Unlock it in online banking with the card PIN and your password.";

export interface CardRow {
  id: string;
  kind: string;
  label: string;
  account_id: string | null;
  credit_account_id: string | null;
  member_id: string | null;
  corporation_id: string | null;
  number_cipher: string;
  number_hash: string | null;
  last4: string;
  exp_month: number;
  exp_year: number;
  cvv_cipher: string;
  pin_hash: string;
  status: string;
  daily_limit_cents: string;
  atm_daily_limit_cents: string;
  pin_fails: number;
  pin_changes: number;
  pin_locked: boolean;
  express_pay_enabled: boolean;
  express_pay_streak: number;
  disk_key_hash: string | null;
  disk_written_at: string | null;
  disk_written_by: string | null;
  disk_written_label: string | null;
  created_at: string;
  cancelled_at: string | null;
}

export const CARD_KIND_NAMES: Record<string, string> = {
  debit: "Emerald Card",
  credit: "Credit Card Classic",
  credit_plus: "Credit Card Plus",
};

function diskKeyHash(config: Config, key: string): string {
  return hmacHex(config.secret, `disk:${key}`);
}

export async function cardByKey(q: Queryable, config: Config, key: string, lock = false): Promise<CardRow | undefined> {
  if (!key || key.length > 200) return undefined;
  const rows = await q.query<CardRow>(`SELECT * FROM cards WHERE disk_key_hash = $1${lock ? " FOR UPDATE" : ""}`, [diskKeyHash(config, key)]);
  return rows.rows[0];
}

export function luhnCheckDigit(prefix: string): string {
  let sum = 0;
  let alt = true;
  for (let i = prefix.length - 1; i >= 0; i--) {
    let n = prefix.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return String((10 - (sum % 10)) % 10);
}

export function luhnValid(number: string): boolean {
  if (!/^\d{12,19}$/.test(number)) return false;
  let sum = 0;
  let alt = false;
  for (let i = number.length - 1; i >= 0; i--) {
    let n = number.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function randomDigits(count: number): string {
  let out = "";
  for (let i = 0; i < count; i++) out += crypto.randomInt(0, 10);
  return out;
}

function newCardNumber(): string {
  const prefix = "4519" + randomDigits(11);
  return prefix + luhnCheckDigit(prefix);
}

function formatCardNumber(number: string): string {
  return number.replace(/(\d{4})(?=\d)/g, "$1 ");
}

function normalizeCardNumber(input: unknown): string {
  return String(input ?? "").replace(/[^0-9]/g, "");
}

export function cardExpired(card: { exp_month: number; exp_year: number }, now: Date): boolean {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  return year > card.exp_year || (year === card.exp_year && month > card.exp_month);
}

export function cardView(card: CardRow) {
  return {
    id: card.id,
    kind: card.kind,
    label: card.label,
    last4: card.last4,
    expiry: `${String(card.exp_month).padStart(2, "0")}/${String(card.exp_year).slice(-2)}`,
    status: card.status,
    member_id: card.member_id,
    corporation_id: card.corporation_id,
    account_id: card.account_id,
    credit_account_id: card.credit_account_id,
    daily_limit_cents: Number(card.daily_limit_cents ?? 0),
    atm_daily_limit_cents: Number(card.atm_daily_limit_cents ?? 0),
    pin_locked: Boolean(card.pin_locked),
    pin_changes: Number(card.pin_changes ?? 0),
    express_pay_enabled: Boolean(card.express_pay_enabled),
    express_pay_streak: Number(card.express_pay_streak ?? 0),
    express_pay_remaining: card.express_pay_enabled ? Math.max(0, EXPRESS_PAY_MAX_CONSECUTIVE - Number(card.express_pay_streak ?? 0)) : 0,
    express_pay_max_cents: EXPRESS_PAY_MAX_CENTS,
    express_pay_max_consecutive: EXPRESS_PAY_MAX_CONSECUTIVE,
    disk_written_at: card.disk_written_at ?? null,
    disk_written_by: card.disk_written_by ?? null,
    disk_written_label: card.disk_written_label ?? null,
    created_at: card.created_at,
    cancelled_at: card.cancelled_at,
  };
}

export function cardDetail(config: Config, card: CardRow) {
  return {
    ...cardView(card),
    number: formatCardNumber(decryptSecret(config.secret, card.number_cipher)),
    exp_month: card.exp_month,
    exp_year: card.exp_year,
    cvv: decryptSecret(config.secret, card.cvv_cipher),
  };
}

async function corpRole(q: Queryable, corporationId: string, memberId: string): Promise<string | null> {
  const rows = await q.query<{ role: string }>("SELECT role FROM corporation_officers WHERE corporation_id = $1 AND member_id = $2", [corporationId, memberId]);
  return rows.rows[0]?.role ?? null;
}

async function canManageCard(q: Queryable, card: CardRow, memberId: string): Promise<boolean> {
  if (card.member_id === memberId) return true;
  if (card.corporation_id) {
    const role = await corpRole(q, card.corporation_id, memberId);
    return role === "director" || role === "treasurer";
  }
  return false;
}

async function tierDebitLimit(q: Queryable, card: CardRow): Promise<number> {
  let tierId: string | null = null;
  if (card.corporation_id) tierId = "business";
  else if (card.member_id) {
    const rows = await q.query<{ tier: string }>("SELECT COALESCE(tier_override, tier_id) AS tier FROM members WHERE id = $1", [card.member_id]);
    tierId = rows.rows[0]?.tier ?? null;
  }
  const tier = tierId ? await getTier(q, tierId) : null;
  return tier ? tier.debit_daily_limit_cents : 0;
}

export async function cardDailyLimit(q: Queryable, card: CardRow): Promise<number> {
  const explicit = Number(card.daily_limit_cents);
  if (card.kind !== "debit") return explicit > 0 ? explicit : Number.MAX_SAFE_INTEGER;
  const tierLimit = await tierDebitLimit(q, card);
  if (card.corporation_id) return Math.min(tierLimit, explicit > 0 ? explicit : tierLimit);
  return explicit > 0 ? explicit : tierLimit;
}

export async function cardAtmDailyLimit(q: Queryable, card: CardRow): Promise<number> {
  if (card.kind !== "debit") return Number.MAX_SAFE_INTEGER;
  const explicit = Number(card.atm_daily_limit_cents ?? 0);
  if (explicit > 0) return explicit;
  return tierDebitLimit(q, card);
}

export async function createCard(
  q: Queryable,
  config: Config,
  input: { kind: "debit" | "credit" | "credit_plus"; memberId: string; accountId?: string | null; creditAccountId?: string | null; corporationId?: string | null; label?: string; pin: string; dailyLimitCents?: number; now?: Date; feeWaived?: boolean },
): Promise<CardRow> {
  if (!/^\d{4}$/.test(input.pin)) fail("invalid", "PIN must be 4 digits");
  const now = input.now ?? new Date();
  const number = newCardNumber();
  const cvv = randomDigits(3).padStart(3, "0");
  const id = newId("CARD", 4);
  const label = (input.label ?? "").trim().slice(0, 40) || CARD_KIND_NAMES[input.kind] || "Card";
  const expMonth = now.getUTCMonth() + 1;
  const expYear = now.getUTCFullYear() + 3;
  const rows = await q.query<CardRow>(
    "INSERT INTO cards (id, kind, label, account_id, credit_account_id, member_id, corporation_id, number_cipher, number_hash, last4, exp_month, exp_year, cvv_cipher, pin_hash, daily_limit_cents) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *",
    [
      id,
      input.kind,
      label,
      input.accountId ?? null,
      input.creditAccountId ?? null,
      input.memberId,
      input.corporationId ?? null,
      encryptSecret(config.secret, number),
      hmacHex(config.secret, `card:${number}`),
      number.slice(-4),
      expMonth,
      expYear,
      encryptSecret(config.secret, cvv),
      pinHash(config.secret, id, input.pin),
      input.dailyLimitCents ?? 0,
    ],
  );
  if (!input.feeWaived && !input.corporationId) {
    const fee = Number(await getSetting<number>(q, "card_fee_cents", 1500));
    if (fee > 0) {
      const cash = await q.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'checking' AND status = 'open' ORDER BY opened_at, id LIMIT 1", [input.memberId]);
      const payer = cash.rows[0];
      if (!payer || Number(payer.balance_cents) < fee) fail("insufficient_funds", `Your checking account needs ${formatMoney(fee)} for the card fee`, 403);
      await post(q, {
        kind: "card_fee",
        memo: `Card fee: ${label}`,
        legs: [{ account: payer.id, amount: -fee }, { account: GL.fees, amount: fee }],
        actor: { type: "member", id: input.memberId },
        now,
      });
      await notify(q, input.memberId, "card_fee", "Card fee", `${formatMoney(fee)} was taken from ${payer.id} for your new card ending ${number.slice(-4)}.`);
    }
  }
  return rows.rows[0];
}

export async function issueDebitCard(db: Db, config: Config, input: { memberId: string; accountId?: unknown; label?: unknown; pin?: unknown }) {
  if (String(input.pin ?? "").length !== 4) fail("invalid", "PIN must be 4 digits");
  const accountId = String(input.accountId ?? "");
  return db.tx(async (q) => {
    const rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [accountId]);
    const account = rows.rows[0];
    if (!account || account.kind !== "checking") fail("account_not_found", "Checking account not found", 404);
    if (account.member_id !== input.memberId) fail("forbidden", "That account is not yours", 403);
    if (account.status === "closed") fail("account_closed", "That account is closed");
    const card = await createCard(q, config, { kind: "debit", memberId: input.memberId, accountId: account.id, label: input.label ? String(input.label) : undefined, pin: String(input.pin) });
    return cardDetail(config, card);
  });
}

export async function issueCreditCard(db: Db, config: Config, input: { memberId: string; creditAccountId?: unknown; label?: unknown; pin?: unknown }) {
  if (String(input.pin ?? "").length !== 4) fail("invalid", "PIN must be 4 digits");
  const creditAccountId = String(input.creditAccountId ?? "");
  return db.tx(async (q) => {
    const rows = await q.query<{ id: string; member_id: string; status: string; product: string }>("SELECT id, member_id, status, product FROM credit_accounts WHERE id = $1", [creditAccountId]);
    const credit = rows.rows[0];
    if (!credit || credit.member_id !== input.memberId) fail("account_not_found", "Credit account not found", 404);
    if (credit.status !== "active") fail("account_frozen", "This credit account is not active");
    const kind = credit.product === "credit" ? "credit" : "credit_plus";
    const card = await createCard(q, config, { kind, memberId: input.memberId, creditAccountId: credit.id, label: input.label ? String(input.label) : undefined, pin: String(input.pin) });
    return cardDetail(config, card);
  });
}

export async function replaceCard(db: Db, config: Config, input: { memberId: string; cardId: string; pin?: unknown; label?: unknown }) {
  if (!/^\d{4}$/.test(String(input.pin ?? ""))) fail("invalid", "PIN must be 4 digits");
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const old = rows.rows[0];
    if (!old) fail("card_not_found", "Card not found", 404);
    if (!(await canManageCard(q, old, input.memberId))) fail("forbidden", "That card is not yours", 403);
    if (old.member_id !== input.memberId && !old.corporation_id) fail("forbidden", "Only the card holder can replace this card", 403);
    if (!old.member_id) fail("invalid", "This card has no holder", 409);
    if (old.kind !== "debit") {
      const creditRows = await q.query<{ status: string }>("SELECT status FROM credit_accounts WHERE id = $1", [old.credit_account_id]);
      if (!creditRows.rows[0] || creditRows.rows[0].status !== "active") fail("account_frozen", "This credit account is not active", 403);
    }
    await q.query("UPDATE cards SET status = 'cancelled', cancelled_at = now(), disk_key_hash = NULL WHERE id = $1", [old.id]);
    const card = await createCard(q, config, {
      kind: old.kind as "debit" | "credit" | "credit_plus",
      memberId: old.member_id,
      accountId: old.account_id,
      creditAccountId: old.credit_account_id,
      corporationId: old.corporation_id,
      label: input.label ? String(input.label) : old.label,
      pin: String(input.pin),
      dailyLimitCents: Number(old.daily_limit_cents),
      feeWaived: old.kind === "credit_plus" || Boolean(old.corporation_id),
    });
    if (old.corporation_id) await q.query("UPDATE cards SET corporation_id = $2 WHERE id = $1", [card.id, old.corporation_id]);
    return cardDetail(config, card);
  });
}

export type PinCheck = { ok: true } | { ok: false; locked: boolean };

export async function verifyCardPin(q: Queryable, config: Config, card: CardRow, pin: string): Promise<PinCheck> {
  if (safeEqual(pinHash(config.secret, card.id, pin), card.pin_hash)) {
    if (Number(card.pin_fails ?? 0) > 0) {
      await q.query("UPDATE cards SET pin_fails = 0 WHERE id = $1", [card.id]);
      card.pin_fails = 0;
    }
    return { ok: true };
  }
  const fails = Number(card.pin_fails ?? 0) + 1;
  const locked = fails >= 3;
  await q.query("UPDATE cards SET pin_fails = $2, pin_locked = $3 WHERE id = $1", [card.id, fails, locked]);
  card.pin_fails = fails;
  if (locked) {
    card.pin_locked = true;
    if (card.member_id) {
      await addEvent(q, { kind: "card_locked", title: "Card locked", body: `Card ending ${card.last4} was locked after 3 wrong PIN tries. Unlock it in online banking or at a branch.`, memberId: card.member_id, source: "web" });
      await notify(q, card.member_id, "card_locked", "Card locked", `Your card ending ${card.last4} was locked after 3 wrong PIN tries. Unlock it in online banking with the card PIN and your password.`);
    }
    await addAlert(q, { kind: "card_locked", title: "Card locked after wrong PINs", body: `Card ${card.id} ending ${card.last4} is locked after 3 wrong PIN tries.`, memberId: card.member_id, cardId: card.id });
  }
  return { ok: false, locked };
}

function diskColor(kind: string): string {
  return kind === "debit" ? "green" : kind === "credit" ? "blue" : "gold";
}

export async function issueCardDisk(db: Db, config: Config, input: { cardId: string; memberId?: string; staff?: boolean; source?: string; label?: string }) {
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!input.staff && !(await canManageCard(q, card, String(input.memberId ?? "")))) fail("forbidden", "That card is not yours", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 409);
    if (card.status === "frozen") fail("card_frozen", "This card is frozen. Unfreeze it before a disk is written.", 409);
    if (card.pin_locked) fail("card_locked", "This card is locked. Unlock it before a disk is written.", 409);
    if (card.member_id) {
      const owner = await q.query<{ status: string }>("SELECT status FROM members WHERE id = $1", [card.member_id]);
      if (!owner.rows[0] || owner.rows[0].status === "closed") fail("account_closed", "This membership is closed", 403);
    }
    const key = `euc_card_${randomToken(24)}`;
    const source = input.source ?? (input.staff ? "mint" : "web");
    const updated = await q.query<CardRow>("UPDATE cards SET disk_key_hash = $2, disk_written_at = now(), disk_written_by = $3, disk_written_label = $4, express_pay_streak = 0 WHERE id = $1 RETURNING *", [card.id, diskKeyHash(config, key), source, (input.label ?? "").slice(0, 60) || null]);
    return { card: cardView(updated.rows[0]), card_key: key, color: diskColor(card.kind) };
  });
}

export async function replaceCardDisk(db: Db, config: Config, input: { memberId: string; cardId: string; pin?: unknown; source?: string; label?: string }) {
  if (!/^\d{4}$/.test(String(input.pin ?? ""))) fail("invalid", "PIN must be 4 digits");
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const old = rows.rows[0];
    if (!old) fail("card_not_found", "Card not found", 404);
    if (!(await canManageCard(q, old, input.memberId))) fail("forbidden", "That card is not yours", 403);
    if (old.member_id !== input.memberId && !old.corporation_id) fail("forbidden", "Only the card holder can replace this card", 403);
    if (!old.member_id) fail("invalid", "This card has no holder", 409);
    if (old.status === "cancelled") fail("card_cancelled", "This card was already cancelled", 409);
    if (old.kind !== "debit") {
      const creditRows = await q.query<{ status: string }>("SELECT status FROM credit_accounts WHERE id = $1", [old.credit_account_id]);
      if (!creditRows.rows[0] || creditRows.rows[0].status !== "active") fail("account_frozen", "This credit account is not active", 403);
    }
    await q.query("UPDATE cards SET status = 'cancelled', cancelled_at = now(), disk_key_hash = NULL WHERE id = $1", [old.id]);
    const card = await createCard(q, config, {
      kind: old.kind as "debit" | "credit" | "credit_plus",
      memberId: old.member_id,
      accountId: old.account_id,
      creditAccountId: old.credit_account_id,
      corporationId: old.corporation_id,
      label: old.label,
      pin: String(input.pin),
      dailyLimitCents: Number(old.daily_limit_cents),
      feeWaived: old.kind === "credit_plus" || Boolean(old.corporation_id),
    });
    if (old.corporation_id) await q.query("UPDATE cards SET corporation_id = $2 WHERE id = $1", [card.id, old.corporation_id]);
    const key = `euc_card_${randomToken(24)}`;
    const updated = await q.query<CardRow>("UPDATE cards SET atm_daily_limit_cents = $2, disk_key_hash = $3, disk_written_at = now(), disk_written_by = $4, disk_written_label = $5 WHERE id = $1 RETURNING *", [
      card.id,
      Number(old.atm_daily_limit_cents ?? 0),
      diskKeyHash(config, key),
      input.source ?? "carddesk",
      (input.label ?? "").slice(0, 60) || null,
    ]);
    return { card: cardView(updated.rows[0]), card_key: key, color: diskColor(old.kind), replaced_card_id: old.id };
  });
}

export async function lookupCardForPos(db: Db, config: Config, input: { card_key?: unknown }) {
  const key = typeof input.card_key === "string" ? input.card_key.trim() : "";
  if (!key) fail("invalid", "No card disk key");
  const card = await cardByKey(db, config, key);
  if (!card) fail("invalid_credentials", "This card disk is not valid. Ask the member to write a new disk.", 404);
  const rows = await db.query<{ handle: string; mc_name: string | null }>("SELECT handle, mc_name FROM members WHERE id = $1", [card.member_id]);
  const holder = rows.rows[0];
  const enabled = Boolean(card.express_pay_enabled);
  return {
    card: { kind: card.kind, last4: card.last4, label: card.label },
    holder: holder ? { handle: holder.handle, name: holder.mc_name || holder.handle } : null,
    express: {
      enabled,
      remaining: enabled ? Math.max(0, EXPRESS_PAY_MAX_CONSECUTIVE - Number(card.express_pay_streak ?? 0)) : 0,
      max_cents: EXPRESS_PAY_MAX_CENTS,
      max_consecutive: EXPRESS_PAY_MAX_CONSECUTIVE,
    },
  };
}

export async function setExpressPay(db: Db, input: { memberId: string; cardId: string; enabled?: unknown }) {
  if (typeof input.enabled !== "boolean") fail("invalid", "Set ExpressPay on or off");
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!(await canManageCard(q, card, input.memberId))) fail("forbidden", "That card is not yours", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 409);
    const updated = await q.query<CardRow>("UPDATE cards SET express_pay_enabled = $2, express_pay_streak = 0 WHERE id = $1 RETURNING *", [card.id, input.enabled]);
    if (card.member_id) {
      await addEvent(q, { kind: input.enabled ? "express_pay_on" : "express_pay_off", title: input.enabled ? "ExpressPay turned on" : "ExpressPay turned off", body: `ExpressPay was ${input.enabled ? "turned on" : "turned off"} for card ending ${card.last4}.`, memberId: card.member_id });
    }
    return cardView(updated.rows[0]);
  });
}

export async function unlockCard(db: Db, config: Config, input: { memberId: string; cardId: string; pin?: unknown; password?: unknown }) {
  const pin = String(input.pin ?? "");
  if (!/^\d{4}$/.test(pin)) fail("invalid", "Enter the 4-digit card PIN");
  const password = String(input.password ?? "");
  if (!password) fail("invalid", "Enter your account password");
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!(await canManageCard(q, card, input.memberId))) fail("forbidden", "That card is not yours", 403);
    const memberRows = await q.query<MemberRow>("SELECT * FROM members WHERE id = $1", [input.memberId]);
    const member = memberRows.rows[0];
    if (!member || !(await verifyPassword(password, member.password_hash))) fail("invalid_credentials", "Wrong account password", 401);
    if (!safeEqual(pinHash(config.secret, card.id, pin), card.pin_hash)) fail("invalid_credentials", "Wrong card PIN", 401);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 409);
    const updated = await q.query<CardRow>("UPDATE cards SET pin_fails = 0, pin_locked = false, express_pay_streak = 0 WHERE id = $1 RETURNING *", [card.id]);
    if (card.member_id) {
      await addEvent(q, { kind: "card_unlocked", title: "Card unlocked", body: `Card ending ${card.last4} was unlocked.`, memberId: card.member_id });
      await notify(q, card.member_id, "card_unlocked", "Card unlocked", `Card ending ${card.last4} is unlocked. Wrong PIN tries were reset.`);
    }
    return cardView(updated.rows[0]);
  });
}

export async function setCardLimits(db: Db, input: { memberId: string; cardId: string; dailyLimitCents?: unknown; atmLimitCents?: unknown }) {
  const sets: string[] = [];
  const params: unknown[] = [];
  const validLimit = (value: unknown, name: string): number => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > CARD_LIMIT_MAX_CENTS) fail("invalid", `${name} must be between $0 and ${formatMoney(CARD_LIMIT_MAX_CENTS)}`);
    if (value % 10_000 !== 0) fail("invalid", `${name} must be a multiple of $100`);
    return value;
  };
  if (input.dailyLimitCents !== undefined) {
    params.push(validLimit(input.dailyLimitCents, "Spending limit"));
    sets.push(`daily_limit_cents = $${params.length + 1}`);
  }
  if (input.atmLimitCents !== undefined) {
    params.push(validLimit(input.atmLimitCents, "ATM limit"));
    sets.push(`atm_daily_limit_cents = $${params.length + 1}`);
  }
  if (!sets.length) fail("invalid", "Set a spending limit or an ATM limit");
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!(await canManageCard(q, card, input.memberId))) fail("forbidden", "That card is not yours", 403);
    if (input.atmLimitCents !== undefined && card.kind !== "debit") fail("invalid", "ATM limits only apply to Emerald Card debit cards");
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 409);
    const updated = await q.query<CardRow>(`UPDATE cards SET ${sets.join(", ")} WHERE id = $1 RETURNING *`, [card.id, ...params]);
    return cardView(updated.rows[0]);
  });
}

export type PinChangeOutcome = { pinFailed: true; locked: boolean } | { pinFailed: false; fee_cents: number; free: boolean; pin_changes: number };

export async function changePinAtAtm(db: Db, config: Config, input: { cardKey?: unknown; pin?: unknown; newPin?: unknown }): Promise<PinChangeOutcome> {
  if (!/^\d{4}$/.test(String(input.newPin ?? ""))) fail("invalid", "New PIN must be 4 digits");
  const keyText = typeof input.cardKey === "string" ? input.cardKey.trim() : "";
  if (!keyText) fail("invalid_credentials", "Wrong card or PIN", 401);
  const result = await db.tx<PinChangeOutcome | null>(async (q) => {
    const card = await cardByKey(q, config, keyText, true);
    if (!card) return null;
    if (card.pin_locked) fail("card_locked", LOCKED_MESSAGE, 403);
    if (card.status === "frozen") fail("card_frozen", "This card is frozen", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 403);
    if (cardExpired(card, new Date())) fail("card_expired", "This card has expired", 403);
    const check = await verifyCardPin(q, config, card, String(input.pin ?? ""));
    if (!check.ok) return { pinFailed: true, locked: check.locked };
    const fee = Number(await getSetting<number>(q, "pin_change_fee_cents", 100));
    const changes = Number(card.pin_changes ?? 0);
    let charged = 0;
    if (changes >= 1 && fee > 0) {
      const account = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [card.account_id])).rows[0];
      if (!account || account.status !== "open") fail("account_frozen", "This card's account cannot pay the PIN change fee right now", 403);
      if (Number(account.balance_cents) < fee) fail("insufficient_funds", `Your account needs ${formatMoney(fee)} for the PIN change fee`, 403);
      await post(q, { kind: "pin_change_fee", memo: "Card PIN change fee", legs: [{ account: account.id, amount: -fee }, { account: GL.fees, amount: fee }], actor: { type: "card", id: card.id } });
      charged = fee;
      await notify(q, card.member_id, "pin_change_fee", "PIN change fee", `${formatMoney(fee)} was taken from ${account.id} for a card PIN change at an ATM.`);
    }
    await q.query("UPDATE cards SET pin_hash = $2, pin_changes = pin_changes + 1, express_pay_streak = 0 WHERE id = $1", [card.id, pinHash(config.secret, card.id, String(input.newPin))]);
    if (card.member_id) await addEvent(q, { kind: "pin_change", title: "Card PIN changed", body: `PIN changed at an ATM for card ending ${card.last4}.${charged > 0 ? ` Fee ${formatMoney(charged)}.` : ""}`, memberId: card.member_id, source: "game" });
    return { pinFailed: false, fee_cents: charged, free: charged === 0, pin_changes: changes + 1 };
  });
  if (!result) fail("invalid_credentials", "Wrong card or PIN", 401);
  if (result.pinFailed) fail(result.locked ? "card_locked" : "invalid_credentials", result.locked ? LOCKED_MESSAGE : "Wrong card or PIN", result.locked ? 403 : 401);
  return result;
}

export async function listCardTransactions(q: Queryable, cardId: string, memberId: string, limit = 30) {
  const rows = await q.query<{ id: string; kind: string; amount_cents: string; memo: string; created_at: string; tx_id: string }>(
    "SELECT ct.id, ct.kind, ct.amount_cents, t.memo, ct.created_at, ct.tx_id FROM card_tx ct JOIN cards c ON c.id = ct.card_id JOIN ledger_tx t ON t.id = ct.tx_id WHERE ct.card_id = $1 ORDER BY ct.created_at DESC, ct.id DESC LIMIT $2",
    [cardId, Math.min(100, Math.max(1, limit))],
  );
  const card = (await q.query<CardRow>("SELECT * FROM cards WHERE id = $1", [cardId])).rows[0];
  if (!card) fail("card_not_found", "Card not found", 404);
  if (!(await canManageCard(q, card, memberId))) fail("forbidden", "That card is not yours", 403);
  return rows.rows.map((r) => ({ id: r.id, kind: r.kind, amount_cents: Number(r.amount_cents), amount: formatMoney(Number(r.amount_cents)), memo: r.memo, created_at: r.created_at, tx_id: r.tx_id }));
}

export async function listCards(q: Queryable, memberId: string) {
  const rows = await q.query<CardRow>("SELECT * FROM cards WHERE member_id = $1 AND corporation_id IS NULL ORDER BY created_at DESC", [memberId]);
  return rows.rows.map(cardView);
}

export async function getCardForMember(q: Queryable, cardId: string, memberId: string, details: boolean, config?: Config) {
  const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1", [cardId]);
  const card = rows.rows[0];
  if (!card) fail("card_not_found", "Card not found", 404);
  if (!(await canManageCard(q, card, memberId))) fail("forbidden", "That card is not yours", 403);
  return details && config ? cardDetail(config, card) : cardView(card);
}

export async function setCardPin(db: Db, config: Config, input: { memberId: string; cardId: string; oldPin?: unknown; newPin?: unknown }) {
  if (!/^\d{4}$/.test(String(input.newPin ?? ""))) fail("invalid", "New PIN must be 4 digits");
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!(await canManageCard(q, card, input.memberId))) fail("forbidden", "That card is not yours", 403);
    if (card.member_id === input.memberId) {
      if (!safeEqual(pinHash(config.secret, card.id, String(input.oldPin ?? "")), card.pin_hash)) fail("invalid_pin", "Current PIN is wrong", 401);
    }
    await q.query("UPDATE cards SET pin_hash = $2, express_pay_streak = 0 WHERE id = $1", [card.id, pinHash(config.secret, card.id, String(input.newPin))]);
    return cardView(card);
  });
}

export async function freezeCard(db: Db, input: { memberId: string; cardId: string; frozen?: unknown; staff?: boolean }) {
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!input.staff && !(await canManageCard(q, card, input.memberId))) fail("forbidden", "That card is not yours", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 409);
    const next = input.frozen === false ? "active" : "frozen";
    const updated = await q.query<CardRow>("UPDATE cards SET status = $2, express_pay_streak = 0 WHERE id = $1 RETURNING *", [card.id, next]);
    return cardView(updated.rows[0]);
  });
}

export async function cancelCard(db: Db, input: { memberId: string; cardId: string }) {
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!(await canManageCard(q, card, input.memberId))) fail("forbidden", "That card is not yours", 403);
    const updated = await q.query<CardRow>("UPDATE cards SET status = 'cancelled', cancelled_at = now() WHERE id = $1 RETURNING *", [card.id]);
    return cardView(updated.rows[0]);
  });
}

export async function cardSignin(db: Db, config: Config, input: { card_number?: unknown; card_key?: unknown; pin?: unknown }, ttlSec: number, now = new Date()) {
  const pin = String(input.pin ?? "");
  if (!/^\d{4}$/.test(pin)) fail("invalid_credentials", "Wrong card or PIN", 401);
  let card: CardRow | undefined;
  const key = typeof input.card_key === "string" ? input.card_key.trim() : "";
  if (key) {
    card = await cardByKey(db, config, key);
  } else {
    const number = normalizeCardNumber(input.card_number);
    if (!luhnValid(number)) fail("invalid_credentials", "Wrong card number or PIN", 401);
    const rows = await db.query<CardRow>("SELECT * FROM cards WHERE number_hash = $1", [hmacHex(config.secret, `card:${number}`)]);
    card = rows.rows[0];
  }
  if (!card) fail("invalid_credentials", "Wrong card or PIN", 401);
  if (card.kind !== "debit") fail("not_a_debit_card", "Credit cards cannot sign in. Use Cash advance at the ATM.", 403);
  if (card.pin_locked) fail("card_locked", LOCKED_MESSAGE, 403);
  if (card.status === "frozen") fail("card_frozen", "This card is frozen", 403);
  if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 403);
  if (cardExpired(card, now)) fail("card_expired", "This card has expired", 403);
  const pinCheck = await verifyCardPin(db, config, card, pin);
  if (!pinCheck.ok) fail(pinCheck.locked ? "card_locked" : "invalid_credentials", pinCheck.locked ? LOCKED_MESSAGE : "Wrong card or PIN", pinCheck.locked ? 403 : 401);
  const memberRows = await db.query<MemberRow>("SELECT * FROM members WHERE id = $1", [card.member_id]);
  const member = memberRows.rows[0];
  if (!member || member.status === "closed") fail("account_closed", "This membership is closed", 403);
  const account = await db.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [card.account_id]);
  if (!account.rows[0] || account.rows[0].status !== "open") fail("account_frozen", "This card's account cannot send money right now", 403);
  const session = await createSession(db, "member", member.id, ttlSec, now);
  return { member, card: cardView(card), session };
}

export interface CardPaymentInput {
  cardId?: string;
  cardNumber?: string;
  cardKey?: string;
  pin: string;
  payeeAccountId: string;
  amountCents: number;
  memo?: string;
  idempotencyKey?: string | null;
  now?: Date;
  source?: string;
  expressAllowed?: boolean;
  vending?: { deviceId: string; productId: string; corporationId: string };
}

export interface CardPaymentResult {
  tx_id: string;
  seq: number;
  replayed: boolean;
  amount_cents: number;
  amount: string;
  memo: string;
  card: ReturnType<typeof cardView>;
  account_balance_cents?: number | null;
  account_balance?: string | null;
  credit_balance_cents?: number;
  credit_balance?: string;
  credit_available_cents?: number;
  credit_available?: string;
  [key: string]: unknown;
}

export async function performCardPayment(db: Db, config: Config, input: CardPaymentInput): Promise<CardPaymentResult> {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const memo = (input.memo ?? "").trim().slice(0, 140);
  const pin = String(input.pin ?? "");
  const now = input.now ?? new Date();
  const result = await db.tx<CardPaymentResult | { pinFailed: boolean }>(async (q) => {
    let card: CardRow | undefined;
    if (input.cardId) {
      const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
      card = rows.rows[0];
    } else if (input.cardKey) {
      card = await cardByKey(q, config, input.cardKey, true);
    } else {
      const number = normalizeCardNumber(input.cardNumber);
      if (!luhnValid(number)) fail("invalid_credentials", "Wrong card number or PIN", 401);
      const rows = await q.query<CardRow>("SELECT * FROM cards WHERE number_hash = $1 FOR UPDATE", [hmacHex(config.secret, `card:${number}`)]);
      card = rows.rows[0];
    }
    if (!card) fail("invalid_credentials", "Wrong card number or PIN", 401);
    if (card.pin_locked) fail("card_locked", LOCKED_MESSAGE, 403);
    if (card.status === "frozen") fail("card_frozen", "This card is frozen", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 403);
    if (cardExpired(card, now)) fail("card_expired", "This card has expired", 403);
    let expressUsed = false;
    if (pin === "" && input.expressAllowed) {
      const streak = Number(card.express_pay_streak ?? 0);
      if (card.express_pay_enabled && amount <= EXPRESS_PAY_MAX_CENTS && streak < EXPRESS_PAY_MAX_CONSECUTIVE) {
        expressUsed = true;
      } else {
        fail("invalid_credentials", "PIN is required for this payment", 401);
      }
    } else {
      const pinCheck = await verifyCardPin(q, config, card, pin);
      if (!pinCheck.ok) return { pinFailed: pinCheck.locked };
    }

    if (input.idempotencyKey) {
      const previous = await q.query<{ id: string; seq: string }>("SELECT id, seq FROM ledger_tx WHERE idempotency_key = $1", [input.idempotencyKey]);
      if (previous.rows[0]) {
        const txRow = await q.query<{ amount_cents: string }>("SELECT amount_cents FROM card_tx WHERE tx_id = $1", [previous.rows[0].id]);
        const state = await currentCardState(q, card);
        let vendingExtra: Record<string, unknown> = {};
        if (input.vending) {
          const saleRows = await q.query<{ id: string; product_id: string; item_name: string; amount_cents: string; pickup_code: string; device_id: string; corporation_id: string; tx_id: string; created_at: string }>("SELECT * FROM vending_sales WHERE tx_id = $1", [previous.rows[0].id]);
          const sale = saleRows.rows[0];
          if (sale) {
            const prodRows = await q.query<{ id: string; name: string; price_cents: string; stock: number }>("SELECT id, name, price_cents, stock FROM vending_products WHERE id = $1", [sale.product_id]);
            const prod = prodRows.rows[0];
            const saleCents = Number(sale.amount_cents);
            vendingExtra = {
              product: prod ? { id: prod.id, name: prod.name, price_cents: Number(prod.price_cents), price: formatMoney(Number(prod.price_cents)), stock: Number(prod.stock) } : null,
              sale: { id: sale.id, pickup_code: sale.pickup_code, item_name: sale.item_name, amount_cents: saleCents, amount: formatMoney(saleCents), device_id: sale.device_id, corporation_id: sale.corporation_id, tx_id: sale.tx_id, created_at: sale.created_at },
            };
          }
        }
        return {
          tx_id: previous.rows[0].id,
          seq: Number(previous.rows[0].seq),
          replayed: true,
          amount_cents: Number(txRow.rows[0]?.amount_cents ?? amount),
          amount: formatMoney(Number(txRow.rows[0]?.amount_cents ?? amount)),
          memo,
          card: cardView(card),
          ...state,
          ...vendingExtra,
        };
      }
    }

    const payeeRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [input.payeeAccountId]);
    const payee = payeeRows.rows[0];
    if (!payee || payee.kind === "gl") fail("payee_not_found", "The merchant account does not exist", 404);
    if (payee.status === "closed") fail("payee_not_found", "The merchant account is closed", 404);

    let vendingProduct: { id: string; name: string; price_cents: string; stock: number; active: boolean } | undefined;
    if (input.vending) {
      const productRows = await q.query<{ id: string; name: string; price_cents: string; stock: number; active: boolean }>(
        "SELECT id, name, price_cents, stock, active FROM vending_products WHERE id = $1 AND device_id = $2 AND corporation_id = $3 FOR UPDATE",
        [input.vending.productId, input.vending.deviceId, input.vending.corporationId],
      );
      vendingProduct = productRows.rows[0];
      if (!vendingProduct || !vendingProduct.active) fail("product_not_found", "That item is not for sale in this machine", 404);
      if (Number(vendingProduct.stock) <= 0) fail("sold_out", "That item is sold out", 409);
      if (Number(vendingProduct.price_cents) !== amount) fail("price_changed", "The price changed. Pick the item again.", 409);
    }

    const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const used = await q.query<{ total: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM card_tx WHERE card_id = $1 AND kind = 'purchase' AND created_at >= $2", [card.id, startOfDay]);
    const limit = await cardDailyLimit(q, card);
    if (Number(used.rows[0]?.total ?? 0) + amount > limit) fail("card_limit", `This card can spend ${formatMoney(limit)} a day`, 403);
    let legs: { account: string; amount: number }[];
    if (card.kind === "debit") {
      if (!card.account_id) fail("card_invalid", "This card has no account", 409);
      if (card.account_id === payee.id) fail("same_account", "A card cannot pay its own account");
      legs = [{ account: card.account_id, amount: -amount }, { account: payee.id, amount }];
    } else {
      const creditRows = await q.query<{ id: string; credit_limit_cents: string; balance_cents: string; status: string; member_id: string }>("SELECT * FROM credit_accounts WHERE id = $1 FOR UPDATE", [card.credit_account_id]);
      const credit = creditRows.rows[0];
      if (!credit || credit.status !== "active") fail("account_frozen", "This credit account is not active", 403);
      if (Number(credit.balance_cents) + amount > Number(credit.credit_limit_cents)) fail("credit_limit", "This purchase is over the credit limit", 403);
      legs = [{ account: GL.creditReceivable, amount: -amount }, { account: payee.id, amount }];
    }

    const res = await post(q, {
      kind: "card_purchase",
      memo: memo || "Card purchase",
      legs,
      idempotencyKey: input.idempotencyKey ?? null,
      actor: { type: "card", id: card.id },
      now,
    });

    if (!res.replayed) {
      if (card.kind !== "debit") {
        await q.query("UPDATE credit_accounts SET balance_cents = balance_cents + $2 WHERE id = $1", [card.credit_account_id, amount]);
      }
      await q.query(
        "INSERT INTO card_tx (id, card_id, kind, amount_cents, merchant_account_id, credit_account_id, tx_id, created_at) VALUES ($1,$2,'purchase',$3,$4,$5,$6,$7)",
        [newId("CTX", 6), card.id, amount, payee.id, card.credit_account_id, res.txId, now],
      );
      if (expressUsed) {
        await q.query("UPDATE cards SET express_pay_streak = express_pay_streak + 1 WHERE id = $1", [card.id]);
        card.express_pay_streak = Number(card.express_pay_streak ?? 0) + 1;
      } else if (Number(card.express_pay_streak ?? 0) > 0) {
        await q.query("UPDATE cards SET express_pay_streak = 0 WHERE id = $1", [card.id]);
        card.express_pay_streak = 0;
      }
      await notify(q, card.member_id, "card_purchase", "Card payment", `You paid ${formatMoney(amount)} with card ending ${card.last4}${memo ? ` (${memo})` : ""}${expressUsed ? " with ExpressPay" : ""}.`);
      if (payee.member_id) await notify(q, payee.member_id, "card_received", "Card payment received", `You received ${formatMoney(amount)} by card${memo ? ` (${memo})` : ""}.`);
    }

    let vendingExtra: Record<string, unknown> = {};
    if (!res.replayed && input.vending && vendingProduct) {
      const updated = await q.query<{ stock: number }>("UPDATE vending_products SET stock = stock - 1, updated_at = now() WHERE id = $1 RETURNING stock", [vendingProduct.id]);
      const saleId = newId("VS", 6);
      const pickup = `V${res.txId.replace(/[^A-Z0-9]/gi, "").slice(-6).toUpperCase()}`;
      await q.query(
        "INSERT INTO vending_sales (id, product_id, device_id, corporation_id, card_id, member_id, item_name, amount_cents, tx_id, pickup_code, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [saleId, vendingProduct.id, input.vending.deviceId, input.vending.corporationId, card.id, card.member_id, vendingProduct.name, amount, res.txId, pickup, now],
      );
      vendingExtra = {
        product: { id: vendingProduct.id, name: vendingProduct.name, price_cents: amount, price: formatMoney(amount), stock: Number(updated.rows[0]?.stock ?? 0) },
        sale: { id: saleId, pickup_code: pickup, item_name: vendingProduct.name, amount_cents: amount, amount: formatMoney(amount), device_id: input.vending.deviceId, corporation_id: input.vending.corporationId, tx_id: res.txId, created_at: now },
      };
      await addEvent(q, { kind: "vending_sale", title: "Vending sale", body: `${vendingProduct.name} sold for ${formatMoney(amount)} from a vending machine.`, source: "game" });
    }

    const state = await currentCardState(q, card);
    if (!res.replayed) {
      await addEvent(q, {
        kind: "card_payment",
        title: "Card payment",
        body: `${formatMoney(amount)} paid with card ending ${card.last4}${memo ? ` (${memo})` : ""}${expressUsed ? " with ExpressPay (no PIN)" : ""}.`,
        memberId: card.member_id,
        source: input.source ?? "web",
      });
    }
    return { tx_id: res.txId, seq: res.seq, replayed: res.replayed, amount_cents: amount, amount: formatMoney(amount), memo, card: cardView(card), ...state, ...vendingExtra };
  });
  if ("pinFailed" in result) {
    if (result.pinFailed) fail("card_locked", LOCKED_MESSAGE, 403);
    fail("invalid_credentials", "Wrong card or PIN", 401);
  }
  return result;
}

async function currentCardState(q: Queryable, card: CardRow) {
  if (card.kind === "debit") {
    const account = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [card.account_id]);
    const view = account.rows[0] ? accountView(account.rows[0]) : null;
    return { account_balance_cents: view ? view.balance_cents : null, account_balance: view ? view.balance : null };
  }
  const rows = await q.query<{ credit_limit_cents: string; balance_cents: string }>("SELECT credit_limit_cents, balance_cents FROM credit_accounts WHERE id = $1", [card.credit_account_id]);
  const limit = Number(rows.rows[0]?.credit_limit_cents ?? 0);
  const balance = Number(rows.rows[0]?.balance_cents ?? 0);
  return { credit_balance_cents: balance, credit_balance: formatMoney(balance), credit_available_cents: limit - balance, credit_available: formatMoney(limit - balance) };
}

export async function cardPayByMember(db: Db, config: Config, input: { memberId: string; cardId: string; pin?: unknown; toHandle?: unknown; amountCents?: unknown; memo?: unknown; idempotencyKey?: unknown }) {
  const rows = await db.query<CardRow>("SELECT * FROM cards WHERE id = $1", [input.cardId]);
  const card = rows.rows[0];
  if (!card || !(await canManageCard(db, card, input.memberId))) fail("card_not_found", "Card not found", 404);
  if (card.member_id !== input.memberId) fail("forbidden", "Only the card holder can pay with this card", 403);
  const handle = String(input.toHandle ?? "").trim().replace(/^@/, "").toLowerCase();
  const payee = await db.query<AccountRow>(
    "SELECT a.* FROM accounts a JOIN members m ON m.id = a.member_id WHERE m.handle = $1 AND m.status <> 'closed' AND a.kind = 'checking' AND a.status <> 'closed' ORDER BY a.opened_at, a.id LIMIT 1",
    [handle],
  );
  if (!payee.rows[0]) fail("payee_not_found", "No member with that handle has an open checking account", 404);
  const amount = input.amountCents;
  if (typeof amount !== "number") fail("invalid", "Invalid amount_cents");
  const key = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 ? `cart:${input.memberId}:${input.idempotencyKey}` : null;
  return performCardPayment(db, config, {
    cardId: card.id,
    pin: String(input.pin ?? ""),
    payeeAccountId: payee.rows[0].id,
    amountCents: amount,
    memo: typeof input.memo === "string" ? input.memo : "",
    idempotencyKey: key,
  });
}

export async function cardHolderMemberId(db: Db, config: Config, input: { card_key?: unknown; card_number?: unknown }): Promise<string | null> {
  try {
    const cardKey = typeof input.card_key === "string" && input.card_key.trim() ? input.card_key.trim() : "";
    if (cardKey) {
      const card = await cardByKey(db, config, cardKey);
      return card?.member_id ?? null;
    }
    const number = normalizeCardNumber(input.card_number);
    if (!luhnValid(number)) return null;
    const rows = await db.query<{ member_id: string | null }>("SELECT member_id FROM cards WHERE number_hash = $1", [hmacHex(config.secret, `card:${number}`)]);
    return rows.rows[0]?.member_id ?? null;
  } catch {
    return null;
  }
}

export async function payWithCardAtPos(db: Db, config: Config, device: { id?: string; kind: string; owner_type: string | null; owner_id: string | null }, input: { card_number?: unknown; card_key?: unknown; pin?: unknown; amountCents?: unknown; memo?: unknown; idempotencyKey?: unknown }) {
  if (device.kind !== "pocket") fail("forbidden", "This device cannot take card payments", 403);
  if (device.owner_type !== "corporation" || !device.owner_id) fail("pos_not_business", "This Point of Sale is not linked to a business account. Link it again in online banking under Settings.", 403);
  const merchant = await db.query<AccountRow>(
    "SELECT a.* FROM accounts a JOIN corporations c ON c.treasury_account_id = a.id WHERE c.id = $1 AND c.status = 'active' AND a.status = 'open'",
    [device.owner_id],
  );
  if (!merchant.rows[0]) fail("payee_not_found", "This Point of Sale has no open business account", 404);
  const amount = input.amountCents;
  if (typeof amount !== "number") fail("invalid", "Invalid amount_cents");
  const key = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 ? `pos:${device.owner_id}:${input.idempotencyKey}` : null;
  const cardKey = typeof input.card_key === "string" && input.card_key.trim() ? input.card_key.trim() : undefined;
  try {
    return await performCardPayment(db, config, {
      cardKey,
      cardNumber: cardKey ? undefined : String(input.card_number ?? ""),
      pin: String(input.pin ?? ""),
      payeeAccountId: merchant.rows[0].id,
      amountCents: amount,
      memo: typeof input.memo === "string" ? input.memo : "Shop purchase",
      idempotencyKey: key,
      source: "game",
      expressAllowed: true,
    });
  } catch (err) {
    if (err instanceof AppError) {
      const holderId = await cardHolderMemberId(db, config, input);
      const shown = isCents(amount) ? formatMoney(amount) : "an amount";
      if (holderId) {
        await notify(db, holderId, "pos_declined", "POS payment failed", `A card payment of ${shown} at a shop failed: ${err.message}`);
        await addEvent(db, { kind: "pos_declined", title: "POS payment failed", body: `A card payment of ${shown} failed: ${err.message}`, memberId: holderId, source: "game" });
      }
    }
    throw err;
  }
}
