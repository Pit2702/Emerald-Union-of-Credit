import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, addStaff, testConfig } from "./helper.js";
import { buildApp } from "../src/app.js";
import { totpCode } from "../src/crypto.js";
import {
  applyBusinessLoan,
  runLoanDaily,
  staffPauseLoan,
  businessAprBps,
  totalBusinessDebtLimitCents,
  businessAutoApprovalLimitCents,
} from "../src/loans.js";

test("v12.8.0 business loan pricing", () => {
  assert.equal(businessAprBps(800, "basic", 500_000, 12), 799);
  assert.equal(businessAprBps(780, "century", 3_000_000, 60), 624);
  assert.equal(businessAprBps(700, "basic", 100_000, 12), 999);
  assert.equal(businessAprBps(600, "basic", 500_000, 18), 1174);
  assert.equal(businessAprBps(500, "basic", 100_000, 60), 1524);
  assert.equal(totalBusinessDebtLimitCents(800), 5_000_000);
  assert.equal(totalBusinessDebtLimitCents(750), 4_000_000);
  assert.equal(totalBusinessDebtLimitCents(700), 3_000_000);
  assert.equal(totalBusinessDebtLimitCents(650), 2_000_000);
  assert.equal(totalBusinessDebtLimitCents(620), 1_000_000);
  assert.equal(totalBusinessDebtLimitCents(560), 500_000);
  assert.equal(totalBusinessDebtLimitCents(520), 300_000);
  assert.equal(totalBusinessDebtLimitCents(500), 0);
  assert.equal(businessAutoApprovalLimitCents(620), 1_000_000);
  assert.equal(businessAutoApprovalLimitCents(619), 0);
});

test("v12.8.0 business loans end to end", async () => {
  const db = await freshDb();
  const app = buildApp({ db, config: testConfig });
  const manager = await addStaff(db, "mgrcorp", "manager");
  const teller = await addStaff(db, "telcorp", "teller");
  const mgrToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "mgrcorp", password: manager.password, totp: totpCode(manager.secret) } })).json().session;
  const telToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "telcorp", password: teller.password, totp: totpCode(teller.secret) } })).json().session;
  const mgr = { authorization: `Bearer ${mgrToken}` };
  const tel = { authorization: `Bearer ${telToken}` };

  const regA = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "alice", password: "alice-password-1" } })).json();
  const regB = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "bob", password: "bob-password-1" } })).json();
  const regC = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "carol", password: "carol-password-1" } })).json();
  const alice = { authorization: `Bearer ${regA.session}` };
  const bob = { authorization: `Bearer ${regB.session}` };
  const carol = { authorization: `Bearer ${regC.session}` };
  const aliceChecking = regA.accounts[0];
  assert.equal((await app.inject({ method: "POST", url: "/v1/staff/issue", headers: tel, payload: { account_id: aliceChecking.id, amount_cents: 5_000_000, reason: "Seed" } })).statusCode, 200);

  const corp = (await app.inject({ method: "POST", url: "/v1/corporations", headers: alice, payload: { name: "Acme Builders", sector: "construction" } })).json().corporation;
  assert.equal((await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/officers`, headers: alice, payload: { handle: "bob", role: "treasurer" } })).statusCode, 200);
  const treasuryId = corp.treasury.id;
  const treasuryBalance = async () => Number((await db.query<{ balance_cents: string }>("SELECT balance_cents FROM accounts WHERE id = $1", [treasuryId])).rows[0].balance_cents);
  const fund = await app.inject({ method: "POST", url: "/v1/transfers", headers: alice, payload: { from_account: aliceChecking.id, to_account: treasuryId, amount_cents: 1_000_000, idempotency_key: "biz-fund-0001" } });
  assert.equal(fund.statusCode, 200, fund.body);
  await db.query("UPDATE members SET credit_score = 700 WHERE id = $1", [regA.member.id]);

  const overview = (await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}/loans`, headers: alice })).json();
  assert.equal(overview.summary.debt_limit_cents, 3_000_000);
  assert.equal(overview.summary.auto_approval_limit_cents, 1_000_000);
  assert.equal(overview.summary.max_active_loans, 5);
  assert.equal(overview.options.grace_days, 14);
  assert.equal(overview.options.late_fee_min_cents, 1000);
  assert.equal(overview.options.late_fee_percent, 1);
  assert.equal(overview.corporation.flagged, false);
  assert.equal((await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}/loans`, headers: carol })).statusCode, 403);

  const noApply = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/apply`, headers: carol, payload: { amount_cents: 500_000, term_months: 12, purpose: "Tools", payout_method: "treasury" } });
  assert.equal(noApply.statusCode, 403);

  const quote = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/quote`, headers: alice, payload: { amount_cents: 500_000, term_months: 12 } });
  assert.equal(quote.statusCode, 200, quote.body);
  assert.equal(quote.json().apr_bps, 899);
  assert.equal(quote.json().monthly_payment_cents > 0, true);
  const smallQuote = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/quote`, headers: alice, payload: { amount_cents: 100_000, term_months: 12 } });
  assert.equal(smallQuote.json().apr_bps, 999);
  const longQuote = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/quote`, headers: alice, payload: { amount_cents: 500_000, term_months: 24 } });
  assert.equal(longQuote.json().apr_bps, 949);

  const beforeAuto = await treasuryBalance();
  const applied = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/apply`, headers: alice, payload: { amount_cents: 500_000, term_months: 12, purpose: "Equipment", payout_method: "treasury" } });
  assert.equal(applied.statusCode, 201, applied.body);
  assert.equal(applied.json().decision, "approved");
  assert.equal(applied.json().loan.status, "active");
  assert.equal(applied.json().loan.product, "business");
  assert.equal(applied.json().loan.corporation_name, "Acme Builders");
  assert.equal(applied.json().loan.apr_bps, 899);
  assert.equal(applied.json().loan.payout_method, "treasury");
  assert.equal(applied.json().loan.schedule.length, 12);
  assert.equal(await treasuryBalance(), beforeAuto + 500_000);
  const loanId = applied.json().loan.id;

  const partial = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/${loanId}/payments`, headers: alice, payload: { amount_cents: 10_000, idempotency_key: "bizpay-part-0001" } });
  assert.equal(partial.statusCode, 200, partial.body);
  assert.equal(partial.json().principal_cents, 10_000);
  assert.equal(partial.json().loan.balance_cents, 490_000);
  const listBeforePayoff = (await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}/loans`, headers: alice })).json();
  const payoffLoan = listBeforePayoff.loans.find((l: { id: string }) => l.id === loanId);
  assert.equal(payoffLoan.early_payoff_fee_cents, 0);
  const payoff = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/${loanId}/payments`, headers: alice, payload: { amount_cents: payoffLoan.payoff_cents, idempotency_key: "bizpay-payoff-0001" } });
  assert.equal(payoff.statusCode, 200, payoff.body);
  assert.equal(payoff.json().payoff, true);
  assert.equal(payoff.json().loan.status, "paid");
  assert.equal(payoff.json().early_fee_cents, 0);
  const scoreAfterPayoff = (await app.inject({ method: "GET", url: "/v1/me", headers: alice })).json().member.credit_score;
  assert.equal(scoreAfterPayoff, 700);

  const chequeLoan = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/apply`, headers: alice, payload: { amount_cents: 200_000, term_months: 6, purpose: "Stock", payout_method: "cheque" } });
  assert.equal(chequeLoan.statusCode, 201, chequeLoan.body);
  assert.equal(chequeLoan.json().decision, "cheque_pending");
  const chequeLoanId = chequeLoan.json().loan.id;
  const pending = (await app.inject({ method: "GET", url: "/v1/loans/cheque-pending", headers: alice })).json();
  const waiting = pending.pending_cheques.find((c: { id: string }) => c.id === chequeLoanId);
  assert.equal(waiting.product, "business");
  assert.equal(waiting.corporation_name, "Acme Builders");
  const beforePrint = await treasuryBalance();
  const printed = await app.inject({ method: "POST", url: `/v1/loans/${chequeLoanId}/print-cheque`, headers: alice, payload: {} });
  assert.equal(printed.statusCode, 200, printed.body);
  assert.equal(printed.json().loan.status, "active");
  assert.equal(printed.json().cheque.payee_handle, null);
  assert.equal(printed.json().cheque.payee_corporation_id, corp.id);
  assert.equal(printed.json().cheque.payee_name, "Acme Builders");
  const chequeId = printed.json().cheque.id;
  const carolDeposit = await app.inject({ method: "POST", url: `/v1/cheques/${chequeId}/deposit`, headers: carol, payload: { account_id: treasuryId } });
  assert.equal(carolDeposit.statusCode, 403);
  const deposit = await app.inject({ method: "POST", url: `/v1/cheques/${chequeId}/deposit`, headers: bob, payload: { account_id: treasuryId } });
  assert.equal(deposit.statusCode, 200, deposit.body);
  assert.equal(await treasuryBalance(), beforePrint + 200_000);
  const staffPay = await app.inject({ method: "POST", url: `/v1/staff/loans/${chequeLoanId}/payments`, headers: tel, payload: { from_account: treasuryId, amount_cents: 10_000 } });
  assert.equal(staffPay.statusCode, 200, staffPay.body);
  assert.equal(staffPay.json().loan.balance_cents, 190_000);

  const review = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/apply`, headers: alice, payload: { amount_cents: 1_500_000, term_months: 24, purpose: "Expansion", payout_method: "treasury" } });
  assert.equal(review.statusCode, 201, review.body);
  assert.equal(review.json().decision, "review");
  const reviewId = review.json().loan.id;
  const staffList = (await app.inject({ method: "GET", url: "/v1/staff/loans?status=pending_review", headers: tel })).json();
  const staffRow = staffList.loans.find((l: { id: string }) => l.id === reviewId);
  assert.equal(staffRow.product, "business");
  assert.equal(staffRow.corporation_name, "Acme Builders");
  assert.equal(staffRow.applying_handle, "alice");
  const staffDetail = (await app.inject({ method: "GET", url: `/v1/staff/loans/${reviewId}`, headers: mgr })).json();
  assert.equal(staffDetail.credit_score, 700);
  assert.equal(staffDetail.loan.corporation_name, "Acme Builders");
  assert.equal(staffDetail.accounts.some((a: { id: string }) => a.id === treasuryId), true);
  const approvedLower = await app.inject({ method: "POST", url: `/v1/staff/loans/${reviewId}/decide`, headers: tel, payload: { action: "approve", amount_cents: 800_000, note: "Lowered amount" } });
  assert.equal(approvedLower.statusCode, 200, approvedLower.body);
  assert.equal(approvedLower.json().loan.status, "active");
  assert.equal(approvedLower.json().loan.principal_cents, 800_000);
  assert.equal(approvedLower.json().loan.apr_bps, 949);

  const review2 = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/apply`, headers: alice, payload: { amount_cents: 1_500_000, term_months: 24, purpose: "More space", payout_method: "treasury" } });
  const declined = await app.inject({ method: "POST", url: `/v1/staff/loans/${review2.json().loan.id}/decide`, headers: tel, payload: { action: "decline", note: "Too much debt" } });
  assert.equal(declined.statusCode, 200, declined.body);
  assert.equal(declined.json().status, "declined");
  const noteRes = await app.inject({ method: "POST", url: `/v1/staff/loans/${reviewId}/note`, headers: tel, payload: { note: "Called director" } });
  assert.equal(noteRes.statusCode, 200);
  const plan = await app.inject({ method: "POST", url: `/v1/staff/loans/${reviewId}/payment-plan`, headers: tel, payload: { payment_cents: 25_000, note: "Reduced plan" } });
  assert.equal(plan.statusCode, 200, plan.body);
  assert.equal(plan.json().payment_cents, 25_000);

  await db.query("UPDATE members SET credit_score = 520 WHERE id = $1", [regB.member.id]);
  const bobOverview = (await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}/loans`, headers: bob })).json();
  assert.equal(bobOverview.summary.debt_limit_cents, 300_000);
  const overLimit = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/apply`, headers: bob, payload: { amount_cents: 500_000, term_months: 12, purpose: "Tools", payout_method: "treasury" } });
  assert.equal(overLimit.statusCode, 409);
  assert.equal(overLimit.json().code, "debt_limit");

  await db.query("UPDATE members SET credit_score = 700 WHERE id = $1", [regA.member.id]);
  for (let i = 0; i < 3; i++) {
    const extra = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/apply`, headers: alice, payload: { amount_cents: 100_000, term_months: 12, purpose: "Tools " + i, payout_method: "treasury" } });
    assert.equal(extra.statusCode, 201, extra.body);
    assert.equal(extra.json().decision, "approved");
  }
  const tooMany = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/loans/apply`, headers: alice, payload: { amount_cents: 100_000, term_months: 12, purpose: "One more", payout_method: "treasury" } });
  assert.equal(tooMany.statusCode, 409);
  assert.equal(tooMany.json().code, "loan_limit");

  const beforePause = (await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}/loans`, headers: alice })).json();
  const activeLoan = beforePause.loans.find((l: { id: string }) => l.id === reviewId);
  const pause = await app.inject({ method: "POST", url: `/v1/staff/loans/${reviewId}/pause`, headers: tel, payload: { months: 2, note: "Slow season" } });
  assert.equal(pause.statusCode, 200, pause.body);
  assert.equal(pause.json().pause_months, 2);
  assert.equal(pause.json().paused_months_this_year, 2);
  assert.equal(pause.json().next_due_date > activeLoan.next_due_date, true);
  const pauseAgain = await app.inject({ method: "POST", url: `/v1/staff/loans/${reviewId}/pause`, headers: tel, payload: { months: 1 } });
  assert.equal(pauseAgain.statusCode, 409);
  assert.equal(pauseAgain.json().code, "pause_limit");
  const nextYear = await staffPauseLoan(db, { id: reviewId, months: 1, note: "New year", staffId: manager.id, now: new Date("2027-01-05T12:00:00.000Z") });
  assert.equal(nextYear.paused_months_this_year, 1);
  assert.equal(nextYear.pause_year, 2027);

  const regD = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "dave", password: "dave-password-1" } })).json();
  const regE = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "erin", password: "erin-password-1" } })).json();
  const dave = { authorization: `Bearer ${regD.session}` };
  const erin = { authorization: `Bearer ${regE.session}` };
  await db.query("UPDATE members SET credit_score = 650 WHERE id = $1", [regD.member.id]);
  const desert = (await app.inject({ method: "POST", url: "/v1/corporations", headers: dave, payload: { name: "Desert Traders", sector: "retail" } })).json().corporation;
  assert.equal((await app.inject({ method: "POST", url: `/v1/corporations/${desert.id}/officers`, headers: dave, payload: { handle: "erin", role: "treasurer" } })).statusCode, 200);
  assert.equal((await app.inject({ method: "POST", url: "/v1/staff/issue", headers: tel, payload: { account_id: regD.accounts[0].id, amount_cents: 200_000, reason: "Seed" } })).statusCode, 200);
  const toTreasury = await app.inject({ method: "POST", url: "/v1/transfers", headers: dave, payload: { from_account: regD.accounts[0].id, to_account: desert.treasury.id, amount_cents: 100_000, idempotency_key: "desert-fund-0001" } });
  assert.equal(toTreasury.statusCode, 200, toTreasury.body);
  const scheduled = await applyBusinessLoan(db, { memberId: regD.member.id, corpId: desert.id, amountCents: 100_000, termMonths: 3, purpose: "Stock", payoutMethod: "treasury", now: new Date("2026-01-10T12:00:00.000Z") });
  assert.equal(scheduled.loan.status, "active");
  const desertTreasury = desert.treasury.id;
  const drain = await app.inject({ method: "POST", url: `/v1/corporations/${desert.id}/transfers`, headers: dave, payload: { from_account: desertTreasury, to_account: regD.accounts[0].id, amount_cents: 200_000, idempotency_key: "desert-drain-0001" } });
  assert.equal(drain.statusCode, 200, drain.body);

  const graceTry = await runLoanDaily(db, new Date("2026-02-11T12:00:00.000Z"));
  assert.equal(graceTry.missed, 0);
  const missed1 = await runLoanDaily(db, new Date("2026-02-25T12:00:00.000Z"));
  assert.equal(missed1.missed, 1);
  assert.equal(missed1.defaulted, 0);
  const afterMiss = (await app.inject({ method: "GET", url: `/v1/corporations/${desert.id}/loans`, headers: dave })).json().loans[0];
  assert.equal(afterMiss.missed_payments, 1);
  assert.equal(afterMiss.fees_cents, 1000);
  assert.equal(afterMiss.status, "active");
  const scoreMiss = (await app.inject({ method: "GET", url: "/v1/me", headers: dave })).json().member.credit_score;
  assert.equal(scoreMiss, 650);
  const secondDue = await runLoanDaily(db, new Date("2026-03-10T12:00:00.000Z"));
  assert.equal(secondDue.missed, 0);
  const missed2 = await runLoanDaily(db, new Date("2026-03-25T12:00:00.000Z"));
  assert.equal(missed2.missed, 1);
  assert.equal(missed2.defaulted, 1);
  const defaultLoan = (await app.inject({ method: "GET", url: `/v1/corporations/${desert.id}/loans`, headers: dave })).json();
  assert.equal(defaultLoan.loans[0].status, "defaulted");
  assert.equal(defaultLoan.loans[0].missed_payments, 2);
  assert.equal(defaultLoan.corporation.flagged, true);
  assert.equal(defaultLoan.corporation.treasury.status, "frozen");
  const daveChecking = await db.query<{ status: string }>("SELECT status FROM accounts WHERE id = $1", [regD.accounts[0].id]);
  assert.equal(daveChecking.rows[0].status, "open");
  const daveNotifs = (await app.inject({ method: "GET", url: "/v1/notifications", headers: dave })).json();
  assert.ok(daveNotifs.notifications.some((n: { kind: string; body: string }) => n.kind === "loan_default" && n.body.includes("Treasury Account")));
  const erinNotifs = (await app.inject({ method: "GET", url: "/v1/notifications", headers: erin })).json();
  assert.ok(erinNotifs.notifications.some((n: { kind: string }) => n.kind === "loan_default"));
  const net = (await app.inject({ method: "GET", url: "/v1/staff/network", headers: mgr })).json();
  assert.ok(net.alerts.some((a: { kind: string; title: string; body: string }) => a.kind === "loan_default" && a.title === "Business loan default" && a.body.includes(scheduled.loan.id)));
  const flaggedApply = await app.inject({ method: "POST", url: `/v1/corporations/${desert.id}/loans/apply`, headers: dave, payload: { amount_cents: 100_000, term_months: 12, purpose: "More stock", payout_method: "treasury" } });
  assert.equal(flaggedApply.statusCode, 409);
  assert.equal(flaggedApply.json().code, "corp_flagged");
  const cleared = await app.inject({ method: "POST", url: `/v1/staff/loans/${scheduled.loan.id}/clear-default`, headers: tel, payload: { note: "Plan agreed" } });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(cleared.json().loan.status, "active");
  assert.equal(cleared.json().loan.missed_payments, 0);
  const afterClear = (await app.inject({ method: "GET", url: `/v1/corporations/${desert.id}/loans`, headers: dave })).json();
  assert.equal(afterClear.corporation.flagged, false);
  assert.equal(afterClear.corporation.treasury.status, "open");

  const removeSoloDirector = await app.inject({ method: "DELETE", url: `/v1/corporations/${desert.id}/officers/${regD.member.id}`, headers: dave });
  assert.equal(removeSoloDirector.statusCode, 409);
  assert.equal(removeSoloDirector.json().code, "last_director");
  const removeByTreasurer = await app.inject({ method: "DELETE", url: `/v1/corporations/${desert.id}/officers/${regD.member.id}`, headers: erin });
  assert.equal(removeByTreasurer.statusCode, 403);

  const audit = (await app.inject({ method: "GET", url: "/v1/staff/audit", headers: mgr })).json();
  assert.equal(audit.ok, true, JSON.stringify(audit));
  assert.equal(audit.ledger.ok, true);
  assert.equal(audit.balances.ok, true);
});
