-- 011_lean_roles_async_ai_verification.sql
-- Additive schema for Lean 4-Role Hospital Model, Authoritative Hospital Staff Directory,
-- Durable PostgreSQL 5-Stage Async AI Verification Jobs, Unified Merged Dossiers,
-- MFA Recovery Requests, Password Reset Tokens, and Brute-Force Lockout.

-- 1. Extend hospitals
ALTER TABLE hospitals
  ADD COLUMN IF NOT EXISTS directory_source VARCHAR(30) NOT NULL DEFAULT 'INTERNAL_DB',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_hospitals_directory_source'
  ) THEN
    ALTER TABLE hospitals
      ADD CONSTRAINT chk_hospitals_directory_source
      CHECK (directory_source IN ('INTERNAL_DB', 'EXTERNAL_HRMS_API'));
  END IF;
END $$;

-- 2. Extend users for brute-force exponential lockout
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

-- 3. Authoritative Hospital Staff Directory (Stage 2 source)
CREATE TABLE IF NOT EXISTS hospital_staff_directory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
  staff_employee_id VARCHAR(100) NOT NULL,
  full_name VARCHAR(150) NOT NULL,
  role_code VARCHAR(40) NOT NULL
    CHECK (role_code IN ('DOCTOR', 'CLINICAL_SUPPORT', 'HOSPITAL_PHARMACIST', 'HOSPITAL_ADMIN')),
  clinical_subtype VARCHAR(40) NOT NULL
    CHECK (clinical_subtype IN (
      'PHYSICIAN', 'DENTIST', 'PA', 'NURSE', 'FRONT_DESK', 'PHARMACIST', 'HOSPITAL_ADMIN'
    )),
  designation_title VARCHAR(150) NOT NULL,
  department VARCHAR(120) NOT NULL,
  official_email VARCHAR(255),
  phone VARCHAR(30),
  employment_status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE'
    CHECK (employment_status IN ('ACTIVE', 'ON_LEAVE', 'RESIGNED', 'TERMINATED', 'SUSPENDED')),
  council_reg_number VARCHAR(100),
  state_council VARCHAR(150),
  primary_qualification VARCHAR(200),
  additional_qualifications JSONB NOT NULL DEFAULT '[]'::jsonb,
  valid_from TIMESTAMPTZ,
  valid_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_hospital_staff_directory_emp UNIQUE (hospital_id, staff_employee_id)
);

CREATE INDEX IF NOT EXISTS idx_hosp_staff_dir_hospital_status
  ON hospital_staff_directory (hospital_id, employment_status);

-- 4. Extend doctor_profiles for lean 4-role model, specialty cert, cooldown/attempts & nullable council fields
ALTER TABLE doctor_profiles
  ALTER COLUMN reg_number DROP NOT NULL,
  ALTER COLUMN state_council DROP NOT NULL;

DROP INDEX IF EXISTS idx_doctor_profiles_approved_reg;
CREATE UNIQUE INDEX IF NOT EXISTS idx_doctor_profiles_approved_reg
  ON doctor_profiles (
    UPPER(REGEXP_REPLACE(reg_number, '[^A-Za-z0-9]', '', 'g')),
    UPPER(TRIM(state_council))
  )
  WHERE verification_status = 'APPROVED'
    AND reg_number IS NOT NULL
    AND state_council IS NOT NULL;

ALTER TABLE doctor_profiles
  ADD COLUMN IF NOT EXISTS hospital_staff_directory_id UUID REFERENCES hospital_staff_directory(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS role_code VARCHAR(40) NOT NULL DEFAULT 'DOCTOR',
  ADD COLUMN IF NOT EXISTS clinical_subtype VARCHAR(40) NOT NULL DEFAULT 'PHYSICIAN',
  ADD COLUMN IF NOT EXISTS designation_title VARCHAR(150),
  ADD COLUMN IF NOT EXISTS department VARCHAR(120),
  ADD COLUMN IF NOT EXISTS primary_qualification VARCHAR(200),
  ADD COLUMN IF NOT EXISTS additional_qualifications JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS rx_authority VARCHAR(20) NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS portal_access_scope VARCHAR(50) NOT NULL DEFAULT 'CLINICAL_RX',
  ADD COLUMN IF NOT EXISTS specialty_cert_object_key TEXT,
  ADD COLUMN IF NOT EXISTS specialty_cert_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS invite_code_verified BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS failed_attempts_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS resubmit_cooldown_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempts_window_json JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_doc_profiles_role_code') THEN
    ALTER TABLE doctor_profiles
      ADD CONSTRAINT chk_doc_profiles_role_code
      CHECK (role_code IN ('DOCTOR', 'CLINICAL_SUPPORT', 'HOSPITAL_PHARMACIST', 'HOSPITAL_ADMIN'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_doc_profiles_clinical_subtype') THEN
    ALTER TABLE doctor_profiles
      ADD CONSTRAINT chk_doc_profiles_clinical_subtype
      CHECK (clinical_subtype IN (
        'PHYSICIAN', 'DENTIST', 'PA', 'NURSE', 'FRONT_DESK', 'PHARMACIST', 'HOSPITAL_ADMIN'
      ));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_doc_profiles_rx_authority') THEN
    ALTER TABLE doctor_profiles
      ADD CONSTRAINT chk_doc_profiles_rx_authority
      CHECK (rx_authority IN ('NONE', 'DRAFT_ONLY', 'DENTAL_RX', 'FULL_RX'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_doctor_profiles_specialty_sha256
  ON doctor_profiles (specialty_cert_sha256)
  WHERE specialty_cert_sha256 IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doctor_profiles_hosp_id_card_sha256
  ON doctor_profiles (hospital_id_card_sha256)
  WHERE hospital_id_card_sha256 IS NOT NULL;

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'doctor_profiles'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%verification_status%'
  LOOP
    EXECUTE format('ALTER TABLE doctor_profiles DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END $$;

ALTER TABLE doctor_profiles
  ADD CONSTRAINT chk_doctor_profiles_verification_status
  CHECK (verification_status IN (
    'SUBMITTED',
    'QUEUED',
    'AI_VERIFYING',
    'APPROVED',
    'CANCELLED',
    'SUSPENDED',
    'PENDING',
    'REJECTED',
    'DENIED'
  ));

-- 5. Durable PostgreSQL Async Verification Queue (no Redis dependency)
CREATE TABLE IF NOT EXISTS ai_verification_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_profile_id UUID NOT NULL REFERENCES doctor_profiles(doctor_id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  status VARCHAR(30) NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED_TIMEOUT')),
  current_stage VARCHAR(40) NOT NULL DEFAULT 'SCAN_DOCUMENTS'
    CHECK (current_stage IN (
      'SCAN_DOCUMENTS',
      'COLLECT_RECORDS',
      'MERGE_DOSSIER',
      'CROSS_CHECK_AND_VERIFY',
      'FINAL_DECISION'
    )),
  stage_progress_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 2,
  locked_at TIMESTAMPTZ,
  locked_by VARCHAR(120),
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deadline_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '5 minutes'),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_jobs_queued
  ON ai_verification_jobs (status, next_run_at)
  WHERE status = 'QUEUED';

CREATE INDEX IF NOT EXISTS idx_ai_jobs_doctor_created
  ON ai_verification_jobs (doctor_profile_id, created_at DESC);

-- 6. Extend ai_verification_decisions (append-only trigger remains strictly enforced; NEVER UPDATE/DELETE rows)
ALTER TABLE ai_verification_decisions
  ADD COLUMN IF NOT EXISTS job_id UUID REFERENCES ai_verification_jobs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS certificate_auth_status VARCHAR(30),
  ADD COLUMN IF NOT EXISTS hospital_db_status VARCHAR(30),
  ADD COLUMN IF NOT EXISTS merge_integrity_status VARCHAR(30),
  ADD COLUMN IF NOT EXISTS merged_dossier_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS processing_ms INTEGER;

ALTER TABLE ai_verification_decisions
  ALTER COLUMN retention_until SET DEFAULT (NOW() + INTERVAL '1 year');

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'ai_verification_decisions'::regclass
       AND c.contype = 'c'
       AND (
         pg_get_constraintdef(c.oid) ILIKE '%decision%'
         OR pg_get_constraintdef(c.oid) ILIKE '%registry_status%'
         OR pg_get_constraintdef(c.oid) ILIKE '%decision_source%'
       )
  LOOP
    EXECUTE format('ALTER TABLE ai_verification_decisions DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END $$;

ALTER TABLE ai_verification_decisions
  ADD CONSTRAINT chk_ai_decisions_decision
    CHECK (decision IN ('APPROVED', 'DENIED', 'CANCELLED')),
  ADD CONSTRAINT chk_ai_decisions_decision_source
    CHECK (decision_source IN ('AI_AGENT', 'TIMEOUT_FAIL_CLOSED', 'ADMIN_OVERRIDE')),
  ADD CONSTRAINT chk_ai_decisions_registry_status
    CHECK (registry_status IN ('MATCHED', 'NOT_FOUND', 'MISMATCH', 'BLACKLISTED', 'UNAVAILABLE', 'NOT_REQUIRED')),
  ADD CONSTRAINT chk_ai_decisions_cert_auth
    CHECK (certificate_auth_status IS NULL OR certificate_auth_status IN ('GENUINE', 'SUSPICIOUS', 'INVALID', 'UNREADABLE', 'NOT_REQUIRED')),
  ADD CONSTRAINT chk_ai_decisions_hospital_db
    CHECK (hospital_db_status IS NULL OR hospital_db_status IN ('MATCHED', 'NOT_FOUND', 'MISMATCH', 'INACTIVE_EMPLOYMENT', 'ROLE_MISMATCH', 'UNAVAILABLE')),
  ADD CONSTRAINT chk_ai_decisions_merge_integrity
    CHECK (merge_integrity_status IS NULL OR merge_integrity_status IN ('ALL_MATCHED', 'CONFLICTS_FOUND', 'MISSING_DATA')),
  ADD CONSTRAINT chk_ai_decisions_retention_min_1y
    CHECK (retention_until >= decided_at + INTERVAL '1 year');

-- 7. Extend admin_review_queue
ALTER TABLE admin_review_queue
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

UPDATE admin_review_queue
   SET cancellation_reason = denial_reason
 WHERE cancellation_reason IS NULL;

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'admin_review_queue'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE admin_review_queue DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END $$;

ALTER TABLE admin_review_queue
  ADD CONSTRAINT chk_admin_review_queue_status
  CHECK (status IN (
    'OPEN',
    'REVIEWED_CONFIRMED_DENY',
    'REVIEWED_CONFIRMED_CANCEL',
    'REVIEWED_OVERRIDDEN_APPROVE'
  ));

-- 8. MFA Recovery Requests
CREATE TABLE IF NOT EXISTS mfa_recovery_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  hospital_id UUID REFERENCES hospitals(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'APPROVED_RESET', 'DENIED')),
  admin_notes TEXT,
  handled_by_admin_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_mfa_recovery_status
  ON mfa_recovery_requests (status, created_at DESC);

-- 9. Single-use Hashed Password Reset Tokens for Doctor Portal accounts
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user
  ON password_reset_tokens (user_id, created_at DESC);
