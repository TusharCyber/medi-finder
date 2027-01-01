const env = require('../../config/env');

function norm(val) {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function normKey(val) {
  return String(val || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function stripDrPrefix(name) {
  return norm(name)
    .replace(/^(DR\.?|MR\.?|MS\.?|MRS\.?|PROF\.?)\s+/i, '')
    .trim();
}

function qualificationTokens(qual) {
  return norm(qual)
    .split(/[^A-Z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function normalizeQualList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((q) => norm(q))
    .filter(Boolean);
}

const DEV_REGISTRY_RECORDS = [
  {
    regNumber: 'TNMC-54321',
    registryType: 'NMC_SMC',
    stateCouncil: 'Tamil Nadu Medical Council',
    fullName: 'Dr. Kavya Krishnan',
    primaryQualification: 'MBBS',
    additionalQualifications: ['MD (General Medicine)', 'DM (Cardiology)'],
    qualification: 'MBBS, MD (General Medicine), DM (Cardiology)',
    status: 'ACTIVE',
  },
  {
    regNumber: 'TNMC-99214',
    registryType: 'NMC_SMC',
    stateCouncil: 'Tamil Nadu Medical Council',
    fullName: 'Dr. Arjun Karthik',
    primaryQualification: 'MBBS',
    additionalQualifications: [],
    qualification: 'MBBS',
    status: 'ACTIVE',
  },
  {
    regNumber: 'TNMC-2026-1001',
    registryType: 'NMC_SMC',
    stateCouncil: 'Tamil Nadu Medical Council',
    fullName: 'Dr. Meera Subramanian',
    primaryQualification: 'MBBS',
    additionalQualifications: ['MD (General Medicine)'],
    qualification: 'MBBS, MD (General Medicine)',
    status: 'ACTIVE',
  },
  {
    regNumber: 'TNMC-2026-1002',
    registryType: 'NMC_SMC',
    stateCouncil: 'Tamil Nadu Medical Council',
    fullName: 'Dr. Siddharth Rao',
    primaryQualification: 'MBBS',
    additionalQualifications: ['MD (General Medicine)', 'DM (Nephrology)'],
    qualification: 'MBBS, MD (General Medicine), DM (Nephrology)',
    status: 'ACTIVE',
  },
  {
    regNumber: 'TNMC-RESIGNED-1',
    registryType: 'NMC_SMC',
    stateCouncil: 'Tamil Nadu Medical Council',
    fullName: 'Dr. Former Staff',
    primaryQualification: 'MBBS',
    additionalQualifications: [],
    qualification: 'MBBS',
    status: 'ACTIVE',
  },
  {
    regNumber: 'KA-DOC-77889',
    registryType: 'NMC_SMC',
    stateCouncil: 'Karnataka Medical Council',
    fullName: 'Dr. Storage Check',
    primaryQualification: 'MBBS',
    additionalQualifications: [],
    qualification: 'MBBS',
    status: 'ACTIVE',
  },
  {
    regNumber: 'TNMC-2026-8888',
    registryType: 'NMC_SMC',
    stateCouncil: 'Tamil Nadu Medical Council',
    fullName: 'Dr. Priya Ramanathan',
    primaryQualification: 'MBBS',
    additionalQualifications: ['DNB (Pediatrics)'],
    qualification: 'MBBS, DNB (Pediatrics)',
    status: 'ACTIVE',
  },
  {
    regNumber: 'DCI-2026-2001',
    registryType: 'DENTAL_COUNCIL',
    stateCouncil: 'Tamil Nadu Dental Council',
    fullName: 'Dr. Sneha Dental',
    primaryQualification: 'BDS',
    additionalQualifications: ['MDS (Orthodontics)'],
    qualification: 'BDS, MDS (Orthodontics)',
    status: 'ACTIVE',
  },
  {
    regNumber: 'TNNMC-2026-3001',
    registryType: 'NURSING_COUNCIL',
    stateCouncil: 'Tamil Nadu Nurses and Midwives Council',
    fullName: 'Divya Nurse',
    primaryQualification: 'B.Sc Nursing',
    additionalQualifications: [],
    qualification: 'B.Sc Nursing',
    status: 'ACTIVE',
  },
  {
    regNumber: 'TNPC-2026-4001',
    registryType: 'PHARMACY_COUNCIL',
    stateCouncil: 'Tamil Nadu Pharmacy Council',
    fullName: 'Karthik Pharmacist',
    primaryQualification: 'B.Pharm',
    additionalQualifications: [],
    qualification: 'B.Pharm',
    status: 'ACTIVE',
  },
  {
    regNumber: 'BLACKLISTED-999',
    registryType: 'NMC_SMC',
    stateCouncil: 'Tamil Nadu Medical Council',
    fullName: 'Dr. Blacklisted Fraud',
    primaryQualification: 'MBBS',
    additionalQualifications: [],
    qualification: 'MBBS',
    status: 'BLACKLISTED',
    blacklistReason: 'Registration suspended by State Medical Council disciplinary order.',
  },
];

class MedicalRegistryAdapter {
  async verifyRegistration(/* { regNumber, stateCouncil, fullName, qualification, primaryQualification, additionalQualifications, registryType } */) {
    throw new Error('MedicalRegistryAdapter.verifyRegistration() not implemented');
  }

  async checkBlacklist(/* { regNumber, stateCouncil, fullName } */) {
    throw new Error('MedicalRegistryAdapter.checkBlacklist() not implemented');
  }

  // Upgrade hook for National Medical Register (NMR) / Unified Professional ID Registry (UPIR)
  async verifyWithNationalRegister(/* { regNumber, stateCouncil, registryType } */) {
    return { supported: false, status: 'UNAVAILABLE', record: null };
  }
}

class SeededMedicalRegistryAdapter extends MedicalRegistryAdapter {
  async verifyRegistration({
    regNumber,
    stateCouncil,
    fullName,
    qualification,
    primaryQualification,
    additionalQualifications = [],
    registryType = 'NMC_SMC',
  }) {
    const regNorm = normKey(regNumber);
    if (regNorm === 'UNAVAILABLE503') {
      return {
        status: 'UNAVAILABLE',
        registryRecord: null,
        mismatchReasons: ['Statutory council registry timed out or is unavailable.'],
      };
    }

    const match = DEV_REGISTRY_RECORDS.find((r) => normKey(r.regNumber) === regNorm);
    if (!match) {
      return {
        status: 'NOT_FOUND',
        registryRecord: null,
        mismatchReasons: ['Registration number was not found in the statutory council registry.'],
      };
    }

    if (match.status === 'BLACKLISTED') {
      return {
        status: 'BLACKLISTED',
        registryRecord: match,
        mismatchReasons: [match.blacklistReason || 'Practitioner registration is blacklisted/suspended.'],
      };
    }

    const mismatches = [];
    if (registryType && match.registryType && norm(match.registryType) !== norm(registryType)) {
      mismatches.push(
        `Registration belongs to ${match.registryType}, not required ${registryType}.`
      );
    }
    if (norm(match.stateCouncil) !== norm(stateCouncil)) {
      mismatches.push('State council does not match registry record.');
    }
    if (stripDrPrefix(match.fullName) !== stripDrPrefix(fullName)) {
      mismatches.push('Applicant full name does not match statutory council registry record.');
    }

    // Check primary qualification
    const claimedPrimary = primaryQualification || qualification || '';
    const regPrimaryTokens = qualificationTokens(match.primaryQualification || match.qualification);
    const subPrimaryTokens = qualificationTokens(claimedPrimary);
    const primaryMatches =
      regPrimaryTokens.length > 0 && regPrimaryTokens.some((q) => subPrimaryTokens.includes(q));
    if (!primaryMatches) {
      mismatches.push('Primary qualification does not match statutory council registry record.');
    }

    // Check additional / specialty qualifications (catches e.g. MBBS-only claiming DM Cardiology)
    const regAddNorm = normalizeQualList(match.additionalQualifications || []);
    const subAddNorm = normalizeQualList(additionalQualifications || []);
    for (const claimedAdd of subAddNorm) {
      const covered = regAddNorm.some(
        (rAdd) => rAdd === claimedAdd || rAdd.includes(claimedAdd) || claimedAdd.includes(rAdd)
      );
      if (!covered) {
        mismatches.push(
          `Additional/specialty qualification "${claimedAdd}" is not registered on the statutory council record.`
        );
      }
    }

    // Also inspect combined qualification string for specialist degrees (MD/MS/DM/MCh/DNB/MDS)
    if (subAddNorm.length === 0 && qualification) {
      const claimedSpecs = norm(qualification).match(/\b(MD|MS|DM|MCH|DNB|MDS)\b/g) || [];
      const regSpecs = norm(match.qualification || '').match(/\b(MD|MS|DM|MCH|DNB|MDS)\b/g) || [];
      for (const spec of claimedSpecs) {
        if (!regSpecs.includes(spec)) {
          mismatches.push(
            `Claimed specialty qualification (${spec}) is not present in the statutory council record.`
          );
        }
      }
    }

    if (mismatches.length > 0) {
      return {
        status: 'MISMATCH',
        registryRecord: match,
        mismatchReasons: mismatches,
      };
    }

    return {
      status: 'MATCHED',
      registryRecord: match,
      mismatchReasons: [],
    };
  }

  async checkBlacklist({ regNumber, stateCouncil, fullName }) {
    const regNorm = normKey(regNumber);
    if (regNorm === 'UNAVAILABLE503') {
      return { status: 'UNAVAILABLE', reason: 'Registry blacklist check unavailable.' };
    }
    const match = DEV_REGISTRY_RECORDS.find(
      (r) => normKey(r.regNumber) === regNorm && r.status === 'BLACKLISTED'
    );
    if (match) {
      return {
        status: 'BLACKLISTED',
        reason: match.blacklistReason || 'Suspended / blacklisted registration.',
      };
    }
    const nameBlacklist = DEV_REGISTRY_RECORDS.find(
      (r) =>
        r.status === 'BLACKLISTED' &&
        stripDrPrefix(r.fullName) === stripDrPrefix(fullName) &&
        norm(r.stateCouncil) === norm(stateCouncil)
    );
    if (nameBlacklist) {
      return {
        status: 'BLACKLISTED',
        reason: nameBlacklist.blacklistReason || 'Matched council blacklist.',
      };
    }
    return { status: 'CLEAR', reason: null };
  }
}

class ProductionMedicalRegistryAdapter extends MedicalRegistryAdapter {
  async verifyRegistration() {
    // Production NMC IMR / NMR / DCI / INC / PCI API connector goes here.
    // Fails closed until an authorized production registry endpoint is configured.
    return {
      status: 'UNAVAILABLE',
      registryRecord: null,
      mismatchReasons: ['Official statutory council registry API credentials not configured in environment.'],
    };
  }

  async checkBlacklist() {
    return {
      status: 'UNAVAILABLE',
      reason: 'Official council disciplinary registry endpoint not configured.',
    };
  }
}

function getMedicalRegistryAdapter() {
  if (
    env.nodeEnv === 'production' &&
    process.env.NMC_REGISTRY_API_URL &&
    process.env.NMC_REGISTRY_API_KEY
  ) {
    return new ProductionMedicalRegistryAdapter();
  }
  if (env.nodeEnv === 'production' && process.env.ALLOW_SEEDED_REGISTRY_IN_PROD !== 'true') {
    return new ProductionMedicalRegistryAdapter();
  }
  return new SeededMedicalRegistryAdapter();
}

module.exports = {
  MedicalRegistryAdapter,
  SeededMedicalRegistryAdapter,
  ProductionMedicalRegistryAdapter,
  getMedicalRegistryAdapter,
  DEV_REGISTRY_RECORDS,
};
