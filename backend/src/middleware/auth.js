const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { AppError } = require('../utils/errors');

const ROLES = ['PATIENT', 'CAREGIVER', 'PHARMACIST', 'ADMIN'];

function authenticate(req, _res, next) {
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
