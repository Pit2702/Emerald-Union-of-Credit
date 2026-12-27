export interface QueryResult<T = unknown> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Db extends Queryable {
  exec(sql: string): Promise<void>;
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface DbConfig {
  connectionString: string;
  max?: number;
}

export async function openPostgres(config: DbConfig): Promise<Db> {
  const { default: pg } = await import("pg");
  pg.types.setTypeParser(1184, (value: string) => new Date(value).toISOString());
  const pool = new pg.Pool({ connectionString: config.connectionString, max: config.max ?? 10 });

  const run = async <T>(target: { query: (sql: string, params?: unknown[]) => Promise<{ rows: T[]; rowCount: number | null }> }, sql: string, params?: unknown[]): Promise<QueryResult<T>> => {
    const res = await target.query(sql, params);
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
  };

  const db: Db = {
    query: (sql, params) => run(pool, sql, params),
    async exec(sql) {
      await pool.query(sql);
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn({ query: (sql, params) => run(client, sql, params) });
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
  return db;
}
