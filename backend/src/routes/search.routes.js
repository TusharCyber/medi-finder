const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../config/env');
const pool = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { safeString } = require('../utils/sanitize');

const router = express.Router();

const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  skip: () => env.nodeEnv === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many search requests. Please slow down.',
    },
  },
});

const searchQuerySchema = z.object({
  q: safeString(1, 200),
  lat: z.coerce.number().min(-90).max(90).default(12.9716),
  lng: z.coerce.number().min(-180).max(180).default(77.5946),
  radius_km: z.coerce.number().positive().max(200).default(10),
});

const prescriptionSearchSchema = z.object({
  medicine_names: z.array(safeString(1, 200)).min(1).max(20),
  lat: z.coerce.number().min(-90).max(90).default(12.9716),
  lng: z.coerce.number().min(-180).max(180).default(77.5946),
  radius_km: z.coerce.number().positive().max(200).default(10),
});

const HAVERSINE_SQL = `
  (
    6371 * ACOS(
      LEAST(1.0, GREATEST(-1.0,
        COS(RADIANS($2)) * COS(RADIANS(p.latitude)) * COS(RADIANS(p.longitude) - RADIANS($3)) +
        SIN(RADIANS($2)) * SIN(RADIANS(p.latitude))
      ))
    )
  )
`;

async function runMedicineSearch(q, lat, lng, radiusKm) {
  const pattern = `%${q}%`;

  const directSql = `
    SELECT * FROM (
      SELECT
        pi.inventory_id,
        pi.pharmacy_id,
        pi.medicine_id,
        pi.batch_number,
        pi.expiry_date,
        pi.unit_price,
        pi.stock_qty,
        pi.reserved_qty,
        (pi.stock_qty - pi.reserved_qty) AS available_qty,
        m.brand_name,
        m.generic_salt,
        m.dosage_form,
        m.strength,
        m.manufacturer,
        p.pharmacy_name,
        p.address,
        p.phone AS pharmacy_phone,
        p.latitude,
        p.longitude,
        ${HAVERSINE_SQL} AS distance_km
      FROM pharmacy_inventory pi
      JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
      JOIN medicines m ON m.medicine_id = pi.medicine_id
      WHERE p.verification_status = 'APPROVED'
        AND pi.is_available = TRUE
        AND (pi.stock_qty - pi.reserved_qty) > 0
        AND pi.expiry_date > CURRENT_DATE
        AND (m.brand_name ILIKE $1 OR m.generic_salt ILIKE $1)
    ) sub
    WHERE sub.distance_km <= $4
    ORDER BY sub.distance_km ASC, sub.unit_price ASC
    LIMIT 100
  `;

  const directRes = await pool.query(directSql, [pattern, lat, lng, radiusKm]);

  let salts = [...new Set(directRes.rows.map((r) => r.generic_salt.toLowerCase()))];
  if (salts.length === 0) {
    const catRes = await pool.query(
      `SELECT DISTINCT LOWER(generic_salt) AS salt
       FROM medicines
       WHERE brand_name ILIKE $1 OR generic_salt ILIKE $1`,
      [pattern]
    );
    salts = catRes.rows.map((r) => r.salt);
  }

  let genericAlternatives = [];
  if (salts.length > 0) {
    const directMedIds = [...new Set(directRes.rows.map((r) => r.medicine_id))];
    const altSql = `
      SELECT * FROM (
        SELECT
          pi.inventory_id,
          pi.pharmacy_id,
          pi.medicine_id,
          pi.batch_number,
          pi.expiry_date,
          pi.unit_price,
          pi.stock_qty,
          pi.reserved_qty,
          (pi.stock_qty - pi.reserved_qty) AS available_qty,
          m.brand_name,
          m.generic_salt,
          m.dosage_form,
          m.strength,
          m.manufacturer,
          p.pharmacy_name,
          p.address,
          p.phone AS pharmacy_phone,
          p.latitude,
          p.longitude,
          ${HAVERSINE_SQL} AS distance_km
        FROM pharmacy_inventory pi
        JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
        JOIN medicines m ON m.medicine_id = pi.medicine_id
        WHERE p.verification_status = 'APPROVED'
          AND pi.is_available = TRUE
          AND (pi.stock_qty - pi.reserved_qty) > 0
          AND pi.expiry_date > CURRENT_DATE
          AND LOWER(m.generic_salt) = ANY($1::text[])
          AND NOT (m.brand_name ILIKE $5)
      ) sub
      WHERE sub.distance_km <= $4
      ORDER BY sub.distance_km ASC, sub.unit_price ASC
      LIMIT 100
    `;
    const altRes = await pool.query(altSql, [salts, lat, lng, radiusKm, pattern]);
    genericAlternatives = altRes.rows.filter(
      (row) => !directMedIds.includes(row.medicine_id)
    );
  }

  return {
    query: q,
    results: directRes.rows,
    generic_alternatives: genericAlternatives,
  };
}

router.get(
  '/',
  searchLimiter,
  authenticate,
  authorize('PATIENT', 'CAREGIVER', 'ADMIN', 'PHARMACIST'),
  validate(searchQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { q, lat, lng, radius_km } = req.query;
    const data = await runMedicineSearch(q, lat, lng, radius_km);
    res.json(data);
  })
);

router.post(
  '/prescription',
  searchLimiter,
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  validate(prescriptionSearchSchema),
  asyncHandler(async (req, res) => {
    const { medicine_names, lat, lng, radius_km } = req.body;
    const items = await Promise.all(
      medicine_names.map((name) => runMedicineSearch(name, lat, lng, radius_km))
    );
    res.json({ items });
  })
);

module.exports = router;
