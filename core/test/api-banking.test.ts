import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, addStaff, testConfig } from "./helper.js";
import { buildApp } from "../src/app.js";
import { totpCode } from "../src/crypto.js";
import { pairStart, pairApprove, pairClaim } from "../src/devices.js";

test("cards, credit, cheques, notes, recurring, corporations and public stats over HTTP", async () => {
  const db = await freshDb();
  const app = buildApp({ db, config: testConfig });
  const teller = await addStaff(db, "teller2", "teller");
  const manager = await addStaff(db, "manager2", "manager");
  const staffToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "teller2", password: teller.password, totp: totpCode(teller.secret) } })).json().session;
  const managerToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "manager2", password: manager.password, totp: totpCode(manager.secret) } })).json().session;

  const regA = await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "alice", password: "alice-password-1", email: "alice@example.com" } });
  const alice = regA.json();
  const aliceAuth = { authorization: `Bearer ${alice.session}` };
  const aliceChecking = alice.accounts.find((a: { kind: string }) => a.kind === "checking");
  const regB = await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "bob", password: "bob-password-1" } });
  const bob = regB.json();
  const bobAuth = { authorization: `Bearer ${bob.session}` };
  const bobChecking = bob.accounts.find((a: { kind: string }) => a.kind === "checking");

  const issue = await app.inject({ method: "POST", url: "/v1/staff/issue", headers: { authorization: `Bearer ${staffToken}` }, payload: { account_id: aliceChecking.id, amount_cents: 200_000, reason: "Seed funds" } });
  assert.equal(issue.statusCode, 200);

  const debit = await app.inject({ method: "POST", url: "/v1/cards", headers: aliceAuth, payload: { account_id: aliceChecking.id, pin: "1234", label: "Everyday" } });
  assert.equal(debit.statusCode, 201);
  const debitCard = debit.json().card;
  assert.ok(debitCard.number && debitCard.cvv);
  const cardList = await app.inject({ method: "GET", url: "/v1/cards", headers: aliceAuth });
  assert.equal(cardList.json().cards.length, 1);
  assert.equal(cardList.json().cards[0].number, undefined);
  const cardDetail = await app.inject({ method: "GET", url: `/v1/cards/${debitCard.id}`, headers: aliceAuth });
  assert.equal(cardDetail.json().card.number, debitCard.number);
  const cardSignin = await app.inject({ method: "POST", url: "/v1/cards/signin", payload: { card_number: debitCard.number, pin: "1234" } });
  assert.equal(cardSignin.statusCode, 200);
  assert.ok(String(cardSignin.headers["set-cookie"]).includes("euc_session="));
  const meByCard = await app.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${cardSignin.json().session}` } });
  assert.equal(meByCard.statusCode, 200);
  assert.equal(meByCard.json().member.handle, "alice");
  const badSignin = await app.inject({ method: "POST", url: "/v1/cards/signin", payload: { card_number: debitCard.number, pin: "9999" } });
  assert.equal(badSignin.statusCode, 401);

  const pocket = await pairStart(db, { kind: "pocket", label: "Bob Stall" }, 600);
  await pairApprove(db, pocket.code, { type: "member", id: bob.member.id });
  const claimed = await pairClaim(db, { device_id: pocket.device_id, claim_token: pocket.claim_token });
  const posAuth = { authorization: `Bearer ${claimed.device_key}` };
  const posPay = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: { ...posAuth, "idempotency-key": "pos-api-0001" }, payload: { card_number: debitCard.number, pin: "1234", amount_cents: 3_000, memo: "Apples" } });
  assert.equal(posPay.statusCode, 200);
  assert.equal(posPay.json().amount_cents, 3_000);
  const posReplay = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: { ...posAuth, "idempotency-key": "pos-api-0001" }, payload: { card_number: debitCard.number, pin: "1234", amount_cents: 3_000, memo: "Apples" } });
  assert.equal(posReplay.json().replayed, true);
  assert.equal((await app.inject({ method: "GET", url: "/v1/me", headers: bobAuth })).json().accounts.find((a: { id: string }) => a.id === bobChecking.id).balance_cents, 3_000);

  const freeze = await app.inject({ method: "POST", url: `/v1/cards/${debitCard.id}/freeze`, headers: aliceAuth, payload: { frozen: true } });
  assert.equal(freeze.json().card.status, "frozen");
  const frozenPay = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_number: debitCard.number, pin: "1234", amount_cents: 100 } });
  assert.equal(frozenPay.statusCode, 403);
  assert.equal(frozenPay.json().code, "card_frozen");
  await app.inject({ method: "POST", url: `/v1/cards/${debitCard.id}/freeze`, headers: aliceAuth, payload: { frozen: false } });
  const pinChange = await app.inject({ method: "POST", url: `/v1/cards/${debitCard.id}/pin`, headers: aliceAuth, payload: { old_pin: "1234", new_pin: "5678" } });
  assert.equal(pinChange.statusCode, 200);

  const creditOpen = await app.inject({ method: "POST", url: "/v1/credit/open", headers: aliceAuth, payload: { pin: "4321", label: "Emerald Credit" } });
  assert.equal(creditOpen.statusCode, 201);
  const creditAccount = creditOpen.json().credit;
  const creditCard = creditOpen.json().card;
  assert.equal(creditCard.kind, "credit");
  const creditPay = await app.inject({ method: "POST", url: "/v1/pos/pay", headers: posAuth, payload: { card_number: creditCard.number, pin: "4321", amount_cents: 5_000, memo: "Gloves" } });
  assert.equal(creditPay.statusCode, 200);
  assert.equal(creditPay.json().credit_balance_cents, 5_000);
  let creditList = await app.inject({ method: "GET", url: "/v1/credit", headers: aliceAuth });
  assert.equal(creditList.json().accounts.length, 1);
  assert.equal(creditList.json().accounts[0].balance_cents, 5_000);
  assert.equal(creditList.json().credit_score, 600);
  const creditPayoff = await app.inject({ method: "POST", url: "/v1/credit/pay", headers: aliceAuth, payload: { credit_account_id: creditAccount.id, from_account: aliceChecking.id, amount_cents: 5_000 } });
  assert.equal(creditPayoff.statusCode, 200);
  assert.equal(creditPayoff.json().credit.balance_cents, 0);
  creditList = await app.inject({ method: "GET", url: "/v1/credit", headers: aliceAuth });
  assert.equal(creditList.json().accounts[0].balance_cents, 0);
  const extraCreditCard = await app.inject({ method: "POST", url: "/v1/credit/cards", headers: aliceAuth, payload: { credit_account_id: creditAccount.id, pin: "2468", label: "Second" } });
  assert.equal(extraCreditCard.statusCode, 201);

  const cheque = await app.inject({ method: "POST", url: "/v1/cheques", headers: aliceAuth, payload: { payee_handle: "bob", amount_cents: 4_000, memo: "Wood" } });
  assert.equal(cheque.statusCode, 201);
  const chequeId = cheque.json().cheque.id;
  const aliceCheques = await app.inject({ method: "GET", url: "/v1/cheques", headers: aliceAuth });
  assert.equal(aliceCheques.json().issued.length, 1);
  const bobCheques = await app.inject({ method: "GET", url: "/v1/cheques", headers: bobAuth });
  assert.equal(bobCheques.json().received.length, 1);
  const deposit = await app.inject({ method: "POST", url: `/v1/cheques/${chequeId}/deposit`, headers: bobAuth, payload: {} });
  assert.equal(deposit.statusCode, 200);
  assert.equal(deposit.json().account.balance_cents, 12_000);

  const note = await app.inject({ method: "POST", url: "/v1/staff/notes", headers: { authorization: `Bearer ${staffToken}` }, payload: { handle: "alice", denomination_cents: 1_000 } });
  assert.equal(note.statusCode, 201);
  const noteData = note.json().note;
  const redeem = await app.inject({ method: "POST", url: "/v1/notes/redeem", headers: bobAuth, payload: { serial: noteData.serial, code: noteData.code } });
  assert.equal(redeem.statusCode, 200);
  assert.equal(redeem.json().account.balance_cents, 13_000);
  const staffNotes = await app.inject({ method: "GET", url: "/v1/staff/notes?status=redeemed", headers: { authorization: `Bearer ${staffToken}` } });
  assert.equal(staffNotes.json().notes.length, 1);
  const staffCheque = await app.inject({ method: "POST", url: "/v1/staff/cheques", headers: { authorization: `Bearer ${staffToken}` }, payload: { handle: "alice", payee_handle: "bob", amount_cents: 500 } });
  assert.equal(staffCheque.statusCode, 201);
  const staffCheques = await app.inject({ method: "GET", url: "/v1/staff/cheques", headers: { authorization: `Bearer ${staffToken}` } });
  assert.equal(staffCheques.json().cheques.length, 2);

  const recurring = await app.inject({ method: "POST", url: "/v1/recurring", headers: aliceAuth, payload: { from_account: aliceChecking.id, to_handle: "bob", amount_cents: 500, interval_sec: 3600, remaining: 2, memo: "Stipend" } });
  assert.equal(recurring.statusCode, 201);
  const recurringList = await app.inject({ method: "GET", url: "/v1/recurring", headers: aliceAuth });
  assert.equal(recurringList.json().recurring.length, 1);
  const recurringCancel = await app.inject({ method: "POST", url: `/v1/recurring/${recurring.json().recurring.id}/cancel`, headers: aliceAuth });
  assert.equal(recurringCancel.statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: "/v1/recurring", headers: aliceAuth })).json().recurring.length, 0);

  const notes = await app.inject({ method: "GET", url: "/v1/notifications", headers: bobAuth });
  assert.ok(notes.json().notifications.length >= 3);
  assert.ok(notes.json().unread >= 3);
  await app.inject({ method: "POST", url: "/v1/notifications/read-all", headers: bobAuth });
  assert.equal((await app.inject({ method: "GET", url: "/v1/notifications", headers: bobAuth })).json().unread, 0);

  const statementList = await app.inject({ method: "GET", url: `/v1/accounts/${bobChecking.id}/statements`, headers: bobAuth });
  assert.equal(statementList.statusCode, 200);
  assert.ok(Array.isArray(statementList.json().statements));

  const corpRes = await app.inject({ method: "POST", url: "/v1/corporations", headers: aliceAuth, payload: { name: "Emerald Mining Guild", industry: "Mining" } });
  assert.equal(corpRes.statusCode, 201);
  const corp = corpRes.json().corporation;
  await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/officers`, headers: aliceAuth, payload: { handle: "bob", role: "treasurer" } });
  await app.inject({ method: "POST", url: "/v1/staff/issue", headers: { authorization: `Bearer ${staffToken}` }, payload: { account_id: corp.treasury.id, amount_cents: 20_000, reason: "Capital" } });
  const corpTransfer = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/transfers`, headers: bobAuth, payload: { to_handle: "alice", amount_cents: 1_000, memo: "Draw" } });
  assert.equal(corpTransfer.statusCode, 200);
  assert.equal(corpTransfer.json().from.balance_cents, 19_000);
  const corpCard = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/cards`, headers: aliceAuth, payload: { handle: "bob", pin: "1111", label: "Field card" } });
  assert.equal(corpCard.statusCode, 201);
  assert.equal(corpCard.json().card.corporation_id, corp.id);
  const invoice = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/invoices`, headers: aliceAuth, payload: { customer_handle: "bob", amount_cents: 2_000, memo: "Ore" } });
  assert.equal(invoice.statusCode, 201);
  const myInvoices = await app.inject({ method: "GET", url: "/v1/invoices", headers: bobAuth });
  assert.equal(myInvoices.json().invoices.length, 1);
  const invoicePay = await app.inject({ method: "POST", url: `/v1/invoices/${invoice.json().invoice.id}/pay`, headers: bobAuth, payload: { from_account: bobChecking.id } });
  assert.equal(invoicePay.statusCode, 200);
  assert.equal(invoicePay.json().invoice.status, "paid");
  const payroll = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/payroll`, headers: aliceAuth, payload: { items: [{ handle: "bob", amount_cents: 1_500, memo: "Shift" }] } });
  assert.equal(payroll.statusCode, 200);
  assert.equal(payroll.json().total_cents, 1_500);
  const corpDetail = await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}`, headers: bobAuth });
  assert.equal(corpDetail.statusCode, 200);
  assert.equal(corpDetail.json().corporation.your_role, "treasurer");
  const corpInvoices = await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}/invoices`, headers: aliceAuth });
  assert.equal(corpInvoices.json().invoices.length, 1);
  const secondInvoice = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/invoices`, headers: aliceAuth, payload: { customer_handle: "bob", amount_cents: 300 } });
  const voided = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/invoices/${secondInvoice.json().invoice.id}/void`, headers: aliceAuth });
  assert.equal(voided.json().invoice.status, "void");
  const corpList = await app.inject({ method: "GET", url: "/v1/corporations", headers: bobAuth });
  assert.equal(corpList.json().corporations.length, 1);

  const stats = await app.inject({ method: "GET", url: "/v1/public/stats" });
  assert.equal(stats.statusCode, 200);
  assert.equal(stats.json().stats.members, 2);
  assert.equal(stats.json().stats.tiers.length, 4);
  assert.ok(stats.json().stats.deposits_cents > 0);

  const audit = await app.inject({ method: "GET", url: "/v1/staff/audit", headers: { authorization: `Bearer ${managerToken}` } });
  assert.equal(audit.statusCode, 200);
  assert.equal(audit.json().ok, true);
  const tellerAudit = await app.inject({ method: "GET", url: "/v1/staff/audit", headers: { authorization: `Bearer ${staffToken}` } });
  assert.equal(tellerAudit.statusCode, 403);

  await app.close();
  await db.close();
});
