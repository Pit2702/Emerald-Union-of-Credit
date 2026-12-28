import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { fail, formatMoney, isCents, newId } from "./util.js";
import { hmacHex, safeEqual } from "./crypto.js";
import { post, GL } from "./ledger.js";
import { getSetting } from "./tiers.js";
import { notify } from "./notifications.js";
import { addEvent } from "./events.js";
import { accountView, type AccountRow } from "./bank.js";

export async function noteDenominations(q: Queryable): Promise<number[]> {
  const list = await getSetting<number[]>(q, "note_denominations_cents", [100, 500, 1000, 5000, 10000, 50000, 100000]);
  return list.filter((n) => isCents(n) && n > 0);
}

export function noteSig(secret: string, serial: string, denominationCents: number, series: string): string {
  return hmacHex(secret, `note|${serial}|${denominationCents}|${series}`);
}

export function noteCode(sig: string): string {
  return sig.slice(0, 12).toUpperCase();
}

export function noteView(row: { serial: string; denomination_cents: string | number; series: string; issued_at: string; status?: string }) {
  return {
    serial: row.serial,
    denomination_cents: Number(row.denomination_cents),
    denomination: formatMoney(Number(row.denomination_cents)),
    series: row.series,
    issued_at: row.issued_at,
    status: row.status,
  };
}

async function checkingAccountFor(q: Queryable, memberId: string, accountId?: unknown): Promise<AccountRow> {
  let rows;
  if (accountId) rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(accountId)]);
  else rows = await q.query<AccountRow>("SELECT * FROM accounts WHERE member_id = $1 AND kind = 'checking' AND status <> 'closed' ORDER BY opened_at, id LIMIT 1", [memberId]);
  const account = rows.rows[0];
  if (!account || account.kind === "gl") fail("account_not_found", "Checking account not found", 404);
  if (account.member_id !== memberId) fail("forbidden", "That account is not yours", 403);
  if (account.kind !== "checking") fail("invalid", "Emerald Notes come from a checking account");
  if (account.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
  return account;
}

export async function issueNote(db: Db, config: Config, input: { memberId: string; accountId?: unknown; denominationCents?: unknown; now?: Date }) {
  const denomination = input.denominationCents;
  const now = input.now ?? new Date();
  return db.tx(async (q) => {
    const allowed = await noteDenominations(q);
    if (typeof denomination !== "number" || !allowed.includes(denomination)) fail("invalid", "Pick one of the note values");
    const account = await checkingAccountFor(q, input.memberId, input.accountId);
    if (account.status !== "open") fail("account_frozen", "This account cannot send money right now", 403);
    if (Number(account.balance_cents) < denomination) fail("insufficient_funds", "Insufficient funds");
    const series = await getSetting<string>(q, "note_series", "2027");
    const serial = newId("EN", 6);
    const sig = noteSig(config.secret, serial, denomination, series);
    await q.query(
      "INSERT INTO notes (serial, denomination_cents, series, issuer_account_id, member_id, issued_at, sig) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [serial, denomination, series, account.id, input.memberId, now, sig],
    );
    const res = await post(q, {
      kind: "note_issue",
      memo: `Emerald Note ${serial}`,
      legs: [{ account: account.id, amount: -denomination }, { account: GL.notesOutstanding, amount: denomination }],
      actor: { type: "member", id: input.memberId },
      now,
    });
    await q.query("UPDATE notes SET issue_tx_id = $2 WHERE serial = $1", [serial, res.txId]);
    await notify(q, input.memberId, "note_issue", "Emerald Note printed", `${formatMoney(denomination)} note ${serial} was taken from your checking account.`);
    const after = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [account.id])).rows[0];
    return {
      tx_id: res.txId,
      note: { serial, denomination_cents: denomination, denomination: formatMoney(denomination), series, code: noteCode(sig), issued_at: now.toISOString() },
      account: accountView(after),
    };
  });
}

export async function redeemNote(db: Db, config: Config, input: { memberId: string; serial?: unknown; code?: unknown; accountId?: unknown; channel?: unknown; now?: Date }) {
  const serial = String(input.serial ?? "").trim().toUpperCase();
  const code = String(input.code ?? "").trim().toUpperCase();
  const now = input.now ?? new Date();
  if (!/^EN-[0-9A-F]{12}$/.test(serial)) fail("invalid", "That note serial is not valid");
  return db.tx(async (q) => {
    const rows = await q.query<{ serial: string; denomination_cents: string; series: string; status: string; sig: string }>("SELECT serial, denomination_cents, series, status, sig FROM notes WHERE serial = $1 FOR UPDATE", [serial]);
    const note = rows.rows[0];
    if (!note) fail("note_not_found", "That note is not in the registry", 404);
    if (note.status !== "outstanding") fail("note_spent", "That note was already redeemed or voided", 409);
    if (!safeEqual(noteCode(note.sig), code)) fail("note_forged", "That note code does not match. Check the page.", 400);
    const expected = noteSig(config.secret, note.serial, Number(note.denomination_cents), note.series);
    if (!safeEqual(expected, note.sig)) fail("note_forged", "That note is not genuine", 400);
    let account: AccountRow | undefined;
    if (input.accountId) {
      const found = await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [String(input.accountId)]);
      account = found.rows[0];
      if (!account || account.member_id !== input.memberId) fail("account_not_found", "Account not found", 404);
      if (account.status !== "open") fail("account_frozen", "This account cannot receive money right now", 403);
    } else {
      account = await checkingAccountFor(q, input.memberId);
    }
    const cents = Number(note.denomination_cents);
    const res = await post(q, {
      kind: "note_redeem",
      memo: `Emerald Note ${note.serial}`,
      legs: [{ account: GL.notesOutstanding, amount: -cents }, { account: account.id, amount: cents }],
      actor: { type: "member", id: input.memberId },
      now,
    });
    await q.query("UPDATE notes SET status = 'redeemed', redeemed_at = $2, redeemed_account_id = $3 WHERE serial = $1", [note.serial, now, account.id]);
    await notify(q, input.memberId, "note_redeem", "Emerald Note redeemed", `${formatMoney(cents)} from note ${note.serial} went to your account ${account.id}.`);
    await addEvent(q, { kind: "note_redeem", title: "Emerald Note redeemed", body: `${formatMoney(cents)} from note ${note.serial} went to account ${account.id}.`, memberId: input.memberId, source: String(input.channel ?? "web") === "game" ? "game" : "web" });
    const after = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [account.id])).rows[0];
    return { tx_id: res.txId, serial: note.serial, amount_cents: cents, amount: formatMoney(cents), account: accountView(after) };
  });
}

export async function listNotes(q: Queryable, status: string | null, limit: number) {
  const params: unknown[] = [limit];
  let where = "";
  if (status) {
    where = " WHERE n.status = $2";
    params.push(status);
  }
  const rows = await q.query<{ serial: string; denomination_cents: string; series: string; status: string; issued_at: string; redeemed_at: string | null; handle: string | null }>(
    `SELECT n.serial, n.denomination_cents, n.series, n.status, n.issued_at, n.redeemed_at, m.handle FROM notes n LEFT JOIN members m ON m.id = n.member_id${where} ORDER BY n.issued_at DESC LIMIT $1`,
    params,
  );
  return rows.rows.map((r) => ({ ...noteView(r), holder: r.handle, redeemed_at: r.redeemed_at }));
}
