ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS installment_number INTEGER,
  ADD COLUMN IF NOT EXISTS installments_count INTEGER;
