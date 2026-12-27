import { resolve } from "node:path";
import { openPostgres, type Db } from "./db.js";
import { fail } from "./util.js";

export interface OpenDatabase {
  db: Db;
  kind: "postgres" | "pglite";
  location: string;
}

export async function openDatabase(databaseUrl: string, dataDir: string): Promise<OpenDatabase> {
  const url = databaseUrl.trim();
  if (/^postgres(ql)?:\/\//i.test(url)) {
    const db = await openPostgres({ connectionString: url });
    let location = "PostgreSQL";
    try {
      const parsed = new URL(url);
      location = `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
    } catch {
      location = "PostgreSQL";
    }
    return { db, kind: "postgres", location };
  }
  if (url === "" || url === "pglite" || url === "local") {
    const memory = dataDir === "memory" || dataDir === ":memory:";
    const dir = memory ? "" : resolve(dataDir);
    const { openPglite } = await import("./pglite.js");
    const db = await openPglite(memory ? undefined : dir);
    return { db, kind: "pglite", location: memory ? "memory" : dir };
  }
  fail("config", "DATABASE_URL must be a postgres:// address, or pglite for a local database");
}
