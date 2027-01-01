const pool = require('../db/pool');
const { verifyRoleAccessToken } = require('../services/v2Auth.service');
const { AppError } = require('../utils/errors');

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    throw new AppError(401, 'Missing Bearer authorization header', 'UNAUTHORIZED');
  }
  const token = header.slice(7).trim();
  if (!token) {
    throw new AppError(401, 'Empty Bearer token', 'UNAUTHORIZED');
  }
  return token;
}

function createRoleAuthMiddleware(
  expectedRole,
  { requireMfa = false, allowedScopes = ['PORTAL_ACTIVE'] } = {}
) {
  return async (req, _res, next) => {
    try {
      const token = extractBearerToken(req);
      const { user, claims } = await verifyRoleAccessToken(expectedRole, token);

      const scope = claims.token_scope || 'PORTAL_ACTIVE';
      if (allowedScopes && !allowedScopes.includes(scope)) {
        return next(
          new AppError(
            403,
            `Token scope ${scope} is not authorized for this endpoint.`,
            'INSUFFICIENT_TOKEN_SCOPE'
          )
        );
      }

      if (requireMfa && claims.mfa_verified !== true) {
        return next(
          new AppError(403, 'Multi-factor authentication is required', 'MFA_REQUIRED')
        );
      }

      req.v2User = user;
      req.v2Claims = claims;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

const requirePatientAuth = createRoleAuthMiddleware('PATIENT', { requireMfa: false });
const requireDoctorAuth = createRoleAuthMiddleware('DOCTOR', {
  requireMfa: true,
  allowedScopes: ['PORTAL_ACTIVE'],
});
const requireDoctorStatusAuth = createRoleAuthMiddleware('DOCTOR', {
  requireMfa: false,
  allowedScopes: ['APPLICANT_STATUS_ONLY', 'MFA_SETUP_ONLY', 'PORTAL_ACTIVE'],
});
const requireAdminAuth = createRoleAuthMiddleware('ADMIN', { requireMfa: true });

async function requireVerifiedDoctor(req, _res, next) {
  try {
    if (!req.v2User || req.v2User.role !== 'DOCTOR') {
      return next(new AppError(403, 'Doctor/hospital staff account required', 'FORBIDDEN'));
    }

    const docRes = await pool.query(
      `SELECT d.*, h.status AS hospital_status, h.hospital_code, h.name AS hospital_name,
              s.employment_status AS directory_employment_status,
              s.valid_from AS directory_valid_from,
              s.valid_until AS directory_valid_until
         FROM doctor_profiles d
         LEFT JOIN hospitals h ON h.id = d.hospital_id
         LEFT JOIN hospital_staff_directory s ON s.id = d.hospital_staff_directory_id
        WHERE d.user_id = $1
        LIMIT 1`,
      [req.v2User.user_id]
    );
    if (docRes.rowCount === 0) {
      return next(
        new AppError(403, 'Hospital staff profile not found', 'DOCTOR_NOT_VERIFIED')
      );
    }

    const profile = docRes.rows[0];
    if (profile.verification_status !== 'APPROVED' || !profile.doctor_login_id) {
      return next(
        new AppError(
          403,
          `Account status is ${profile.verification_status}. Approved status and issued Login ID are required.`,
          'DOCTOR_NOT_VERIFIED'
        )
      );
    }
    if (!profile.hospital_id || profile.hospital_status !== 'ACTIVE') {
      return next(
        new AppError(
          403,
          'Affiliated hospital is inactive or suspended.',
          'HOSPITAL_SUSPENDED'
        )
      );
    }

    if (
      profile.hospital_staff_directory_id &&
      profile.directory_employment_status &&
      profile.directory_employment_status !== 'ACTIVE'
    ) {
      await pool.query(
        'UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1',
        [req.v2User.user_id]
      );
      return next(
        new AppError(
          403,
          `Access revoked: hospital employment status is ${profile.directory_employment_status}.`,
          'ACCESS_REVOKED_HOSPITAL_DIRECTORY'
        )
      );
    }

    req.doctorProfile = profile;
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireRxSigningAuthority(allowedAuthorities = ['FULL_RX', 'DENTAL_RX']) {
  return (req, _res, next) => {
    if (!req.doctorProfile) {
      return next(
        new AppError(403, 'Verified hospital staff profile required', 'DOCTOR_NOT_VERIFIED')
      );
    }
    const auth = req.doctorProfile.rx_authority || 'NONE';
    if (!allowedAuthorities.includes(auth)) {
      return next(
        new AppError(
          403,
          `Role ${req.doctorProfile.role_code}/${req.doctorProfile.clinical_subtype} (${auth}) is not permitted to perform this Rx action.`,
          'RX_AUTHORITY_FORBIDDEN'
        )
      );
    }
    return next();
  };
}

function requirePortalScopes(allowedScopes = []) {
  return (req, _res, next) => {
    if (!req.doctorProfile) {
      return next(
        new AppError(403, 'Verified hospital staff profile required', 'DOCTOR_NOT_VERIFIED')
      );
    }
    const scope = req.doctorProfile.portal_access_scope || '';
    if (!allowedScopes.includes(scope)) {
      return next(
        new AppError(
          403,
          `Portal scope ${scope} is not authorized for this resource.`,
          'PORTAL_SCOPE_FORBIDDEN'
        )
      );
    }
    return next();
  };
}

function requireHospitalAdminScope() {
  return (req, _res, next) => {
    if (!req.doctorProfile) {
      return next(
        new AppError(403, 'Verified hospital staff profile required', 'DOCTOR_NOT_VERIFIED')
      );
    }
    if (
      req.doctorProfile.role_code !== 'HOSPITAL_ADMIN' ||
      req.doctorProfile.portal_access_scope !== 'HOSPITAL_DIRECTORY_ADMIN'
    ) {
      return next(
        new AppError(
          403,
          'Hospital Directory Admin role required.',
          'HOSPITAL_ADMIN_REQUIRED'
        )
      );
    }
    if (!req.doctorProfile.hospital_id) {
      return next(
        new AppError(403, 'Hospital Admin is not scoped to an active hospital', 'INVALID_HOSPITAL')
      );
    }
    if (
      req.params &&
      req.params.hospitalId &&
      req.params.hospitalId !== req.doctorProfile.hospital_id
    ) {
      return next(
        new AppError(
          403,
          'Cannot access or modify another hospital directory.',
          'CROSS_HOSPITAL_FORBIDDEN'
        )
      );
    }
    req.scopedHospitalId = req.doctorProfile.hospital_id;
    return next();
  };
}

module.exports = {
  extractBearerToken,
  requirePatientAuth,
  requireDoctorAuth,
  requireDoctorStatusAuth,
  requireVerifiedDoctor,
  requireRxSigningAuthority,
  requirePortalScopes,
  requireHospitalAdminScope,
  requireAdminAuth,
};
