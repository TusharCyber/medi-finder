-- 007_global_medicine_catalogue.sql
-- Expand medicines schema for scalable multi-source global catalogue imports
-- while preserving all existing columns, constraints, IDs, and foreign keys.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE medicines
  ADD COLUMN IF NOT EXISTS generic_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS active_ingredients TEXT,
  ADD COLUMN IF NOT EXISTS strength VARCHAR(100),
  ADD COLUMN IF NOT EXISTS dosage_form VARCHAR(100),
  ADD COLUMN IF NOT EXISTS manufacturer VARCHAR(200),
  ADD COLUMN IF NOT EXISTS country_code VARCHAR(10),
  ADD COLUMN IF NOT EXISTS atc_code VARCHAR(32),
  ADD COLUMN IF NOT EXISTS is_essential BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS source VARCHAR(30) NOT NULL DEFAULT 'SEED',
  ADD COLUMN IF NOT EXISTS external_code VARCHAR(120);

-- Backfill generic_name cleanly from existing generic_salt for seeded records
UPDATE medicines
   SET generic_name = generic_salt
 WHERE generic_name IS NULL
   AND generic_salt IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_medicines_source'
  ) THEN
    ALTER TABLE medicines
      ADD CONSTRAINT chk_medicines_source
      CHECK (source IN ('SEED', 'NRCES_CDCI', 'RXNORM', 'OPENFDA_NDC', 'WHO_EML', 'EMA'));
  END IF;
END $$;

-- Partial unique index for idempotent multi-source re-imports
CREATE UNIQUE INDEX IF NOT EXISTS idx_medicines_source_external_code
  ON medicines (source, external_code)
  WHERE external_code IS NOT NULL;

-- Trigram GIN indexes on normalized medicine brand_name & generic_name for 100k+ row search
CREATE INDEX IF NOT EXISTS idx_medicines_brand_trgm
  ON medicines USING gin (brand_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_medicines_generic_name_trgm
  ON medicines USING gin (generic_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_medicines_brand_lower_trgm
  ON medicines USING gin (LOWER(brand_name) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_medicines_generic_lower_trgm
  ON medicines USING gin (LOWER(COALESCE(generic_name, generic_salt)) gin_trgm_ops);

-- Filtering indexes for API search
CREATE INDEX IF NOT EXISTS idx_medicines_source
  ON medicines (source);

CREATE INDEX IF NOT EXISTS idx_medicines_country_code
  ON medicines (country_code)
  WHERE country_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_medicines_is_essential
  ON medicines (is_essential)
  WHERE is_essential = TRUE;
