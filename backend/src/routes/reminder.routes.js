const express = require('express');
const { z } = require('zod');
const pool = require('../db/pool');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { safeString, positiveIntId } = require('../utils/sanitize');

const router = express.Router();

const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

const createPatientMedSchema = z
  .object({
    patient_id: positiveIntId.optional(),
    medicine_id: positiveIntId.optional().nullable(),
    custom_medicine_name: safeString(2, 200).optional().nullable(),
    dosage_instructions: safeString(2, 255),
    schedule_times: z
      .array(z.string().regex(timeRegex, 'Use HH:MM 24h format'))
      .max(12)
      .default([]),
    expiry_date: z.string().regex(dateRegex, 'Use YYYY-MM-DD').optional().nullable(),
    stock_qty: z.coerce.number().int().min(0).max(10000).default(0),
  })
  .refine((d) => Boolean(d.medicine_id) || Boolean(d.custom_medicine_name), {
    message: 'Either medicine_id or custom_medicine_name is required',
    path: ['medicine_id'],
  });

const updatePatientMedSchema = z.object({
  medicine_id: positiveIntId.optional().nullable(),
  custom_medicine_name: safeString(2, 200).optional().nullable(),
  dosage_instructions: safeString(2, 255).optional(),
  schedule_times: z
    .array(z.string().regex(timeRegex, 'Use HH:MM 24h format'))
    .max(12)
    .optional(),
  expiry_date: z.string().regex(dateRegex, 'Use YYYY-MM-DD').optional().nullable(),
  stock_qty: z.coerce.number().int().min(0).max(10000).optional(),
});

const generateLogsSchema = z.object({
  patient_id: positiveIntId.optional(),
  date: z.string().regex(dateRegex, 'Use YYYY-MM-DD').optional(),
  days: z.coerce.number().int().min(1).max(14).default(1),
});

const markDoseSchema = z.object({
  status: z.enum(['TAKEN', 'SKIPPED']),
});

const medIdParam = z.object({
  patientMedId: positiveIntId,
});

const logIdParam = z.object({
  logId: positiveIntId,
});

async function resolveTargetPatientId(user, requestedPatientId) {
  if (requestedPatientId !== undefined && requestedPatientId !== null) {
    const parsedId = positiveIntId.safeParse(requestedPatientId);
    if (!parsedId.success) {
      throw new AppError(400, 'Invalid patient_id parameter', 'VALIDATION_ERROR');
    }
    requestedPatientId = parsedId.data;
  }

  if (user.role === 'PATIENT') {
    if (requestedPatientId && Number(requestedPatientId) !== user.user_id) {
      throw new AppError(403, 'Patients can only access their own records', 'FORBIDDEN');
    }
    return user.user_id;
  }

  if (user.role === 'CAREGIVER') {
    if (!requestedPatientId) {
      throw new AppError(400, 'patient_id query or body field is required for caregivers', 'BAD_REQUEST');
    }
    const targetId = Number(requestedPatientId);
    const linkRes = await pool.query(
      `SELECT 1 FROM caregiver_links
       WHERE patient_id = $1 AND caregiver_id = $2 AND status = 'APPROVED'`,
      [targetId, user.user_id]
    );
    if (linkRes.rowCount === 0) {
      throw new AppError(403, 'You are not an approved caregiver for this patient', 'FORBIDDEN');
    }
    return targetId;
  }

  throw new AppError(403, 'Access denied', 'FORBIDDEN');
}

async function generateDoseLogsForPatient(patientId, startDateStr, days = 1) {
  const medsRes = await pool.query(
    `SELECT patient_med_id, schedule_times
     FROM patient_medicines
     WHERE patient_id = $1`,
    [patientId]
  );

  const baseDate = startDateStr
    ? new Date(`${startDateStr}T00:00:00.000Z`)
    : new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');

  let createdCount = 0;
  for (let d = 0; d < days; d += 1) {
    const day = new Date(baseDate.getTime() + d * 86400000);
    const dayIso = day.toISOString().slice(0, 10);

    for (const med of medsRes.rows) {
      for (const hhmm of med.schedule_times || []) {
        const scheduledFor = `${dayIso}T${hhmm}:00.000Z`;
        const ins = await pool.query(
          `INSERT INTO dose_logs (patient_med_id, scheduled_for, status)
           VALUES ($1, $2, 'PENDING')
           ON CONFLICT (patient_med_id, scheduled_for) DO NOTHING
           RETURNING log_id`,
          [med.patient_med_id, scheduledFor]
        );
        createdCount += ins.rowCount;
      }
    }
  }
  return createdCount;
}

// List patient medicines
router.get(
  '/medicines',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  asyncHandler(async (req, res) => {
    const patientId = await resolveTargetPatientId(req.user, req.query.patient_id);
    const result = await pool.query(
      `SELECT pm.*,
              (pm.stock_qty <= 5) AS is_low_stock,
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
    );
    res.json({ medicines: result.rows });
  })
);

// Add a medicine to patient's reminder/expiry list
router.post(
  '/medicines',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  validate(createPatientMedSchema),
  asyncHandler(async (req, res) => {
    const patientId = await resolveTargetPatientId(req.user, req.body.patient_id);
    const {
      medicine_id,
      custom_medicine_name,
      dosage_instructions,
      schedule_times,
      expiry_date,
      stock_qty,
    } = req.body;

    if (medicine_id) {
      const medCheck = await pool.query(
        'SELECT medicine_id FROM medicines WHERE medicine_id = $1',
        [medicine_id]
      );
      if (medCheck.rowCount === 0) {
        throw new AppError(400, 'Catalogue medicine_id not found', 'INVALID_MEDICINE');
      }
    }

    const inserted = await pool.query(
      `INSERT INTO patient_medicines (
         patient_id, medicine_id, custom_medicine_name, dosage_instructions, schedule_times, expiry_date, stock_qty
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        patientId,
        medicine_id || null,
        custom_medicine_name || null,
        dosage_instructions,
        schedule_times,
        expiry_date || null,
        stock_qty ?? 0,
      ]
    );

    await generateDoseLogsForPatient(patientId, null, 1);

    const fullRes = await pool.query(
      `SELECT pm.*,
              m.brand_name,
              m.generic_salt,
              m.dosage_form,
              m.strength,
              COALESCE(m.brand_name, pm.custom_medicine_name) AS display_name
       FROM patient_medicines pm
       LEFT JOIN medicines m ON m.medicine_id = pm.medicine_id
       WHERE pm.patient_med_id = $1`,
      [inserted.rows[0].patient_med_id]
    );

    res.status(201).json({ medicine: fullRes.rows[0] });
  })
);

// Update a patient medicine (IDOR-protected)
router.put(
  '/medicines/:patientMedId',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  validate(medIdParam, 'params'),
  validate(updatePatientMedSchema),
  asyncHandler(async (req, res) => {
    const existingRes = await pool.query(
      'SELECT * FROM patient_medicines WHERE patient_med_id = $1',
      [req.params.patientMedId]
    );
    if (existingRes.rowCount === 0) {
      throw new AppError(404, 'Patient medicine not found', 'NOT_FOUND');
    }
    const existing = existingRes.rows[0];
    await resolveTargetPatientId(req.user, existing.patient_id);

    const nextExpiry =
      req.body.expiry_date !== undefined ? req.body.expiry_date : existing.expiry_date;
    const expiryChanged =
      String(nextExpiry || '') !== String(existing.expiry_date || '');

    const updated = await pool.query(
      `UPDATE patient_medicines
       SET medicine_id = $1,
           custom_medicine_name = $2,
           dosage_instructions = $3,
           schedule_times = $4,
           expiry_date = $5,
           expiry_alert_sent = $6,
           stock_qty = $7,
           updated_at = NOW()
       WHERE patient_med_id = $8
       RETURNING *`,
      [
        req.body.medicine_id !== undefined ? req.body.medicine_id : existing.medicine_id,
        req.body.custom_medicine_name !== undefined
          ? req.body.custom_medicine_name
          : existing.custom_medicine_name,
        req.body.dosage_instructions ?? existing.dosage_instructions,
        req.body.schedule_times ?? existing.schedule_times,
        nextExpiry,
        expiryChanged ? false : existing.expiry_alert_sent,
        req.body.stock_qty !== undefined ? req.body.stock_qty : existing.stock_qty,
        existing.patient_med_id,
      ]
    );

    await generateDoseLogsForPatient(existing.patient_id, null, 1);

    res.json({ medicine: updated.rows[0] });
  })
);

// Delete a patient medicine (IDOR-protected)
router.delete(
  '/medicines/:patientMedId',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  validate(medIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const existingRes = await pool.query(
      'SELECT * FROM patient_medicines WHERE patient_med_id = $1',
      [req.params.patientMedId]
    );
    if (existingRes.rowCount === 0) {
      throw new AppError(404, 'Patient medicine not found', 'NOT_FOUND');
    }
    await resolveTargetPatientId(req.user, existingRes.rows[0].patient_id);

    await pool.query('DELETE FROM patient_medicines WHERE patient_med_id = $1', [
      req.params.patientMedId,
    ]);
    res.json({ deleted: true, patient_med_id: req.params.patientMedId });
  })
);

// Explicitly generate dose logs from schedule_times
router.post(
  '/generate',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  validate(generateLogsSchema),
  asyncHandler(async (req, res) => {
    const patientId = await resolveTargetPatientId(req.user, req.body.patient_id);
    const created = await generateDoseLogsForPatient(
      patientId,
      req.body.date || null,
      req.body.days
    );
    res.status(201).json({ generated_count: created });
  })
);

// List dose logs
router.get(
  '/doses',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  asyncHandler(async (req, res) => {
    const patientId = await resolveTargetPatientId(req.user, req.query.patient_id);
    const targetDate =
      typeof req.query.date === 'string' && dateRegex.test(req.query.date)
        ? req.query.date
        : new Date().toISOString().slice(0, 10);

    await generateDoseLogsForPatient(patientId, targetDate, 1);

    const params = [patientId, targetDate];
    let statusClause = '';
    if (typeof req.query.status === 'string' && ['PENDING', 'TAKEN', 'SKIPPED'].includes(req.query.status)) {
      params.push(req.query.status);
      statusClause = `AND dl.status = $3`;
    }

    const result = await pool.query(
      `SELECT dl.*,
              pm.dosage_instructions,
              pm.expiry_date,
              COALESCE(m.brand_name, pm.custom_medicine_name) AS medicine_name,
              m.generic_salt,
              m.strength,
              m.dosage_form
       FROM dose_logs dl
       JOIN patient_medicines pm ON pm.patient_med_id = dl.patient_med_id
       LEFT JOIN medicines m ON m.medicine_id = pm.medicine_id
       WHERE pm.patient_id = $1
         AND dl.scheduled_for::date = $2::date
         ${statusClause}
       ORDER BY dl.scheduled_for ASC`,
      params
    );

    res.json({ date: targetDate, doses: result.rows });
  })
);

// Mark a dose TAKEN or SKIPPED (IDOR-protected)
router.patch(
  '/doses/:logId',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  validate(logIdParam, 'params'),
  validate(markDoseSchema),
  asyncHandler(async (req, res) => {
    const logRes = await pool.query(
      `SELECT dl.*, pm.patient_id
       FROM dose_logs dl
       JOIN patient_medicines pm ON pm.patient_med_id = dl.patient_med_id
       WHERE dl.log_id = $1`,
      [req.params.logId]
    );
    if (logRes.rowCount === 0) {
      throw new AppError(404, 'Dose log not found', 'NOT_FOUND');
    }

    await resolveTargetPatientId(req.user, logRes.rows[0].patient_id);

    const prevStatus = logRes.rows[0].status;
    const updated = await pool.query(
      `UPDATE dose_logs
       SET status = $1, acted_at = NOW(), acted_by = $2
       WHERE log_id = $3
       RETURNING *`,
      [req.body.status, req.user.user_id, req.params.logId]
    );

    if (req.body.status === 'TAKEN' && prevStatus !== 'TAKEN') {
      await pool.query(
        `UPDATE patient_medicines
         SET stock_qty = GREATEST(0, stock_qty - 1), updated_at = NOW()
         WHERE patient_med_id = $1`,
        [logRes.rows[0].patient_med_id]
      );
    }

    res.json({ dose: updated.rows[0] });
  })
);

// Adherence summary
router.get(
  '/adherence',
  authenticate,
  authorize('PATIENT', 'CAREGIVER'),
  asyncHandler(async (req, res) => {
    const patientId = await resolveTargetPatientId(req.user, req.query.patient_id);
    const parsedDays = Number(req.query.days || 30);
    const days = Number.isFinite(parsedDays)
      ? Math.min(90, Math.max(1, Math.trunc(parsedDays)))
      : 30;

    const summaryRes = await pool.query(
      `SELECT
         COUNT(*)::int AS total_doses,
         COUNT(*) FILTER (WHERE dl.status = 'TAKEN')::int AS taken_count,
         COUNT(*) FILTER (WHERE dl.status = 'SKIPPED')::int AS skipped_count,
         COUNT(*) FILTER (WHERE dl.status = 'PENDING')::int AS pending_count
       FROM dose_logs dl
       JOIN patient_medicines pm ON pm.patient_med_id = dl.patient_med_id
       WHERE pm.patient_id = $1
         AND dl.scheduled_for >= NOW() - ($2 || ' days')::interval`,
      [patientId, days]
    );

    const byMedRes = await pool.query(
      `SELECT
         pm.patient_med_id,
         COALESCE(m.brand_name, pm.custom_medicine_name) AS medicine_name,
         COUNT(dl.log_id)::int AS total_doses,
         COUNT(dl.log_id) FILTER (WHERE dl.status = 'TAKEN')::int AS taken_count,
         COUNT(dl.log_id) FILTER (WHERE dl.status = 'SKIPPED')::int AS skipped_count,
         COUNT(dl.log_id) FILTER (WHERE dl.status = 'PENDING')::int AS pending_count
       FROM patient_medicines pm
       LEFT JOIN medicines m ON m.medicine_id = pm.medicine_id
       LEFT JOIN dose_logs dl
         ON dl.patient_med_id = pm.patient_med_id
         AND dl.scheduled_for >= NOW() - ($2 || ' days')::interval
       WHERE pm.patient_id = $1
       GROUP BY pm.patient_med_id, medicine_name
       ORDER BY medicine_name ASC`,
      [patientId, days]
    );

    const row = summaryRes.rows[0];
    const completed = row.taken_count + row.skipped_count;
    const adherencePercent =
      completed > 0 ? Math.round((row.taken_count / completed) * 100) : 100;

    res.json({
      days,
      ...row,
      adherence_percent: adherencePercent,
      by_medicine: byMedRes.rows,
    });
  })
);

module.exports = { router, generateDoseLogsForPatient };
