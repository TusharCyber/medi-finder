const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const pool = require('../../db/pool');
const {
  requireDoctorAuth,
  requireVerifiedDoctor,
  requireRxSigningAuthority,
  requirePortalScopes,
} = require('../../middleware/v2Auth');
const { validate } = require('../../middleware/validate');
const { recordAuditEvent } = require('../../services/auditLog.service');
const { getStorageAdapter } = require('../../services/storage');
const { validateUpload } = require('../../services/storage/StorageAdapter');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');
const { safeString } = require('../../utils/sanitize');

const router = express.Router();

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9\-\s]{7,20}$/, 'Invalid phone format');

const certSchema = z
  .object({
    file_name: safeString(1, 180),
    mime_type: z.enum(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']),
    data_base64: z.string().min(8).max(8 * 1024 * 1024),
  })
  .strict();

const updateDoctorProfileSchema = z
  .object({
    full_name: safeString(2, 150).optional(),
    qualification: safeString(2, 200).optional(),
    reg_number: safeString(3, 100).optional(),
    state_council: safeString(2, 150).optional(),
    hpr_id: safeString(3, 100).optional().nullable(),
    clinic_name: safeString(2, 200).optional(),
    clinic_address: safeString(4, 500).optional(),
    clinic_phone: phoneSchema.optional().nullable(),
    reg_certificate: certSchema.optional().nullable(),
  })
  .strict();

const patientProfileParamSchema = z.object({
  patientProfileId: z.string().uuid(),
});

router.use(requireDoctorAuth);

router.get(
  '/profile',
  asyncHandler(async (req, res) => {
    const docRes = await pool.query(
      'SELECT * FROM doctor_profiles WHERE user_id = $1 LIMIT 1',
      [req.v2User.user_id]
    );
    if (docRes.rowCount === 0) {
      throw new AppError(404, 'Doctor profile not found', 'NOT_FOUND');
    }
    const profile = { ...docRes.rows[0] };
    if (profile.reg_cert_object_key) {
      profile.reg_cert_download = getStorageAdapter().getSignedDownloadUrl({
        objectKey: profile.reg_cert_object_key,
        actorUserId: req.v2User.user_id,
        actorRole: 'DOCTOR',
        fileName: 'doctor-registration-cert',
        mimeType: 'application/octet-stream',
      });
    }
    return res.json({ doctor_profile: profile });
  })
);

router.put(
  '/profile',
  validate(updateDoctorProfileSchema),
  asyncHandler(async (req, res) => {
    const existingRes = await pool.query(
      'SELECT * FROM doctor_profiles WHERE user_id = $1 LIMIT 1',
      [req.v2User.user_id]
    );
    if (existingRes.rowCount === 0) {
      throw new AppError(404, 'Doctor profile not found', 'NOT_FOUND');
    }
    const current = existingRes.rows[0];

    let certObjectKey = current.reg_cert_object_key;
    if (req.body.reg_certificate) {
      const cleaned = req.body.reg_certificate.data_base64
        .replace(/^data:[^;]+;base64,/, '')
        .trim();
      const buf = Buffer.from(cleaned, 'base64');
      const validated = validateUpload({
        buffer: buf,
        declaredMime: req.body.reg_certificate.mime_type,
        purpose: 'doctor_certificate',
      });
      certObjectKey = `doctor_certs/${crypto.randomUUID()}`;
      await getStorageAdapter().put({
        objectKey: certObjectKey,
        buffer: buf,
        mimeType: validated.mimeType,
        fileName: req.body.reg_certificate.file_name,
        metadata: { category: 'doctor_certificate' },
      });
    }

    const updatedRes = await pool.query(
      `UPDATE doctor_profiles
          SET full_name = COALESCE($1, full_name),
              qualification = COALESCE($2, qualification),
              reg_number = COALESCE($3, reg_number),
              state_council = COALESCE($4, state_council),
              hpr_id = CASE WHEN $5::boolean THEN $6 ELSE hpr_id END,
              clinic_name = COALESCE($7, clinic_name),
              clinic_address = COALESCE($8, clinic_address),
              clinic_phone = CASE WHEN $9::boolean THEN $10 ELSE clinic_phone END,
              reg_cert_object_key = $11,
              verification_status = 'PENDING',
              rejection_reason = NULL,
              verified_by = NULL,
              verified_at = NULL,
              updated_at = NOW()
        WHERE doctor_id = $12
        RETURNING *`,
      [
        req.body.full_name || null,
        req.body.qualification || null,
        req.body.reg_number ? req.body.reg_number.trim().toUpperCase() : null,
        req.body.state_council ? req.body.state_council.trim() : null,
        'hpr_id' in req.body,
        req.body.hpr_id || null,
        req.body.clinic_name || null,
        req.body.clinic_address || null,
        'clinic_phone' in req.body,
        req.body.clinic_phone || null,
        certObjectKey,
        current.doctor_id,
      ]
    );

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'DOCTOR',
      action: 'DOCTOR_PROFILE_RESUBMITTED',
      targetType: 'DOCTOR_PROFILE',
      targetId: current.doctor_id,
    });

    return res.json({ doctor_profile: updatedRes.rows[0] });
  })
);

router.get(
  '/verified-status',
  requireVerifiedDoctor,
  asyncHandler(async (req, res) => {
    return res.json({
      verified: true,
      doctor_id: req.doctorProfile.doctor_id,
      doctor_login_id: req.doctorProfile.doctor_login_id,
      role_code: req.doctorProfile.role_code,
      clinical_subtype: req.doctorProfile.clinical_subtype,
      rx_authority: req.doctorProfile.rx_authority,
      portal_access_scope: req.doctorProfile.portal_access_scope,
      verification_status: req.doctorProfile.verification_status,
    });
  })
);

router.post(
  '/rx/sign-check',
  requireVerifiedDoctor,
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX']),
  asyncHandler(async (req, res) => {
    return res.json({
      can_sign_rx: true,
      rx_authority: req.doctorProfile.rx_authority,
      role_code: req.doctorProfile.role_code,
      clinical_subtype: req.doctorProfile.clinical_subtype,
    });
  })
);

router.get(
  '/patients/:patientProfileId/adherence-summary',
  requireVerifiedDoctor,
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  validate(patientProfileParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const doctorId = req.doctorProfile.doctor_id;
    const { patientProfileId } = req.params;

    const linkRes = await pool.query(
      `SELECT id, status FROM doctor_patient_links
        WHERE doctor_id = $1 AND patient_profile_id = $2 AND status = 'ACTIVE'
        LIMIT 1`,
      [doctorId, patientProfileId]
    );
    if (linkRes.rowCount === 0) {
      throw new AppError(
        403,
        'Patient is not actively paired with this doctor or consent was withdrawn.',
        'CONSENT_REQUIRED'
      );
    }

    const consentRes = await pool.query(
      `SELECT id FROM consent_records
        WHERE patient_profile_id = $1
          AND purpose = 'DOCTOR_SHARE'
          AND granted = TRUE
          AND revoked_at IS NULL
          AND (grantee_doctor_id IS NULL OR grantee_doctor_id = $2)
        ORDER BY granted_at DESC
        LIMIT 1`,
      [patientProfileId, doctorId]
    );
    if (consentRes.rowCount === 0) {
      throw new AppError(
        403,
        'Patient adherence sharing consent is OFF or withdrawn.',
        'CONSENT_REQUIRED'
      );
    }

    const statsRes = await pool.query(
      `SELECT
         COUNT(dl.id)::int AS total_events,
         COUNT(*) FILTER (WHERE dl.action = 'TAKEN')::int AS taken_events,
         COUNT(*) FILTER (WHERE dl.action = 'SKIPPED')::int AS skipped_events,
         COUNT(*) FILTER (WHERE dl.action = 'MISSED')::int AS missed_events
       FROM v2_dose_logs dl
       JOIN v2_medication_schedules s ON s.id = dl.schedule_id
       WHERE s.patient_profile_id = $1
         AND dl.scheduled_at >= NOW() - INTERVAL '30 days'`,
      [patientProfileId]
    );
    const stats = statsRes.rows[0];
    const adherencePct =
      stats.total_events > 0
        ? Math.round((stats.taken_events / stats.total_events) * 100)
        : 100;

    return res.json({
      patient_profile_id: patientProfileId,
      adherence_30d_percent: adherencePct,
      ...stats,
    });
  })
);

// Step 4A: Consented 7/30-day Adherence Summary across linked patients or single patient
router.get(
  '/adherence/summary',
  requireVerifiedDoctor,
  requirePortalScopes(['CLINICAL_RX', 'CLINICAL_DENTAL', 'NURSING_VIEW']),
  asyncHandler(async (req, res) => {
    const doctorId = req.doctorProfile.doctor_id;
    const requestedProfileId = typeof req.query.patient_profile_id === 'string'
      ? req.query.patient_profile_id.trim()
      : null;

    if (requestedProfileId) {
      z.string().uuid().parse(requestedProfileId);
      const consentChk = await pool.query(
        `SELECT 1
           FROM doctor_patient_links dpl
           JOIN consent_records cr
             ON cr.patient_profile_id = dpl.patient_profile_id
          WHERE dpl.doctor_id = $1
            AND dpl.patient_profile_id = $2
            AND dpl.status = 'ACTIVE'
            AND cr.purpose = 'DOCTOR_SHARE'
            AND cr.granted = TRUE
            AND cr.revoked_at IS NULL
            AND (cr.grantee_doctor_id IS NULL OR cr.grantee_doctor_id = $1)
          LIMIT 1`,
        [doctorId, requestedProfileId]
      );
      if (consentChk.rowCount === 0) {
        throw new AppError(
          403,
          'Patient adherence sharing consent is OFF or withdrawn.',
          'CONSENT_REQUIRED'
        );
      }
    }

    const params = [doctorId];
    let profileFilter = '';
    if (requestedProfileId) {
      params.push(requestedProfileId);
      profileFilter = 'AND p.id = $2';
    }

    const rowsRes = await pool.query(
      `SELECT p.id AS patient_profile_id, p.patient_code, p.full_name,
              COUNT(dl.id) FILTER (WHERE dl.scheduled_at >= NOW() - INTERVAL '7 days')::int AS total_7d,
              COUNT(dl.id) FILTER (WHERE dl.scheduled_at >= NOW() - INTERVAL '7 days' AND dl.action = 'TAKEN')::int AS taken_7d,
              COUNT(dl.id) FILTER (WHERE dl.scheduled_at >= NOW() - INTERVAL '30 days')::int AS total_30d,
              COUNT(dl.id) FILTER (WHERE dl.scheduled_at >= NOW() - INTERVAL '30 days' AND dl.action = 'TAKEN')::int AS taken_30d,
              COUNT(dl.id) FILTER (WHERE dl.scheduled_at >= NOW() - INTERVAL '30 days' AND dl.action = 'MISSED')::int AS missed_30d,
              COUNT(dl.id) FILTER (WHERE dl.scheduled_at >= NOW() - INTERVAL '30 days' AND dl.action = 'SKIPPED')::int AS skipped_30d
         FROM doctor_patient_links dpl
         JOIN patient_profiles p ON p.id = dpl.patient_profile_id
         LEFT JOIN v2_medication_schedules s ON s.patient_profile_id = p.id
         LEFT JOIN v2_dose_logs dl ON dl.schedule_id = s.id
        WHERE dpl.doctor_id = $1
          AND dpl.status = 'ACTIVE'
          AND EXISTS (
            SELECT 1 FROM consent_records cr
             WHERE cr.patient_profile_id = p.id
               AND cr.purpose = 'DOCTOR_SHARE'
               AND cr.granted = TRUE
               AND cr.revoked_at IS NULL
               AND (cr.grantee_doctor_id IS NULL OR cr.grantee_doctor_id = $1)
          )
          ${profileFilter}
        GROUP BY p.id, p.patient_code, p.full_name
        ORDER BY p.full_name ASC`,
      params
    );

    const summaries = rowsRes.rows.map((r) => ({
      patient_profile_id: r.patient_profile_id,
      patient_code: r.patient_code,
      patient_name: r.full_name,
      adherence_7d_percent: r.total_7d > 0 ? Math.round((r.taken_7d / r.total_7d) * 100) : 100,
      adherence_30d_percent: r.total_30d > 0 ? Math.round((r.taken_30d / r.total_30d) * 100) : 100,
      total_7d: r.total_7d,
      taken_7d: r.taken_7d,
      total_30d: r.total_30d,
      taken_30d: r.taken_30d,
      missed_30d: r.missed_30d,
      skipped_30d: r.skipped_30d,
    }));

    return res.json({ summaries });
  })
);

module.exports = router;
