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

ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS recurrence_id UUID REFERENCES transaction_recurrences(id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_transactions_recurrence_occurrence
  ON transactions(recurrence_id, occurred_on)
  WHERE recurrence_id IS NOT NULL;
