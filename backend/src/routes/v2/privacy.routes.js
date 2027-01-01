const express = require('express');
const { z } = require('zod');
const pool = require('../../db/pool');
const { requirePatientAuth } = require('../../middleware/v2Auth');
const { validate } = require('../../middleware/validate');
const { recordAuditEvent } = require('../../services/auditLog.service');
const { getStorageAdapter } = require('../../services/storage');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');
const { safeString } = require('../../utils/sanitize');

const router = express.Router();

const PURPOSES = ['CLOUD_BACKUP', 'OCR_PARSE', 'DOCTOR_SHARE', 'TELECONSULT', 'GUARDIAN'];
const NOTICE_VERSION = 'dpdp-v1.0';

const grantConsentSchema = z
  .object({
    patient_profile_id: z.string().uuid().optional().nullable(),
    purpose: z.enum(PURPOSES),
    grantee_doctor_id: z.string().uuid().optional().nullable(),
    notice_version: safeString(2, 30).default(NOTICE_VERSION),
  })
  .strict();

const withdrawConsentByBodySchema = z
  .object({
    purpose: z.enum(PURPOSES),
    patient_profile_id: z.string().uuid().optional().nullable(),
    grantee_doctor_id: z.string().uuid().optional().nullable(),
  })
  .strict();

const consentIdParamSchema = z.object({
  consentId: z.string().uuid(),
});

const eraseAccountSchema = z
  .object({
    confirm_phrase: z.literal('DELETE MY ACCOUNT'),
    reason: safeString(2, 300).optional(),
  })
  .strict();

const createGrievanceSchema = z
  .object({
    category: z.enum([
      'CONSENT_ISSUE',
      'ERASURE_REQUEST',
      'CORRECTION_REQUEST',
      'ACCESS_REQUEST',
      'SECURITY_CONCERN',
      'OTHER',
    ]),
    description: safeString(10, 2000),
  })
  .strict();

router.use(requirePatientAuth);

// List patient's itemized consent records
router.get(
  '/consents',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT id, user_id, patient_profile_id, purpose, grantee_doctor_id,
              granted, notice_version, granted_at, revoked_at
         FROM consent_records
        WHERE user_id = $1
        ORDER BY granted_at DESC`,
      [req.v2User.user_id]
    );
    return res.json({
      notice_version: NOTICE_VERSION,
      consents: result.rows,
    });
  })
);

// Grant itemized purpose-specific DPDP consent
router.post(
  '/consents',
  validate(grantConsentSchema),
  asyncHandler(async (req, res) => {
    const { purpose, grantee_doctor_id, notice_version } = req.body;
    let targetProfileId = req.body.patient_profile_id || null;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      let profileRow = null;
      if (targetProfileId) {
        const pRes = await client.query(
          'SELECT * FROM patient_profiles WHERE id = $1 AND owner_user_id = $2 FOR UPDATE',
          [targetProfileId, req.v2User.user_id]
        );
        if (pRes.rowCount === 0) {
          throw new AppError(404, 'Patient profile not found', 'PROFILE_NOT_FOUND');
        }
        profileRow = pRes.rows[0];
      } else {
        const selfRes = await client.query(
          `SELECT * FROM patient_profiles
            WHERE owner_user_id = $1
            ORDER BY (relationship = 'SELF') DESC, created_at ASC
            LIMIT 1`,
          [req.v2User.user_id]
        );
        if (selfRes.rowCount > 0) {
          profileRow = selfRes.rows[0];
          targetProfileId = profileRow.id;
        }
      }

      if (profileRow && profileRow.is_minor && purpose !== 'GUARDIAN') {
        const guardianRes = await client.query(
          `SELECT id FROM consent_records
            WHERE user_id = $1
              AND patient_profile_id = $2
              AND purpose = 'GUARDIAN'
              AND granted = TRUE
              AND revoked_at IS NULL
            LIMIT 1`,
          [req.v2User.user_id, profileRow.id]
        );
        if (guardianRes.rowCount === 0) {
          throw new AppError(
            403,
            'Verifiable guardian consent is required before activating consents for a minor profile.',
            'GUARDIAN_CONSENT_REQUIRED'
          );
        }
      }

      if (grantee_doctor_id) {
        const docRes = await client.query(
          'SELECT doctor_id FROM doctor_profiles WHERE doctor_id = $1',
          [grantee_doctor_id]
        );
        if (docRes.rowCount === 0) {
          throw new AppError(404, 'Doctor profile not found', 'DOCTOR_NOT_FOUND');
        }
      }

      const cRes = await client.query(
        `INSERT INTO consent_records (
           user_id, patient_profile_id, purpose, grantee_doctor_id, granted, notice_version
         )
         VALUES ($1, $2, $3, $4, TRUE, $5)
         RETURNING *`,
        [
          req.v2User.user_id,
          targetProfileId,
          purpose,
          grantee_doctor_id || null,
          notice_version || NOTICE_VERSION,
        ]
      );
      const consent = cRes.rows[0];

      if (purpose === 'GUARDIAN' && targetProfileId) {
        await client.query(
          'UPDATE patient_profiles SET guardian_consent_ref = $1, updated_at = NOW() WHERE id = $2',
          [consent.id, targetProfileId]
        );
      }

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'PATIENT',
        action: 'CONSENT_GRANTED',
        targetType: 'CONSENT_RECORD',
        targetId: consent.id,
        metadata: { purpose, patientProfileId: targetProfileId, granteeDoctorId: grantee_doctor_id || null },
      });

      await client.query('COMMIT');
      return res.status(201).json({ consent });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

async function withdrawMatchingConsents({ client, userId, consents }) {
  const revokedIds = [];
  for (const c of consents) {
    await client.query(
      `UPDATE consent_records
          SET granted = FALSE,
              revoked_at = NOW()
        WHERE id = $1`,
      [c.id]
    );
    revokedIds.push(c.id);

    if (c.purpose === 'DOCTOR_SHARE') {
      if (c.patient_profile_id && c.grantee_doctor_id) {
        await client.query(
          `UPDATE doctor_patient_links
              SET status = 'REVOKED',
                  revoked_at = NOW()
            WHERE patient_profile_id = $1
              AND doctor_id = $2
              AND status <> 'REVOKED'`,
          [c.patient_profile_id, c.grantee_doctor_id]
        );
      } else if (c.patient_profile_id) {
        await client.query(
          `UPDATE doctor_patient_links
              SET status = 'REVOKED',
                  revoked_at = NOW()
            WHERE patient_profile_id = $1
              AND status <> 'REVOKED'`,
          [c.patient_profile_id]
        );
      } else {
        await client.query(
          `UPDATE doctor_patient_links
              SET status = 'REVOKED',
                  revoked_at = NOW()
            WHERE patient_profile_id IN (
              SELECT id FROM patient_profiles WHERE owner_user_id = $1
            )
              AND status <> 'REVOKED'`,
          [userId]
        );
      }
    }

    await recordAuditEvent(client, {
      actorUserId: userId,
      actorRole: 'PATIENT',
      action: 'CONSENT_WITHDRAWN',
      targetType: 'CONSENT_RECORD',
      targetId: c.id,
      metadata: {
        purpose: c.purpose,
        patientProfileId: c.patient_profile_id,
        granteeDoctorId: c.grantee_doctor_id,
      },
    });
  }
  return revokedIds;
}

// Withdraw consent by record ID
router.post(
  '/consents/:consentId/withdraw',
  validate(consentIdParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        `SELECT * FROM consent_records
          WHERE id = $1 AND user_id = $2 AND granted = TRUE AND revoked_at IS NULL
          FOR UPDATE`,
        [req.params.consentId, req.v2User.user_id]
      );
      if (existing.rowCount === 0) {
        throw new AppError(404, 'Active consent record not found', 'NOT_FOUND');
      }

      const revokedIds = await withdrawMatchingConsents({
        client,
        userId: req.v2User.user_id,
        consents: existing.rows,
      });

      await client.query('COMMIT');
      return res.json({ withdrawn: true, revoked_consent_ids: revokedIds });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// Withdraw consent by purpose (+ optional profile/doctor scope)
router.post(
  '/consents/withdraw',
  validate(withdrawConsentByBodySchema),
  asyncHandler(async (req, res) => {
    const { purpose, patient_profile_id, grantee_doctor_id } = req.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const params = [req.v2User.user_id, purpose];
      let where = 'user_id = $1 AND purpose = $2 AND granted = TRUE AND revoked_at IS NULL';
      if (patient_profile_id) {
        params.push(patient_profile_id);
        where += ` AND patient_profile_id = $${params.length}`;
      }
      if (grantee_doctor_id) {
        params.push(grantee_doctor_id);
        where += ` AND grantee_doctor_id = $${params.length}`;
      }

      const existing = await client.query(
        `SELECT * FROM consent_records WHERE ${where} FOR UPDATE`,
        params
      );
      const revokedIds = await withdrawMatchingConsents({
        client,
        userId: req.v2User.user_id,
        consents: existing.rows,
      });

      await client.query('COMMIT');
      return res.json({ withdrawn: true, revoked_consent_ids: revokedIds });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// DPDP Data Export: structured JSON export + signed expiring URLs for vault/PDF files
router.get(
  '/export',
  asyncHandler(async (req, res) => {
    const userId = req.v2User.user_id;
    const storage = getStorageAdapter();

    const [profilesRes, consentsRes, linksRes, rxRes, schedulesRes, doseLogsRes] =
      await Promise.all([
        pool.query(
          `SELECT id, patient_code, relationship, full_name, age, sex, phone, address,
                  weight_kg, height_cm, is_minor, guardian_consent_ref, caregiver_contact,
                  abdm_abha_address, created_at
             FROM patient_profiles
            WHERE owner_user_id = $1`,
          [userId]
        ),
        pool.query(
          `SELECT id, patient_profile_id, purpose, grantee_doctor_id, granted, notice_version, granted_at, revoked_at
             FROM consent_records
            WHERE user_id = $1
            ORDER BY granted_at DESC`,
          [userId]
        ),
        pool.query(
          `SELECT l.id, l.doctor_id, l.patient_profile_id, l.status, l.paired_at, l.revoked_at
             FROM doctor_patient_links l
             JOIN patient_profiles pp ON pp.id = l.patient_profile_id
            WHERE pp.owner_user_id = $1`,
          [userId]
        ),
        pool.query(
          `SELECT p.id, p.rx_group_id, p.version, p.source, p.doctor_id, p.patient_profile_id,
                  p.visit_mode, p.follow_up_date, p.signed_at, p.is_locked,
                  p.pdf_object_key, p.source_file_object_key, p.reviewed_and_confirmed, p.created_at
             FROM prescriptions p
             JOIN patient_profiles pp ON pp.id = p.patient_profile_id
            WHERE pp.owner_user_id = $1
            ORDER BY p.created_at DESC`,
          [userId]
        ),
        pool.query(
          `SELECT s.*
             FROM v2_medication_schedules s
             JOIN patient_profiles pp ON pp.id = s.patient_profile_id
            WHERE pp.owner_user_id = $1`,
          [userId]
        ),
        pool.query(
          `SELECT dl.*
             FROM v2_dose_logs dl
             JOIN v2_medication_schedules s ON s.id = dl.schedule_id
             JOIN patient_profiles pp ON pp.id = s.patient_profile_id
            WHERE pp.owner_user_id = $1
            ORDER BY dl.scheduled_at DESC`,
          [userId]
        ),
      ]);

    const prescriptions = rxRes.rows.map((rx) => {
      const copy = { ...rx };
      if (rx.pdf_object_key) {
        copy.signed_pdf_download = storage.getSignedDownloadUrl({
          objectKey: rx.pdf_object_key,
          actorUserId: userId,
          actorRole: 'PATIENT',
          fileName: `rx-${rx.id}.pdf`,
          mimeType: 'application/pdf',
        });
      }
      if (rx.source_file_object_key) {
        copy.source_file_download = storage.getSignedDownloadUrl({
          objectKey: rx.source_file_object_key,
          actorUserId: userId,
          actorRole: 'PATIENT',
          fileName: `rx-source-${rx.id}`,
          mimeType: 'application/octet-stream',
        });
      }
      delete copy.pdf_object_key;
      delete copy.source_file_object_key;
      return copy;
    });

    await recordAuditEvent(pool, {
      actorUserId: userId,
      actorRole: 'PATIENT',
      action: 'DATA_EXPORTED',
      targetType: 'USER',
      targetId: userId,
      metadata: {
        profileCount: profilesRes.rowCount,
        prescriptionCount: rxRes.rowCount,
      },
    });

    return res.json({
      exported_at: new Date().toISOString(),
      notice_version: NOTICE_VERSION,
      account: {
        user_id: req.v2User.user_id,
        full_name: req.v2User.full_name,
        email: req.v2User.email,
        phone: req.v2User.phone,
        role: req.v2User.role,
      },
      patient_profiles: profilesRes.rows,
      consent_records: consentsRes.rows,
      doctor_patient_links: linksRes.rows,
      prescriptions,
      medication_schedules: schedulesRes.rows,
      dose_logs: doseLogsRes.rows,
    });
  })
);

// DPDP Account Erasure (anonymizes PII & revokes tokens/links while retaining audit logs)
router.post(
  '/erase',
  validate(eraseAccountSchema),
  asyncHandler(async (req, res) => {
    const userId = req.v2User.user_id;
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      await client.query(
        `UPDATE users
            SET full_name = 'Erased User',
                email = $1,
                phone = NULL,
                fcm_token = NULL,
                mfa_enabled = FALSE,
                mfa_secret_encrypted = NULL,
                mfa_backup_codes_hash = '[]'::jsonb,
                status = 'DELETED',
                deleted_at = NOW(),
                token_version = token_version + 1,
                updated_at = NOW()
          WHERE user_id = $2`,
        [`deleted_${userId}_${Date.now()}@erased.local`, userId]
      );

      await client.query(
        `UPDATE patient_profiles
            SET full_name = 'Erased Profile',
                phone = NULL,
                address = NULL,
                caregiver_contact = NULL,
                abdm_abha_address = NULL,
                updated_at = NOW()
          WHERE owner_user_id = $1`,
        [userId]
      );

      await client.query(
        `UPDATE doctor_patient_links
            SET status = 'REVOKED',
                revoked_at = NOW()
          WHERE patient_profile_id IN (
            SELECT id FROM patient_profiles WHERE owner_user_id = $1
          )
            AND status <> 'REVOKED'`,
        [userId]
      );

      await client.query(
        `UPDATE consent_records
            SET granted = FALSE,
                revoked_at = NOW()
          WHERE user_id = $1 AND granted = TRUE AND revoked_at IS NULL`,
        [userId]
      );

      await recordAuditEvent(client, {
        actorUserId: userId,
        actorRole: 'PATIENT',
        action: 'ACCOUNT_ERASED',
        targetType: 'USER',
        targetId: userId,
        metadata: { reasonProvided: Boolean(req.body.reason) },
      });

      await client.query('COMMIT');
      return res.json({
        erased: true,
        message: 'Personal data erased and active sessions/links revoked. Mandatory audit logs retained per DPDP rules.',
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// DPDP Grievance submission & status check (due_at <= 90 days)
router.post(
  '/grievances',
  validate(createGrievanceSchema),
  asyncHandler(async (req, res) => {
    const { category, description } = req.body;
    const gRes = await pool.query(
      `INSERT INTO grievance_tickets (user_id, category, description, status, due_at)
       VALUES ($1, $2, $3, 'OPEN', NOW() + INTERVAL '90 days')
       RETURNING *`,
      [req.v2User.user_id, category, description]
    );

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'PATIENT',
      action: 'GRIEVANCE_SUBMITTED',
      targetType: 'GRIEVANCE_TICKET',
      targetId: gRes.rows[0].id,
      metadata: { category },
    });

    return res.status(201).json({ grievance: gRes.rows[0] });
  })
);

router.get(
  '/grievances',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT id, category, description, status, resolution_note, created_at, due_at, resolved_at
         FROM grievance_tickets
        WHERE user_id = $1
        ORDER BY created_at DESC`,
      [req.v2User.user_id]
    );
    return res.json({ grievances: result.rows });
  })
);

module.exports = router;
