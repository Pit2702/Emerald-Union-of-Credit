import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { fail, formatMoney, isCents, newId } from "./util.js";
import { post, GL } from "./ledger.js";
import { getSetting } from "./tiers.js";
import { notify } from "./notifications.js";
import { accountView, type AccountRow } from "./bank.js";
import { cardByKey, cardExpired, cardAtmDailyLimit, verifyCardPin, LOCKED_MESSAGE, type CardRow } from "./cards.js";
import { noteDenominations, noteCode, noteSig } from "./notes.js";
import { addEvent, addAlert } from "./events.js";

export async function atmWithdraw(db: Db, config: Config, input: { cardKey?: unknown; pin?: unknown; amountCents?: unknown; idempotencyKey?: unknown; now?: Date }) {
  const amount = input.amountCents;
  if (!isCents(amount) || amount <= 0) fail("invalid", "Amount must be whole cents above zero");
  const keyText = typeof input.cardKey === "string" ? input.cardKey.trim() : "";
  const pin = String(input.pin ?? "");
  if (!keyText || !/^\d{4}$/.test(pin)) fail("invalid_credentials", "Wrong card or PIN", 401);
  const now = input.now ?? new Date();
  const rawKey = typeof input.idempotencyKey === "string" && input.idempotencyKey.length >= 8 && input.idempotencyKey.length <= 100 ? input.idempotencyKey : null;
  const result = await db.tx<any>(async (q) => {
    const card = await cardByKey(q, config, keyText, true);
    if (!card) fail("invalid_credentials", "Wrong card or PIN", 401);
    if (card.kind !== "debit") fail("not_a_debit_card", "Use Cash advance for credit cards", 403);
    if (card.pin_locked) fail("card_locked", LOCKED_MESSAGE, 403);
    if (card.status === "frozen") fail("card_frozen", "This card is frozen", 403);
    if (card.status === "cancelled") fail("card_cancelled", "This card was cancelled", 403);
    if (cardExpired(card, now)) fail("card_expired", "This card has expired", 403);
    const pinCheck = await verifyCardPin(q, config, card, pin);
    if (!pinCheck.ok) return { pinFailed: true, locked: pinCheck.locked };

    const idemKey = rawKey ? `atmwd:${card.id}:${rawKey}` : null;
    if (idemKey) {
      const prev = await q.query<{ id: string; seq: string }>("SELECT id, seq FROM ledger_tx WHERE idempotency_key = $1", [idemKey]);
      if (prev.rows[0]) return replayWithdrawal(q, card, prev.rows[0]);
    }

    const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [card.account_id]);
    const account = accountRows.rows[0];
    if (!account || account.status !== "open") fail("account_frozen", "This card's account cannot send money right now", 403);
    const denominations = (await noteDenominations(q)).slice().sort((a, b) => b - a);
    const plan: { denom: number; count: number }[] = [];
    let left = amount;
    for (const d of denominations) {
      const count = Math.floor(left / d);
      if (count > 0) {
        plan.push({ denom: d, count });
        left -= count * d;
      }
    }
    if (left !== 0 || plan.length === 0) fail("invalid", "The amount must fit the note values");
    const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const used = await q.query<{ total: string }>("SELECT COALESCE(SUM(amount_cents), 0) AS total FROM card_tx WHERE card_id = $1 AND kind = 'withdrawal' AND created_at >= $2", [card.id, startOfDay]);
    const limit = await cardAtmDailyLimit(q, card);
    if (Number(used.rows[0]?.total ?? 0) + amount > limit) fail("card_limit", `This card can take ${formatMoney(limit)} a day from ATMs`, 403);
    if (Number(account.balance_cents) < amount) fail("insufficient_funds", "Insufficient funds");

    const res = await post(q, {
      kind: "atm_withdraw",
      memo: "ATM cash withdrawal",
      legs: [{ account: account.id, amount: -amount }, { account: GL.notesOutstanding, amount }],
      idempotencyKey: idemKey,
      actor: { type: "card", id: card.id },
      now,
    });
    if (res.replayed) fail("idempotency_conflict", "That request was already used", 409);
    await q.query(
      "INSERT INTO card_tx (id, card_id, kind, amount_cents, merchant_account_id, tx_id, created_at) VALUES ($1,$2,'withdrawal',$3,$4,$5,$6)",
      [newId("CTX", 6), card.id, amount, account.id, res.txId, now],
    );
    const series = await getSetting<string>(q, "note_series", "2027");
    const issued: { serial: string; denomination_cents: number; denomination: string; series: string; code: string }[] = [];
    for (const part of plan) {
      for (let i = 0; i < part.count; i++) {
        const serial = newId("EN", 6);
        const sig = noteSig(config.secret, serial, part.denom, series);
        await q.query(
          "INSERT INTO notes (serial, denomination_cents, series, issuer_account_id, member_id, issued_at, sig, issue_tx_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
          [serial, part.denom, series, account.id, card.member_id, now, sig, res.txId],
        );
        issued.push({ serial, denomination_cents: part.denom, denomination: formatMoney(part.denom), series, code: noteCode(sig) });
      }
    }
    const after = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [account.id])).rows[0];
    await notify(q, card.member_id, "atm_withdraw", "ATM withdrawal", `${formatMoney(amount)} was taken from account ${account.id} with card ending ${card.last4}.`);
    if (card.member_id) await addEvent(q, { kind: "atm_withdraw", title: "ATM withdrawal", body: `${formatMoney(amount)} from ${account.id} with card ending ${card.last4}.`, memberId: card.member_id, source: "game" });
    const alertAt = Number(await getSetting<number>(q, "alert_cash_advance_cents", 50000));
    if (alertAt > 0 && amount >= alertAt) {
      await addAlert(q, { kind: "big_withdrawal", title: "Big ATM withdrawal", body: `${formatMoney(amount)} ATM withdrawal on card ${card.id} ending ${card.last4} from account ${account.id}.`, memberId: card.member_id, cardId: card.id, accountId: account.id });
    }
    return { tx_id: res.txId, seq: res.seq, replayed: false, amount_cents: amount, amount: formatMoney(amount), account: accountView(after), notes: issued };
  });
  if ("pinFailed" in result) {
    if (result.locked) fail("card_locked", LOCKED_MESSAGE, 403);
    fail("invalid_credentials", "Wrong card or PIN", 401);
  }
  return result;
}

async function replayWithdrawal(q: Queryable, card: CardRow, prev: { id: string; seq: string }) {
  const legs = await q.query<{ account_id: string; amount_cents: string }>("SELECT account_id, amount_cents FROM ledger_entries WHERE tx_id = $1", [prev.id]);
  const noteLeg = legs.rows.find((l) => l.account_id === GL.notesOutstanding);
  const amt = Number(noteLeg?.amount_cents ?? 0);
  const notes = await q.query<{ serial: string; denomination_cents: string; series: string; sig: string }>("SELECT serial, denomination_cents, series, sig FROM notes WHERE issue_tx_id = $1 ORDER BY serial", [prev.id]);
  const accountRows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [card.account_id]);
  return {
    tx_id: prev.id,
    seq: Number(prev.seq),
    replayed: true,
    amount_cents: amt,
    amount: formatMoney(amt),
    account: accountRows.rows[0] ? accountView(accountRows.rows[0]) : null,
    notes: notes.rows.map((n) => ({ serial: n.serial, denomination_cents: Number(n.denomination_cents), denomination: formatMoney(Number(n.denomination_cents)), series: n.series, code: noteCode(n.sig) })),
  };
}
