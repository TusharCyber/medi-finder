const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const OTPAuth = require('otpauth');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const pool = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { seedDatabase } = require('../src/db/seed');
const {
  DECISION_JSON_SCHEMA,
  STAGE_ORDER,
  GeminiAiDecisionProvider,
  enforceFailClosedPolicy,
} = require('../src/services/doctorVerificationAgent');
const {
  processNextVerificationJob,
  sweepExpiredVerificationJobs,
} = require('../src/services/verificationWorker');

function makeUniquePdfBase64(tag, extraText = '') {
  return Buffer.from(
    `%PDF-1.4\n% Step 3.5b Test Doc ${tag} ${crypto.randomUUID()}\n${extraText}\n%%EOF`,
    'ascii'
  ).toString('base64');
}

async function loginAdminWith2fa() {
  const loginRes = await request(app)
    .post('/api/v1/auth/admin/login')
    .send({ identifier: 'admin@medifind.local', password: 'Password123!' });
  expect(loginRes.status).toBe(200);

  const enrollRes = await request(app)
    .post('/api/v1/auth/admin/mfa/enroll')
    .send({ mfa_challenge_token: loginRes.body.mfa_challenge_token });
  expect(enrollRes.status).toBe(200);

  const totp = new OTPAuth.TOTP({
    issuer: 'MediFind & Remind',
    label: 'admin@medifind.local',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(enrollRes.body.manual_key),
  });

  const verRes = await request(app)
    .post('/api/v1/auth/admin/mfa/verify')
    .send({
      mfa_challenge_token: enrollRes.body.mfa_challenge_token,
      code: totp.generate(),
    });
  expect(verRes.status).toBe(200);
  return verRes.body.token;
}

async function enrollAndVerifyDoctorMfa({ identifier, password }) {
  const loginRes = await request(app)
    .post('/api/v1/auth/doctor/login')
    .send({ identifier, password });
  expect(loginRes.status).toBe(200);
  expect(loginRes.body.next_step).toBe('MFA_SETUP_REQUIRED');

  const enrollRes = await request(app)
    .post('/api/v1/auth/doctor/mfa/setup')
    .set('Authorization', `Bearer ${loginRes.body.token}`)
    .send({});
  expect(enrollRes.status).toBe(200);

  const totp = new OTPAuth.TOTP({
    issuer: 'MediFind & Remind',
    label: identifier,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(enrollRes.body.manual_key),
  });

  const verRes = await request(app)
    .post('/api/v1/auth/doctor/mfa/verify')
    .send({
      mfa_challenge_token: enrollRes.body.mfa_challenge_token,
      code: totp.generate(),
    });
  expect(verRes.status).toBe(200);
  expect(verRes.body.next_step).toBe('PORTAL_HOME');
  return {
    token: verRes.body.token,
    secretBase32: enrollRes.body.manual_key,
    backupCodes: enrollRes.body.backup_codes,
    loginRes: loginRes.body,
    doctorProfile: verRes.body.doctor_profile,
  };
}

describe('V2 Step 3.5b: Lean Hospital RBAC, 5-Stage Async AI Pipeline, Merged Dossier & 11-Variation Auth State Machine', () => {
  let adminToken;
  let cbeHospitalId;

  beforeAll(async () => {
    await runMigrations();
    await seedDatabase({ reset: true });
    adminToken = await loginAdminWith2fa();
    const hRes = await pool.query("SELECT id FROM hospitals WHERE hospital_code = 'HOSP-CBE-001'");
    cbeHospitalId = hRes.rows[0].id;
  });

  afterAll(async () => {
    await seedDatabase({ reset: true });
    await pool.end();
  });

  test('1. Lean GET /roles returns exact 4 roles & 7 subtypes with zero non-clinical bloat', async () => {
    const res = await request(app).get('/api/v1/auth/doctor/roles');
    expect(res.status).toBe(200);
    expect(res.body.roles).toEqual([
      'DOCTOR',
      'CLINICAL_SUPPORT',
      'HOSPITAL_PHARMACIST',
      'HOSPITAL_ADMIN',
    ]);
    expect(res.body.subtypes).toHaveLength(7);
    const combos = res.body.subtypes.map((s) => `${s.role_code}/${s.clinical_subtype}`);
    expect(combos).toEqual([
      'DOCTOR/PHYSICIAN',
      'DOCTOR/DENTIST',
      'CLINICAL_SUPPORT/PA',
      'CLINICAL_SUPPORT/NURSE',
      'CLINICAL_SUPPORT/FRONT_DESK',
      'HOSPITAL_PHARMACIST/PHARMACIST',
      'HOSPITAL_ADMIN/HOSPITAL_ADMIN',
    ]);

    const jsonText = JSON.stringify(res.body).toUpperCase();
    for (const forbidden of ['FINANCE', 'BILLING', 'MARKETING', 'HOUSEKEEPING', 'HVAC', 'IT SUPPORT']) {
      expect(jsonText).not.toContain(forbidden);
    }
  });

  test('2. Full 5-stage async happy path: 202 -> re-login no duplicate job -> strict stage progression -> APPROVED + MFR-DOC + MFA -> PORTAL_ACTIVE', async () => {
    const regRes = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Siddharth Rao',
        email: 'siddharth.rao@medifind.local',
        password: 'StrongDoc@2026!',
        role_code: 'DOCTOR',
        clinical_subtype: 'PHYSICIAN',
        department: 'Nephrology',
        designation_title: 'Consultant Nephrologist',
        primary_qualification: 'MBBS',
        additional_qualifications: ['MD (General Medicine)', 'DM (Nephrology)'],
        reg_number: 'TNMC-2026-1002',
        state_council: 'Tamil Nadu Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-EMP-442',
        reg_certificate: {
          file_name: 'siddharth_reg.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('sid-reg'),
        },
        hospital_id_card: {
          file_name: 'siddharth_id.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('sid-id'),
        },
        specialty_cert: {
          file_name: 'siddharth_dm.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('sid-dm'),
        },
      });

    expect(regRes.status).toBe(202);
    expect(regRes.body.next_step).toBe('VERIFICATION_IN_PROGRESS');
    expect(regRes.body.estimated_seconds).toBe(90);
    expect(regRes.body.stages.map((s) => s.stage)).toEqual(STAGE_ORDER);

    // APPLICANT_STATUS_ONLY token must be rejected on clinical routes
    const clinicalEarly = await request(app)
      .get('/api/v1/doctor/verified-status')
      .set('Authorization', `Bearer ${regRes.body.token}`);
    expect(clinicalEarly.status).toBe(403);
    expect(clinicalEarly.body.error.code).toBe('INSUFFICIENT_TOKEN_SCOPE');

    // Re-login while running returns VERIFICATION_IN_PROGRESS with ZERO duplicate jobs
    const reLogin = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'siddharth.rao@medifind.local', password: 'StrongDoc@2026!' });
    expect(reLogin.status).toBe(200);
    expect(reLogin.body.next_step).toBe('VERIFICATION_IN_PROGRESS');
    expect(reLogin.body.job_id).toBe(regRes.body.job_id);

    const jobCount = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM ai_verification_jobs WHERE doctor_profile_id = $1',
      [regRes.body.application_ref]
    );
    expect(jobCount.rows[0].cnt).toBe(1);

    // Run 5-stage async worker and capture exact strict stage sequence
    const observedStages = [];
    const jobRes = await processNextVerificationJob({
      onStageTransition: async (stageName) => {
        observedStages.push(stageName);
      },
    });
    expect(observedStages).toEqual(STAGE_ORDER);
    expect(jobRes.processed).toBe(true);
    expect(jobRes.verificationStatus).toBe('APPROVED');
    expect(jobRes.doctorLoginId).toMatch(/^MFR-DOC-HOSP-CBE-001-\d{4}$/);
    expect(jobRes.mergedDossier.merge_integrity_status).toBe('ALL_MATCHED');
    expect(jobRes.summaryReason.length).toBeGreaterThanOrEqual(15);

    // Not queued in admin review queue
    const qCheck = await pool.query(
      'SELECT 1 FROM admin_review_queue WHERE doctor_profile_id = $1',
      [regRes.body.application_ref]
    );
    expect(qCheck.rowCount).toBe(0);

    // MFA_SETUP_REQUIRED -> MFA_SETUP_ONLY blocked on clinical -> enroll & verify -> PORTAL_ACTIVE works
    const loginAfterApproval = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: jobRes.doctorLoginId, password: 'StrongDoc@2026!' });
    expect(loginAfterApproval.status).toBe(200);
    expect(loginAfterApproval.body.next_step).toBe('MFA_SETUP_REQUIRED');
    expect(loginAfterApproval.body.doctor_login_id).toBe(jobRes.doctorLoginId);

    const setupOnlyBlocked = await request(app)
      .get('/api/v1/doctor/verified-status')
      .set('Authorization', `Bearer ${loginAfterApproval.body.token}`);
    expect(setupOnlyBlocked.status).toBe(403);
    expect(setupOnlyBlocked.body.error.code).toBe('INSUFFICIENT_TOKEN_SCOPE');

    const session = await enrollAndVerifyDoctorMfa({
      identifier: jobRes.doctorLoginId,
      password: 'StrongDoc@2026!',
    });

    const verifiedCheck = await request(app)
      .get('/api/v1/doctor/verified-status')
      .set('Authorization', `Bearer ${session.token}`);
    expect(verifiedCheck.status).toBe(200);
    expect(verifiedCheck.body.verified).toBe(true);
    expect(verifiedCheck.body.rx_authority).toBe('FULL_RX');

    const signCheck = await request(app)
      .post('/api/v1/doctor/rx/sign-check')
      .set('Authorization', `Bearer ${session.token}`)
      .send({});
    expect(signCheck.status).toBe(200);
    expect(signCheck.body.can_sign_rx).toBe(true);
  });

  test('3. Suspicious/forged or unreadable certificate in Stage 1 -> CANCELLED, no Login ID, queued with dossier & reason', async () => {
    const regRes = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Meera Subramanian',
        email: 'tampered.cert@medifind.local',
        password: 'StrongDoc@2026!',
        primary_qualification: 'MBBS',
        additional_qualifications: ['MD (General Medicine)'],
        reg_number: 'TNMC-2026-1001',
        state_council: 'Tamil Nadu Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-EMP-441',
        reg_certificate: {
          file_name: 'TAMPERED_cert.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('tampered', 'TAMPERED'),
        },
        hospital_id_card: {
          file_name: 'hosp_id.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('tampered-id'),
        },
        specialty_cert: {
          file_name: 'spec.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('tampered-spec'),
        },
      });
    expect(regRes.status).toBe(202);

    const jobRes = await processNextVerificationJob();
    expect(jobRes.processed).toBe(true);
    expect(jobRes.verificationStatus).toBe('CANCELLED');
    expect(jobRes.doctorLoginId).toBeNull();
    expect(jobRes.mergedDossier.certificate_scan_summary.auth_status).toBe('SUSPICIOUS');

    const statusRes = await request(app)
      .get('/api/v1/auth/doctor/verification-status')
      .set('Authorization', `Bearer ${regRes.body.token}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.next_step).toBe('REQUEST_CANCELLED');
    expect(statusRes.body.certificate_auth_status).toBe('SUSPICIOUS');
    expect(statusRes.body.admin_review_status).toBe('OPEN');
  });

  test('4. Specialty qualification spoofing (MBBS claiming DM Cardiology) -> Stage 3 field_matrix flags CONFLICT -> CANCELLED & queued', async () => {
    const regRes = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Arjun Karthik',
        email: 'spoof.cardio@medifind.local',
        password: 'StrongDoc@2026!',
        role_code: 'DOCTOR',
        clinical_subtype: 'PHYSICIAN',
        department: 'Cardiology',
        primary_qualification: 'MBBS',
        additional_qualifications: ['DM (Cardiology)'],
        reg_number: 'TNMC-99214', // Registry only has MBBS!
        state_council: 'Tamil Nadu Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-EMP-SPOOF',
        reg_certificate: {
          file_name: 'arjun_mbbs.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('spoof-reg'),
        },
        hospital_id_card: {
          file_name: 'arjun_id.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('spoof-id'),
        },
        specialty_cert: {
          file_name: 'arjun_dm.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('spoof-dm'),
        },
      });
    expect(regRes.status).toBe(202);

    const jobRes = await processNextVerificationJob();
    expect(jobRes.processed).toBe(true);
    expect(jobRes.verificationStatus).toBe('CANCELLED');
    expect(jobRes.doctorLoginId).toBeNull();
    const addQualRow = jobRes.mergedDossier.field_matrix.find(
      (f) => f.field === 'additional_qualifications'
    );
    expect(addQualRow.match_status).toBe('CONFLICT');
    expect(jobRes.mergedDossier.merge_integrity_status).toBe('CONFLICTS_FOUND');
  });

  test('5. Missing from hospital_staff_directory (NOT_FOUND), RESIGNED staff, Nurse claiming DOCTOR (ROLE_MISMATCH), duplicate file hash -> CANCELLED & queued', async () => {
    const sharedCertB64 = makeUniquePdfBase64('shared-hash');

    // (a) Missing employee ID
    const missingRes = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Unknown Staff',
        email: 'unknown.staff@medifind.local',
        password: 'StrongDoc@2026!',
        primary_qualification: 'MBBS',
        reg_number: 'TNMC-2026-8888',
        state_council: 'Tamil Nadu Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-DOES-NOT-EXIST',
        reg_certificate: { file_name: 'u1.pdf', mime_type: 'application/pdf', data_base64: sharedCertB64 },
        hospital_id_card: { file_name: 'u2.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('m-id') },
      });
    expect(missingRes.status).toBe(202);
    const missingJob = await processNextVerificationJob();
    expect(missingJob.verificationStatus).toBe('CANCELLED');
    expect(missingJob.aiDecision.hospital_db_status).toBe('NOT_FOUND');

    // (b) RESIGNED doctor -> INACTIVE_EMPLOYMENT
    const resignedRes = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Former Staff',
        email: 'resigned.doc@medifind.local',
        password: 'StrongDoc@2026!',
        primary_qualification: 'MBBS',
        department: 'General Medicine',
        reg_number: 'TNMC-RESIGNED-1',
        state_council: 'Tamil Nadu Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-RES-001',
        reg_certificate: { file_name: 'r1.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('res1') },
        hospital_id_card: { file_name: 'r2.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('res2') },
      });
    expect(resignedRes.status).toBe(202);
    const resignedJob = await processNextVerificationJob();
    expect(resignedJob.verificationStatus).toBe('CANCELLED');
    expect(resignedJob.aiDecision.hospital_db_status).toBe('INACTIVE_EMPLOYMENT');

    // (c) Nurse claiming DOCTOR / PHYSICIAN -> ROLE_MISMATCH
    const roleMismatchRes = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Divya Nurse',
        email: 'nurse.spoof@medifind.local',
        password: 'StrongDoc@2026!',
        role_code: 'DOCTOR',
        clinical_subtype: 'PHYSICIAN',
        primary_qualification: 'B.Sc Nursing',
        reg_number: 'TNNMC-2026-3001',
        state_council: 'Tamil Nadu Nurses and Midwives Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-NUR-001',
        reg_certificate: { file_name: 'n1.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('ns1') },
        hospital_id_card: { file_name: 'n2.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('ns2') },
      });
    expect(roleMismatchRes.status).toBe(202);
    const roleMismatchJob = await processNextVerificationJob();
    expect(roleMismatchJob.verificationStatus).toBe('CANCELLED');
    expect(roleMismatchJob.aiDecision.hospital_db_status).toBe('ROLE_MISMATCH');

    // (d) Duplicate file hash across users -> doc_hash_reused: true -> CANCELLED
    const dupHashRes = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Priya Ramanathan',
        email: 'dup.hash@medifind.local',
        password: 'StrongDoc@2026!',
        primary_qualification: 'MBBS',
        additional_qualifications: ['DNB (Pediatrics)'],
        department: 'Pediatrics',
        reg_number: 'TNMC-2026-8888',
        state_council: 'Tamil Nadu Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-EMP-8888',
        reg_certificate: { file_name: 'shared.pdf', mime_type: 'application/pdf', data_base64: sharedCertB64 },
        hospital_id_card: { file_name: 'p2.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('dh2') },
        specialty_cert: { file_name: 'p3.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('dh3') },
      });
    expect(dupHashRes.status).toBe(202);
    const dupHashJob = await processNextVerificationJob();
    expect(dupHashJob.verificationStatus).toBe('CANCELLED');
    expect(dupHashJob.mergedDossier.duplicate_check.doc_hash_reused).toBe(true);
  });

  test('6. PA, NURSE, HOSPITAL_PHARMACIST, HOSPITAL_ADMIN get division-prefixed IDs, blocked 403 on Rx signing; HOSPITAL_ADMIN strictly hospital-isolated & instant offboarding works', async () => {
    const staffApplicants = [
      {
        email: 'sneha.dental@medifind.local',
        full_name: 'Dr. Sneha Dental',
        role_code: 'DOCTOR',
        clinical_subtype: 'DENTIST',
        department: 'Dentistry',
        primary_qualification: 'BDS',
        additional_qualifications: ['MDS (Orthodontics)'],
        reg_number: 'DCI-2026-2001',
        state_council: 'Tamil Nadu Dental Council',
        staffId: 'KMCH-DEN-001',
        prefix: /^MFR-DEN-HOSP-CBE-001-\d{4}$/,
        canSign: true,
        withSpec: true,
      },
      {
        email: 'ananya.pa@medifind.local',
        full_name: 'Ananya PA',
        role_code: 'CLINICAL_SUPPORT',
        clinical_subtype: 'PA',
        department: 'Cardiology',
        primary_qualification: 'B.Sc PA',
        staffId: 'KMCH-PA-001',
        prefix: /^MFR-SUP-HOSP-CBE-001-\d{4}$/,
        canSign: false,
      },
      {
        email: 'divya.nurse@medifind.local',
        full_name: 'Divya Nurse',
        role_code: 'CLINICAL_SUPPORT',
        clinical_subtype: 'NURSE',
        department: 'Cardiology ICU',
        primary_qualification: 'B.Sc Nursing',
        reg_number: 'TNNMC-2026-3001',
        state_council: 'Tamil Nadu Nurses and Midwives Council',
        staffId: 'KMCH-NUR-001',
        prefix: /^MFR-SUP-HOSP-CBE-001-\d{4}$/,
        canSign: false,
      },
      {
        email: 'karthik.pharm@medifind.local',
        full_name: 'Karthik Pharmacist',
        role_code: 'HOSPITAL_PHARMACIST',
        clinical_subtype: 'PHARMACIST',
        department: 'Hospital Pharmacy',
        primary_qualification: 'B.Pharm',
        reg_number: 'TNPC-2026-4001',
        state_council: 'Tamil Nadu Pharmacy Council',
        staffId: 'KMCH-PHM-001',
        prefix: /^MFR-HPH-HOSP-CBE-001-\d{4}$/,
        canSign: false,
      },
      {
        email: 'hosp.admin@medifind.local',
        full_name: 'Meenakshi Hospital Admin',
        role_code: 'HOSPITAL_ADMIN',
        clinical_subtype: 'HOSPITAL_ADMIN',
        department: 'Administration',
        primary_qualification: 'MHA',
        staffId: 'KMCH-ADM-001',
        prefix: /^MFR-HAD-HOSP-CBE-001-\d{4}$/,
        canSign: false,
      },
    ];

    const sessions = {};
    for (const st of staffApplicants) {
      const reg = await request(app)
        .post('/api/v1/auth/doctor/register')
        .send({
          full_name: st.full_name,
          email: st.email,
          password: 'StrongDoc@2026!',
          role_code: st.role_code,
          clinical_subtype: st.clinical_subtype,
          department: st.department,
          primary_qualification: st.primary_qualification,
          additional_qualifications: st.additional_qualifications || [],
          reg_number: st.reg_number || null,
          state_council: st.state_council || null,
          hospital_code: 'HOSP-CBE-001',
          invite_code: 'CBE-INVITE-2026',
          hospital_staff_id_ref: st.staffId,
          ...(st.reg_number
            ? {
                reg_certificate: {
                  file_name: `${st.clinical_subtype}_reg.pdf`,
                  mime_type: 'application/pdf',
                  data_base64: makeUniquePdfBase64(`${st.staffId}-reg`),
                },
              }
            : {}),
          hospital_id_card: {
            file_name: `${st.clinical_subtype}_id.pdf`,
            mime_type: 'application/pdf',
            data_base64: makeUniquePdfBase64(`${st.staffId}-id`),
          },
          ...(st.withSpec
            ? {
                specialty_cert: {
                  file_name: `${st.clinical_subtype}_spec.pdf`,
                  mime_type: 'application/pdf',
                  data_base64: makeUniquePdfBase64(`${st.staffId}-spec`),
                },
              }
            : {}),
        });
      expect(reg.status).toBe(202);
      const job = await processNextVerificationJob();
      expect(job.verificationStatus).toBe('APPROVED');
      expect(job.doctorLoginId).toMatch(st.prefix);

      const sess = await enrollAndVerifyDoctorMfa({
        identifier: job.doctorLoginId,
        password: 'StrongDoc@2026!',
      });
      sessions[st.clinical_subtype] = sess;

      const rxRes = await request(app)
        .post('/api/v1/doctor/rx/sign-check')
        .set('Authorization', `Bearer ${sess.token}`)
        .send({});
      if (st.canSign) {
        expect(rxRes.status).toBe(200);
        expect(rxRes.body.can_sign_rx).toBe(true);
      } else {
        expect(rxRes.status).toBe(403);
        expect(rxRes.body.error.code).toBe('RX_AUTHORITY_FORBIDDEN');
      }
    }

    // HOSPITAL_ADMIN can manage own hospital staff, CANNOT modify another hospital's staff, and can instantly offboard
    const otherHosp = await request(app)
      .post('/api/v1/admin/hospitals')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        hospital_code: 'HOSP-MAD-009',
        name: 'Madurai General Hospital',
        city: 'Madurai',
        state: 'Tamil Nadu',
        address: '88 West Masi St, Madurai',
        invite_code: 'MAD-INV-2026',
      });
    expect(otherHosp.status).toBe(201);

    const otherStaff = await request(app)
      .post(`/api/v1/admin/hospitals/${otherHosp.body.hospital.id}/staff-directory`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        staff_employee_id: 'MAD-EMP-001',
        full_name: 'Madurai Staff',
        role_code: 'DOCTOR',
        clinical_subtype: 'PHYSICIAN',
        designation_title: 'Consultant',
        department: 'General Medicine',
      });
    expect(otherStaff.status).toBe(201);

    const hospAdminToken = sessions.HOSPITAL_ADMIN.token;
    const crossHospPatch = await request(app)
      .patch(`/api/v1/hospital-admin/staff/${otherStaff.body.staff_member.id}`)
      .set('Authorization', `Bearer ${hospAdminToken}`)
      .send({ employment_status: 'RESIGNED' });
    expect(crossHospPatch.status).toBe(403);
    expect(crossHospPatch.body.error.code).toBe('CROSS_HOSPITAL_FORBIDDEN');

    // Offboard Ananya PA in HOSP-CBE-001 -> immediately revokes Ananya's active token & blocks subsequent login
    const cbeStaffList = await request(app)
      .get('/api/v1/hospital-admin/staff')
      .set('Authorization', `Bearer ${hospAdminToken}`);
    expect(cbeStaffList.status).toBe(200);
    const paEntry = cbeStaffList.body.staff.find((s) => s.staff_employee_id === 'KMCH-PA-001');
    expect(paEntry).toBeTruthy();

    const offboardRes = await request(app)
      .patch(`/api/v1/hospital-admin/staff/${paEntry.id}`)
      .set('Authorization', `Bearer ${hospAdminToken}`)
      .send({ employment_status: 'RESIGNED' });
    expect(offboardRes.status).toBe(200);
    expect(offboardRes.body.revoked_sessions).toBe(1);

    const revokedSessionRes = await request(app)
      .get('/api/v1/doctor/verified-status')
      .set('Authorization', `Bearer ${sessions.PA.token}`);
    expect(revokedSessionRes.status).toBe(401);
    expect(revokedSessionRes.body.error.code).toBe('TOKEN_REVOKED');

    const offboardedLogin = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'ananya.pa@medifind.local', password: 'StrongDoc@2026!' });
    expect(offboardedLogin.status).toBe(403);
    expect(offboardedLogin.body.error.code).toBe('ACCESS_REVOKED_HOSPITAL_DIRECTORY');
  });

  test('7. Expired job past deadline_at -> sweepExpiredVerificationJobs marks FAILED_TIMEOUT, writes CANCELLED (TIMEOUT_FAIL_CLOSED), and queues in Admin Review Queue', async () => {
    const expReg = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Timeout Check',
        email: 'timeout.check@medifind.local',
        password: 'StrongDoc@2026!',
        primary_qualification: 'MBBS',
        reg_number: 'TNMC-2026-1001',
        state_council: 'Tamil Nadu Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-EMP-441',
        reg_certificate: { file_name: 'to1.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('to1') },
        hospital_id_card: { file_name: 'to2.pdf', mime_type: 'application/pdf', data_base64: makeUniquePdfBase64('to2') },
      });
    expect(expReg.status).toBe(202);

    await pool.query(
      "UPDATE ai_verification_jobs SET deadline_at = NOW() - INTERVAL '10 seconds' WHERE id = $1",
      [expReg.body.job_id]
    );

    const sweep = await sweepExpiredVerificationJobs();
    expect(sweep.expiredJobIds).toContain(expReg.body.job_id);

    const jobRow = await pool.query('SELECT status FROM ai_verification_jobs WHERE id = $1', [
      expReg.body.job_id,
    ]);
    expect(jobRow.rows[0].status).toBe('FAILED_TIMEOUT');

    const decRow = await pool.query(
      'SELECT decision, decision_source FROM ai_verification_decisions WHERE job_id = $1',
      [expReg.body.job_id]
    );
    expect(decRow.rows[0].decision).toBe('CANCELLED');
    expect(decRow.rows[0].decision_source).toBe('TIMEOUT_FAIL_CLOSED');

    const qRow = await pool.query(
      'SELECT status, cancellation_reason FROM admin_review_queue WHERE doctor_profile_id = $1',
      [expReg.body.application_ref]
    );
    expect(qRow.rowCount).toBe(1);
    expect(qRow.rows[0].status).toBe('OPEN');
  });

  test('8 & 9. Unbypassable fail-closed override on SUSPICIOUS/CONFLICTS_FOUND/low-conf/high-risk/bad-JSON + Gemini SDK contract (store:false, JSON schema, Zod)', async () => {
    const okChecks = [{ code: 'HOSPITAL_DB_MATCH', status: 'PASS', detail: 'Matched' }];

    expect(
      enforceFailClosedPolicy({
        hardChecks: okChecks,
        certificateAuthStatus: 'SUSPICIOUS',
        aiResult: {
          modelVersion: 'gemini-helium',
          output: {
            decision: 'APPROVED',
            confidence_score: 99,
            risk_score: 2,
            summary_reason: 'Optimistic AI approved suspicious doc.',
            checks: okChecks,
          },
        },
      }).decision
    ).toBe('CANCELLED');

    expect(
      enforceFailClosedPolicy({
        hardChecks: okChecks,
        mergeIntegrityStatus: 'CONFLICTS_FOUND',
        aiResult: {
          modelVersion: 'gemini-helium',
          output: {
            decision: 'APPROVED',
            confidence_score: 99,
            risk_score: 2,
            summary_reason: 'Optimistic AI approved dossier with conflicts.',
            checks: okChecks,
          },
        },
      }).decision
    ).toBe('CANCELLED');

    expect(
      enforceFailClosedPolicy({
        hardChecks: [{ code: 'REGISTRY_MATCH', status: 'FAIL', detail: 'Mismatch' }],
        aiResult: {
          modelVersion: 'gemini-helium',
          output: {
            decision: 'APPROVED',
            confidence_score: 99,
            risk_score: 2,
            summary_reason: 'Optimistic AI approved failed gate.',
            checks: okChecks,
          },
        },
      }).decision
    ).toBe('CANCELLED');

    expect(
      enforceFailClosedPolicy({
        hardChecks: okChecks,
        aiResult: {
          modelVersion: 'gemini-helium',
          output: {
            decision: 'APPROVED',
            confidence_score: 84,
            risk_score: 5,
            summary_reason: 'Below confidence floor.',
            checks: okChecks,
          },
        },
      }).decision
    ).toBe('CANCELLED');

    expect(
      enforceFailClosedPolicy({
        hardChecks: okChecks,
        aiResult: {
          modelVersion: 'gemini-helium',
          output: {
            decision: 'APPROVED',
            confidence_score: 96,
            risk_score: 21,
            summary_reason: 'Above risk ceiling.',
            checks: okChecks,
          },
        },
      }).decision
    ).toBe('CANCELLED');

    expect(
      enforceFailClosedPolicy({
        hardChecks: okChecks,
        aiResult: { modelVersion: 'gemini-helium', output: 'not-valid-schema' },
      }).decision
    ).toBe('CANCELLED');

    const createMock = jest.fn().mockResolvedValue({
      output_text: JSON.stringify({
        decision: 'APPROVED',
        confidence_score: 96,
        risk_score: 4,
        summary_reason: 'Merged dossier and images match hospital DB and NMC records.',
        checks: [{ code: 'MERGED_DOSSIER_CONSISTENCY', status: 'PASS', detail: 'Consistent.' }],
      }),
    });

    const provider = new GeminiAiDecisionProvider({
      client: { interactions: { create: createMock } },
      model: 'gemini-helium',
    });
    const evalRes = await provider.evaluate({
      mergedDossier: { merge_integrity_status: 'ALL_MATCHED', field_matrix: [] },
      hardChecks: okChecks,
      regCert: { buffer: Buffer.from('%PDF-1.4\nOK', 'ascii'), mimeType: 'application/pdf', fileName: 'c.pdf' },
    });
    expect(evalRes.output.decision).toBe('APPROVED');
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-helium',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: DECISION_JSON_SCHEMA,
        },
      })
    );
  });

  test('10. Auth variations: non-doctor 403 + portal_hint, wrong password generic 401, lockout 429, forgot/reset password preserves MFA, mfa-recovery-request, cooldown/max-3 resubmit, backup single-use & logout revocation', async () => {
    // Wrong password on patient email -> generic 401 INVALID_CREDENTIALS (no role leak)
    const wrongPatPwd = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'patient@medifind.local', password: 'WrongPassword123!' });
    expect(wrongPatPwd.status).toBe(401);
    expect(wrongPatPwd.body.error.code).toBe('INVALID_CREDENTIALS');

    // Reset failed counter on patient so seed state is clean, then test valid patient password -> 403 NON_DOCTOR_FORBIDDEN + portal_hint
    await pool.query("UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE email = 'patient@medifind.local'");
    const validPatPortal = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });
    expect(validPatPortal.status).toBe(403);
    expect(validPatPortal.body.error.code).toBe('NON_DOCTOR_FORBIDDEN');
    expect(validPatPortal.body.error.details.portal_hint).toBe('PATIENT_APP');

    // Brute-force exponential lockout (5 failed logins -> 429 ACCOUNT_TEMPORARILY_LOCKED)
    for (let i = 0; i < 5; i += 1) {
      const fRes = await request(app)
        .post('/api/v1/auth/doctor/login')
        .send({ identifier: 'karthik.pharm@medifind.local', password: 'BadPassword!' });
      expect(fRes.status).toBe(401);
    }
    const lockedRes = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'karthik.pharm@medifind.local', password: 'StrongDoc@2026!' });
    expect(lockedRes.status).toBe(429);
    expect(lockedRes.body.error.code).toBe('ACCOUNT_TEMPORARILY_LOCKED');

    // Forgot + Reset Password preserves MFA and bumps token_version
    await pool.query("UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE email = 'karthik.pharm@medifind.local'");
    process.env.ALLOW_DEV_RESET_PREVIEW = 'true';
    let devResetToken;
    try {
      const fpRes = await request(app)
        .post('/api/v1/auth/doctor/forgot-password')
        .send({ identifier: 'karthik.pharm@medifind.local' });
      expect(fpRes.status).toBe(200);
      devResetToken = fpRes.body.dev_reset_token;
      expect(devResetToken).toBeTruthy();
    } finally {
      delete process.env.ALLOW_DEV_RESET_PREVIEW;
    }

    const rpRes = await request(app)
      .post('/api/v1/auth/doctor/reset-password')
      .send({ token: devResetToken, new_password: 'NewStrongDoc@2026!' });
    expect(rpRes.status).toBe(200);
    expect(rpRes.body.mfa_preserved).toBe(true);

    const afterResetLogin = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'karthik.pharm@medifind.local', password: 'NewStrongDoc@2026!' });
    expect(afterResetLogin.status).toBe(200);
    expect(afterResetLogin.body.next_step).toBe('MFA_CHALLENGE');

    // MFA recovery request + Admin resolution resets MFA
    const mfaRecReq = await request(app)
      .post('/api/v1/auth/doctor/mfa-recovery-request')
      .send({
        identifier: 'karthik.pharm@medifind.local',
        password: 'NewStrongDoc@2026!',
        reason: 'Lost authenticator phone during device replacement.',
      });
    expect(mfaRecReq.status).toBe(202);
    expect(mfaRecReq.body.next_step).toBe('ADMIN_MFA_RECOVERY_PENDING');

    const mfaResolve = await request(app)
      .post(`/api/v1/admin/mfa-recovery-requests/${mfaRecReq.body.request_id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVED_RESET', admin_notes: 'Verified identity via hospital HR.' });
    expect(mfaResolve.status).toBe(200);

    const afterMfaReset = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'karthik.pharm@medifind.local', password: 'NewStrongDoc@2026!' });
    expect(afterMfaReset.status).toBe(200);
    expect(afterMfaReset.body.next_step).toBe('MFA_SETUP_REQUIRED');

    // Token expiry & Logout revocation
    const expiredJwt = jwt.sign(
      { user_id: 1, role: 'DOCTOR', token_use: 'access', token_scope: 'PORTAL_ACTIVE' },
      env.jwtSecretDoctor,
      { algorithm: 'HS256', issuer: 'medifind-v2-doctor', audience: 'medifind.doctor', expiresIn: -10 }
    );
    const expRes = await request(app)
      .get('/api/v1/doctor/profile')
      .set('Authorization', `Bearer ${expiredJwt}`);
    expect(expRes.status).toBe(401);
    expect(expRes.body.error.code).toBe('TOKEN_EXPIRED');

    // Resubmit cooldown + max 3 attempts / 24h
    const cancLogin = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'unknown.staff@medifind.local', password: 'StrongDoc@2026!' });
    expect(cancLogin.status).toBe(200);
    expect(cancLogin.body.next_step).toBe('REQUEST_CANCELLED');

    const cooldownBlocked = await request(app)
      .post('/api/v1/auth/doctor/resubmit')
      .set('Authorization', `Bearer ${cancLogin.body.token}`)
      .send({ hospital_staff_id_ref: 'KMCH-EMP-8888' });
    expect(cooldownBlocked.status).toBe(429);
    expect(cooldownBlocked.body.error.code).toBe('RESUBMIT_COOLDOWN_ACTIVE');

    // Clear cooldown in DB and submit 2nd and 3rd attempts, then 4th hits MAX_RESUBMIT_ATTEMPTS_EXCEEDED
    for (let attempt = 2; attempt <= 3; attempt += 1) {
      await pool.query(
        'UPDATE doctor_profiles SET resubmit_cooldown_until = NULL WHERE doctor_id = $1',
        [cancLogin.body.application_ref]
      );
      const rs = await request(app)
        .post('/api/v1/auth/doctor/resubmit')
        .set('Authorization', `Bearer ${cancLogin.body.token}`)
        .send({ hospital_staff_id_ref: 'KMCH-DOES-NOT-EXIST' });
      expect(rs.status).toBe(202);
      const j = await processNextVerificationJob();
      expect(j.verificationStatus).toBe('CANCELLED');
    }

    await pool.query(
      'UPDATE doctor_profiles SET resubmit_cooldown_until = NULL WHERE doctor_id = $1',
      [cancLogin.body.application_ref]
    );
    const maxExceeded = await request(app)
      .post('/api/v1/auth/doctor/resubmit')
      .set('Authorization', `Bearer ${cancLogin.body.token}`)
      .send({ hospital_staff_id_ref: 'KMCH-EMP-8888' });
    expect(maxExceeded.status).toBe(429);
    expect(maxExceeded.body.error.code).toBe('MAX_RESUBMIT_ATTEMPTS_EXCEEDED');

    // Backup code single-use + Logout revocation on seeded Dr. Kavya Krishnan
    const kavyaSession = await enrollAndVerifyDoctorMfa({
      identifier: 'MFR-DOC-HOSP-CBE-001-0001',
      password: 'Password123!',
    });
    const logoutRes = await request(app)
      .post('/api/v1/auth/doctor/logout')
      .set('Authorization', `Bearer ${kavyaSession.token}`)
      .send({});
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.logged_out).toBe(true);

    const revokedAfterLogout = await request(app)
      .get('/api/v1/doctor/verified-status')
      .set('Authorization', `Bearer ${kavyaSession.token}`);
    expect(revokedAfterLogout.status).toBe(401);
    expect(revokedAfterLogout.body.error.code).toBe('TOKEN_REVOKED');

    const kavyaReLogin = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'MFR-DOC-HOSP-CBE-001-0001', password: 'Password123!' });
    expect(kavyaReLogin.status).toBe(200);
    expect(kavyaReLogin.body.next_step).toBe('MFA_CHALLENGE');

    const backupCode = kavyaSession.backupCodes[0];
    const okBackup = await request(app)
      .post('/api/v1/auth/doctor/mfa/verify')
      .send({ mfa_challenge_token: kavyaReLogin.body.mfa_challenge_token, code: backupCode });
    expect(okBackup.status).toBe(200);
    expect(okBackup.body.mfa_method).toBe('BACKUP_CODE');

    const replayBackup = await request(app)
      .post('/api/v1/auth/doctor/mfa/verify')
      .send({ mfa_challenge_token: kavyaReLogin.body.mfa_challenge_token, code: backupCode });
    expect(replayBackup.status).toBe(401);
  });

  test('11. Admin inspects APPROVED & CANCELLED decisions with merged_dossier_json, overrides without mutation, and DB trigger blocks UPDATE/DELETE', async () => {
    const allDecs = await request(app)
      .get('/api/v1/admin/ai-decisions?decision=ALL')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allDecs.status).toBe(200);
    const approvedRows = allDecs.body.ai_decisions.filter((d) => d.decision === 'APPROVED');
    const cancelledRows = allDecs.body.ai_decisions.filter((d) => d.decision === 'CANCELLED');
    expect(approvedRows.length).toBeGreaterThanOrEqual(3);
    expect(cancelledRows.length).toBeGreaterThanOrEqual(5);
    expect(approvedRows[0].merged_dossier_json).toHaveProperty('field_matrix');
    expect(cancelledRows[0].merged_dossier_json).toHaveProperty('field_matrix');

    const queueRes = await request(app)
      .get('/api/v1/admin/review-queue?status=OPEN')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.review_queue.length).toBeGreaterThanOrEqual(3);
    const item = queueRes.body.review_queue[0];
    expect(item.merged_dossier_json).toBeTruthy();
    expect(item.cancellation_reason.length).toBeGreaterThanOrEqual(15);

    const confirmCancel = await request(app)
      .post(`/api/v1/admin/review-queue/${item.id}/override`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'CANCELLED',
        admin_notes: 'Reviewed merged dossier and confirmed mismatch; keeping request cancelled.',
      });
    expect(confirmCancel.status).toBe(200);
    expect(confirmCancel.body.override_decision.decision).toBe('CANCELLED');
    expect(confirmCancel.body.override_decision.decision_source).toBe('ADMIN_OVERRIDE');
    expect(confirmCancel.body.review_queue_item.status).toBe('REVIEWED_CONFIRMED_CANCEL');

    // Original row unchanged + trigger blocks UPDATE / DELETE
    await expect(
      pool.query("UPDATE ai_verification_decisions SET decision = 'APPROVED' WHERE id = $1", [
        item.ai_decision_id,
      ])
    ).rejects.toThrow(/append-only/i);
    await expect(
      pool.query('DELETE FROM ai_verification_decisions WHERE id = $1', [item.ai_decision_id])
    ).rejects.toThrow(/append-only/i);
  });
});
