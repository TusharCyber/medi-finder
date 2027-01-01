const { logSecurityEvent } = require('./securityLogger');

class AppError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} message
   * @param {string} [code]
   * @param {unknown} [details]
   */
  constructor(statusCode, message, code = 'APP_ERROR', details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }
}

function errorHandler(err, req, res, _next) {
  // Handle PostgreSQL constraint errors cleanly
  if (err && err.code === '23505') {
    return res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: 'A record with those unique details already exists.',
      },
    });
  }
  if (err && err.code === '23503') {
    return res.status(400).json({
      error: {
        code: 'FOREIGN_KEY_VIOLATION',
        message: 'Referenced resource does not exist.',
      },
    });
  }
  if (err && err.code === '23514') {
    return res.status(409).json({
      error: {
        code: 'CONSTRAINT_VIOLATION',
        message: 'Operation violates stock or data integrity constraints.',
      },
    });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds maximum allowed size.',
      },
    });
  }

  if (err instanceof AppError) {
    if (err.statusCode === 401 || err.statusCode === 403) {
      logSecurityEvent(
        err.statusCode === 401 ? 'AUTH_UNAUTHORIZED_401' : 'RBAC_FORBIDDEN_403',
        {
          ip: req.ip,
          method: req.method,
          path: req.originalUrl,
          userId: req.user?.user_id || null,
          role: req.user?.role || null,
          code: err.code,
          reason: err.message,
        },
        'warn'
      );
    }

    return res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
  }

  if (err && err.name === 'ZodError') {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request payload.',
        details: err.issues || err.errors,
      },
    });
  }

  logSecurityEvent(
    'API_SERVER_ERROR_5XX',
    {
      ip: req.ip,
      method: req.method,
      path: req.originalUrl,
      userId: req.user?.user_id || null,
      errorName: err?.name || 'Error',
      errorMessage: err?.message || 'Unknown error',
    },
    'error'
  );

  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
    },
  });
}

module.exports = { AppError, errorHandler };
