import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, addStaff, testConfig } from "./helper.js";
import { buildApp } from "../src/app.js";
import { totpCode } from "../src/crypto.js";
import { CASH_LINE_CENTURY_MAX_CENTS, BUSINESS_CREDIT_MAX_CENTS, BUSINESS_CASHLINE_MAX_CENTS, cashLineCap } from "../src/credit.js";
import { performCardPayment } from "../src/cards.js";

test("v12.10.0 credit card caps, business cards, override, statements, quotes and plans", async () => {
  assert.equal(CASH_LINE_CENTURY_MAX_CENTS, 10_000_000);
  assert.equal(BUSINESS_CREDIT_MAX_CENTS, 2_500_000);
  assert.equal(BUSINESS_CASHLINE_MAX_CENTS, 10_000_000);
  assert.equal(cashLineCap("century", 5_000_000), 10_000_000);
  assert.equal(cashLineCap("freedom_plus", 5_000_000), 5_000_000);
  assert.equal(cashLineCap("freedom", 5_000_000), 5_000_000);

  const db = await freshDb();
  const app = buildApp({ db, config: testConfig });
  const manager = await addStaff(db, "mgr129", "manager");
  const teller = await addStaff(db, "tel129", "teller");
  const mgrToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "mgr129", password: manager.password, totp: totpCode(manager.secret) } })).json().session;
  const telToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "tel129", password: teller.password, totp: totpCode(teller.secret) } })).json().session;
  const mgr = { authorization: `Bearer ${mgrToken}` };
  const tel = { authorization: `Bearer ${telToken}` };

  const regA = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "alice", password: "alice-password-1" } })).json();
  const regB = (await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "bob", password: "bob-password-1" } })).json();
  const alice = { authorization: `Bearer ${regA.session}` };
  const bob = { authorization: `Bearer ${regB.session}` };
  const aliceChecking = regA.accounts[0];
  const bobChecking = regB.accounts[0];
  assert.equal((await app.inject({ method: "POST", url: "/v1/staff/issue", headers: tel, payload: { account_id: aliceChecking.id, amount_cents: 12_000_000, reason: "Seed" } })).statusCode, 200);
  await db.query("UPDATE members SET tier_override = 'century', credit_score = 650 WHERE id = $1", [regA.member.id]);
  const today = new Date().toISOString().slice(0, 10);

  const applied = await app.inject({ method: "POST", url: "/v1/credit/apply", headers: alice, payload: { product: "credit_plus", requested_limit_cents: 10_000_000 } });
  assert.equal(applied.statusCode, 201, applied.body);
  assert.equal(applied.json().credit.product, "credit_plus");
  assert.equal(applied.json().credit.product_name, "Credit Card Plus");
  assert.equal(applied.json().credit.credit_limit_cents, 10_000_000);
  const tooHigh = await app.inject({ method: "POST", url: "/v1/credit/apply", headers: alice, payload: { product: "credit_plus", requested_limit_cents: 10_000_100 } });
  assert.equal(tooHigh.statusCode, 400, tooHigh.body);
  const creditCard = await app.inject({ method: "POST", url: "/v1/credit/cards", headers: alice, payload: { credit_account_id: applied.json().credit.id, pin: "1234", label: "Credit Card Plus" } });
  assert.equal(creditCard.statusCode, 201, creditCard.body);
  assert.equal(creditCard.json().card.kind, "credit_plus");

  const noOverride = (await app.inject({ method: "GET", url: "/v1/loans", headers: alice })).json();
  const baseLimit = noOverride.summary.debt_limit_cents;
  const setLimit = await app.inject({ method: "POST", url: `/v1/staff/members/${regA.member.id}/debt-limit`, headers: mgr, payload: { limit_cents: 50_000_000, note: "Reviewed" } });
  assert.equal(setLimit.statusCode, 200, setLimit.body);
  assert.equal(setLimit.json().debt_limit_cents, 50_000_000);
  assert.equal(setLimit.json().business_debt_limit_cents, 10_000_000);
  const overridden = (await app.inject({ method: "GET", url: "/v1/loans", headers: alice })).json();
  assert.equal(overridden.summary.debt_limit_cents, 50_000_000);
  assert.equal(overridden.summary.debt_limit_overridden, true);
  assert.equal(overridden.summary.debt_limit_override_cents, 50_000_000);
  const cleared = await app.inject({ method: "POST", url: `/v1/staff/members/${regA.member.id}/debt-limit`, headers: mgr, payload: { limit_cents: null } });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(cleared.json().debt_limit_cents, baseLimit);
  assert.equal(cleared.json().debt_limit_override_cents, null);

  const quote = await app.inject({ method: "POST", url: "/v1/deposits/quote", headers: alice, payload: { term_days: 365, amount_cents: 100_000 } });
  assert.equal(quote.statusCode, 200, quote.body);
  assert.equal(quote.json().maturity_total_cents, 100_000 + quote.json().maturity_interest_cents);
  assert.ok(quote.json().maturity_interest_cents > 0);
  assert.ok(quote.json().early_checkpoints.length >= 2);
  assert.equal(quote.json().daily_interest_cents > 0, true);

  const custom = await app.inject({ method: "POST", url: `/v1/accounts/${aliceChecking.id}/statements`, headers: alice, payload: { start_date: today, end_date: today, title: "Rent records" } });
  assert.equal(custom.statusCode, 201, custom.body);
  assert.equal(custom.json().statement.kind, "custom");
  assert.equal(custom.json().statement.title, "Rent records");
  const customCsv = await app.inject({ method: "GET", url: `/v1/statements/${custom.json().statement.id}.csv`, headers: alice });
  assert.equal(customCsv.statusCode, 200);
  assert.match(String(customCsv.headers["content-disposition"]), /-custom\.csv/);
  const customPdf = await app.inject({ method: "GET", url: `/v1/statements/${custom.json().statement.id}.pdf`, headers: alice });
  assert.equal(customPdf.statusCode, 200);
  const badRange = await app.inject({ method: "POST", url: `/v1/accounts/${aliceChecking.id}/statements`, headers: alice, payload: { start_date: today, end_date: "2020-01-01" } });
  assert.equal(badRange.statusCode, 400);

  await db.query("UPDATE members SET credit_score = 600 WHERE id = $1", [regA.member.id]);
  const review = await app.inject({ method: "POST", url: "/v1/loans/apply", headers: alice, payload: { amount_cents: 400_000, term_months: 24, purpose: "Repairs", payout_method: "checking" } });
  assert.equal(review.statusCode, 201, review.body);
  const loanId = review.json().loan.id;
  if (review.json().decision === "review") {
    assert.equal((await app.inject({ method: "POST", url: `/v1/staff/loans/${loanId}/decide`, headers: tel, payload: { action: "approve", amount_cents: 200_000, note: "Approved" } })).statusCode, 200);
  }
  const tooSmallPlan = await app.inject({ method: "POST", url: `/v1/staff/loans/${loanId}/payment-plan`, headers: mgr, payload: { payment_cents: 100, note: "Too small" } });
  assert.equal(tooSmallPlan.statusCode, 400, tooSmallPlan.body);
  const planBefore = (await app.inject({ method: "GET", url: `/v1/staff/loans/${loanId}`, headers: mgr })).json().loan.schedule.filter((s: { status: string }) => s.status === "pending");
  const plan = await app.inject({ method: "POST", url: `/v1/staff/loans/${loanId}/payment-plan`, headers: mgr, payload: { payment_cents: 10_000, note: "New plan" } });
  assert.equal(plan.statusCode, 200, plan.body);
  assert.equal(plan.json().payment_cents, 10_000);
  const planAfter = (await app.inject({ method: "GET", url: `/v1/staff/loans/${loanId}`, headers: mgr })).json().loan.schedule.filter((s: { status: string }) => s.status === "pending");
  assert.equal(planAfter.length, plan.json().remaining_payments);
  assert.ok(planAfter.length >= planBefore.length);
  assert.equal(planAfter[0].due_date, planBefore[0].due_date);
  assert.equal(planAfter[planAfter.length - 1].due_date, plan.json().final_due_date);

  const corp = (await app.inject({ method: "POST", url: "/v1/corporations", headers: alice, payload: { name: "Credit Works", sector: "retail" } })).json().corporation;
  assert.equal((await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/officers`, headers: alice, payload: { handle: "bob", role: "treasurer" } })).statusCode, 200);
  assert.equal((await app.inject({ method: "POST", url: "/v1/transfers", headers: alice, payload: { from_account: aliceChecking.id, to_account: corp.treasury.id, amount_cents: 200_000, idempotency_key: "biz-fund-01" } })).statusCode, 200);
  const bizApply = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/credit/apply`, headers: alice, payload: { product: "business_cashline", requested_limit_cents: 10_000_000 } });
  assert.equal(bizApply.statusCode, 201, bizApply.body);
  assert.equal(bizApply.json().credit.product, "business_cashline");
  assert.equal(bizApply.json().credit.product_name, "Credit Card Business Plus");
  assert.equal(bizApply.json().credit.corporation_id, corp.id);
  const bizAccountId = bizApply.json().credit.id;

  const bizCard = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/credit/cards`, headers: alice, payload: { credit_account_id: bizAccountId, handle: "bob", pin: "4321", label: "Bob card" } });
  assert.equal(bizCard.statusCode, 201, bizCard.body);
  assert.equal(bizCard.json().card.kind, "credit_plus");
  assert.equal(bizCard.json().card.corporation_id, corp.id);
  const bizCardId = bizCard.json().card.id;

  const limitSet = await app.inject({ method: "POST", url: `/v1/cards/${bizCardId}/limits`, headers: bob, payload: { daily_limit_cents: 10_000 } });
  assert.equal(limitSet.statusCode, 200, limitSet.body);
  await assert.rejects(() => performCardPayment(db, testConfig, { cardId: bizCardId, pin: "4321", payeeAccountId: bobChecking.id, amountCents: 20_000, memo: "Over limit", idempotencyKey: "bizcard-over-01" }), (e: { code?: string }) => e.code === "card_limit");
  const payment = await performCardPayment(db, testConfig, { cardId: bizCardId, pin: "4321", payeeAccountId: bobChecking.id, amountCents: 8_000, memo: "Supplies", idempotencyKey: "bizcard-ok-01" });
  assert.equal(payment.credit_balance_cents, 8_000);
  assert.equal(payment.credit_available_cents, 10_000_000 - 8_000);
  const txList = (await app.inject({ method: "GET", url: `/v1/cards/${bizCardId}/transactions`, headers: alice })).json();
  assert.equal(txList.transactions.length, 1);
  assert.equal(txList.transactions[0].amount_cents, 8_000);
  const bizPay = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/credit/pay`, headers: bob, payload: { credit_account_id: bizAccountId, from_account: corp.treasury.id, amount_cents: 8_000, idempotency_key: "bizcred-pay-01" } });
  assert.equal(bizPay.statusCode, 200, bizPay.body);
  assert.equal(bizPay.json().credit.balance_cents, 0);

  const replaced = await app.inject({ method: "POST", url: `/v1/cards/${bizCardId}/replace`, headers: alice, payload: { pin: "9876" } });
  assert.equal(replaced.statusCode, 200, replaced.body);
  assert.equal(replaced.json().card.kind, "credit_plus");
  assert.equal(replaced.json().card.corporation_id, corp.id);
  assert.equal(replaced.json().card.holder_handle, undefined);

  const bizCredit = (await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}/credit`, headers: bob })).json();
  assert.equal(bizCredit.accounts[0].id, bizAccountId);
  assert.equal(bizCredit.cards.length >= 2, true);
  const analytics = await app.inject({ method: "GET", url: `/v1/corporations/${corp.id}/analytics`, headers: bob });
  assert.equal(analytics.statusCode, 200, analytics.body);
  assert.equal(analytics.json().months.length, 12);
  assert.equal(analytics.json().debt.credit_limit_cents, 10_000_000);
  assert.equal(analytics.json().cards.cancelled, 1);

  const bizStandard = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/credit/apply`, headers: alice, payload: { product: "business_credit", requested_limit_cents: 2_500_000 } });
  assert.equal(bizStandard.statusCode, 201, bizStandard.body);
  assert.equal(bizStandard.json().credit.product, "business_credit");
  assert.equal(bizStandard.json().credit.product_name, "Credit Card Business");
  assert.equal(bizStandard.json().credit.credit_limit_cents, 2_500_000);
  const bizTooHigh = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/credit/apply`, headers: bob, payload: { product: "business_credit", requested_limit_cents: 2_500_100 } });
  assert.equal(bizTooHigh.statusCode, 400, bizTooHigh.body);
  const bizStandardCard = await app.inject({ method: "POST", url: `/v1/corporations/${corp.id}/credit/cards`, headers: alice, payload: { credit_account_id: bizStandard.json().credit.id, handle: "bob", pin: "1357" } });
  assert.equal(bizStandardCard.statusCode, 201, bizStandardCard.body);
  assert.equal(bizStandardCard.json().card.kind, "credit");

  const stats = (await app.inject({ method: "GET", url: "/v1/public/stats" })).json().stats.rates;
  assert.equal(stats.credit_plus_century_max_cents, 10_000_000);
  assert.equal(stats.business_credit_max_cents, 2_500_000);
  assert.equal(stats.business_cashline_max_cents, 10_000_000);
});
