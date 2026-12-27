import type { Db } from "../src/db.js";
import type { Config } from "../src/config.js";
import { migrate } from "../src/migrate.js";
import { openPglite } from "../src/pglite.js";
import { openPostgres } from "../src/db.js";
import { hashPassword, generateTotpSecret } from "../src/crypto.js";

export async function freshDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (url) {
    const db = await openPostgres({ connectionString: url, max: 4 });
    await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db);
    return db;
  }
  const db = await openPglite();
  await migrate(db);
  return db;
}

export const testConfig: Config = {
  port: 0,
  host: "127.0.0.1",
  databaseUrl: "unused",
  dataDir: "memory",
  secret: "test-secret-".padEnd(64, "x"),
  cookieSecure: false,
  sessionTtlSec: 3600,
  pairTtlSec: 600,
  statementDay: 1,
};

export async function addStaff(db: Db, handle: string, role: string, password = "staff-password-1") {
  const secret = generateTotpSecret();
  const id = `STF-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
  await db.query("INSERT INTO staff (id, handle, password_hash, role, totp_secret) VALUES ($1,$2,$3,$4,$5)", [id, handle, await hashPassword(password), role, secret]);
  return { id, secret, password };
}
