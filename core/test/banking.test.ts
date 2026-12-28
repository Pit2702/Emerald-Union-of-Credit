import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, addStaff, testConfig } from "./helper.js";
import * as bank from "../src/bank.js";
import * as cards from "../src/cards.js";
import * as credit from "../src/credit.js";
import * as notes from "../src/notes.js";
import * as cheques from "../src/cheques.js";
import * as corps from "../src/corporations.js";
import * as statements from "../src/statements.js";
import * as recurring from "../src/recurring.js";
import * as notifications from "../src/notifications.js";
import { runCreditStatements } from "../src/credit.js";
import { verifyLedger, auditBalances } from "../src/ledger.js";

async function setup() {
  const db = await freshDb();
  const staff = await addStaff(db, "teller", "teller");
  const alice = await bank.registerMember(db, { handle: "alice", password: "alice-password-1", email: "alice@example.com" }, 3600);
  const bob = await bank.registerMember(db, { handle: "bob", password: "bob-password-1" }, 3600);
  const carol = await bank.registerMember(db, { handle: "carol", password: "carol-password-1" }, 3600);
  const acct = (m: typeof alice, kind: string) => m.accounts.find((a) => a.kind === kind)!.id;
  return { db, staff, alice, bob, carol, acct };
}

test("debit card: issue, sign in, pay at POS, limits, freeze and idempotency", async () => {
  const { db, staff, alice, bob, acct } = await setup();
  const aliceChecking = acct(alice, "checking");
  await bank.staffIssue(db, { staffId: staff.id, accountId: aliceChecking, amountCents: 500_000, reason: "Seed funds" });
  const issued = await cards.issueDebitCard(db, testConfig, { memberId: alice.member.id, accountId: aliceChecking, pin: "1234", label: "Everyday" });
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 498_500);
  assert.match(issued.number.replace(/ /g, ""), /^4519\d{12}$/);
  assert.equal(cards.luhnValid(issued.number.replace(/ /g, "")), true);
  assert.match(issued.cvv, /^\d{3}$/);
  assert.equal(issued.last4, issued.number.replace(/ /g, "").slice(-4));

  const listed = await cards.listCards(db, alice.member.id);
  assert.equal(listed.length, 1);
  assert.equal((listed[0] as unknown as { number?: string }).number, undefined);

  const detail = await cards.getCardForMember(db, issued.id, alice.member.id, true, testConfig);
  assert.equal((detail as { number?: string }).number, issued.number);
  await assert.rejects(() => cards.getCardForMember(db, issued.id, bob.member.id, false, testConfig), (e: { code?: string }) => e.code === "forbidden");

  const signin = await cards.cardSignin(db, testConfig, { card_number: issued.number.replace(/ /g, ""), pin: "1234" }, 3600);
  assert.equal(signin.member.id, alice.member.id);
  assert.equal(signin.card.last4, issued.last4);
  await assert.rejects(() => cards.cardSignin(db, testConfig, { card_number: issued.number.replace(/ /g, ""), pin: "0000" }, 3600), (e: { code?: string }) => e.code === "invalid_credentials");
  const disk = await cards.issueCardDisk(db, testConfig, { memberId: alice.member.id, cardId: issued.id });
  assert.equal(disk.color, "green");
  assert.ok(disk.card_key.startsWith("euc_card_"));
  const keySignin = await cards.cardSignin(db, testConfig, { card_key: disk.card_key, pin: "1234" }, 3600);
  assert.equal(keySignin.member.id, alice.member.id);

  await assert.rejects(
    () => cards.payWithCardAtPos(db, testConfig, { kind: "pocket", owner_type: "member", owner_id: bob.member.id }, { card_key: disk.card_key, pin: "1234", amountCents: 100 }),
    (e: { code?: string }) => e.code === "pos_not_business",
  );
  const shop = await corps.createCorporation(db, { memberId: bob.member.id, name: "Bob Shop", industry: "Trade" });
  const merchantDevice = { kind: "pocket", owner_type: "corporation", owner_id: shop.id };
  const treasuryAfterPos = async () => (await bank.memberProfile(db, bob.member.id), Number((await db.query<{ balance_cents: string }>("SELECT balance_cents FROM accounts WHERE id = $1", [shop.treasury.id])).rows[0].balance_cents));
  const paid = await cards.payWithCardAtPos(db, testConfig, merchantDevice, { card_key: disk.card_key, pin: "1234", amountCents: 2_500, memo: "Bread", idempotencyKey: "pos-key-0001" });
  assert.equal(paid.replayed, false);
  assert.equal(paid.amount_cents, 2_500);
  assert.equal(paid.account_balance_cents, 496_000);
  assert.equal(await treasuryAfterPos(), 2_500);
  const profileBob = await bank.memberProfile(db, bob.member.id);
  assert.equal(profileBob.accounts.find((a) => a.id === acct(bob, "checking"))!.balance_cents, 0);

  const replay = await cards.payWithCardAtPos(db, testConfig, merchantDevice, { card_number: issued.number, pin: "1234", amountCents: 2_500, memo: "Bread", idempotencyKey: "pos-key-0001" });
  assert.equal(replay.replayed, true);
  assert.equal(replay.tx_id, paid.tx_id);
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 496_000);

  await assert.rejects(
    () => cards.payWithCardAtPos(db, testConfig, merchantDevice, { card_number: issued.number, pin: "1234", amountCents: 199_000, memo: "Too much" }),
    (e: { code?: string }) => e.code === "card_limit",
  );

  const byMember = await cards.cardPayByMember(db, testConfig, { memberId: alice.member.id, cardId: issued.id, pin: "1234", toHandle: "bob", amountCents: 1_000, memo: "Rent share" });
  assert.equal(byMember.amount_cents, 1_000);
  assert.equal(byMember.account_balance_cents, 495_000);

  await assert.rejects(() => cards.cardPayByMember(db, testConfig, { memberId: bob.member.id, cardId: issued.id, pin: "1234", toHandle: "alice", amountCents: 100 }), (e: { code?: string }) => e.code === "card_not_found" || e.code === "forbidden");

  await cards.freezeCard(db, { memberId: alice.member.id, cardId: issued.id, frozen: true });
  await assert.rejects(
    () => cards.payWithCardAtPos(db, testConfig, merchantDevice, { card_number: issued.number, pin: "1234", amountCents: 100 }),
    (e: { code?: string }) => e.code === "card_frozen",
  );
  await cards.freezeCard(db, { memberId: alice.member.id, cardId: issued.id, frozen: false });
  await cards.cancelCard(db, { memberId: alice.member.id, cardId: issued.id });
  await assert.rejects(
    () => cards.payWithCardAtPos(db, testConfig, merchantDevice, { card_number: issued.number, pin: "1234", amountCents: 100 }),
    (e: { code?: string }) => e.code === "card_cancelled",
  );
  await assert.rejects(() => cards.cardSignin(db, testConfig, { card_key: disk.card_key, pin: "1234" }, 3600), (e: { code?: string }) => e.code === "card_cancelled");
  const replaced = await cards.replaceCard(db, testConfig, { memberId: alice.member.id, cardId: issued.id, pin: "5555" });
  assert.equal(replaced.kind, "debit");
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 493_500);

  const noteList = await notifications.listNotifications(db, alice.member.id, 20);
  assert.ok(noteList.notifications.some((n) => n.kind === "card_purchase"));
  assert.equal((await verifyLedger(db)).ok, true);
  assert.equal((await auditBalances(db)).ok, true);
  await db.close();
});

test("credit card: limit, statements, late fee, interest, score and payments", async () => {
  const { db, staff, alice, bob, acct } = await setup();
  const aliceChecking = acct(alice, "checking");
  const bobChecking = acct(bob, "checking");
  await bank.staffIssue(db, { staffId: staff.id, accountId: aliceChecking, amountCents: 200_000, reason: "Seed funds" });
  const application = await credit.applyCredit(db, { memberId: alice.member.id, product: "credit", requestedLimitCents: 50_000 });
  assert.equal(application.status, "pending");
  const decision = await credit.decideCreditApplication(db, { id: application.id, action: "approve", staffId: staff.id, statementDay: 1 });
  assert.equal(decision.status, "approved");
  const creditAccount = decision.credit!;
  assert.equal(creditAccount.credit_limit_cents, 50_000);
  assert.equal(creditAccount.apr_bps, 1899);
  assert.equal(creditAccount.product, "credit");
  const card = await cards.issueCreditCard(db, testConfig, { memberId: alice.member.id, creditAccountId: creditAccount.id, pin: "4321" });
  assert.equal(card.kind, "credit");
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 198_500);

  const shop = await corps.createCorporation(db, { memberId: bob.member.id, name: "Bob Tools", industry: "Trade" });
  const merchantDevice = { kind: "pocket", owner_type: "corporation", owner_id: shop.id };
  const purchase = await cards.payWithCardAtPos(db, testConfig, merchantDevice, { card_number: card.number, pin: "4321", amountCents: 20_000, memo: "Tools" });
  assert.equal(purchase.credit_balance_cents, 20_000);
  assert.equal(purchase.credit_available_cents, 30_000);
  const shopTreasury = await db.query<{ balance_cents: string }>("SELECT balance_cents FROM accounts WHERE id = $1", [shop.treasury.id]);
  assert.equal(Number(shopTreasury.rows[0].balance_cents), 20_000);
  assert.equal((await bank.memberProfile(db, bob.member.id)).accounts.find((a) => a.id === bobChecking)!.balance_cents, 0);
  await assert.rejects(
    () => cards.payWithCardAtPos(db, testConfig, merchantDevice, { card_number: card.number, pin: "4321", amountCents: 40_000 }),
    (e: { code?: string }) => e.code === "credit_limit",
  );

  const jan = await runCreditStatements(db, new Date("2027-01-01T01:00:00Z"));
  assert.equal(jan.statements, 1);
  let listed = await credit.listCredit(db, alice.member.id);
  assert.equal(listed.statements.length, 1);
  assert.equal(listed.statements[0].statement_balance_cents, 20_000);
  assert.equal(listed.statements[0].minimum_due_cents, 1_000);
  assert.equal(listed.statements[0].status, "open");

  const partial = await credit.payCredit(db, { memberId: alice.member.id, creditAccountId: creditAccount.id, fromAccount: aliceChecking, amountCents: 5_000 });
  assert.equal(partial.credit.balance_cents, 15_000);

  const feb = await runCreditStatements(db, new Date("2027-02-01T01:00:00Z"));
  assert.equal(feb.statements, 1);
  assert.equal(feb.late_fees, 1);
  const expectedInterest = Math.floor((15_000 * 1899) / 10000 / 12);
  assert.equal(feb.interest_cents, expectedInterest);
  const afterFeb = await bank.memberProfile(db, alice.member.id);
  assert.equal(afterFeb.member.credit_score, 575);
  listed = await credit.listCredit(db, alice.member.id);
  assert.equal(listed.statements[0].statement_balance_cents, 15_000 + 1_500 + expectedInterest);
  assert.equal(listed.statements[1].status, "carried");

  const full = await credit.payCredit(db, { memberId: alice.member.id, creditAccountId: creditAccount.id, fromAccount: aliceChecking, amountCents: 15_000 + 1_500 + expectedInterest });
  assert.equal(full.credit.balance_cents, 0);
  assert.ok(full.from_entry_id);
  const mar = await runCreditStatements(db, new Date("2027-03-01T01:00:00Z"));
  assert.equal(mar.statements, 0);
  assert.equal(mar.score_changes, 1);
  const afterMar = await bank.memberProfile(db, alice.member.id);
  assert.equal(afterMar.member.credit_score, 585);

  await assert.rejects(
    () => credit.payCredit(db, { memberId: alice.member.id, creditAccountId: creditAccount.id, fromAccount: aliceChecking, amountCents: 100 }),
    (e: { code?: string }) => e.code === "overpayment",
  );
  assert.equal((await verifyLedger(db)).ok, true);
  assert.equal((await auditBalances(db)).ok, true);
  await db.close();
});

test("credit applications, Credit Plus, cash advance, monthly fee and card replacement", async () => {
  const { db, staff, alice, bob, acct } = await setup();
  const aliceChecking = acct(alice, "checking");
  const bobChecking = acct(bob, "checking");
  await bank.staffIssue(db, { staffId: staff.id, accountId: aliceChecking, amountCents: 300_000, reason: "Seed funds" });
  await assert.rejects(() => credit.applyCredit(db, { memberId: alice.member.id, product: "credit_plus", requestedLimitCents: 100_000 }), (e: { code?: string }) => e.code === "not_eligible");
  await assert.rejects(() => credit.applyCredit(db, { memberId: alice.member.id, product: "credit", requestedLimitCents: 600_000 }), (e: { code?: string }) => e.code === "invalid");
  await bank.setMemberTier(db, { memberId: alice.member.id, tierId: "freedom_plus" });

  const app1 = await credit.applyCredit(db, { memberId: alice.member.id, product: "credit_plus", requestedLimitCents: 100_000 });
  assert.equal(app1.status, "pending");
  await assert.rejects(() => credit.applyCredit(db, { memberId: alice.member.id, product: "credit_plus", requestedLimitCents: 50_000 }), (e: { code?: string }) => e.code === "application_pending");
  const offered = await credit.decideCreditApplication(db, { id: app1.id, action: "approve", limitCents: 60_000, staffId: staff.id, statementDay: 1 });
  assert.equal(offered.status, "offered");
  assert.equal((await credit.listCredit(db, alice.member.id)).accounts.length, 0);
  const accepted = await credit.acceptCreditOffer(db, { memberId: alice.member.id, id: app1.id, statementDay: 1 });
  assert.equal(accepted.credit.product, "credit_plus");
  assert.equal(accepted.credit.credit_limit_cents, 60_000);
  assert.equal(accepted.credit.apr_bps, 1899);
  const card = await cards.issueCreditCard(db, testConfig, { memberId: alice.member.id, creditAccountId: accepted.credit.id, pin: "4321" });
  assert.equal(card.kind, "credit_plus");
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 298_500);

  const disk = await cards.issueCardDisk(db, testConfig, { memberId: alice.member.id, cardId: card.id });
  assert.equal(disk.color, "gold");
  assert.ok(disk.card_key.startsWith("euc_card_"));
  await assert.rejects(() => cards.cardSignin(db, testConfig, { card_key: disk.card_key, pin: "4321" }, 3600), (e: { code?: string }) => e.code === "not_a_debit_card");

  const adv = await credit.cashAdvance(db, testConfig, { cardKey: disk.card_key, pin: "4321", amountCents: 20_000, idempotencyKey: "advance-0001" });
  assert.equal(adv.replayed, false);
  assert.equal(adv.fee_cents, 1_000);
  assert.equal(adv.credit!.balance_cents, 21_000);
  assert.equal(adv.notes.length, 2);
  assert.equal(adv.notes[0].denomination_cents, 10_000);
  const replay = await credit.cashAdvance(db, testConfig, { cardKey: disk.card_key, pin: "4321", amountCents: 20_000, idempotencyKey: "advance-0001" });
  assert.equal(replay.replayed, true);
  assert.equal(replay.tx_id, adv.tx_id);
  assert.equal(replay.notes.length, 2);
  assert.equal(replay.credit!.balance_cents, 21_000);
  const redeemed = await notes.redeemNote(db, testConfig, { memberId: bob.member.id, serial: adv.notes[0].serial, code: adv.notes[0].code });
  assert.equal(redeemed.amount_cents, 10_000);
  assert.equal((await bank.memberProfile(db, bob.member.id)).accounts.find((a) => a.id === bobChecking)!.balance_cents, 10_000);
  await assert.rejects(() => credit.cashAdvance(db, testConfig, { cardKey: disk.card_key, pin: "4321", amountCents: 150 }), (e: { code?: string }) => e.code === "invalid");
  await assert.rejects(() => credit.cashAdvance(db, testConfig, { cardKey: disk.card_key, pin: "4321", amountCents: 1_000_000 }), (e: { code?: string }) => e.code === "invalid" || e.code === "credit_limit");
  const debitCard = await cards.issueDebitCard(db, testConfig, { memberId: bob.member.id, accountId: bobChecking, pin: "1234" });
  const bobDisk = await cards.issueCardDisk(db, testConfig, { memberId: bob.member.id, cardId: debitCard.id });
  await assert.rejects(() => credit.cashAdvance(db, testConfig, { cardKey: bobDisk.card_key, pin: "1234", amountCents: 1_000 }), (e: { code?: string }) => e.code === "not_a_credit_card");

  const replaced = await cards.replaceCard(db, testConfig, { memberId: alice.member.id, cardId: card.id, pin: "1111" });
  assert.equal(replaced.kind, "credit_plus");
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 298_500);
  await assert.rejects(() => credit.cashAdvance(db, testConfig, { cardKey: disk.card_key, pin: "1111", amountCents: 2_000 }), (e: { code?: string }) => e.code === "invalid_credentials");

  const app2 = await credit.applyCredit(db, { memberId: alice.member.id, product: "credit", requestedLimitCents: 20_000 });
  const declined = await credit.decideCreditApplication(db, { id: app2.id, action: "decline", note: "Not now", staffId: staff.id });
  assert.equal(declined.status, "declined");
  const app3 = await credit.applyCredit(db, { memberId: alice.member.id, product: "credit", requestedLimitCents: 20_000 });
  const withdrawn = await credit.withdrawCreditApplication(db, { memberId: alice.member.id, id: app3.id });
  assert.equal(withdrawn.status, "withdrawn");

  const { runCreditPlusFees } = await import("../src/jobs.js");
  const fees = await runCreditPlusFees(db, new Date("2027-02-01T01:00:00Z"));
  assert.equal(fees.charged, 1);
  assert.equal(fees.total_cents, 2_999);
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 295_501);
  const feesAgain = await runCreditPlusFees(db, new Date("2027-02-01T05:00:00Z"));
  assert.equal(feesAgain.charged, 0);
  assert.equal((await verifyLedger(db)).ok, true);
  assert.equal((await auditBalances(db)).ok, true);
  await db.close();
});

test("emerald notes and cheques", async () => {
  const { db, staff, alice, bob, carol, acct } = await setup();
  const aliceChecking = acct(alice, "checking");
  const bobChecking = acct(bob, "checking");
  await bank.staffIssue(db, { staffId: staff.id, accountId: aliceChecking, amountCents: 100_000, reason: "Seed funds" });

  const issued = await notes.issueNote(db, testConfig, { memberId: alice.member.id, denominationCents: 5_000 });
  assert.match(issued.note.serial, /^EN-[0-9A-F]{12}$/);
  assert.match(issued.note.code, /^[0-9A-F]{12}$/);
  assert.equal(issued.note.denomination, "$50.00");
  assert.equal(issued.account.balance_cents, 95_000);
  await assert.rejects(() => notes.issueNote(db, testConfig, { memberId: alice.member.id, denominationCents: 1234 }), (e: { code?: string }) => e.code === "invalid");
  await assert.rejects(() => notes.redeemNote(db, testConfig, { memberId: bob.member.id, serial: issued.note.serial, code: "000000000000" }), (e: { code?: string }) => e.code === "note_forged");
  const redeemed = await notes.redeemNote(db, testConfig, { memberId: bob.member.id, serial: issued.note.serial, code: issued.note.code });
  assert.equal(redeemed.amount_cents, 5_000);
  assert.equal(redeemed.account.balance_cents, 5_000);
  await assert.rejects(() => notes.redeemNote(db, testConfig, { memberId: bob.member.id, serial: issued.note.serial, code: issued.note.code }), (e: { code?: string }) => e.code === "note_spent");
  const noteRows = await notes.listNotes(db, "redeemed", 10);
  assert.equal(noteRows.length, 1);
  assert.equal(noteRows[0].holder, "alice");

  const cheque = await cheques.issueCheque(db, testConfig, { memberId: alice.member.id, payeeHandle: "bob", amountCents: 12_000, memo: "Repair work" });
  assert.match(cheque.cheque.id, /^CQ-[0-9A-F]{8}$/);
  assert.equal(cheque.cheque.kind, "certified");
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 83_000);
  await assert.rejects(() => cheques.depositCheque(db, { memberId: carol.member.id, chequeId: cheque.cheque.id }), (e: { code?: string }) => e.code === "forbidden");
  const deposited = await cheques.depositCheque(db, { memberId: bob.member.id, chequeId: cheque.cheque.id });
  assert.equal(deposited.amount_cents, 12_000);
  assert.equal(deposited.account.balance_cents, 17_000);
  assert.equal((await bank.memberProfile(db, alice.member.id)).accounts.find((a) => a.id === aliceChecking)!.balance_cents, 83_000);
  await assert.rejects(() => cheques.depositCheque(db, { memberId: bob.member.id, chequeId: cheque.cheque.id }), (e: { code?: string }) => e.code === "cheque_spent");

  const toCancel = await cheques.issueCheque(db, testConfig, { memberId: alice.member.id, payeeHandle: "bob", amountCents: 1_000 });
  await assert.rejects(() => cheques.cancelCheque(db, { memberId: bob.member.id, chequeId: toCancel.cheque.id }), (e: { code?: string }) => e.code === "forbidden");
  await cheques.cancelCheque(db, { memberId: alice.member.id, chequeId: toCancel.cheque.id });
  await assert.rejects(() => cheques.depositCheque(db, { memberId: bob.member.id, chequeId: toCancel.cheque.id }), (e: { code?: string }) => e.code === "cheque_spent");

  await assert.rejects(
    () => cheques.issueCheque(db, testConfig, { memberId: carol.member.id, accountId: acct(carol, "checking"), payeeHandle: "bob", amountCents: 500 }),
    (e: { code?: string }) => e.code === "insufficient_funds",
  );
  const badCheque = await cheques.issueCheque(db, testConfig, { memberId: carol.member.id, accountId: acct(carol, "checking"), amountCents: 500, kind: "personal" });
  assert.equal(badCheque.cheque.kind, "personal");
  assert.equal(badCheque.cheque.payee_handle, null);
  await assert.rejects(() => cheques.depositCheque(db, { memberId: bob.member.id, chequeId: badCheque.cheque.id }), (e: { code?: string }) => e.code === "insufficient_funds");
  const lists = await cheques.listCheques(db, bob.member.id);
  assert.ok(lists.received.length >= 3);
  assert.ok(lists.issued.length === 0);
  assert.equal((await verifyLedger(db)).ok, true);
  assert.equal((await auditBalances(db)).ok, true);
  await db.close();
});

test("monthly statements, CSV export and recurring payments", async () => {
  const { db, staff, alice, bob, acct } = await setup();
  const aliceChecking = acct(alice, "checking");
  const bobChecking = acct(bob, "checking");
  await bank.staffIssue(db, { staffId: staff.id, accountId: aliceChecking, amountCents: 100_000, reason: "Seed funds" });
  await bank.transfer(db, { memberId: alice.member.id, fromAccount: aliceChecking, toHandle: "bob", amountCents: 20_000, memo: "Rent, month one", now: new Date("2026-12-10T12:00:00Z") });

  const summary = await statements.runMonthlyStatements(db, new Date("2027-01-01T01:00:00Z"));
  assert.equal(summary.period, "2026-12");
  assert.ok(summary.created >= 2);
  const bobStatements = await statements.accountStatements(db, bobChecking, bob.member.id);
  assert.equal(bobStatements.statements.length, 1);
  const statement = bobStatements.statements[0];
  assert.equal(statement.closing_cents, 20_000);
  assert.equal(statement.opening_cents, 0);
  const detail = await statements.getStatement(db, statement.id, bob.member.id);
  assert.equal(detail.entries.length, 1);
  assert.equal(detail.entries[0].amount_cents, 20_000);
  assert.equal(detail.entries[0].balance_after_cents, 20_000);
  const csv = await statements.statementCsv(db, statement.id, bob.member.id);
  const lines = csv.csv.trim().split("\n");
  assert.equal(lines[0], "date,tx_id,kind,memo,amount,balance_after");
  assert.ok(lines[1].includes("transfer") && lines[1].includes('"Rent, month one"') && lines[1].includes("200.00"));
  assert.match(csv.filename, /^euc-statement-2026-12-ACC-\d{6}\.csv$/);
  await assert.rejects(() => statements.getStatement(db, statement.id, alice.member.id), (e: { code?: string }) => e.code === "forbidden");
  const pdf = await statements.statementPdf(db, statement.id, bob.member.id);
  assert.equal(pdf.pdf.subarray(0, 5).toString(), "%PDF-");
  assert.match(pdf.filename, /^euc-statement-2026-12-ACC-\d{6}\.pdf$/);
  await assert.rejects(() => statements.statementPdf(db, statement.id, alice.member.id), (e: { code?: string }) => e.code === "forbidden");
  const receipt = await statements.receiptPdf(db, detail.entries[0].id, bob.member.id);
  assert.equal(receipt.pdf.subarray(0, 5).toString(), "%PDF-");
  assert.match(receipt.filename, /^euc-receipt-LTX-[0-9A-F]+\.pdf$/);
  assert.ok(receipt.pdf.toString("latin1").includes("Receipt") || receipt.pdf.length > 500);
  await assert.rejects(() => statements.receiptPdf(db, detail.entries[0].id, alice.member.id), (e: { code?: string }) => e.code === "forbidden");
  const generatedAgain = await statements.runMonthlyStatements(db, new Date("2027-01-02T01:00:00Z"));
  assert.equal(generatedAgain.created, 0);

  const created = await recurring.createRecurring(db, { memberId: alice.member.id, fromAccount: aliceChecking, toHandle: "bob", amountCents: 1_000, intervalSec: 3600, remaining: 2, memo: "Weekly help", now: new Date("2027-01-01T00:00:00Z") });
  assert.equal(created.remaining, 2);
  const firstRun = await recurring.runRecurring(db, new Date("2027-01-01T01:00:00Z"));
  assert.equal(firstRun.paid, 1);
  assert.equal((await bank.memberProfile(db, bob.member.id)).accounts.find((a) => a.id === bobChecking)!.balance_cents, 21_000);
  const secondRun = await recurring.runRecurring(db, new Date("2027-01-01T02:00:00Z"));
  assert.equal(secondRun.paid, 1);
  const thirdRun = await recurring.runRecurring(db, new Date("2027-01-01T05:00:00Z"));
  assert.equal(thirdRun.processed, 0);
  assert.equal((await recurring.listRecurring(db, alice.member.id)).length, 0);
  assert.equal((await bank.memberProfile(db, bob.member.id)).accounts.find((a) => a.id === bobChecking)!.balance_cents, 22_000);
  await assert.rejects(() => recurring.createRecurring(db, { memberId: alice.member.id, fromAccount: aliceChecking, toHandle: "bob", amountCents: 100, intervalSec: 60, remaining: 1 }), (e: { code?: string }) => e.code === "invalid");
  assert.equal((await verifyLedger(db)).ok, true);
  await db.close();
});

test("corporations: officers, treasury, company cards, invoices and payroll", async () => {
  const { db, staff, alice, bob, carol, acct } = await setup();
  const aliceChecking = acct(alice, "checking");
  const bobChecking = acct(bob, "checking");
  const carolChecking = acct(carol, "checking");
  await bank.staffIssue(db, { staffId: staff.id, accountId: aliceChecking, amountCents: 50_000, reason: "Seed funds" });
  await bank.staffIssue(db, { staffId: staff.id, accountId: bobChecking, amountCents: 50_000, reason: "Seed funds" });

  const corp = await corps.createCorporation(db, { memberId: alice.member.id, name: "Emerald Mining Guild", industry: "Mining" });
  assert.match(corp.registration, /^REG-[0-9A-F]{8}$/);
  assert.equal(corp.tier_id, "business");
  assert.equal(corp.officers.length, 1);
  assert.equal(corp.officers[0].role, "director");
  const treasuryId = corp.treasury.id;
  await bank.staffIssue(db, { staffId: staff.id, accountId: treasuryId, amountCents: 100_000, reason: "Capital" });

  await assert.rejects(() => corps.addOfficer(db, { actorMemberId: bob.member.id, corpId: corp.id, handle: "carol", role: "employee" }), (e: { code?: string }) => e.code === "forbidden");
  const withBob = await corps.addOfficer(db, { actorMemberId: alice.member.id, corpId: corp.id, handle: "bob", role: "treasurer", title: "Money" });
  assert.equal(withBob.officers.length, 2);
  await corps.addOfficer(db, { actorMemberId: alice.member.id, corpId: corp.id, handle: "carol", role: "employee" });
  const mine = await corps.listMyCorporations(db, bob.member.id);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].role, "treasurer");

  const transfer = await corps.corpTransfer(db, { actorMemberId: bob.member.id, corpId: corp.id, toHandle: "carol", amountCents: 5_000, memo: "Advance" });
  assert.equal(transfer.from.balance_cents, 95_000);
  assert.equal(transfer.to.balance_cents, 5_000);
  await assert.rejects(() => corps.corpTransfer(db, { actorMemberId: carol.member.id, corpId: corp.id, toHandle: "bob", amountCents: 100 }), (e: { code?: string }) => e.code === "forbidden");

  const corpCard = await corps.issueCorpCard(db, testConfig, { actorMemberId: alice.member.id, corpId: corp.id, handle: "bob", pin: "1111", label: "Field card", dailyLimitCents: 3_000 });
  assert.equal(corpCard.corporation_id, corp.id);
  assert.equal(corpCard.account_id, treasuryId);
  const spend = await cards.cardPayByMember(db, testConfig, { memberId: bob.member.id, cardId: corpCard.id, pin: "1111", toHandle: "alice", amountCents: 2_000, memo: "Supplies" });
  assert.equal(spend.amount_cents, 2_000);
  assert.equal((await corps.corpDetail(db, corp.id)).treasury.balance_cents, 93_000);
  await assert.rejects(() => cards.cardPayByMember(db, testConfig, { memberId: bob.member.id, cardId: corpCard.id, pin: "1111", toHandle: "alice", amountCents: 2_000 }), (e: { code?: string }) => e.code === "card_limit");

  const invoice = await corps.createInvoice(db, { actorMemberId: alice.member.id, corpId: corp.id, customerHandle: "bob", amountCents: 15_000, memo: "Ore delivery" });
  assert.equal(invoice.number, "INV-0001");
  const myInvoices = await corps.listMyInvoices(db, bob.member.id);
  assert.equal(myInvoices.length, 1);
  await assert.rejects(() => corps.payInvoice(db, { memberId: carol.member.id, invoiceId: invoice.id, fromAccount: carolChecking }), (e: { code?: string }) => e.code === "forbidden");
  const paidInvoice = await corps.payInvoice(db, { memberId: bob.member.id, invoiceId: invoice.id, fromAccount: bobChecking, idempotencyKey: "invoice-key-0001" });
  assert.equal(paidInvoice.invoice.status, "paid");
  assert.equal(paidInvoice.from!.balance_cents, 35_000);
  assert.equal((await corps.corpDetail(db, corp.id)).treasury.balance_cents, 108_000);
  const replayInvoice = await corps.payInvoice(db, { memberId: bob.member.id, invoiceId: invoice.id, fromAccount: bobChecking, idempotencyKey: "invoice-key-0001" });
  assert.equal(replayInvoice.replayed, true);
  await assert.rejects(() => corps.payInvoice(db, { memberId: bob.member.id, invoiceId: invoice.id, fromAccount: bobChecking }), (e: { code?: string }) => e.code === "invoice_closed");
  const invoice2 = await corps.createInvoice(db, { actorMemberId: alice.member.id, corpId: corp.id, customerHandle: "bob", amountCents: 500 });
  await corps.voidInvoice(db, { actorMemberId: bob.member.id, corpId: corp.id, invoiceId: invoice2.id });
  await assert.rejects(() => corps.payInvoice(db, { memberId: bob.member.id, invoiceId: invoice2.id, fromAccount: bobChecking }), (e: { code?: string }) => e.code === "invoice_closed");

  const payroll = await corps.runPayroll(db, { actorMemberId: alice.member.id, corpId: corp.id, items: [{ handle: "bob", amount_cents: 3_000 }, { handle: "carol", amount_cents: 2_000, memo: "Bonus" }], idempotencyKey: "payroll-key-0001" });
  assert.equal(payroll.total_cents, 5_000);
  assert.equal(payroll.count, 2);
  assert.equal((await bank.memberProfile(db, bob.member.id)).accounts.find((a) => a.id === bobChecking)!.balance_cents, 38_000);
  assert.equal((await bank.memberProfile(db, carol.member.id)).accounts.find((a) => a.id === carolChecking)!.balance_cents, 7_000);
  const replayPayroll = await corps.runPayroll(db, { actorMemberId: alice.member.id, corpId: corp.id, items: [{ handle: "bob", amount_cents: 3_000 }, { handle: "carol", amount_cents: 2_000, memo: "Bonus" }], idempotencyKey: "payroll-key-0001" });
  assert.equal(replayPayroll.replayed, true);
  assert.equal((await bank.memberProfile(db, bob.member.id)).accounts.find((a) => a.id === bobChecking)!.balance_cents, 38_000);
  await assert.rejects(() => corps.runPayroll(db, { actorMemberId: carol.member.id, corpId: corp.id, items: [{ handle: "bob", amount_cents: 100 }] }), (e: { code?: string }) => e.code === "forbidden");
  assert.equal((await corps.corpDetail(db, corp.id)).treasury.balance_cents, 103_000);

  assert.equal((await verifyLedger(db)).ok, true);
  assert.equal((await auditBalances(db)).ok, true);
  await db.close();
});
