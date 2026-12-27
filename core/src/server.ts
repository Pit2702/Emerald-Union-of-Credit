import { loadConfig, loadEnvFile } from "./config.js";
import { openDatabase } from "./database.js";
import { migrate } from "./migrate.js";
import { buildApp } from "./app.js";
import { startScheduler } from "./jobs.js";
import { seedLocal, bootstrapStaff } from "./seed.js";

async function main() {
  loadEnvFile();
  const config = loadConfig();
  const { db, kind, location } = await openDatabase(config.databaseUrl, config.dataDir);
  await migrate(db);
  if (kind === "pglite") await seedLocal(db);
  else await bootstrapStaff(db, config);
  const app = buildApp({ db, config });
  const stopScheduler = startScheduler(db, { config, log: (message) => console.log(message) });
  const close = async () => {
    stopScheduler();
    await app.close();
    await db.close();
    process.exit(0);
  };
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
  await app.listen({ port: config.port, host: config.host });
  console.log(`EUC Core listening on ${config.host}:${config.port}`);
  console.log(`Database: ${kind === "postgres" ? "PostgreSQL" : "local file database"} at ${location}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
