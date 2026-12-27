import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, addStaff } from "./helper.js";
import * as bank from "../src/bank.js";
import { post, GL, verifyLedger, auditBalances } from "../src/ledger.js";
import { getSetting, setSetting, listTiers } from "../src/tiers.js";
import { runInterest, runTierReview } from "../src/jobs.js";
import { hotp, totpCode } from "../src/crypto.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/database.js";

test("tiers and genesis ledger are seeded", async () => {
  const db = await freshDb();
  const tiers = await listTiers(db);
  assert.deepEqual(tiers.map((t) => t.id), ["member", "preferred", "private", "business"]);
  assert.equal(tiers[0].credit_limit_cents, 50_000);
  assert.equal(Number(await getSetting(db, "base_savings_apr_bps", 0)), 2400);
  assert.equal((await verifyLedger(db)).ok, true);
  assert.equal((await auditBalances(db)).ok, true);
  await db.close();
});

test("register, fund, transfer, fee and audit", async () => {
  const db = await freshDb();
  const staff = await addStaff(db, "teller1", "teller");
  const a = await bank.registerMember(db, { handle: "Alice", password: "alice-password-1" }, 3600);
  const b = await bank.registerMember(db, { handle: "bob", password: "bob-password-1" }, 3600);
  assert.equal(a.member.handle, "alice");
  assert.equal(a.accounts.length, 2);
  const aliceChecking = a.accounts.find((x) => x.kind === "checking")!;
  const bobChecking = b.accounts.find((x) => x.kind === "checking")!;

  const issued = await bank.staffIssue(db, { staffId: staff.id, accountId: aliceChecking.id, amountCents: 100_000, reason: "Seed funds" });
  assert.equal(issued.account.balance_cents, 100_000);
  assert.equal(issued.account.balance, "$1,000.00");

  const res = await bank.transfer(db, { memberId: a.member.id, fromAccount: aliceChecking.id, toHandle: "@bob", amountCents: 25_000, memo: "Rent", idempotencyKey: "rent-0001" });
  assert.equal(res.replayed, false);
  assert.equal(res.from.balance_cents, 75_000);
  assert.equal(res.to.balance_cents, 25_000);

  const replay = await bank.transfer(db, { memberId: a.member.id, fromAccount: aliceChecking.id, toHandle: "bob", amountCents: 25_000, memo: "Rent", idempotencyKey: "rent-0001" });
  assert.equal(replay.replayed, true);
  assert.equal(replay.tx_id, res.tx_id);
  assert.equal((await bank.memberProfile(db, a.member.id)).accounts.find((x) => x.id === aliceChecking.id)!.balance_cents, 75_000);

  await assert.rejects(
    () => bank.transfer(db, { memberId: a.member.id, fromAccount: aliceChecking.id, toAccount: bobChecking.id, amountCents: 25_000, memo: "Other", idempotencyKey: "rent-0001" }),
    (err: { code?: string }) => err.code === "idempotency_conflict",
  );

  await setSetting(db, "transfer_fee_bps", 500);
  assert.equal(Number(await getSetting(db, "transfer_fee_bps", 0)), 500);
  const feeTransfer = await bank.transfer(db, { memberId: a.member.id, fromAccount: aliceChecking.id, toAccount: bobChecking.id, amountCents: 10_000, memo: "Fee test" });
  assert.equal(feeTransfer.fee_cents, 500);
  assert.equal(feeTransfer.from.balance_cents, 64_500);
  assert.equal(feeTransfer.to.balance_cents, 35_000);
  const feesAccount = await db.query<{ balance_cents: string }>("SELECT balance_cents FROM accounts WHERE id = $1", [GL.fees]);
  assert.equal(Number(feesAccount.rows[0].balance_cents), 500);

  await assert.rejects(
    () => bank.transfer(db, { memberId: a.member.id, fromAccount: aliceChecking.id, toAccount: bobChecking.id, amountCents: 999_999 }),
    (err: { code?: string }) => err.code === "insufficient_funds",
  );

  await assert.rejects(
    () => bank.transfer(db, { memberId: b.member.id, fromAccount: aliceChecking.id, toAccount: bobChecking.id, amountCents: 100 }),
    (err: { code?: string }) => err.code === "forbidden",
  );

  const history = await bank.accountHistory(db, bobChecking.id, 50);
  assert.equal(history.entries.length, 2);
  assert.equal(history.entries[0].balance_after_cents, 35_000);
  assert.equal(history.entries[0].amount_cents, 10_000);

  const audit = await bank.staffAudit(db);
  assert.equal(audit.ok, true);
  assert.equal(audit.ledger.transactions, 3);
  assert.equal(audit.balances.mismatched.length, 0);
  await db.close();
});

test("concurrent transfers cannot overdraw", async () => {
  const db = await freshDb();
  const staff = await addStaff(db, "teller2", "teller");
  const a = await bank.registerMember(db, { handle: "carol", password: "carol-password-1" }, 3600);
  const b = await bank.registerMember(db, { handle: "dave", password: "dave-password-1" }, 3600);
  const carol = a.accounts.find((x) => x.kind === "checking")!;
  const dave = b.accounts.find((x) => x.kind === "checking")!;
  await bank.staffIssue(db, { staffId: staff.id, accountId: carol.id, amountCents: 10_000, reason: "Seed funds" });
  const results = await Promise.allSettled([
    bank.transfer(db, { memberId: a.member.id, fromAccount: carol.id, toAccount: dave.id, amountCents: 7_000 }),
    bank.transfer(db, { memberId: a.member.id, fromAccount: carol.id, toAccount: dave.id, amountCents: 7_000 }),
  ]);
  const fulfilled = results.filter((r) => r.status === "fulfilled").length;
  const rejected = results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason as { code?: string });
  assert.equal(fulfilled, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].code, "insufficient_funds");
  const profile = await bank.memberProfile(db, a.member.id);
  assert.equal(profile.accounts.find((x) => x.id === carol.id)!.balance_cents, 3_000);
  assert.equal((await bank.staffAudit(db)).ok, true);
  await db.close();
});

test("frozen accounts receive but cannot send", async () => {
  const db = await freshDb();
  const staff = await addStaff(db, "teller3", "teller");
  const a = await bank.registerMember(db, { handle: "erin", password: "erin-password-1" }, 3600);
  const b = await bank.registerMember(db, { handle: "frank", password: "frank-password-1" }, 3600);
  const erin = a.accounts.find((x) => x.kind === "checking")!;
  const frank = b.accounts.find((x) => x.kind === "checking")!;
  await bank.staffIssue(db, { staffId: staff.id, accountId: erin.id, amountCents: 50_000, reason: "Seed funds" });
  await bank.staffIssue(db, { staffId: staff.id, accountId: frank.id, amountCents: 20_000, reason: "Seed funds" });
  await bank.setAccountStatus(db, { accountId: erin.id, status: "frozen" });
  await assert.rejects(
    () => bank.transfer(db, { memberId: a.member.id, fromAccount: erin.id, toAccount: frank.id, amountCents: 100 }),
    (err: { code?: string }) => err.code === "account_frozen",
  );
  const incoming = await bank.transfer(db, { memberId: b.member.id, fromAccount: frank.id, toAccount: erin.id, amountCents: 500 });
  assert.equal(incoming.to.balance_cents, 50_500);
  await assert.rejects(() => bank.setAccountStatus(db, { accountId: erin.id, status: "closed" }), (err: { code?: string }) => err.code === "balance_not_zero");
  await db.close();
});

test("tier review and daily interest", async () => {
  const db = await freshDb();
  const staff = await addStaff(db, "teller4", "teller");
  const a = await bank.registerMember(db, { handle: "grace", password: "grace-password-1" }, 3600);
  const checking = a.accounts.find((x) => x.kind === "checking")!;
  const savings = a.accounts.find((x) => x.kind === "savings")!;
  await bank.staffIssue(db, { staffId: staff.id, accountId: checking.id, amountCents: 500_000, reason: "Seed funds" });
  await bank.staffIssue(db, { staffId: staff.id, accountId: savings.id, amountCents: 1_000_000, reason: "Seed funds" });
  const review = await runTierReview(db, new Date("2026-12-27T01:00:00Z"));
  assert.equal(review.changed, 1);
  assert.equal((await bank.memberProfile(db, a.member.id)).member.tier_id, "preferred");

  const first = await runInterest(db, new Date("2026-12-27T02:00:00Z"));
  assert.equal(first.replayed, false);
  assert.equal(first.accounts, 2);
  assert.ok(first.total_cents > 0);
  const second = await runInterest(db, new Date("2026-12-27T03:00:00Z"));
  assert.equal(second.replayed, true);
  assert.equal(second.accounts, 0);
  const profile = await bank.memberProfile(db, a.member.id);
  const afterSavings = profile.accounts.find((x) => x.id === savings.id)!.balance_cents;
  assert.equal(afterSavings - 1_000_000, Math.floor((1_000_000 * (2400 + 200)) / 10000 / 365));
  const checkingAfter = profile.accounts.find((x) => x.id === checking.id)!.balance_cents;
  assert.equal(checkingAfter - 500_000, Math.floor((500_000 * 360) / 10000 / 365));
  assert.equal((await bank.staffAudit(db)).ok, true);

  const manual = await bank.setMemberTier(db, { memberId: a.member.id, tierId: "private" });
  assert.equal(manual.member.tier_id, "private");
  const autoAgain = await runTierReview(db, new Date("2026-12-28T01:00:00Z"));
  assert.equal(autoAgain.changed, 0);
  assert.equal((await bank.memberProfile(db, a.member.id)).member.tier_id, "private");
  await bank.setMemberTier(db, { memberId: a.member.id, auto: true });
  assert.equal((await bank.memberProfile(db, a.member.id)).member.tier_id, "preferred");
  await db.close();
});

test("ledger hash chain detects tampering and unbalanced postings fail", async () => {
  const db = await freshDb();
  await assert.rejects(
    () => post(db, { kind: "bad", legs: [{ account: GL.treasury, amount: -100 }, { account: GL.opening, amount: 99 }] }),
    (err: { code?: string }) => err.code === "unbalanced_posting",
  );
  await post(db, { kind: "seed", memo: "capital", legs: [{ account: GL.treasury, amount: -1000 }, { account: GL.opening, amount: 1000 }] });
  await post(db, { kind: "seed", memo: "capital", legs: [{ account: GL.treasury, amount: -500 }, { account: GL.opening, amount: 500 }] });
  assert.equal((await verifyLedger(db)).ok, true);

  await db.query("UPDATE ledger_entries SET amount_cents = amount_cents + 1 WHERE tx_seq = 1 AND account_id = $1", [GL.opening]);
  const broken = await verifyLedger(db);
  assert.equal(broken.ok, false);
  const balances = await auditBalances(db);
  assert.equal(balances.ok, false);
  assert.ok(balances.mismatched.length > 0);
  await db.close();
});

test("member login, sessions and two-step codes", async () => {
  const db = await freshDb();
  const a = await bank.registerMember(db, { handle: "henry", password: "henry-password-1", email: "henry@example.com" }, 3600);
  const login = await bank.loginMember(db, { handle: "HENRY", password: "henry-password-1" }, 3600);
  assert.equal(login.member.id, a.member.id);
  assert.ok(login.session.token.startsWith("euc_sess_"));
  await assert.rejects(() => bank.loginMember(db, { handle: "henry", password: "wrong-password" }, 3600), (err: { code?: string }) => err.code === "invalid_credentials");
  await assert.rejects(() => bank.registerMember(db, { handle: "henry", password: "henry-password-1" }, 3600), (err: { code?: string }) => err.code === "handle_taken");

  const enrolled = await bank.enrollMemberTotp(db, a.member.id);
  assert.ok(enrolled.secret.length >= 32);
  const code = totpCode(enrolled.secret, Date.UTC(2026, 11, 27, 12, 0, 0));
  await bank.activateMemberTotp(db, a.member.id, code, new Date(Date.UTC(2026, 11, 27, 12, 0, 0)));
  await assert.rejects(() => bank.loginMember(db, { handle: "henry", password: "henry-password-1" }, 3600), (err: { code?: string }) => err.code === "totp_required");
  const withTotp = await bank.loginMember(db, { handle: "henry", password: "henry-password-1", totp: code }, 3600, new Date(Date.UTC(2026, 11, 27, 12, 0, 0)));
  assert.equal(withTotp.member.id, a.member.id);
  assert.equal(hotp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", Math.floor(59000 / 30000), 8), "94287082");
  await db.close();
});

test("config picks a local or a PostgreSQL database", async () => {
  const local = loadConfig({});
  assert.equal(local.databaseUrl, "pglite");
  assert.equal(local.dataDir, "data/euc-db");
  assert.equal(loadConfig({ DATABASE_URL: "postgres://euc:pw@db:5432/euc" }).databaseUrl, "postgres://euc:pw@db:5432/euc");
  assert.throws(() => loadConfig({ NODE_ENV: "production" }), /DATABASE_URL/);
  assert.throws(() => loadConfig({ NODE_ENV: "production", DATABASE_URL: "postgres://x" }), /EUC_SECRET/);
  const opened = await openDatabase("pglite", "memory");
  assert.equal(opened.kind, "pglite");
  assert.equal(opened.location, "memory");
  await opened.db.exec("SELECT 1");
  await opened.db.close();
  await assert.rejects(() => openDatabase("mysql://localhost/euc", "memory"), /DATABASE_URL must be a postgres/);
});
