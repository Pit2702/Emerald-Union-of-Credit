export const SCHEMA_VERSION = 9;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version int PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS tiers (
  id text PRIMARY KEY,
  name text NOT NULL,
  rank int NOT NULL,
  monthly_fee_cents bigint NOT NULL DEFAULT 0,
  savings_bonus_bps int NOT NULL DEFAULT 0,
  transfer_limit_day_cents bigint NOT NULL,
  debit_daily_limit_cents bigint NOT NULL,
  credit_limit_cents bigint NOT NULL,
  credit_apr_bps int NOT NULL,
  min_deposit_cents bigint NOT NULL DEFAULT 0,
  auto boolean NOT NULL DEFAULT true,
  savings_monthly_fee_cents bigint NOT NULL DEFAULT 0,
  checking_apr_bps int NOT NULL DEFAULT 0,
  savings_apr_bps int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tiers ADD COLUMN IF NOT EXISTS savings_monthly_fee_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE tiers ADD COLUMN IF NOT EXISTS checking_apr_bps int NOT NULL DEFAULT 0;
ALTER TABLE tiers ADD COLUMN IF NOT EXISTS savings_apr_bps int NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS members (
  id text PRIMARY KEY,
  handle text NOT NULL UNIQUE,
  email text UNIQUE,
  mc_name text,
  password_hash text NOT NULL,
  tier_id text NOT NULL REFERENCES tiers(id),
  tier_override text REFERENCES tiers(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
  totp_secret text,
  totp_activated boolean NOT NULL DEFAULT false,
  credit_score int NOT NULL DEFAULT 600,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE members ADD COLUMN IF NOT EXISTS credit_score int NOT NULL DEFAULT 600;

CREATE TABLE IF NOT EXISTS staff (
  id text PRIMARY KEY,
  handle text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('teller','manager','auditor','admin')),
  totp_secret text NOT NULL,
  totp_activated boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS corporations (
  id text PRIMARY KEY,
  name text NOT NULL,
  registration text NOT NULL UNIQUE,
  industry text NOT NULL DEFAULT '',
  sector text NOT NULL DEFAULT 'retail',
  tier_id text NOT NULL REFERENCES tiers(id),
  treasury_account_id text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS accounts (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('checking','savings','gl')),
  member_id text REFERENCES members(id),
  corporation_id text REFERENCES corporations(id),
  tier_id text REFERENCES tiers(id),
  name text NOT NULL,
  balance_cents bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','frozen','closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CHECK (kind = 'gl' OR member_id IS NOT NULL OR corporation_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS accounts_member_idx ON accounts(member_id);
CREATE INDEX IF NOT EXISTS accounts_corp_idx ON accounts(corporation_id);

CREATE TABLE IF NOT EXISTS corporation_officers (
  corporation_id text NOT NULL REFERENCES corporations(id),
  member_id text NOT NULL REFERENCES members(id),
  role text NOT NULL CHECK (role IN ('director','treasurer','employee')),
  title text NOT NULL DEFAULT '',
  since timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (corporation_id, member_id)
);

CREATE TABLE IF NOT EXISTS ledger_state (
  id int PRIMARY KEY CHECK (id = 1),
  seq bigint NOT NULL,
  head_hash text NOT NULL
);
INSERT INTO ledger_state (id, seq, head_hash) VALUES (1, 0, repeat('0', 64)) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS ledger_tx (
  seq bigint PRIMARY KEY,
  id text NOT NULL UNIQUE,
  kind text NOT NULL,
  memo text NOT NULL DEFAULT '',
  idempotency_key text UNIQUE,
  idempotency_hash text,
  actor_type text,
  actor_id text,
  prev_hash text NOT NULL,
  hash text NOT NULL,
  entry_count int NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id bigserial PRIMARY KEY,
  tx_seq bigint NOT NULL REFERENCES ledger_tx(seq),
  tx_id text NOT NULL,
  account_id text NOT NULL REFERENCES accounts(id),
  amount_cents bigint NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_entries_account_idx ON ledger_entries(account_id, id DESC);
CREATE INDEX IF NOT EXISTS ledger_entries_tx_idx ON ledger_entries(tx_seq);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  subject_type text NOT NULL CHECK (subject_type IN ('member','staff')),
  subject_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_subject_idx ON sessions(subject_type, subject_id);

CREATE TABLE IF NOT EXISTS devices (
  id text PRIMARY KEY,
  kind text NOT NULL,
  label text NOT NULL,
  owner_type text,
  owner_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','active','revoked')),
  pair_code text NOT NULL,
  pair_code_expires timestamptz NOT NULL,
  claim_hash text NOT NULL,
  token_hash text UNIQUE,
  approved_by_type text,
  approved_by_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  last_seen_at timestamptz
);
CREATE INDEX IF NOT EXISTS devices_pair_code_idx ON devices(pair_code);

CREATE TABLE IF NOT EXISTS credit_accounts (
  id text PRIMARY KEY,
  member_id text REFERENCES members(id),
  corporation_id text REFERENCES corporations(id),
  credit_limit_cents bigint NOT NULL,
  apr_bps int NOT NULL,
  statement_day int NOT NULL CHECK (statement_day BETWEEN 1 AND 28),
  balance_cents bigint NOT NULL DEFAULT 0,
  product text NOT NULL DEFAULT 'credit' CHECK (product IN ('credit','credit_plus')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  CHECK (member_id IS NOT NULL OR corporation_id IS NOT NULL)
);
ALTER TABLE credit_accounts ADD COLUMN IF NOT EXISTS product text NOT NULL DEFAULT 'credit';

CREATE TABLE IF NOT EXISTS credit_applications (
  id text PRIMARY KEY,
  member_id text NOT NULL REFERENCES members(id),
  product text NOT NULL CHECK (product IN ('credit','credit_plus')),
  requested_limit_cents bigint NOT NULL CHECK (requested_limit_cents > 0),
  approved_limit_cents bigint,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','offered','approved','declined','withdrawn')),
  staff_note text NOT NULL DEFAULT '',
  decided_by text,
  decided_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_applications_member_idx ON credit_applications(member_id, created_at DESC);

CREATE TABLE IF NOT EXISTS account_type_applications (
  id text PRIMARY KEY,
  member_id text NOT NULL REFERENCES members(id),
  requested_type_id text NOT NULL REFERENCES tiers(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined','withdrawn')),
  staff_note text NOT NULL DEFAULT '',
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_type_applications_member_idx ON account_type_applications(member_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cards (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('debit','credit','credit_plus')),
  label text NOT NULL DEFAULT '',
  account_id text REFERENCES accounts(id),
  credit_account_id text REFERENCES credit_accounts(id),
  member_id text REFERENCES members(id),
  corporation_id text REFERENCES corporations(id),
  number_cipher text NOT NULL,
  number_hash text,
  last4 text NOT NULL,
  exp_month int NOT NULL,
  exp_year int NOT NULL,
  cvv_cipher text NOT NULL,
  pin_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','cancelled')),
  daily_limit_cents bigint NOT NULL DEFAULT 0,
  disk_key_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  CHECK ((kind = 'debit' AND account_id IS NOT NULL) OR (kind IN ('credit','credit_plus') AND credit_account_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS cards_number_hash_idx ON cards(number_hash);
ALTER TABLE cards ADD COLUMN IF NOT EXISTS number_hash text;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS disk_key_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS cards_disk_key_hash_idx ON cards(disk_key_hash);
ALTER TABLE cards DROP CONSTRAINT IF EXISTS cards_kind_check;
ALTER TABLE cards ADD CONSTRAINT cards_kind_check CHECK (kind IN ('debit','credit','credit_plus'));
ALTER TABLE cards DROP CONSTRAINT IF EXISTS cards_check;
ALTER TABLE cards ADD CONSTRAINT cards_check CHECK ((kind = 'debit' AND account_id IS NOT NULL) OR (kind IN ('credit','credit_plus') AND credit_account_id IS NOT NULL));

CREATE TABLE IF NOT EXISTS card_holds (
  id text PRIMARY KEY,
  card_id text NOT NULL REFERENCES cards(id),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  merchant text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  settled_tx_id text
);

CREATE TABLE IF NOT EXISTS notes (
  serial text PRIMARY KEY,
  denomination_cents bigint NOT NULL CHECK (denomination_cents > 0),
  series text NOT NULL,
  issuer_account_id text REFERENCES accounts(id),
  member_id text,
  status text NOT NULL DEFAULT 'outstanding' CHECK (status IN ('outstanding','redeemed','void')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  redeemed_at timestamptz,
  redeemed_account_id text REFERENCES accounts(id),
  issue_tx_id text,
  sig text NOT NULL
);
ALTER TABLE notes ADD COLUMN IF NOT EXISTS issue_tx_id text;
CREATE INDEX IF NOT EXISTS notes_issue_tx_idx ON notes(issue_tx_id);

CREATE TABLE IF NOT EXISTS cheques (
  id text PRIMARY KEY,
  issuer_account_id text NOT NULL REFERENCES accounts(id),
  payee_handle text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  memo text NOT NULL DEFAULT '',
  series text NOT NULL,
  status text NOT NULL DEFAULT 'outstanding' CHECK (status IN ('outstanding','cleared','void','expired')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz,
  clearing_account_id text REFERENCES accounts(id),
  sig text NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id text PRIMARY KEY,
  corporation_id text NOT NULL REFERENCES corporations(id),
  number text NOT NULL,
  customer_member_id text REFERENCES members(id),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  memo text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz,
  paid_at timestamptz,
  payment_tx_id text,
  UNIQUE (corporation_id, number)
);

CREATE TABLE IF NOT EXISTS notifications (
  id bigserial PRIMARY KEY,
  member_id text NOT NULL REFERENCES members(id),
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  channel text NOT NULL DEFAULT 'web' CHECK (channel IN ('web','email')),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS notifications_member_idx ON notifications(member_id, id DESC);

CREATE TABLE IF NOT EXISTS recurring (
  id text PRIMARY KEY,
  member_id text NOT NULL REFERENCES members(id),
  from_account_id text NOT NULL REFERENCES accounts(id),
  to_account_id text NOT NULL REFERENCES accounts(id),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  memo text NOT NULL DEFAULT '',
  interval_sec int NOT NULL,
  next_run_at timestamptz NOT NULL,
  remaining int NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS loans (
  id text PRIMARY KEY,
  member_id text NOT NULL REFERENCES members(id),
  account_id text NOT NULL REFERENCES accounts(id),
  principal_cents bigint NOT NULL,
  balance_cents bigint NOT NULL,
  apr_bps int NOT NULL,
  collateral_cents bigint NOT NULL DEFAULT 0,
  interest_cents bigint NOT NULL DEFAULT 0,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);

CREATE TABLE IF NOT EXISTS certificates (
  id text PRIMARY KEY,
  member_id text NOT NULL REFERENCES members(id),
  source_account_id text NOT NULL REFERENCES accounts(id),
  principal_cents bigint NOT NULL,
  apr_bps int NOT NULL,
  term_days int NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  matures_at timestamptz NOT NULL,
  redeemed_at timestamptz
);

CREATE TABLE IF NOT EXISTS statements (
  id text PRIMARY KEY,
  account_id text NOT NULL REFERENCES accounts(id),
  period_start date NOT NULL,
  period_end date NOT NULL,
  opening_cents bigint NOT NULL,
  closing_cents bigint NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, period_start)
);

CREATE TABLE IF NOT EXISTS job_runs (
  name text PRIMARY KEY,
  last_run_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_statements (
  id text PRIMARY KEY,
  credit_account_id text NOT NULL REFERENCES credit_accounts(id),
  period_start date NOT NULL,
  period_end date NOT NULL,
  statement_balance_cents bigint NOT NULL,
  minimum_due_cents bigint NOT NULL,
  due_at timestamptz NOT NULL,
  paid_cents bigint NOT NULL DEFAULT 0,
  interest_charged_cents bigint NOT NULL DEFAULT 0,
  scored_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (credit_account_id, period_start)
);
ALTER TABLE credit_statements ADD COLUMN IF NOT EXISTS interest_charged_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE credit_statements ADD COLUMN IF NOT EXISTS scored_at timestamptz;

CREATE TABLE IF NOT EXISTS card_tx (
  id text PRIMARY KEY,
  card_id text NOT NULL REFERENCES cards(id),
  kind text NOT NULL CHECK (kind IN ('purchase','payment','refund','cash_advance')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  merchant_account_id text REFERENCES accounts(id),
  credit_account_id text REFERENCES credit_accounts(id),
  tx_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS card_tx_card_idx ON card_tx(card_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id text PRIMARY KEY,
  member_id text NOT NULL REFERENCES members(id),
  subject text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  priority boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS support_tickets_member_idx ON support_tickets(member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS support_tickets_status_idx ON support_tickets(status, priority DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS support_messages (
  id bigserial PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES support_tickets(id),
  author_type text NOT NULL CHECK (author_type IN ('member','staff')),
  author_id text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_messages_ticket_idx ON support_messages(ticket_id, id ASC);

CREATE TABLE IF NOT EXISTS email_outbox (
  id bigserial PRIMARY KEY,
  to_email text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS email_outbox_status_idx ON email_outbox(status, id);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id text PRIMARY KEY,
  corporation_id text NOT NULL REFERENCES corporations(id),
  actor_member_id text NOT NULL REFERENCES members(id),
  total_cents bigint NOT NULL,
  recipient_count int NOT NULL,
  tx_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE cards ADD COLUMN IF NOT EXISTS pin_changes int NOT NULL DEFAULT 0;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS pin_fails int NOT NULL DEFAULT 0;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS pin_locked boolean NOT NULL DEFAULT false;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS atm_daily_limit_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS disk_written_at timestamptz;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS disk_written_by text;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS disk_written_label text;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS express_pay_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS express_pay_streak int NOT NULL DEFAULT 0;
ALTER TABLE card_tx DROP CONSTRAINT IF EXISTS card_tx_kind_check;
ALTER TABLE card_tx ADD CONSTRAINT card_tx_kind_check CHECK (kind IN ('purchase','payment','refund','cash_advance','withdrawal'));

ALTER TABLE devices ADD COLUMN IF NOT EXISTS location text NOT NULL DEFAULT '';
ALTER TABLE devices ADD COLUMN IF NOT EXISTS app_version text NOT NULL DEFAULT '';
ALTER TABLE devices ADD COLUMN IF NOT EXISTS self_test jsonb;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS self_test_at timestamptz;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS rekey_requested boolean NOT NULL DEFAULT false;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS corporation_id text REFERENCES corporations(id);
ALTER TABLE devices ADD COLUMN IF NOT EXISTS suspended boolean NOT NULL DEFAULT false;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS suspended_at timestamptz;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS suspended_by text;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS update_requested boolean NOT NULL DEFAULT false;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS update_version text;

ALTER TABLE cheques ALTER COLUMN payee_handle DROP NOT NULL;
ALTER TABLE cheques ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'certified';
ALTER TABLE cheques DROP CONSTRAINT IF EXISTS cheques_kind_check;
ALTER TABLE cheques ADD CONSTRAINT cheques_kind_check CHECK (kind IN ('personal','certified'));

ALTER TABLE corporations ADD COLUMN IF NOT EXISTS public_leaderboard boolean NOT NULL DEFAULT false;
ALTER TABLE corporations ADD COLUMN IF NOT EXISTS sector text NOT NULL DEFAULT 'retail';

CREATE TABLE IF NOT EXISTS vending_products (
  id text PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id),
  corporation_id text NOT NULL REFERENCES corporations(id),
  name text NOT NULL,
  price_cents bigint NOT NULL CHECK (price_cents > 0),
  stock int NOT NULL DEFAULT 0 CHECK (stock >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vending_products_device_idx ON vending_products(device_id);
CREATE INDEX IF NOT EXISTS vending_products_corp_idx ON vending_products(corporation_id);

CREATE TABLE IF NOT EXISTS vending_sales (
  id text PRIMARY KEY,
  product_id text NOT NULL REFERENCES vending_products(id),
  device_id text NOT NULL REFERENCES devices(id),
  corporation_id text NOT NULL REFERENCES corporations(id),
  card_id text NOT NULL REFERENCES cards(id),
  member_id text REFERENCES members(id),
  item_name text NOT NULL,
  amount_cents bigint NOT NULL,
  tx_id text NOT NULL,
  pickup_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vending_sales_corp_idx ON vending_sales(corporation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vending_sales_device_idx ON vending_sales(device_id, created_at DESC);

CREATE TABLE IF NOT EXISTS events (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  member_id text,
  staff boolean NOT NULL DEFAULT false,
  device_kind text,
  device_id text,
  source text NOT NULL DEFAULT 'web',
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_member_idx ON events(member_id, id DESC);
CREATE INDEX IF NOT EXISTS events_device_idx ON events(device_kind, device_id, id);

CREATE TABLE IF NOT EXISTS alerts (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  severity text NOT NULL DEFAULT 'warn',
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  member_id text,
  card_id text,
  account_id text,
  device_id text,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by text
);
CREATE INDEX IF NOT EXISTS alerts_status_idx ON alerts(status, id DESC);

ALTER TABLE certificates ADD COLUMN IF NOT EXISTS paid_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS early_withdrawn_at timestamptz;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS penalty_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS payout_account_id text REFERENCES accounts(id);
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS certificate_requested_at timestamptz;
ALTER TABLE certificates ADD COLUMN IF NOT EXISTS certificate_fee_cents bigint NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS certificates_member_idx ON certificates(member_id, opened_at DESC);

ALTER TABLE loans ALTER COLUMN member_id DROP NOT NULL;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS corporation_id text REFERENCES corporations(id);
ALTER TABLE loans ADD COLUMN IF NOT EXISTS applying_member_id text REFERENCES members(id);
ALTER TABLE loans ADD COLUMN IF NOT EXISTS product text NOT NULL DEFAULT 'personal';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending_review';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS term_months int NOT NULL DEFAULT 12;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT '';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS payout_method text NOT NULL DEFAULT 'checking';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS payment_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS accrued_interest_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS fees_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS missed_payments int NOT NULL DEFAULT 0;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS on_time_payments int NOT NULL DEFAULT 0;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS next_due_at timestamptz;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS disbursed_at timestamptz;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS last_accrual_date date;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS defaulted_at timestamptz;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS plan_note text NOT NULL DEFAULT '';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS staff_note text NOT NULL DEFAULT '';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS cheque_id text;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS pause_months_used int NOT NULL DEFAULT 0;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS pause_year int;
ALTER TABLE corporations ADD COLUMN IF NOT EXISTS flagged boolean NOT NULL DEFAULT false;
ALTER TABLE cheques ADD COLUMN IF NOT EXISTS payee_corporation_id text REFERENCES corporations(id);
CREATE INDEX IF NOT EXISTS loans_member_idx ON loans(member_id, opened_at DESC);
CREATE INDEX IF NOT EXISTS loans_corp_idx ON loans(corporation_id, opened_at DESC);
CREATE INDEX IF NOT EXISTS loans_status_idx ON loans(status, next_due_at);

CREATE TABLE IF NOT EXISTS loan_schedule (
  id bigserial PRIMARY KEY,
  loan_id text NOT NULL REFERENCES loans(id),
  due_date date NOT NULL,
  payment_cents bigint NOT NULL,
  principal_paid_cents bigint NOT NULL DEFAULT 0,
  interest_paid_cents bigint NOT NULL DEFAULT 0,
  fee_paid_cents bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','missed','cancelled')),
  paid_at timestamptz,
  UNIQUE (loan_id, due_date)
);
CREATE INDEX IF NOT EXISTS loan_schedule_loan_idx ON loan_schedule(loan_id, due_date);

CREATE TABLE IF NOT EXISTS loan_payments (
  id text PRIMARY KEY,
  loan_id text NOT NULL REFERENCES loans(id),
  account_id text NOT NULL REFERENCES accounts(id),
  kind text NOT NULL,
  amount_cents bigint NOT NULL,
  principal_cents bigint NOT NULL DEFAULT 0,
  interest_cents bigint NOT NULL DEFAULT 0,
  fee_cents bigint NOT NULL DEFAULT 0,
  tx_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loan_payments_loan_idx ON loan_payments(loan_id, created_at DESC);

ALTER TABLE members ADD COLUMN IF NOT EXISTS debt_limit_override_cents bigint;
ALTER TABLE credit_accounts DROP CONSTRAINT IF EXISTS credit_accounts_product_check;
ALTER TABLE credit_accounts ADD CONSTRAINT credit_accounts_product_check CHECK (product IN ('credit','credit_plus','business_cashline'));
ALTER TABLE credit_applications ALTER COLUMN member_id DROP NOT NULL;
ALTER TABLE credit_applications ADD COLUMN IF NOT EXISTS corporation_id text REFERENCES corporations(id);
ALTER TABLE credit_applications ADD COLUMN IF NOT EXISTS applying_member_id text REFERENCES members(id);
ALTER TABLE credit_applications DROP CONSTRAINT IF EXISTS credit_applications_product_check;
ALTER TABLE credit_applications ADD CONSTRAINT credit_applications_product_check CHECK (product IN ('credit','credit_plus','business_cashline'));
CREATE INDEX IF NOT EXISTS credit_applications_corp_idx ON credit_applications(corporation_id, created_at DESC);
ALTER TABLE statements DROP CONSTRAINT IF EXISTS statements_account_id_period_start_key;
ALTER TABLE statements ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'monthly';
ALTER TABLE statements ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS statements_monthly_once ON statements(account_id, period_start) WHERE kind = 'monthly';
`;
