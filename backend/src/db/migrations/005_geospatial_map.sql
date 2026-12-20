-- 005_geospatial_map.sql
-- Geospatial PostGIS/Haversine indexing, state/pincode/source metadata, opening hours, inventory stock_status sync, and pg_trgm autocomplete

-- 1. Pharmacies columns & coordinate constraints
ALTER TABLE pharmacies
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city VARCHAR(120),
  ADD COLUMN IF NOT EXISTS state VARCHAR(120),
  ADD COLUMN IF NOT EXISTS pincode VARCHAR(12),
  ADD COLUMN IF NOT EXISTS country VARCHAR(120),
  ADD COLUMN IF NOT EXISTS phone VARCHAR(30),
  ADD COLUMN IF NOT EXISTS opening_hours VARCHAR(120) NOT NULL DEFAULT '08:00-22:00',
  ADD COLUMN IF NOT EXISTS is_24_hours BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'partner',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pharmacies_latitude') THEN
    ALTER TABLE pharmacies
      ADD CONSTRAINT chk_pharmacies_latitude CHECK (latitude BETWEEN -90 AND 90);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pharmacies_longitude') THEN
    ALTER TABLE pharmacies
      ADD CONSTRAINT chk_pharmacies_longitude CHECK (longitude BETWEEN -180 AND 180);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pharmacies_source') THEN
    ALTER TABLE pharmacies
      ADD CONSTRAINT chk_pharmacies_source CHECK (source IN ('partner', 'demo', 'osm_directory'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pharmacies_approved_coords
  ON pharmacies (verification_status, latitude, longitude);

CREATE INDEX IF NOT EXISTS idx_pharmacies_country_state
  ON pharmacies (country, state);

CREATE INDEX IF NOT EXISTS idx_pharmacies_pincode
  ON pharmacies (pincode);

-- 2. Enable PostGIS when available (with clean Haversine + lat/lng fallback otherwise)
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS postgis;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'PostGIS extension unavailable, falling back to Haversine + lat/lng indexes: %', SQLERRM;
  END;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
    EXECUTE 'ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS location GEOGRAPHY(Point, 4326)';
    EXECUTE 'UPDATE pharmacies SET location = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography WHERE location IS NULL';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_pharmacies_location_gist ON pharmacies USING GIST (location)';

    EXECUTE $sql$
      CREATE OR REPLACE FUNCTION sync_pharmacy_location()
      RETURNS TRIGGER AS $fn$
      BEGIN
        NEW.location := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql;
    $sql$;

    EXECUTE 'DROP TRIGGER IF EXISTS trg_pharmacies_sync_location ON pharmacies';
    EXECUTE 'CREATE TRIGGER trg_pharmacies_sync_location BEFORE INSERT OR UPDATE OF latitude, longitude ON pharmacies FOR EACH ROW EXECUTE FUNCTION sync_pharmacy_location()';
  END IF;
END $$;

-- 3. Inventory stock_status, quantity, price & last_verified_at sync
ALTER TABLE pharmacy_inventory
  ADD COLUMN IF NOT EXISTS stock_status VARCHAR(20) NOT NULL DEFAULT 'in_stock',
  ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_stock_status') THEN
    ALTER TABLE pharmacy_inventory
      ADD CONSTRAINT chk_inventory_stock_status CHECK (stock_status IN ('in_stock', 'low_stock', 'out_of_stock'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_quantity') THEN
    ALTER TABLE pharmacy_inventory
      ADD CONSTRAINT chk_inventory_quantity CHECK (quantity >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inventory_price') THEN
    ALTER TABLE pharmacy_inventory
      ADD CONSTRAINT chk_inventory_price CHECK (price >= 0);
  END IF;
END $$;

UPDATE pharmacy_inventory
SET quantity = GREATEST(stock_qty - reserved_qty, 0),
    price = unit_price,
    stock_status = CASE
      WHEN is_available = FALSE OR (stock_qty - reserved_qty) <= 0 THEN 'out_of_stock'
      WHEN (stock_qty - reserved_qty) <= 5 THEN 'low_stock'
      ELSE 'in_stock'
    END,
    last_verified_at = COALESCE(updated_at, NOW());

CREATE OR REPLACE FUNCTION sync_pharmacy_inventory_fields()
RETURNS TRIGGER AS $$
BEGIN
  NEW.quantity := GREATEST(NEW.stock_qty - NEW.reserved_qty, 0);
  NEW.price := NEW.unit_price;
  NEW.stock_status := CASE
    WHEN NEW.is_available = FALSE OR (NEW.stock_qty - NEW.reserved_qty) <= 0 THEN 'out_of_stock'
    WHEN (NEW.stock_qty - NEW.reserved_qty) <= 5 THEN 'low_stock'
    ELSE 'in_stock'
  END;

  IF TG_OP = 'INSERT' THEN
    NEW.last_verified_at := COALESCE(NEW.last_verified_at, NOW());
  ELSIF NEW.stock_qty IS DISTINCT FROM OLD.stock_qty
     OR NEW.reserved_qty IS DISTINCT FROM OLD.reserved_qty
     OR NEW.is_available IS DISTINCT FROM OLD.is_available
     OR NEW.unit_price IS DISTINCT FROM OLD.unit_price THEN
    NEW.last_verified_at := NOW();
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_pharmacy_inventory_sync_fields ON pharmacy_inventory;
CREATE TRIGGER trg_pharmacy_inventory_sync_fields
  BEFORE INSERT OR UPDATE ON pharmacy_inventory
  FOR EACH ROW
  EXECUTE FUNCTION sync_pharmacy_inventory_fields();

CREATE INDEX IF NOT EXISTS idx_inventory_medicine_pharmacy
  ON pharmacy_inventory (medicine_id, pharmacy_id);

-- 4. Typo-tolerant trigram & normalized text indexes on medicines
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm extension unavailable, using normalized B-tree indexes: %', SQLERRM;
  END;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_medicines_brand_trgm ON medicines USING GIN (brand_name gin_trgm_ops)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_medicines_salt_trgm ON medicines USING GIN (generic_salt gin_trgm_ops)';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_medicines_brand_salt_norm
  ON medicines (LOWER(TRIM(brand_name)), LOWER(TRIM(generic_salt)));
