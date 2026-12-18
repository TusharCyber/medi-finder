const express = require('express');
const { z } = require('zod');
const pool = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { safeString, positiveIntId } = require('../utils/sanitize');
const { generateDoseLogsForPatient } = require('./reminder.routes');

const router = express.Router();

const patientIdParamSchema = z.object({
  patientId: positiveIntId,
});

async function buildLivePatientOverview(caregiverId, patientId) {
  const linkRes = await pool.query(
    `SELECT cl.*, u.full_name AS patient_name, u.email AS patient_email, u.phone AS patient_phone
     FROM caregiver_links cl
     JOIN users u ON u.user_id = cl.patient_id
     WHERE cl.caregiver_id = $1 AND cl.patient_id = $2 AND cl.status = 'APPROVED'
     LIMIT 1`,
    [caregiverId, patientId]
  );

  if (linkRes.rowCount === 0) {
    throw new AppError(403, 'You are not an approved caregiver for this patient', 'FORBIDDEN');
  }

  const link = linkRes.rows[0];
  const todayIso = new Date().toISOString().slice(0, 10);
  await generateDoseLogsForPatient(patientId, todayIso, 1);

  const [dosesRes, adherenceRes, medsRes, reservationsRes] = await Promise.all([
    pool.query(
      `SELECT dl.*,
              pm.dosage_instructions,
              pm.stock_qty,
              pm.expiry_date,
              COALESCE(m.brand_name, pm.custom_medicine_name) AS medicine_name,
              m.generic_salt,
              m.strength
       FROM dose_logs dl
       JOIN patient_medicines pm ON pm.patient_med_id = dl.patient_med_id
       LEFT JOIN medicines m ON m.medicine_id = pm.medicine_id
       WHERE pm.patient_id = $1 AND dl.scheduled_for::date = $2::date
       ORDER BY dl.scheduled_for ASC`,
      [patientId, todayIso]
    ),
    pool.query(
      `SELECT
         COUNT(*)::int AS total_doses,
         COUNT(*) FILTER (WHERE dl.status = 'TAKEN')::int AS taken_count,
         COUNT(*) FILTER (WHERE dl.status = 'SKIPPED')::int AS skipped_count,
         COUNT(*) FILTER (WHERE dl.status = 'PENDING')::int AS pending_count
       FROM dose_logs dl
       JOIN patient_medicines pm ON pm.patient_med_id = dl.patient_med_id
       WHERE pm.patient_id = $1
         AND dl.scheduled_for >= NOW() - INTERVAL '30 days'`,
      [patientId]
    ),
    pool.query(
      `SELECT pm.*,
              (pm.stock_qty <= 5) AS is_low_stock,
              (pm.expiry_date IS NOT NULL AND pm.expiry_date <= CURRENT_DATE + INTERVAL '30 days') AS is_expiring_soon,
              m.brand_name,
              m.generic_salt,
              m.dosage_form,
              m.strength,
              COALESCE(m.brand_name, pm.custom_medicine_name) AS display_name
       FROM patient_medicines pm
       LEFT JOIN medicines m ON m.medicine_id = pm.medicine_id
       WHERE pm.patient_id = $1
       ORDER BY pm.created_at DESC`,
      [patientId]
    ),
    pool.query(
      `SELECT r.*,
              pi.batch_number,
              pi.unit_price,
              m.brand_name,
              m.strength,
              p.pharmacy_id,
              p.pharmacy_name,
              p.city,
              p.address AS pharmacy_address
       FROM reservations r
       JOIN pharmacy_inventory pi ON pi.inventory_id = r.inventory_id
       JOIN medicines m ON m.medicine_id = pi.medicine_id
       JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
       WHERE r.patient_id = $1
       ORDER BY r.reserved_at DESC
       LIMIT 20`,
      [patientId]
    ),
  ]);

  const adh = adherenceRes.rows[0];
  const completed = adh.taken_count + adh.skipped_count;
  const adherencePercent =
    completed > 0 ? Math.round((adh.taken_count / completed) * 100) : 100;

  const lowStockWarnings = medsRes.rows.filter((m) => m.is_low_stock);
  const activeReservations = reservationsRes.rows.filter((r) =>
    ['PENDING', 'CONFIRMED'].includes(r.status)
  );

  return {
    link_id: link.link_id,
    patient_id: patientId,
    patient_name: link.patient_name,
    patient_email: link.patient_email,
    patient_phone: link.patient_phone,
    adherence: {
      ...adh,
      adherence_percent: adherencePercent,
    },
    today_doses: dosesRes.rows,
    medicines: medsRes.rows,
    low_stock_warnings: lowStockWarnings,
    active_reservations: activeReservations,
    recent_reservations: reservationsRes.rows,
  };
}

const createLinkSchema = z.object({
  patient_identifier: safeString(3, 255),
});

const updateLinkStatusSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
});

const linkParamsSchema = z.object({
  linkId: positiveIntId,
});

// CAREGIVER requests link to a PATIENT (by email or phone); status starts PENDING for patient approval
router.post(
  '/links',
  authenticate,
  authorize('CAREGIVER'),
  validate(createLinkSchema),
  asyncHandler(async (req, res) => {
    const { patient_identifier } = req.body;
    const patientRes = await pool.query(
      `SELECT user_id, full_name, email, phone, role
       FROM users
       WHERE (LOWER(email) = LOWER($1) OR phone = $1)
         AND role = 'PATIENT'
       LIMIT 1`,
      [patient_identifier]
    );

    if (patientRes.rowCount === 0) {
      throw new AppError(404, 'Patient account not found', 'PATIENT_NOT_FOUND');
    }

    const patient = patientRes.rows[0];

    const existing = await pool.query(
      `SELECT * FROM caregiver_links WHERE patient_id = $1 AND caregiver_id = $2`,
      [patient.user_id, req.user.user_id]
    );

    let link;
    if (existing.rowCount > 0) {
      if (existing.rows[0].status === 'REJECTED') {
        const updated = await pool.query(
          `UPDATE caregiver_links
           SET status = 'PENDING', updated_at = NOW()
           WHERE link_id = $1
           RETURNING *`,
          [existing.rows[0].link_id]
        );
        link = updated.rows[0];
      } else {
        throw new AppError(409, `Link already exists with status ${existing.rows[0].status}`, 'LINK_EXISTS');
      }
    } else {
      const inserted = await pool.query(
        `INSERT INTO caregiver_links (patient_id, caregiver_id, status)
         VALUES ($1, $2, 'PENDING')
         RETURNING *`,
        [patient.user_id, req.user.user_id]
      );
      link = inserted.rows[0];
    }

    res.status(201).json({
      link: {
        ...link,
        patient_name: patient.full_name,
        patient_email: patient.email,
        patient_phone: patient.phone,
      },
    });
  })
);

// List caregiver links for current PATIENT or CAREGIVER
router.get(
  '/links',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  asyncHandler(async (req, res) => {
    if (req.user.role === 'PATIENT') {
      const result = await pool.query(
        `SELECT cl.*, u.full_name AS caregiver_name, u.email AS caregiver_email, u.phone AS caregiver_phone
         FROM caregiver_links cl
         JOIN users u ON u.user_id = cl.caregiver_id
         WHERE cl.patient_id = $1
         ORDER BY cl.created_at DESC`,
        [req.user.user_id]
      );
      return res.json({ links: result.rows });
    }

    const result = await pool.query(
      `SELECT cl.*, u.full_name AS patient_name, u.email AS patient_email, u.phone AS patient_phone
       FROM caregiver_links cl
       JOIN users u ON u.user_id = cl.patient_id
       WHERE cl.caregiver_id = $1
       ORDER BY cl.created_at DESC`,
      [req.user.user_id]
    );
    return res.json({ links: result.rows });
  })
);

// PATIENT approves or rejects a caregiver link request (strictly scoped to patient_id)
router.patch(
  '/links/:linkId',
  authenticate,
  authorize('PATIENT'),
  validate(linkParamsSchema, 'params'),
  validate(updateLinkStatusSchema),
  asyncHandler(async (req, res) => {
    const { linkId } = req.params;
    const { status } = req.body;

    const existing = await pool.query(
      'SELECT link_id, patient_id FROM caregiver_links WHERE link_id = $1',
      [linkId]
    );
    if (existing.rowCount === 0) {
      throw new AppError(404, 'Caregiver link not found', 'NOT_FOUND');
    }
    if (existing.rows[0].patient_id !== req.user.user_id) {
      throw new AppError(403, 'You cannot modify another patient caregiver link', 'FORBIDDEN');
    }

    const result = await pool.query(
      `UPDATE caregiver_links
       SET status = $1, updated_at = NOW()
       WHERE link_id = $2 AND patient_id = $3
       RETURNING *`,
      [status, linkId, req.user.user_id]
    );

    res.json({ link: result.rows[0] });
  })
);

// Either party can remove a caregiver link (explicit IDOR check)
router.delete(
  '/links/:linkId',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  validate(linkParamsSchema, 'params'),
  asyncHandler(async (req, res) => {
    const { linkId } = req.params;
    const existing = await pool.query(
      'SELECT link_id, patient_id, caregiver_id FROM caregiver_links WHERE link_id = $1',
      [linkId]
    );
    if (existing.rowCount === 0) {
      throw new AppError(404, 'Caregiver link not found', 'NOT_FOUND');
    }
    const row = existing.rows[0];
    if (row.patient_id !== req.user.user_id && row.caregiver_id !== req.user.user_id) {
      throw new AppError(403, 'You cannot delete another user caregiver link', 'FORBIDDEN');
    }

    await pool.query(
      `DELETE FROM caregiver_links WHERE link_id = $1`,
      [linkId]
    );

    res.json({ deleted: true, link_id: linkId });
  })
);

// CAREGIVER: Live aggregated dashboard across all APPROVED linked patients
router.get(
  '/dashboard',
  authenticate,
  authorize('CAREGIVER'),
  asyncHandler(async (req, res) => {
    const linksRes = await pool.query(
      `SELECT patient_id
       FROM caregiver_links
       WHERE caregiver_id = $1 AND status = 'APPROVED'
       ORDER BY created_at DESC`,
      [req.user.user_id]
    );

    const patients = await Promise.all(
      linksRes.rows.map((row) =>
        buildLivePatientOverview(req.user.user_id, row.patient_id)
      )
    );

    res.json({ patients });
  })
);

// CAREGIVER: Live overview for a specific APPROVED linked patient (scheduled doses, adherence, low-stock, active reservations)
router.get(
  '/patients/:patientId/overview',
  authenticate,
  authorize('CAREGIVER'),
  validate(patientIdParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const overview = await buildLivePatientOverview(
      req.user.user_id,
      Number(req.params.patientId)
    );
    res.json(overview);
  })
);

module.exports = router;
