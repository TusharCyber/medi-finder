const { AppError } = require('../utils/errors');

/**
 * Lean 4-Role Hospital Model (Data-Minimized per DPDP Rules 2025 Rule 6(1)(b)).
 * All medical specialties (Cardiology, Nephrology, Pulmonology, etc.) live under
 * DOCTOR / PHYSICIAN via department, designation_title, and qualifications.
 */
const LEAN_ROLE_SPECS = Object.freeze([
  {
    role_code: 'DOCTOR',
    clinical_subtype: 'PHYSICIAN',
    label: 'Physician / Specialist Doctor',
    description: 'All MBBS/MD/MS/DM/MCh specialties, Consultants, Residents, Medical Officers, licensed Faculty',
    registry_type: 'NMC_SMC',
    registry_required: true,
    rx_authority: 'FULL_RX',
    portal_access_scope: 'CLINICAL_RX',
    login_id_prefix: 'MFR-DOC-',
  },
  {
    role_code: 'DOCTOR',
    clinical_subtype: 'DENTIST',
    label: 'Dental Surgeon / Dentist',
    description: 'Licensed BDS/MDS Dental practitioners',
    registry_type: 'DENTAL_COUNCIL',
    registry_required: true,
    rx_authority: 'DENTAL_RX',
    portal_access_scope: 'CLINICAL_DENTAL',
    login_id_prefix: 'MFR-DEN-',
  },
  {
    role_code: 'CLINICAL_SUPPORT',
    clinical_subtype: 'PA',
    label: 'Physician Assistant',
    description: 'Assists physicians; can draft prescriptions only (cannot sign)',
    registry_type: 'NONE',
    registry_required: false,
    rx_authority: 'DRAFT_ONLY',
    portal_access_scope: 'CLINICAL_ASSIST',
    login_id_prefix: 'MFR-SUP-',
  },
  {
    role_code: 'CLINICAL_SUPPORT',
    clinical_subtype: 'NURSE',
    label: 'Registered Nurse / Ward In-Charge',
    description: 'RN, ANM/GNM, Nursing Supervisors (no prescription signing authority)',
    registry_type: 'NURSING_COUNCIL',
    registry_required: true,
    rx_authority: 'NONE',
    portal_access_scope: 'NURSING_VIEW',
    login_id_prefix: 'MFR-SUP-',
  },
  {
    role_code: 'CLINICAL_SUPPORT',
    clinical_subtype: 'FRONT_DESK',
    label: 'Front Desk / Ward Secretary',
    description: 'Reception, Guest Relations, Ward Secretary (no clinical Rx access)',
    registry_type: 'NONE',
    registry_required: false,
    rx_authority: 'NONE',
    portal_access_scope: 'FRONT_OFFICE',
    login_id_prefix: 'MFR-SUP-',
  },
  {
    role_code: 'HOSPITAL_PHARMACIST',
    clinical_subtype: 'PHARMACIST',
    label: 'Hospital Pharmacist',
    description: 'Senior, Clinical, and Hospital Dispensing Pharmacists',
    registry_type: 'PHARMACY_COUNCIL',
    registry_required: true,
    rx_authority: 'NONE',
    portal_access_scope: 'PHARMACY_OPS',
    login_id_prefix: 'MFR-HPH-',
  },
  {
    role_code: 'HOSPITAL_ADMIN',
    clinical_subtype: 'HOSPITAL_ADMIN',
    label: 'Hospital Directory Admin',
    description: 'Manages hospital staff directory, invite codes, and instant offboarding',
    registry_type: 'NONE',
    registry_required: false,
    rx_authority: 'NONE',
    portal_access_scope: 'HOSPITAL_DIRECTORY_ADMIN',
    login_id_prefix: 'MFR-HAD-',
  },
]);

const ALLOWED_ROLE_CODES = Object.freeze([
  'DOCTOR',
  'CLINICAL_SUPPORT',
  'HOSPITAL_PHARMACIST',
  'HOSPITAL_ADMIN',
]);

const ALLOWED_CLINICAL_SUBTYPES = Object.freeze([
  'PHYSICIAN',
  'DENTIST',
  'PA',
  'NURSE',
  'FRONT_DESK',
  'PHARMACIST',
  'HOSPITAL_ADMIN',
]);

function getRoleSpec(roleCode, clinicalSubtype) {
  const rc = String(roleCode || 'DOCTOR').trim().toUpperCase();
  const cs = String(clinicalSubtype || 'PHYSICIAN').trim().toUpperCase();
  const spec = LEAN_ROLE_SPECS.find(
    (s) => s.role_code === rc && s.clinical_subtype === cs
  );
  if (!spec) {
    throw new AppError(
      400,
      `Unsupported hospital role combination (${rc}/${cs}).`,
      'INVALID_ROLE_SUBTYPE'
    );
  }
  return spec;
}

function listLeanRolesCatalog() {
  return {
    roles: ALLOWED_ROLE_CODES,
    subtypes: LEAN_ROLE_SPECS.map((s) => ({ ...s })),
  };
}

function claimsSpecialtyQualification({
  primaryQualification,
  additionalQualifications,
  qualification,
}) {
  if (Array.isArray(additionalQualifications) && additionalQualifications.length > 0) {
    return true;
  }
  const combined = `${primaryQualification || ''} ${qualification || ''}`.toUpperCase();
  return /\b(MD|MS|DM|MCH|DNB|MDS)\b/.test(combined);
}

module.exports = {
  LEAN_ROLE_SPECS,
  ALLOWED_ROLE_CODES,
  ALLOWED_CLINICAL_SUBTYPES,
  getRoleSpec,
  listLeanRolesCatalog,
  claimsSpecialtyQualification,
};
