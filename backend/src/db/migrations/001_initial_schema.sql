-- 001_initial_schema.sql
-- Core schema for Local Medicine Availability and Reminder App (medifind-remind)

CREATE TABLE IF NOT EXISTS users (
  user_id SERIAL PRIMARY KEY,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(255) UNIQUE,
  phone VARCHAR(30) UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('PATIENT', 'CAREGIVER', 'PHARMACIST', 'ADMIN')),
  fcm_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_users_email_or_phone CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

CREATE TABLE IF NOT EXISTS caregiver_links (
  link_id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  caregiver_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_caregiver_patient UNIQUE (patient_id, caregiver_id),
  CONSTRAINT chk_distinct_patient_caregiver CHECK (patient_id <> caregiver_id)
);

CREATE INDEX IF NOT EXISTS idx_caregiver_links_patient ON caregiver_links (patient_id, status);
CREATE INDEX IF NOT EXISTS idx_caregiver_links_caregiver ON caregiver_links (caregiver_id, status);

CREATE TABLE IF NOT EXISTS pharmacies (
  pharmacy_id SERIAL PRIMARY KEY,
  owner_id INTEGER NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
  pharmacy_name VARCHAR(200) NOT NULL,
  license_number VARCHAR(100) NOT NULL UNIQUE,
  address TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  phone VARCHAR(30),
  verification_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'APPROVED', 'REJECTED')),
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pharmacies_status ON pharmacies (verification_status);
CREATE INDEX IF NOT EXISTS idx_pharmacies_coords ON pharmacies (latitude, longitude);

CREATE TABLE IF NOT EXISTS medicines (
  medicine_id SERIAL PRIMARY KEY,
  brand_name VARCHAR(200) NOT NULL,
  generic_salt VARCHAR(200) NOT NULL,
  dosage_form VARCHAR(100) NOT NULL,
  strength VARCHAR(100) NOT NULL,
  manufacturer VARCHAR(200) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_medicine_identity UNIQUE (brand_name, strength, dosage_form)
);

CREATE INDEX IF NOT EXISTS idx_medicines_brand_lower ON medicines (LOWER(brand_name));
CREATE INDEX IF NOT EXISTS idx_medicines_salt_lower ON medicines (LOWER(generic_salt));

CREATE TABLE IF NOT EXISTS pharmacy_inventory (
  inventory_id SERIAL PRIMARY KEY,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(pharmacy_id) ON DELETE CASCADE,
  medicine_id INTEGER NOT NULL REFERENCES medicines(medicine_id) ON DELETE RESTRICT,
  batch_number VARCHAR(100) NOT NULL,
  expiry_date DATE NOT NULL,
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  reserved_qty INTEGER NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_inventory_reserved_le_stock CHECK (reserved_qty <= stock_qty),
  CONSTRAINT uq_inventory_pharmacy_med_batch UNIQUE (pharmacy_id, medicine_id, batch_number)
);

CREATE INDEX IF NOT EXISTS idx_inventory_pharmacy ON pharmacy_inventory (pharmacy_id);
CREATE INDEX IF NOT EXISTS idx_inventory_medicine ON pharmacy_inventory (medicine_id);
CREATE INDEX IF NOT EXISTS idx_inventory_expiry ON pharmacy_inventory (expiry_date);

CREATE TABLE IF NOT EXISTS purchase_invoices (
  invoice_id SERIAL PRIMARY KEY,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(pharmacy_id) ON DELETE CASCADE,
  supplier_name VARCHAR(200) NOT NULL,
  invoice_number VARCHAR(120) NOT NULL,
  invoice_date DATE NOT NULL,
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_purchase_invoice_dedup UNIQUE (pharmacy_id, supplier_name, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_purchase_invoices_pharmacy ON purchase_invoices (pharmacy_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reservations (
  reservation_id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  inventory_id INTEGER NOT NULL REFERENCES pharmacy_inventory(inventory_id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'COMPLETED', 'EXPIRED', 'CANCELLED')),
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reservations_patient ON reservations (patient_id, reserved_at DESC);
CREATE INDEX IF NOT EXISTS idx_reservations_inventory ON reservations (inventory_id, status);
CREATE INDEX IF NOT EXISTS idx_reservations_expiry ON reservations (status, expires_at);

CREATE TABLE IF NOT EXISTS bills (
  bill_id SERIAL PRIMARY KEY,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(pharmacy_id) ON DELETE CASCADE,
  patient_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  customer_name VARCHAR(150),
  reservation_id INTEGER UNIQUE REFERENCES reservations(reservation_id) ON DELETE SET NULL,
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  billed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  idempotency_key VARCHAR(128) NOT NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_bills_pharmacy ON bills (pharmacy_id, billed_at DESC);

CREATE TABLE IF NOT EXISTS bill_items (
  bill_item_id SERIAL PRIMARY KEY,
  bill_id INTEGER NOT NULL REFERENCES bills(bill_id) ON DELETE CASCADE,
  inventory_id INTEGER NOT NULL REFERENCES pharmacy_inventory(inventory_id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0)
);

CREATE INDEX IF NOT EXISTS idx_bill_items_bill ON bill_items (bill_id);

CREATE TABLE IF NOT EXISTS stock_transactions (
  txn_id SERIAL PRIMARY KEY,
  inventory_id INTEGER NOT NULL REFERENCES pharmacy_inventory(inventory_id) ON DELETE CASCADE,
  type VARCHAR(30) NOT NULL CHECK (type IN ('PURCHASE_SCAN', 'MANUAL_REFILL', 'BILL_DEDUCTION', 'RESERVATION_HOLD', 'RESERVATION_RELEASE')),
  qty_change INTEGER NOT NULL,
  ref_id INTEGER,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_txns_inventory ON stock_transactions (inventory_id, created_at DESC);

CREATE TABLE IF NOT EXISTS patient_medicines (
  patient_med_id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  medicine_id INTEGER REFERENCES medicines(medicine_id) ON DELETE SET NULL,
  custom_medicine_name VARCHAR(200),
  dosage_instructions VARCHAR(255) NOT NULL,
  schedule_times TEXT[] NOT NULL DEFAULT '{}',
  expiry_date DATE,
  expiry_alert_sent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_patient_medicine_identity CHECK (medicine_id IS NOT NULL OR custom_medicine_name IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_patient_medicines_patient ON patient_medicines (patient_id);
CREATE INDEX IF NOT EXISTS idx_patient_medicines_expiry ON patient_medicines (expiry_date, expiry_alert_sent);

CREATE TABLE IF NOT EXISTS dose_logs (
  log_id SERIAL PRIMARY KEY,
  patient_med_id INTEGER NOT NULL REFERENCES patient_medicines(patient_med_id) ON DELETE CASCADE,
  scheduled_for TIMESTAMPTZ NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'TAKEN', 'SKIPPED')),
  reminder_sent BOOLEAN NOT NULL DEFAULT FALSE,
  acted_at TIMESTAMPTZ,
  acted_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  CONSTRAINT uq_dose_log_slot UNIQUE (patient_med_id, scheduled_for)
);

CREATE INDEX IF NOT EXISTS idx_dose_logs_med ON dose_logs (patient_med_id, scheduled_for DESC);
CREATE INDEX IF NOT EXISTS idx_dose_logs_pending_reminder ON dose_logs (status, reminder_sent, scheduled_for);
