import type { Queryable } from "./db.js";

export interface TierRow {
  id: string;
  name: string;
  rank: number;
  monthly_fee_cents: number;
  savings_monthly_fee_cents: number;
  checking_apr_bps: number;
  savings_apr_bps: number;
  transfer_limit_day_cents: number;
  debit_daily_limit_cents: number;
  min_deposit_cents: number;
  auto: boolean;
}

export const PERSONAL_TYPES = ["freedom", "freedom_plus", "century"];

export const DEFAULT_TIERS: TierRow[] = [
  {
    id: "freedom",
    name: "Freedom Checking",
    rank: 10,
    monthly_fee_cents: 299,
    savings_monthly_fee_cents: 199,
    checking_apr_bps: 36,
    savings_apr_bps: 600,
    transfer_limit_day_cents: 1_000_000,
    debit_daily_limit_cents: 200_000,
    min_deposit_cents: 0,
    auto: false,
  },
  {
    id: "freedom_plus",
    name: "Freedom Plus",
    rank: 20,
    monthly_fee_cents: 999,
    savings_monthly_fee_cents: 199,
    checking_apr_bps: 36,
    savings_apr_bps: 600,
    transfer_limit_day_cents: 10_000_000,
    debit_daily_limit_cents: 2_000_000,
    min_deposit_cents: 0,
    auto: false,
  },
  {
    id: "century",
    name: "Century Checking",
    rank: 30,
    monthly_fee_cents: 4999,
    savings_monthly_fee_cents: 0,
    checking_apr_bps: 91,
    savings_apr_bps: 1130,
    transfer_limit_day_cents: 1_000_000_000,
    debit_daily_limit_cents: 10_000_000,
    min_deposit_cents: 0,
    auto: false,
  },
  {
    id: "business",
    name: "Business",
    rank: 40,
    monthly_fee_cents: 1099,
    savings_monthly_fee_cents: 0,
    checking_apr_bps: 36,
    savings_apr_bps: 600,
    transfer_limit_day_cents: 100_000_000,
    debit_daily_limit_cents: 20_000_000,
    min_deposit_cents: 0,
    auto: false,
  },
];

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  transfer_fee_bps: 0,
  note_denominations_cents: [100, 500, 1000, 5000, 10000, 50000, 100000],
  note_series: "2027",
  cheque_series: "2027",
  resend_api_key: "",
  credit_apr_bps: 1899,
  credit_card_max_cents: 500000,
  credit_plus_max_cents: 5000000,
  credit_plus_fee_cents: 2999,
  card_fee_cents: 1500,
  cash_advance_fee_bps: 500,
  cash_advance_min_fee_cents: 1000,
  credit_late_fee_cents: 1500,
  rush_cheque_fee_cents: 0,
  returned_payment_fee_cents: 0,
  atm_transfer_fee_cents: 100,
  pin_change_fee_cents: 100,
  notice_of_day: "",
  alert_cash_advance_cents: 50000,
};

export function checkingAccountName(typeId: string): string {
  if (typeId === "freedom_plus") return "Freedom Plus";
  if (typeId === "century") return "Century Checking";
  if (typeId === "business") return "Business Checking";
  return "Freedom Checking";
}

export function savingsAccountName(typeId: string): string {
  return typeId === "century" ? "Century Savings" : "Freedom Savings";
}

export interface TierView {
  id: string;
  name: string;
  rank: number;
  monthly_fee_cents: number;
  savings_monthly_fee_cents: number;
  checking_apr_bps: number;
  savings_apr_bps: number;
  transfer_limit_day_cents: number;
  debit_daily_limit_cents: number;
  min_deposit_cents: number;
  auto: boolean;
}

export function toTierView(row: Record<string, unknown>): TierView {
  return {
    id: String(row.id),
    name: String(row.name),
    rank: Number(row.rank),
    monthly_fee_cents: Number(row.monthly_fee_cents),
    savings_monthly_fee_cents: Number(row.savings_monthly_fee_cents),
    checking_apr_bps: Number(row.checking_apr_bps),
    savings_apr_bps: Number(row.savings_apr_bps),
    transfer_limit_day_cents: Number(row.transfer_limit_day_cents),
    debit_daily_limit_cents: Number(row.debit_daily_limit_cents),
    min_deposit_cents: Number(row.min_deposit_cents),
    auto: Boolean(row.auto),
  };
}

async function legacyAccountTypesMigration(q: Queryable): Promise<void> {
  const done = await getSetting<boolean>(q, "account_types_v12", false);
  if (done) return;
  const business = DEFAULT_TIERS.find((t) => t.id === "business")!;
  await q.query(
    "UPDATE tiers SET name = $2, rank = $3, monthly_fee_cents = $4, savings_monthly_fee_cents = $5, checking_apr_bps = $6, savings_apr_bps = $7, transfer_limit_day_cents = $8, debit_daily_limit_cents = $9, auto = false, updated_at = now() WHERE id = $1",
    ["business", business.name, business.rank, business.monthly_fee_cents, business.savings_monthly_fee_cents, business.checking_apr_bps, business.savings_apr_bps, business.transfer_limit_day_cents, business.debit_daily_limit_cents],
  );
  const map: [string, string][] = [["member", "freedom"], ["preferred", "freedom_plus"], ["private", "century"]];
  for (const [oldId, newId] of map) {
    await q.query("UPDATE members SET tier_id = $2 WHERE tier_id = $1", [oldId, newId]);
    await q.query("UPDATE members SET tier_override = $2 WHERE tier_override = $1", [oldId, newId]);
    await q.query("UPDATE accounts SET tier_id = $2 WHERE tier_id = $1", [oldId, newId]);
  }
  await q.query("UPDATE corporations SET tier_id = 'business' WHERE tier_id <> 'business'");
  await q.query(
    "UPDATE accounts a SET name = CASE WHEN a.kind = 'checking' THEN t.name WHEN COALESCE(m.tier_override, m.tier_id) = 'century' THEN 'Century Savings' ELSE 'Freedom Savings' END FROM members m JOIN tiers t ON t.id = COALESCE(m.tier_override, m.tier_id) WHERE a.member_id = m.id AND a.kind IN ('checking','savings')",
  );
  await q.query("UPDATE credit_accounts SET apr_bps = 1899, product = 'credit' WHERE status = 'active'");
  await q.query("DELETE FROM tiers WHERE id IN ('member','preferred','private')");
  await setSetting(q, "account_types_v12", true);
}

export async function seedTiers(q: Queryable): Promise<void> {
  await q.query("ALTER TABLE tiers ALTER COLUMN credit_limit_cents DROP NOT NULL");
  await q.query("ALTER TABLE tiers ALTER COLUMN credit_apr_bps DROP NOT NULL");
  await q.query("ALTER TABLE tiers ALTER COLUMN savings_bonus_bps DROP NOT NULL");
  for (const t of DEFAULT_TIERS) {
    await q.query(
      "INSERT INTO tiers (id, name, rank, monthly_fee_cents, savings_monthly_fee_cents, checking_apr_bps, savings_apr_bps, transfer_limit_day_cents, debit_daily_limit_cents, min_deposit_cents, auto) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING",
      [t.id, t.name, t.rank, t.monthly_fee_cents, t.savings_monthly_fee_cents, t.checking_apr_bps, t.savings_apr_bps, t.transfer_limit_day_cents, t.debit_daily_limit_cents, t.min_deposit_cents, t.auto],
    );
  }
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await q.query("INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO NOTHING", [key, JSON.stringify(value)]);
  }
  await legacyAccountTypesMigration(q);
  const feeDone = await getSetting<boolean>(q, "business_fee_v125", false);
  if (!feeDone) {
    await q.query("UPDATE tiers SET monthly_fee_cents = 1099, updated_at = now() WHERE id = 'business' AND monthly_fee_cents = 1500");
    await setSetting(q, "business_fee_v125", true);
  }
}

export async function listTiers(q: Queryable): Promise<TierView[]> {
  const rows = await q.query("SELECT * FROM tiers ORDER BY rank ASC");
  return rows.rows.map((r) => toTierView(r));
}

export async function getTier(q: Queryable, id: string): Promise<TierView | null> {
  const rows = await q.query("SELECT * FROM tiers WHERE id = $1", [id]);
  return rows.rows[0] ? toTierView(rows.rows[0]) : null;
}

export async function getSetting<T>(q: Queryable, key: string, fallback: T): Promise<T> {
  const rows = await q.query<{ value: T }>("SELECT value FROM settings WHERE key = $1", [key]);
  return rows.rows[0] ? rows.rows[0].value : fallback;
}

export async function setSetting(q: Queryable, key: string, value: unknown): Promise<void> {
  await q.query("INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, JSON.stringify(value)]);
}

export async function updateTier(q: Queryable, id: string, fields: Partial<Omit<TierRow, "id">>): Promise<TierView> {
  const current = await getTier(q, id);
  if (!current) return Promise.reject(Object.assign(new Error("Account type not found"), { status: 404 }));
  const next = { ...current, ...fields };
  await q.query(
    "UPDATE tiers SET name = $2, rank = $3, monthly_fee_cents = $4, savings_monthly_fee_cents = $5, checking_apr_bps = $6, savings_apr_bps = $7, transfer_limit_day_cents = $8, debit_daily_limit_cents = $9, min_deposit_cents = $10, auto = $11, updated_at = now() WHERE id = $1",
    [id, next.name, next.rank, next.monthly_fee_cents, next.savings_monthly_fee_cents, next.checking_apr_bps, next.savings_apr_bps, next.transfer_limit_day_cents, next.debit_daily_limit_cents, next.min_deposit_cents, next.auto],
  );
  return next;
}
