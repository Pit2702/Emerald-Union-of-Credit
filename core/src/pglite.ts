import { mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { Db, Queryable, QueryResult } from "./db.js";

export async function openPglite(dataDir?: string): Promise<Db> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const pglite = dataDir ? new PGlite(dataDir) : new PGlite();
  await pglite.waitReady;
  let chain: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
  const query = async <T>(sql: string, params?: unknown[]): Promise<QueryResult<T>> => {
    const res = await pglite.query<T>(sql, params as unknown[]);
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
  };
  return {
    query: <T>(sql: string, params?: unknown[]) => enqueue(() => query<T>(sql, params)),
    exec: (sql) => enqueue(async () => { await pglite.exec(sql); }),
    tx: <T>(fn: (q: Queryable) => Promise<T>) => enqueue(async () => {
      await pglite.exec("BEGIN");
      try {
        const result = await fn({ query: (sql, params) => query(sql, params) });
        await pglite.exec("COMMIT");
        return result;
      } catch (err) {
        await pglite.exec("ROLLBACK").catch(() => undefined);
        throw err;
      }
    }),
    close: async () => { await enqueue(() => pglite.close()); },
  };
}
