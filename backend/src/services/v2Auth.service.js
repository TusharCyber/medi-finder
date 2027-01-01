const jwt = require('jsonwebtoken');
const env = require('../config/env');
const pool = require('../db/pool');
const { AppError } = require('../utils/errors');

function getRoleAuthConfig(role) {
  switch (role) {
    case 'PATIENT':
      return {
        role: 'PATIENT',
        secret: env.jwtSecretPatient,
        issuer: 'medifind-v2-patient',
        audience: 'medifind.patient',
        accessTtl: env.v2AccessTtlPatient,
      };
    case 'DOCTOR':
      return {
        role: 'DOCTOR',
        secret: env.jwtSecretDoctor,
        issuer: 'medifind-v2-doctor',
        audience: 'medifind.doctor',
        accessTtl: env.v2AccessTtlDoctor,
      };
    case 'ADMIN':
      return {
        role: 'ADMIN',
        secret: env.jwtSecretAdmin,
        issuer: 'medifind-v2-admin',
        audience: 'medifind.admin',
        accessTtl: env.v2AccessTtlAdmin,
      };
    default:
      throw new Error(`Unsupported V2 auth role: ${role}`);
  }
}

function signRoleAccessToken({
  user,
  mfaVerified = false,
  tokenScope = 'PORTAL_ACTIVE',
  hospitalClaims = null,
}) {
  const cfg = getRoleAuthConfig(user.role);
  return jwt.sign(
    {
      sub: String(user.user_id),
      user_id: user.user_id,
      role: cfg.role,
      token_version: user.token_version ?? 1,
      mfa_verified: Boolean(mfaVerified),
      token_use: 'access',
      token_scope: tokenScope,
      ...(hospitalClaims ? hospitalClaims : {}),
    },
    cfg.secret,
    {
      algorithm: 'HS256',
      issuer: cfg.issuer,
      audience: cfg.audience,
      expiresIn: tokenScope === 'PORTAL_ACTIVE' ? cfg.accessTtl : '1h',
    }
  );
}

function signMfaChallengeToken({ user, mode = 'verify' }) {
  const cfg = getRoleAuthConfig(user.role);
  return jwt.sign(
    {
      sub: String(user.user_id),
      user_id: user.user_id,
      role: cfg.role,
      token_version: user.token_version ?? 1,
      token_use: 'mfa_challenge',
      mode,
    },
    cfg.secret,
    {
      algorithm: 'HS256',
      issuer: `${cfg.issuer}:mfa`,
      audience: `${cfg.audience}:mfa`,
      expiresIn: '5m',
    }
  );
}

function verifyChallengeToken(expectedRole, token) {
  const cfg = getRoleAuthConfig(expectedRole);
  let payload;
  try {
    payload = jwt.verify(token, cfg.secret, {
      algorithms: ['HS256'],
      issuer: `${cfg.issuer}:mfa`,
      audience: `${cfg.audience}:mfa`,
    });
  } catch (err) {
    if (err && err.name === 'TokenExpiredError') {
      throw new AppError(401, 'MFA challenge expired. Please sign in again.', 'TOKEN_EXPIRED');
    }
    throw new AppError(401, 'Invalid or expired MFA challenge token', 'INVALID_MFA_CHALLENGE');
  }

  if (
    !payload ||
    payload.role !== expectedRole ||
    payload.token_use !== 'mfa_challenge'
  ) {
    throw new AppError(401, 'Invalid MFA challenge claims', 'INVALID_MFA_CHALLENGE');
  }
  return payload;
}

async function verifyRoleAccessToken(expectedRole, token) {
  const cfg = getRoleAuthConfig(expectedRole);
  let payload;
  try {
    payload = jwt.verify(token, cfg.secret, {
      algorithms: ['HS256'],
      issuer: cfg.issuer,
      audience: cfg.audience,
    });
  } catch (err) {
    if (err && err.name === 'TokenExpiredError') {
      throw new AppError(401, 'Session token expired. Please sign in again.', 'TOKEN_EXPIRED');
    }
    throw new AppError(401, 'Invalid or unauthorized session token', 'UNAUTHORIZED');
  }

  if (
    !payload ||
    payload.role !== expectedRole ||
    payload.token_use !== 'access' ||
    !payload.user_id
  ) {
    throw new AppError(401, 'Invalid token claims for this portal', 'UNAUTHORIZED');
  }

  const userRes = await pool.query(
    `SELECT user_id, full_name, email, phone, role, status, deleted_at, mfa_enabled, token_version
       FROM users
      WHERE user_id = $1`,
    [payload.user_id]
  );
  if (userRes.rowCount === 0) {
    throw new AppError(401, 'Account not found', 'UNAUTHORIZED');
  }

  const user = userRes.rows[0];
  if (user.role !== expectedRole) {
    throw new AppError(403, 'Portal access denied for this role', 'FORBIDDEN');
  }
  if (user.status !== 'ACTIVE' || user.deleted_at !== null) {
    throw new AppError(401, 'Account is inactive or deleted', 'ACCOUNT_INACTIVE');
  }
  if ((user.token_version ?? 1) !== (payload.token_version ?? 1)) {
    throw new AppError(401, 'Session has been revoked. Please sign in again.', 'TOKEN_REVOKED');
  }

  return { user, claims: payload };
}

function signApplicationStatusToken({ userId, applicationRef }) {
  const cfg = getRoleAuthConfig('DOCTOR');
  return jwt.sign(
    {
      sub: String(userId),
      user_id: userId,
      application_ref: applicationRef,
      role: 'DOCTOR',
      token_use: 'application_status',
      token_scope: 'APPLICANT_STATUS_ONLY',
    },
    cfg.secret,
    {
      algorithm: 'HS256',
      issuer: `${cfg.issuer}:status`,
      audience: `${cfg.audience}:status`,
      expiresIn: '24h',
    }
  );
}

function verifyApplicationStatusToken(token) {
  const cfg = getRoleAuthConfig('DOCTOR');
  let payload;
  try {
    payload = jwt.verify(token, cfg.secret, {
      algorithms: ['HS256'],
      issuer: `${cfg.issuer}:status`,
      audience: `${cfg.audience}:status`,
    });
  } catch (err) {
    if (err && err.name === 'TokenExpiredError') {
      throw new AppError(401, 'Status token expired', 'TOKEN_EXPIRED');
    }
    throw new AppError(401, 'Invalid or expired application status token', 'UNAUTHORIZED');
  }
  if (!payload || payload.token_use !== 'application_status' || !payload.application_ref) {
    throw new AppError(401, 'Invalid application status claims', 'UNAUTHORIZED');
  }
  return payload;
}

module.exports = {
  getRoleAuthConfig,
  signRoleAccessToken,
  signMfaChallengeToken,
  verifyChallengeToken,
  verifyRoleAccessToken,
  signApplicationStatusToken,
  verifyApplicationStatusToken,
};
