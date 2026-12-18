const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../config/env');
const pool = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { safeString, sanitizeText } = require('../utils/sanitize');
const { matchesMedicineQuery } = require('../utils/medicineMatch');

const router = express.Router();

const worldMapLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  skip: () => env.nodeEnv === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many world map requests. Please wait a moment.',
    },
  },
});

const worldQuerySchema = z.object({
  q: z.string().max(200).optional(),
});

const phoneField = z
  .string()
  .trim()
  .regex(/^\+?[0-9\-\s]{7,20}$/, 'Invalid phone format')
  .optional()
  .nullable();

const createPharmacySchema = z.object({
  pharmacy_name: safeString(2, 200),
  license_number: safeString(3, 100),
  address: safeString(4, 500),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  phone: phoneField,
});

const updatePharmacySchema = z.object({
  pharmacy_name: safeString(2, 200).optional(),
  license_number: safeString(3, 100).optional(),
  address: safeString(4, 500).optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  phone: phoneField,
});

// Pharmacist registers their pharmacy (starts as PENDING)
router.post(
  '/',
  authenticate,
  authorize('PHARMACIST'),
  validate(createPharmacySchema),
  asyncHandler(async (req, res) => {
    const existing = await pool.query(
      'SELECT pharmacy_id FROM pharmacies WHERE owner_id = $1',
      [req.user.user_id]
    );
    if (existing.rowCount > 0) {
      throw new AppError(409, 'You have already registered a pharmacy', 'PHARMACY_EXISTS');
    }

    const { pharmacy_name, license_number, address, latitude, longitude, phone } = req.body;
    const result = await pool.query(
      `INSERT INTO pharmacies (
         owner_id, pharmacy_name, license_number, address, latitude, longitude, phone, verification_status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING')
       RETURNING *`,
      [req.user.user_id, pharmacy_name, license_number, address, latitude, longitude, phone || null]
    );

    res.status(201).json({ pharmacy: result.rows[0] });
  })
);

// Pharmacist views their own pharmacy
router.get(
  '/mine',
  authenticate,
  authorize('PHARMACIST'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      'SELECT * FROM pharmacies WHERE owner_id = $1',
      [req.user.user_id]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'No pharmacy registered for this account', 'NOT_FOUND');
    }
    res.json({ pharmacy: result.rows[0] });
  })
);

// Pharmacist updates their own pharmacy
router.put(
  '/mine',
  authenticate,
  authorize('PHARMACIST'),
  validate(updatePharmacySchema),
  asyncHandler(async (req, res) => {
    const currentRes = await pool.query(
      'SELECT * FROM pharmacies WHERE owner_id = $1',
      [req.user.user_id]
    );
    if (currentRes.rowCount === 0) {
      throw new AppError(404, 'No pharmacy registered for this account', 'NOT_FOUND');
    }
    const current = currentRes.rows[0];

    const nextLicense = req.body.license_number ?? current.license_number;
    const licenseChanged = nextLicense !== current.license_number;
    const nextStatus = licenseChanged ? 'PENDING' : current.verification_status;

    const result = await pool.query(
      `UPDATE pharmacies
       SET pharmacy_name = $1,
           license_number = $2,
           address = $3,
           latitude = $4,
           longitude = $5,
           phone = $6,
           verification_status = $7,
           updated_at = NOW()
       WHERE pharmacy_id = $8 AND owner_id = $9
       RETURNING *`,
      [
        req.body.pharmacy_name ?? current.pharmacy_name,
        nextLicense,
        req.body.address ?? current.address,
        req.body.latitude ?? current.latitude,
        req.body.longitude ?? current.longitude,
        req.body.phone !== undefined ? req.body.phone : current.phone,
        nextStatus,
        current.pharmacy_id,
        req.user.user_id,
      ]
    );

    res.json({ pharmacy: result.rows[0] });
  })
);

// Public directory of all APPROVED pharmacies worldwide with stock summary & optional search filter
router.get(
  '/world',
  worldMapLimiter,
  validate(worldQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? sanitizeText(req.query.q).trim() : '';

    const pharmRes = await pool.query(
      `SELECT pharmacy_id, pharmacy_name, city, country, address, latitude, longitude
       FROM pharmacies
       WHERE verification_status = 'APPROVED'
       ORDER BY pharmacy_id ASC`
    );

    const invRes = await pool.query(
      `SELECT
         pi.inventory_id,
         pi.pharmacy_id,
         pi.medicine_id,
         pi.batch_number,
         pi.expiry_date,
         pi.unit_price,
         (pi.stock_qty - pi.reserved_qty) AS available_qty,
         m.brand_name,
         m.generic_salt,
         m.dosage_form,
         m.strength
       FROM pharmacy_inventory pi
       JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
       JOIN medicines m ON m.medicine_id = pi.medicine_id
       WHERE p.verification_status = 'APPROVED'
         AND pi.is_available = TRUE
         AND (pi.stock_qty - pi.reserved_qty) > 0
         AND pi.expiry_date > CURRENT_DATE
       ORDER BY pi.unit_price ASC, pi.inventory_id ASC`
    );

    const invByPharmacy = new Map();
    for (const row of invRes.rows) {
      if (!invByPharmacy.has(row.pharmacy_id)) {
        invByPharmacy.set(row.pharmacy_id, []);
      }
      invByPharmacy.get(row.pharmacy_id).push(row);
    }

    const toMedDto = (row) => ({
      inventoryId: row.inventory_id,
      medicineId: row.medicine_id,
      brandName: row.brand_name,
      genericSalt: row.generic_salt,
      dosageForm: row.dosage_form,
      strength: row.strength,
      batchNumber: row.batch_number,
      expiryDate: row.expiry_date,
      unitPrice: Number(row.unit_price),
      availableQty: Number(row.available_qty),
    });

    const pharmacies = pharmRes.rows.map((p) => {
      const items = invByPharmacy.get(p.pharmacy_id) || [];
      const distinctMedicineCount = new Set(items.map((r) => r.medicine_id)).size;
      const totalAvailableUnits = items.reduce(
        (acc, r) => acc + Number(r.available_qty || 0),
        0
      );
      const matched = rawQ
        ? items.filter((row) => matchesMedicineQuery(rawQ, row)).map(toMedDto)
        : [];
      const hasLowStockItem = items.some((r) => Number(r.available_qty) <= 5);

      return {
        id: p.pharmacy_id,
        name: p.pharmacy_name,
        city: p.city || 'University Town',
        country: p.country || 'India',
        address: p.address,
        lat: Number(p.latitude),
        lng: Number(p.longitude),
        totalMedicinesInStock: distinctMedicineCount,
        totalAvailableUnits,
        isLowStock: totalAvailableUnits === 0 || (hasLowStockItem && totalAvailableUnits < 35),
        matchedMedicines: matched,
        featuredMedicines: items.slice(0, 6).map(toMedDto),
        hasMatch: rawQ ? matched.length > 0 : false,
      };
    });

    const matchingHubCount = rawQ
      ? pharmacies.filter((p) => p.hasMatch).length
      : pharmacies.length;

    res.json({
      query: rawQ || null,
      totalApprovedPharmacies: pharmacies.length,
      matchingHubCount,
      pharmacies,
    });
  })
);

module.exports = router;
