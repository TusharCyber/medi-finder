const env = require('../../config/env');

function norm(val) {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function stripTitle(name) {
  return norm(name)
    .replace(/^(DR\.?|MR\.?|MS\.?|MRS\.?|PROF\.?)\s+/i, '')
    .trim();
}

class HospitalDirectoryAdapter {
  async lookupStaff(/* { client, hospitalRow, staffEmployeeId, applicant, userId } */) {
    throw new Error('HospitalDirectoryAdapter.lookupStaff() not implemented');
  }
}

class InternalDbHospitalDirectoryAdapter extends HospitalDirectoryAdapter {
  async lookupStaff({ client, hospitalRow, staffEmployeeId, applicant, userId }) {
    if (!hospitalRow || hospitalRow.status !== 'ACTIVE') {
      return {
        hospitalDbStatus: 'UNAVAILABLE',
        staffRecord: null,
        employeeClaimed: false,
        mismatchReasons: ['Selected hospital is missing or suspended.'],
      };
    }

    const empId = String(staffEmployeeId || '').trim();
    if (!empId) {
      return {
        hospitalDbStatus: 'NOT_FOUND',
        staffRecord: null,
        employeeClaimed: false,
        mismatchReasons: ['Hospital staff employee ID is required for directory lookup.'],
      };
    }

    const dirRes = await client.query(
      `SELECT *
         FROM hospital_staff_directory
        WHERE hospital_id = $1
          AND UPPER(TRIM(staff_employee_id)) = UPPER(TRIM($2))
        LIMIT 1`,
      [hospitalRow.id, empId]
    );

    if (dirRes.rowCount === 0) {
      return {
        hospitalDbStatus: 'NOT_FOUND',
        staffRecord: null,
        employeeClaimed: false,
        mismatchReasons: [
          `Staff employee ID "${empId}" was not found in ${hospitalRow.hospital_code} directory.`,
        ],
      };
    }

    const staff = dirRes.rows[0];
    const now = Date.now();
    const validFromMs = staff.valid_from ? new Date(staff.valid_from).getTime() : null;
    const validUntilMs = staff.valid_until ? new Date(staff.valid_until).getTime() : null;

    if (
      staff.employment_status !== 'ACTIVE' ||
      (validFromMs && now < validFromMs) ||
      (validUntilMs && now > validUntilMs)
    ) {
      return {
        hospitalDbStatus: 'INACTIVE_EMPLOYMENT',
        staffRecord: staff,
        employeeClaimed: false,
        mismatchReasons: [
          `Hospital employment status for "${empId}" is ${staff.employment_status} (must be ACTIVE within validity dates).`,
        ],
      };
    }

    // Check if staff directory record is already claimed by another APPROVED account
    const claimedRes = await client.query(
      `SELECT doctor_id
         FROM doctor_profiles
        WHERE verification_status = 'APPROVED'
          AND user_id <> $1
          AND (
            hospital_staff_directory_id = $2
            OR (hospital_id = $3 AND UPPER(TRIM(hospital_staff_id_ref)) = UPPER(TRIM($4)))
          )
        LIMIT 1`,
      [userId, staff.id, hospitalRow.id, empId]
    );
    if (claimedRes.rowCount > 0) {
      return {
        hospitalDbStatus: 'MISMATCH',
        staffRecord: staff,
        employeeClaimed: true,
        mismatchReasons: [
          `Hospital employee ID "${empId}" is already claimed by another approved staff account.`,
        ],
      };
    }

    // Role / clinical subtype match
    if (
      norm(staff.role_code) !== norm(applicant.roleCode) ||
      norm(staff.clinical_subtype) !== norm(applicant.clinicalSubtype)
    ) {
      return {
        hospitalDbStatus: 'ROLE_MISMATCH',
        staffRecord: staff,
        employeeClaimed: false,
        mismatchReasons: [
          `Role/subtype mismatch: applicant requested ${applicant.roleCode}/${applicant.clinicalSubtype}, but hospital directory assigns ${staff.role_code}/${staff.clinical_subtype}.`,
        ],
      };
    }

    const mismatchReasons = [];
    if (stripTitle(staff.full_name) !== stripTitle(applicant.fullName)) {
      mismatchReasons.push(
        `Applicant name "${applicant.fullName}" does not match hospital directory name "${staff.full_name}".`
      );
    }

    if (
      applicant.department &&
      norm(staff.department) !== norm(applicant.department)
    ) {
      mismatchReasons.push(
        `Department "${applicant.department}" does not match hospital directory "${staff.department}".`
      );
    }

    if (
      staff.council_reg_number &&
      applicant.regNumber &&
      staff.council_reg_number.toUpperCase().replace(/[^A-Z0-9]/g, '') !==
        applicant.regNumber.toUpperCase().replace(/[^A-Z0-9]/g, '')
    ) {
      mismatchReasons.push(
        `Council registration number "${applicant.regNumber}" does not match hospital directory "${staff.council_reg_number}".`
      );
    }

    if (mismatchReasons.length > 0) {
      return {
        hospitalDbStatus: 'MISMATCH',
        staffRecord: staff,
        employeeClaimed: false,
        mismatchReasons,
      };
    }

    return {
      hospitalDbStatus: 'MATCHED',
      staffRecord: staff,
      employeeClaimed: false,
      mismatchReasons: [],
    };
  }
}

class ExternalHrmsApiAdapter extends HospitalDirectoryAdapter {
  async lookupStaff() {
    return {
      hospitalDbStatus: 'UNAVAILABLE',
      staffRecord: null,
      employeeClaimed: false,
      mismatchReasons: [
        'External hospital HRMS API connector is not configured; failing closed.',
      ],
    };
  }
}

function getHospitalDirectoryAdapter(hospitalRow) {
  if (
    hospitalRow &&
    hospitalRow.directory_source === 'EXTERNAL_HRMS_API' &&
    env.nodeEnv === 'production'
  ) {
    return new ExternalHrmsApiAdapter();
  }
  return new InternalDbHospitalDirectoryAdapter();
}

module.exports = {
  HospitalDirectoryAdapter,
  InternalDbHospitalDirectoryAdapter,
  ExternalHrmsApiAdapter,
  getHospitalDirectoryAdapter,
};
