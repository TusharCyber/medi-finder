-- 003_pharmacy_city_country.sql
-- Add optional city and country columns for global pharmacy hubs

ALTER TABLE pharmacies
  ADD COLUMN IF NOT EXISTS city VARCHAR(120),
  ADD COLUMN IF NOT EXISTS country VARCHAR(120);
