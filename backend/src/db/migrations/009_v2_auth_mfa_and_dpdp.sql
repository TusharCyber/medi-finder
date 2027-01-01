-- 009_v2_auth_mfa_and_dpdp.sql
-- Adds token revocation versioning, DPDP grievance due_at,
-- incident timeline fields (Rule 7), and 1-year audit retention metadata.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE grievance_tickets
  ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days');

ALTER TABLE security_incidents
  ADD COLUMN IF NOT EXISTS initial_intimation_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dpb_detailed_report_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS principals_notified_at TIMESTAMPTZ;

ALTER TABLE audit_logs
  ADD COLUMN IF NOT EXISTS retention_until TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '365 days'),
  ADD COLUMN IF NOT EXISTS policy_tag VARCHAR(60) NOT NULL DEFAULT 'DPDP_MANDATORY_MIN_1Y';

CREATE TABLE IF NOT EXISTS v2_phone_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(30) NOT NULL,
  otp_hash CHAR(64) NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_v2_phone_otps_phone ON v2_phone_otps (phone, created_at DESC);
