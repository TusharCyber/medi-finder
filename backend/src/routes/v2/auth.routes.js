const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcrypt');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../../config/env');
const { getRoleSpec, listLeanRolesCatalog } = require('../../config/hospitalRoles');
const pool = require('../../db/pool');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');
const { safeString, strongPasswordSchema } = require('../../utils/sanitize');
const { recordAuditEvent } = require('../../services/auditLog.service');
const {
  signRoleAccessToken,
  signMfaChallengeToken,
  verifyChallengeToken,
  verifyRoleAccessToken,
  signApplicationStatusToken,
  verifyApplicationStatusToken,
} = require('../../services/v2Auth.service');
const {
  STAGE_ORDER,
  createInitialStageProgress,
} = require('../../services/doctorVerificationAgent');
const {
  enqueueVerificationJob,
} = require('../../services/verificationWorker');
const {
  generateMfaEnrollment,
  verifyMfaAndConsumeBackup,
} = require('../../services/mfa.service');
const {
  extractBearerToken,
  requirePatientAuth,
  requireDoctorAuth,
  requireDoctorStatusAuth,
  requireAdminAuth,
} = require('../../middleware/v2Auth');
const { validate } = require('../../middleware/validate');
const { getStorageAdapter } = require('../../services/storage');
const { validateUpload } = require('../../services/storage/StorageAdapter');

const router = express.Router();

const authV2Limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: () => env.nodeEnv === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many authentication attempts. Please try again later.',
    },
  },
});

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9\-\s]{7,20}$/, 'Invalid phone number format');

const patientRegisterSchema = z
  .object({
    full_name: safeString(2, 150),
    email: z.string().trim().email().max(255).optional().or(z.literal('')),
    phone: phoneSchema.optional().or(z.literal('')),
    password: strongPasswordSchema,
    age: z.coerce.number().int().min(0).max(150).optional(),
    sex: z.enum(['M', 'F', 'OTHER', 'PREFER_NOT_TO_SAY']).optional(),
    guardian_consent_confirmed: z.boolean().optional(),
  })
  .strict()
  .refine((d) => Boolean(d.email) || Boolean(d.phone), {
    message: 'Either email or phone is required',
    path: ['email'],
  });

const roleLoginSchema = z
  .object({
    identifier: safeString(1, 255),
    password: z.string().min(1).max(128),
  })
  .strict();

const otpRequestSchema = z
  .object({
    phone: phoneSchema,
  })
  .strict();

const otpVerifySchema = z
  .object({
    phone: phoneSchema,
    otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be 6 digits'),
    full_name: safeString(2, 150).optional(),
  })
  .strict();

const docCertSchema = z
  .object({
    file_name: safeString(1, 180),
    mime_type: z.enum(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']),
    data_base64: z.string().min(8).max(8 * 1024 * 1024),
  })
  .strict();

const doctorRegisterSchema = z
  .object({
    full_name: safeString(2, 150),
    email: z.string().trim().email().max(255),
    phone: phoneSchema.optional().or(z.literal('')),
    password: strongPasswordSchema,
    role_code: safeString(2, 40).optional().default('DOCTOR'),
    clinical_subtype: safeString(2, 40).optional().default('PHYSICIAN'),
    designation_title: safeString(2, 150).optional().nullable(),
    department: safeString(2, 120).optional().nullable(),
    primary_qualification: safeString(2, 200).optional().nullable(),
    additional_qualifications: z.array(safeString(2, 150)).max(10).optional().default([]),
    qualification: safeString(2, 200).optional().nullable(),
    reg_number: safeString(3, 100).optional().nullable(),
    state_council: safeString(2, 150).optional().nullable(),
    hpr_id: safeString(3, 100).optional().nullable(),
    hospital_code: safeString(3, 40),
    invite_code: safeString(3, 100),
    hospital_staff_id_ref: safeString(2, 100).optional().nullable(),
    clinic_name: safeString(2, 200).optional(),
    clinic_address: safeString(4, 500).optional(),
    clinic_phone: phoneSchema.optional().nullable(),
    reg_certificate: docCertSchema.optional().nullable(),
    hospital_id_card: docCertSchema.optional().nullable(),
    specialty_cert: docCertSchema.optional().nullable(),
  })
  .strict();

const doctorResubmitSchema = z
  .object({
    role_code: safeString(2, 40).optional(),
    clinical_subtype: safeString(2, 40).optional(),
    designation_title: safeString(2, 150).optional().nullable(),
    department: safeString(2, 120).optional().nullable(),
    primary_qualification: safeString(2, 200).optional().nullable(),
    additional_qualifications: z.array(safeString(2, 150)).max(10).optional(),
    qualification: safeString(2, 200).optional(),
    reg_number: safeString(3, 100).optional().nullable(),
    state_council: safeString(2, 150).optional().nullable(),
    hospital_staff_id_ref: safeString(2, 100).optional().nullable(),
    invite_code: safeString(3, 100).optional(),
    reg_certificate: docCertSchema.optional().nullable(),
    hospital_id_card: docCertSchema.optional().nullable(),
    specialty_cert: docCertSchema.optional().nullable(),
  })
  .strict();

const mfaTokenOnlySchema = z
  .object({
    mfa_challenge_token: z.string().min(10).max(2048).optional(),
  })
  .strict();

const mfaVerifySchema = z
  .object({
    mfa_challenge_token: z.string().min(10).max(2048),
    code: z.string().trim().min(6).max(32),
  })
  .strict();

const forgotPasswordSchema = z
  .object({
    identifier: safeString(1, 255),
  })
  .strict();

const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(16).max(256),
    new_password: strongPasswordSchema,
  })
  .strict();

const mfaRecoveryRequestSchema = z
  .object({
    identifier: safeString(1, 255),
    password: z.string().min(1).max(128),
    reason: safeString(5, 1000),
  })
  .strict();

function makePatientCode(prefix = 'MFR-PAT') {
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

function decodeBase64File(dataBase64) {
  const cleaned = dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
  return Buffer.from(cleaned, 'base64');
}

function formatStagesArray(stageProgressJson) {
  const prog = stageProgressJson || createInitialStageProgress();
  return STAGE_ORDER.map((stageName) => ({
    stage: stageName,
    ...(prog[stageName] || { status: 'PENDING', started_at: null, completed_at: null, detail: null }),
  }));
}

function portalHintForRole(role) {
  switch (role) {
    case 'PATIENT':
      return 'PATIENT_APP';
    case 'PHARMACIST':
      return 'PHARMACY_PORTAL';
    case 'CAREGIVER':
      return 'CAREGIVER_PORTAL';
    case 'ADMIN':
      return 'ADMIN_CONSOLE';
    default:
      return 'MAIN_PORTAL';
  }
}

async function storeEncryptedCredentialDoc(docInput, category, storedKeys) {
  if (!docInput) return { objectKey: null, sha256: null };
  const buf = decodeBase64File(docInput.data_base64);
  const validated = validateUpload({
    buffer: buf,
    declaredMime: docInput.mime_type,
    purpose: 'doctor_certificate',
  });
  const objectKey = `doctor_certs/${crypto.randomUUID()}`;
  await getStorageAdapter().put({
    objectKey,
    buffer: buf,
    mimeType: validated.mimeType,
    fileName: docInput.file_name,
    metadata: { category },
  });
  storedKeys.push(objectKey);
  return { objectKey, sha256: validated.sha256 };
}

function recent24hAttempts(attemptsJson) {
  const arr = Array.isArray(attemptsJson) ? attemptsJson : [];
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return arr.filter((ts) => {
    const t = new Date(ts).getTime();
    return Number.isFinite(t) && t >= cutoff;
  });
}

async function buildVerificationStatusPayload(doctorProfileId) {
  const profRes = await pool.query(
    `SELECT d.*, h.hospital_code, h.name AS hospital_name, h.status AS hospital_status,
            ai.summary_reason AS ai_summary_reason, ai.checks_json AS ai_checks_json,
            ai.decision_source AS ai_decision_source, ai.decided_at AS ai_decided_at,
            ai.certificate_auth_status, ai.hospital_db_status, ai.registry_status,
            ai.merge_integrity_status, ai.processing_ms
       FROM doctor_profiles d
       LEFT JOIN hospitals h ON h.id = d.hospital_id
       LEFT JOIN ai_verification_decisions ai ON ai.id = d.ai_last_decision_id
      WHERE d.doctor_id = $1
      LIMIT 1`,
    [doctorProfileId]
  );
  if (profRes.rowCount === 0) {
    throw new AppError(404, 'Application not found', 'NOT_FOUND');
  }
  const row = profRes.rows[0];

  const jobRes = await pool.query(
    `SELECT * FROM ai_verification_jobs
      WHERE doctor_profile_id = $1
      ORDER BY created_at DESC
      LIMIT 1`,
    [doctorProfileId]
  );
  const job = jobRes.rows[0] || null;

  const queueRes = await pool.query(
    `SELECT status, COALESCE(cancellation_reason, denial_reason) AS reason
       FROM admin_review_queue
      WHERE doctor_profile_id = $1
      ORDER BY created_at DESC
      LIMIT 1`,
    [doctorProfileId]
  );
  const queueItem = queueRes.rows[0] || null;

  const userRes = await pool.query(
    'SELECT mfa_enabled FROM users WHERE user_id = $1 LIMIT 1',
    [row.user_id]
  );
  const mfaEnabled = userRes.rows[0]?.mfa_enabled === true;

  let nextStep = 'VERIFICATION_IN_PROGRESS';
  if (row.verification_status === 'APPROVED') {
    nextStep = mfaEnabled ? 'MFA_CHALLENGE' : 'MFA_SETUP_REQUIRED';
  } else if (['CANCELLED', 'DENIED', 'REJECTED'].includes(row.verification_status)) {
    nextStep = 'REQUEST_CANCELLED';
  } else if (row.verification_status === 'SUSPENDED') {
    nextStep = 'ACCESS_REVOKED_HOSPITAL_DIRECTORY';
  }

  const checks = Array.isArray(row.ai_checks_json) ? row.ai_checks_json : [];
  const failedCheckLabels = checks
    .filter((c) => c && c.status === 'FAIL')
    .map((c) => `${c.code}: ${c.detail}`);

  const recentAttempts = recent24hAttempts(row.attempts_window_json);
  const cooldownMs = row.resubmit_cooldown_until
    ? new Date(row.resubmit_cooldown_until).getTime()
    : 0;
  const canResubmit =
    ['CANCELLED', 'DENIED', 'REJECTED'].includes(row.verification_status) &&
    cooldownMs <= Date.now() &&
    recentAttempts.length < 3;

  return {
    application_ref: row.doctor_id,
    verification_status: row.verification_status,
    next_step: nextStep,
    doctor_login_id: row.verification_status === 'APPROVED' ? row.doctor_login_id : null,
    role_code: row.role_code,
    clinical_subtype: row.clinical_subtype,
    rx_authority: row.verification_status === 'APPROVED' ? row.rx_authority : 'NONE',
    portal_access_scope: row.verification_status === 'APPROVED' ? row.portal_access_scope : null,
    hospital_code: row.hospital_code,
    hospital_name: row.hospital_name,
    job_id: job?.id || null,
    job_status: job?.status || null,
    current_stage: job?.current_stage || null,
    stages: formatStagesArray(job?.stage_progress_json),
    estimated_seconds: 90,
    deadline_at: job?.deadline_at || null,
    summary_reason: row.ai_summary_reason || row.rejection_reason || null,
    cancellation_reason:
      ['CANCELLED', 'DENIED', 'REJECTED'].includes(row.verification_status)
        ? row.ai_summary_reason || row.rejection_reason || queueItem?.reason || null
        : null,
    failed_check_labels: failedCheckLabels,
    decision_source: row.ai_decision_source || null,
    decided_at: row.ai_decided_at || null,
    certificate_auth_status: row.certificate_auth_status || null,
    hospital_db_status: row.hospital_db_status || null,
    registry_status: row.registry_status || null,
    merge_integrity_status: row.merge_integrity_status || null,
    processing_ms: row.processing_ms ?? null,
    admin_review_status: queueItem?.status || null,
    can_resubmit: canResubmit,
    resubmit_cooldown_until: row.resubmit_cooldown_until || null,
    attempts_in_last_24h: recentAttempts.length,
    checks,
  };
}

// =====================================================================
// PATIENT AUTH (/api/v1/auth/patient/*)
// =====================================================================

router.post(
  '/patient/register',
  authV2Limiter,
  validate(patientRegisterSchema),
  asyncHandler(async (req, res) => {
    const {
      full_name,
      password,
      age,
      sex,
      guardian_consent_confirmed,
    } = req.body;
    const isMinor = typeof age === 'number' && age < 18;
    if (isMinor && guardian_consent_confirmed !== true) {
      throw new AppError(
        403,
        'Verifiable guardian consent confirmation is required for patients under 18.',
        'GUARDIAN_CONSENT_REQUIRED'
      );
    }

    const email = req.body.email ? req.body.email.toLowerCase() : null;
    const phone = req.body.phone ? req.body.phone.trim() : null;
    const passwordHash = await bcrypt.hash(password, env.bcryptRounds);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const uRes = await client.query(
        `INSERT INTO users (full_name, email, phone, password_hash, role, email_verified, status)
         VALUES ($1, $2, $3, $4, 'PATIENT', TRUE, 'ACTIVE')
         RETURNING user_id, full_name, email, phone, role, status, token_version, created_at`,
        [full_name, email, phone, passwordHash]
      );
      const user = uRes.rows[0];

      const pRes = await client.query(
        `INSERT INTO patient_profiles (
           owner_user_id, patient_code, relationship, full_name, age, sex, phone, is_minor
         )
         VALUES ($1, $2, 'SELF', $3, $4, $5, $6, $7)
         RETURNING *`,
        [user.user_id, makePatientCode('MFR-PAT'), full_name, age ?? null, sex ?? null, phone, isMinor]
      );
      const profile = pRes.rows[0];

      if (isMinor && guardian_consent_confirmed === true) {
        const gRes = await client.query(
          `INSERT INTO consent_records (
             user_id, patient_profile_id, purpose, granted, notice_version
           )
           VALUES ($1, $2, 'GUARDIAN', TRUE, 'dpdp-v1.0')
           RETURNING id`,
          [user.user_id, profile.id]
        );
        await client.query(
          'UPDATE patient_profiles SET guardian_consent_ref = $1 WHERE id = $2',
          [gRes.rows[0].id, profile.id]
        );
        profile.guardian_consent_ref = gRes.rows[0].id;
      }

      await recordAuditEvent(client, {
        actorUserId: user.user_id,
        actorRole: 'PATIENT',
        action: 'PATIENT_REGISTERED',
        targetType: 'USER',
        targetId: user.user_id,
        metadata: { isMinor },
      });

      await client.query('COMMIT');
      const token = signRoleAccessToken({ user, mfaVerified: false });
      return res.status(201).json({ token, user, profile });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/patient/login',
  authV2Limiter,
  validate(roleLoginSchema),
  asyncHandler(async (req, res) => {
    const identifier = req.body.identifier.trim();
    const { password } = req.body;

    const uRes = await pool.query(
      `SELECT user_id, full_name, email, phone, password_hash, role, status, deleted_at, token_version
         FROM users
        WHERE (LOWER(email) = LOWER($1) OR phone = $1)
          AND role = 'PATIENT'
        LIMIT 1`,
      [identifier]
    );

    if (uRes.rowCount === 0) {
      throw new AppError(401, 'Invalid patient credentials', 'INVALID_CREDENTIALS');
    }
    const user = uRes.rows[0];
    if (user.status !== 'ACTIVE' || user.deleted_at !== null) {
      throw new AppError(401, 'Account is inactive or deleted', 'ACCOUNT_INACTIVE');
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      await recordAuditEvent(pool, {
        actorUserId: user.user_id,
        actorRole: 'PATIENT',
        action: 'PATIENT_LOGIN_FAILED',
        targetType: 'USER',
        targetId: user.user_id,
      });
      throw new AppError(401, 'Invalid patient credentials', 'INVALID_CREDENTIALS');
    }

    await recordAuditEvent(pool, {
      actorUserId: user.user_id,
      actorRole: 'PATIENT',
      action: 'PATIENT_LOGIN_SUCCESS',
      targetType: 'USER',
      targetId: user.user_id,
    });

    const token = signRoleAccessToken({ user, mfaVerified: false });
    return res.json({
      token,
      user: {
        user_id: user.user_id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
    });
  })
);

router.post(
  '/patient/otp/request',
  authV2Limiter,
  validate(otpRequestSchema),
  asyncHandler(async (req, res) => {
    const phone = req.body.phone.trim();
    const rawOtp = String(crypto.randomInt(100000, 999999));
    const otpHash = sha256Hex(`${phone}:${rawOtp}`);

    await pool.query(
      `INSERT INTO v2_phone_otps (phone, otp_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '5 minutes')`,
      [phone, otpHash]
    );

    const payload = {
      sent: true,
      message: 'OTP requested. Valid for 5 minutes.',
    };
    if (env.nodeEnv !== 'production' && process.env.ALLOW_DEV_OTP_PREVIEW === 'true') {
      payload.dev_otp_preview = rawOtp;
    }
    return res.json(payload);
  })
);

router.post(
  '/patient/otp/verify',
  authV2Limiter,
  validate(otpVerifySchema),
  asyncHandler(async (req, res) => {
    const phone = req.body.phone.trim();
    const otpHash = sha256Hex(`${phone}:${req.body.otp}`);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const otpRes = await client.query(
        `SELECT id, otp_hash
           FROM v2_phone_otps
          WHERE phone = $1
            AND consumed_at IS NULL
            AND expires_at > NOW()
          ORDER BY created_at DESC
          LIMIT 1
          FOR UPDATE`,
        [phone]
      );

      if (otpRes.rowCount === 0 || otpRes.rows[0].otp_hash !== otpHash) {
        throw new AppError(401, 'Invalid or expired OTP', 'INVALID_OTP');
      }

      await client.query('UPDATE v2_phone_otps SET consumed_at = NOW() WHERE id = $1', [
        otpRes.rows[0].id,
      ]);

      let userRes = await client.query(
        `SELECT user_id, full_name, email, phone, role, status, deleted_at, token_version
           FROM users
          WHERE phone = $1 AND role = 'PATIENT'
          LIMIT 1`,
        [phone]
      );

      if (userRes.rowCount === 0) {
        const randomHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), env.bcryptRounds);
        const displayName = req.body.full_name || 'MediFind Patient';
        userRes = await client.query(
          `INSERT INTO users (full_name, phone, password_hash, role, email_verified, status)
           VALUES ($1, $2, $3, 'PATIENT', TRUE, 'ACTIVE')
           RETURNING user_id, full_name, email, phone, role, status, deleted_at, token_version`,
          [displayName, phone, randomHash]
        );
        await client.query(
          `INSERT INTO patient_profiles (owner_user_id, patient_code, relationship, full_name, phone)
           VALUES ($1, $2, 'SELF', $3, $4)`,
          [userRes.rows[0].user_id, makePatientCode('MFR-PAT'), displayName, phone]
        );
      }

      const user = userRes.rows[0];
      if (user.status !== 'ACTIVE' || user.deleted_at !== null) {
        throw new AppError(401, 'Account is inactive or deleted', 'ACCOUNT_INACTIVE');
      }

      await recordAuditEvent(client, {
        actorUserId: user.user_id,
        actorRole: 'PATIENT',
        action: 'PATIENT_OTP_VERIFIED',
        targetType: 'USER',
        targetId: user.user_id,
      });

      await client.query('COMMIT');
      const token = signRoleAccessToken({ user, mfaVerified: false });
      return res.json({
        token,
        user: {
          user_id: user.user_id,
          full_name: user.full_name,
          email: user.email,
          phone: user.phone,
          role: user.role,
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

router.post(
  '/patient/logout',
  requirePatientAuth,
  asyncHandler(async (req, res) => {
    await pool.query(
      'UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1',
      [req.v2User.user_id]
    );
    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'PATIENT',
      action: 'PATIENT_LOGOUT',
      targetType: 'USER',
      targetId: req.v2User.user_id,
    });
    return res.json({ logged_out: true });
  })
);

router.get(
  '/patient/me',
  requirePatientAuth,
  asyncHandler(async (req, res) => {
    const profiles = await pool.query(
      `SELECT id, patient_code, relationship, full_name, age, sex, phone, is_minor, guardian_consent_ref, abdm_abha_address
         FROM patient_profiles
        WHERE owner_user_id = $1
        ORDER BY relationship DESC, created_at ASC`,
      [req.v2User.user_id]
    );
    return res.json({ user: req.v2User, profiles: profiles.rows });
  })
);

// =====================================================================
// HOSPITAL STAFF / DOCTOR ONBOARDING, ASYNC PIPELINE & STATE MACHINE
// =====================================================================

if (!env.enableDoctorPortal) {
  router.use('/doctor', (_req, res) =>
    res.status(404).json({ error: 'FEATURE_DISABLED' })
  );
}

router.get('/doctor/roles', (_req, res) => {
  return res.json(listLeanRolesCatalog());
});

router.post(
  '/doctor/register',
  authV2Limiter,
  validate(doctorRegisterSchema),
  asyncHandler(async (req, res) => {
    const {
      full_name,
      email,
      phone,
      password,
      role_code,
      clinical_subtype,
      designation_title,
      department,
      primary_qualification,
      additional_qualifications,
      qualification,
      reg_number,
      state_council,
      hpr_id,
      hospital_code,
      invite_code,
      hospital_staff_id_ref,
      clinic_name,
      clinic_address,
      clinic_phone,
      reg_certificate,
      hospital_id_card,
      specialty_cert,
    } = req.body;

    const roleSpec = getRoleSpec(role_code, clinical_subtype);
    const normalizedEmail = email.toLowerCase();
    const passwordHash = await bcrypt.hash(password, env.bcryptRounds);
    const storedKeys = [];

    const client = await pool.connect();
    try {
      const certStored = await storeEncryptedCredentialDoc(reg_certificate, 'doctor_certificate', storedKeys);
      const hospCardStored = await storeEncryptedCredentialDoc(hospital_id_card, 'hospital_id_card', storedKeys);
      const specStored = await storeEncryptedCredentialDoc(specialty_cert, 'specialty_certificate', storedKeys);

      await client.query('BEGIN');

      const hospRes = await client.query(
        'SELECT * FROM hospitals WHERE UPPER(hospital_code) = UPPER($1) LIMIT 1',
        [hospital_code.trim()]
      );
      if (hospRes.rowCount === 0) {
        throw new AppError(400, 'Hospital code was not found', 'INVALID_HOSPITAL');
      }
      const hospitalRow = hospRes.rows[0];
      const inviteCodeVerified = sha256Hex(invite_code.trim()) === hospitalRow.invite_code_hash;

      const uRes = await client.query(
        `INSERT INTO users (full_name, email, phone, password_hash, role, email_verified, status)
         VALUES ($1, $2, $3, $4, 'DOCTOR', TRUE, 'ACTIVE')
         RETURNING user_id, full_name, email, phone, role, status, token_version, created_at`,
        [full_name, normalizedEmail, phone ? phone.trim() : null, passwordHash]
      );
      const user = uRes.rows[0];

      const effectivePrimaryQual =
        primary_qualification || qualification || roleSpec.label;
      const effectiveQualSummary =
        qualification ||
        [effectivePrimaryQual, ...(additional_qualifications || [])]
          .filter(Boolean)
          .join(', ');

      const attemptsNow = [new Date().toISOString()];

      const docRes = await client.query(
        `INSERT INTO doctor_profiles (
           user_id, hospital_id, full_name, qualification, primary_qualification,
           additional_qualifications, role_code, clinical_subtype, designation_title, department,
           rx_authority, portal_access_scope,
           reg_number, state_council, hpr_id,
           hospital_staff_id_ref, invite_code_verified, verification_status,
           clinic_name, clinic_address, clinic_phone,
           reg_cert_object_key, hospital_id_card_object_key, specialty_cert_object_key,
           reg_cert_sha256, hospital_id_card_sha256, specialty_cert_sha256,
           attempts_window_json
         )
         VALUES (
           $1, $2, $3, $4, $5,
           $6::jsonb, $7, $8, $9, $10,
           'NONE', 'PENDING_VERIFICATION',
           $11, $12, $13,
           $14, $15, 'QUEUED',
           $16, $17, $18,
           $19, $20, $21,
           $22, $23, $24,
           $25::jsonb
         )
         RETURNING *`,
        [
          user.user_id,
          hospitalRow.id,
          full_name,
          effectiveQualSummary,
          effectivePrimaryQual,
          JSON.stringify(additional_qualifications || []),
          roleSpec.role_code,
          roleSpec.clinical_subtype,
          designation_title || null,
          department || null,
          reg_number ? reg_number.trim().toUpperCase() : null,
          state_council ? state_council.trim() : null,
          hpr_id || null,
          hospital_staff_id_ref ? hospital_staff_id_ref.trim() : null,
          inviteCodeVerified,
          clinic_name || hospitalRow.name,
          clinic_address || hospitalRow.address,
          clinic_phone || null,
          certStored.objectKey,
          hospCardStored.objectKey,
          specStored.objectKey,
          certStored.sha256,
          hospCardStored.sha256,
          specStored.sha256,
          JSON.stringify(attemptsNow),
        ]
      );
      const doctorProfile = docRes.rows[0];

      const job = await enqueueVerificationJob({
        client,
        doctorProfileId: doctorProfile.doctor_id,
        attemptNumber: 1,
      });

      await recordAuditEvent(client, {
        actorUserId: user.user_id,
        actorRole: 'DOCTOR',
        action: 'DOCTOR_REGISTERED_QUEUED',
        targetType: 'DOCTOR_PROFILE',
        targetId: doctorProfile.doctor_id,
        metadata: {
          hospitalCode: hospitalRow.hospital_code,
          roleCode: roleSpec.role_code,
          clinicalSubtype: roleSpec.clinical_subtype,
          jobId: job.id,
        },
      });

      await client.query('COMMIT');

      const statusToken = signRoleAccessToken({
        user,
        mfaVerified: false,
        tokenScope: 'APPLICANT_STATUS_ONLY',
      });
      const applicationStatusToken = signApplicationStatusToken({
        userId: user.user_id,
        applicationRef: doctorProfile.doctor_id,
      });

      return res.status(202).json({
        application_ref: doctorProfile.doctor_id,
        job_id: job.id,
        next_step: 'VERIFICATION_IN_PROGRESS',
        verification_status: 'QUEUED',
        stages: formatStagesArray(job.stage_progress_json),
        estimated_seconds: 90,
        deadline_at: job.deadline_at,
        token: statusToken,
        application_status_token: applicationStatusToken,
        user: {
          user_id: user.user_id,
          full_name: user.full_name,
          email: user.email,
          role: user.role,
        },
        doctor_profile: {
          doctor_id: doctorProfile.doctor_id,
          verification_status: doctorProfile.verification_status,
          role_code: doctorProfile.role_code,
          clinical_subtype: doctorProfile.clinical_subtype,
          doctor_login_id: null,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      for (const k of storedKeys) {
        await getStorageAdapter().delete(k).catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

router.get(
  '/doctor/verification-status',
  requireDoctorStatusAuth,
  asyncHandler(async (req, res) => {
    const dpRes = await pool.query(
      'SELECT doctor_id FROM doctor_profiles WHERE user_id = $1 LIMIT 1',
      [req.v2User.user_id]
    );
    if (dpRes.rowCount === 0) {
      throw new AppError(404, 'Application not found', 'NOT_FOUND');
    }
    const payload = await buildVerificationStatusPayload(dpRes.rows[0].doctor_id);
    return res.json(payload);
  })
);

router.get(
  '/doctor/application-status/:applicationRef',
  asyncHandler(async (req, res) => {
    const bearer = extractBearerToken(req);
    const { applicationRef } = req.params;

    let authorizedUserId = null;
    try {
      const statusClaims = verifyApplicationStatusToken(bearer);
      if (statusClaims.application_ref !== applicationRef) {
        throw new AppError(403, 'Access denied for this application reference', 'FORBIDDEN');
      }
      authorizedUserId = statusClaims.user_id;
    } catch (statusErr) {
      if (statusErr.code === 'FORBIDDEN') throw statusErr;
      const docAuth = await verifyRoleAccessToken('DOCTOR', bearer);
      authorizedUserId = docAuth.user.user_id;
    }

    const ownerCheck = await pool.query(
      'SELECT user_id FROM doctor_profiles WHERE doctor_id = $1 LIMIT 1',
      [applicationRef]
    );
    if (ownerCheck.rowCount === 0) {
      throw new AppError(404, 'Application not found', 'NOT_FOUND');
    }
    if (ownerCheck.rows[0].user_id !== authorizedUserId) {
      throw new AppError(403, 'Application belongs to another applicant', 'FORBIDDEN');
    }

    const payload = await buildVerificationStatusPayload(applicationRef);
    return res.json(payload);
  })
);

router.post(
  '/doctor/resubmit',
  authV2Limiter,
  requireDoctorStatusAuth,
  validate(doctorResubmitSchema),
  asyncHandler(async (req, res) => {
    const storedKeys = [];
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      const dpRes = await client.query(
        `SELECT d.*, h.invite_code_hash, h.hospital_code
           FROM doctor_profiles d
           LEFT JOIN hospitals h ON h.id = d.hospital_id
          WHERE d.user_id = $1
          FOR UPDATE OF d`,
        [req.v2User.user_id]
      );
      if (dpRes.rowCount === 0) {
        throw new AppError(404, 'Application profile not found', 'NOT_FOUND');
      }
      const profile = dpRes.rows[0];

      if (!['CANCELLED', 'DENIED', 'REJECTED'].includes(profile.verification_status)) {
        throw new AppError(
          409,
          `Cannot resubmit while application status is ${profile.verification_status}.`,
          'RESUBMIT_NOT_ALLOWED'
        );
      }

      if (
        profile.resubmit_cooldown_until &&
        new Date(profile.resubmit_cooldown_until).getTime() > Date.now()
      ) {
        throw new AppError(
          429,
          'Resubmission cooldown is still active. Please wait before submitting again.',
          'RESUBMIT_COOLDOWN_ACTIVE',
          { resubmit_cooldown_until: profile.resubmit_cooldown_until }
        );
      }

      const recentAttempts = recent24hAttempts(profile.attempts_window_json);
      if (recentAttempts.length >= 3) {
        throw new AppError(
          429,
          'Maximum 3 verification resubmission attempts in 24 hours exceeded.',
          'MAX_RESUBMIT_ATTEMPTS_EXCEEDED'
        );
      }

      const roleSpec = getRoleSpec(
        req.body.role_code || profile.role_code || 'DOCTOR',
        req.body.clinical_subtype || profile.clinical_subtype || 'PHYSICIAN'
      );

      const certStored = await storeEncryptedCredentialDoc(req.body.reg_certificate, 'doctor_certificate', storedKeys);
      const hospCardStored = await storeEncryptedCredentialDoc(req.body.hospital_id_card, 'hospital_id_card', storedKeys);
      const specStored = await storeEncryptedCredentialDoc(req.body.specialty_cert, 'specialty_certificate', storedKeys);

      const inviteCodeVerified = req.body.invite_code
        ? sha256Hex(req.body.invite_code.trim()) === profile.invite_code_hash
        : profile.invite_code_verified;

      const nextAttemptsWindow = [...recentAttempts, new Date().toISOString()];
      const maxAttRes = await client.query(
        'SELECT COALESCE(MAX(attempt_number), 1)::int AS max_att FROM ai_verification_jobs WHERE doctor_profile_id = $1',
        [profile.doctor_id]
      );
      const nextAttemptNumber = Number(maxAttRes.rows[0].max_att || 1) + 1;

      await client.query(
        `UPDATE doctor_profiles
            SET role_code = $1,
                clinical_subtype = $2,
                designation_title = COALESCE($3, designation_title),
                department = COALESCE($4, department),
                primary_qualification = COALESCE($5, primary_qualification),
                additional_qualifications = COALESCE($6::jsonb, additional_qualifications),
                qualification = COALESCE($7, qualification),
                reg_number = CASE WHEN $8::boolean THEN $9 ELSE reg_number END,
                state_council = CASE WHEN $10::boolean THEN $11 ELSE state_council END,
                hospital_staff_id_ref = COALESCE($12, hospital_staff_id_ref),
                invite_code_verified = $13,
                reg_cert_object_key = COALESCE($14, reg_cert_object_key),
                hospital_id_card_object_key = COALESCE($15, hospital_id_card_object_key),
                specialty_cert_object_key = COALESCE($16, specialty_cert_object_key),
                reg_cert_sha256 = COALESCE($17, reg_cert_sha256),
                hospital_id_card_sha256 = COALESCE($18, hospital_id_card_sha256),
                specialty_cert_sha256 = COALESCE($19, specialty_cert_sha256),
                verification_status = 'QUEUED',
                rejection_reason = NULL,
                resubmit_cooldown_until = NULL,
                attempts_window_json = $20::jsonb,
                updated_at = NOW()
          WHERE doctor_id = $21`,
        [
          roleSpec.role_code,
          roleSpec.clinical_subtype,
          req.body.designation_title || null,
          req.body.department || null,
          req.body.primary_qualification || null,
          req.body.additional_qualifications
            ? JSON.stringify(req.body.additional_qualifications)
            : null,
          req.body.qualification || null,
          'reg_number' in req.body,
          req.body.reg_number ? req.body.reg_number.trim().toUpperCase() : null,
          'state_council' in req.body,
          req.body.state_council ? req.body.state_council.trim() : null,
          req.body.hospital_staff_id_ref ? req.body.hospital_staff_id_ref.trim() : null,
          inviteCodeVerified,
          certStored.objectKey,
          hospCardStored.objectKey,
          specStored.objectKey,
          certStored.sha256,
          hospCardStored.sha256,
          specStored.sha256,
          JSON.stringify(nextAttemptsWindow),
          profile.doctor_id,
        ]
      );

      const job = await enqueueVerificationJob({
        client,
        doctorProfileId: profile.doctor_id,
        attemptNumber: nextAttemptNumber,
      });

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: 'DOCTOR',
        action: 'DOCTOR_RESUBMITTED_QUEUED',
        targetType: 'DOCTOR_PROFILE',
        targetId: profile.doctor_id,
        metadata: { attemptNumber: nextAttemptNumber, jobId: job.id },
      });

      await client.query('COMMIT');

      return res.status(202).json({
        application_ref: profile.doctor_id,
        job_id: job.id,
        next_step: 'VERIFICATION_IN_PROGRESS',
        verification_status: 'QUEUED',
        attempt_number: nextAttemptNumber,
        stages: formatStagesArray(job.stage_progress_json),
        estimated_seconds: 90,
        deadline_at: job.deadline_at,
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      for (const k of storedKeys) {
        await getStorageAdapter().delete(k).catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

function buildChallengeAndVerifyHandlers(role) {
  const loginHandler = asyncHandler(async (req, res) => {
    const identifier = req.body.identifier.trim();
    const { password } = req.body;

    let uRes;
    if (role === 'DOCTOR') {
      uRes = await pool.query(
        `SELECT u.user_id, u.full_name, u.email, u.phone, u.password_hash, u.role,
                u.status, u.deleted_at, u.mfa_enabled, u.token_version,
                u.failed_login_attempts, u.locked_until,
                d.doctor_id, d.verification_status, d.doctor_login_id,
                d.hospital_id, d.role_code, d.clinical_subtype, d.rx_authority,
                d.portal_access_scope, d.hospital_staff_directory_id,
                h.status AS hospital_status, h.hospital_code, h.name AS hospital_name,
                s.employment_status AS directory_employment_status,
                ai.summary_reason AS ai_summary_reason, ai.decision_source AS ai_decision_source
           FROM users u
           LEFT JOIN doctor_profiles d ON d.user_id = u.user_id
           LEFT JOIN hospitals h ON h.id = d.hospital_id
           LEFT JOIN hospital_staff_directory s ON s.id = d.hospital_staff_directory_id
           LEFT JOIN ai_verification_decisions ai ON ai.id = d.ai_last_decision_id
          WHERE LOWER(u.email) = LOWER($1)
             OR UPPER(d.doctor_login_id) = UPPER($1)
          ORDER BY (u.role = 'DOCTOR') DESC
          LIMIT 1`,
        [identifier]
      );
    } else {
      uRes = await pool.query(
        `SELECT user_id, full_name, email, phone, password_hash, role, status, deleted_at,
                mfa_enabled, token_version, failed_login_attempts, locked_until
           FROM users
          WHERE (LOWER(email) = LOWER($1) OR phone = $1)
            AND role = $2
          LIMIT 1`,
        [identifier, role]
      );
    }

    if (uRes.rowCount === 0) {
      throw new AppError(401, 'Invalid credentials', 'INVALID_CREDENTIALS');
    }

    const user = uRes.rows[0];

    // Check brute-force temporary exponential lockout BEFORE password check
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      const retryAfter = Math.max(
        1,
        Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 1000)
      );
      throw new AppError(
        429,
        `Account temporarily locked due to repeated failed login attempts. Try again in ${retryAfter}s.`,
        'ACCOUNT_TEMPORARILY_LOCKED',
        { retry_after_seconds: retryAfter }
      );
    }

    // Verify password FIRST so invalid passwords NEVER leak role/portal ownership
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      const nextFails = Number(user.failed_login_attempts || 0) + 1;
      const lockMinutes = nextFails >= 5 ? Math.min(60, Math.pow(2, nextFails - 5)) : 0;
      await pool.query(
        `UPDATE users
            SET failed_login_attempts = $1,
                locked_until = CASE WHEN $2 > 0 THEN NOW() + make_interval(mins => $2) ELSE locked_until END,
                updated_at = NOW()
          WHERE user_id = $3`,
        [nextFails, lockMinutes, user.user_id]
      );
      await recordAuditEvent(pool, {
        actorUserId: user.user_id,
        actorRole: user.role,
        action: `${role}_LOGIN_FAILED`,
        targetType: 'USER',
        targetId: user.user_id,
        metadata: { failedAttempts: nextFails, lockedMinutes: lockMinutes },
      });
      throw new AppError(401, 'Invalid credentials', 'INVALID_CREDENTIALS');
    }

    // Reset lockout counter on valid password
    if (user.failed_login_attempts > 0 || user.locked_until) {
      await pool.query(
        'UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = NOW() WHERE user_id = $1',
        [user.user_id]
      );
    }

    if (role === 'DOCTOR' && user.role !== 'DOCTOR') {
      const portalHint = portalHintForRole(user.role);
      await recordAuditEvent(pool, {
        actorUserId: user.user_id,
        actorRole: user.role,
        action: 'NON_DOCTOR_PORTAL_LOGIN_BLOCKED',
        targetType: 'USER',
        targetId: user.user_id,
        metadata: { attemptedPortal: 'DOCTOR', portalHint },
      });
      throw new AppError(
        403,
        `Non-hospital account cannot access the Hospital/Doctor Portal. Please use ${portalHint}.`,
        'NON_DOCTOR_FORBIDDEN',
        { portal_hint: portalHint }
      );
    }

    if (user.status === 'SUSPENDED') {
      await pool.query(
        'UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1',
        [user.user_id]
      );
      throw new AppError(403, 'Account is suspended.', 'ACCOUNT_SUSPENDED');
    }
    if (user.status !== 'ACTIVE' || user.deleted_at !== null) {
      throw new AppError(401, 'Account is inactive or deleted', 'ACCOUNT_INACTIVE');
    }

    if (role === 'DOCTOR') {
      if (!user.doctor_id) {
        throw new AppError(403, 'Hospital staff profile not found.', 'DOCTOR_NOT_VERIFIED');
      }

      // Variation 7: Suspended / Resigned / Terminated staff or inactive hospital
      if (
        user.verification_status === 'SUSPENDED' ||
        (user.hospital_staff_directory_id &&
          user.directory_employment_status &&
          user.directory_employment_status !== 'ACTIVE')
      ) {
        await pool.query(
          'UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1',
          [user.user_id]
        );
        await recordAuditEvent(pool, {
          actorUserId: user.user_id,
          actorRole: 'DOCTOR',
          action: 'ACCESS_REVOKED_HOSPITAL_DIRECTORY',
          targetType: 'DOCTOR_PROFILE',
          targetId: user.doctor_id,
          metadata: {
            directoryStatus: user.directory_employment_status || user.verification_status,
          },
        });
        throw new AppError(
          403,
          `Access revoked by hospital directory (${user.directory_employment_status || 'SUSPENDED'}).`,
          'ACCESS_REVOKED_HOSPITAL_DIRECTORY'
        );
      }

      if (!user.hospital_id || user.hospital_status !== 'ACTIVE') {
        await pool.query(
          'UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1',
          [user.user_id]
        );
        throw new AppError(
          403,
          'Affiliated hospital is inactive or suspended.',
          'HOSPITAL_SUSPENDED'
        );
      }

      // Variations 1 & 2: Async pipeline currently running (NO duplicate job created)
      if (['SUBMITTED', 'QUEUED', 'AI_VERIFYING'].includes(user.verification_status)) {
        const statusPayload = await buildVerificationStatusPayload(user.doctor_id);
        const statusToken = signRoleAccessToken({
          user,
          mfaVerified: false,
          tokenScope: 'APPLICANT_STATUS_ONLY',
        });
        const applicationStatusToken = signApplicationStatusToken({
          userId: user.user_id,
          applicationRef: user.doctor_id,
        });
        return res.json({
          ...statusPayload,
          next_step: 'VERIFICATION_IN_PROGRESS',
          token: statusToken,
          application_status_token: applicationStatusToken,
        });
      }

      // Variation 5: Cancelled / Denied / Timeout
      if (['CANCELLED', 'DENIED', 'REJECTED'].includes(user.verification_status)) {
        const statusPayload = await buildVerificationStatusPayload(user.doctor_id);
        const statusToken = signRoleAccessToken({
          user,
          mfaVerified: false,
          tokenScope: 'APPLICANT_STATUS_ONLY',
        });
        const applicationStatusToken = signApplicationStatusToken({
          userId: user.user_id,
          applicationRef: user.doctor_id,
        });
        return res.json({
          ...statusPayload,
          next_step: 'REQUEST_CANCELLED',
          token: statusToken,
          application_status_token: applicationStatusToken,
        });
      }

      // Legacy 008 unqueued PENDING state
      if (user.verification_status !== 'APPROVED' || !user.doctor_login_id) {
        await recordAuditEvent(pool, {
          actorUserId: user.user_id,
          actorRole: 'DOCTOR',
          action: 'UNVERIFIED_DOCTOR_LOGIN_BLOCKED',
          targetType: 'DOCTOR_PROFILE',
          targetId: user.doctor_id,
          metadata: { verificationStatus: user.verification_status },
        });
        throw new AppError(
          403,
          `Account status is ${user.verification_status || 'UNVERIFIED'}. Approved status and issued Login ID are required.`,
          'DOCTOR_NOT_VERIFIED'
        );
      }

      // Variations 3, 4 & 6: APPROVED -> MFA_SETUP_REQUIRED or MFA_CHALLENGE
      const mode = user.mfa_enabled ? 'verify' : 'enroll';
      const challengeToken = signMfaChallengeToken({ user, mode });

      await recordAuditEvent(pool, {
        actorUserId: user.user_id,
        actorRole: 'DOCTOR',
        action: 'DOCTOR_MFA_CHALLENGE_ISSUED',
        targetType: 'USER',
        targetId: user.user_id,
        metadata: { mode },
      });

      if (!user.mfa_enabled) {
        const mfaSetupToken = signRoleAccessToken({
          user,
          mfaVerified: false,
          tokenScope: 'MFA_SETUP_ONLY',
        });
        return res.json({
          mfa_required: true,
          mfa_setup_required: true,
          next_step: 'MFA_SETUP_REQUIRED',
          doctor_login_id: user.doctor_login_id,
          approval_summary_reason: user.ai_summary_reason || null,
          decision_source: user.ai_decision_source || null,
          token: mfaSetupToken,
          mfa_challenge_token: challengeToken,
        });
      }

      return res.json({
        mfa_required: true,
        mfa_setup_required: false,
        next_step: 'MFA_CHALLENGE',
        doctor_login_id: user.doctor_login_id,
        mfa_challenge_token: challengeToken,
      });
    }

    // ADMIN portal flow
    const mode = user.mfa_enabled ? 'verify' : 'enroll';
    const challengeToken = signMfaChallengeToken({ user, mode });

    await recordAuditEvent(pool, {
      actorUserId: user.user_id,
      actorRole: role,
      action: `${role}_MFA_CHALLENGE_ISSUED`,
      targetType: 'USER',
      targetId: user.user_id,
      metadata: { mode },
    });

    return res.json({
      mfa_required: true,
      mfa_setup_required: !user.mfa_enabled,
      mfa_challenge_token: challengeToken,
    });
  });

  const enrollHandler = asyncHandler(async (req, res) => {
    let targetUserId = null;
    let challengeTokenVersion = null;

    if (req.body && req.body.mfa_challenge_token) {
      const claims = verifyChallengeToken(role, req.body.mfa_challenge_token);
      targetUserId = claims.user_id;
      challengeTokenVersion = claims.token_version ?? 1;
    } else if (role === 'DOCTOR' && req.headers.authorization?.startsWith('Bearer ')) {
      const bearer = extractBearerToken(req);
      const { user, claims } = await verifyRoleAccessToken('DOCTOR', bearer);
      if (!['MFA_SETUP_ONLY', 'PORTAL_ACTIVE'].includes(claims.token_scope || 'PORTAL_ACTIVE')) {
        throw new AppError(
          403,
          `Token scope ${claims.token_scope} cannot enroll MFA.`,
          'INSUFFICIENT_TOKEN_SCOPE'
        );
      }
      targetUserId = user.user_id;
      challengeTokenVersion = user.token_version ?? 1;
    } else {
      throw new AppError(400, 'mfa_challenge_token or MFA_SETUP_ONLY Bearer token is required', 'VALIDATION_ERROR');
    }

    const uRes = await pool.query(
      'SELECT user_id, email, phone, role, status, deleted_at, mfa_enabled, token_version FROM users WHERE user_id = $1',
      [targetUserId]
    );
    if (uRes.rowCount === 0 || uRes.rows[0].role !== role || uRes.rows[0].status !== 'ACTIVE') {
      throw new AppError(401, 'Invalid account for MFA enrollment', 'UNAUTHORIZED');
    }
    const user = uRes.rows[0];
    if ((user.token_version ?? 1) !== challengeTokenVersion) {
      throw new AppError(401, 'Challenge expired due to session rotation', 'TOKEN_REVOKED');
    }
    if (user.mfa_enabled) {
      throw new AppError(409, 'MFA is already enrolled on this account', 'MFA_ALREADY_ENABLED');
    }

    const enrollment = await generateMfaEnrollment({
      label: user.email || user.phone || `${role}-${user.user_id}`,
    });

    await pool.query(
      `UPDATE users
          SET mfa_secret_encrypted = $1,
              mfa_backup_codes_hash = $2::jsonb,
              updated_at = NOW()
        WHERE user_id = $3`,
      [enrollment.encryptedSecret, JSON.stringify(enrollment.backupHashes), user.user_id]
    );

    await recordAuditEvent(pool, {
      actorUserId: user.user_id,
      actorRole: role,
      action: `${role}_MFA_ENROLL_STARTED`,
      targetType: 'USER',
      targetId: user.user_id,
    });

    const verifyToken = signMfaChallengeToken({ user, mode: 'verify' });
    return res.json({
      otpauth_uri: enrollment.otpauthUri,
      manual_key: enrollment.manualKey,
      backup_codes: enrollment.backupCodes,
      mfa_challenge_token: verifyToken,
    });
  });

  const verifyHandler = asyncHandler(async (req, res) => {
    const claims = verifyChallengeToken(role, req.body.mfa_challenge_token);
    const { code } = req.body;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const uRes = await client.query(
        `SELECT user_id, full_name, email, phone, role, status, deleted_at,
                mfa_enabled, mfa_secret_encrypted, mfa_backup_codes_hash, token_version
           FROM users
          WHERE user_id = $1
          FOR UPDATE`,
        [claims.user_id]
      );

      if (uRes.rowCount === 0 || uRes.rows[0].role !== role) {
        throw new AppError(401, 'Invalid account for MFA verification', 'UNAUTHORIZED');
      }
      const user = uRes.rows[0];
      if (user.status !== 'ACTIVE' || user.deleted_at !== null) {
        throw new AppError(401, 'Account is inactive or deleted', 'ACCOUNT_INACTIVE');
      }
      if ((user.token_version ?? 1) !== (claims.token_version ?? 1)) {
        throw new AppError(401, 'Challenge expired', 'TOKEN_REVOKED');
      }

      const result = await verifyMfaAndConsumeBackup({ client, user, code });
      if (!result.valid) {
        await recordAuditEvent(pool, {
          actorUserId: user.user_id,
          actorRole: role,
          action: `${role}_MFA_FAILED`,
          targetType: 'USER',
          targetId: user.user_id,
        });
        throw new AppError(401, 'Invalid MFA verification code', 'INVALID_MFA_CODE');
      }

      if (!user.mfa_enabled) {
        await client.query(
          'UPDATE users SET mfa_enabled = TRUE, updated_at = NOW() WHERE user_id = $1',
          [user.user_id]
        );
      }

      let doctorProfile = null;
      let hospitalClaims = null;
      if (role === 'DOCTOR') {
        const dpRes = await client.query(
          `SELECT d.*, h.status AS hospital_status, h.hospital_code, h.name AS hospital_name,
                  s.employment_status AS directory_employment_status
             FROM doctor_profiles d
             LEFT JOIN hospitals h ON h.id = d.hospital_id
             LEFT JOIN hospital_staff_directory s ON s.id = d.hospital_staff_directory_id
            WHERE d.user_id = $1
            LIMIT 1`,
          [user.user_id]
        );
        doctorProfile = dpRes.rows[0] || null;
        if (
          !doctorProfile ||
          doctorProfile.verification_status !== 'APPROVED' ||
          !doctorProfile.doctor_login_id ||
          doctorProfile.hospital_status !== 'ACTIVE'
        ) {
          throw new AppError(
            403,
            'Verification or hospital status does not permit login.',
            'DOCTOR_NOT_VERIFIED'
          );
        }
        if (
          doctorProfile.hospital_staff_directory_id &&
          doctorProfile.directory_employment_status &&
          doctorProfile.directory_employment_status !== 'ACTIVE'
        ) {
          throw new AppError(
            403,
            'Hospital staff directory access revoked.',
            'ACCESS_REVOKED_HOSPITAL_DIRECTORY'
          );
        }
        hospitalClaims = {
          role_code: doctorProfile.role_code,
          clinical_subtype: doctorProfile.clinical_subtype,
          rx_authority: doctorProfile.rx_authority,
          portal_access_scope: doctorProfile.portal_access_scope,
          doctor_login_id: doctorProfile.doctor_login_id,
          hospital_id: doctorProfile.hospital_id,
        };
      }

      await recordAuditEvent(client, {
        actorUserId: user.user_id,
        actorRole: role,
        action: `${role}_LOGIN_SUCCESS`,
        targetType: 'USER',
        targetId: user.user_id,
        metadata: { mfaMethod: result.method },
      });

      await client.query('COMMIT');
      const token = signRoleAccessToken({
        user,
        mfaVerified: true,
        tokenScope: 'PORTAL_ACTIVE',
        hospitalClaims,
      });
      return res.json({
        token,
        next_step: 'PORTAL_HOME',
        mfa_method: result.method,
        user: {
          user_id: user.user_id,
          full_name: user.full_name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          mfa_enabled: true,
        },
        ...(role === 'DOCTOR' ? { doctor_profile: doctorProfile } : {}),
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  return { loginHandler, enrollHandler, verifyHandler };
}

const doctorMfa = buildChallengeAndVerifyHandlers('DOCTOR');
router.post('/doctor/login', authV2Limiter, validate(roleLoginSchema), doctorMfa.loginHandler);
router.post('/doctor/mfa/enroll', authV2Limiter, validate(mfaTokenOnlySchema), doctorMfa.enrollHandler);
router.post('/doctor/mfa/setup', authV2Limiter, validate(mfaTokenOnlySchema), doctorMfa.enrollHandler);
router.post('/doctor/mfa/verify', authV2Limiter, validate(mfaVerifySchema), doctorMfa.verifyHandler);

router.post(
  '/doctor/forgot-password',
  authV2Limiter,
  validate(forgotPasswordSchema),
  asyncHandler(async (req, res) => {
    const identifier = req.body.identifier.trim();
    const uRes = await pool.query(
      `SELECT u.user_id, u.email
         FROM users u
         LEFT JOIN doctor_profiles d ON d.user_id = u.user_id
        WHERE u.role = 'DOCTOR'
          AND u.status = 'ACTIVE'
          AND u.deleted_at IS NULL
          AND (LOWER(u.email) = LOWER($1) OR UPPER(d.doctor_login_id) = UPPER($1))
        LIMIT 1`,
      [identifier]
    );

    let devToken = null;
    if (uRes.rowCount > 0) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = sha256Hex(rawToken);
      await pool.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '30 minutes')`,
        [uRes.rows[0].user_id, tokenHash]
      );
      await recordAuditEvent(pool, {
        actorUserId: uRes.rows[0].user_id,
        actorRole: 'DOCTOR',
        action: 'DOCTOR_PASSWORD_RESET_REQUESTED',
        targetType: 'USER',
        targetId: uRes.rows[0].user_id,
      });
      if (env.nodeEnv !== 'production' && process.env.ALLOW_DEV_RESET_PREVIEW === 'true') {
        devToken = rawToken;
      }
    }

    return res.json({
      sent: true,
      message: 'If an eligible account exists, password reset instructions have been issued.',
      ...(devToken ? { dev_reset_token: devToken } : {}),
    });
  })
);

router.post(
  '/doctor/reset-password',
  authV2Limiter,
  validate(resetPasswordSchema),
  asyncHandler(async (req, res) => {
    const tokenHash = sha256Hex(req.body.token);
    const newPasswordHash = await bcrypt.hash(req.body.new_password, env.bcryptRounds);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const tokRes = await client.query(
        `SELECT * FROM password_reset_tokens
          WHERE token_hash = $1
            AND consumed_at IS NULL
            AND expires_at > NOW()
          LIMIT 1
          FOR UPDATE`,
        [tokenHash]
      );
      if (tokRes.rowCount === 0) {
        throw new AppError(400, 'Invalid or expired password reset token', 'INVALID_RESET_TOKEN');
      }
      const row = tokRes.rows[0];

      await client.query('UPDATE password_reset_tokens SET consumed_at = NOW() WHERE id = $1', [
        row.id,
      ]);
      // Notice: NEVER clears or disables mfa_enabled / mfa_secret_encrypted!
      await client.query(
        `UPDATE users
            SET password_hash = $1,
                token_version = token_version + 1,
                failed_login_attempts = 0,
                locked_until = NULL,
                updated_at = NOW()
          WHERE user_id = $2`,
        [newPasswordHash, row.user_id]
      );

      await recordAuditEvent(client, {
        actorUserId: row.user_id,
        actorRole: 'DOCTOR',
        action: 'DOCTOR_PASSWORD_RESET_COMPLETED',
        targetType: 'USER',
        targetId: row.user_id,
      });

      await client.query('COMMIT');
      return res.json({
        reset: true,
        mfa_preserved: true,
        message: 'Password updated successfully. Please sign in and verify MFA.',
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/doctor/mfa-recovery-request',
  authV2Limiter,
  validate(mfaRecoveryRequestSchema),
  asyncHandler(async (req, res) => {
    const identifier = req.body.identifier.trim();
    const { password, reason } = req.body;

    const uRes = await pool.query(
      `SELECT u.user_id, u.password_hash, u.role, u.status, u.deleted_at,
              d.hospital_id
         FROM users u
         LEFT JOIN doctor_profiles d ON d.user_id = u.user_id
        WHERE u.role = 'DOCTOR'
          AND (LOWER(u.email) = LOWER($1) OR UPPER(d.doctor_login_id) = UPPER($1))
        LIMIT 1`,
      [identifier]
    );
    if (uRes.rowCount === 0) {
      throw new AppError(401, 'Invalid credentials', 'INVALID_CREDENTIALS');
    }
    const user = uRes.rows[0];
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok || user.status !== 'ACTIVE' || user.deleted_at !== null) {
      throw new AppError(401, 'Invalid credentials', 'INVALID_CREDENTIALS');
    }

    const reqRes = await pool.query(
      `INSERT INTO mfa_recovery_requests (user_id, hospital_id, reason, status)
       VALUES ($1, $2, $3, 'OPEN')
       RETURNING *`,
      [user.user_id, user.hospital_id || null, reason]
    );

    await recordAuditEvent(pool, {
      actorUserId: user.user_id,
      actorRole: 'DOCTOR',
      action: 'MFA_RECOVERY_REQUESTED',
      targetType: 'MFA_RECOVERY_REQUEST',
      targetId: reqRes.rows[0].id,
    });

    return res.status(202).json({
      request_id: reqRes.rows[0].id,
      status: 'OPEN',
      next_step: 'ADMIN_MFA_RECOVERY_PENDING',
    });
  })
);

router.post(
  '/doctor/logout',
  requireDoctorAuth,
  asyncHandler(async (req, res) => {
    await pool.query(
      'UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1',
      [req.v2User.user_id]
    );
    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'DOCTOR',
      action: 'DOCTOR_LOGOUT',
      targetType: 'USER',
      targetId: req.v2User.user_id,
    });
    return res.json({ logged_out: true });
  })
);

// =====================================================================
// ADMIN AUTH & 2FA (/api/v1/auth/admin/*)
// =====================================================================

const adminMfa = buildChallengeAndVerifyHandlers('ADMIN');
router.post('/admin/login', authV2Limiter, validate(roleLoginSchema), adminMfa.loginHandler);
router.post('/admin/mfa/enroll', authV2Limiter, validate(mfaTokenOnlySchema), adminMfa.enrollHandler);
router.post('/admin/mfa/verify', authV2Limiter, validate(mfaVerifySchema), adminMfa.verifyHandler);
router.post(
  '/admin/logout',
  requireAdminAuth,
  asyncHandler(async (req, res) => {
    await pool.query(
      'UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1',
      [req.v2User.user_id]
    );
    await recordAuditEvent(pool, {
      actorUserId: req.v2User.user_id,
      actorRole: 'ADMIN',
      action: 'ADMIN_LOGOUT',
      targetType: 'USER',
      targetId: req.v2User.user_id,
    });
    return res.json({ logged_out: true });
  })
);

module.exports = router;
