-- 010_ai_doctor_verification_and_hospital_ids.sql
-- Hospital-Scoped Doctor Login IDs + Append-Only AI Verification Decisions + Admin Review Queue

-- 1. Hospitals table (each hospital issues invite codes and scoped sequential Doctor IDs)
CREATE TABLE IF NOT EXISTS hospitals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  city VARCHAR(120) NOT NULL,
  state VARCHAR(120) NOT NULL,
  address TEXT NOT NULL,
  hfr_id VARCHAR(100),
  official_email_domain VARCHAR(150),
  invite_code_hash TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  next_doctor_seq INTEGER NOT NULL DEFAULT 1 CHECK (next_doctor_seq >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hospitals_status ON hospitals (status);

-- 2. Extend doctor_profiles for hospital scoping, issued doctor_login_id, uploads, and AI decision link
ALTER TABLE doctor_profiles
  ADD COLUMN IF NOT EXISTS hospital_id UUID REFERENCES hospitals(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS doctor_login_id VARCHAR(80),
  ADD COLUMN IF NOT EXISTS hospital_staff_id_ref VARCHAR(100),
  ADD COLUMN IF NOT EXISTS hospital_id_card_object_key TEXT,
  ADD COLUMN IF NOT EXISTS reg_cert_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS hospital_id_card_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS ai_last_decision_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS idx_doctor_profiles_login_id
  ON doctor_profiles (doctor_login_id)
  WHERE doctor_login_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_doctor_profiles_hospital
  ON doctor_profiles (hospital_id, verification_status);

CREATE INDEX IF NOT EXISTS idx_doctor_profiles_cert_sha256
  ON doctor_profiles (reg_cert_sha256)
  WHERE reg_cert_sha256 IS NOT NULL;

-- Expand verification_status constraint while preserving legacy statuses if needed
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
    'PENDING',
    'SUBMITTED',
    'AI_VERIFYING',
    'APPROVED',
    'REJECTED',
    'DENIED',
    'SUSPENDED'
  ));

-- 3. Append-only AI Verification Decisions (no UPDATE or DELETE permitted)
CREATE TABLE IF NOT EXISTS ai_verification_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_profile_id UUID NOT NULL,
  user_id INTEGER,
  attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
  decision VARCHAR(20) NOT NULL CHECK (decision IN ('APPROVED', 'DENIED')),
  decision_source VARCHAR(30) NOT NULL CHECK (decision_source IN ('AI_AGENT', 'ADMIN_OVERRIDE')),
  confidence_score NUMERIC(5, 2) NOT NULL CHECK (confidence_score >= 0 AND confidence_score <= 100),
  risk_score NUMERIC(5, 2) NOT NULL CHECK (risk_score >= 0 AND risk_score <= 100),
  summary_reason TEXT NOT NULL CHECK (LENGTH(TRIM(summary_reason)) >= 10),
  checks_json JSONB NOT NULL,
  evidence_refs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  registry_status VARCHAR(30) NOT NULL
    CHECK (registry_status IN ('MATCHED', 'NOT_FOUND', 'MISMATCH', 'BLACKLISTED', 'UNAVAILABLE')),
  model_version TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retention_until TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '365 days')
);

CREATE INDEX IF NOT EXISTS idx_ai_decisions_doctor
  ON ai_verification_decisions (doctor_profile_id, decided_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_decisions_outcome
  ON ai_verification_decisions (decision, decided_at DESC);

CREATE OR REPLACE FUNCTION prevent_ai_decision_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'ai_verification_decisions is strictly append-only; % is not permitted', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_decisions_append_only ON ai_verification_decisions;
CREATE TRIGGER trg_ai_decisions_append_only
  BEFORE UPDATE OR DELETE ON ai_verification_decisions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_ai_decision_mutation();

-- 4. Admin Review Queue (auto-created whenever decision = DENIED)
CREATE TABLE IF NOT EXISTS admin_review_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_profile_id UUID NOT NULL REFERENCES doctor_profiles(doctor_id) ON DELETE CASCADE,
  ai_decision_id UUID NOT NULL REFERENCES ai_verification_decisions(id) ON DELETE RESTRICT,
  status VARCHAR(40) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'REVIEWED_CONFIRMED_DENY', 'REVIEWED_OVERRIDDEN_APPROVE')),
  denial_reason TEXT NOT NULL,
  admin_notes TEXT,
  reviewed_by_admin_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_admin_review_queue_status
  ON admin_review_queue (status, created_at DESC);
