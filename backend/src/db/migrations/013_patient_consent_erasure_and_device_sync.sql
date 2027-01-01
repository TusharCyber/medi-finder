-- 013_patient_consent_erasure_and_device_sync.sql
-- Additive schema for Patient DPDP Consent Notices, Caregiver Alerts Links,
-- Erasure Request Ledger, and Idempotent Offline Dose Sync UUIDs.

-- 1. Expand consent_records for MEDICATION_ALARMS, CAREGIVER_ALERTS, channel & language
ALTER TABLE consent_records
  ADD COLUMN IF NOT EXISTS channel VARCHAR(40) NOT NULL DEFAULT 'MOBILE_APP',
  ADD COLUMN IF NOT EXISTS language VARCHAR(10) NOT NULL DEFAULT 'en';

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'consent_records'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%purpose%'
  LOOP
    EXECUTE format('ALTER TABLE consent_records DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END $$;

ALTER TABLE consent_records
  ADD CONSTRAINT chk_consent_records_purpose
  CHECK (purpose IN (
    'CLOUD_BACKUP',
    'OCR_PARSE',
    'DOCTOR_SHARE',
    'TELECONSULT',
    'GUARDIAN',
    'MEDICATION_ALARMS',
    'CAREGIVER_ALERTS'
  ));

-- 2. Offline Adherence Sync global client_event_uuid deduplication
ALTER TABLE v2_dose_logs
  ADD COLUMN IF NOT EXISTS client_event_uuid VARCHAR(120);

CREATE UNIQUE INDEX IF NOT EXISTS idx_v2_dose_logs_client_event_uuid
  ON v2_dose_logs (client_event_uuid)
  WHERE client_event_uuid IS NOT NULL;

-- 3. V2 Caregiver Links (strictly scoped to CAREGIVER_ALERTS consent)
CREATE TABLE IF NOT EXISTS v2_caregiver_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  patient_profile_id UUID REFERENCES patient_profiles(id) ON DELETE CASCADE,
  caregiver_contact VARCHAR(255) NOT NULL,
  caregiver_name VARCHAR(150),
  caregiver_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'INVITED'
    CHECK (status IN ('INVITED', 'ACTIVE', 'REVOKED')),
  consent_id UUID REFERENCES consent_records(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_v2_caregiver_links_patient
  ON v2_caregiver_links (patient_user_id, status);

-- 4. DPDP Patient Erasure Requests ledger
CREATE TABLE IF NOT EXISTS v2_patient_erasure_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL,
  reason TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'COMPLETED'
    CHECK (status IN ('REQUESTED', 'COMPLETED')),
  retained_categories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
