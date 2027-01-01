const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../config/env');
const pool = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { safeString, positiveIntId, sanitizeText } = require('../utils/sanitize');
const { matchesMedicineQuery } = require('../utils/medicineMatch');
const { isTrgmEnabled } = require('../utils/geospatial');

const router = express.Router();

const bulkSearchLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  skip: () => env.nodeEnv === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many bulk search requests. Please wait a moment.',
    },
  },
});

const medicineSchema = z
  .object({
    brand_name: safeString(2, 200),
    generic_salt: safeString(2, 200),
    dosage_form: safeString(2, 100),
    strength: safeString(1, 100),
    manufacturer: safeString(2, 200),
  })
  .strict();

const updateMedicineSchema = medicineSchema.partial().refine(
  (obj) => Object.keys(obj).length > 0,
  { message: 'At least one field must be provided for update' }
);

const idParamSchema = z.object({
  medicineId: positiveIntId,
});

const MEDICINE_SOURCES = ['SEED', 'NRCES_CDCI', 'RXNORM', 'OPENFDA_NDC', 'WHO_EML', 'EMA'];

const listMedicinesQuerySchema = z.object({
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  country_code: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() ? sanitizeText(v).toUpperCase() : undefined),
    z.string().max(10).optional()
  ),
  source: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() ? sanitizeText(v).toUpperCase() : undefined),
    z.enum(MEDICINE_SOURCES).optional()
  ),
  is_essential: z.preprocess((v) => {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase();
      if (s === 'true' || s === '1') return true;
      if (s === 'false' || s === '0') return false;
    }
    return undefined;
  }, z.boolean().optional()),
});

const bulkSearchSchema = z
  .object({
    medicines: z.array(z.string().max(300)).min(1, 'Provide at least one medicine').max(200),
    lat: z.coerce.number().min(-90).max(90).default(12.9716),
    lng: z.coerce.number().min(-180).max(180).default(77.5946),
    radiusKm: z.coerce.number().positive().max(200).optional(),
    radius_km: z.coerce.number().positive().max(200).optional(),
  })
  .strict();

// Bulk search up to 100 medicines across nearby APPROVED pharmacies
router.post(
  '/bulk-search',
  bulkSearchLimiter,
  authenticate,
  authorize('PATIENT', 'CAREGIVER', 'ADMIN', 'PHARMACIST'),
  validate(bulkSearchSchema),
  asyncHandler(async (req, res) => {
    const rawList = req.body.medicines;
    if (rawList.length > 100) {
      throw new AppError(
        400,
        'Maximum of 100 medicines allowed per bulk search',
        'BULK_LIMIT_EXCEEDED'
      );
    }

    const seen = new Set();
    const uniqueQueries = [];
    for (const raw of rawList) {
      const cleaned = sanitizeText(raw).slice(0, 200);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueQueries.push(cleaned);
      }
    }

    if (uniqueQueries.length === 0) {
      throw new AppError(400, 'Provide at least one non-empty medicine name', 'VALIDATION_ERROR');
    }
    if (uniqueQueries.length > 100) {
      throw new AppError(
        400,
        'Maximum of 100 unique medicines allowed per bulk search',
        'BULK_LIMIT_EXCEEDED'
      );
    }

    const lat = req.body.lat;
    const lng = req.body.lng;
    const radiusKm = req.body.radiusKm ?? req.body.radius_km ?? 10;

    // Fetch all nearby approved pharmacies within radiusKm
    const pharmaciesRes = await pool.query(
      `SELECT * FROM (
         SELECT
           p.pharmacy_id,
           p.pharmacy_name,
           p.address,
           p.phone,
           p.latitude,
           p.longitude,
           (
             6371 * ACOS(
               LEAST(1.0, GREATEST(-1.0,
                 COS(RADIANS($1)) * COS(RADIANS(p.latitude)) * COS(RADIANS(p.longitude) - RADIANS($2)) +
                 SIN(RADIANS($1)) * SIN(RADIANS(p.latitude))
               ))
             )
           ) AS distance_km
         FROM pharmacies p
         WHERE p.verification_status = 'APPROVED'
       ) sub
       WHERE sub.distance_km <= $3
       ORDER BY sub.distance_km ASC`,
      [lat, lng, radiusKm]
    );

    const nearbyPharmacies = pharmaciesRes.rows;
    const pharmacyIds = nearbyPharmacies.map((p) => p.pharmacy_id);

    let inventoryRows = [];
    if (pharmacyIds.length > 0) {
      const invRes = await pool.query(
        `SELECT
           pi.inventory_id,
           pi.pharmacy_id,
           pi.medicine_id,
           pi.batch_number,
           pi.unit_price,
           (pi.stock_qty - pi.reserved_qty) AS available_stock,
           m.brand_name,
           m.generic_salt,
           m.strength,
           m.dosage_form
         FROM pharmacy_inventory pi
         JOIN medicines m ON m.medicine_id = pi.medicine_id
         WHERE pi.pharmacy_id = ANY($1::int[])
           AND pi.is_available = TRUE
           AND (pi.stock_qty - pi.reserved_qty) > 0
           AND pi.expiry_date > CURRENT_DATE
         ORDER BY pi.unit_price ASC`,
        [pharmacyIds]
      );
      inventoryRows = invRes.rows;
    }

    const invByPharmacy = new Map();
    for (const row of inventoryRows) {
      if (!invByPharmacy.has(row.pharmacy_id)) {
        invByPharmacy.set(row.pharmacy_id, []);
      }
      invByPharmacy.get(row.pharmacy_id).push(row);
    }

    const bestMatchPerQuery = new Map();
    const rankedPharmacies = [];

    for (const pharm of nearbyPharmacies) {
      const stockList = invByPharmacy.get(pharm.pharmacy_id) || [];
      const availableItems = [];
      const missingItems = [];
      let estimatedTotalPrice = 0;

      for (const query of uniqueQueries) {
        const match = stockList.find((row) => matchesMedicineQuery(query, row));
        if (match) {
          const price = Number(match.unit_price);
          estimatedTotalPrice += price;
          availableItems.push({
            query,
            inventoryId: match.inventory_id,
            medicineId: match.medicine_id,
            medicineName: `${match.brand_name} (${match.strength})`,
            genericSalt: match.generic_salt,
            batchNumber: match.batch_number,
            price,
            availableStock: Number(match.available_stock),
          });

          const prevBest = bestMatchPerQuery.get(query);
          if (
            !prevBest ||
            price < prevBest.lowestPrice ||
            (price === prevBest.lowestPrice &&
              Number(pharm.distance_km) < prevBest.distanceKm)
          ) {
            bestMatchPerQuery.set(query, {
              lowestPrice: price,
              bestPharmacyId: pharm.pharmacy_id,
              bestPharmacyName: pharm.pharmacy_name,
              distanceKm: Number(pharm.distance_km),
              count: (prevBest?.count || 0) + 1,
            });
          } else {
            prevBest.count += 1;
          }
        } else {
          missingItems.push(query);
        }
      }

      if (availableItems.length > 0) {
        rankedPharmacies.push({
          pharmacyId: pharm.pharmacy_id,
          pharmacyName: pharm.pharmacy_name,
          address: pharm.address,
          distanceKm: Number(Number(pharm.distance_km).toFixed(2)),
          matchedCount: availableItems.length,
          totalRequested: uniqueQueries.length,
          estimatedTotalPrice: Number(estimatedTotalPrice.toFixed(2)),
          availableItems,
          missingItems,
        });
      }
    }

    rankedPharmacies.sort((a, b) => {
      if (b.matchedCount !== a.matchedCount) {
        return b.matchedCount - a.matchedCount;
      }
      return a.distanceKm - b.distanceKm;
    });

    const itemSummary = uniqueQueries.map((query) => {
      const best = bestMatchPerQuery.get(query);
      if (!best) {
        return {
          query,
          found: false,
          lowestPrice: null,
          bestPharmacyId: null,
          bestPharmacyName: null,
          matchingPharmacyCount: 0,
        };
      }
      return {
        query,
        found: true,
        lowestPrice: best.lowestPrice,
        bestPharmacyId: best.bestPharmacyId,
        bestPharmacyName: best.bestPharmacyName,
        matchingPharmacyCount: best.count,
      };
    });

    res.json({
      requestedCount: uniqueQueries.length,
      pharmacies: rankedPharmacies,
      itemSummary,
    });
  })
);

// Paginated, trigram-indexed catalogue search & metadata filtering
router.get(
  '/',
  authenticate,
  validate(listMedicinesQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? sanitizeText(req.query.q).trim().slice(0, 200) : '';
    const limit = req.query.limit;
    const offset = req.query.offset;
    const countryCode = req.query.country_code;
    const source = req.query.source;
    const isEssential = req.query.is_essential;

    const params = [];
    const conditions = [];

    if (source) {
      params.push(source);
      conditions.push(`source = $${params.length}`);
    }
    if (countryCode) {
      params.push(countryCode);
      conditions.push(`UPPER(country_code) = $${params.length}`);
    }
    if (isEssential !== undefined) {
      params.push(isEssential);
      conditions.push(`is_essential = $${params.length}`);
    }

    const trgm = q ? await isTrgmEnabled() : false;
    let orderClause = 'ORDER BY brand_name ASC, strength ASC';

    if (q) {
      const pattern = `%${q}%`;
      params.push(pattern);
      const patternIdx = params.length;

      if (trgm && q.length >= 3) {
        params.push(q);
        const rawIdx = params.length;
        conditions.push(
          `(LOWER(brand_name) ILIKE LOWER($${patternIdx})
            OR LOWER(COALESCE(generic_name, generic_salt)) ILIKE LOWER($${patternIdx})
            OR manufacturer ILIKE $${patternIdx}
            OR similarity(LOWER(brand_name), LOWER($${rawIdx})) > 0.25
            OR similarity(LOWER(COALESCE(generic_name, generic_salt)), LOWER($${rawIdx})) > 0.25)`
        );
        orderClause = `ORDER BY
          (LOWER(brand_name) ILIKE LOWER($${patternIdx})) DESC,
          GREATEST(
            similarity(LOWER(brand_name), LOWER($${rawIdx})),
            similarity(LOWER(COALESCE(generic_name, generic_salt)), LOWER($${rawIdx}))
          ) DESC,
          brand_name ASC,
          strength ASC`;
      } else {
        conditions.push(
          `(LOWER(brand_name) ILIKE LOWER($${patternIdx})
            OR LOWER(COALESCE(generic_name, generic_salt)) ILIKE LOWER($${patternIdx})
            OR manufacturer ILIKE $${patternIdx})`
        );
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countQuery = pool.query(
      `SELECT COUNT(*)::int AS total FROM medicines ${whereClause}`,
      params
    );

    const listParams = [...params, limit, offset];
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;

    const listQuery = pool.query(
      `SELECT *
         FROM medicines
        ${whereClause}
        ${orderClause}
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      listParams
    );

    const [countRes, listRes] = await Promise.all([countQuery, listQuery]);
    const total = countRes.rows[0].total;
    const hasMore = offset + listRes.rows.length < total;

    return res.json({
      medicines: listRes.rows,
      pagination: {
        limit,
        offset,
        total,
        hasMore,
        nextOffset: hasMore ? offset + listRes.rows.length : null,
      },
    });
  })
);

// Typo-tolerant medicine & area autocomplete suggestions for the map search bar
router.get(
  '/suggest',
  bulkSearchLimiter,
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? sanitizeText(req.query.q).trim().slice(0, 100) : '';
    if (!q) {
      const [medsRes, citiesRes] = await Promise.all([
        pool.query(
          `SELECT medicine_id, brand_name, generic_salt, strength, dosage_form
           FROM medicines
           ORDER BY brand_name ASC
           LIMIT 10`
        ),
        pool.query(
          `SELECT DISTINCT city
           FROM pharmacies
           WHERE verification_status = 'APPROVED' AND city IS NOT NULL AND TRIM(city) <> ''
           ORDER BY city ASC
           LIMIT 10`
        ),
      ]);
      return res.json({
        medicines: medsRes.rows,
        areas: citiesRes.rows.map((r) => r.city),
      });
    }

    const pattern = `%${q}%`;
    const trgm = await isTrgmEnabled();

    const medsQuery = trgm
      ? pool.query(
          `SELECT medicine_id, brand_name, generic_salt, strength, dosage_form,
                  GREATEST(similarity(brand_name, $1), similarity(generic_salt, $1)) AS score
           FROM medicines
           WHERE brand_name ILIKE $2
              OR generic_salt ILIKE $2
              OR similarity(brand_name, $1) > 0.2
              OR similarity(generic_salt, $1) > 0.2
           ORDER BY (brand_name ILIKE $2) DESC, score DESC, brand_name ASC
           LIMIT 10`,
          [q, pattern]
        )
      : pool.query(
          `SELECT medicine_id, brand_name, generic_salt, strength, dosage_form
           FROM medicines
           WHERE brand_name ILIKE $1 OR generic_salt ILIKE $1
           ORDER BY (LOWER(brand_name) LIKE LOWER($2)) DESC, brand_name ASC
           LIMIT 10`,
          [pattern, `${q}%`]
        );

    const areasQuery = pool.query(
      `SELECT DISTINCT COALESCE(NULLIF(TRIM(city), ''), state, 'India') AS area
       FROM pharmacies
       WHERE verification_status = 'APPROVED'
         AND (city ILIKE $1 OR state ILIKE $1 OR pincode ILIKE $1 OR address ILIKE $1 OR pharmacy_name ILIKE $1)
       ORDER BY area ASC
       LIMIT 8`,
      [pattern]
    );

    const [medsRes, areasRes] = await Promise.all([medsQuery, areasQuery]);
    return res.json({
      medicines: medsRes.rows,
      areas: areasRes.rows.map((r) => r.area),
    });
  })
);

router.get(
  '/:medicineId',
  authenticate,
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      'SELECT * FROM medicines WHERE medicine_id = $1',
      [req.params.medicineId]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'Medicine not found', 'NOT_FOUND');
    }
    res.json({ medicine: result.rows[0] });
  })
);

// ADMIN: Create medicine in catalogue
router.post(
  '/',
  authenticate,
  authorize('ADMIN'),
  validate(medicineSchema),
  asyncHandler(async (req, res) => {
    const { brand_name, generic_salt, dosage_form, strength, manufacturer } = req.body;
    const result = await pool.query(
      `INSERT INTO medicines (brand_name, generic_salt, dosage_form, strength, manufacturer)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [brand_name, generic_salt, dosage_form, strength, manufacturer]
    );
    res.status(201).json({ medicine: result.rows[0] });
  })
);

// ADMIN: Update medicine
router.put(
  '/:medicineId',
  authenticate,
  authorize('ADMIN'),
  validate(idParamSchema, 'params'),
  validate(updateMedicineSchema),
  asyncHandler(async (req, res) => {
    const currentRes = await pool.query(
      'SELECT * FROM medicines WHERE medicine_id = $1',
      [req.params.medicineId]
    );
    if (currentRes.rowCount === 0) {
      throw new AppError(404, 'Medicine not found', 'NOT_FOUND');
    }
    const current = currentRes.rows[0];

    const result = await pool.query(
      `UPDATE medicines
       SET brand_name = $1,
           generic_salt = $2,
           dosage_form = $3,
           strength = $4,
           manufacturer = $5,
           updated_at = NOW()
       WHERE medicine_id = $6
       RETURNING *`,
      [
        req.body.brand_name ?? current.brand_name,
        req.body.generic_salt ?? current.generic_salt,
        req.body.dosage_form ?? current.dosage_form,
        req.body.strength ?? current.strength,
        req.body.manufacturer ?? current.manufacturer,
        current.medicine_id,
      ]
    );
    res.json({ medicine: result.rows[0] });
  })
);

// ADMIN: Delete medicine
router.delete(
  '/:medicineId',
  authenticate,
  authorize('ADMIN'),
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      'DELETE FROM medicines WHERE medicine_id = $1 RETURNING medicine_id',
      [req.params.medicineId]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'Medicine not found', 'NOT_FOUND');
    }
    res.json({ deleted: true, medicine_id: result.rows[0].medicine_id });
  })
);

module.exports = router;
