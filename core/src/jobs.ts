import type { Db, Queryable } from "./db.js";
import type { Config } from "./config.js";
import { post, GL } from "./ledger.js";
import { getSetting } from "./tiers.js";
import { formatMoney, utcDate } from "./util.js";
import { notify } from "./notifications.js";
import type { AccountRow } from "./bank.js";
import { runCreditStatements } from "./credit.js";
import { runMonthlyStatements } from "./statements.js";
import { runRecurring } from "./recurring.js";
import { flushEmails } from "./notifications.js";
import { runTermDeposits } from "./deposits.js";
import { runLoanDaily } from "./loans.js";

export async function runInterest(db: Db, now = new Date()) {
  const date = utcDate(now);
  const key = `interest:${date}`;
  return db.tx(async (q) => {
    const existing = await q.query<{ id: string; seq: string }>("SELECT id, seq FROM ledger_tx WHERE idempotency_key = $1", [key]);
    if (existing.rows[0]) return { date, accounts: 0, total_cents: 0, tx_id: existing.rows[0].id, replayed: true };
    const rows = await q.query<{ id: string; kind: string; balance_cents: string; checking_apr_bps: number; savings_apr_bps: number }>(
      `SELECT a.id, a.kind, a.balance_cents, t.checking_apr_bps, t.savings_apr_bps
       FROM accounts a
       LEFT JOIN members m ON m.id = a.member_id
       LEFT JOIN tiers t ON t.id = COALESCE(m.tier_override, m.tier_id, a.tier_id, 'freedom')
       WHERE a.kind IN ('checking','savings') AND a.status = 'open' AND a.balance_cents > 0
         AND (a.member_id IS NULL OR m.status = 'active')
       ORDER BY a.id`,
    );
    const legs: { account: string; amount: number }[] = [];
    let total = 0;
    let count = 0;
    for (const row of rows.rows) {
      const balance = Number(row.balance_cents);
      const aprBps = Number(row.kind === "savings" ? row.savings_apr_bps : row.checking_apr_bps) || 0;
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

export async function runMonthlyFees(db: Db, now = new Date()) {
  const period = now.toISOString().slice(0, 7);
  const summary = { period, charged: 0, total_cents: 0, skipped: 0 };
  const rows = await db.query<{ id: string; kind: string; member_id: string | null; balance_cents: string; monthly_fee_cents: number; savings_monthly_fee_cents: number }>(
    `SELECT a.id, a.kind, a.member_id, a.balance_cents, t.monthly_fee_cents, t.savings_monthly_fee_cents
     FROM accounts a
     LEFT JOIN members m ON m.id = a.member_id
     LEFT JOIN tiers t ON t.id = COALESCE(m.tier_override, m.tier_id, a.tier_id, 'business')
     WHERE a.kind IN ('checking','savings') AND a.status = 'open'
     ORDER BY a.id`,
  );
  for (const row of rows.rows) {
    const fee = Number(row.kind === "savings" ? row.savings_monthly_fee_cents : row.monthly_fee_cents);
    if (!fee || fee <= 0) continue;
    const key = `monthlyfee:${period}:${row.id}`;
    await db.tx(async (q) => {
      const prev = await q.query("SELECT 1 FROM ledger_tx WHERE idempotency_key = $1", [key]);
      if (prev.rows[0]) return;
      const own = (await q.query<AccountRow>("SELECT * FROM accounts WHERE id = $1", [row.id])).rows[0];
      let payer = own && own.status === "open" && Number(own.balance_cents) >= fee ? own : undefined;
      if (!payer && row.member_id) {
        const others = await q.query<AccountRow>(
          "SELECT * FROM accounts WHERE member_id = $1 AND status = 'open' AND kind IN ('checking','savings') AND id <> $2 ORDER BY CASE kind WHEN 'checking' THEN 0 ELSE 1 END, opened_at, id",
          [row.member_id, row.id],
        );
        payer = others.rows.find((a) => Number(a.balance_cents) >= fee);
      }
      if (!payer) {
        summary.skipped++;
        if (row.member_id) await notify(q, row.member_id, "monthly_fee", "Monthly fee not collected", `The ${formatMoney(fee)} monthly fee for account ${row.id} could not be collected. Put money in an account by hand, then staff can help.`);
        return;
      }
      const res = await post(q, {
        kind: "monthly_fee",
        memo: `Monthly fee ${period}`,
        legs: [{ account: payer.id, amount: -fee }, { account: GL.fees, amount: fee }],
        idempotencyKey: key,
        actor: { type: "system", id: "fees" },
        now,
      });
      if (!res.replayed) {
        summary.charged++;
        summary.total_cents += fee;
        if (row.member_id) await notify(q, row.member_id, "monthly_fee", "Monthly account fee", `${formatMoney(fee)} was taken from ${payer.id} as the monthly fee for account ${row.id}.`);
      }
    });
  }
  return summary;
}

export async function runCreditPlusFees(db: Db, now = new Date()) {
  const period = now.toISOString().slice(0, 7);
  const fee = Number(await getSetting<number>(db, "credit_plus_fee_cents", 2999));
  const summary = { period, charged: 0, total_cents: 0 };
  if (fee <= 0) return summary;
  const rows = await db.query<{ id: string; member_id: string; balance_cents: string }>("SELECT id, member_id, balance_cents FROM credit_accounts WHERE status = 'active' AND product = 'credit_plus' AND member_id IS NOT NULL ORDER BY id");
  for (const row of rows.rows) {
    const key = `creditplusfee:${period}:${row.id}`;
    await db.tx(async (q) => {
      const prev = await q.query("SELECT 1 FROM ledger_tx WHERE idempotency_key = $1", [key]);
      if (prev.rows[0]) return;
      const accounts = await q.query<AccountRow>(
        "SELECT * FROM accounts WHERE member_id = $1 AND status = 'open' AND kind IN ('checking','savings') ORDER BY CASE kind WHEN 'checking' THEN 0 ELSE 1 END, opened_at, id",
        [row.member_id],
      );
      const payer = accounts.rows.find((a) => Number(a.balance_cents) >= fee);
      if (payer) {
        const res = await post(q, {
          kind: "credit_plus_fee",
          memo: `Credit Card Plus monthly fee ${period}`,
          legs: [{ account: payer.id, amount: -fee }, { account: GL.fees, amount: fee }],
          idempotencyKey: key,
          actor: { type: "system", id: "fees" },
          now,
        });
        if (!res.replayed) {
          summary.charged++;
          summary.total_cents += fee;
          await notify(q, row.member_id, "credit_plus_fee", "Credit Card Plus monthly fee", `${formatMoney(fee)} was taken from ${payer.id} for your Credit Card Plus.`);
        }
        return;
      }
      const res = await post(q, {
        kind: "credit_plus_fee",
        memo: `Credit Card Plus monthly fee ${period}`,
        legs: [{ account: GL.creditReceivable, amount: -fee }, { account: GL.fees, amount: fee }],
        idempotencyKey: key,
        actor: { type: "system", id: "fees" },
        now,
      });
      if (!res.replayed) {
        await q.query("UPDATE credit_accounts SET balance_cents = balance_cents + $2 WHERE id = $1", [row.id, fee]);
        summary.charged++;
        summary.total_cents += fee;
        await notify(q, row.member_id, "credit_plus_fee", "Credit Card Plus monthly fee", `No open account had ${formatMoney(fee)} free, so the Credit Card Plus fee went on your credit balance.`);
      }
    });
  }
  return summary;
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
      const month = today.slice(0, 7);

      await safely("interest", async () => {
        const last = await lastRun(db, "interest");
        if (last && utcDate(last) === today) return null;
        const res = await runInterest(db, now);
        await markRun(db, "interest", now);
        return `interest ${res.date}: ${res.accounts} accounts, ${res.total_cents} cents`;
      });

      await safely("deposits", async () => {
        const last = await lastRun(db, "deposits");
        if (last && utcDate(last) === today) return null;
        const res = await runTermDeposits(db, now);
        await markRun(db, "deposits", now);
        return `term deposits: ${res.processed} matured`;
      });

      await safely("loans", async () => {
        const last = await lastRun(db, "loans");
        if (last && utcDate(last) === today) return null;
        const res = await runLoanDaily(db, now);
        await markRun(db, "loans", now);
        return res.attempted > 0 || res.missed > 0 ? `loans: ${res.paid} paid, ${res.missed} missed, ${res.defaulted} defaulted` : null;
      });

      await safely("monthly_fees", async () => {
        const last = await lastRun(db, "monthly_fees");
        if (now.getUTCDate() !== 1 || (last && utcDate(last).slice(0, 7) === month)) return null;
        const res = await runMonthlyFees(db, now);
        await markRun(db, "monthly_fees", now);
        return `monthly fees ${res.period}: ${res.charged} charged, ${res.skipped} skipped`;
      });

      await safely("credit_plus_fees", async () => {
        const last = await lastRun(db, "credit_plus_fees");
        if (now.getUTCDate() !== 1 || (last && utcDate(last).slice(0, 7) === month)) return null;
        const res = await runCreditPlusFees(db, now);
        await markRun(db, "credit_plus_fees", now);
        return `credit plus fees ${res.period}: ${res.charged} charged`;
      });

      await safely("credit", async () => {
        const last = await lastRun(db, "credit");
        if (last && utcDate(last) === today) return null;
        const res = await runCreditStatements(db, now);
        await markRun(db, "credit", now);
        return `credit statements: ${res.statements}, interest ${res.interest_cents} cents, late fees ${res.late_fees}`;
      });

      await safely("monthly_statements", async () => {
        const last = await lastRun(db, "monthly_statements");
        const due = now.getUTCDate() === 1 && (!last || utcDate(last).slice(0, 7) !== month);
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
