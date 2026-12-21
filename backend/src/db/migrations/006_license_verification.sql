-- 006_license_verification.sql
-- Drug License Verification & Admin Approval Audit Workflow

-- Drop legacy global unique constraint/index on license_number so duplicate submissions
-- can be stored as PENDING and explicitly flagged as DUPLICATE for Admin review.
ALTER TABLE pharmacies DROP CONSTRAINT IF EXISTS pharmacies_license_number_key;
DROP INDEX IF EXISTS pharmacies_license_number_key;

DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
   WHERE c.conrelid = 'pharmacies'::regclass
     AND c.contype = 'u'
     AND array_length(c.conkey, 1) = 1
     AND a.attname = 'license_number'
   LIMIT 1;
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE pharmacies DROP CONSTRAINT IF EXISTS %I', con_name);
  END IF;
END $$;

ALTER TABLE pharmacies
  ADD COLUMN IF NOT EXISTS license_type VARCHAR(30),
  ADD COLUMN IF NOT EXISTS license_expiry_date DATE,
  ADD COLUMN IF NOT EXISTS license_check_status VARCHAR(30) NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN IF NOT EXISTS license_check_mode VARCHAR(30) NOT NULL DEFAULT 'AUTO_PRECHECK',
  ADD COLUMN IF NOT EXISTS license_check_notes TEXT,
  ADD COLUMN IF NOT EXISTS license_check_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS license_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS license_verified_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS license_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- Ensure license_type stays nullable with NO default value so existing and unspecified
-- pharmacies are never mislabeled as retail.
ALTER TABLE pharmacies
  ALTER COLUMN license_type DROP DEFAULT;

ALTER TABLE pharmacies
  DROP CONSTRAINT IF EXISTS chk_pharmacies_license_type;

ALTER TABLE pharmacies
  ADD CONSTRAINT chk_pharmacies_license_type
  CHECK (license_type IS NULL OR license_type IN ('RETAIL_20_21', 'WHOLESALE_20B_21B', 'BOTH', 'OTHER'));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_pharmacies_license_check_status'
  ) THEN
    ALTER TABLE pharmacies
      ADD CONSTRAINT chk_pharmacies_license_check_status
      CHECK (license_check_status IN (
        'UNVERIFIED',
        'FORMAT_VALID',
        'FORMAT_INVALID',
        'DUPLICATE',
        'EXPIRED',
        'GENUINE',
        'NOT_GENUINE',
        'NEEDS_MANUAL_REVIEW'
      ));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_pharmacies_license_check_mode'
  ) THEN
    ALTER TABLE pharmacies
      ADD CONSTRAINT chk_pharmacies_license_check_mode
      CHECK (license_check_mode IN ('AUTO_PRECHECK', 'SANDBOX_DEMO', 'EXTERNAL_API', 'MANUAL_PORTAL'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pharmacies_license_norm
  ON pharmacies (UPPER(REGEXP_REPLACE(license_number, '[^A-Za-z0-9]', '', 'g')));

CREATE UNIQUE INDEX IF NOT EXISTS idx_pharmacies_approved_license_norm
  ON pharmacies (UPPER(REGEXP_REPLACE(license_number, '[^A-Za-z0-9]', '', 'g')))
  WHERE verification_status = 'APPROVED'
    AND license_number IS NOT NULL
    AND TRIM(license_number) <> '';

CREATE INDEX IF NOT EXISTS idx_pharmacies_license_check_status
  ON pharmacies (license_check_status);

CREATE TABLE IF NOT EXISTS pharmacy_license_documents (
  pharmacy_id INTEGER PRIMARY KEY REFERENCES pharmacies(pharmacy_id) ON DELETE CASCADE,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 2097152),
  file_sha256 CHAR(64) NOT NULL,
  file_data BYTEA NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS license_verification_logs (
  log_id SERIAL PRIMARY KEY,
  pharmacy_id INTEGER NOT NULL REFERENCES pharmacies(pharmacy_id) ON DELETE CASCADE,
  actor_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  action VARCHAR(40) NOT NULL CHECK (action IN (
    'AUTO_CHECK',
    'MARK_GENUINE',
    'MARK_NOT_GENUINE',
    'APPROVE',
    'APPROVE_OVERRIDE',
    'REJECT',
    'DOC_UPLOADED',
    'RESUBMITTED'
  )),
  check_status_after VARCHAR(30),
  notes TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_license_logs_pharmacy
  ON license_verification_logs (pharmacy_id, created_at DESC);
