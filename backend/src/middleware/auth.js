const jwt = require('jsonwebtoken');
const env = require('../config/env');
const pool = require('../db/pool');
const { AppError } = require('../utils/errors');

const ROLES = ['PATIENT', 'CAREGIVER', 'PHARMACIST', 'ADMIN'];

async function authenticate(req, _res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return next(new AppError(401, 'Authentication token required', 'UNAUTHORIZED'));
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return next(new AppError(401, 'Authentication token required', 'UNAUTHORIZED'));
  }

  try {
    const payload = jwt.verify(token, env.jwtSecret, {
      algorithms: ['HS256'],
    });
    if (!payload || !payload.user_id || !ROLES.includes(payload.role)) {
      return next(new AppError(401, 'Invalid authentication token claims', 'UNAUTHORIZED'));
    }

    if (typeof payload.token_version === 'number') {
      const userRes = await pool.query(
        `SELECT token_version, status, deleted_at
           FROM users
          WHERE user_id = $1
          LIMIT 1`,
        [payload.user_id]
      );
      if (userRes.rowCount === 0) {
        return next(new AppError(401, 'Account not found', 'UNAUTHORIZED'));
      }
      const row = userRes.rows[0];
      if (row.status !== 'ACTIVE' || row.deleted_at !== null) {
        return next(new AppError(401, 'Account is inactive or deleted', 'ACCOUNT_INACTIVE'));
      }
      if ((row.token_version ?? 1) !== payload.token_version) {
        return next(
          new AppError(401, 'Session has been revoked. Please sign in again.', 'TOKEN_REVOKED')
        );
      }
    }

    req.user = {
      user_id: payload.user_id,
      role: payload.role,
      email: payload.email || null,
      phone: payload.phone || null,
    };
    return next();
  } catch (_err) {
    return next(new AppError(401, 'Invalid or expired authentication token', 'UNAUTHORIZED'));
  }
}

/**
 * Role-based access control middleware.
 * @param {...string} allowedRoles
 */
function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          403,
          `Access denied. Required role: ${allowedRoles.join(' or ')}`,
          'FORBIDDEN'
        )
      );
    }
    return next();
  };
}

module.exports = { ROLES, authenticate, authorize };
