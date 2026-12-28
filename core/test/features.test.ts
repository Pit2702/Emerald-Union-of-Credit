import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, addStaff, testConfig } from "./helper.js";
import { buildApp } from "../src/app.js";
import { totpCode } from "../src/crypto.js";
import { pairStart, pairApprove, pairClaim } from "../src/devices.js";

test("v12.5.2 game and web features smoke", async () => {
  const db = await freshDb();
  const app = buildApp({ db, config: testConfig });
  const manager = await addStaff(db, "mgr", "manager");
  const teller = await addStaff(db, "tel", "teller");
  const mgrToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "mgr", password: manager.password, totp: totpCode(manager.secret) } })).json().session;
  const telToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "tel", password: teller.password, totp: totpCode(teller.secret) } })).json().session;
  const mgr = { authorization: `Bearer ${mgrToken}` };
  const tel = { authorization: `Bearer ${telToken}` };

  const regA = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "alice", password: "alice-password-1", mc_name: "AliceMC" } })).json();
  const regB = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "bob", password: "bob-password-1", mc_name: "BobMC" } })).json();
  const aliceAuth = { authorization: `Bearer ${regA.session}` };
  const bobAuth = { authorization: `Bearer ${regB.session}` };
  const aliceAcc = regA.accounts[0];
  const bobAcc = regB.accounts[0];
  assert.equal((await app.inject({ method: "POST", url: "/v1/staff/issue", headers: tel, payload: { account_id: aliceAcc.id, amount_cents: 1_000_000, reason: "Seed" } })).statusCode, 200);

  const card = (await app.inject({ method: "POST", url: "/v1/cards", headers: aliceAuth, payload: { account_id: aliceAcc.id, pin: "1234", label: "Everyday" } })).json().card;
  const disk = (await app.inject({ method: "POST", url: `/v1/cards/${card.id}/disk`, headers: aliceAuth, payload: { source: "carddesk", label: "Lobby desk" } })).json();
  assert.equal(disk.card.disk_written_by, "carddesk");
  assert.equal(disk.card.disk_written_label, "Lobby desk");
  const key = disk.card_key;

  const lookup = (await app.inject({ method: "POST", url: "/v1/cards/lookup", payload: { card_key: key } })).json();
  assert.equal(lookup.holder.handle, "alice");
  assert.equal(lookup.holder.name, "AliceMC");

  const badLimits = await app.inject({ method: "POST", url: `/v1/cards/${card.id}/limits`, headers: aliceAuth, payload: { daily_limit_cents: 5_000, atm_daily_limit_cents: 10_000 } });
  assert.equal(badLimits.statusCode, 400);
  assert.equal(badLimits.json().code, "invalid");
  const limits = await app.inject({ method: "POST", url: `/v1/cards/${card.id}/limits`, headers: aliceAuth, payload: { daily_limit_cents: 20_000, atm_daily_limit_cents: 10_000 } });
  assert.equal(limits.statusCode, 200);
  assert.equal(limits.json().card.daily_limit_cents, 20_000);
  assert.equal(limits.json().card.atm_daily_limit_cents, 10_000);

  const corp = (await app.inject({ method: "POST", url: "/v1/corporations", headers: aliceAuth, payload: { name: "Acme Mining", industry: "Mining" } })).json().corporation;
  assert.equal(corp.public_leaderboard, false);
  const addBob = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/officers`, headers: aliceAuth, payload: { handle: "bob", role: "treasurer" } });
  assert.equal(addBob.statusCode, 200);
  const treasuryBalance = async () => Number((await db.query<{ balance_cents: string }>("SELECT balance_cents FROM accounts WHERE id = $1", [corp.treasury.id])).rows[0].balance_cents);
  const pocketStart = await pairStart(db, { kind: "pocket", label: "Shop POS" }, 600);
  await pairApprove(db, pocketStart.code, { type: "member", id: regB.member.id }, corp.id);
  const pocket = await pairClaim(db, { device_id: pocketStart.device_id, claim_token: pocketStart.claim_token });
  const posAuth = { authorization: `Bearer ${pocket.device_key}` };

  const paid = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_key: key, pin: "1234", amount_cents: 3_000, memo: "Bread", idempotency_key: "smoke-pos-0001" } });
  assert.equal(paid.statusCode, 200, paid.body);
  const summary = (await app.inject({ method: "GET", url: "/v1/device/pos/summary", headers: posAuth })).json();
  assert.equal(summary.today_cents, 3_000);
  assert.equal(summary.count, 1);
  assert.equal(await treasuryBalance(), 3_000);
  const posLog = await app.inject({ method: "GET", url: "/v1/pos/log.csv", headers: bobAuth });
  assert.equal(posLog.statusCode, 200);
  assert.match(posLog.body, /3000/);

  const expressOn = await app.inject({ method: "POST", url: `/v1/cards/${card.id}/express`, headers: aliceAuth, payload: { enabled: true } });
  assert.equal(expressOn.statusCode, 200);
  assert.equal(expressOn.json().card.express_pay_enabled, true);
  assert.equal(expressOn.json().card.express_pay_remaining, 3);
  const exLookup = (await app.inject({ method: "POST", url: "/v1/cards/lookup", payload: { card_key: key } })).json();
  assert.equal(exLookup.express.enabled, true);
  assert.equal(exLookup.express.remaining, 3);
  for (const n of [1, 2, 3]) {
    const exPay = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_key: key, pin: "", amount_cents: 500, idempotency_key: `smoke-exp-000${n}` } });
    assert.equal(exPay.statusCode, 200, exPay.body);
    assert.equal(exPay.json().card.express_pay_remaining, 3 - n);
  }
  const ex4 = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_key: key, pin: "", amount_cents: 500, idempotency_key: "smoke-exp-0004" } });
  assert.equal(ex4.json().code, "invalid_credentials");
  const exPin = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_key: key, pin: "1234", amount_cents: 500, idempotency_key: "smoke-exp-0005" } });
  assert.equal(exPin.statusCode, 200, exPin.body);
  assert.equal(exPin.json().card.express_pay_remaining, 3);
  const exOver = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_key: key, pin: "", amount_cents: 5001, idempotency_key: "smoke-exp-0006" } });
  assert.equal(exOver.json().code, "invalid_credentials");
  const exAgain = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_key: key, pin: "", amount_cents: 500, idempotency_key: "smoke-exp-0007" } });
  assert.equal(exAgain.statusCode, 200, exAgain.body);
  assert.equal(await treasuryBalance(), 5_500);
  const expressOff = await app.inject({ method: "POST", url: `/v1/cards/${card.id}/express`, headers: aliceAuth, payload: { enabled: false } });
  assert.equal(expressOff.json().card.express_pay_enabled, false);

  const bad1 = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_key: key, pin: "9999", amount_cents: 100 } });
  assert.equal(bad1.json().code, "invalid_credentials");
  const notif = (await app.inject({ method: "GET", url: "/v1/notifications", headers: aliceAuth })).json();
  assert.ok(notif.notifications.some((n: { kind: string }) => n.kind === "pos_declined"));
  const bad2 = await app.inject({ method: "POST", url: "/v1/cards/signin", payload: { card_key: key, pin: "9999" } });
  assert.equal(bad2.json().code, "invalid_credentials");
  const bad3 = await app.inject({ method: "POST", url: "/v1/cards/signin", payload: { card_key: key, pin: "9999" } });
  assert.equal(bad3.json().code, "card_locked");
  const locked = await app.inject({ method: "POST", url: "/v1/cards/signin", payload: { card_key: key, pin: "1234" } });
  assert.equal(locked.json().code, "card_locked");
  const badUnlock = await app.inject({ method: "POST", url: `/v1/cards/${card.id}/unlock`, headers: aliceAuth, payload: { pin: "1234", password: "wrong-password" } });
  assert.equal(badUnlock.json().code, "invalid_credentials");
  const unlock = await app.inject({ method: "POST", url: `/v1/cards/${card.id}/unlock`, headers: aliceAuth, payload: { pin: "1234", password: "alice-password-1" } });
  assert.equal(unlock.statusCode, 200);
  assert.equal(unlock.json().card.pin_locked, false);

  const signin = await app.inject({ method: "POST", url: "/v1/cards/signin", payload: { card_key: key, pin: "1234" } });
  assert.equal(signin.statusCode, 200);
  const wd = await app.inject({ method: "POST", url: "/v1/atm/withdraw", payload: { card_key: key, pin: "1234", amount_cents: 1_000, idempotency_key: "smoke-wd-0001" } });
  assert.equal(wd.statusCode, 200);
  assert.ok(wd.json().notes.length >= 1);
  const wd2 = await app.inject({ method: "POST", url: "/v1/atm/withdraw", payload: { card_key: key, pin: "1234", amount_cents: 9_500, idempotency_key: "smoke-wd-0002" } });
  assert.equal(wd2.json().code, "card_limit");

  const pin1 = await app.inject({ method: "POST", url: "/v1/atm/pin", payload: { card_key: key, pin: "1234", new_pin: "2222" } });
  assert.equal(pin1.statusCode, 200);
  assert.equal(pin1.json().fee_cents, 0);
  const pin2 = await app.inject({ method: "POST", url: "/v1/atm/pin", payload: { card_key: key, pin: "2222", new_pin: "3333" } });
  assert.equal(pin2.json().fee_cents, 100);
  const signin2 = await app.inject({ method: "POST", url: "/v1/cards/signin", payload: { card_key: key, pin: "3333" } });
  assert.equal(signin2.statusCode, 200);

  const tr = await app.inject({ method: "POST", url: "/v1/transfers", headers: aliceAuth, payload: { from_account: aliceAcc.id, to_handle: "bob", amount_cents: 500, memo: "ATM send", channel: "atm", idempotency_key: "smoke-atmtr-0001" } });
  assert.equal(tr.statusCode, 200);
  assert.equal(tr.json().fee_cents, 100);
  const bobBal = (await app.inject({ method: "GET", url: "/v1/me", headers: bobAuth })).json().accounts.find((a: { id: string }) => a.id === bobAcc.id).balance_cents;
  assert.equal(bobBal, 500);
  const wdNote = wd.json().notes[0];
  const redeemBill = await app.inject({ method: "POST", url: "/v1/notes/redeem", headers: bobAuth, payload: { serial: wdNote.serial, code: wdNote.code } });
  assert.equal(redeemBill.statusCode, 200, redeemBill.body);
  const bobBalAfterBill = (await app.inject({ method: "GET", url: "/v1/me", headers: bobAuth })).json().accounts.find((a: { id: string }) => a.id === bobAcc.id).balance_cents;
  assert.equal(bobBalAfterBill, 1_500);
  const mintNote = await app.inject({ method: "POST", url: "/v1/staff/notes", headers: tel, payload: { handle: "bob", denomination_cents: 1_000 } });
  assert.equal(mintNote.statusCode, 403);
  assert.equal(mintNote.json().code, "minting_disabled");

  const hist = await app.inject({ method: "GET", url: `/v1/accounts/${aliceAcc.id}/history?limit=2&offset=2`, headers: aliceAuth });
  assert.equal(hist.json().offset, 2);
  assert.equal(hist.json().entries.length, 2);
  const game = (await app.inject({ method: "GET", url: `/v1/accounts/${aliceAcc.id}/game-activity`, headers: aliceAuth })).json();
  assert.ok(game.totals.count >= 2);
  assert.equal(game.months.length, 6);
  assert.ok(game.recent.some((r: { kind: string }) => r.kind === "atm_withdraw"));
  const ev = (await app.inject({ method: "GET", url: "/v1/events?since=0", headers: aliceAuth })).json();
  assert.ok(ev.events.some((e: { kind: string }) => e.kind === "card_locked"));
  assert.ok(ev.events.some((e: { kind: string }) => e.kind === "atm_withdraw"));

  const mintStart = await pairStart(db, { kind: "mint", label: "Mint 1" }, 600);
  await pairApprove(db, mintStart.code, { type: "staff", id: manager.id });
  const mint = await pairClaim(db, { device_id: mintStart.device_id, claim_token: mintStart.claim_token });
  const mintAuth = { authorization: `Bearer ${mint.device_key}` };
  const sync1 = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: mintAuth, payload: { since: 0, location: "Mint at spawn", version: "12.2.0", self_test: { ok: false, printer: false, drive: true, monitor: false, note: "No printer attached." } } })).json();
  assert.equal(sync1.ok, true);
  assert.equal(typeof sync1.cursor, "number");
  const net = (await app.inject({ method: "GET", url: "/v1/staff/network", headers: mgr })).json();
  assert.equal(net.devices.find((d: { id: string }) => d.id === mintStart.device_id).location, "Mint at spawn");
  assert.ok(net.alerts.some((a: { kind: string }) => a.kind === "device_defect"));
  assert.equal(net.notice_of_day, "");
  const notice = await app.inject({ method: "POST", url: "/v1/staff/notice", headers: mgr, payload: { text: "Bank holiday today" } });
  assert.equal(notice.json().notice_of_day, "Bank holiday today");
  await app.inject({ method: "POST", url: "/v1/staff/messages", headers: mgr, payload: { device_id: mintStart.device_id, message: "Count the notes" } });
  const sync2 = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: mintAuth, payload: { since: sync1.cursor } })).json();
  assert.equal(sync2.notice_of_day, "Bank holiday today");
  assert.ok(sync2.events.some((e: { kind: string }) => e.kind === "staff_message" || e.kind === "notice"));

  const ticket = await app.inject({ method: "POST", url: "/v1/support/tickets", headers: aliceAuth, payload: { subject: "Help me", category: "cards", message: "My card disk does not work." } });
  assert.equal(ticket.statusCode, 201);
  const ticketId = ticket.json().ticket.id;
  const ticketSync = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: mintAuth, payload: { since: sync2.cursor } })).json();
  assert.ok(ticketSync.events.some((e: { kind: string }) => e.kind === "ticket_new"));
  const mintTickets = (await app.inject({ method: "GET", url: "/v1/device/tickets", headers: mintAuth })).json();
  assert.ok(mintTickets.tickets.some((t: { id: string }) => t.id === ticketId));
  const reply = await app.inject({ method: "POST", url: `/v1/device/tickets/${ticketId}/messages`, headers: mintAuth, payload: { message: "We are on it." } });
  assert.equal(reply.statusCode, 200);
  const evAfter = (await app.inject({ method: "GET", url: "/v1/events?since=0", headers: aliceAuth })).json();
  assert.ok(evAfter.events.some((e: { kind: string }) => e.kind === "support_reply"));

  const rekey = await app.inject({ method: "POST", url: `/v1/staff/devices/${mintStart.device_id}/rekey`, headers: mgr });
  assert.equal(rekey.statusCode, 200);
  const sync3 = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: mintAuth, payload: { since: ticketSync.cursor } })).json();
  assert.equal(sync3.rekeyed, true);
  assert.ok(typeof sync3.device_key === "string" && sync3.device_key.startsWith("euc_dev_"));
  assert.equal((await app.inject({ method: "GET", url: "/v1/device/me", headers: mintAuth })).statusCode, 401);
  assert.equal((await app.inject({ method: "GET", url: "/v1/device/me", headers: { authorization: `Bearer ${sync3.device_key}` } })).statusCode, 200);

  const board = (await app.inject({ method: "GET", url: "/v1/public/board" })).json();
  assert.equal(board.notice_of_day, "Bank holiday today");
  assert.equal(board.charts.length, 6);
  assert.ok(board.savings_apr_bps > 0);
  assert.equal(board.core_version, "12.5.2");
  const optin = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/leaderboard`, headers: aliceAuth, payload: { is_public: true } });
  assert.equal(optin.json().corporation.public_leaderboard, true);
  await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/transfers`, headers: aliceAuth, payload: { from_account: aliceAcc.id, to_account: corp.treasury.id, amount_cents: 2_000, idempotency_key: "smoke-corp-0001" } });
  const board2 = (await app.inject({ method: "GET", url: "/v1/public/board" })).json();
  assert.ok(board2.leaderboard.some((r: { name: string }) => r.name === "Acme Mining"));

  const freeze = await app.inject({ method: "POST", url: `/v1/staff/cards/${card.id}/freeze`, headers: tel, payload: { frozen: true } });
  assert.equal(freeze.json().card.status, "frozen");
  const diskFrozen = await app.inject({ method: "POST", url: "/v1/cards/signin", payload: { card_key: key, pin: "3333" } });
  assert.equal(diskFrozen.json().code, "card_frozen");
  await app.inject({ method: "POST", url: `/v1/cards/${card.id}/freeze`, headers: aliceAuth, payload: { frozen: false } });

  const activityGame = (await app.inject({ method: "GET", url: "/v1/staff/audit/activity?source=game", headers: mgr })).json();
  assert.ok(activityGame.events.length > 0);
  assert.ok(activityGame.events.every((e: { source: string }) => e.source === "game"));
  const activityWeb = (await app.inject({ method: "GET", url: "/v1/staff/audit/activity?source=web", headers: mgr })).json();
  assert.ok(activityWeb.events.some((e: { source: string }) => e.source === "web"));

  const mintAuth2 = { authorization: `Bearer ${sync3.device_key}` };
  const sync4 = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: mintAuth2, payload: { since: sync3.cursor, name: "Mint Desk A", location: "Spawn", version: "12.4.0" } })).json();
  assert.equal(sync4.label, "Mint Desk A");
  assert.equal(sync4.location, "Spawn");
  assert.equal(sync4.suspended, false);
  assert.equal(sync4.update, null);

  const atmStart = await pairStart(db, { kind: "atm", label: "ATM old" }, 600);
  await pairApprove(db, atmStart.code, { type: "staff", id: manager.id });
  const atmClaim = await pairClaim(db, { device_id: atmStart.device_id, claim_token: atmStart.claim_token });
  const atmAuth = { authorization: `Bearer ${atmClaim.device_key}` };
  const atmSync = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: atmAuth, payload: { since: 0, name: "Lobby ATM", location: "Bank lobby", version: "12.5.2", self_test: { ok: true, printer: true, drive: true, monitor: false, note: "" } } })).json();
  assert.equal(atmSync.label, "Lobby ATM");
  assert.equal(atmSync.location, "Bank lobby");
  const net2 = (await app.inject({ method: "GET", url: "/v1/staff/network", headers: mgr })).json();
  const atmRow = net2.devices.find((d: { id: string }) => d.id === atmStart.device_id);
  assert.equal(atmRow.label, "Lobby ATM");
  assert.equal(atmRow.location, "Bank lobby");
  assert.equal(atmRow.app_version, "12.5.2");
  const mintRow = net2.devices.find((d: { id: string }) => d.id === mintStart.device_id);
  assert.equal(mintRow.label, "Mint Desk A");
  assert.equal(mintRow.location, "Spawn");
  assert.equal(mintRow.app_version, "12.4.0");
  const posRow = net2.devices.find((d: { id: string }) => d.id === pocketStart.device_id);
  assert.equal(posRow.corporation_name, "Acme Mining");
  assert.equal(posRow.owner_type, "corporation");

  const suspendAtm = await app.inject({ method: "POST", url: `/v1/staff/devices/${atmStart.device_id}/suspend`, headers: mgr, payload: { suspended: true } });
  assert.equal(suspendAtm.statusCode, 200);
  assert.equal(suspendAtm.json().device.suspended, true);
  assert.equal((await app.inject({ method: "GET", url: "/v1/device/me", headers: atmAuth })).statusCode, 403);
  const suspendedSync = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: atmAuth, payload: { since: atmSync.cursor } })).json();
  assert.equal(suspendedSync.ok, true);
  assert.equal(suspendedSync.suspended, true);

  const suspendMint = await app.inject({ method: "POST", url: `/v1/staff/devices/${mintStart.device_id}/suspend`, headers: mgr, payload: { suspended: true } });
  assert.equal(suspendMint.statusCode, 200);
  const blockedTickets = await app.inject({ method: "GET", url: "/v1/device/tickets", headers: mintAuth2 });
  assert.equal(blockedTickets.statusCode, 403);
  assert.equal(blockedTickets.json().code, "device_suspended");
  const mintSuspendedSync = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: mintAuth2, payload: { since: sync4.cursor } })).json();
  assert.equal(mintSuspendedSync.suspended, true);
  const updSuspended = await app.inject({ method: "POST", url: `/v1/staff/devices/${mintStart.device_id}/update`, headers: mgr, payload: { action: "install" } });
  assert.equal(updSuspended.statusCode, 409);
  assert.equal(updSuspended.json().code, "device_suspended");
  const unsuspendMint = await app.inject({ method: "POST", url: `/v1/staff/devices/${mintStart.device_id}/suspend`, headers: mgr, payload: { suspended: false } });
  assert.equal(unsuspendMint.statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: "/v1/device/me", headers: mintAuth2 })).statusCode, 200);
  const unsuspendAtm = await app.inject({ method: "POST", url: `/v1/staff/devices/${atmStart.device_id}/suspend`, headers: mgr, payload: { suspended: false } });
  assert.equal(unsuspendAtm.statusCode, 200);

  const checkUpd = await app.inject({ method: "POST", url: `/v1/staff/devices/${mintStart.device_id}/update`, headers: mgr, payload: { action: "check" } });
  assert.equal(checkUpd.statusCode, 200);
  assert.equal(checkUpd.json().up_to_date, false);
  assert.equal(checkUpd.json().core_version, "12.5.2");
  const queueUpd = await app.inject({ method: "POST", url: `/v1/staff/devices/${mintStart.device_id}/update`, headers: mgr, payload: { action: "install" } });
  assert.equal(queueUpd.statusCode, 200);
  assert.equal(queueUpd.json().queued, true);
  const syncUpd = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: mintAuth2, payload: { since: mintSuspendedSync.cursor } })).json();
  assert.equal(syncUpd.update.version, "12.5.2");
  const syncDone = (await app.inject({ method: "POST", url: "/v1/device/sync", headers: mintAuth2, payload: { since: syncUpd.cursor, version: "12.5.2" } })).json();
  assert.equal(syncDone.update, null);
  const netAfter = (await app.inject({ method: "GET", url: "/v1/staff/network", headers: mgr })).json();
  const mintAfter = netAfter.devices.find((d: { id: string }) => d.id === mintStart.device_id);
  assert.equal(mintAfter.update_requested, false);
  assert.equal(mintAfter.update_version, null);
  assert.equal(mintAfter.app_version, "12.5.2");
  const updAll = await app.inject({ method: "POST", url: "/v1/staff/devices/update-all", headers: mgr, payload: {} });
  assert.equal(updAll.statusCode, 200);
  assert.equal(updAll.json().queued, 1);
  assert.deepEqual(updAll.json().device_ids, [pocketStart.device_id]);
});
