import type { Db } from "./db.js";
import { registerMember, staffIssue, transfer } from "./bank.js";
import { runTierReview } from "./jobs.js";
import { hashPassword, generateTotpSecret, otpauthUrl } from "./crypto.js";

export async function seedLocal(db: Db): Promise<void> {
  const staffRows = await db.query<{ id: string }>("SELECT id FROM staff LIMIT 1");
  let staffId = staffRows.rows[0]?.id;
  if (!staffId) {
    const secret = generateTotpSecret();
    const password = "manager-password-1";
    staffId = "STF-DEV00001";
    await db.query("INSERT INTO staff (id, handle, password_hash, role, totp_secret) VALUES ($1,$2,$3,$4,$5)", [staffId, "manager", await hashPassword(password), "manager", secret]);
    console.log(`Local staff ready: manager / ${password}`);
    console.log(`Local staff TOTP secret: ${secret}`);
    console.log(`Local staff authenticator link: ${otpauthUrl("Emerald Union of Credit", "manager", secret)}`);
  }

  const members = await db.query("SELECT 1 FROM members LIMIT 1");
  if (members.rows[0]) return;
  const demo = await registerMember(db, { handle: "demo", password: "demo-password-1", email: "demo@example.com" }, 3600);
  await registerMember(db, { handle: "bob", password: "bob-password-1" }, 3600);
  const checking = demo.accounts.find((a) => a.kind === "checking")!;
  const savings = demo.accounts.find((a) => a.kind === "savings")!;
  await staffIssue(db, { staffId, accountId: checking.id, amountCents: 250_000, reason: "Local seed deposit" });
  await staffIssue(db, { staffId, accountId: savings.id, amountCents: 800_000, reason: "Local seed deposit" });
  await runTierReview(db);
  await transfer(db, { memberId: demo.member.id, fromAccount: checking.id, toHandle: "bob", amountCents: 45_000, memo: "Split the tavern bill" });
  console.log("Local member ready: demo / demo-password-1 (with balances)");
  console.log("Local member ready: bob / bob-password-1");
}
