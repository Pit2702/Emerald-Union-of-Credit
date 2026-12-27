import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { post, GL } from "./ledger.js";
import { getSetting } from "./tiers.js";
import { utcDate } from "./util.js";
import { runCreditStatements } from "./credit.js";
import { runMonthlyStatements } from "./statements.js";
import { runRecurring } from "./recurring.js";
import { flushEmails } from "./notifications.js";

export async function runInterest(db: Db, now = new Date()) {
  const date = utcDate(now);
  const key = `interest:${date}`;
  return db.tx(async (q) => {
    const existing = await q.query<{ id: string; seq: string }>("SELECT id, seq FROM ledger_tx WHERE idempotency_key = $1", [key]);
    if (existing.rows[0]) return { date, accounts: 0, total_cents: 0, tx_id: existing.rows[0].id, replayed: true };
    const baseSavings = Number(await getSetting<number>(q, "base_savings_apr_bps", 2400));
    const baseChecking = Number(await getSetting<number>(q, "base_checking_apr_bps", 360));
    const tiers = new Map((await q.query<{ id: string; savings_bonus_bps: number }>("SELECT id, savings_bonus_bps FROM tiers")).rows.map((t) => [t.id, Number(t.savings_bonus_bps)]));
    const rows = await q.query<{ id: string; kind: string; balance_cents: string; tier: string }>(
      `SELECT a.id, a.kind, a.balance_cents, COALESCE(m.tier_override, m.tier_id, a.tier_id, 'member') AS tier
       FROM accounts a LEFT JOIN members m ON m.id = a.member_id
       WHERE a.kind IN ('checking','savings') AND a.status = 'open' AND a.balance_cents > 0
         AND (a.member_id IS NULL OR m.status = 'active')
       ORDER BY a.id`,
    );
    const legs: { account: string; amount: number }[] = [];
    let total = 0;
    let count = 0;
    for (const row of rows.rows) {
      const balance = Number(row.balance_cents);
      const bonus = row.kind === "savings" ? tiers.get(row.tier) ?? 0 : 0;
      const aprBps = (row.kind === "savings" ? baseSavings : baseChecking) + bonus;
      const daily = Math.floor((balance * aprBps) / 10000 / 365);
      if (daily <= 0) continue;
      legs.push({ account: row.id, amount: daily });
      total += daily;
      count++;
    }
    if (legs.length === 0) return { date, accounts: 0, total_cents: 0, tx_id: null, replayed: false };
    legs.push({ account: GL.interestExpense, amount: -total });
    const res = await post(q, { kind: "interest", memo: `Interest ${date}`, legs, idempotencyKey: key, actor: { type: "system", id: "interest" }, now });
    return { date, accounts: count, total_cents: total, tx_id: res.txId, replayed: res.replayed };
  });
}

export async function runTierReview(db: Db, now = new Date()) {
  return db.tx(async (q) => {
    const tiers = (await q.query<{ id: string; rank: number; min_deposit_cents: string }>("SELECT id, rank, min_deposit_cents FROM tiers WHERE auto = true ORDER BY rank DESC")).rows.map((t) => ({
      id: t.id,
      rank: Number(t.rank),
      min: Number(t.min_deposit_cents),
    }));
    const members = await q.query<{ id: string; tier_id: string; total_cents: string }>(
      "SELECT m.id, m.tier_id, COALESCE((SELECT SUM(a.balance_cents) FROM accounts a WHERE a.member_id = m.id AND a.kind IN ('checking','savings') AND a.status <> 'closed'), 0) AS total_cents FROM members m WHERE m.status = 'active' AND m.tier_override IS NULL",
    );
    let changed = 0;
    for (const member of members.rows) {
      const total = Number(member.total_cents);
      const best = tiers.find((t) => t.min <= total);
      if (!best || best.id === member.tier_id) continue;
      await q.query("UPDATE members SET tier_id = $2 WHERE id = $1", [member.id, best.id]);
      await q.query("UPDATE accounts SET tier_id = $2 WHERE member_id = $1", [member.id, best.id]);
      changed++;
    }
    return { reviewed: members.rows.length, changed, date: utcDate(now) };
  });
}

export async function cleanup(db: Db, now = new Date()) {
  const sessions = await db.query("DELETE FROM sessions WHERE expires_at <= $1", [now]);
  const devices = await db.query("DELETE FROM devices WHERE status IN ('pending','approved') AND pair_code_expires <= $1", [now]);
  return { sessions: sessions.rowCount, devices: devices.rowCount };
}

async function lastRun(q: Queryable, name: string): Promise<Date | null> {
  const rows = await q.query<{ last_run_at: string }>("SELECT last_run_at FROM job_runs WHERE name = $1", [name]);
  return rows.rows[0] ? new Date(rows.rows[0].last_run_at) : null;
}

async function markRun(q: Queryable, name: string, now: Date) {
  await q.query("INSERT INTO job_runs (name, last_run_at) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET last_run_at = EXCLUDED.last_run_at", [name, now]);
}

export function startScheduler(db: Db, options: { intervalMs?: number; log?: (message: string) => void; config?: Config } = {}) {
  const log = options.log ?? (() => undefined);
  let running = false;

  const safely = async (name: string, fn: () => Promise<string | null>) => {
    try {
      const message = await fn();
      if (message) log(message);
    } catch (err) {
      log(`${name} error: ${(err as Error).message}`);
    }
  };

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const now = new Date();
      const today = utcDate(now);

      await safely("interest", async () => {
        const last = await lastRun(db, "interest");
        if (last && utcDate(last) === today) return null;
        const res = await runInterest(db, now);
        await markRun(db, "interest", now);
        return `interest ${res.date}: ${res.accounts} accounts, ${res.total_cents} cents`;
      });

      await safely("tiers", async () => {
        const last = await lastRun(db, "tiers");
        if (last && utcDate(last) === today) return null;
        const res = await runTierReview(db, now);
        await markRun(db, "tiers", now);
        return `tier review: ${res.changed} changed`;
      });

      await safely("credit", async () => {
        const last = await lastRun(db, "credit");
        if (last && utcDate(last) === today) return null;
        const res = await runCreditStatements(db, now);
        await markRun(db, "credit", now);
        return `credit statements: ${res.statements}, interest ${res.interest_cents} cents`;
      });

      await safely("monthly_statements", async () => {
        const last = await lastRun(db, "monthly_statements");
        const due = !last || (now.getUTCDate() === 1 && utcDate(last) !== today);
        if (!due) return null;
        const res = await runMonthlyStatements(db, now);
        await markRun(db, "monthly_statements", now);
        return `statements ${res.period}: ${res.created} created`;
      });

      await safely("recurring", async () => {
        const res = await runRecurring(db, now);
        return res.processed > 0 ? `recurring: ${res.paid} paid, ${res.skipped} skipped` : null;
      });

      if (options.config) {
        await safely("email", async () => {
          const res = await flushEmails(db, options.config!);
          return res.sent > 0 || res.failed > 0 ? `email: ${res.sent} sent, ${res.failed} failed` : null;
        });
      }

      await safely("cleanup", async () => {
        const last = await lastRun(db, "cleanup");
        if (last && now.getTime() - last.getTime() < 3600 * 1000) return null;
        await cleanup(db, now);
        await markRun(db, "cleanup", now);
        return null;
      });
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), options.intervalMs ?? 60000);
  timer.unref?.();
  void tick();
  return () => clearInterval(timer);
}
