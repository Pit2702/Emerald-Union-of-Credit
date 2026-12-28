import test from "node:test";
import assert from "node:assert/strict";
import { freshDb, addStaff, testConfig } from "./helper.js";
import { buildApp } from "../src/app.js";
import { totpCode } from "../src/crypto.js";

test("member and staff API flows", async () => {
  const db = await freshDb();
  const app = buildApp({ db, config: testConfig });

  const health = await app.inject({ method: "GET", url: "/health" });
  assert.equal(health.statusCode, 200);
  assert.equal(health.json().name, "Emerald Union of Credit Core");

  for (const [url, needle] of [["/", "Emerald Union of Credit"], ["/app", "Move money"], ["/staff", "Staff console"], ["/assets/styles.css", "--green"], ["/assets/app.js", "wizard"], ["/assets/common.js", "EUC"]] as const) {
    const page = await app.inject({ method: "GET", url });
    assert.equal(page.statusCode, 200, url);
    assert.ok(page.body.includes(needle), url);
  }
  const missingAsset = await app.inject({ method: "GET", url: "/assets/nope.js" });
  assert.equal(missingAsset.statusCode, 404);
  const badAsset = await app.inject({ method: "GET", url: "/assets/..%2Fpackage.json" });
  assert.equal(badAsset.statusCode, 404);

  const tiers = await app.inject({ method: "GET", url: "/v1/tiers" });
  assert.equal(tiers.json().tiers.length, 4);

  const regA = await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "alice", password: "alice-password-1", email: "alice@example.com" } });
  assert.equal(regA.statusCode, 201);
  const alice = regA.json();
  assert.equal(alice.member.handle, "alice");
  assert.ok(String(regA.headers["set-cookie"]).includes("euc_session="));
  const aliceToken = alice.session;
  const aliceChecking = alice.accounts.find((x: { kind: string }) => x.kind === "checking");

  const me = await app.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${aliceToken}` } });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().accounts.length, 1);
  assert.equal(me.json().member.tier_id, "freedom");
  assert.equal(me.json().accounts[0].name, "Freedom Checking");

  const meByCookie = await app.inject({ method: "GET", url: "/v1/me", headers: { cookie: String(regA.headers["set-cookie"]).split(";")[0] } });
  assert.equal(meByCookie.statusCode, 200);

  const unauth = await app.inject({ method: "GET", url: "/v1/me" });
  assert.equal(unauth.statusCode, 401);
  assert.equal(unauth.json().code, "unauthorized");

  const teller = await addStaff(db, "teller1", "teller");
  const staffLogin = await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "teller1", password: teller.password, totp: totpCode(teller.secret) } });
  assert.equal(staffLogin.statusCode, 200);
  const staffToken = staffLogin.json().session;
  assert.equal(staffLogin.json().staff.role, "teller");

  const badStaffLogin = await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "teller1", password: teller.password, totp: "000000" } });
  assert.equal(badStaffLogin.statusCode, 401);

  const forbidden = await app.inject({ method: "POST", url: `/v1/staff/issue`, headers: { authorization: `Bearer ${aliceToken}` }, payload: { account_id: aliceChecking.id, amount_cents: 100, reason: "x" } });
  assert.equal(forbidden.statusCode, 403);

  const issue = await app.inject({ method: "POST", url: "/v1/staff/issue", headers: { authorization: `Bearer ${staffToken}` }, payload: { account_id: aliceChecking.id, amount_cents: 80_000, reason: "Seed funds" } });
  assert.equal(issue.statusCode, 200);
  assert.equal(issue.json().account.balance_cents, 80_000);

  const regB = await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "bob", password: "bob-password-1" } });
  const bob = regB.json();
  const bobChecking = bob.accounts.find((x: { kind: string }) => x.kind === "checking");

  const transfer = await app.inject({
    method: "POST",
    url: "/v1/transfers",
    headers: { authorization: `Bearer ${aliceToken}`, "idempotency-key": "api-transfer-0001" },
    payload: { from_account: aliceChecking.id, to_handle: "bob", amount_cents: 12_000, memo: "Dinner" },
  });
  assert.equal(transfer.statusCode, 200);
  assert.equal(transfer.json().from.balance_cents, 68_000);
  assert.equal(transfer.json().to.balance_cents, 12_000);

  const transferRetry = await app.inject({
    method: "POST",
    url: "/v1/transfers",
    headers: { authorization: `Bearer ${aliceToken}`, "idempotency-key": "api-transfer-0001" },
    payload: { from_account: aliceChecking.id, to_handle: "bob", amount_cents: 12_000, memo: "Dinner" },
  });
  assert.equal(transferRetry.statusCode, 200);
  assert.equal(transferRetry.json().replayed, true);
  assert.equal(transferRetry.json().from.balance_cents, 68_000);

  const history = await app.inject({ method: "GET", url: `/v1/accounts/${bobChecking.id}/history`, headers: { authorization: `Bearer ${bob.session}` } });
  assert.equal(history.statusCode, 200);
  assert.equal(history.json().entries.length, 1);
  const forbiddenHistory = await app.inject({ method: "GET", url: `/v1/accounts/${bobChecking.id}/history`, headers: { authorization: `Bearer ${aliceToken}` } });
  assert.equal(forbiddenHistory.statusCode, 403);

  const manager = await addStaff(db, "manager1", "manager");
  const managerToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "manager1", password: manager.password, totp: totpCode(manager.secret) } })).json().session;

  const auditForbidden = await app.inject({ method: "GET", url: "/v1/staff/audit", headers: { authorization: `Bearer ${staffToken}` } });
  assert.equal(auditForbidden.statusCode, 403);
  const audit = await app.inject({ method: "GET", url: "/v1/staff/audit", headers: { authorization: `Bearer ${managerToken}` } });
  assert.equal(audit.statusCode, 200);
  assert.equal(audit.json().ok, true);
  assert.equal(audit.json().ledger.transactions, 2);

  const members = await app.inject({ method: "GET", url: "/v1/staff/members?q=ali", headers: { authorization: `Bearer ${staffToken}` } });
  assert.equal(members.statusCode, 200);
  assert.equal(members.json().members.length, 1);
  assert.equal(members.json().members[0].handle, "alice");
  const tierChange = await app.inject({ method: "PUT", url: "/v1/staff/account-types/freedom", headers: { authorization: `Bearer ${managerToken}` }, payload: { savings_apr_bps: 700 } });
  assert.equal(tierChange.statusCode, 200);
  assert.equal(tierChange.json().account_type.savings_apr_bps, 700);
  const tellerTierChange = await app.inject({ method: "PUT", url: "/v1/staff/account-types/freedom", headers: { authorization: `Bearer ${staffToken}` }, payload: { savings_apr_bps: 700 } });
  assert.equal(tellerTierChange.statusCode, 403);

  const logout = await app.inject({ method: "POST", url: "/v1/auth/logout", headers: { authorization: `Bearer ${aliceToken}` } });
  assert.equal(logout.statusCode, 200);
  const afterLogout = await app.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${aliceToken}` } });
  assert.equal(afterLogout.statusCode, 401);

  await app.close();
  await db.close();
});

test("device pairing needs the right approver", async () => {
  const db = await freshDb();
  const app = buildApp({ db, config: testConfig });
  const reg = await app.inject({ method: "POST", url: "/v1/members/register", payload: { handle: "carol", password: "carol-password-1" } });
  const carolToken = reg.json().session;
  const staff = await addStaff(db, "manager2", "manager");
  const staffToken = (await app.inject({ method: "POST", url: "/v1/staff/login", payload: { handle: "manager2", password: staff.password, totp: totpCode(staff.secret) } })).json().session;

  const atm = (await app.inject({ method: "POST", url: "/v1/pair/start", payload: { kind: "atm", label: "ATM 1" } })).json();
  assert.match(atm.code, /^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
  assert.equal((await app.inject({ method: "POST", url: "/v1/pair/claim", payload: { device_id: atm.device_id, claim_token: atm.claim_token } })).json().status, "pending");

  const memberTries = await app.inject({ method: "POST", url: "/v1/pair/approve", headers: { authorization: `Bearer ${carolToken}` }, payload: { code: atm.code } });
  assert.equal(memberTries.statusCode, 403);
  const staffApproves = await app.inject({ method: "POST", url: "/v1/pair/approve", headers: { authorization: `Bearer ${staffToken}` }, payload: { code: atm.code } });
  assert.equal(staffApproves.statusCode, 200);
  const wrongClaim = await app.inject({ method: "POST", url: "/v1/pair/claim", payload: { device_id: atm.device_id, claim_token: "wrong" } });
  assert.equal(wrongClaim.statusCode, 403);
  const claim = (await app.inject({ method: "POST", url: "/v1/pair/claim", payload: { device_id: atm.device_id, claim_token: atm.claim_token } })).json();
  assert.equal(claim.status, "active");
  assert.ok(claim.device_key.startsWith("euc_dev_"));
  const deviceMe = await app.inject({ method: "GET", url: "/v1/device/me", headers: { authorization: `Bearer ${claim.device_key}` } });
  assert.equal(deviceMe.statusCode, 200);
  assert.equal(deviceMe.json().device.kind, "atm");
  assert.equal(deviceMe.json().device.owner_type, "bank");
  const secondClaim = await app.inject({ method: "POST", url: "/v1/pair/claim", payload: { device_id: atm.device_id, claim_token: atm.claim_token } });
  assert.equal(secondClaim.statusCode, 409);

  const carolCorp = (await app.inject({ method: "POST", url: "/v1/corporations", headers: { authorization: `Bearer ${carolToken}` }, payload: { name: "Carol Trade", industry: "Trade" } })).json().corporation;
  const pocket = (await app.inject({ method: "POST", url: "/v1/pair/start", payload: { kind: "pocket", label: "Carol's pocket computer" } })).json();
  const staffTriesPocket = await app.inject({ method: "POST", url: "/v1/pair/approve", headers: { authorization: `Bearer ${staffToken}` }, payload: { code: pocket.code } });
  assert.equal(staffTriesPocket.statusCode, 403);
  const noCorp = await app.inject({ method: "POST", url: "/v1/pair/approve", headers: { authorization: `Bearer ${carolToken}` }, payload: { code: pocket.code } });
  assert.equal(noCorp.statusCode, 400);
  const memberApproves = await app.inject({ method: "POST", url: "/v1/pair/approve", headers: { authorization: `Bearer ${carolToken}` }, payload: { code: pocket.code.toLowerCase(), corporation_id: carolCorp.id } });
  assert.equal(memberApproves.statusCode, 200);
  assert.equal(memberApproves.json().corporation_id, carolCorp.id);
  const pocketClaim = (await app.inject({ method: "POST", url: "/v1/pair/claim", payload: { device_id: pocket.device_id, claim_token: pocket.claim_token } })).json();
  assert.equal(pocketClaim.status, "active");
  const pocketMe = (await app.inject({ method: "GET", url: "/v1/device/me", headers: { authorization: `Bearer ${pocketClaim.device_key}` } })).json();
  assert.equal(pocketMe.device.owner_type, "corporation");
  assert.equal(pocketMe.device.owner_id, carolCorp.id);
  assert.equal(pocketMe.device.corporation_id, carolCorp.id);

  const devices = (await app.inject({ method: "GET", url: "/v1/staff/devices", headers: { authorization: `Bearer ${staffToken}` } })).json();
  assert.equal(devices.devices.length, 2);
  const revoke = await app.inject({ method: "POST", url: `/v1/staff/devices/${atm.device_id}/revoke`, headers: { authorization: `Bearer ${staffToken}` } });
  assert.equal(revoke.statusCode, 200);
  const afterRevoke = await app.inject({ method: "GET", url: "/v1/device/me", headers: { authorization: `Bearer ${claim.device_key}` } });
  assert.equal(afterRevoke.statusCode, 401);

  await app.close();
  await db.close();
});
