const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../config/env');
const pool = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { optionalSafeString, positiveIntId } = require('../utils/sanitize');
const { getStateLicensePortalUrl } = require('../config/stateLicensePortals');
const {
  comparableLicenseKey,
  evaluateLicensePreChecks,
} = require('../services/licenseVerification.service');

const router = express.Router();

const licenseMutationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 25,
  skip: () => env.nodeEnv === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many license verification requests. Please wait a moment.',
    },
  },
});

const CHECK_STATUS_VALUES = [
  'UNVERIFIED',
  'FORMAT_VALID',
  'FORMAT_INVALID',
  'DUPLICATE',
  'EXPIRED',
  'GENUINE',
  'NOT_GENUINE',
  'NEEDS_MANUAL_REVIEW',
];

const FLAGGED_CHECK_STATUSES = [
  'FORMAT_INVALID',
  'DUPLICATE',
  'EXPIRED',
  'NOT_GENUINE',
  'NEEDS_MANUAL_REVIEW',
];

const verifySchema = z
  .object({
    status: z.enum(['APPROVED', 'REJECTED']),
    rejection_reason: optionalSafeString(500),
    override_unverified: z.boolean().optional(),
    override_notes: optionalSafeString(1000),
    notes: optionalSafeString(1000),
  })
  .strict();

const rejectSchema = z
  .object({
    rejection_reason: optionalSafeString(500),
    notes: optionalSafeString(500),
  })
  .strict();

const approveSchema = z
  .object({
    override_unverified: z.boolean().optional(),
    override_notes: optionalSafeString(1000),
    notes: optionalSafeString(1000),
  })
  .strict()
  .optional()
  .default({});

const verdictSchema = z
  .object({
    verdict: z.enum(['GENUINE', 'NOT_GENUINE']),
    notes: optionalSafeString(1000),
  })
  .strict();

const listPharmaciesQuerySchema = z.object({
  status: z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : undefined),
      z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional()
    ),
  check_status: z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : undefined),
      z.enum(['FLAGGED', ...CHECK_STATUS_VALUES]).optional()
    ),
});

const pharmacyIdParam = z.object({
  pharmacyId: positiveIntId,
});

function enrichPharmacyRow(row) {
  return {
    ...row,
    has_license_document: Boolean(row.has_license_document),
    official_portal_url: getStateLicensePortalUrl(row.state),
  };
}

// ADMIN: List pharmacies (optionally filtered by status and/or check_status=FLAGGED|<status>)
router.get(
  '/pharmacies',
  authenticate,
  authorize('ADMIN'),
  validate(listPharmaciesQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const status = req.query.status || '';
    const checkStatus = req.query.check_status || '';

    const params = [];
    const conditions = [];

    if (status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
      params.push(status);
      conditions.push(`p.verification_status = $${params.length}`);
    }

    if (checkStatus === 'FLAGGED') {
      params.push(FLAGGED_CHECK_STATUSES);
      conditions.push(`p.license_check_status = ANY($${params.length}::text[])`);
    } else if (checkStatus && CHECK_STATUS_VALUES.includes(checkStatus)) {
      params.push(checkStatus);
      conditions.push(`p.license_check_status = $${params.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await pool.query(
      `SELECT p.*,
              u.full_name AS owner_name,
              u.email AS owner_email,
              u.phone AS owner_phone,
              vu.full_name AS verified_by_name,
              (d.pharmacy_id IS NOT NULL) AS has_license_document,
              d.file_name AS license_doc_file_name,
              d.mime_type AS license_doc_mime_type,
              d.file_size_bytes AS license_doc_size_bytes,
              d.file_sha256 AS license_doc_sha256,
              d.uploaded_at AS license_doc_uploaded_at
         FROM pharmacies p
         JOIN users u ON u.user_id = p.owner_id
         LEFT JOIN users vu ON vu.user_id = p.license_verified_by
         LEFT JOIN pharmacy_license_documents d ON d.pharmacy_id = p.pharmacy_id
        ${where}
        ORDER BY
          CASE p.verification_status WHEN 'PENDING' THEN 0 WHEN 'REJECTED' THEN 1 ELSE 2 END,
          p.created_at DESC`,
      params
    );

    res.json({ pharmacies: result.rows.map(enrichPharmacyRow) });
  })
);

// ADMIN: Run auto format, duplicate, expiry, and OCR pre-checks (never auto-approves or sets GENUINE)
router.post(
  '/pharmacies/:pharmacyId/verify-license',
  authenticate,
  authorize('ADMIN'),
  licenseMutationLimiter,
  validate(pharmacyIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        'SELECT * FROM pharmacies WHERE pharmacy_id = $1 FOR UPDATE',
        [req.params.pharmacyId]
      );
      if (existing.rowCount === 0) {
        throw new AppError(404, 'Pharmacy not found', 'NOT_FOUND');
      }

      const preCheck = await evaluateLicensePreChecks(client, existing.rows[0], { runOcr: true });
      await client.query(
        `INSERT INTO license_verification_logs (
           pharmacy_id, actor_user_id, action, check_status_after, notes, details
         )
         VALUES ($1, $2, 'AUTO_CHECK', $3, $4, $5::jsonb)`,
        [
          req.params.pharmacyId,
          req.user.user_id,
          preCheck.check_status,
          preCheck.notes,
          JSON.stringify(preCheck.details),
        ]
      );
      await client.query('COMMIT');

      res.json({
        pharmacy: enrichPharmacyRow(preCheck.pharmacy),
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

// ADMIN: Record manual verification verdict (GENUINE | NOT_GENUINE) after official portal check
router.patch(
  '/pharmacies/:pharmacyId/license-verdict',
  authenticate,
  authorize('ADMIN'),
  licenseMutationLimiter,
  validate(pharmacyIdParam, 'params'),
  validate(verdictSchema),
  asyncHandler(async (req, res) => {
    const { verdict } = req.body;
    const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

    if (verdict === 'NOT_GENUINE' && notes.length < 5) {
      throw new AppError(
        400,
        'Detailed notes (minimum 5 characters) are required when marking a license NOT_GENUINE.',
        'NOTES_REQUIRED'
      );
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        'SELECT * FROM pharmacies WHERE pharmacy_id = $1 FOR UPDATE',
        [req.params.pharmacyId]
      );
      if (existing.rowCount === 0) {
        throw new AppError(404, 'Pharmacy not found', 'NOT_FOUND');
      }

      const finalNotes =
        notes ||
        'Manually marked GENUINE by Admin after official Drug Control verification.';

      const updated = await client.query(
        `UPDATE pharmacies
            SET license_check_status = $1,
                license_check_mode = 'MANUAL_PORTAL',
                license_check_notes = $2,
                license_verified_by = $3,
                license_verified_at = NOW(),
                updated_at = NOW()
          WHERE pharmacy_id = $4
          RETURNING *`,
        [verdict, finalNotes, req.user.user_id, req.params.pharmacyId]
      );

      await client.query(
        `INSERT INTO license_verification_logs (
           pharmacy_id, actor_user_id, action, check_status_after, notes, details
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [
          req.params.pharmacyId,
          req.user.user_id,
          verdict === 'GENUINE' ? 'MARK_GENUINE' : 'MARK_NOT_GENUINE',
          verdict,
          finalNotes,
          JSON.stringify({ check_mode: 'MANUAL_PORTAL' }),
        ]
      );

      await client.query('COMMIT');
      res.json({ pharmacy: enrichPharmacyRow(updated.rows[0]) });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// ADMIN: Stream uploaded pharmacy license document (JPG, PNG, or PDF)
router.get(
  '/pharmacies/:pharmacyId/license-document',
  authenticate,
  authorize('ADMIN'),
  validate(pharmacyIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT file_name, mime_type, file_size_bytes, file_sha256, file_data
         FROM pharmacy_license_documents
        WHERE pharmacy_id = $1`,
      [req.params.pharmacyId]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'No license certificate document found for this pharmacy', 'NOT_FOUND');
    }
    const doc = result.rows[0];
    const safeFileName = String(doc.file_name || 'license_certificate').replace(/["\r\n]/g, '_');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
    res.setHeader('Content-Length', String(doc.file_size_bytes));
    res.send(doc.file_data);
  })
);

// ADMIN: List chronological license verification & approval audit trail
router.get(
  '/pharmacies/:pharmacyId/license-logs',
  authenticate,
  authorize('ADMIN'),
  validate(pharmacyIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const exists = await pool.query(
      'SELECT pharmacy_id FROM pharmacies WHERE pharmacy_id = $1',
      [req.params.pharmacyId]
    );
    if (exists.rowCount === 0) {
      throw new AppError(404, 'Pharmacy not found', 'NOT_FOUND');
    }

    const result = await pool.query(
      `SELECT l.log_id,
              l.pharmacy_id,
              l.actor_user_id,
              u.full_name AS actor_name,
              u.email AS actor_email,
              u.role AS actor_role,
              l.action,
              l.check_status_after,
              l.notes,
              l.details,
              l.created_at
         FROM license_verification_logs l
         LEFT JOIN users u ON u.user_id = l.actor_user_id
        WHERE l.pharmacy_id = $1
        ORDER BY l.created_at DESC, l.log_id DESC`,
      [req.params.pharmacyId]
    );

    res.json({ logs: result.rows });
  })
);

async function setVerificationStatus({
  pharmacyId,
  actorUserId,
  status,
  rejectionReason,
  overrideUnverified = false,
  overrideNotes = '',
}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const currentRes = await client.query(
      'SELECT * FROM pharmacies WHERE pharmacy_id = $1 FOR UPDATE',
      [pharmacyId]
    );
    if (currentRes.rowCount === 0) {
      throw new AppError(404, 'Pharmacy not found', 'NOT_FOUND');
    }
    const pharmacy = currentRes.rows[0];

    let logAction = status === 'APPROVED' ? 'APPROVE' : 'REJECT';
    let logNotes = null;

    if (status === 'REJECTED') {
      const cleanReason = typeof rejectionReason === 'string' ? rejectionReason.trim() : '';
      if (cleanReason.length < 3) {
        throw new AppError(
          400,
          'A clear rejection reason (minimum 3 characters) is required when rejecting a pharmacy.',
          'REJECTION_REASON_REQUIRED'
        );
      }
      logNotes = cleanReason;
    } else if (status === 'APPROVED') {
      const compKey = comparableLicenseKey(pharmacy.license_number || '');
      if (compKey) {
        const dupApproved = await client.query(
          `SELECT pharmacy_id, pharmacy_name
             FROM pharmacies
            WHERE pharmacy_id <> $1
              AND verification_status = 'APPROVED'
              AND UPPER(REGEXP_REPLACE(license_number, '[^A-Za-z0-9]', '', 'g')) = $2
            LIMIT 1`,
          [pharmacyId, compKey]
        );
        if (dupApproved.rowCount > 0) {
          throw new AppError(
            409,
            `License number conflicts with already APPROVED pharmacy #${dupApproved.rows[0].pharmacy_id} (${dupApproved.rows[0].pharmacy_name}).`,
            'DUPLICATE_APPROVED_LICENSE'
          );
        }
      }

      const cleanOverrideNotes = typeof overrideNotes === 'string' ? overrideNotes.trim() : '';
      if (pharmacy.license_check_status !== 'GENUINE') {
        if (!overrideUnverified || cleanOverrideNotes.length < 5) {
          throw new AppError(
            400,
            'Pharmacy license has not been manually verified as GENUINE. Mark it GENUINE first or provide override_unverified=true with override_notes (minimum 5 characters).',
            'LICENSE_VERIFICATION_REQUIRED'
          );
        }
        logAction = 'APPROVE_OVERRIDE';
        logNotes = `Approved via Admin override (status was ${pharmacy.license_check_status}): ${cleanOverrideNotes}`;
      } else {
        logNotes = 'Approved by Admin after GENUINE license verification.';
      }
    }

    const updated = await client.query(
      `UPDATE pharmacies
       SET verification_status = $1,
           rejection_reason = $2,
           updated_at = NOW()
       WHERE pharmacy_id = $3
       RETURNING *`,
      [status, status === 'REJECTED' ? logNotes : null, pharmacyId]
    );

    await client.query(
      `INSERT INTO license_verification_logs (
         pharmacy_id, actor_user_id, action, check_status_after, notes, details
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        pharmacyId,
        actorUserId,
        logAction,
        updated.rows[0].license_check_status,
        logNotes,
        JSON.stringify({
          verification_status_after: status,
          override_unverified: Boolean(overrideUnverified),
        }),
      ]
    );

    await client.query('COMMIT');
    return enrichPharmacyRow(updated.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err && err.code === '23505') {
      throw new AppError(
        409,
        'License number conflicts with an already APPROVED pharmacy.',
        'DUPLICATE_APPROVED_LICENSE'
      );
    }
    throw err;
  } finally {
    client.release();
  }
}

async function handleStatusChange(req, res) {
  const pharmacy = await setVerificationStatus({
    pharmacyId: req.params.pharmacyId,
    actorUserId: req.user.user_id,
    status: req.body.status,
    rejectionReason: req.body.rejection_reason || req.body.notes,
    overrideUnverified: Boolean(req.body.override_unverified),
    overrideNotes: req.body.override_notes || req.body.notes || '',
  });
  res.json({ pharmacy });
}

// ADMIN: Approve or reject pharmacy (/verify preserved + /status alias)
router.patch(
  '/pharmacies/:pharmacyId/verify',
  authenticate,
  authorize('ADMIN'),
  licenseMutationLimiter,
  validate(pharmacyIdParam, 'params'),
  validate(verifySchema),
  asyncHandler(handleStatusChange)
);

router.patch(
  '/pharmacies/:pharmacyId/status',
  authenticate,
  authorize('ADMIN'),
  licenseMutationLimiter,
  validate(pharmacyIdParam, 'params'),
  validate(verifySchema),
  asyncHandler(handleStatusChange)
);

router.post(
  '/pharmacies/:pharmacyId/approve',
  authenticate,
  authorize('ADMIN'),
  licenseMutationLimiter,
  validate(pharmacyIdParam, 'params'),
  validate(approveSchema),
  asyncHandler(async (req, res) => {
    const pharmacy = await setVerificationStatus({
      pharmacyId: req.params.pharmacyId,
      actorUserId: req.user.user_id,
      status: 'APPROVED',
      rejectionReason: null,
      overrideUnverified: Boolean(req.body?.override_unverified),
      overrideNotes: req.body?.override_notes || req.body?.notes || '',
    });
    res.json({ pharmacy });
  })
);

router.post(
  '/pharmacies/:pharmacyId/reject',
  authenticate,
  authorize('ADMIN'),
  licenseMutationLimiter,
  validate(pharmacyIdParam, 'params'),
  validate(rejectSchema),
  asyncHandler(async (req, res) => {
    const pharmacy = await setVerificationStatus({
      pharmacyId: req.params.pharmacyId,
      actorUserId: req.user.user_id,
      status: 'REJECTED',
      rejectionReason: req.body?.rejection_reason || req.body?.notes || '',
    });
    res.json({ pharmacy });
  })
);

// ADMIN: Reports (pharmacies by status, sales totals, top medicines, expiring stock)
router.get(
  '/reports',
  authenticate,
  authorize('ADMIN'),
  asyncHandler(async (_req, res) => {
    const [statusRes, salesRes, topMedsRes, expiringRes] = await Promise.all([
      pool.query(
        `SELECT verification_status, COUNT(*)::int AS count
         FROM pharmacies
         GROUP BY verification_status`
      ),
      pool.query(
        `SELECT
           COUNT(*)::int AS total_bills,
           COALESCE(SUM(total_amount), 0)::numeric(12, 2) AS total_revenue,
           COUNT(*) FILTER (WHERE billed_at >= NOW() - INTERVAL '30 days')::int AS bills_last_30d,
           COALESCE(SUM(total_amount) FILTER (WHERE billed_at >= NOW() - INTERVAL '30 days'), 0)::numeric(12, 2) AS revenue_last_30d
         FROM bills`
      ),
      pool.query(
        `SELECT
           m.medicine_id,
           m.brand_name,
           m.generic_salt,
           m.strength,
           COALESCE(SUM(bi.quantity), 0)::int AS total_units_sold,
           COALESCE(SUM(bi.quantity * bi.unit_price), 0)::numeric(12, 2) AS total_sales_amount
         FROM bill_items bi
         JOIN pharmacy_inventory pi ON pi.inventory_id = bi.inventory_id
         JOIN medicines m ON m.medicine_id = pi.medicine_id
         GROUP BY m.medicine_id, m.brand_name, m.generic_salt, m.strength
         ORDER BY total_units_sold DESC, total_sales_amount DESC
         LIMIT 10`
      ),
      pool.query(
        `SELECT
           pi.inventory_id,
           pi.batch_number,
           pi.expiry_date,
           pi.stock_qty,
           pi.reserved_qty,
           p.pharmacy_id,
           p.pharmacy_name,
           m.medicine_id,
           m.brand_name,
           m.strength
         FROM pharmacy_inventory pi
         JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
         JOIN medicines m ON m.medicine_id = pi.medicine_id
         WHERE pi.stock_qty > 0
           AND pi.expiry_date <= (CURRENT_DATE + INTERVAL '30 days')
         ORDER BY pi.expiry_date ASC
         LIMIT 50`
      ),
    ]);

    const toFiniteNumber = (val) => {
      const n = Number(val);
      return Number.isFinite(n) ? n : 0;
    };
    const toFiniteInt = (val) => Math.trunc(toFiniteNumber(val));

    const pharmaciesByStatus = {
      PENDING: 0,
      APPROVED: 0,
      REJECTED: 0,
    };
    for (const row of statusRes.rows) {
      pharmaciesByStatus[row.verification_status] = toFiniteInt(row.count);
    }

    const rawSales = salesRes.rows[0] || {};
    const salesSummary = {
      total_bills: toFiniteInt(rawSales.total_bills),
      total_revenue: toFiniteNumber(rawSales.total_revenue),
      bills_last_30d: toFiniteInt(rawSales.bills_last_30d),
      revenue_last_30d: toFiniteNumber(rawSales.revenue_last_30d),
    };

    const topMedicines = topMedsRes.rows.map((row) => ({
      ...row,
      medicine_id: toFiniteInt(row.medicine_id),
      total_units_sold: toFiniteInt(row.total_units_sold),
      total_sales_amount: toFiniteNumber(row.total_sales_amount),
    }));

    const expiringStock = expiringRes.rows.map((row) => ({
      ...row,
      inventory_id: toFiniteInt(row.inventory_id),
      stock_qty: toFiniteInt(row.stock_qty),
      reserved_qty: toFiniteInt(row.reserved_qty),
      pharmacy_id: toFiniteInt(row.pharmacy_id),
      medicine_id: toFiniteInt(row.medicine_id),
    }));

    res.json({
      pharmacies_by_status: pharmaciesByStatus,
      sales_summary: salesSummary,
      top_medicines: topMedicines,
      expiring_stock: expiringStock,
    });
  })
);

module.exports = router;
