CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS families (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE RESTRICT,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS family_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_family_status ON users(family_id, status);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_name VARCHAR(100),
  platform VARCHAR(20) NOT NULL DEFAULT 'unknown',
  ip_address INET,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  rotated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  replaced_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS family_preferences (
  family_id UUID PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE,
  theme VARCHAR(20) NOT NULL DEFAULT 'automatic',
  privacy_mode BOOLEAN NOT NULL DEFAULT false,
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  locale VARCHAR(10) NOT NULL DEFAULT 'pt-BR',
  notifications_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('income', 'expense')),
  icon VARCHAR(50),
  color VARCHAR(7),
  sort_order INTEGER NOT NULL DEFAULT 0,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_family_name_kind
  ON categories(family_id, lower(name), kind);

CREATE TABLE IF NOT EXISTS balance_state (
  family_id UUID PRIMARY KEY REFERENCES families(id) ON DELETE RESTRICT,
  confirmed_balance NUMERIC(19,2) NOT NULL DEFAULT 0,
  version BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS balance_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE RESTRICT,
  transaction_id UUID,
  invoice_payment_id UUID,
  kind VARCHAR(30) NOT NULL,
  amount_delta NUMERIC(19,2) NOT NULL,
  balance_after NUMERIC(19,2) NOT NULL,
  description VARCHAR(500) NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transaction_recurrences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id),
  category_id UUID REFERENCES categories(id),
  name VARCHAR(255) NOT NULL,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('income', 'expense')),
  amount NUMERIC(19,2) NOT NULL CHECK (amount > 0),
  business_day_number SMALLINT NOT NULL CHECK (business_day_number BETWEEN 1 AND 5),
  starts_on DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transaction_recurrences_family_status
  ON transaction_recurrences(family_id, status);

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES users(id),
  category_id UUID REFERENCES categories(id),
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('income', 'expense')),
  status VARCHAR(20) NOT NULL CHECK (status IN ('planned', 'confirmed', 'cancelled')),
  source_type VARCHAR(30) NOT NULL,
  source_id UUID,
  installment_number INTEGER,
  installments_count INTEGER,
  description VARCHAR(500) NOT NULL,
  amount NUMERIC(19,2) NOT NULL CHECK (amount > 0),
  occurred_on DATE NOT NULL,
  affects_balance BOOLEAN NOT NULL DEFAULT true,
  paid_on DATE,
  card_purchase_id UUID,
  invoice_id UUID,
  subscription_id UUID,
  recurrence_id UUID REFERENCES transaction_recurrences(id),
  goal_id UUID,
  debt_id UUID,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CHECK (
    (status = 'planned' AND paid_on IS NULL)
    OR (status IN ('confirmed', 'cancelled'))
  )
);

CREATE INDEX IF NOT EXISTS idx_transactions_family_date ON transactions(family_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_family_status ON transactions(family_id, status, occurred_on);
CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions(category_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_transactions_recurrence_occurrence
  ON transactions(recurrence_id, occurred_on)
  WHERE recurrence_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS credit_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  last_four_digits VARCHAR(4),
  credit_limit NUMERIC(19,2) NOT NULL CHECK (credit_limit >= 0),
  closing_day SMALLINT NOT NULL CHECK (closing_day BETWEEN 1 AND 31),
  due_day SMALLINT NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  best_purchase_day SMALLINT CHECK (best_purchase_day BETWEEN 1 AND 31),
  color VARCHAR(7),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS card_purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  credit_card_id UUID NOT NULL REFERENCES credit_cards(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES users(id),
  category_id UUID REFERENCES categories(id),
  description VARCHAR(500) NOT NULL,
  total_amount NUMERIC(19,2) NOT NULL CHECK (total_amount > 0),
  purchase_date DATE NOT NULL,
  installments_count INTEGER NOT NULL DEFAULT 1 CHECK (installments_count > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS card_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  credit_card_id UUID NOT NULL REFERENCES credit_cards(id) ON DELETE RESTRICT,
  reference_month CHAR(7) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  closing_date DATE NOT NULL,
  due_date DATE NOT NULL,
  total_amount NUMERIC(19,2) NOT NULL DEFAULT 0,
  paid_amount NUMERIC(19,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(credit_card_id, reference_month)
);

CREATE TABLE IF NOT EXISTS card_installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id UUID NOT NULL REFERENCES card_purchases(id) ON DELETE CASCADE,
  invoice_id UUID REFERENCES card_invoices(id),
  installment_number INTEGER NOT NULL,
  amount NUMERIC(19,2) NOT NULL CHECK (amount > 0),
  due_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled',
  anticipated_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  UNIQUE(purchase_id, installment_number)
);

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS card_purchase_id UUID REFERENCES card_purchases(id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS invoice_id UUID REFERENCES card_invoices(id);

CREATE TABLE IF NOT EXISTS invoice_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL REFERENCES card_invoices(id) ON DELETE RESTRICT,
  paid_by UUID NOT NULL REFERENCES users(id),
  amount NUMERIC(19,2) NOT NULL CHECK (amount > 0),
  paid_on DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'paid',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  category_id UUID REFERENCES categories(id),
  name VARCHAR(255) NOT NULL,
  amount NUMERIC(19,2) NOT NULL CHECK (amount > 0),
  periodicity VARCHAR(20) NOT NULL,
  next_charge_on DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  paused_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id),
  title VARCHAR(255) NOT NULL,
  description TEXT,
  event_type VARCHAR(30) NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE,
  source_type VARCHAR(30),
  source_id UUID,
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  target_amount NUMERIC(19,2) NOT NULL CHECK (target_amount > 0),
  current_amount NUMERIC(19,2) NOT NULL DEFAULT 0,
  deadline DATE,
  icon VARCHAR(50),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS goal_contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id UUID NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  transaction_id UUID REFERENCES transactions(id),
  amount NUMERIC(19,2) NOT NULL CHECK (amount > 0),
  contributed_on DATE NOT NULL,
  contributed_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  category VARCHAR(50) NOT NULL,
  acquisition_date DATE,
  acquisition_cost NUMERIC(19,2),
  current_value NUMERIC(19,2) NOT NULL CHECK (current_value >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS asset_valuations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  value NUMERIC(19,2) NOT NULL CHECK (value >= 0),
  valued_on DATE NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS investments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  institution VARCHAR(100),
  kind VARCHAR(50) NOT NULL,
  current_value NUMERIC(19,2) NOT NULL CHECK (current_value >= 0),
  contribution_total NUMERIC(19,2) NOT NULL DEFAULT 0,
  started_on DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS debts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  kind VARCHAR(50) NOT NULL,
  principal_amount NUMERIC(19,2) NOT NULL CHECK (principal_amount >= 0),
  current_balance NUMERIC(19,2) NOT NULL CHECK (current_balance >= 0),
  interest_rate NUMERIC(7,4),
  monthly_payment NUMERIC(19,2),
  due_day SMALLINT CHECK (due_day BETWEEN 1 AND 31),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS debt_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  debt_id UUID NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
  transaction_id UUID REFERENCES transactions(id),
  amount NUMERIC(19,2) NOT NULL CHECK (amount > 0),
  paid_on DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wealth_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  assets_total NUMERIC(19,2) NOT NULL,
  investments_total NUMERIC(19,2) NOT NULL,
  debts_total NUMERIC(19,2) NOT NULL,
  net_worth NUMERIC(19,2) NOT NULL,
  calculated_on DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(family_id, calculated_on)
);

CREATE TABLE IF NOT EXISTS financial_health_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  savings_capacity NUMERIC(5,2),
  income_commitment NUMERIC(5,2),
  emergency_reserve NUMERIC(5,2),
  budget_organization NUMERIC(5,2),
  debt_exposure NUMERIC(5,2),
  total_score NUMERIC(5,2),
  calculation_metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token VARCHAR(255) NOT NULL UNIQUE,
  platform VARCHAR(20) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL REFERENCES families(id) ON DELETE RESTRICT,
  actor_user_id UUID REFERENCES users(id),
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(100) NOT NULL,
  entity_id UUID NOT NULL,
  before_json JSONB,
  after_json JSONB,
  correlation_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
