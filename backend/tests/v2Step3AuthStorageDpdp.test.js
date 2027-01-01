const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const OTPAuth = require('otpauth');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const { loadEnvConfig } = require('../src/config/env');
const pool = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { seedDatabase } = require('../src/db/seed');
const { getStorageAdapter } = require('../src/services/storage');
const { processNextVerificationJob } = require('../src/services/verificationWorker');

const enrolledSecrets = new Map();

async function loginAndEnrollMfa(portal, identifier, password) {
  const loginRes = await request(app)
    .post(`/api/v1/auth/${portal}/login`)
    .send({ identifier, password });
  expect(loginRes.status).toBe(200);
  expect(loginRes.body.mfa_required).toBe(true);

  const cacheKey = `${portal}:${identifier}`;
  let challenge = loginRes.body.mfa_challenge_token;
  let secretBase32 = enrolledSecrets.get(cacheKey);
  let backupCodes = [];

  if (loginRes.body.mfa_setup_required) {
    const enrollRes = await request(app)
      .post(`/api/v1/auth/${portal}/mfa/enroll`)
      .send({ mfa_challenge_token: challenge });
    expect(enrollRes.status).toBe(200);
    expect(enrollRes.body.otpauth_uri).toContain('otpauth://totp/');
    expect(enrollRes.body.backup_codes.length).toBeGreaterThanOrEqual(4);
    challenge = enrollRes.body.mfa_challenge_token;
    secretBase32 = enrollRes.body.manual_key;
    enrolledSecrets.set(cacheKey, secretBase32);
    backupCodes = enrollRes.body.backup_codes;
  }

  const totp = new OTPAuth.TOTP({
    issuer: 'MediFind & Remind',
    label: identifier,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });

  const verifyRes = await request(app)
    .post(`/api/v1/auth/${portal}/mfa/verify`)
    .send({ mfa_challenge_token: challenge, code: totp.generate() });
  expect(verifyRes.status).toBe(200);
  expect(verifyRes.body.token).toBeTruthy();

  return {
    token: verifyRes.body.token,
    user: verifyRes.body.user,
    doctorProfile: verifyRes.body.doctor_profile || null,
    secretBase32,
    backupCodes,
  };
}

describe('V2 Step 3: Isolated Auth, TOTP MFA/2FA, Encrypted Storage, Audit Logs & DPDP Compliance', () => {
  beforeAll(async () => {
    await runMigrations();
    await seedDatabase({ reset: true });
  });

  afterAll(async () => {
    await seedDatabase({ reset: true });
    await pool.end();
  });

  test('1. Enforces distinct production JWT secrets and rejects cross-role / wrong-aud JWTs', async () => {
    const saved = { ...process.env };
    try {
      process.env.NODE_ENV = 'production';
      process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
      process.env.CORS_ORIGIN = 'https://medifind-remind.vercel.app';
      process.env.JWT_SECRET = 'A_Very_Strong_Legacy_Secret_Key_Over_32_Chars!';
      process.env.JWT_SECRET_PATIENT = 'Patient_Role_Secret_Key_Value_Over_32_Chars!!';
      process.env.JWT_SECRET_DOCTOR = 'Patient_Role_Secret_Key_Value_Over_32_Chars!!'; // duplicate!
      process.env.JWT_SECRET_ADMIN = 'Admin_Role_Secret_Key_Value_Over_32_Chars_Long!';
      process.env.DATA_ENCRYPTION_KEY = 'Data_Encryption_Key_Over_32_Chars_Long_123456!';

      expect(() => loadEnvConfig()).toThrow(/strictly distinct/i);
    } finally {
      process.env = saved;
    }

    const pLogin = await request(app)
      .post('/api/v1/auth/patient/login')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });
    expect(pLogin.status).toBe(200);
    const patientToken = pLogin.body.token;

    // Patient token rejected on Doctor and Admin V2 endpoints
    const docAttempt = await request(app)
      .get('/api/v1/doctor/profile')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(docAttempt.status).toBe(401);

    const admAttempt = await request(app)
      .get('/api/v1/admin/doctors')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(admAttempt.status).toBe(401);

    // Token signed with Doctor secret but wrong aud/iss is rejected
    const forgedDoctor = jwt.sign(
      { user_id: 1, role: 'DOCTOR', token_use: 'access', mfa_verified: true },
      env.jwtSecretDoctor,
      { algorithm: 'HS256', issuer: 'wrong-iss', audience: 'wrong-aud', expiresIn: '10m' }
    );
    const forgedRes = await request(app)
      .get('/api/v1/doctor/profile')
      .set('Authorization', `Bearer ${forgedDoctor}`);
    expect(forgedRes.status).toBe(401);
  });

  test('2 & 3. Doctor & Admin TOTP MFA, single-use backup code replay prevention, and verification gate', async () => {
    const adminSession = await loginAndEnrollMfa('admin', 'admin@medifind.local', 'Password123!');

    // Pending doctor is blocked at Doctor Portal login BEFORE JWT is issued
    const pendingLoginBlocked = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'doctor.pending@medifind.local', password: 'Password123!' });
    expect(pendingLoginBlocked.status).toBe(403);
    expect(pendingLoginBlocked.body.error.code).toBe('DOCTOR_NOT_VERIFIED');

    const pendingRow = await pool.query(
      "SELECT d.doctor_id FROM doctor_profiles d JOIN users u ON u.user_id = d.user_id WHERE u.email = 'doctor.pending@medifind.local'"
    );
    const pendingDoctorId = pendingRow.rows[0].doctor_id;

    // Reject -> Approve via Admin -> Doctor can now complete MFA login & pass verified gate
    const rejRes = await request(app)
      .post(`/api/v1/admin/doctors/${pendingDoctorId}/reject`)
      .set('Authorization', `Bearer ${adminSession.token}`)
      .send({ reason: 'Certificate unclear' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.doctor_profile.verification_status).toBe('REJECTED');

    const appRes = await request(app)
      .post(`/api/v1/admin/doctors/${pendingDoctorId}/approve`)
      .set('Authorization', `Bearer ${adminSession.token}`)
      .send({});
    expect(appRes.status).toBe(200);
    expect(appRes.body.doctor_profile.verification_status).toBe('APPROVED');
    expect(appRes.body.doctor_profile.doctor_login_id).toMatch(/^MFR-DOC-HOSP-CBE-001-\d{4}$/);

    const approvedSession = await loginAndEnrollMfa(
      'doctor',
      appRes.body.doctor_profile.doctor_login_id,
      'Password123!'
    );

    // Doctor token rejected on Admin endpoint
    const docOnAdmin = await request(app)
      .get('/api/v1/admin/doctors')
      .set('Authorization', `Bearer ${approvedSession.token}`);
    expect(docOnAdmin.status).toBe(401);

    const nowVerified = await request(app)
      .get('/api/v1/doctor/verified-status')
      .set('Authorization', `Bearer ${approvedSession.token}`);
    expect(nowVerified.status).toBe(200);
    expect(nowVerified.body.verified).toBe(true);

    // Invalid TOTP rejected, backup code accepted once and rejected on replay
    const reLogin = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: 'doctor.pending@medifind.local', password: 'Password123!' });
    expect(reLogin.status).toBe(200);
    const challenge = reLogin.body.mfa_challenge_token;

    const badCode = await request(app)
      .post('/api/v1/auth/doctor/mfa/verify')
      .send({ mfa_challenge_token: challenge, code: '000000' });
    expect(badCode.status).toBe(401);

    const backupCode = approvedSession.backupCodes[0];
    const okBackup = await request(app)
      .post('/api/v1/auth/doctor/mfa/verify')
      .send({ mfa_challenge_token: challenge, code: backupCode });
    expect(okBackup.status).toBe(200);
    expect(okBackup.body.mfa_method).toBe('BACKUP_CODE');

    const replayBackup = await request(app)
      .post('/api/v1/auth/doctor/mfa/verify')
      .send({ mfa_challenge_token: challenge, code: backupCode });
    expect(replayBackup.status).toBe(401);
  });

  test('4. StorageAdapter encrypts files at rest and enforces signed expiring downloads', async () => {
    const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\nSENSITIVE_RX_DATA', 'ascii');
    const sampleBase64 = samplePdf.toString('base64');

    const regRes = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Storage Check',
        email: 'doctor.storage@medifind.local',
        password: 'StrongDoc@2026!',
        qualification: 'MBBS',
        primary_qualification: 'MBBS',
        reg_number: 'KA-DOC-77889',
        state_council: 'Karnataka Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-EMP-77889',
        clinic_name: 'Vault Test Clinic',
        clinic_address: '10 MG Road, Bengaluru',
        reg_certificate: {
          file_name: 'cert.pdf',
          mime_type: 'application/pdf',
          data_base64: sampleBase64,
        },
        hospital_id_card: {
          file_name: 'hosp_id.pdf',
          mime_type: 'application/pdf',
          data_base64: Buffer.from('%PDF-1.4\nHospital ID KMCH-EMP-77889\n%%EOF', 'ascii').toString('base64'),
        },
      });
    expect(regRes.status).toBe(202);
    expect(regRes.body.next_step).toBe('VERIFICATION_IN_PROGRESS');

    const jobResult = await processNextVerificationJob();
    expect(jobResult.processed).toBe(true);
    expect(jobResult.verificationStatus).toBe('APPROVED');

    // Enroll MFA for doctor.storage via login flow
    const docSession = await loginAndEnrollMfa('doctor', 'doctor.storage@medifind.local', 'StrongDoc@2026!');
    const docToken = docSession.token;
    const certKey = docSession.doctorProfile.reg_cert_object_key;
    expect(certKey).toBeTruthy();

    // Encrypted bytes on disk must NOT contain plaintext PDF marker or content
    const diskPath = path.join(env.localStorageDir, `${certKey}.enc`);
    expect(fs.existsSync(diskPath)).toBe(true);
    const rawDisk = fs.readFileSync(diskPath);
    expect(rawDisk.includes(Buffer.from('SENSITIVE_RX_DATA'))).toBe(false);
    expect(rawDisk.includes(Buffer.from('%PDF-1.4'))).toBe(false);

    const profRes = await request(app)
      .get('/api/v1/doctor/profile')
      .set('Authorization', `Bearer ${docToken}`);
    expect(profRes.status).toBe(200);
    const signedUrl = profRes.body.doctor_profile.reg_cert_download.url;

    // Tampered signature rejected
    const tamperedRes = await request(app)
      .get(`${signedUrl}tampered`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(tamperedRes.status).toBe(403);

    // Unauthenticated rejected
    const unauthRes = await request(app).get(signedUrl);
    expect(unauthRes.status).toBe(401);

    // Authorized signed download returns original decrypted PDF with nosniff headers
    const okDownload = await request(app)
      .get(signedUrl)
      .set('Authorization', `Bearer ${docToken}`);
    expect(okDownload.status).toBe(200);
    expect(okDownload.headers['x-content-type-options']).toBe('nosniff');
    expect(okDownload.headers['content-disposition']).toContain('attachment');
    expect(Buffer.from(okDownload.body).toString('ascii')).toContain('SENSITIVE_RX_DATA');

    // Also test expired token rejected cleanly (advance clock beyond 300s TTL)
    const futureMs = Date.now() + 400 * 1000;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(futureMs);
    try {
      const expCheck = await request(app)
        .get(signedUrl)
        .set('Authorization', `Bearer ${docToken}`);
      expect(expCheck.status).toBe(403);
    } finally {
      nowSpy.mockRestore();
      await getStorageAdapter().delete(certKey);
    }
  });

  test('5. Minor guardian consent enforcement and DOCTOR_SHARE withdrawal revokes doctor link & blocks adherence', async () => {
    const docSession = await loginAndEnrollMfa('doctor', 'doctor@medifind.local', 'Password123!');
    const pLogin = await request(app)
      .post('/api/v1/auth/patient/login')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });
    const patientToken = pLogin.body.token;
    const meRes = await request(app)
      .get('/api/v1/auth/patient/me')
      .set('Authorization', `Bearer ${patientToken}`);
    const selfProfile = meRes.body.profiles.find((p) => p.relationship === 'SELF');

    // Insert a minor family profile and verify consent fails without GUARDIAN consent
    const minorIns = await pool.query(
      `INSERT INTO patient_profiles (owner_user_id, patient_code, relationship, full_name, age, is_minor)
       VALUES ($1, 'MFR-MIN-9001', 'FAMILY', 'Minor Child', 12, TRUE)
       RETURNING id`,
      [meRes.body.user.user_id]
    );
    const minorProfileId = minorIns.rows[0].id;

    const minorFail = await request(app)
      .post('/api/v1/privacy/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ patient_profile_id: minorProfileId, purpose: 'OCR_PARSE' });
    expect(minorFail.status).toBe(403);
    expect(minorFail.body.error.code).toBe('GUARDIAN_CONSENT_REQUIRED');

    const guardianOk = await request(app)
      .post('/api/v1/privacy/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ patient_profile_id: minorProfileId, purpose: 'GUARDIAN' });
    expect(guardianOk.status).toBe(201);

    const minorAfterGuardian = await request(app)
      .post('/api/v1/privacy/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ patient_profile_id: minorProfileId, purpose: 'OCR_PARSE' });
    expect(minorAfterGuardian.status).toBe(201);

    // Pair patient SELF profile with verified doctor + grant DOCTOR_SHARE consent
    await pool.query(
      `INSERT INTO doctor_patient_links (doctor_id, patient_profile_id, status, paired_at)
       VALUES ($1, $2, 'ACTIVE', NOW())
       ON CONFLICT (doctor_id, patient_profile_id) DO UPDATE SET status = 'ACTIVE', revoked_at = NULL`,
      [docSession.doctorProfile.doctor_id, selfProfile.id]
    );
    const shareConsent = await request(app)
      .post('/api/v1/privacy/consents')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        patient_profile_id: selfProfile.id,
        purpose: 'DOCTOR_SHARE',
        grantee_doctor_id: docSession.doctorProfile.doctor_id,
      });
    expect(shareConsent.status).toBe(201);

    const okAdh = await request(app)
      .get(`/api/v1/doctor/patients/${selfProfile.id}/adherence-summary`)
      .set('Authorization', `Bearer ${docSession.token}`);
    expect(okAdh.status).toBe(200);
    expect(okAdh.body.adherence_30d_percent).toBe(100);

    // Withdraw DOCTOR_SHARE consent -> link revoked & doctor immediately blocked
    const withdrawRes = await request(app)
      .post(`/api/v1/privacy/consents/${shareConsent.body.consent.id}/withdraw`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({});
    expect(withdrawRes.status).toBe(200);

    const blockedAdh = await request(app)
      .get(`/api/v1/doctor/patients/${selfProfile.id}/adherence-summary`)
      .set('Authorization', `Bearer ${docSession.token}`);
    expect(blockedAdh.status).toBe(403);
    expect(blockedAdh.body.error.code).toBe('CONSENT_REQUIRED');
  });

  test('6. Data export, grievance, Rule 7 incident tracker, and account erasure preserve audit_logs', async () => {
    const reg = await request(app)
      .post('/api/v1/auth/patient/register')
      .send({
        full_name: 'Erasure Test User',
        email: 'erase.me@medifind.local',
        password: 'StrongUser@2026!',
        age: 30,
      });
    expect(reg.status).toBe(201);
    const pToken = reg.body.token;
    const pUserId = reg.body.user.user_id;

    const expRes = await request(app)
      .get('/api/v1/privacy/export')
      .set('Authorization', `Bearer ${pToken}`);
    expect(expRes.status).toBe(200);
    expect(expRes.body.account.email).toBe('erase.me@medifind.local');

    const gRes = await request(app)
      .post('/api/v1/privacy/grievances')
      .set('Authorization', `Bearer ${pToken}`)
      .send({ category: 'CONSENT_ISSUE', description: 'Testing DPDP grievance timeline SLA.' });
    expect(gRes.status).toBe(201);
    expect(gRes.body.grievance.due_at).toBeTruthy();

    // Admin resolves grievance & logs Rule 7 72-hour security incident
    const adminSess = await loginAndEnrollMfa('admin', 'admin@medifind.local', 'Password123!');
    const gPatch = await request(app)
      .patch(`/api/v1/admin/grievances/${gRes.body.grievance.id}`)
      .set('Authorization', `Bearer ${adminSess.token}`)
      .send({ status: 'RESOLVED', resolution_note: 'Verified consent state.' });
    expect(gPatch.status).toBe(200);
    expect(gPatch.body.grievance.status).toBe('RESOLVED');

    const incCreate = await request(app)
      .post('/api/v1/admin/incidents')
      .set('Authorization', `Bearer ${adminSess.token}`)
      .send({
        title: 'Simulated Suspicious Access Attempt',
        severity: 'MEDIUM',
        description: 'Automated test breach log verifying 72-hour DPB reporting deadline.',
        initial_intimation_sent: true,
      });
    expect(incCreate.status).toBe(201);
    const inc = incCreate.body.incident;
    const diffHours =
      (new Date(inc.dpb_report_deadline).getTime() - new Date(inc.detected_at).getTime()) /
      3600000;
    expect(diffHours).toBeGreaterThanOrEqual(71.9);
    expect(diffHours).toBeLessThanOrEqual(72.1);

    const incPatch = await request(app)
      .patch(`/api/v1/admin/incidents/${inc.id}`)
      .set('Authorization', `Bearer ${adminSess.token}`)
      .send({ status: 'REPORTED', mark_dpb_detailed_report_sent: true, mark_principals_notified: true });
    expect(incPatch.status).toBe(200);
    expect(incPatch.body.incident.dpb_detailed_report_sent_at).toBeTruthy();
    expect(incPatch.body.incident.principals_notified_at).toBeTruthy();

    const eraseRes = await request(app)
      .post('/api/v1/privacy/erase')
      .set('Authorization', `Bearer ${pToken}`)
      .send({ confirm_phrase: 'DELETE MY ACCOUNT', reason: 'No longer needed' });
    expect(eraseRes.status).toBe(200);
    expect(eraseRes.body.erased).toBe(true);

    // Old token is revoked immediately
    const postEraseCall = await request(app)
      .get('/api/v1/auth/patient/me')
      .set('Authorization', `Bearer ${pToken}`);
    expect(postEraseCall.status).toBe(401);

    // PII anonymized in users table, while audit_logs rows remain intact with >=1y retention
    const uRow = await pool.query('SELECT full_name, email, status FROM users WHERE user_id = $1', [
      pUserId,
    ]);
    expect(uRow.rows[0].status).toBe('DELETED');
    expect(uRow.rows[0].full_name).toBe('Erased User');
    expect(uRow.rows[0].email).toContain('@erased.local');

    const logsRes = await pool.query(
      "SELECT action, policy_tag FROM audit_logs WHERE actor_user_id = $1 ORDER BY created_at ASC",
      [pUserId]
    );
    expect(logsRes.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['PATIENT_REGISTERED', 'DATA_EXPORTED', 'ACCOUNT_ERASED'])
    );
    expect(logsRes.rows[0].policy_tag).toBe('DPDP_MANDATORY_MIN_1Y');
  });

  test('7. Drug reference seed accurately distinguishes SCHEDULE_X, NDPS, and SCHEDULE_H1', async () => {
    const res = await pool.query(
      `SELECT generic_name, schedule_category, teleconsult_class, is_habit_forming
         FROM v2_drug_reference
        WHERE teleconsult_class = 'PROHIBITED'`
    );
    const byGeneric = Object.fromEntries(res.rows.map((r) => [r.generic_name, r]));

    expect(byGeneric.ALPRAZOLAM.schedule_category).toBe('SCHEDULE_H1');
    expect(byGeneric['ZOLPIDEM TARTRATE'].schedule_category).toBe('SCHEDULE_H1');
    expect(byGeneric['MORPHINE SULFATE'].schedule_category).toBe('NDPS');
    expect(byGeneric.METHYLPHENIDATE.schedule_category).toBe('SCHEDULE_X');
    expect(byGeneric['KETAMINE HYDROCHLORIDE'].schedule_category).toBe('SCHEDULE_X');
  });
});
