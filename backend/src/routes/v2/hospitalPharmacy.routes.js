const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const pool = require('../../db/pool');
const {
  requireDoctorAuth,
  requireVerifiedDoctor,
  requirePortalScopes,
} = require('../../middleware/v2Auth');
const { validate } = require('../../middleware/validate');
const { recordAuditEvent } = require('../../services/auditLog.service');
const { assertDispenseRepeatAllowed } = require('../../services/rxGuardrails.service');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');

const router = express.Router();
const idParamSchema = z.object({ id: z.string().uuid() });

const qrLookupSchema = z
  .object({
    qr_token_or_url: z.string().trim().min(8).max(1024),
  })
  .strict();

const dispenseSchema = z
  .object({
    dispense_status: z.enum(['DISPENSED', 'PARTIAL', 'STOCKOUT', 'FLAGGED_FOR_DOCTOR']),
    pharmacist_note: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

function extractOpaqueToken(tokenOrUrl) {
  const raw = String(tokenOrUrl || '').trim();
  const match = raw.match(/\/rx\/claim\/([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  return raw;
}

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

router.use(requireDoctorAuth, requireVerifiedDoctor, requirePortalScopes(['PHARMACY_OPS']));

router.get(
  '/queue',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT p.id, p.rx_number, p.patient_name, p.consultation_mode,
              p.allow_repeats, p.max_repeats, p.signed_at, p.valid_until,
              d.full_name AS doctor_name,
              COUNT(e.id) FILTER (WHERE e.dispense_status IN ('DISPENSED', 'PARTIAL'))::int AS dispensed_count
         FROM prescriptions p
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
         LEFT JOIN prescription_dispense_events e ON e.prescription_id = p.id
        WHERE p.hospital_id = $1
          AND p.status = 'SIGNED'
        GROUP BY p.id, d.full_name
        ORDER BY p.signed_at DESC
        LIMIT 100`,
      [req.doctorProfile.hospital_id]
    );
    return res.json({ queue: result.rows });
  })
);

router.post(
  '/qr/lookup',
  validate(qrLookupSchema),
  asyncHandler(async (req, res) => {
    const opaqueToken = extractOpaqueToken(req.body.qr_token_or_url);
    const tokenHash = sha256Hex(opaqueToken);

    const tokRes = await pool.query(
      `SELECT t.*, p.*, d.full_name AS doctor_name, d.reg_number AS doctor_reg_number
         FROM prescription_qr_tokens t
         JOIN prescriptions p ON p.id = t.prescription_id
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
        WHERE t.token_hash = $1
        LIMIT 1`,
      [tokenHash]
    );
    if (tokRes.rowCount === 0) {
      throw new AppError(404, 'Prescription QR token not found', 'INVALID_QR_TOKEN');
    }
    const row = tokRes.rows[0];
    if (row.revoked_at) {
      throw new AppError(410, 'Prescription QR token has been revoked', 'QR_TOKEN_REVOKED');
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      throw new AppError(410, 'Prescription QR token has expired', 'QR_TOKEN_EXPIRED');
    }
    if (row.status !== 'SIGNED') {
      throw new AppError(409, `Prescription status is ${row.status}`, 'RX_NOT_ACTIVE');
    }
    if (row.hospital_id !== req.doctorProfile.hospital_id) {
      throw new AppError(
        403,
        'Prescription belongs to another hospital.',
        'CROSS_HOSPITAL_FORBIDDEN'
      );
    }

    const [itemsRes, eventsRes] = await Promise.all([
      pool.query('SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC', [
        row.prescription_id,
      ]),
      pool.query(
        'SELECT * FROM prescription_dispense_events WHERE prescription_id = $1 ORDER BY created_at DESC',
        [row.prescription_id]
      ),
    ]);

    const dispensedCount = eventsRes.rows.filter(
      (e) => e.dispense_status === 'DISPENSED' || e.dispense_status === 'PARTIAL'
    ).length;
    const allowedTotal = row.allow_repeats ? 1 + Number(row.max_repeats || 0) : 1;

    return res.json({
      prescription: {
        id: row.prescription_id,
        rx_number: row.rx_number,
        patient_name: row.patient_name,
        doctor_name: row.doctor_name,
        doctor_reg_number: row.doctor_reg_number,
        allow_repeats: row.allow_repeats,
        max_repeats: row.max_repeats,
        dispensed_count: dispensedCount,
        remaining_dispenses: Math.max(0, allowedTotal - dispensedCount),
        signed_at: row.signed_at,
        valid_until: row.valid_until,
      },
      items: itemsRes.rows,
      dispense_history: eventsRes.rows,
    });
  })
);

router.post(
  '/rx/:id/dispense',
  validate(idParamSchema, 'params'),
  validate(dispenseSchema),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const rxRes = await client.query(
        'SELECT * FROM prescriptions WHERE id = $1 FOR UPDATE',
        [req.params.id]
      );
      if (rxRes.rowCount === 0) {
        throw new AppError(404, 'Prescription not found', 'NOT_FOUND');
      }
      const rx = rxRes.rows[0];
      if (rx.hospital_id !== req.doctorProfile.hospital_id) {
        throw new AppError(
          403,
          'Cannot dispense prescription from another hospital.',
          'CROSS_HOSPITAL_FORBIDDEN'
        );
      }
      if (rx.status !== 'SIGNED') {
        throw new AppError(409, `Cannot dispense prescription with status ${rx.status}`, 'RX_NOT_ACTIVE');
      }

      const cntRes = await client.query(
        `SELECT COUNT(*)::int AS cnt
           FROM prescription_dispense_events
          WHERE prescription_id = $1
            AND dispense_status IN ('DISPENSED', 'PARTIAL')`,
        [rx.id]
      );
      const completedDispenses = Number(cntRes.rows[0].cnt || 0);

      if (
        req.body.dispense_status === 'DISPENSED' ||
        req.body.dispense_status === 'PARTIAL'
      ) {
        assertDispenseRepeatAllowed({
          prescription: rx,
          completedDispenseCount: completedDispenses,
        });
      }

      const repeatNum = completedDispenses + 1;
      const evRes = await client.query(
        `INSERT INTO prescription_dispense_events (
           prescription_id, pharmacist_user_id, hospital_id,
           dispense_status, pharmacist_note, repeat_number
         )
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          rx.id,
          req.v2User.user_id,
          req.doctorProfile.hospital_id,
          req.body.dispense_status,
          req.body.pharmacist_note || null,
          repeatNum,
        ]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: req.doctorProfile.role_code,
        action: 'PHARMACY_RX_DISPENSED',
        targetType: 'PRESCRIPTION',
        targetId: rx.id,
        metadata: {
          rxNumber: rx.rx_number,
          dispenseStatus: req.body.dispense_status,
          repeatNumber: repeatNum,
        },
      });

      await client.query('COMMIT');
      return res.status(201).json({ dispense_event: evRes.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
