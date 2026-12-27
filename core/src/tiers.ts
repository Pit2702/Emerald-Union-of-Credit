import type { Queryable } from "./db.js";

export interface TierRow {
  id: string;
  name: string;
  rank: number;
  monthly_fee_cents: number;
  savings_bonus_bps: number;
  transfer_limit_day_cents: number;
  debit_daily_limit_cents: number;
  credit_limit_cents: number;
  credit_apr_bps: number;
  min_deposit_cents: number;
  auto: boolean;
}

export const DEFAULT_TIERS: TierRow[] = [
  {
    id: "member",
    name: "Member",
    rank: 10,
    monthly_fee_cents: 0,
    savings_bonus_bps: 0,
    transfer_limit_day_cents: 1_000_000,
    debit_daily_limit_cents: 200_000,
    credit_limit_cents: 50_000,
    credit_apr_bps: 2299,
    min_deposit_cents: 0,
    auto: true,
  },
  {
    id: "preferred",
    name: "Preferred",
    rank: 20,
    monthly_fee_cents: 500,
    savings_bonus_bps: 200,
    transfer_limit_day_cents: 10_000_000,
    debit_daily_limit_cents: 2_000_000,
    credit_limit_cents: 500_000,
    credit_apr_bps: 1899,
    min_deposit_cents: 1_000_000,
    auto: true,
  },
  {
    id: "private",
    name: "Private",
    rank: 30,
    monthly_fee_cents: 2500,
    savings_bonus_bps: 400,
    transfer_limit_day_cents: 1_000_000_000,
    debit_daily_limit_cents: 10_000_000,
    credit_limit_cents: 5_000_000,
    credit_apr_bps: 1499,
    min_deposit_cents: 10_000_000,
    auto: true,
  },
  {
    id: "business",
    name: "Business",
    rank: 40,
    monthly_fee_cents: 1500,
    savings_bonus_bps: 100,
    transfer_limit_day_cents: 100_000_000,
    debit_daily_limit_cents: 20_000_000,
    credit_limit_cents: 2_500_000,
    credit_apr_bps: 1799,
    min_deposit_cents: 0,
    auto: false,
  },
];

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  base_savings_apr_bps: 2400,
  base_checking_apr_bps: 360,
  transfer_fee_bps: 0,
  note_denominations_cents: [100, 500, 1000, 5000, 10000, 50000, 100000],
  note_series: "2027",
  cheque_series: "2027",
  resend_api_key: "",
};

export interface TierView {
  id: string;
  name: string;
  rank: number;
  monthly_fee_cents: number;
  savings_bonus_bps: number;
  transfer_limit_day_cents: number;
  debit_daily_limit_cents: number;
  credit_limit_cents: number;
  credit_apr_bps: number;
  min_deposit_cents: number;
  auto: boolean;
}

export function toTierView(row: Record<string, unknown>): TierView {
  return {
    id: String(row.id),
    name: String(row.name),
    rank: Number(row.rank),
    monthly_fee_cents: Number(row.monthly_fee_cents),
    savings_bonus_bps: Number(row.savings_bonus_bps),
    transfer_limit_day_cents: Number(row.transfer_limit_day_cents),
    debit_daily_limit_cents: Number(row.debit_daily_limit_cents),
    credit_limit_cents: Number(row.credit_limit_cents),
    credit_apr_bps: Number(row.credit_apr_bps),
    min_deposit_cents: Number(row.min_deposit_cents),
    auto: Boolean(row.auto),
  };
}

export async function seedTiers(q: Queryable): Promise<void> {
  for (const t of DEFAULT_TIERS) {
    await q.query(
      "INSERT INTO tiers (id, name, rank, monthly_fee_cents, savings_bonus_bps, transfer_limit_day_cents, debit_daily_limit_cents, credit_limit_cents, credit_apr_bps, min_deposit_cents, auto) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING",
      [t.id, t.name, t.rank, t.monthly_fee_cents, t.savings_bonus_bps, t.transfer_limit_day_cents, t.debit_daily_limit_cents, t.credit_limit_cents, t.credit_apr_bps, t.min_deposit_cents, t.auto],
    );
  }
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await q.query("INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO NOTHING", [key, JSON.stringify(value)]);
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
  if (!current) return Promise.reject(Object.assign(new Error("Tier not found"), { status: 404 }));
  const next = { ...current, ...fields };
  await q.query(
    "UPDATE tiers SET name = $2, rank = $3, monthly_fee_cents = $4, savings_bonus_bps = $5, transfer_limit_day_cents = $6, debit_daily_limit_cents = $7, credit_limit_cents = $8, credit_apr_bps = $9, min_deposit_cents = $10, auto = $11, updated_at = now() WHERE id = $1",
    [id, next.name, next.rank, next.monthly_fee_cents, next.savings_bonus_bps, next.transfer_limit_day_cents, next.debit_daily_limit_cents, next.credit_limit_cents, next.credit_apr_bps, next.min_deposit_cents, next.auto],
  );
  return next;
}
