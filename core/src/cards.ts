import crypto from "node:crypto";
import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { fail, formatMoney, isCents, newId, randomToken } from "./util.js";
import { encryptSecret, decryptSecret, pinHash, safeEqual, hmacHex } from "./crypto.js";
import { post, GL } from "./ledger.js";
import { getTier, getSetting } from "./tiers.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";
import { createSession, type MemberRow } from "./auth.js";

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
  disk_key_hash: string | null;
  created_at: string;
  cancelled_at: string | null;
}

export const CARD_KIND_NAMES: Record<string, string> = {
  debit: "Emerald Card",
  credit: "Credit Card",
  credit_plus: "Credit Plus",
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

export async function cardDailyLimit(q: Queryable, card: CardRow): Promise<number> {
  if (card.kind !== "debit") return Number.MAX_SAFE_INTEGER;
  let tierId: string | null = null;
  if (card.corporation_id) tierId = "business";
  else if (card.member_id) {
    const rows = await q.query<{ tier: string }>("SELECT COALESCE(tier_override, tier_id) AS tier FROM members WHERE id = $1", [card.member_id]);
    tierId = rows.rows[0]?.tier ?? "member";
  }
  const tier = tierId ? await getTier(q, tierId) : null;
  const tierLimit = tier ? tier.debit_daily_limit_cents : 0;
  const explicit = Number(card.daily_limit_cents);
  if (card.corporation_id) return Math.min(tierLimit, explicit > 0 ? explicit : tierLimit);
  return explicit > 0 ? Math.min(explicit, tierLimit) : tierLimit;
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
    const kind = credit.product === "credit_plus" ? "credit_plus" : "credit";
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
    if (old.member_id !== input.memberId) fail("forbidden", "Only the card holder can replace this card", 403);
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
      label: input.label ? String(input.label) : old.label,
      pin: String(input.pin),
      dailyLimitCents: Number(old.daily_limit_cents),
      feeWaived: old.kind === "credit_plus",
    });
    return cardDetail(config, card);
  });
}

export async function issueCardDisk(db: Db, config: Config, input: { cardId: string; memberId?: string; staff?: boolean }) {
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!input.staff && !(await canManageCard(q, card, String(input.memberId ?? "")))) fail("forbidden", "That card is not yours", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 409);
    if (card.member_id) {
      const owner = await q.query<{ status: string }>("SELECT status FROM members WHERE id = $1", [card.member_id]);
      if (!owner.rows[0] || owner.rows[0].status === "closed") fail("account_closed", "This membership is closed", 403);
    }
    const key = `euc_card_${randomToken(24)}`;
    await q.query("UPDATE cards SET disk_key_hash = $2 WHERE id = $1", [card.id, diskKeyHash(config, key)]);
    return { card: cardView(card), card_key: key, color: card.kind === "debit" ? "green" : card.kind === "credit" ? "blue" : "gold" };
  });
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
    await q.query("UPDATE cards SET pin_hash = $2 WHERE id = $1", [card.id, pinHash(config.secret, card.id, String(input.newPin))]);
    return cardView(card);
  });
}

export async function freezeCard(db: Db, input: { memberId: string; cardId: string; frozen?: unknown }) {
  return db.tx(async (q) => {
    const rows = await q.query<CardRow>("SELECT * FROM cards WHERE id = $1 FOR UPDATE", [input.cardId]);
    const card = rows.rows[0];
    if (!card) fail("card_not_found", "Card not found", 404);
    if (!(await canManageCard(q, card, input.memberId))) fail("forbidden", "That card is not yours", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 409);
    const next = input.frozen === false ? "active" : "frozen";
    const updated = await q.query<CardRow>("UPDATE cards SET status = $2 WHERE id = $1 RETURNING *", [card.id, next]);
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
  if (!card || !safeEqual(pinHash(config.secret, card.id, pin), card.pin_hash)) fail("invalid_credentials", "Wrong card or PIN", 401);
  if (card.kind !== "debit") fail("not_a_debit_card", "Credit cards cannot sign in. Use Cash advance at the ATM.", 403);
  if (card.status === "frozen") fail("card_frozen", "This card is frozen", 403);
  if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 403);
  if (cardExpired(card, now)) fail("card_expired", "This card has expired", 403);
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
}

export async function performCardPayment(db: Db, config: Config, input: CardPaymentInput) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const memo = (input.memo ?? "").trim().slice(0, 140);
  const pin = String(input.pin ?? "");
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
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
      if (card) {
        const expected = pinHash(config.secret, card.id, pin);
        if (!safeEqual(expected, card.pin_hash)) card = undefined;
      }
    }
    if (!card) fail("invalid_credentials", "Wrong card number or PIN", 401);
    if (!safeEqual(pinHash(config.secret, card.id, pin), card.pin_hash)) fail("invalid_credentials", "Wrong card number or PIN", 401);
    if (card.status === "frozen") fail("card_frozen", "This card is frozen", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 403);
    if (cardExpired(card, now)) fail("card_expired", "This card has expired", 403);

    if (input.idempotencyKey) {
      const previous = await q.query<{ id: string; seq: string }>("SELECT id, seq FROM ledger_tx WHERE idempotency_key = $1", [input.idempotencyKey]);
      if (previous.rows[0]) {
        const txRow = await q.query<{ amount_cents: string }>("SELECT amount_cents FROM card_tx WHERE tx_id = $1", [previous.rows[0].id]);
        const state = await currentCardState(q, card);
        return {
          tx_id: previous.rows[0].id,
          seq: Number(previous.rows[0].seq),
          replayed: true,
          amount_cents: Number(txRow.rows[0]?.amount_cents ?? amount),
          amount: formatMoney(Number(txRow.rows[0]?.amount_cents ?? amount)),
          memo,
          card: cardView(card),
          ...state,
        };
      }
    }

    const payeeRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [input.payeeAccountId]);
    const payee = payeeRows.rows[0];
    if (!payee || payee.kind === "gl") fail("payee_not_found", "The merchant account does not exist", 404);
    if (payee.status === "closed") fail("payee_not_found", "The merchant account is closed", 404);

    let legs: { account: string; amount: number }[];
    if (card.kind === "debit") {
      if (!card.account_id) fail("card_invalid", "This card has no account", 409);
      if (card.account_id === payee.id) fail("same_account", "A card cannot pay its own account");
      const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const used = await q.query<{ total: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM card_tx WHERE card_id = $1 AND kind = 'purchase' AND created_at >= $2", [card.id, startOfDay]);
      const limit = await cardDailyLimit(q, card);
      if (Number(used.rows[0]?.total ?? 0) + amount > limit) fail("card_limit", `This card can spend ${formatMoney(limit)} a day`, 403);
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
      if (card.kind === "credit") {
        await q.query("UPDATE credit_accounts SET balance_cents = balance_cents + $2 WHERE id = $1", [card.credit_account_id, amount]);
      }
      await q.query(
        "INSERT INTO card_tx (id, card_id, kind, amount_cents, merchant_account_id, credit_account_id, tx_id, created_at) VALUES ($1,$2,'purchase',$3,$4,$5,$6,$7)",
        [newId("CTX", 6), card.id, amount, payee.id, card.credit_account_id, res.txId, now],
      );
      await notify(q, card.member_id, "card_purchase", "Card payment", `You paid ${formatMoney(amount)} with card ending ${card.last4}${memo ? ` (${memo})` : ""}.`);
      if (payee.member_id) await notify(q, payee.member_id, "card_received", "Card payment received", `You received ${formatMoney(amount)} by card${memo ? ` (${memo})` : ""}.`);
    }

    const state = await currentCardState(q, card);
    return { tx_id: res.txId, seq: res.seq, replayed: res.replayed, amount_cents: amount, amount: formatMoney(amount), memo, card: cardView(card), ...state };
  });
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

export async function payWithCardAtPos(db: Db, config: Config, device: { kind: string; owner_type: string | null; owner_id: string | null }, input: { card_number?: unknown; card_key?: unknown; pin?: unknown; amountCents?: unknown; memo?: unknown; idempotencyKey?: unknown }) {
  if (device.kind !== "pocket" || device.owner_type !== "member" || !device.owner_id) fail("forbidden", "This device cannot take card payments", 403);
  const merchant = await db.query<AccountRow>(
    "SELECT * FROM accounts WHERE member_id = $1 AND kind = 'checking' AND status <> 'closed' ORDER BY opened_at, id LIMIT 1",
    [device.owner_id],
  );
  if (!merchant.rows[0]) fail("payee_not_found", "This merchant has no open checking account", 404);
  const amount = input.amountCents;
  if (typeof amount !== "number") fail("invalid", "Invalid amount_cents");
  const key = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 ? `pos:${device.owner_id}:${input.idempotencyKey}` : null;
  const cardKey = typeof input.card_key === "string" && input.card_key.trim() ? input.card_key.trim() : undefined;
  return performCardPayment(db, config, {
    cardKey,
    cardNumber: cardKey ? undefined : String(input.card_number ?? ""),
    pin: String(input.pin ?? ""),
    payeeAccountId: merchant.rows[0].id,
    amountCents: amount,
    memo: typeof input.memo === "string" ? input.memo : "Shop purchase",
    idempotencyKey: key,
  });
}
