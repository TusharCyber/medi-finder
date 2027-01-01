const crypto = require('crypto');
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

const NOTICE_VERSION = 'dpdp-v1.0';
const ALL_PURPOSES = [
  'MEDICATION_ALARMS',
  'DOCTOR_SHARE',
  'CAREGIVER_ALERTS',
  'CLOUD_BACKUP',
  'OCR_PARSE',
  'TELECONSULT',
  'GUARDIAN',
];

const CONSENT_NOTICES = {
  en: {
    notice_version: NOTICE_VERSION,
    grievance_contact: 'medifindsupport@gmail.com',
    withdrawal_method:
      'You may withdraw any consent anytime in Privacy & Consents with one tap, with immediate effect.',
    purposes: {
      MEDICATION_ALARMS: {
        title: 'Medication Alarms & Adherence Reminders',
        data_collected: 'Medicine names, dosage schedule times, and taken/snoozed/skipped dose timestamps.',
        purpose_detail: 'Schedules reliable local pill alarms and tracks your personal 7/30-day adherence.',
      },
      DOCTOR_SHARE: {
        title: 'Share Prescriptions & Adherence With Doctor',
        data_collected: 'Claimed prescriptions and 7/30-day dose adherence counts linked to your prescribing doctor.',
        purpose_detail: 'Lets your verified doctor monitor medication adherence. Withdrawing stops sharing immediately.',
      },
      CAREGIVER_ALERTS: {
        title: 'Caregiver Read-Only Missed-Dose Alerts',
        data_collected: 'Caregiver contact details and read-only missed-dose escalation status.',
        purpose_detail: 'Notifies your designated family caregiver only while CAREGIVER_ALERTS consent is active.',
      },
    },
  },
  ta: {
    notice_version: NOTICE_VERSION,
    grievance_contact: 'medifindsupport@gmail.com',
    withdrawal_method:
      'தனியுரிமை & ஒப்புதல் பக்கத்தில் எப்போது வேண்டுமானாலும் ஒரு தட்டலில் ஒப்புதலை திரும்பப் பெறலாம்.',
    purposes: {
      MEDICATION_ALARMS: {
        title: 'மருந்து நினைவூட்டல் அலாரங்கள்',
        data_collected: 'மருந்து பெயர்கள், வேளை நேரங்கள் மற்றும் மருந்து எடுத்த பதிவுகள்.',
        purpose_detail: 'சரியான நேரத்தில் மருந்து நினைவூட்டல்கள் வழங்குவதற்காக மட்டுமே பயன்படுத்தப்படும்.',
      },
      DOCTOR_SHARE: {
        title: 'மருத்துவருடன் மருந்து சீட்டு & ஒழுங்கு பகிர்வு',
        data_collected: 'மருந்து சீட்டு விவரங்கள் மற்றும் 7/30 நாள் மருந்து எடுப்பு விகிதம்.',
        purpose_detail: 'உங்கள் மருத்துவர் சிகிச்சையை கண்காணிக்க உதவுகிறது. திரும்பப் பெற்றவுடன் பகிர்வு உடனடியாக நிறுத்தப்படும்.',
      },
      CAREGIVER_ALERTS: {
        title: 'பராமரிப்பாளர் எச்சரிக்கைகள்',
        data_collected: 'பராமரிப்பாளர் தொடர்பு மற்றும் தவறிய மருந்து அறிவிப்புகள்.',
        purpose_detail: 'உங்கள் அனுமதியுடன் மட்டுமே குடும்பப் பராமரிப்பாளருக்கு அறிவிப்பு செல்லும்.',
      },
    },
  },
  hi: {
    notice_version: NOTICE_VERSION,
    grievance_contact: 'medifindsupport@gmail.com',
    withdrawal_method:
      'आप प्राइवेसी और सहमति अनुभाग में किसी भी समय एक टैप से अपनी सहमति वापस ले सकते हैं।',
    purposes: {
      MEDICATION_ALARMS: {
        title: 'दवा अलार्म और रिमाइंडर',
        data_collected: 'दवाओं के नाम, खुराक का समय और ली गई/छोड़ी गई खुराक का विवरण।',
        purpose_detail: 'समय पर दवा अलार्म बजाने और व्यक्तिगत पालन ट्रैक करने के लिए उपयोग किया जाता है।',
      },
      DOCTOR_SHARE: {
        title: 'डॉक्टर के साथ प्रिस्क्रिप्शन और पालन साझा करना',
        data_collected: 'क्लेम किए गए प्रिस्क्रिप्शन और 7/30-दिन के खुराक पालन आंकड़े।',
        purpose_detail: 'आपके सत्यापित डॉक्टर को उपचार प्रगति देखने देता है। सहमति वापस लेते ही साझाकरण तुरंत बंद हो जाता है।',
      },
      CAREGIVER_ALERTS: {
        title: 'देखभालकर्ता (Caregiver) अलर्ट',
        data_collected: 'देखभालकर्ता संपर्क विवरण और छूटी हुई खुराक की सूचना।',
        purpose_detail: 'सक्रिय CAREGIVER_ALERTS सहमति होने पर ही परिवार के सदस्य को सूचित किया जाता है।',
      },
    },
  },
};

const qrInputSchema = z
  .object({
    qr_token_or_url: z.string().trim().min(8).max(1024),
  })
  .strict();

const claimQrSchema = z
  .object({
    qr_token_or_url: z.string().trim().min(8).max(1024),
    patient_profile_id: z.string().uuid().optional().nullable(),
    grant_doctor_share: z.boolean().optional().default(false),
    activate_alarms: z.boolean().optional().default(false),
    language: z.enum(['en', 'ta', 'hi']).optional().default('en'),
  })
  .strict();

const consentActionSchema = z
  .object({
    patient_profile_id: z.string().uuid().optional().nullable(),
    grantee_doctor_id: z.string().uuid().optional().nullable(),
    channel: z.string().trim().max(40).optional().default('MOBILE_APP'),
    language: z.enum(['en', 'ta', 'hi']).optional().default('en'),
  })
  .strict();

const purposeParamSchema = z.object({
  purpose: z.enum(ALL_PURPOSES),
});

const idParamSchema = z.object({ id: z.string().uuid() });

const adherenceLogSchema = z
  .object({
    schedule_id: z.string().uuid().optional().nullable(),
    prescription_item_id: z.string().uuid().optional().nullable(),
    action: z.enum(['TAKEN', 'SNOOZED', 'SKIPPED']),
    scheduled_at: z.string().datetime().optional(),
    client_event_id: z.string().trim().min(4).max(120).optional().nullable(),
    skip_reason: z.string().trim().max(300).optional().nullable(),
  })
  .strict()
  .refine((d) => Boolean(d.schedule_id) || Boolean(d.prescription_item_id), {
    message: 'Either schedule_id or prescription_item_id is required',
  });

const adherenceSyncBatchSchema = z
  .object({
    events: z
      .array(
        z
          .object({
            client_event_uuid: z.string().trim().min(6).max(120),
            schedule_id: z.string().uuid().optional().nullable(),
            prescription_item_id: z.string().uuid().optional().nullable(),
            action: z.enum(['TAKEN', 'SNOOZED', 'SKIPPED']),
            scheduled_at: z.string().datetime(),
            acted_at: z.string().datetime().optional(),
            skip_reason: z.string().trim().max(300).optional().nullable(),
          })
          .strict()
          .refine((d) => Boolean(d.schedule_id) || Boolean(d.prescription_item_id), {
            message: 'Each event requires schedule_id or prescription_item_id',
          })
      )
      .min(1)
      .max(200),
  })
  .strict();

const caregiverInviteSchema = z
  .object({
    caregiver_contact: safeString(3, 255),
    caregiver_name: safeString(2, 150).optional().nullable(),
    patient_profile_id: z.string().uuid().optional().nullable(),
  })
  .strict();

const erasureRequestSchema = z
  .object({
    confirm_phrase: z.literal('DELETE MY ACCOUNT'),
    reason: z.string().trim().max(500).optional().nullable(),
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

function extractOpaqueToken(tokenOrUrl) {
  const raw = String(tokenOrUrl || '').trim();
  const match = raw.match(/\/rx\/claim\/([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  return raw;
}

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

async function resolvePatientSelfProfileId(client, userId, requestedProfileId) {
  if (requestedProfileId) {
    const pChk = await client.query(
      'SELECT id FROM patient_profiles WHERE id = $1 AND owner_user_id = $2 LIMIT 1',
      [requestedProfileId, userId]
    );
    if (pChk.rowCount === 0) {
      throw new AppError(404, 'Patient profile not found', 'PROFILE_NOT_FOUND');
    }
    return requestedProfileId;
  }

  const selfChk = await client.query(
    `SELECT id FROM patient_profiles
      WHERE owner_user_id = $1
      ORDER BY (relationship = 'SELF') DESC, created_at ASC
      LIMIT 1`,
    [userId]
  );
  if (selfChk.rowCount > 0) return selfChk.rows[0].id;

  const uRes = await client.query(
    'SELECT full_name, phone FROM users WHERE user_id = $1 LIMIT 1',
    [userId]
  );
  const userRow = uRes.rows[0];
  const ins = await client.query(
    `INSERT INTO patient_profiles (owner_user_id, patient_code, relationship, full_name, phone)
     VALUES ($1, $2, 'SELF', $3, $4)
     RETURNING id`,
    [
      userId,
      `MFR-PAT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userRow?.full_name || 'MediFind Patient',
      userRow?.phone || null,
    ]
  );
  return ins.rows[0].id;
}

async function resolveScheduleIdForEvent({ client, userId, scheduleId, prescriptionItemId }) {
  if (scheduleId) {
    const sChk = await client.query(
      `SELECT s.id
         FROM v2_medication_schedules s
         JOIN patient_profiles p ON p.id = s.patient_profile_id
        WHERE s.id = $1 AND p.owner_user_id = $2
        LIMIT 1`,
      [scheduleId, userId]
    );
    if (sChk.rowCount === 0) {
      throw new AppError(404, 'Medication schedule not found', 'NOT_FOUND');
    }
    return scheduleId;
  }

  const profileId = await resolvePatientSelfProfileId(client, userId, null);
  const itRes = await client.query(
    'SELECT * FROM prescription_items WHERE id = $1 LIMIT 1',
    [prescriptionItemId]
  );
  if (itRes.rowCount === 0) {
    throw new AppError(404, 'Prescription item not found', 'NOT_FOUND');
  }
  const it = itRes.rows[0];
  const existingSched = await client.query(
    `SELECT id FROM v2_medication_schedules
      WHERE patient_profile_id = $1 AND prescription_item_id = $2
      LIMIT 1`,
    [profileId, it.id]
  );
  if (existingSched.rowCount > 0) {
    return existingSched.rows[0].id;
  }
  const insSched = await client.query(
    `INSERT INTO v2_medication_schedules (
       patient_profile_id, prescription_item_id, medicine_name, strength,
       dosage_instructions, meal_relation, alarm_times_json,
       confirmed_by_patient, is_active
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, TRUE, TRUE)
     RETURNING id`,
    [
      profileId,
      it.id,
      it.generic_name_upper || it.generic_name,
      it.strength,
      it.dose_instruction || it.dose_amount,
      it.meal_timing || it.meal_relation || 'ANYTIME',
      JSON.stringify(it.times_suggested || ['08:00']),
    ]
  );
  return insSched.rows[0].id;
}

// =====================================================================
// Public/Patient Localized DPDP Consent Notices
// =====================================================================

router.get('/consent/notices', (req, res) => {
  const rawLang = String(req.query.lang || 'en').trim().toLowerCase();
  const lang = rawLang === 'ta' || rawLang === 'hi' ? rawLang : 'en';
  return res.json({ lang, ...CONSENT_NOTICES[lang] });
});

router.use(requirePatientAuth);

// =====================================================================
// DPDP Consents, Erasure & Grievances (/api/v1/patient/*)
// =====================================================================

router.get(
  '/consents',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT id, user_id, patient_profile_id, purpose, grantee_doctor_id,
              granted, notice_version, channel, language, granted_at, revoked_at
         FROM consent_records
        WHERE user_id = $1
        ORDER BY granted_at DESC`,
      [req.v2User.user_id]
    );

    const activePurposes = Array.from(
      new Set(
        result.rows
          .filter((r) => r.granted === true && r.revoked_at === null)
          .map((r) => r.purpose)
      )
    );

    return res.json({
      notice_version: NOTICE_VERSION,
      active_purposes: activePurposes,
      consents: result.rows,
    });
  })
);

router.post(
  '/consents/:purpose/grant',
  validate(purposeParamSchema, 'params'),
  validate(consentActionSchema),
  asyncHandler(async (req, res) => {
    const { purpose } = req.params;
    const { patient_profile_id, grantee_doctor_id, channel, language } = req.body;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const profileId = await resolvePatientSelfProfileId(
        client,
        req.v2User.user_id,
        patient_profile_id || null
      );

      const ins = await client.query(
        `INSERT INTO consent_records (
           user_id, patient_profile_id, purpose, grantee_doctor_id,
           granted, notice_version, channel, language
         )
         VALUES ($1, $2, $3, $4, TRUE, $5, $6, $7)
         RETURNING *`,
        [
          req.v2User.user_id,
          profileId,
          purpose,
          grantee_doctor_id || null,
          NOTICE_VERSION,
          channel,
          language,
        ]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'PATIENT',
        action: 'CONSENT_GRANTED',
        targetType: 'CONSENT_RECORD',
        targetId: ins.rows[0].id,
        metadata: { purpose, patientProfileId: profileId, channel, language },
      });

      await client.query('COMMIT');
      return res.status(201).json({ consent: ins.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/consents/:purpose/withdraw',
  validate(purposeParamSchema, 'params'),
  validate(consentActionSchema),
  asyncHandler(async (req, res) => {
    const { purpose } = req.params;
    const { patient_profile_id, grantee_doctor_id, channel, language } = req.body;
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

      const activeRes = await client.query(
        `SELECT * FROM consent_records WHERE ${where} FOR UPDATE`,
        params
      );

      const revokedIds = [];
      for (const c of activeRes.rows) {
        await client.query(
          'UPDATE consent_records SET granted = FALSE, revoked_at = NOW() WHERE id = $1',
          [c.id]
        );
        revokedIds.push(c.id);

        await recordAuditEvent(client, {
          actorUserId: req.v2User.user_id,
          actorRole: 'PATIENT',
          action: 'CONSENT_WITHDRAWN',
          targetType: 'CONSENT_RECORD',
          targetId: c.id,
          metadata: { purpose, channel, language, patientProfileId: c.patient_profile_id },
        });
      }

      if (purpose === 'DOCTOR_SHARE') {
        await client.query(
          `UPDATE doctor_patient_links
              SET status = 'REVOKED',
                  revoked_at = NOW()
            WHERE patient_profile_id IN (
              SELECT id FROM patient_profiles WHERE owner_user_id = $1
            )
              AND status <> 'REVOKED'`,
          [req.v2User.user_id]
        );
      } else if (purpose === 'CAREGIVER_ALERTS') {
        await client.query(
          `UPDATE v2_caregiver_links
              SET status = 'REVOKED',
                  revoked_at = NOW()
            WHERE patient_user_id = $1
              AND status <> 'REVOKED'`,
          [req.v2User.user_id]
        );
      }

      await client.query('COMMIT');
      return res.json({ withdrawn: true, purpose, revoked_consent_ids: revokedIds });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/account/erasure-request',
  validate(erasureRequestSchema),
  asyncHandler(async (req, res) => {
    const userId = req.v2User.user_id;
    const retainedCategories = [
      {
        category: 'audit_logs',
        retention: 'Minimum 1 year (DPDP Rules 2025 Rule 8(3))',
      },
      {
        category: 'signed_prescriptions',
        retention: 'Statutory medical & Drugs Rules retention (de-identified where permitted)',
      },
    ];

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const erRes = await client.query(
        `INSERT INTO v2_patient_erasure_requests (
           user_id, reason, status, retained_categories_json, completed_at
         )
         VALUES ($1, $2, 'COMPLETED', $3::jsonb, NOW())
         RETURNING *`,
        [userId, req.body.reason || null, JSON.stringify(retainedCategories)]
      );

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
            SET status = 'REVOKED', revoked_at = NOW()
          WHERE patient_profile_id IN (
            SELECT id FROM patient_profiles WHERE owner_user_id = $1
          )
            AND status <> 'REVOKED'`,
        [userId]
      );

      await client.query(
        `UPDATE v2_caregiver_links
            SET status = 'REVOKED', revoked_at = NOW()
          WHERE patient_user_id = $1 AND status <> 'REVOKED'`,
        [userId]
      );

      await client.query(
        `UPDATE consent_records
            SET granted = FALSE, revoked_at = NOW()
          WHERE user_id = $1 AND granted = TRUE AND revoked_at IS NULL`,
        [userId]
      );

      await recordAuditEvent(client, {
        actorUserId: userId,
        actorRole: 'PATIENT',
        action: 'ACCOUNT_ERASED',
        targetType: 'USER',
        targetId: userId,
        metadata: { erasureRequestId: erRes.rows[0].id },
      });

      await client.query('COMMIT');
      return res.json({
        erased: true,
        erasure_request: erRes.rows[0],
        retained_legal_records: retainedCategories,
        timeline: 'Non-statutory personal data erased immediately; active tokens and sharing links revoked.',
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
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

router.post(
  '/grievances',
  validate(createGrievanceSchema),
  asyncHandler(async (req, res) => {
    const gRes = await pool.query(
      `INSERT INTO grievance_tickets (user_id, category, description, status, due_at)
       VALUES ($1, $2, $3, 'OPEN', NOW() + INTERVAL '90 days')
       RETURNING *`,
      [req.v2User.user_id, req.body.category, req.body.description]
    );

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'PATIENT',
      action: 'GRIEVANCE_SUBMITTED',
      targetType: 'GRIEVANCE_TICKET',
      targetId: gRes.rows[0].id,
      metadata: { category: req.body.category },
    });

    return res.status(201).json({ grievance: gRes.rows[0] });
  })
);

// =====================================================================
// QR Preview, Idempotent QR Claim & Patient Prescription Archive
// =====================================================================

router.post(
  '/rx/preview-qr',
  validate(qrInputSchema),
  asyncHandler(async (req, res) => {
    const opaqueToken = extractOpaqueToken(req.body.qr_token_or_url);
    const tokenHash = sha256Hex(opaqueToken);

    const tokRes = await pool.query(
      `SELECT t.expires_at, t.revoked_at, t.claimed_by_patient_user_id,
              p.id AS rx_id, p.rx_number, p.status AS rx_status, p.signed_at, p.language,
              d.full_name AS doctor_name, d.qualification AS doctor_qualification,
              d.department AS doctor_department,
              h.name AS hospital_name, h.hospital_code,
              (SELECT COUNT(*)::int FROM prescription_items pi WHERE pi.prescription_id = p.id) AS medicine_count
         FROM prescription_qr_tokens t
         JOIN prescriptions p ON p.id = t.prescription_id
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
         LEFT JOIN hospitals h ON h.id = p.hospital_id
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
    if (row.rx_status !== 'SIGNED') {
      throw new AppError(409, `Prescription status is ${row.rx_status}`, 'RX_NOT_ACTIVE');
    }
    if (
      row.claimed_by_patient_user_id &&
      row.claimed_by_patient_user_id !== req.v2User.user_id
    ) {
      throw new AppError(409, 'This prescription QR has already been claimed by another patient.', 'QR_ALREADY_CLAIMED');
    }

    return res.json({
      preview: {
        rx_number: row.rx_number,
        hospital_name: row.hospital_name,
        hospital_code: row.hospital_code,
        doctor_name: row.doctor_name,
        doctor_qualification: row.doctor_qualification,
        doctor_department: row.doctor_department,
        signed_at: row.signed_at,
        medicine_count: row.medicine_count,
        language: row.language,
        already_claimed_by_you: row.claimed_by_patient_user_id === req.v2User.user_id,
      },
    });
  })
);

router.post(
  '/rx/claim-qr',
  validate(claimQrSchema),
  asyncHandler(async (req, res) => {
    const opaqueToken = extractOpaqueToken(req.body.qr_token_or_url);
    const tokenHash = sha256Hex(opaqueToken);
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const tokRes = await client.query(
        `SELECT t.*, p.id AS rx_id, p.rx_number, p.doctor_id, p.hospital_id,
                p.status AS rx_status, p.language, p.signed_at, p.valid_until,
                d.full_name AS doctor_name
           FROM prescription_qr_tokens t
           JOIN prescriptions p ON p.id = t.prescription_id
           LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
          WHERE t.token_hash = $1
          LIMIT 1
          FOR UPDATE OF t`,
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
      if (row.rx_status !== 'SIGNED') {
        throw new AppError(409, `Prescription status is ${row.rx_status}`, 'RX_NOT_ACTIVE');
      }

      if (
        row.claimed_by_patient_user_id !== null &&
        row.claimed_by_patient_user_id !== req.v2User.user_id
      ) {
        throw new AppError(
          409,
          'This prescription QR has already been claimed by another patient.',
          'QR_ALREADY_CLAIMED'
        );
      }

      const alreadyClaimedBySamePatient =
        row.claimed_by_patient_user_id === req.v2User.user_id;

      const profileId = await resolvePatientSelfProfileId(
        client,
        req.v2User.user_id,
        req.body.patient_profile_id || null
      );

      // Enforce DOCTOR_SHARE consent before claiming / linking adherence
      const consentChk = await client.query(
        `SELECT id FROM consent_records
          WHERE user_id = $1
            AND patient_profile_id = $2
            AND purpose = 'DOCTOR_SHARE'
            AND granted = TRUE
            AND revoked_at IS NULL
            AND (grantee_doctor_id IS NULL OR grantee_doctor_id = $3)
          LIMIT 1`,
        [req.v2User.user_id, profileId, row.doctor_id]
      );

      if (consentChk.rowCount === 0) {
        if (req.body.grant_doctor_share) {
          await client.query(
            `INSERT INTO consent_records (
               user_id, patient_profile_id, purpose, grantee_doctor_id, granted, notice_version, channel, language
             )
             VALUES ($1, $2, 'DOCTOR_SHARE', $3, TRUE, $4, 'MOBILE_APP', $5)`,
            [req.v2User.user_id, profileId, row.doctor_id, NOTICE_VERSION, req.body.language]
          );
        } else {
          throw new AppError(
            403,
            'DOCTOR_SHARE consent is required before linking this prescription.',
            'CONSENT_REQUIRED'
          );
        }
      }

      if (row.doctor_id) {
        await client.query(
          `INSERT INTO doctor_patient_links (doctor_id, patient_profile_id, status, paired_at)
           VALUES ($1, $2, 'ACTIVE', NOW())
           ON CONFLICT (doctor_id, patient_profile_id) DO UPDATE
             SET status = 'ACTIVE',
                 paired_at = COALESCE(doctor_patient_links.paired_at, NOW()),
                 revoked_at = NULL`,
          [row.doctor_id, profileId]
        );
      }

      if (!alreadyClaimedBySamePatient) {
        await client.query(
          `UPDATE prescription_qr_tokens
              SET claimed_by_patient_user_id = $1,
                  claimed_at = COALESCE(claimed_at, NOW())
            WHERE id = $2`,
          [req.v2User.user_id, row.id]
        );
      }

      const itemsRes = await client.query(
        'SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC',
        [row.rx_id]
      );

      const schedules = [];
      for (const it of itemsRes.rows) {
        const existingSched = await client.query(
          `SELECT * FROM v2_medication_schedules
            WHERE patient_profile_id = $1 AND prescription_item_id = $2
            LIMIT 1`,
          [profileId, it.id]
        );
        if (existingSched.rowCount > 0) {
          schedules.push(existingSched.rows[0]);
        } else {
          const confirmed = Boolean(req.body.activate_alarms);
          const schedIns = await client.query(
            `INSERT INTO v2_medication_schedules (
               patient_profile_id, prescription_item_id, medicine_name, strength,
               dosage_instructions, meal_relation, alarm_times_json,
               confirmed_by_patient, is_active
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $8)
             RETURNING *`,
            [
              profileId,
              it.id,
              it.generic_name_upper || it.generic_name,
              it.strength,
              it.dose_instruction || it.dose_amount,
              it.meal_timing || it.meal_relation || 'ANYTIME',
              JSON.stringify(it.times_suggested || ['08:00']),
              confirmed,
            ]
          );
          schedules.push(schedIns.rows[0]);
        }
      }

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'PATIENT',
        action: alreadyClaimedBySamePatient ? 'PATIENT_QR_RX_RECLAIMED' : 'PATIENT_QR_RX_CLAIMED',
        targetType: 'PRESCRIPTION',
        targetId: row.rx_id,
        metadata: { tokenPrefix: row.token_prefix, patientProfileId: profileId },
      });

      await client.query('COMMIT');
      return res.json({
        claimed: true,
        already_claimed_by_you: alreadyClaimedBySamePatient,
        doctor_share_active: true,
        prescription: {
          id: row.rx_id,
          rx_number: row.rx_number,
          doctor_id: row.doctor_id,
          doctor_name: row.doctor_name,
          language: row.language,
          signed_at: row.signed_at,
          valid_until: row.valid_until,
        },
        items: itemsRes.rows,
        schedules,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.get(
  '/rx',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT DISTINCT p.id, p.rx_number, p.consultation_mode, p.language,
              p.allow_repeats, p.max_repeats, p.status, p.signed_at, p.valid_until,
              p.pdf_object_key, d.full_name AS doctor_name, d.qualification AS doctor_qualification,
              h.name AS hospital_name
         FROM prescriptions p
         LEFT JOIN prescription_qr_tokens t ON t.prescription_id = p.id
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
         LEFT JOIN hospitals h ON h.id = p.hospital_id
         LEFT JOIN patient_profiles pp ON pp.id = p.patient_profile_id
        WHERE t.claimed_by_patient_user_id = $1
           OR p.patient_user_id = $1
           OR pp.owner_user_id = $1
        ORDER BY p.signed_at DESC NULLS LAST`,
      [req.v2User.user_id]
    );

    const storage = getStorageAdapter();
    const prescriptions = result.rows.map((rx) => {
      const copy = { ...rx };
      if (rx.pdf_object_key) {
        copy.pdf_download = storage.getSignedDownloadUrl({
          objectKey: rx.pdf_object_key,
          actorUserId: req.v2User.user_id,
          actorRole: 'PATIENT',
          fileName: `${rx.rx_number || rx.id}.pdf`,
          mimeType: 'application/pdf',
        });
      }
      delete copy.pdf_object_key;
      return copy;
    });

    return res.json({ prescriptions });
  })
);

router.get(
  '/rx/:id',
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const rxRes = await pool.query(
      `SELECT p.*, d.full_name AS doctor_name, d.qualification AS doctor_qualification,
              h.name AS hospital_name
         FROM prescriptions p
         LEFT JOIN prescription_qr_tokens t ON t.prescription_id = p.id
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
         LEFT JOIN hospitals h ON h.id = p.hospital_id
         LEFT JOIN patient_profiles pp ON pp.id = p.patient_profile_id
        WHERE p.id = $1
          AND (t.claimed_by_patient_user_id = $2 OR p.patient_user_id = $2 OR pp.owner_user_id = $2)
        LIMIT 1`,
      [req.params.id, req.v2User.user_id]
    );
    if (rxRes.rowCount === 0) {
      throw new AppError(404, 'Claimed prescription not found', 'NOT_FOUND');
    }
    const rx = { ...rxRes.rows[0] };
    const itemsRes = await pool.query(
      'SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC',
      [rx.id]
    );
    let pdfDownload = null;
    if (rx.pdf_object_key) {
      pdfDownload = getStorageAdapter().getSignedDownloadUrl({
        objectKey: rx.pdf_object_key,
        actorUserId: req.v2User.user_id,
        actorRole: 'PATIENT',
        fileName: `${rx.rx_number || rx.id}.pdf`,
        mimeType: 'application/pdf',
      });
    }
    delete rx.pdf_object_key;
    delete rx.source_file_object_key;

    return res.json({
      prescription: rx,
      items: itemsRes.rows,
      pdf_download: pdfDownload,
    });
  })
);

// =====================================================================
// Caregivers Scoped Strictly to CAREGIVER_ALERTS Consent
// =====================================================================

router.get(
  '/caregivers',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT id, caregiver_contact, caregiver_name, status, created_at, revoked_at
         FROM v2_caregiver_links
        WHERE patient_user_id = $1
        ORDER BY created_at DESC`,
      [req.v2User.user_id]
    );
    return res.json({ caregivers: result.rows });
  })
);

router.post(
  '/caregivers/invite',
  validate(caregiverInviteSchema),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const consentChk = await client.query(
        `SELECT id FROM consent_records
          WHERE user_id = $1
            AND purpose = 'CAREGIVER_ALERTS'
            AND granted = TRUE
            AND revoked_at IS NULL
          LIMIT 1`,
        [req.v2User.user_id]
      );
      if (consentChk.rowCount === 0) {
        throw new AppError(
          403,
          'CAREGIVER_ALERTS consent is required before inviting a caregiver.',
          'CONSENT_REQUIRED'
        );
      }

      const profileId = await resolvePatientSelfProfileId(
        client,
        req.v2User.user_id,
        req.body.patient_profile_id || null
      );

      const matchedCg = await client.query(
        `SELECT user_id FROM users
          WHERE role = 'CAREGIVER'
            AND (LOWER(email) = LOWER($1) OR phone = $1)
          LIMIT 1`,
        [req.body.caregiver_contact.trim()]
      );

      const ins = await client.query(
        `INSERT INTO v2_caregiver_links (
           patient_user_id, patient_profile_id, caregiver_contact, caregiver_name,
           caregiver_user_id, status, consent_id
         )
         VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6)
         RETURNING *`,
        [
          req.v2User.user_id,
          profileId,
          req.body.caregiver_contact.trim(),
          req.body.caregiver_name || null,
          matchedCg.rows[0]?.user_id || null,
          consentChk.rows[0].id,
        ]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'PATIENT',
        action: 'CAREGIVER_INVITED',
        targetType: 'V2_CAREGIVER_LINK',
        targetId: ins.rows[0].id,
      });

      await client.query('COMMIT');
      return res.status(201).json({ caregiver: ins.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/caregivers/:id/revoke',
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const upd = await pool.query(
      `UPDATE v2_caregiver_links
          SET status = 'REVOKED',
              revoked_at = NOW()
        WHERE id = $1 AND patient_user_id = $2
        RETURNING *`,
      [req.params.id, req.v2User.user_id]
    );
    if (upd.rowCount === 0) {
      throw new AppError(404, 'Caregiver link not found', 'NOT_FOUND');
    }

    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'PATIENT',
      action: 'CAREGIVER_REVOKED',
      targetType: 'V2_CAREGIVER_LINK',
      targetId: req.params.id,
    });

    return res.json({ revoked: true, caregiver: upd.rows[0] });
  })
);

// =====================================================================
// Adherence Summary & Idempotent Offline Batch Sync
// =====================================================================

router.get(
  '/adherence/summary',
  asyncHandler(async (req, res) => {
    const days = Number(req.query.days) === 7 ? 7 : 30;
    const statsRes = await pool.query(
      `SELECT
         COUNT(dl.id)::int AS total_events,
         COUNT(*) FILTER (WHERE dl.action = 'TAKEN')::int AS taken_events,
         COUNT(*) FILTER (WHERE dl.action = 'SNOOZED')::int AS snoozed_events,
         COUNT(*) FILTER (WHERE dl.action = 'SKIPPED')::int AS skipped_events,
         COUNT(*) FILTER (WHERE dl.action = 'MISSED')::int AS missed_events
       FROM v2_dose_logs dl
       JOIN v2_medication_schedules s ON s.id = dl.schedule_id
       JOIN patient_profiles p ON p.id = s.patient_profile_id
      WHERE p.owner_user_id = $1
        AND dl.scheduled_at >= NOW() - make_interval(days => $2)`,
      [req.v2User.user_id, days]
    );
    const stats = statsRes.rows[0];
    const adherencePercent =
      stats.total_events > 0
        ? Math.round((stats.taken_events / stats.total_events) * 100)
        : 100;

    return res.json({
      days,
      adherence_percent: adherencePercent,
      ...stats,
    });
  })
);

router.post(
  '/adherence/log',
  validate(adherenceLogSchema),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const scheduleId = await resolveScheduleIdForEvent({
        client,
        userId: req.v2User.user_id,
        scheduleId: req.body.schedule_id || null,
        prescriptionItemId: req.body.prescription_item_id || null,
      });

      const clientEventId = req.body.client_event_id || crypto.randomUUID();
      const scheduledAt = req.body.scheduled_at || new Date().toISOString();

      const logRes = await client.query(
        `INSERT INTO v2_dose_logs (
           schedule_id, client_event_id, client_event_uuid, scheduled_at, action, skip_reason
         )
         VALUES ($1, $2, $2, $3, $4, $5)
         ON CONFLICT (schedule_id, client_event_id) DO UPDATE
           SET action = EXCLUDED.action,
               acted_at = NOW()
         RETURNING *`,
        [
          scheduleId,
          clientEventId,
          scheduledAt,
          req.body.action,
          req.body.skip_reason || null,
        ]
      );

      await client.query('COMMIT');
      return res.status(201).json({ dose_log: logRes.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/adherence/sync',
  validate(adherenceSyncBatchSchema),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    let syncedCount = 0;
    let deduplicatedCount = 0;
    const results = [];

    try {
      await client.query('BEGIN');

      for (const ev of req.body.events) {
        const dupChk = await client.query(
          'SELECT id, schedule_id, action FROM v2_dose_logs WHERE client_event_uuid = $1 LIMIT 1',
          [ev.client_event_uuid]
        );
        if (dupChk.rowCount > 0) {
          deduplicatedCount += 1;
          results.push({
            client_event_uuid: ev.client_event_uuid,
            status: 'DEDUPLICATED',
            dose_log_id: dupChk.rows[0].id,
          });
          continue;
        }

        const scheduleId = await resolveScheduleIdForEvent({
          client,
          userId: req.v2User.user_id,
          scheduleId: ev.schedule_id || null,
          prescriptionItemId: ev.prescription_item_id || null,
        });

        const ins = await client.query(
          `INSERT INTO v2_dose_logs (
             schedule_id, client_event_id, client_event_uuid, scheduled_at, action, acted_at, skip_reason
           )
           VALUES ($1, $2, $2, $3, $4, COALESCE($5::timestamptz, NOW()), $6)
           ON CONFLICT (schedule_id, client_event_id) DO NOTHING
           RETURNING id`,
          [
            scheduleId,
            ev.client_event_uuid,
            ev.scheduled_at,
            ev.action,
            ev.acted_at || null,
            ev.skip_reason || null,
          ]
        );
        if (ins.rowCount > 0) {
          syncedCount += 1;
          results.push({
            client_event_uuid: ev.client_event_uuid,
            status: 'SYNCED',
            dose_log_id: ins.rows[0].id,
          });
        } else {
          deduplicatedCount += 1;
          results.push({
            client_event_uuid: ev.client_event_uuid,
            status: 'DEDUPLICATED',
          });
        }
      }

      await client.query('COMMIT');
      return res.json({
        synced_count: syncedCount,
        deduplicated_count: deduplicatedCount,
        results,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
