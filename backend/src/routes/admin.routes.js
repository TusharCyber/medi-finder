const express = require('express');
const { z } = require('zod');
const pool = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { optionalSafeString, positiveIntId } = require('../utils/sanitize');

const router = express.Router();

const verifySchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  rejection_reason: optionalSafeString(500),
});

const rejectSchema = z.object({
  rejection_reason: optionalSafeString(500),
});

const pharmacyIdParam = z.object({
  pharmacyId: positiveIntId,
});

// ADMIN: List pharmacies (optionally filtered by status=PENDING|APPROVED|REJECTED)
router.get(
  '/pharmacies',
  authenticate,
  authorize('ADMIN'),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : null;
    const params = [];
    let where = '';
    if (status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
      params.push(status);
      where = 'WHERE p.verification_status = $1';
    }

    const result = await pool.query(
      `SELECT p.*,
              u.full_name AS owner_name,
              u.email AS owner_email,
              u.phone AS owner_phone
       FROM pharmacies p
       JOIN users u ON u.user_id = p.owner_id
       ${where}
       ORDER BY p.created_at DESC`,
      params
    );

    res.json({ pharmacies: result.rows });
  })
);

async function setVerificationStatus(pharmacyId, status, rejectionReason) {
  const result = await pool.query(
    `UPDATE pharmacies
     SET verification_status = $1,
         rejection_reason = $2,
         updated_at = NOW()
     WHERE pharmacy_id = $3
     RETURNING *`,
    [status, status === 'REJECTED' ? rejectionReason || null : null, pharmacyId]
  );

  if (result.rowCount === 0) {
    throw new AppError(404, 'Pharmacy not found', 'NOT_FOUND');
  }
  return result.rows[0];
}

// ADMIN: Approve or reject pharmacy
router.patch(
  '/pharmacies/:pharmacyId/verify',
  authenticate,
  authorize('ADMIN'),
  validate(pharmacyIdParam, 'params'),
  validate(verifySchema),
  asyncHandler(async (req, res) => {
    const pharmacy = await setVerificationStatus(
      req.params.pharmacyId,
      req.body.status,
      req.body.rejection_reason
    );
    res.json({ pharmacy });
  })
);

router.post(
  '/pharmacies/:pharmacyId/approve',
  authenticate,
  authorize('ADMIN'),
  validate(pharmacyIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const pharmacy = await setVerificationStatus(req.params.pharmacyId, 'APPROVED', null);
    res.json({ pharmacy });
  })
);

router.post(
  '/pharmacies/:pharmacyId/reject',
  authenticate,
  authorize('ADMIN'),
  validate(pharmacyIdParam, 'params'),
  validate(rejectSchema),
  asyncHandler(async (req, res) => {
    const pharmacy = await setVerificationStatus(
      req.params.pharmacyId,
      'REJECTED',
      req.body?.rejection_reason || null
    );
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
