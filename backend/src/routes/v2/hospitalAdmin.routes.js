const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const { getRoleSpec } = require('../../config/hospitalRoles');
const pool = require('../../db/pool');
const {
  requireDoctorAuth,
  requireVerifiedDoctor,
  requireHospitalAdminScope,
} = require('../../middleware/v2Auth');
const { validate } = require('../../middleware/validate');
const { recordAuditEvent } = require('../../services/auditLog.service');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');
const { safeString } = require('../../utils/sanitize');

const router = express.Router();

const staffIdParamSchema = z.object({
  staffId: z.string().uuid(),
});

const upsertStaffSchema = z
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

const patchStaffSchema = z
  .object({
    employment_status: z
      .enum(['ACTIVE', 'ON_LEAVE', 'RESIGNED', 'TERMINATED', 'SUSPENDED'])
      .optional(),
    designation_title: safeString(2, 150).optional(),
    department: safeString(2, 120).optional(),
    valid_until: z.string().datetime().optional().nullable(),
  })
  .strict();

const rotateInviteSchema = z
  .object({
    invite_code: safeString(4, 100),
  })
  .strict();

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

router.use(requireDoctorAuth, requireVerifiedDoctor, requireHospitalAdminScope());

router.get(
  '/staff',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT *
         FROM hospital_staff_directory
        WHERE hospital_id = $1
        ORDER BY updated_at DESC, full_name ASC`,
      [req.scopedHospitalId]
    );
    return res.json({ hospital_id: req.scopedHospitalId, staff: result.rows });
  })
);

router.post(
  '/staff',
  validate(upsertStaffSchema),
  asyncHandler(async (req, res) => {
    const roleSpec = getRoleSpec(req.body.role_code, req.body.clinical_subtype);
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
        req.scopedHospitalId,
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
      actorRole: 'HOSPITAL_ADMIN',
      action: 'HOSPITAL_STAFF_UPSERTED',
      targetType: 'HOSPITAL_STAFF_DIRECTORY',
      targetId: result.rows[0].id,
      metadata: {
        hospitalId: req.scopedHospitalId,
        roleCode: roleSpec.role_code,
        clinicalSubtype: roleSpec.clinical_subtype,
      },
    });

    return res.status(201).json({ staff_member: result.rows[0] });
  })
);

router.patch(
  '/staff/:staffId',
  validate(staffIdParamSchema, 'params'),
  validate(patchStaffSchema),
  asyncHandler(async (req, res) => {
    const { staffId } = req.params;
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      const existing = await client.query(
        'SELECT * FROM hospital_staff_directory WHERE id = $1 FOR UPDATE',
        [staffId]
      );
      if (existing.rowCount === 0) {
        throw new AppError(404, 'Staff directory record not found', 'NOT_FOUND');
      }
      const staff = existing.rows[0];
      if (staff.hospital_id !== req.scopedHospitalId) {
        throw new AppError(
          403,
          'Cannot modify staff directory entries from another hospital.',
          'CROSS_HOSPITAL_FORBIDDEN'
        );
      }

      const updRes = await client.query(
        `UPDATE hospital_staff_directory
            SET employment_status = COALESCE($1, employment_status),
                designation_title = COALESCE($2, designation_title),
                department = COALESCE($3, department),
                valid_until = CASE WHEN $4::boolean THEN $5 ELSE valid_until END,
                updated_at = NOW()
          WHERE id = $6
          RETURNING *`,
        [
          req.body.employment_status || null,
          req.body.designation_title || null,
          req.body.department || null,
          'valid_until' in req.body,
          req.body.valid_until || null,
          staffId,
        ]
      );
      const updated = updRes.rows[0];

      // Instant offboarding: if marked RESIGNED/TERMINATED/SUSPENDED/ON_LEAVE, revoke all sessions immediately
      let revokedUsers = 0;
      if (
        updated.employment_status &&
        updated.employment_status !== 'ACTIVE'
      ) {
        const linkedDocs = await client.query(
          `SELECT doctor_id, user_id
             FROM doctor_profiles
            WHERE hospital_staff_directory_id = $1
               OR (hospital_id = $2 AND UPPER(TRIM(hospital_staff_id_ref)) = UPPER(TRIM($3)))`,
          [staffId, req.scopedHospitalId, updated.staff_employee_id]
        );
        const userIds = linkedDocs.rows.map((r) => r.user_id);
        if (userIds.length > 0) {
          await client.query(
            `UPDATE users
                SET token_version = token_version + 1,
                    updated_at = NOW()
              WHERE user_id = ANY($1::int[])`,
            [userIds]
          );
          await client.query(
            `UPDATE doctor_profiles
                SET verification_status = 'SUSPENDED',
                    updated_at = NOW()
              WHERE user_id = ANY($1::int[])`,
            [userIds]
          );
          revokedUsers = userIds.length;
        }
      }

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'HOSPITAL_ADMIN',
        action:
          updated.employment_status !== 'ACTIVE'
            ? 'HOSPITAL_STAFF_OFFBOARDED'
            : 'HOSPITAL_STAFF_UPDATED',
        targetType: 'HOSPITAL_STAFF_DIRECTORY',
        targetId: staffId,
        metadata: {
          hospitalId: req.scopedHospitalId,
          employmentStatus: updated.employment_status,
          revokedUsers,
        },
      });

      await client.query('COMMIT');
      return res.json({ staff_member: updated, revoked_sessions: revokedUsers });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/invite-code/rotate',
  validate(rotateInviteSchema),
  asyncHandler(async (req, res) => {
    await pool.query(
      'UPDATE hospitals SET invite_code_hash = $1, updated_at = NOW() WHERE id = $2',
      [sha256Hex(req.body.invite_code.trim()), req.scopedHospitalId]
    );
    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'HOSPITAL_ADMIN',
      action: 'HOSPITAL_INVITE_ROTATED',
      targetType: 'HOSPITAL',
      targetId: req.scopedHospitalId,
    });
    return res.json({ rotated: true, hospital_id: req.scopedHospitalId });
  })
);

router.get(
  '/mfa-recovery-requests',
  asyncHandler(async (req, res) => {
    const resRows = await pool.query(
      `SELECT r.id, r.user_id, r.hospital_id, r.reason, r.status, r.created_at, r.resolved_at,
              u.full_name, u.email, d.doctor_login_id, d.role_code, d.clinical_subtype
         FROM mfa_recovery_requests r
         JOIN users u ON u.user_id = r.user_id
         LEFT JOIN doctor_profiles d ON d.user_id = r.user_id
        WHERE r.hospital_id = $1
        ORDER BY r.created_at DESC`,
      [req.scopedHospitalId]
    );
    return res.json({ mfa_recovery_requests: resRows.rows });
  })
);

module.exports = router;
