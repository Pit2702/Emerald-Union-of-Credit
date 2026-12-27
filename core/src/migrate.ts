import type { Db } from "./db.js";
import { SCHEMA_SQL, SCHEMA_VERSION } from "./schema.js";
import { seedGlAccounts } from "./ledger.js";
import { seedTiers } from "./tiers.js";

export async function migrate(db: Db): Promise<void> {
  await db.exec(SCHEMA_SQL);
  await seedGlAccounts(db);
  await seedTiers(db);
  await db.query("INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING", [SCHEMA_VERSION]);
}
