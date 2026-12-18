-- 004_patient_med_balance_and_fulfilled.sql
-- Track patient home medicine pill balance (stock_qty) and allow FULFILLED reservation status

ALTER TABLE patient_medicines
  ADD COLUMN IF NOT EXISTS stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0);

ALTER TABLE reservations
  DROP CONSTRAINT IF EXISTS reservations_status_check;

ALTER TABLE reservations
  ADD CONSTRAINT reservations_status_check
  CHECK (status IN ('PENDING', 'CONFIRMED', 'COMPLETED', 'FULFILLED', 'EXPIRED', 'CANCELLED'));
