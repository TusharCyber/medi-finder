const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../config/env');
const pool = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { verifyCaptcha } = require('../middleware/verifyCaptcha');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { safeString, sanitizeText } = require('../utils/sanitize');
const { matchesMedicineQuery } = require('../utils/medicineMatch');
const { parseBoolParam, queryGeospatialPharmacies } = require('../utils/geospatial');
const { fetchOsmPharmaciesInBounds } = require('../utils/osmDirectory');
const {
  ALLOWED_LICENSE_TYPES,
  decodeLicenseDocument,
  evaluateLicensePreChecks,
  normalizeLicenseNumber,
} = require('../services/licenseVerification.service');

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

const optionalRadiusSchema = z
  .union([z.string(), z.number()])
  .optional()
  .transform((val, ctx) => {
    if (val === undefined || val === null) return null;
    const str = String(val).trim().toLowerCase();
    if (!str || str === 'all' || str === 'none') return null;
    const num = Number(str);
    if (!Number.isFinite(num) || num <= 0 || num > 20000) {
      ctx.addIssue({
        code: 'custom',
        message: 'radius_km must be between 0.1 and 20000 or "all"',
      });
      return z.NEVER;
    }
    return num;
  });

const nearbyQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90).default(22.5937),
  lng: z.coerce.number().min(-180).max(180).default(78.9629),
  radius_km: optionalRadiusSchema,
  country: z.string().trim().max(80).default('IN'),
  state: z.string().trim().max(120).optional(),
  pincode: z.string().trim().max(12).optional(),
  medicine_id: z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : v),
    z.coerce.number().int().positive().optional()
  ),
  q: z.string().max(200).optional(),
  in_stock_only: z.string().optional(),
  open_now: z.string().optional(),
  is_24_hours: z.string().optional(),
  include_directory: z.string().optional(),
  sort: z.enum(['nearest', 'lowest_price']).default('nearest'),
  limit: z.coerce.number().int().min(1).max(300).default(250),
});

const inBoundsQuerySchema = z
  .object({
    minLat: z.coerce.number().min(-90).max(90),
    minLng: z.coerce.number().min(-180).max(180),
    maxLat: z.coerce.number().min(-90).max(90),
    maxLng: z.coerce.number().min(-180).max(180),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    country: z.string().trim().max(80).default('IN'),
    state: z.string().trim().max(120).optional(),
    pincode: z.string().trim().max(12).optional(),
    medicine_id: z.preprocess(
      (v) => (v === '' || v === undefined ? undefined : v),
      z.coerce.number().int().positive().optional()
    ),
    q: z.string().max(200).optional(),
    in_stock_only: z.string().optional(),
    open_now: z.string().optional(),
    is_24_hours: z.string().optional(),
    include_directory: z.string().optional(),
    sort: z.enum(['nearest', 'lowest_price']).default('nearest'),
    limit: z.coerce.number().int().min(1).max(300).default(250),
  })
  .refine((d) => d.minLat <= d.maxLat, {
    message: 'minLat must be <= maxLat',
  })
  .refine((d) => d.minLng <= d.maxLng, {
    message: 'minLng must be <= maxLng',
  });

const phoneField = z
  .string()
  .trim()
  .regex(/^\+?[0-9\-\s]{7,20}$/, 'Invalid phone format')
  .optional()
  .nullable();

const licenseDocumentInputSchema = z
  .object({
    file_name: safeString(1, 200).optional(),
    fileName: safeString(1, 200).optional(),
    data_base64: z.string().min(4).max(4 * 1024 * 1024).optional(),
    dataBase64: z.string().min(4).max(4 * 1024 * 1024).optional(),
  })
  .strict()
  .optional()
  .nullable();

const optionalExpiryDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'license_expiry_date must be YYYY-MM-DD')
  .optional()
  .nullable();

const createPharmacySchema = z
  .object({
    pharmacy_name: safeString(2, 200),
    license_number: safeString(3, 100),
    license_type: z.enum(ALLOWED_LICENSE_TYPES).optional().nullable(),
    license_expiry_date: optionalExpiryDateSchema,
    license_document: licenseDocumentInputSchema,
    address: safeString(4, 500),
    city: safeString(2, 100).optional().nullable(),
    state: safeString(2, 100).optional().nullable(),
    pincode: safeString(3, 20).optional().nullable(),
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    phone: phoneField,
  })
  .strict();

const updatePharmacySchema = z
  .object({
    pharmacy_name: safeString(2, 200).optional(),
    license_number: safeString(3, 100).optional(),
    license_type: z.enum(ALLOWED_LICENSE_TYPES).optional().nullable(),
    license_expiry_date: optionalExpiryDateSchema,
    license_document: licenseDocumentInputSchema,
    resubmit: z.boolean().optional(),
    address: safeString(4, 500).optional(),
    city: safeString(2, 100).optional().nullable(),
    state: safeString(2, 100).optional().nullable(),
    pincode: safeString(3, 20).optional().nullable(),
    latitude: z.coerce.number().min(-90).max(90).optional(),
    longitude: z.coerce.number().min(-180).max(180).optional(),
    phone: phoneField,
  })
  .strict();

// Pharmacist registers their pharmacy (always starts as PENDING; never auto-approved)
router.post(
  '/',
  authenticate,
  authorize('PHARMACIST'),
  verifyCaptcha('register_pharmacy'),
  validate(createPharmacySchema),
  asyncHandler(async (req, res) => {
    const existing = await pool.query(
      'SELECT pharmacy_id FROM pharmacies WHERE owner_id = $1',
      [req.user.user_id]
    );
    if (existing.rowCount > 0) {
      throw new AppError(409, 'You have already registered a pharmacy', 'PHARMACY_EXISTS');
    }

    const decodedDoc = req.body.license_document
      ? decodeLicenseDocument(req.body.license_document)
      : null;

    const {
      pharmacy_name,
      license_number,
      license_type,
      license_expiry_date,
      address,
      city,
      state,
      pincode,
      latitude,
      longitude,
      phone,
    } = req.body;
    const normalizedLicense = normalizeLicenseNumber(license_number);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `INSERT INTO pharmacies (
           owner_id, pharmacy_name, license_number, license_type, license_expiry_date,
           address, city, state, pincode, latitude, longitude, phone, verification_status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'PENDING')
         RETURNING *`,
        [
          req.user.user_id,
          pharmacy_name,
          normalizedLicense,
          license_type || null,
          license_expiry_date || null,
          address,
          city || null,
          state || null,
          pincode || null,
          latitude,
          longitude,
          phone || null,
        ]
      );
      const inserted = result.rows[0];

      if (decodedDoc) {
        await client.query(
          `INSERT INTO pharmacy_license_documents (
             pharmacy_id, file_name, mime_type, file_size_bytes, file_sha256, file_data
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (pharmacy_id) DO UPDATE
             SET file_name = EXCLUDED.file_name,
                 mime_type = EXCLUDED.mime_type,
                 file_size_bytes = EXCLUDED.file_size_bytes,
                 file_sha256 = EXCLUDED.file_sha256,
                 file_data = EXCLUDED.file_data,
                 uploaded_at = NOW()`,
          [
            inserted.pharmacy_id,
            decodedDoc.fileName,
            decodedDoc.mimeType,
            decodedDoc.fileSizeBytes,
            decodedDoc.fileSha256,
            decodedDoc.fileData,
          ]
        );
        await client.query(
          `INSERT INTO license_verification_logs (
             pharmacy_id, actor_user_id, action, check_status_after, notes, details
           )
           VALUES ($1, $2, 'DOC_UPLOADED', $3, $4, $5::jsonb)`,
          [
            inserted.pharmacy_id,
            req.user.user_id,
            inserted.license_check_status,
            `Uploaded ${decodedDoc.fileName} (${decodedDoc.mimeType}, ${decodedDoc.fileSizeBytes} bytes).`,
            JSON.stringify({ sha256: decodedDoc.fileSha256, mime_type: decodedDoc.mimeType }),
          ]
        );
      }

      const preCheck = await evaluateLicensePreChecks(client, inserted, { runOcr: false });
      await client.query(
        `INSERT INTO license_verification_logs (
           pharmacy_id, actor_user_id, action, check_status_after, notes, details
         )
         VALUES ($1, $2, 'AUTO_CHECK', $3, $4, $5::jsonb)`,
        [
          inserted.pharmacy_id,
          req.user.user_id,
          preCheck.check_status,
          preCheck.notes,
          JSON.stringify(preCheck.details),
        ]
      );

      await client.query('COMMIT');
      res.status(201).json({
        pharmacy: preCheck.pharmacy,
        license_check: {
          check_status: preCheck.check_status,
          check_mode: preCheck.check_mode,
          notes: preCheck.notes,
          details: preCheck.details,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// Pharmacist views their own pharmacy
router.get(
  '/mine',
  authenticate,
  authorize('PHARMACIST'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT p.*,
              (d.pharmacy_id IS NOT NULL) AS has_license_document,
              d.file_name AS license_doc_file_name,
              d.mime_type AS license_doc_mime_type,
              d.file_size_bytes AS license_doc_size_bytes,
              d.file_sha256 AS license_doc_sha256,
              d.uploaded_at AS license_doc_uploaded_at
         FROM pharmacies p
         LEFT JOIN pharmacy_license_documents d ON d.pharmacy_id = p.pharmacy_id
        WHERE p.owner_id = $1`,
      [req.user.user_id]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'No pharmacy registered for this account', 'NOT_FOUND');
    }
    res.json({ pharmacy: result.rows[0] });
  })
);

// Pharmacist updates or resubmits their own pharmacy license & details
router.put(
  '/mine',
  authenticate,
  authorize('PHARMACIST'),
  validate(updatePharmacySchema),
  asyncHandler(async (req, res) => {
    const decodedDoc = req.body.license_document
      ? decodeLicenseDocument(req.body.license_document)
      : null;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const currentRes = await client.query(
        'SELECT * FROM pharmacies WHERE owner_id = $1 FOR UPDATE',
        [req.user.user_id]
      );
      if (currentRes.rowCount === 0) {
        throw new AppError(404, 'No pharmacy registered for this account', 'NOT_FOUND');
      }
      const current = currentRes.rows[0];

      const nextLicense = req.body.license_number !== undefined
        ? normalizeLicenseNumber(req.body.license_number)
        : current.license_number;
      const nextLicenseType = req.body.license_type !== undefined
        ? req.body.license_type
        : current.license_type;
      const nextExpiry = req.body.license_expiry_date !== undefined
        ? req.body.license_expiry_date
        : current.license_expiry_date;

      const currentExpiryStr = current.license_expiry_date
        ? new Date(current.license_expiry_date).toISOString().slice(0, 10)
        : null;
      const nextExpiryStr = nextExpiry
        ? new Date(nextExpiry).toISOString().slice(0, 10)
        : null;

      const licenseChanged =
        nextLicense !== current.license_number ||
        nextLicenseType !== current.license_type ||
        nextExpiryStr !== currentExpiryStr ||
        Boolean(decodedDoc) ||
        req.body.resubmit === true;

      const nextStatus = licenseChanged ? 'PENDING' : current.verification_status;
      const nextRejectionReason = licenseChanged ? null : current.rejection_reason;

      const result = await client.query(
        `UPDATE pharmacies
         SET pharmacy_name = $1,
             license_number = $2,
             license_type = $3,
             license_expiry_date = $4,
             address = $5,
             city = $6,
             state = $7,
             pincode = $8,
             latitude = $9,
             longitude = $10,
             phone = $11,
             verification_status = $12,
             rejection_reason = $13,
             license_check_status = CASE WHEN $14 THEN 'UNVERIFIED' ELSE license_check_status END,
             license_check_mode = CASE WHEN $14 THEN 'AUTO_PRECHECK' ELSE license_check_mode END,
             license_check_notes = CASE WHEN $14 THEN NULL ELSE license_check_notes END,
             license_check_details = CASE WHEN $14 THEN '{}'::jsonb ELSE license_check_details END,
             license_checked_at = CASE WHEN $14 THEN NULL ELSE license_checked_at END,
             license_verified_by = CASE WHEN $14 THEN NULL ELSE license_verified_by END,
             license_verified_at = CASE WHEN $14 THEN NULL ELSE license_verified_at END,
             updated_at = NOW()
         WHERE pharmacy_id = $15 AND owner_id = $16
         RETURNING *`,
        [
          req.body.pharmacy_name ?? current.pharmacy_name,
          nextLicense,
          nextLicenseType,
          nextExpiry || null,
          req.body.address ?? current.address,
          req.body.city !== undefined ? req.body.city : current.city,
          req.body.state !== undefined ? req.body.state : current.state,
          req.body.pincode !== undefined ? req.body.pincode : current.pincode,
          req.body.latitude ?? current.latitude,
          req.body.longitude ?? current.longitude,
          req.body.phone !== undefined ? req.body.phone : current.phone,
          nextStatus,
          nextRejectionReason,
          licenseChanged,
          current.pharmacy_id,
          req.user.user_id,
        ]
      );
      let updatedPharmacy = result.rows[0];

      if (decodedDoc) {
        await client.query(
          `INSERT INTO pharmacy_license_documents (
             pharmacy_id, file_name, mime_type, file_size_bytes, file_sha256, file_data
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (pharmacy_id) DO UPDATE
             SET file_name = EXCLUDED.file_name,
                 mime_type = EXCLUDED.mime_type,
                 file_size_bytes = EXCLUDED.file_size_bytes,
                 file_sha256 = EXCLUDED.file_sha256,
                 file_data = EXCLUDED.file_data,
                 uploaded_at = NOW()`,
          [
            updatedPharmacy.pharmacy_id,
            decodedDoc.fileName,
            decodedDoc.mimeType,
            decodedDoc.fileSizeBytes,
            decodedDoc.fileSha256,
            decodedDoc.fileData,
          ]
        );
        await client.query(
          `INSERT INTO license_verification_logs (
             pharmacy_id, actor_user_id, action, check_status_after, notes, details
           )
           VALUES ($1, $2, 'DOC_UPLOADED', $3, $4, $5::jsonb)`,
          [
            updatedPharmacy.pharmacy_id,
            req.user.user_id,
            updatedPharmacy.license_check_status,
            `Uploaded ${decodedDoc.fileName} (${decodedDoc.mimeType}, ${decodedDoc.fileSizeBytes} bytes).`,
            JSON.stringify({ sha256: decodedDoc.fileSha256, mime_type: decodedDoc.mimeType }),
          ]
        );
      }

      if (licenseChanged) {
        const preCheck = await evaluateLicensePreChecks(client, updatedPharmacy, { runOcr: false });
        updatedPharmacy = preCheck.pharmacy;
        await client.query(
          `INSERT INTO license_verification_logs (
             pharmacy_id, actor_user_id, action, check_status_after, notes, details
           )
           VALUES ($1, $2, 'RESUBMITTED', $3, $4, $5::jsonb)`,
          [
            updatedPharmacy.pharmacy_id,
            req.user.user_id,
            preCheck.check_status,
            'Pharmacist resubmitted license details for verification.',
            JSON.stringify(preCheck.details),
          ]
        );
      }

      await client.query('COMMIT');
      res.json({ pharmacy: updatedPharmacy });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// Geospatial nearby approved pharmacies with pan-India/global filtering, stock status, open_now, and price sorting
router.get(
  '/nearby',
  worldMapLimiter,
  validate(nearbyQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const {
      lat,
      lng,
      radius_km: radiusKm,
      country,
      state,
      pincode,
      medicine_id: medicineId,
      q,
      in_stock_only: inStockOnlyRaw,
      open_now: openNowRaw,
      is_24_hours: is24HoursRaw,
      include_directory: includeDirectoryRaw,
      sort,
      limit,
    } = req.query;

    const cleanQ = typeof q === 'string' ? sanitizeText(q).trim() : '';
    const cleanState = typeof state === 'string' ? sanitizeText(state).trim() : '';
    const cleanPin = typeof pincode === 'string' ? sanitizeText(pincode).trim() : '';
    const inStockOnly = parseBoolParam(inStockOnlyRaw);
    const includeDirectory = parseBoolParam(includeDirectoryRaw);

    const data = await queryGeospatialPharmacies({
      mode: 'nearby',
      lat,
      lng,
      radiusKm,
      country,
      state: cleanState || null,
      pincode: cleanPin || null,
      medicineId: medicineId || null,
      q: cleanQ,
      inStockOnly,
      openNow: parseBoolParam(openNowRaw),
      is24HoursOnly: parseBoolParam(is24HoursRaw),
      sort,
      limit,
    });

    let pharmacies = data.pharmacies;
    if (
      includeDirectory &&
      !inStockOnly &&
      !medicineId &&
      radiusKm !== null &&
      radiusKm <= 12 &&
      pharmacies.length < 3
    ) {
      const delta = radiusKm / 111.0;
      const osmRows = await fetchOsmPharmaciesInBounds({
        minLat: lat - delta,
        minLng: lng - delta,
        maxLat: lat + delta,
        maxLng: lng + delta,
        centerLat: lat,
        centerLng: lng,
        existingPharmacies: pharmacies,
      });
      pharmacies = [...pharmacies, ...osmRows].slice(0, limit);
    }

    res.json({
      count: pharmacies.length,
      center: { lat, lng },
      radius_km: radiusKm,
      country,
      state: cleanState || null,
      pincode: cleanPin || null,
      using_postgis: data.using_postgis,
      pharmacies,
    });
  })
);

// Geospatial bounding-box approved pharmacies (+ optional zoomed-in OSM directory discovery)
router.get(
  '/in-bounds',
  worldMapLimiter,
  validate(inBoundsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const {
      minLat,
      minLng,
      maxLat,
      maxLng,
      lat,
      lng,
      country,
      state,
      pincode,
      medicine_id: medicineId,
      q,
      in_stock_only: inStockOnlyRaw,
      open_now: openNowRaw,
      is_24_hours: is24HoursRaw,
      include_directory: includeDirectoryRaw,
      sort,
      limit,
    } = req.query;

    const centerLat = lat ?? (minLat + maxLat) / 2;
    const centerLng = lng ?? (minLng + maxLng) / 2;
    const cleanQ = typeof q === 'string' ? sanitizeText(q).trim() : '';
    const cleanState = typeof state === 'string' ? sanitizeText(state).trim() : '';
    const cleanPin = typeof pincode === 'string' ? sanitizeText(pincode).trim() : '';
    const inStockOnly = parseBoolParam(inStockOnlyRaw);
    const includeDirectory = parseBoolParam(includeDirectoryRaw);

    const data = await queryGeospatialPharmacies({
      mode: 'bounds',
      lat: centerLat,
      lng: centerLng,
      bounds: { minLat, minLng, maxLat, maxLng },
      country,
      state: cleanState || null,
      pincode: cleanPin || null,
      medicineId: medicineId || null,
      q: cleanQ,
      inStockOnly,
      openNow: parseBoolParam(openNowRaw),
      is24HoursOnly: parseBoolParam(is24HoursRaw),
      sort,
      limit,
    });

    let pharmacies = data.pharmacies;
    if (includeDirectory && !inStockOnly && !medicineId) {
      const osmRows = await fetchOsmPharmaciesInBounds({
        minLat,
        minLng,
        maxLat,
        maxLng,
        centerLat,
        centerLng,
        existingPharmacies: pharmacies,
      });
      pharmacies = [...pharmacies, ...osmRows].slice(0, limit);
    }

    res.json({
      count: pharmacies.length,
      bounds: { minLat, minLng, maxLat, maxLng },
      country,
      state: cleanState || null,
      pincode: cleanPin || null,
      using_postgis: data.using_postgis,
      pharmacies,
    });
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
