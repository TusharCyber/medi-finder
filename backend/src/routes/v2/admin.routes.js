const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const { getRoleSpec } = require('../../config/hospitalRoles');
const pool = require('../../db/pool');
const { requireAdminAuth } = require('../../middleware/v2Auth');
const { validate } = require('../../middleware/validate');
const { recordAuditEvent } = require('../../services/auditLog.service');
const {
  issueHospitalDoctorLoginId,
  issueHospitalStaffLoginId,
} = require('../../services/doctorVerificationAgent');
const { getStorageAdapter } = require('../../services/storage');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');
const { safeString } = require('../../utils/sanitize');

const router = express.Router();

const doctorIdParamSchema = z.object({
  doctorId: z.string().uuid(),
});

const idParamSchema = z.object({
  id: z.string().uuid(),
});

const hospitalIdParamSchema = z.object({
  hospitalId: z.string().uuid(),
});

const rejectDoctorSchema = z
  .object({
    reason: safeString(4, 500),
  })
  .strict();

const updateGrievanceSchema = z
  .object({
    status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
    resolution_note: safeString(2, 1000).optional(),
  })
  .strict();

const createIncidentSchema = z
  .object({
    title: safeString(4, 200),
    severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('HIGH'),
    description: safeString(10, 4000),
    containment_steps: safeString(2, 4000).optional(),
    initial_intimation_sent: z.boolean().optional(),
  })
  .strict();

const updateIncidentSchema = z
  .object({
    status: z.enum(['OPEN', 'CONTAINED', 'REPORTED', 'CLOSED']).optional(),
    containment_steps: safeString(2, 4000).optional(),
    mark_initial_intimation_sent: z.boolean().optional(),
    mark_dpb_detailed_report_sent: z.boolean().optional(),
    mark_principals_notified: z.boolean().optional(),
  })
  .strict();

const overrideQueueSchema = z
  .object({
    decision: z.enum(['APPROVED', 'CANCELLED', 'DENIED']),
    admin_notes: safeString(5, 1000),
  })
  .strict();

const createHospitalSchema = z
  .object({
    hospital_code: safeString(3, 40),
    name: safeString(2, 200),
    city: safeString(2, 120),
    state: safeString(2, 120),
    address: safeString(4, 500),
    hfr_id: safeString(3, 100).optional().nullable(),
    official_email_domain: safeString(3, 150).optional().nullable(),
    invite_code: safeString(4, 100),
    directory_source: z.enum(['INTERNAL_DB', 'EXTERNAL_HRMS_API']).default('INTERNAL_DB'),
    status: z.enum(['ACTIVE', 'SUSPENDED']).default('ACTIVE'),
  })
  .strict();

const patchHospitalSchema = z
  .object({
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
    invite_code: safeString(4, 100).optional(),
    directory_source: z.enum(['INTERNAL_DB', 'EXTERNAL_HRMS_API']).optional(),
  })
  .strict();

const upsertStaffDirectorySchema = z
  .object({
    staff_employee_id: safeString(2, 100),
    full_name: safeString(2, 150),
    role_code: safeString(2, 40),
    clinical_subtype: safeString(2, 40),
    designation_title: safeString(2, 150),
    department: safeString(2, 120),
    official_email: z.string().trim().email().max(255).optional().nullable(),
    phone: safeString(5, 30).optional().nullable(),
    employment_status: z
      .enum(['ACTIVE', 'ON_LEAVE', 'RESIGNED', 'TERMINATED', 'SUSPENDED'])
      .default('ACTIVE'),
    council_reg_number: safeString(3, 100).optional().nullable(),
    state_council: safeString(2, 150).optional().nullable(),
    primary_qualification: safeString(2, 200).optional().nullable(),
    additional_qualifications: z.array(safeString(2, 150)).max(10).optional().default([]),
    valid_from: z.string().datetime().optional().nullable(),
    valid_until: z.string().datetime().optional().nullable(),
  })
  .strict();

const resolveMfaRecoverySchema = z
  .object({
    decision: z.enum(['APPROVED_RESET', 'DENIED']),
    admin_notes: safeString(4, 1000),
  })
  .strict();

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

router.use(requireAdminAuth);

// List Doctor / Hospital Staff Registrations for Verification Queue
router.get(
  '/doctors',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string'
      ? req.query.status.trim().toUpperCase()
      : null;

    const params = [];
    let where = '';
    if (
      status &&
      ['PENDING', 'QUEUED', 'AI_VERIFYING', 'APPROVED', 'REJECTED', 'CANCELLED', 'DENIED', 'SUSPENDED'].includes(status)
    ) {
      params.push(status);
      where = 'WHERE d.verification_status = $1';
    }

    const result = await pool.query(
      `SELECT d.*, u.email AS account_email, u.phone AS account_phone, u.mfa_enabled
         FROM doctor_profiles d
         JOIN users u ON u.user_id = d.user_id
         ${where}
        ORDER BY (d.verification_status = 'PENDING') DESC, d.created_at DESC`,
      params
    );

    const storage = getStorageAdapter();
    const doctors = result.rows.map((d) => {
      const row = { ...d };
      if (row.reg_cert_object_key) {
        row.reg_cert_download = storage.getSignedDownloadUrl({
          objectKey: row.reg_cert_object_key,
          actorUserId: req.v2User.user_id,
          actorRole: 'ADMIN',
          fileName: `doctor-${row.doctor_id}-cert`,
          mimeType: 'application/octet-stream',
        });
      }
      return row;
    });

    return res.json({ doctors });
  })
);

router.post(
  '/doctors/:doctorId/approve',
  validate(doctorIdParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const { doctorId } = req.params;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        'SELECT * FROM doctor_profiles WHERE doctor_id = $1 FOR UPDATE',
        [doctorId]
      );
      if (existing.rowCount === 0) {
        throw new AppError(404, 'Doctor profile not found', 'NOT_FOUND');
      }
      const current = existing.rows[0];
      const roleSpec = getRoleSpec(
        current.role_code || 'DOCTOR',
        current.clinical_subtype || 'PHYSICIAN'
      );
      let loginId = current.doctor_login_id;
      if (!loginId && current.hospital_id) {
        loginId = await issueHospitalStaffLoginId(
          client,
          current.hospital_id,
          roleSpec.login_id_prefix
        );
      }

      const updated = await client.query(
        `UPDATE doctor_profiles
            SET verification_status = 'APPROVED',
                doctor_login_id = COALESCE($1, doctor_login_id),
                rx_authority = $2,
                portal_access_scope = $3,
                rejection_reason = NULL,
                verified_by = $4,
                verified_at = NOW(),
                updated_at = NOW()
          WHERE doctor_id = $5
          RETURNING *`,
        [
          loginId,
          roleSpec.rx_authority,
          roleSpec.portal_access_scope,
          req.v2User.user_id,
          doctorId,
        ]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'ADMIN',
        action: 'DOCTOR_APPROVED',
        targetType: 'DOCTOR_PROFILE',
        targetId: doctorId,
      });

      await client.query('COMMIT');
      return res.json({ doctor_profile: updated.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/doctors/:doctorId/reject',
  validate(doctorIdParamSchema, 'params'),
  validate(rejectDoctorSchema),
  asyncHandler(async (req, res) => {
    const { doctorId } = req.params;
    const { reason } = req.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        'SELECT * FROM doctor_profiles WHERE doctor_id = $1 FOR UPDATE',
        [doctorId]
      );
      if (existing.rowCount === 0) {
        throw new AppError(404, 'Doctor profile not found', 'NOT_FOUND');
      }

      const updated = await client.query(
        `UPDATE doctor_profiles
            SET verification_status = 'REJECTED',
                rejection_reason = $1,
                verified_by = $2,
                verified_at = NULL,
                updated_at = NOW()
          WHERE doctor_id = $3
          RETURNING *`,
        [reason, req.v2User.user_id, doctorId]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'ADMIN',
        action: 'DOCTOR_REJECTED',
        targetType: 'DOCTOR_PROFILE',
        targetId: doctorId,
        metadata: { reason },
      });

      await client.query('COMMIT');
      return res.json({ doctor_profile: updated.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// Read-only Audit Log Viewer
router.get(
  '/audit-logs',
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const actionFilter = typeof req.query.action === 'string' && req.query.action.trim()
      ? req.query.action.trim().toUpperCase()
      : null;

    const params = [];
    let where = '';
    if (actionFilter) {
      params.push(actionFilter);
      where = 'WHERE action = $1';
    }
    params.push(limit, offset);

    const result = await pool.query(
      `SELECT id, actor_user_id, actor_role, action, target_type, target_id,
              metadata_json, retention_until, policy_tag, created_at
         FROM audit_logs
         ${where}
        ORDER BY created_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    return res.json({ audit_logs: result.rows, limit, offset });
  })
);

// DPDP Grievance Queue
router.get(
  '/grievances',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string'
      ? req.query.status.trim().toUpperCase()
      : null;
    const params = [];
    let where = '';
    if (status && ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].includes(status)) {
      params.push(status);
      where = 'WHERE status = $1';
    }
    const result = await pool.query(
      `SELECT * FROM grievance_tickets ${where} ORDER BY due_at ASC, created_at DESC`,
      params
    );
    return res.json({ grievances: result.rows });
  })
);

router.patch(
  '/grievances/:id',
  validate(idParamSchema, 'params'),
  validate(updateGrievanceSchema),
  asyncHandler(async (req, res) => {
    const { status, resolution_note } = req.body;
    const isResolved = status === 'RESOLVED' || status === 'CLOSED';
    const result = await pool.query(
      `UPDATE grievance_tickets
          SET status = $1,
              resolution_note = COALESCE($2, resolution_note),
              resolved_at = CASE WHEN $3 THEN COALESCE(resolved_at, NOW()) ELSE NULL END
        WHERE id = $4
        RETURNING *`,
      [status, resolution_note || null, isResolved, req.params.id]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'Grievance ticket not found', 'NOT_FOUND');
    }

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'ADMIN',
      action: 'GRIEVANCE_UPDATED',
      targetType: 'GRIEVANCE_TICKET',
      targetId: req.params.id,
      metadata: { status },
    });

    return res.json({ grievance: result.rows[0] });
  })
);

// DPDP Rule 7 Security Incident & 72-Hour Breach Reporting Tracker
router.get(
  '/incidents',
  asyncHandler(async (_req, res) => {
    const result = await pool.query(
      'SELECT * FROM security_incidents ORDER BY dpb_report_deadline ASC, created_at DESC'
    );
    return res.json({ incidents: result.rows });
  })
);

router.post(
  '/incidents',
  validate(createIncidentSchema),
  asyncHandler(async (req, res) => {
    const { title, severity, description, containment_steps, initial_intimation_sent } = req.body;
    const result = await pool.query(
      `INSERT INTO security_incidents (
         title, severity, description, containment_steps,
         initial_intimation_sent_at, created_by
       )
       VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN NOW() ELSE NULL END, $6)
       RETURNING *`,
      [
        title,
        severity,
        description,
        containment_steps || null,
        Boolean(initial_intimation_sent),
        req.v2User.user_id,
      ]
    );

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'ADMIN',
      action: 'SECURITY_INCIDENT_LOGGED',
      targetType: 'SECURITY_INCIDENT',
      targetId: result.rows[0].id,
      metadata: { severity },
    });

    return res.status(201).json({ incident: result.rows[0] });
  })
);

router.patch(
  '/incidents/:id',
  validate(idParamSchema, 'params'),
  validate(updateIncidentSchema),
  asyncHandler(async (req, res) => {
    const {
      status,
      containment_steps,
      mark_initial_intimation_sent,
      mark_dpb_detailed_report_sent,
      mark_principals_notified,
    } = req.body;

    const result = await pool.query(
      `UPDATE security_incidents
          SET status = COALESCE($1, status),
              containment_steps = COALESCE($2, containment_steps),
              initial_intimation_sent_at = CASE WHEN $3 THEN COALESCE(initial_intimation_sent_at, NOW()) ELSE initial_intimation_sent_at END,
              dpb_detailed_report_sent_at = CASE WHEN $4 THEN COALESCE(dpb_detailed_report_sent_at, NOW()) ELSE dpb_detailed_report_sent_at END,
              dpb_reported_at = CASE WHEN $4 THEN COALESCE(dpb_reported_at, NOW()) ELSE dpb_reported_at END,
              principals_notified_at = CASE WHEN $5 THEN COALESCE(principals_notified_at, NOW()) ELSE principals_notified_at END,
              affected_users_notified_at = CASE WHEN $5 THEN COALESCE(affected_users_notified_at, NOW()) ELSE affected_users_notified_at END,
              updated_at = NOW()
        WHERE id = $6
        RETURNING *`,
      [
        status || null,
        containment_steps || null,
        Boolean(mark_initial_intimation_sent),
        Boolean(mark_dpb_detailed_report_sent),
        Boolean(mark_principals_notified),
        req.params.id,
      ]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'Security incident not found', 'NOT_FOUND');
    }

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'ADMIN',
      action: 'SECURITY_INCIDENT_UPDATED',
      targetType: 'SECURITY_INCIDENT',
      targetId: req.params.id,
      metadata: {
        status: result.rows[0].status,
        dpbDetailedSent: Boolean(result.rows[0].dpb_detailed_report_sent_at),
        principalsNotified: Boolean(result.rows[0].principals_notified_at),
      },
    });

    return res.json({ incident: result.rows[0] });
  })
);

// AI Verification Decisions History (BOTH APPROVED and CANCELLED/DENIED visible to Admin)
router.get(
  '/ai-decisions',
  asyncHandler(async (req, res) => {
    const decisionFilter = typeof req.query.decision === 'string'
      ? req.query.decision.trim().toUpperCase()
      : 'ALL';

    const params = [];
    let where = '';
    if (['APPROVED', 'DENIED', 'CANCELLED'].includes(decisionFilter)) {
      params.push(decisionFilter);
      where = 'WHERE ai.decision = $1';
    }

    const result = await pool.query(
      `SELECT ai.id, ai.doctor_profile_id, ai.user_id, ai.job_id, ai.attempt_number,
              ai.certificate_auth_status, ai.hospital_db_status, ai.registry_status,
              ai.merge_integrity_status, ai.decision, ai.decision_source,
              ai.confidence_score, ai.risk_score, ai.summary_reason,
              ai.checks_json, ai.evidence_refs_json, ai.merged_dossier_json,
              ai.processing_ms, ai.model_version, ai.decided_at, ai.retention_until,
              d.full_name AS doctor_name, d.reg_number, d.state_council,
              d.doctor_login_id, d.role_code, d.clinical_subtype, d.department,
              h.hospital_code, h.name AS hospital_name
         FROM ai_verification_decisions ai
         JOIN doctor_profiles d ON d.doctor_id = ai.doctor_profile_id
         LEFT JOIN hospitals h ON h.id = d.hospital_id
         ${where}
        ORDER BY ai.decided_at DESC`,
      params
    );
    return res.json({ ai_decisions: result.rows });
  })
);

// Admin Review Queue (cancelled/denied cases + merged_dossier_json + signed download URLs)
router.get(
  '/review-queue',
  asyncHandler(async (req, res) => {
    const statusFilter = typeof req.query.status === 'string'
      ? req.query.status.trim().toUpperCase()
      : 'OPEN';

    const params = [];
    let where = '';
    if (
      [
        'OPEN',
        'REVIEWED_CONFIRMED_DENY',
        'REVIEWED_CONFIRMED_CANCEL',
        'REVIEWED_OVERRIDDEN_APPROVE',
      ].includes(statusFilter)
    ) {
      params.push(statusFilter);
      where = 'WHERE q.status = $1';
    }

    const result = await pool.query(
      `SELECT q.id, q.doctor_profile_id, q.ai_decision_id, q.status,
              q.denial_reason,
              COALESCE(q.cancellation_reason, q.denial_reason) AS cancellation_reason,
              q.admin_notes, q.reviewed_by_admin_id, q.created_at, q.resolved_at,
              d.full_name AS doctor_name, d.qualification, d.primary_qualification,
              d.additional_qualifications, d.role_code, d.clinical_subtype,
              d.department, d.designation_title,
              d.reg_number, d.state_council,
              d.reg_cert_object_key, d.hospital_id_card_object_key, d.specialty_cert_object_key,
              d.hospital_staff_id_ref,
              h.hospital_code, h.name AS hospital_name,
              ai.confidence_score, ai.risk_score, ai.checks_json, ai.registry_status,
              ai.certificate_auth_status, ai.hospital_db_status, ai.merge_integrity_status,
              ai.merged_dossier_json, ai.processing_ms, ai.model_version
         FROM admin_review_queue q
         JOIN doctor_profiles d ON d.doctor_id = q.doctor_profile_id
         LEFT JOIN hospitals h ON h.id = d.hospital_id
         JOIN ai_verification_decisions ai ON ai.id = q.ai_decision_id
         ${where}
        ORDER BY q.created_at DESC`,
      params
    );

    const storage = getStorageAdapter();
    const queue = result.rows.map((row) => {
      const item = { ...row };
      if (item.reg_cert_object_key) {
        item.reg_cert_download = storage.getSignedDownloadUrl({
          objectKey: item.reg_cert_object_key,
          actorUserId: req.v2User.user_id,
          actorRole: 'ADMIN',
          fileName: `doctor-${item.doctor_profile_id}-cert`,
          mimeType: 'application/octet-stream',
        });
      }
      if (item.hospital_id_card_object_key) {
        item.hospital_id_card_download = storage.getSignedDownloadUrl({
          objectKey: item.hospital_id_card_object_key,
          actorUserId: req.v2User.user_id,
          actorRole: 'ADMIN',
          fileName: `doctor-${item.doctor_profile_id}-hosp-id`,
          mimeType: 'application/octet-stream',
        });
      }
      if (item.specialty_cert_object_key) {
        item.specialty_cert_download = storage.getSignedDownloadUrl({
          objectKey: item.specialty_cert_object_key,
          actorUserId: req.v2User.user_id,
          actorRole: 'ADMIN',
          fileName: `doctor-${item.doctor_profile_id}-specialty-cert`,
          mimeType: 'application/octet-stream',
        });
      }
      return item;
    });

    return res.json({ review_queue: queue });
  })
);

// Override Cancelled/Denied AI Decision (appends new ADMIN_OVERRIDE row without mutating original row)
router.post(
  '/review-queue/:id/override',
  validate(idParamSchema, 'params'),
  validate(overrideQueueSchema),
  asyncHandler(async (req, res) => {
    const requestedDecision = req.body.decision === 'DENIED' ? 'CANCELLED' : req.body.decision;
    const { admin_notes } = req.body;
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const qRes = await client.query(
        `SELECT q.*, d.user_id AS doctor_user_id, d.hospital_id, d.reg_number, d.state_council,
                d.doctor_login_id, d.role_code, d.clinical_subtype, d.hospital_staff_id_ref,
                ai.checks_json, ai.registry_status, ai.certificate_auth_status,
                ai.hospital_db_status, ai.merge_integrity_status, ai.merged_dossier_json,
                ai.attempt_number
           FROM admin_review_queue q
           JOIN doctor_profiles d ON d.doctor_id = q.doctor_profile_id
           JOIN ai_verification_decisions ai ON ai.id = q.ai_decision_id
          WHERE q.id = $1
          FOR UPDATE OF q, d`,
        [req.params.id]
      );
      if (qRes.rowCount === 0) {
        throw new AppError(404, 'Review queue entry not found', 'NOT_FOUND');
      }
      const item = qRes.rows[0];
      const roleSpec = getRoleSpec(
        item.role_code || 'DOCTOR',
        item.clinical_subtype || 'PHYSICIAN'
      );

      let doctorLoginId = item.doctor_login_id || null;
      let staffDirectoryId = null;

      if (requestedDecision === 'APPROVED') {
        if (roleSpec.registry_required && item.reg_number && item.state_council) {
          const normReg = item.reg_number.toUpperCase().replace(/[^A-Z0-9]/g, '');
          const dup = await client.query(
            `SELECT doctor_id FROM doctor_profiles
              WHERE verification_status = 'APPROVED'
                AND doctor_id <> $1
                AND UPPER(REGEXP_REPLACE(reg_number, '[^A-Za-z0-9]', '', 'g')) = $2
                AND UPPER(TRIM(state_council)) = UPPER(TRIM($3))
              LIMIT 1`,
            [item.doctor_profile_id, normReg, item.state_council]
          );
          if (dup.rowCount > 0) {
            throw new AppError(
              409,
              'Cannot approve override: another approved practitioner already holds this registration number.',
              'DUPLICATE_APPROVED_REGISTRATION'
            );
          }
        }

        if (item.hospital_id && item.hospital_staff_id_ref) {
          const stRes = await client.query(
            `SELECT id FROM hospital_staff_directory
              WHERE hospital_id = $1 AND UPPER(TRIM(staff_employee_id)) = UPPER(TRIM($2))
              LIMIT 1`,
            [item.hospital_id, item.hospital_staff_id_ref]
          );
          if (stRes.rowCount > 0) {
            staffDirectoryId = stRes.rows[0].id;
          }
        }

        if (!doctorLoginId) {
          if (!item.hospital_id) {
            throw new AppError(400, 'Staff member has no affiliated hospital', 'INVALID_HOSPITAL');
          }
          doctorLoginId = await issueHospitalStaffLoginId(
            client,
            item.hospital_id,
            roleSpec.login_id_prefix
          );
        }
      } else {
        doctorLoginId = null;
      }

      const newDecRes = await client.query(
        `INSERT INTO ai_verification_decisions (
           doctor_profile_id, user_id, attempt_number,
           certificate_auth_status, hospital_db_status, registry_status, merge_integrity_status,
           decision, decision_source, confidence_score, risk_score,
           summary_reason, checks_json, evidence_refs_json, merged_dossier_json,
           processing_ms, model_version, retention_until
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ADMIN_OVERRIDE', $9, $10, $11, $12::jsonb, $13::jsonb, $14::jsonb, 1, 'admin-override', NOW() + INTERVAL '1 year')
         RETURNING *`,
        [
          item.doctor_profile_id,
          item.doctor_user_id,
          Number(item.attempt_number || 1) + 1,
          item.certificate_auth_status || 'GENUINE',
          item.hospital_db_status || 'MATCHED',
          item.registry_status || 'UNAVAILABLE',
          item.merge_integrity_status || 'ALL_MATCHED',
          requestedDecision,
          100,
          requestedDecision === 'APPROVED' ? 0 : 100,
          admin_notes,
          JSON.stringify(item.checks_json || []),
          JSON.stringify({ overriddenQueueId: item.id, adminUserId: req.v2User.user_id }),
          JSON.stringify(item.merged_dossier_json || {}),
        ]
      );
      const overrideDecision = newDecRes.rows[0];

      if (requestedDecision === 'APPROVED') {
        await client.query(
          `UPDATE doctor_profiles
              SET verification_status = 'APPROVED',
                  doctor_login_id = $1,
                  hospital_staff_directory_id = COALESCE($2, hospital_staff_directory_id),
                  rx_authority = $3,
                  portal_access_scope = $4,
                  ai_last_decision_id = $5,
                  rejection_reason = NULL,
                  resubmit_cooldown_until = NULL,
                  verified_by = $6,
                  verified_at = NOW(),
                  updated_at = NOW()
            WHERE doctor_id = $7`,
          [
            doctorLoginId,
            staffDirectoryId,
            roleSpec.rx_authority,
            roleSpec.portal_access_scope,
            overrideDecision.id,
            req.v2User.user_id,
            item.doctor_profile_id,
          ]
        );
      } else {
        await client.query(
          `UPDATE doctor_profiles
              SET verification_status = 'CANCELLED',
                  doctor_login_id = NULL,
                  ai_last_decision_id = $1,
                  rejection_reason = $2,
                  verified_by = $3,
                  verified_at = NULL,
                  updated_at = NOW()
            WHERE doctor_id = $4`,
          [overrideDecision.id, admin_notes, req.v2User.user_id, item.doctor_profile_id]
        );
      }

      const queueStatus =
        requestedDecision === 'APPROVED'
          ? 'REVIEWED_OVERRIDDEN_APPROVE'
          : 'REVIEWED_CONFIRMED_CANCEL';
      const updatedQueueRes = await client.query(
        `UPDATE admin_review_queue
            SET status = $1,
                admin_notes = $2,
                reviewed_by_admin_id = $3,
                resolved_at = NOW()
          WHERE id = $4
          RETURNING *`,
        [queueStatus, admin_notes, req.v2User.user_id, item.id]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'ADMIN',
        action:
          requestedDecision === 'APPROVED'
            ? 'ADMIN_OVERRIDE_APPROVED_DOCTOR'
            : 'ADMIN_OVERRIDE_CONFIRMED_CANCEL',
        targetType: 'DOCTOR_PROFILE',
        targetId: item.doctor_profile_id,
        metadata: {
          queueId: item.id,
          decisionId: overrideDecision.id,
          doctorLoginId,
        },
      });

      await client.query('COMMIT');
      return res.json({
        review_queue_item: updatedQueueRes.rows[0],
        override_decision: overrideDecision,
        doctor_login_id: doctorLoginId,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// Hospital Management (create hospital, rotate invite code, suspend/reactivate, seed staff directory)
router.get(
  '/hospitals',
  asyncHandler(async (_req, res) => {
    const result = await pool.query(
      `SELECT id, hospital_code, name, city, state, address, hfr_id,
              official_email_domain, directory_source, status, next_doctor_seq, created_at, updated_at
         FROM hospitals
        ORDER BY created_at DESC`
    );
    return res.json({ hospitals: result.rows });
  })
);

router.post(
  '/hospitals',
  validate(createHospitalSchema),
  asyncHandler(async (req, res) => {
    const {
      hospital_code,
      name,
      city,
      state,
      address,
      hfr_id,
      official_email_domain,
      invite_code,
      directory_source,
      status,
    } = req.body;

    const result = await pool.query(
      `INSERT INTO hospitals (
         hospital_code, name, city, state, address, hfr_id, official_email_domain,
         invite_code_hash, directory_source, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, hospital_code, name, city, state, address, hfr_id, official_email_domain, directory_source, status, next_doctor_seq, created_at`,
      [
        hospital_code.trim().toUpperCase(),
        name,
        city,
        state,
        address,
        hfr_id || null,
        official_email_domain ? official_email_domain.toLowerCase() : null,
        sha256Hex(invite_code.trim()),
        directory_source,
        status,
      ]
    );

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'ADMIN',
      action: 'HOSPITAL_CREATED',
      targetType: 'HOSPITAL',
      targetId: result.rows[0].id,
      metadata: { hospitalCode: result.rows[0].hospital_code },
    });

    return res.status(201).json({ hospital: result.rows[0] });
  })
);

router.patch(
  '/hospitals/:id',
  validate(idParamSchema, 'params'),
  validate(patchHospitalSchema),
  asyncHandler(async (req, res) => {
    const { status, invite_code, directory_source } = req.body;
    const result = await pool.query(
      `UPDATE hospitals
          SET status = COALESCE($1, status),
              invite_code_hash = COALESCE($2, invite_code_hash),
              directory_source = COALESCE($3, directory_source),
              updated_at = NOW()
        WHERE id = $4
        RETURNING id, hospital_code, name, city, state, directory_source, status, updated_at`,
      [
        status || null,
        invite_code ? sha256Hex(invite_code.trim()) : null,
        directory_source || null,
        req.params.id,
      ]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'Hospital not found', 'NOT_FOUND');
    }

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'ADMIN',
      action: 'HOSPITAL_UPDATED',
      targetType: 'HOSPITAL',
      targetId: req.params.id,
      metadata: { status: result.rows[0].status, inviteRotated: Boolean(invite_code) },
    });

    return res.json({ hospital: result.rows[0] });
  })
);

router.post(
  '/hospitals/:hospitalId/staff-directory',
  validate(hospitalIdParamSchema, 'params'),
  validate(upsertStaffDirectorySchema),
  asyncHandler(async (req, res) => {
    const { hospitalId } = req.params;
    const roleSpec = getRoleSpec(req.body.role_code, req.body.clinical_subtype);

    const hospCheck = await pool.query('SELECT id FROM hospitals WHERE id = $1 LIMIT 1', [hospitalId]);
    if (hospCheck.rowCount === 0) {
      throw new AppError(404, 'Hospital not found', 'NOT_FOUND');
    }

    const result = await pool.query(
      `INSERT INTO hospital_staff_directory (
         hospital_id, staff_employee_id, full_name, role_code, clinical_subtype,
         designation_title, department, official_email, phone, employment_status,
         council_reg_number, state_council, primary_qualification, additional_qualifications,
         valid_from, valid_until
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16)
       ON CONFLICT (hospital_id, staff_employee_id) DO UPDATE
         SET full_name = EXCLUDED.full_name,
             role_code = EXCLUDED.role_code,
             clinical_subtype = EXCLUDED.clinical_subtype,
             designation_title = EXCLUDED.designation_title,
             department = EXCLUDED.department,
             official_email = EXCLUDED.official_email,
             phone = EXCLUDED.phone,
             employment_status = EXCLUDED.employment_status,
             council_reg_number = EXCLUDED.council_reg_number,
             state_council = EXCLUDED.state_council,
             primary_qualification = EXCLUDED.primary_qualification,
             additional_qualifications = EXCLUDED.additional_qualifications,
             valid_from = EXCLUDED.valid_from,
             valid_until = EXCLUDED.valid_until,
             updated_at = NOW()
       RETURNING *`,
      [
        hospitalId,
        req.body.staff_employee_id.trim(),
        req.body.full_name.trim(),
        roleSpec.role_code,
        roleSpec.clinical_subtype,
        req.body.designation_title.trim(),
        req.body.department.trim(),
        req.body.official_email ? req.body.official_email.toLowerCase() : null,
        req.body.phone || null,
        req.body.employment_status,
        req.body.council_reg_number ? req.body.council_reg_number.trim().toUpperCase() : null,
        req.body.state_council ? req.body.state_council.trim() : null,
        req.body.primary_qualification || null,
        JSON.stringify(req.body.additional_qualifications || []),
        req.body.valid_from || null,
        req.body.valid_until || null,
      ]
    );

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'ADMIN',
      action: 'ADMIN_HOSPITAL_STAFF_UPSERTED',
      targetType: 'HOSPITAL_STAFF_DIRECTORY',
      targetId: result.rows[0].id,
      metadata: { hospitalId, roleCode: roleSpec.role_code, clinicalSubtype: roleSpec.clinical_subtype },
    });

    return res.status(201).json({ staff_member: result.rows[0] });
  })
);

// MFA Recovery Requests
router.get(
  '/mfa-recovery-requests',
  asyncHandler(async (req, res) => {
    const statusFilter = typeof req.query.status === 'string'
      ? req.query.status.trim().toUpperCase()
      : null;
    const params = [];
    let where = '';
    if (statusFilter && ['OPEN', 'APPROVED_RESET', 'DENIED'].includes(statusFilter)) {
      params.push(statusFilter);
      where = 'WHERE r.status = $1';
    }
    const resRows = await pool.query(
      `SELECT r.*, u.full_name, u.email, d.doctor_login_id, h.hospital_code
         FROM mfa_recovery_requests r
         JOIN users u ON u.user_id = r.user_id
         LEFT JOIN doctor_profiles d ON d.user_id = r.user_id
         LEFT JOIN hospitals h ON h.id = r.hospital_id
         ${where}
        ORDER BY r.created_at DESC`,
      params
    );
    return res.json({ mfa_recovery_requests: resRows.rows });
  })
);

router.post(
  '/mfa-recovery-requests/:id/resolve',
  validate(idParamSchema, 'params'),
  validate(resolveMfaRecoverySchema),
  asyncHandler(async (req, res) => {
    const { decision, admin_notes } = req.body;
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      const rRes = await client.query(
        'SELECT * FROM mfa_recovery_requests WHERE id = $1 FOR UPDATE',
        [req.params.id]
      );
      if (rRes.rowCount === 0) {
        throw new AppError(404, 'MFA recovery request not found', 'NOT_FOUND');
      }
      const reqRow = rRes.rows[0];
      if (reqRow.status !== 'OPEN') {
        throw new AppError(409, 'MFA recovery request is already resolved', 'ALREADY_RESOLVED');
      }

      if (decision === 'APPROVED_RESET') {
        await client.query(
          `UPDATE users
              SET mfa_enabled = FALSE,
                  mfa_secret_encrypted = NULL,
                  mfa_backup_codes_hash = '[]'::jsonb,
                  token_version = token_version + 1,
                  updated_at = NOW()
            WHERE user_id = $1`,
          [reqRow.user_id]
        );
      }

      const updRes = await client.query(
        `UPDATE mfa_recovery_requests
            SET status = $1,
                admin_notes = $2,
                handled_by_admin_id = $3,
                resolved_at = NOW()
          WHERE id = $4
          RETURNING *`,
        [decision, admin_notes, req.v2User.user_id, req.params.id]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'ADMIN',
        action:
          decision === 'APPROVED_RESET'
            ? 'ADMIN_MFA_RECOVERY_APPROVED'
            : 'ADMIN_MFA_RECOVERY_DENIED',
        targetType: 'MFA_RECOVERY_REQUEST',
        targetId: req.params.id,
        metadata: { targetUserId: reqRow.user_id },
      });

      await client.query('COMMIT');
      return res.json({ mfa_recovery_request: updRes.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
