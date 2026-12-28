import type { Db } from "./db.js";
import { SCHEMA_SQL, SCHEMA_VERSION } from "./schema.js";
import { seedGlAccounts } from "./ledger.js";
import { seedTiers } from "./tiers.js";

export async function migrate(db: Db): Promise<void> {
  await db.exec(SCHEMA_SQL);
  await seedGlAccounts(db);
  await seedTiers(db);
  const v6 = await db.query("SELECT 1 FROM schema_migrations WHERE version = 6");
  if (!v6.rows[0]) {
    await db.query(`UPDATE corporations SET sector = CASE
      WHEN lower(industry) LIKE '%min%' THEN 'mining'
      WHEN lower(industry) LIKE '%farm%' OR lower(industry) LIKE '%agri%' OR lower(industry) LIKE '%food%' THEN 'agriculture'
      WHEN lower(industry) LIKE '%build%' OR lower(industry) LIKE '%construct%' OR lower(industry) LIKE '%property%' THEN 'construction'
      WHEN lower(industry) LIKE '%manufact%' OR lower(industry) LIKE '%craft%' THEN 'manufacturing'
      WHEN lower(industry) LIKE '%trade%' OR lower(industry) LIKE '%retail%' OR lower(industry) LIKE '%shop%' THEN 'retail'
      WHEN lower(industry) LIKE '%transport%' OR lower(industry) LIKE '%logist%' THEN 'transport'
      WHEN lower(industry) LIKE '%tech%' OR lower(industry) LIKE '%media%' THEN 'technology'
      WHEN lower(industry) LIKE '%financ%' OR lower(industry) LIKE '%service%' THEN 'finance'
      WHEN lower(industry) LIKE '%health%' OR lower(industry) LIKE '%care%' OR lower(industry) LIKE '%educat%' THEN 'health'
      WHEN lower(industry) LIKE '%leis%' OR lower(industry) LIKE '%tour%' OR lower(industry) LIKE '%entertain%' THEN 'leisure'
      ELSE 'retail' END
      WHERE industry <> ''`);
  }
  await db.query("INSERT INTO schema_migrations (version) VALUES (7) ON CONFLICT (version) DO NOTHING");
  await db.query("INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING", [SCHEMA_VERSION]);
}
