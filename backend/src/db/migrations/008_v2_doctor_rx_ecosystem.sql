-- 008_v2_doctor_rx_ecosystem.sql
-- Additive V2 schema for MediFind Reminder & Doctor's Rx Portal
-- Preserves all v1.2.0 tables, constraints, and IDs without dropping legacy tables.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Extend users table for DOCTOR role, MFA storage, status, and soft-delete/erasure
DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'users'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE users DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END $$;

ALTER TABLE users
  ADD CONSTRAINT chk_users_role
  CHECK (role IN ('PATIENT', 'CAREGIVER', 'PHARMACIST', 'DOCTOR', 'ADMIN'));

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mfa_secret_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS mfa_backup_codes_hash JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_status'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT chk_users_status
      CHECK (status IN ('ACTIVE', 'SUSPENDED', 'DELETED'));
  END IF;
END $$;

-- 2. Extend medicines reference catalogue with Telemedicine Practice Guidelines (2020) & Drugs Rules metadata
ALTER TABLE medicines
  ADD COLUMN IF NOT EXISTS teleconsult_class VARCHAR(20) NOT NULL DEFAULT 'LIST_A',
  ADD COLUMN IF NOT EXISTS schedule_category VARCHAR(30) NOT NULL DEFAULT 'SCHEDULE_H',
  ADD COLUMN IF NOT EXISTS is_habit_forming BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_medicines_teleconsult_class'
  ) THEN
    ALTER TABLE medicines
      ADD CONSTRAINT chk_medicines_teleconsult_class
      CHECK (teleconsult_class IN ('LIST_O', 'LIST_A', 'LIST_B', 'PROHIBITED'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_medicines_schedule_category'
  ) THEN
    ALTER TABLE medicines
      ADD CONSTRAINT chk_medicines_schedule_category
      CHECK (schedule_category IN ('OTC', 'SCHEDULE_H', 'SCHEDULE_H1', 'SCHEDULE_X', 'NDPS'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_medicines_teleconsult_class ON medicines (teleconsult_class);

-- 2b. Dedicated V2 Doctor Rx Drug Reference Formulary (preserves canonical 31 medicines count
--     and supports Schedule X / NDPS PROHIBITED guardrails without exposing narcotics to holds)
CREATE TABLE IF NOT EXISTS v2_drug_reference (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  medicine_id INTEGER REFERENCES medicines(medicine_id) ON DELETE SET NULL,
  generic_name VARCHAR(255) NOT NULL,
  brand_name VARCHAR(255),
  form VARCHAR(80) NOT NULL DEFAULT 'TABLET',
  strength VARCHAR(100) NOT NULL,
  teleconsult_class VARCHAR(20) NOT NULL DEFAULT 'LIST_A'
    CHECK (teleconsult_class IN ('LIST_O', 'LIST_A', 'LIST_B', 'PROHIBITED')),
  schedule_category VARCHAR(30) NOT NULL DEFAULT 'SCHEDULE_H'
    CHECK (schedule_category IN ('OTC', 'SCHEDULE_H', 'SCHEDULE_H1', 'SCHEDULE_X', 'NDPS')),
  is_habit_forming BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_v2_drug_ref_identity UNIQUE (generic_name, strength, form)
);

CREATE INDEX IF NOT EXISTS idx_v2_drug_ref_class ON v2_drug_reference (teleconsult_class);
CREATE INDEX IF NOT EXISTS idx_v2_drug_ref_generic_lower ON v2_drug_reference (LOWER(generic_name));

-- 3. Doctor profiles & verification workflow
CREATE TABLE IF NOT EXISTS doctor_profiles (
  doctor_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
  full_name VARCHAR(150) NOT NULL,
  qualification VARCHAR(200) NOT NULL,
  reg_number VARCHAR(100) NOT NULL,
  state_council VARCHAR(150) NOT NULL,
  hpr_id VARCHAR(100),
  verification_status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (verification_status IN ('PENDING', 'APPROVED', 'REJECTED')),
  rejection_reason TEXT,
  verified_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  clinic_name VARCHAR(200) NOT NULL,
  clinic_address TEXT NOT NULL,
  clinic_phone VARCHAR(30),
  reg_cert_object_key TEXT,
  letterhead_object_key TEXT,
  signature_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_doctor_profiles_status
  ON doctor_profiles (verification_status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_doctor_profiles_approved_reg
  ON doctor_profiles (
    UPPER(REGEXP_REPLACE(reg_number, '[^A-Za-z0-9]', '', 'g')),
    UPPER(TRIM(state_council))
  )
  WHERE verification_status = 'APPROVED';

-- 4. Doctor saved Favorite Rx Templates
CREATE TABLE IF NOT EXISTS rx_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id UUID NOT NULL REFERENCES doctor_profiles(doctor_id) ON DELETE CASCADE,
  title VARCHAR(150) NOT NULL,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rx_templates_doctor ON rx_templates (doctor_id, updated_at DESC);

-- 5. Patient profiles (Self + Family Member profiles + Phase 3 ABDM hook)
CREATE TABLE IF NOT EXISTS patient_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  patient_code VARCHAR(32) NOT NULL UNIQUE,
  relationship VARCHAR(20) NOT NULL DEFAULT 'SELF'
    CHECK (relationship IN ('SELF', 'FAMILY')),
  full_name VARCHAR(150) NOT NULL,
  age INTEGER CHECK (age IS NULL OR (age >= 0 AND age <= 150)),
  sex VARCHAR(20) CHECK (sex IS NULL OR sex IN ('M', 'F', 'OTHER', 'PREFER_NOT_TO_SAY')),
  phone VARCHAR(30),
  address TEXT,
  weight_kg NUMERIC(5, 2) CHECK (weight_kg IS NULL OR weight_kg > 0),
  height_cm NUMERIC(5, 2) CHECK (height_cm IS NULL OR height_cm > 0),
  is_minor BOOLEAN NOT NULL DEFAULT FALSE,
  guardian_consent_ref UUID,
  caregiver_contact VARCHAR(150),
  abdm_abha_address VARCHAR(150),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_profiles_owner ON patient_profiles (owner_user_id);
CREATE INDEX IF NOT EXISTS idx_patient_profiles_phone ON patient_profiles (phone) WHERE phone IS NOT NULL;

-- 6. Doctor-Patient pairing links
CREATE TABLE IF NOT EXISTS doctor_patient_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id UUID NOT NULL REFERENCES doctor_profiles(doctor_id) ON DELETE CASCADE,
  patient_profile_id UUID NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED')),
  paired_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_doctor_patient_link UNIQUE (doctor_id, patient_profile_id)
);

CREATE INDEX IF NOT EXISTS idx_doctor_patient_links_doctor
  ON doctor_patient_links (doctor_id, status);
CREATE INDEX IF NOT EXISTS idx_doctor_patient_links_patient
  ON doctor_patient_links (patient_profile_id, status);

-- 7. Prescriptions (Immutable once signed/locked; amendments create new versions in rx_group_id)
CREATE TABLE IF NOT EXISTS prescriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rx_group_id UUID NOT NULL DEFAULT gen_random_uuid(),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  source VARCHAR(30) NOT NULL
    CHECK (source IN ('DOCTOR_PORTAL', 'OCR_SCAN', 'MANUAL', 'ABDM_FHIR')),
  doctor_id UUID REFERENCES doctor_profiles(doctor_id) ON DELETE SET NULL,
  patient_profile_id UUID NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
  visit_mode VARCHAR(30) NOT NULL DEFAULT 'IN_PERSON_OPD'
    CHECK (visit_mode IN ('IN_PERSON_OPD', 'TELECONSULT', 'SOLO')),
  teleconsult_red_flags_checked BOOLEAN NOT NULL DEFAULT FALSE,
  teleconsult_id_verified BOOLEAN NOT NULL DEFAULT FALSE,
  diagnosis_notes TEXT,
  follow_up_date DATE,
  signed_at TIMESTAMPTZ,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  pdf_object_key TEXT,
  source_file_object_key TEXT,
  share_token_hash CHAR(64),
  share_token_expires_at TIMESTAMPTZ,
  reviewed_and_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_prescription_group_version UNIQUE (rx_group_id, version)
);

CREATE INDEX IF NOT EXISTS idx_prescriptions_patient
  ON prescriptions (patient_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prescriptions_doctor
  ON prescriptions (doctor_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_prescriptions_share_token_hash
  ON prescriptions (share_token_hash)
  WHERE share_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS prescription_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  medicine_id INTEGER REFERENCES medicines(medicine_id) ON DELETE SET NULL,
  generic_name VARCHAR(255) NOT NULL,
  brand_name VARCHAR(255),
  form VARCHAR(80) NOT NULL DEFAULT 'TABLET',
  strength VARCHAR(100) NOT NULL,
  dose_amount VARCHAR(100) NOT NULL,
  frequency_code VARCHAR(50) NOT NULL,
  times_suggested JSONB NOT NULL DEFAULT '[]'::jsonb,
  meal_relation VARCHAR(30) NOT NULL DEFAULT 'ANYTIME'
    CHECK (meal_relation IN ('BEFORE_FOOD', 'AFTER_FOOD', 'WITH_FOOD', 'EMPTY_STOMACH', 'BEDTIME', 'ANYTIME')),
  duration_days INTEGER NOT NULL CHECK (duration_days > 0),
  total_quantity INTEGER CHECK (total_quantity IS NULL OR total_quantity > 0),
  refills_allowed INTEGER NOT NULL DEFAULT 0 CHECK (refills_allowed >= 0),
  teleconsult_class VARCHAR(20) NOT NULL DEFAULT 'LIST_A'
    CHECK (teleconsult_class IN ('LIST_O', 'LIST_A', 'LIST_B', 'PROHIBITED')),
  instructions_en TEXT,
  instructions_local_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ocr_confidence NUMERIC(4, 3),
  needs_review BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_prescription_items_rx
  ON prescription_items (prescription_id);

-- Enforce DB-level immutability on locked/signed prescriptions & their items
CREATE OR REPLACE FUNCTION prevent_locked_prescription_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.is_locked = TRUE THEN
    RAISE EXCEPTION 'Signed prescription % is immutable; create a new addendum version instead', OLD.id;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prescriptions_immutable ON prescriptions;
CREATE TRIGGER trg_prescriptions_immutable
  BEFORE UPDATE OR DELETE ON prescriptions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_locked_prescription_mutation();

CREATE OR REPLACE FUNCTION prevent_locked_prescription_item_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  locked BOOLEAN;
  target_rx_id UUID;
BEGIN
  target_rx_id := COALESCE(OLD.prescription_id, NEW.prescription_id);
  SELECT is_locked INTO locked FROM prescriptions WHERE id = target_rx_id;
  IF locked = TRUE THEN
    RAISE EXCEPTION 'Items of signed prescription % are immutable', target_rx_id;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prescription_items_immutable ON prescription_items;
CREATE TRIGGER trg_prescription_items_immutable
  BEFORE UPDATE OR DELETE ON prescription_items
  FOR EACH ROW
  EXECUTE FUNCTION prevent_locked_prescription_item_mutation();

-- 8. V2 Medication Schedules & Dose Logs (distinct from legacy v1.2.0 patient_medicines / dose_logs)
CREATE TABLE IF NOT EXISTS v2_medication_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_profile_id UUID NOT NULL REFERENCES patient_profiles(id) ON DELETE CASCADE,
  prescription_item_id UUID REFERENCES prescription_items(id) ON DELETE SET NULL,
  medicine_name VARCHAR(255) NOT NULL,
  strength VARCHAR(100),
  dosage_instructions TEXT NOT NULL,
  meal_relation VARCHAR(30) NOT NULL DEFAULT 'ANYTIME'
    CHECK (meal_relation IN ('BEFORE_FOOD', 'AFTER_FOOD', 'WITH_FOOD', 'EMPTY_STOMACH', 'BEDTIME', 'ANYTIME')),
  alarm_times_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date DATE,
  stock_remaining INTEGER NOT NULL DEFAULT 0 CHECK (stock_remaining >= 0),
  refill_threshold INTEGER NOT NULL DEFAULT 5 CHECK (refill_threshold >= 0),
  consecutive_missed_count INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_missed_count >= 0),
  confirmed_by_patient BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_v2_schedule_confirmed_before_active
    CHECK (NOT is_active OR confirmed_by_patient = TRUE)
);

CREATE INDEX IF NOT EXISTS idx_v2_schedules_profile
  ON v2_medication_schedules (patient_profile_id, is_active);

CREATE TABLE IF NOT EXISTS v2_dose_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES v2_medication_schedules(id) ON DELETE CASCADE,
  client_event_id VARCHAR(120),
  scheduled_at TIMESTAMPTZ NOT NULL,
  action VARCHAR(20) NOT NULL CHECK (action IN ('TAKEN', 'SNOOZED', 'SKIPPED', 'MISSED')),
  acted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  skip_reason TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_v2_dose_log_client_event UNIQUE (schedule_id, client_event_id)
);

CREATE INDEX IF NOT EXISTS idx_v2_dose_logs_schedule
  ON v2_dose_logs (schedule_id, scheduled_at DESC);

-- 9. Granular DPDP Consent Records
CREATE TABLE IF NOT EXISTS consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  patient_profile_id UUID REFERENCES patient_profiles(id) ON DELETE CASCADE,
  purpose VARCHAR(40) NOT NULL
    CHECK (purpose IN ('CLOUD_BACKUP', 'OCR_PARSE', 'DOCTOR_SHARE', 'TELECONSULT', 'GUARDIAN')),
  grantee_doctor_id UUID REFERENCES doctor_profiles(doctor_id) ON DELETE CASCADE,
  granted BOOLEAN NOT NULL DEFAULT TRUE,
  notice_version VARCHAR(30) NOT NULL DEFAULT 'dpdp-v1.0',
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_consent_records_user_purpose
  ON consent_records (user_id, purpose, granted);
CREATE INDEX IF NOT EXISTS idx_consent_records_doctor_share
  ON consent_records (patient_profile_id, grantee_doctor_id, purpose, granted);

-- 10. Append-only Audit Logs (no ON DELETE FK to users so DPDP erasure cannot mutate history)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id INTEGER,
  actor_role VARCHAR(30) NOT NULL,
  action VARCHAR(80) NOT NULL,
  target_type VARCHAR(60) NOT NULL,
  target_id VARCHAR(120),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is strictly append-only; % is not permitted', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON audit_logs;
CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- 11. DPDP Grievance Tickets & 72-Hour Security Incident Tracker
CREATE TABLE IF NOT EXISTS grievance_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  category VARCHAR(60) NOT NULL,
  description TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_grievance_tickets_status
  ON grievance_tickets (status, created_at DESC);

CREATE TABLE IF NOT EXISTS security_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title VARCHAR(200) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'HIGH'
    CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  description TEXT NOT NULL,
  containment_steps TEXT,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  dpb_report_deadline TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '72 hours'),
  dpb_reported_at TIMESTAMPTZ,
  affected_users_notified_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'CONTAINED', 'REPORTED', 'CLOSED')),
  created_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_incidents_status
  ON security_incidents (status, dpb_report_deadline ASC);
