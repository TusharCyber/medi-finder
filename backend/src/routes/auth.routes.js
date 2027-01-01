const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const pool = require('../db/pool');
const env = require('../config/env');
const { authenticate } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { verifyCaptcha } = require('../middleware/verifyCaptcha');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { logSecurityEvent } = require('../utils/securityLogger');
const { safeString, strongPasswordSchema } = require('../utils/sanitize');
const { signRoleAccessToken } = require('../services/v2Auth.service');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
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

const registerSchema = z
  .object({
    full_name: safeString(2, 150),
    email: z.string().trim().email().max(255).optional().or(z.literal('')),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9\-\s]{7,20}$/, 'Invalid phone format')
      .optional()
      .or(z.literal('')),
    password: strongPasswordSchema,
    role: z.enum(['PATIENT', 'CAREGIVER', 'PHARMACIST', 'ADMIN']).default('PATIENT'),
  })
  .strict()
  .refine((data) => Boolean(data.email) || Boolean(data.phone), {
    message: 'Either email or phone is required',
    path: ['email'],
  });

const loginSchema = z
  .object({
    identifier: safeString(1, 255).optional(),
    email: z.string().trim().max(255).optional(),
    phone: z.string().trim().max(30).optional(),
    password: z.string().min(1).max(128),
  })
  .strict()
  .refine(
    (data) => Boolean(data.identifier || data.email || data.phone),
    { message: 'Email, phone, or identifier is required', path: ['identifier'] }
  );

const fcmSchema = z
  .object({
    fcm_token: z.string().trim().min(1).max(4096),
  })
  .strict();

const verifyEmailSchema = z
  .object({
    token: z.string().trim().min(16).max(256),
  })
  .strict();

const requestResetSchema = z
  .object({
    identifier: safeString(3, 255),
  })
  .strict();

const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(16).max(256),
    new_password: strongPasswordSchema,
  })
  .strict();

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function signToken(user) {
  return jwt.sign(
    {
      user_id: user.user_id,
      role: user.role,
      email: user.email,
      phone: user.phone,
      token_version: user.token_version ?? 1,
    },
    env.jwtSecret,
    {
      algorithm: 'HS256',
      expiresIn: env.jwtExpiresIn,
    }
  );
}

router.post(
  '/register',
  authLimiter,
  verifyCaptcha('register'),
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const { full_name, password, role } = req.body;
    if (role === 'ADMIN') {
      logSecurityEvent(
        'ADMIN_REGISTER_BLOCKED',
        { ip: req.ip, email: req.body.email || null },
        'warn'
      );
      throw new AppError(403, 'Public registration as ADMIN is not permitted', 'FORBIDDEN');
    }

    const normalizedEmail = req.body.email ? req.body.email.toLowerCase() : null;
    const normalizedPhone = req.body.phone ? req.body.phone.trim() : null;
    const passwordHash = await bcrypt.hash(password, env.bcryptRounds);

    const needsVerification = Boolean(env.requireEmailVerification && normalizedEmail);
    const verificationToken = needsVerification
      ? crypto.randomBytes(32).toString('hex')
      : null;
    const verificationHash = verificationToken ? sha256Hex(verificationToken) : null;

    const result = await pool.query(
      `INSERT INTO users (
         full_name, email, phone, password_hash, role,
         email_verified, email_verification_token_hash, email_verification_expires_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING user_id, full_name, email, phone, role, email_verified, fcm_token, token_version, created_at`,
      [
        full_name,
        normalizedEmail,
        normalizedPhone,
        passwordHash,
        role,
        !needsVerification,
        verificationHash,
        needsVerification ? new Date(Date.now() + 24 * 60 * 60 * 1000) : null,
      ]
    );

    const user = result.rows[0];
    if (user.role === 'PATIENT') {
      await pool.query(
        `INSERT INTO patient_profiles (owner_user_id, patient_code, relationship, full_name, phone)
         VALUES ($1, $2, 'SELF', $3, $4)
         ON CONFLICT DO NOTHING`,
        [
          user.user_id,
          `MFR-PAT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          user.full_name,
          user.phone,
        ]
      );
    }

    logSecurityEvent('REGISTER_SUCCESS', {
      ip: req.ip,
      userId: user.user_id,
      role: user.role,
      emailVerified: user.email_verified,
    });

    if (needsVerification) {
      return res.status(201).json({
        verification_required: true,
        message: 'Account created. Please verify your email before logging in.',
        user,
      });
    }

    const token = signToken(user);
    const v2PatientToken =
      user.role === 'PATIENT'
        ? signRoleAccessToken({ user: { ...user, token_version: 1 }, mfaVerified: false })
        : undefined;
    return res.status(201).json({
      token,
      ...(v2PatientToken ? { v2_patient_token: v2PatientToken } : {}),
      user,
    });
  })
);

router.post(
  '/verify-email',
  authLimiter,
  validate(verifyEmailSchema),
  asyncHandler(async (req, res) => {
    const tokenHash = sha256Hex(req.body.token);
    const result = await pool.query(
      `UPDATE users
       SET email_verified = TRUE,
           email_verification_token_hash = NULL,
           email_verification_expires_at = NULL,
           updated_at = NOW()
       WHERE email_verification_token_hash = $1
         AND email_verification_expires_at > NOW()
       RETURNING user_id, email, role, email_verified`,
      [tokenHash]
    );

    if (result.rowCount === 0) {
      throw new AppError(400, 'Invalid or expired verification token', 'INVALID_VERIFICATION_TOKEN');
    }

    logSecurityEvent('EMAIL_VERIFIED', {
      ip: req.ip,
      userId: result.rows[0].user_id,
    });

    res.json({ verified: true, user: result.rows[0] });
  })
);

router.post(
  '/request-password-reset',
  authLimiter,
  verifyCaptcha('request_password_reset'),
  validate(requestResetSchema),
  asyncHandler(async (req, res) => {
    const identifier = req.body.identifier.trim();
    const userRes = await pool.query(
      `SELECT user_id FROM users
       WHERE LOWER(email) = LOWER($1) OR phone = $1
       LIMIT 1`,
      [identifier]
    );

    if (userRes.rowCount > 0) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = sha256Hex(rawToken);
      await pool.query(
        `UPDATE users
         SET password_reset_token_hash = $1,
             password_reset_expires_at = NOW() + INTERVAL '15 minutes',
             updated_at = NOW()
         WHERE user_id = $2`,
        [tokenHash, userRes.rows[0].user_id]
      );
      logSecurityEvent('PASSWORD_RESET_REQUESTED', {
        ip: req.ip,
        userId: userRes.rows[0].user_id,
      });
    }

    res.json({
      message: 'If a matching account exists, a password reset token has been generated (expires in 15 minutes).',
    });
  })
);

router.post(
  '/reset-password',
  authLimiter,
  verifyCaptcha('reset_password'),
  validate(resetPasswordSchema),
  asyncHandler(async (req, res) => {
    const tokenHash = sha256Hex(req.body.token);
    const passwordHash = await bcrypt.hash(req.body.new_password, env.bcryptRounds);

    const result = await pool.query(
      `UPDATE users
       SET password_hash = $1,
           password_reset_token_hash = NULL,
           password_reset_expires_at = NULL,
           updated_at = NOW()
       WHERE password_reset_token_hash = $2
         AND password_reset_expires_at > NOW()
       RETURNING user_id`,
      [passwordHash, tokenHash]
    );

    if (result.rowCount === 0) {
      throw new AppError(400, 'Invalid or expired password reset token', 'INVALID_RESET_TOKEN');
    }

    logSecurityEvent('PASSWORD_RESET_COMPLETED', {
      ip: req.ip,
      userId: result.rows[0].user_id,
    });

    res.json({ reset: true });
  })
);

router.post(
  '/login',
  authLimiter,
  verifyCaptcha('login'),
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const rawIdentifier = (
      req.body.identifier ||
      req.body.email ||
      req.body.phone ||
      ''
    ).trim();
    const { password } = req.body;

    const result = await pool.query(
      `SELECT user_id, full_name, email, phone, password_hash, role, email_verified, fcm_token, token_version, created_at
       FROM users
       WHERE LOWER(email) = LOWER($1) OR phone = $1
       LIMIT 1`,
      [rawIdentifier]
    );

    if (result.rowCount === 0) {
      logSecurityEvent(
        'LOGIN_FAILED',
        { ip: req.ip, reason: 'USER_NOT_FOUND' },
        'warn'
      );
      throw new AppError(401, 'Invalid credentials', 'INVALID_CREDENTIALS');
    }

    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      logSecurityEvent(
        'LOGIN_FAILED',
        { ip: req.ip, userId: user.user_id, reason: 'BAD_PASSWORD' },
        'warn'
      );
      throw new AppError(401, 'Invalid credentials', 'INVALID_CREDENTIALS');
    }

    if (env.requireEmailVerification && user.email && !user.email_verified) {
      logSecurityEvent(
        'LOGIN_BLOCKED_UNVERIFIED',
        { ip: req.ip, userId: user.user_id },
        'warn'
      );
      throw new AppError(403, 'Email verification required before login', 'EMAIL_NOT_VERIFIED');
    }

    const safeUser = {
      user_id: user.user_id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      email_verified: user.email_verified,
      fcm_token: user.fcm_token,
      created_at: user.created_at,
    };

    logSecurityEvent('LOGIN_SUCCESS', {
      ip: req.ip,
      userId: safeUser.user_id,
      role: safeUser.role,
    });

    const token = signToken({ ...safeUser, token_version: user.token_version ?? 1 });
    const v2PatientToken =
      safeUser.role === 'PATIENT'
        ? signRoleAccessToken({
            user: { ...safeUser, token_version: user.token_version ?? 1 },
            mfaVerified: false,
          })
        : undefined;
    res.json({
      token,
      ...(v2PatientToken ? { v2_patient_token: v2PatientToken } : {}),
      user: safeUser,
    });
  })
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT user_id, full_name, email, phone, role, email_verified, fcm_token, created_at
       FROM users
       WHERE user_id = $1`,
      [req.user.user_id]
    );

    if (result.rowCount === 0) {
      throw new AppError(404, 'User not found', 'NOT_FOUND');
    }

    const user = result.rows[0];
    let pharmacy = null;
    if (user.role === 'PHARMACIST') {
      const pharmRes = await pool.query(
        `SELECT * FROM pharmacies WHERE owner_id = $1`,
        [user.user_id]
      );
      pharmacy = pharmRes.rows[0] || null;
    }

    res.json({ user, pharmacy });
  })
);

const saveFcmHandler = asyncHandler(async (req, res) => {
  const { fcm_token } = req.body;
  const result = await pool.query(
    `UPDATE users
     SET fcm_token = $1, updated_at = NOW()
     WHERE user_id = $2
     RETURNING user_id, full_name, email, phone, role, fcm_token`,
    [fcm_token, req.user.user_id]
  );

  if (result.rowCount === 0) {
    throw new AppError(404, 'User not found', 'NOT_FOUND');
  }

  res.json({ user: result.rows[0] });
});

router.put('/fcm-token', authenticate, validate(fcmSchema), saveFcmHandler);
router.post('/fcm-token', authenticate, validate(fcmSchema), saveFcmHandler);

module.exports = router;
