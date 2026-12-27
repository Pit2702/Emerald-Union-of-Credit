import { loadConfig, loadEnvFile } from "../src/config.js";
import { openDatabase } from "../src/database.js";
import { migrate } from "../src/migrate.js";
import { hashPassword, generateTotpSecret, otpauthUrl } from "../src/crypto.js";
import { fail } from "../src/util.js";

async function main() {
  loadEnvFile();
  const args = process.argv.slice(2);
  const handle = String(args[0] ?? "").trim().toLowerCase();
  const password = String(args[1] ?? "");
  const role = String(args[2] ?? "manager").toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(handle)) fail("invalid", "Usage: create-staff <handle> <password> [teller|manager|auditor|admin]");
  if (password.length < 10) fail("invalid", "Password must be at least 10 characters");
  if (!["teller", "manager", "auditor", "admin"].includes(role)) fail("invalid", "Role must be teller, manager, auditor or admin");
  const config = loadConfig();
  const { db, kind, location } = await openDatabase(config.databaseUrl, config.dataDir);
  if (kind === "pglite") {
    console.log("Local file database. Stop the Core before you run this command, then start it again.");
  }
  try {
    await migrate(db);
    const existing = await db.query("SELECT 1 FROM staff WHERE handle = $1", [handle]);
    if (existing.rows[0]) fail("taken", "That staff handle already exists");
    const secret = generateTotpSecret();
    const passwordHash = await hashPassword(password);
    const id = `STF-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
    await db.query("INSERT INTO staff (id, handle, password_hash, role, totp_secret) VALUES ($1,$2,$3,$4,$5)", [id, handle, passwordHash, role, secret]);
    console.log(`Staff created: ${handle} (${role})`);
    console.log(`Database: ${kind === "postgres" ? "PostgreSQL" : "local file database"} at ${location}`);
    console.log(`TOTP secret: ${secret}`);
    console.log(`Authenticator link: ${otpauthUrl("Emerald Union of Credit", handle, secret)}`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
