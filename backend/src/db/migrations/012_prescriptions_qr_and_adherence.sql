-- 012_prescriptions_qr_and_adherence.sql
-- Additive Step 4A schema extending prescriptions, prescription_items, and rx_templates from 008,
-- and adding opaque prescription_qr_tokens and hospital pharmacy prescription_dispense_events.

-- 1. Rx sequence for deterministic unique Rx numbers (MFR-RX-YYYY-NNNNNN)
CREATE SEQUENCE IF NOT EXISTS seq_mfr_rx_number START 1;

-- 2. Extend prescriptions (supporting walk-in QR handoff before patient link, PA drafts, Rule 65(10)/65(11), HMAC signatures)
ALTER TABLE prescriptions
  ALTER COLUMN patient_profile_id DROP NOT NULL;

ALTER TABLE prescriptions
  ADD COLUMN IF NOT EXISTS rx_number VARCHAR(40),
  ADD COLUMN IF NOT EXISTS hospital_id UUID REFERENCES hospitals(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS drafted_by_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS signed_by_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS patient_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS patient_name VARCHAR(150),
  ADD COLUMN IF NOT EXISTS patient_age INTEGER,
  ADD COLUMN IF NOT EXISTS patient_sex VARCHAR(20),
  ADD COLUMN IF NOT EXISTS patient_address TEXT,
  ADD COLUMN IF NOT EXISTS patient_phone VARCHAR(30),
  ADD COLUMN IF NOT EXISTS consultation_mode VARCHAR(20) NOT NULL DEFAULT 'IN_PERSON',
  ADD COLUMN IF NOT EXISTS diagnosis_summary TEXT,
  ADD COLUMN IF NOT EXISTS clinical_notes TEXT,
  ADD COLUMN IF NOT EXISTS allow_repeats BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS max_repeats INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS language VARCHAR(10) NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS content_sha256 CHAR(64),
  ADD COLUMN IF NOT EXISTS signature_hmac TEXT,
  ADD COLUMN IF NOT EXISTS valid_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_prescriptions_rx_number
  ON prescriptions (rx_number)
  WHERE rx_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_prescriptions_hospital_status
  ON prescriptions (hospital_id, status, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_prescriptions_consultation_mode') THEN
    ALTER TABLE prescriptions
      ADD CONSTRAINT chk_prescriptions_consultation_mode
      CHECK (consultation_mode IN ('IN_PERSON', 'TELECONSULT'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_prescriptions_language') THEN
    ALTER TABLE prescriptions
      ADD CONSTRAINT chk_prescriptions_language
      CHECK (language IN ('en', 'ta', 'hi'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_prescriptions_status') THEN
    ALTER TABLE prescriptions
      ADD CONSTRAINT chk_prescriptions_status
      CHECK (status IN ('DRAFT', 'SIGNED', 'CANCELLED', 'EXPIRED'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_prescriptions_max_repeats') THEN
    ALTER TABLE prescriptions
      ADD CONSTRAINT chk_prescriptions_max_repeats
      CHECK (max_repeats >= 0);
  END IF;
END $$;

-- Update immutability trigger so SIGNED/locked prescriptions cannot have clinical fields/items/PDF/HMAC
-- modified or be deleted, while permitting clean status transition to CANCELLED or EXPIRED with reason.
CREATE OR REPLACE FUNCTION prevent_locked_prescription_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_locked = TRUE OR OLD.status = 'SIGNED' THEN
      RAISE EXCEPTION 'Signed prescription % is immutable; cannot delete', OLD.id;
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.is_locked = TRUE OR OLD.status = 'SIGNED' THEN
    IF OLD.status = 'SIGNED' AND NEW.status IN ('CANCELLED', 'EXPIRED')
       AND NEW.rx_number IS NOT DISTINCT FROM OLD.rx_number
       AND NEW.hospital_id IS NOT DISTINCT FROM OLD.hospital_id
       AND NEW.doctor_id IS NOT DISTINCT FROM OLD.doctor_id
       AND NEW.drafted_by_user_id IS NOT DISTINCT FROM OLD.drafted_by_user_id
       AND NEW.signed_by_user_id IS NOT DISTINCT FROM OLD.signed_by_user_id
       AND NEW.patient_profile_id IS NOT DISTINCT FROM OLD.patient_profile_id
       AND NEW.patient_user_id IS NOT DISTINCT FROM OLD.patient_user_id
       AND NEW.patient_name IS NOT DISTINCT FROM OLD.patient_name
       AND NEW.patient_age IS NOT DISTINCT FROM OLD.patient_age
       AND NEW.patient_sex IS NOT DISTINCT FROM OLD.patient_sex
       AND NEW.patient_address IS NOT DISTINCT FROM OLD.patient_address
       AND NEW.patient_phone IS NOT DISTINCT FROM OLD.patient_phone
       AND NEW.consultation_mode IS NOT DISTINCT FROM OLD.consultation_mode
       AND NEW.visit_mode IS NOT DISTINCT FROM OLD.visit_mode
       AND NEW.diagnosis_summary IS NOT DISTINCT FROM OLD.diagnosis_summary
       AND NEW.diagnosis_notes IS NOT DISTINCT FROM OLD.diagnosis_notes
       AND NEW.clinical_notes IS NOT DISTINCT FROM OLD.clinical_notes
       AND NEW.follow_up_date IS NOT DISTINCT FROM OLD.follow_up_date
       AND NEW.allow_repeats IS NOT DISTINCT FROM OLD.allow_repeats
       AND NEW.max_repeats IS NOT DISTINCT FROM OLD.max_repeats
       AND NEW.language IS NOT DISTINCT FROM OLD.language
       AND NEW.content_sha256 IS NOT DISTINCT FROM OLD.content_sha256
       AND NEW.signature_hmac IS NOT DISTINCT FROM OLD.signature_hmac
       AND NEW.pdf_object_key IS NOT DISTINCT FROM OLD.pdf_object_key
       AND NEW.signed_at IS NOT DISTINCT FROM OLD.signed_at
       AND NEW.valid_until IS NOT DISTINCT FROM OLD.valid_until
       AND NEW.is_locked IS NOT DISTINCT FROM OLD.is_locked
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Signed prescription % is immutable; create a new draft/amendment instead', OLD.id;
  END IF;

  RETURN NEW;
END;
$$;

-- 3. Extend prescription_items (Clause 1.5 uppercase generic, Rule 65(10) quantity text, localization)
DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'prescription_items'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%total_quantity%'
  LOOP
    EXECUTE format('ALTER TABLE prescription_items DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END $$;

ALTER TABLE prescription_items
  ALTER COLUMN total_quantity TYPE TEXT USING COALESCE(total_quantity::text, ''),
  ALTER COLUMN duration_days DROP NOT NULL;

ALTER TABLE prescription_items
  ADD COLUMN IF NOT EXISTS generic_name_upper TEXT,
  ADD COLUMN IF NOT EXISTS dose_instruction TEXT,
  ADD COLUMN IF NOT EXISTS meal_timing VARCHAR(30),
  ADD COLUMN IF NOT EXISTS regulatory_category VARCHAR(30),
  ADD COLUMN IF NOT EXISTS patient_note_localized TEXT,
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

UPDATE prescription_items
   SET generic_name_upper = UPPER(generic_name)
 WHERE generic_name_upper IS NULL
   AND EXISTS (
     SELECT 1 FROM prescriptions p
      WHERE p.id = prescription_items.prescription_id
        AND p.is_locked = FALSE
   );

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rx_items_reg_category') THEN
    ALTER TABLE prescription_items
      ADD CONSTRAINT chk_rx_items_reg_category
      CHECK (
        regulatory_category IS NULL OR
        regulatory_category IN ('OTC', 'SCHEDULE_H', 'SCHEDULE_H1', 'NDPS', 'SCHEDULE_X')
      );
  END IF;
END $$;

-- 4. Extend rx_templates for specialty scoping
ALTER TABLE rx_templates
  ADD COLUMN IF NOT EXISTS specialty VARCHAR(120),
  ADD COLUMN IF NOT EXISTS language VARCHAR(10) NOT NULL DEFAULT 'en';

-- 5. Opaque Prescription QR Tokens (zero PHI in QR payload)
CREATE TABLE IF NOT EXISTS prescription_qr_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  token_prefix VARCHAR(16) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_by_patient_user_id INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rx_qr_tokens_rx ON prescription_qr_tokens (prescription_id, created_at DESC);

-- 6. Hospital Pharmacy Dispense Events (Rule 65(11) repeat tracking)
CREATE TABLE IF NOT EXISTS prescription_dispense_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  pharmacist_user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  hospital_id UUID NOT NULL REFERENCES hospitals(id) ON DELETE RESTRICT,
  dispense_status VARCHAR(30) NOT NULL
    CHECK (dispense_status IN ('DISPENSED', 'PARTIAL', 'STOCKOUT', 'FLAGGED_FOR_DOCTOR')),
  pharmacist_note TEXT,
  repeat_number INTEGER NOT NULL DEFAULT 1 CHECK (repeat_number >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rx_dispense_events_rx
  ON prescription_dispense_events (prescription_id, created_at DESC);
