const crypto = require('crypto');
const OTPAuth = require('otpauth');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { seedDatabase } = require('../src/db/seed');

async function loginDoctorWithMfa() {
  const loginRes = await request(app)
    .post('/api/v1/auth/doctor/login')
    .send({ identifier: 'MFR-DOC-HOSP-CBE-001-0001', password: 'Password123!' });
  expect(loginRes.status).toBe(200);

  const enrollRes = await request(app)
    .post('/api/v1/auth/doctor/mfa/setup')
    .set('Authorization', `Bearer ${loginRes.body.token}`)
    .send({});
  expect(enrollRes.status).toBe(200);

  const totp = new OTPAuth.TOTP({
    issuer: 'MediFind & Remind',
    label: 'MFR-DOC-HOSP-CBE-001-0001',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(enrollRes.body.manual_key),
  });

  const verRes = await request(app)
    .post('/api/v1/auth/doctor/mfa/verify')
    .send({ mfa_challenge_token: enrollRes.body.mfa_challenge_token, code: totp.generate() });
  expect(verRes.status).toBe(200);
  return verRes.body.token;
}

describe('V2 Step 5A: Patient Consent Notices, QR Preview/Idempotency, Caregiver Alerts, Offline Sync & Erasure', () => {
  let doctorToken;
  let patientToken;
  let patient2Token;
  let patientProfileId;
  let signedRxId;
  let qrClaimUrl;
  let signedItemId;

  beforeAll(async () => {
    await runMigrations();
    await seedDatabase({ reset: true });

    doctorToken = await loginDoctorWithMfa();

    // Login patient 1 via v1 auth (verify v2_patient_token is issued cleanly for Flutter)
    const p1Login = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });
    expect(p1Login.status).toBe(200);
    expect(p1Login.body.v2_patient_token).toBeTruthy();
    patientToken = p1Login.body.v2_patient_token;

    const meRes = await request(app)
      .get('/api/v1/auth/patient/me')
      .set('Authorization', `Bearer ${patientToken}`);
    patientProfileId = meRes.body.profiles.find((p) => p.relationship === 'SELF').id;

    // Register patient 2 for cross-patient QR claim collision test
    const p2Reg = await request(app)
      .post('/api/v1/auth/patient/register')
      .send({
        full_name: 'Patient Two',
        email: 'patient.two@medifind.local',
        password: 'StrongPat@2026!',
      });
    expect(p2Reg.status).toBe(201);
    patient2Token = p2Reg.body.token;

    // Doctor creates & signs an Rx for QR handoff
    const draft = await request(app)
      .post('/api/v1/doctor/rx/draft')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({
        patient_name: 'Aarav Mehta',
        patient_age: 34,
        patient_sex: 'M',
        patient_address: '14 Gandhi Nagar, Coimbatore',
        consultation_mode: 'IN_PERSON',
        language: 'ta',
        items: [
          {
            generic_name: 'paracetamol',
            strength: '650 mg',
            dose_instruction: '1-0-1',
            duration_days: 3,
            total_quantity: '6 tablets',
            patient_note_localized: 'உணவுக்கு பின் எடுத்துக்கொள்ளவும்',
          },
        ],
      });
    expect(draft.status).toBe(201);
    signedItemId = draft.body.items[0].id;

    const signed = await request(app)
      .post(`/api/v1/doctor/rx/${draft.body.prescription.id}/sign`)
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({});
    expect(signed.status).toBe(200);
    signedRxId = signed.body.prescription.id;
    qrClaimUrl = signed.body.qr.claim_url;
  });

  afterAll(async () => {
    await seedDatabase({ reset: true });
    await pool.end();
  });

  test('1. Standalone multilingual consent notices (en/ta/hi) & itemized grant/withdraw', async () => {
    for (const lang of ['en', 'ta', 'hi']) {
      const res = await request(app).get(`/api/v1/patient/consent/notices?lang=${lang}`);
      expect(res.status).toBe(200);
      expect(res.body.lang).toBe(lang);
      expect(res.body.purposes.MEDICATION_ALARMS).toBeTruthy();
      expect(res.body.purposes.DOCTOR_SHARE).toBeTruthy();
      expect(res.body.purposes.CAREGIVER_ALERTS).toBeTruthy();
    }

    const grantAlarms = await request(app)
      .post('/api/v1/patient/consents/MEDICATION_ALARMS/grant')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ channel: 'MOBILE_APP', language: 'ta' });
    expect(grantAlarms.status).toBe(201);
    expect(grantAlarms.body.consent.purpose).toBe('MEDICATION_ALARMS');

    const listConsents = await request(app)
      .get('/api/v1/patient/consents')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(listConsents.status).toBe(200);
    expect(listConsents.body.active_purposes).toContain('MEDICATION_ALARMS');
  });

  test('2. QR preview -> idempotent claim for same patient -> 409 QR_ALREADY_CLAIMED for another patient -> GET /rx & /:id', async () => {
    const prevRes = await request(app)
      .post('/api/v1/patient/rx/preview-qr')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ qr_token_or_url: qrClaimUrl });
    expect(prevRes.status).toBe(200);
    expect(prevRes.body.preview.doctor_name).toBe('Dr. Kavya Krishnan');
    expect(prevRes.body.preview.medicine_count).toBe(1);
    expect(prevRes.body.preview.already_claimed_by_you).toBe(false);

    // First claim with explicit DOCTOR_SHARE consent
    const claim1 = await request(app)
      .post('/api/v1/patient/rx/claim-qr')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ qr_token_or_url: qrClaimUrl, grant_doctor_share: true, activate_alarms: true });
    expect(claim1.status).toBe(200);
    expect(claim1.body.already_claimed_by_you).toBe(false);

    // Re-scan by same patient -> idempotent return
    const claim2 = await request(app)
      .post('/api/v1/patient/rx/claim-qr')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ qr_token_or_url: qrClaimUrl });
    expect(claim2.status).toBe(200);
    expect(claim2.body.already_claimed_by_you).toBe(true);

    // Scan by DIFFERENT patient -> 409 QR_ALREADY_CLAIMED
    const otherPreview = await request(app)
      .post('/api/v1/patient/rx/preview-qr')
      .set('Authorization', `Bearer ${patient2Token}`)
      .send({ qr_token_or_url: qrClaimUrl });
    expect(otherPreview.status).toBe(409);
    expect(otherPreview.body.error.code).toBe('QR_ALREADY_CLAIMED');

    const otherClaim = await request(app)
      .post('/api/v1/patient/rx/claim-qr')
      .set('Authorization', `Bearer ${patient2Token}`)
      .send({ qr_token_or_url: qrClaimUrl, grant_doctor_share: true });
    expect(otherClaim.status).toBe(409);
    expect(otherClaim.body.error.code).toBe('QR_ALREADY_CLAIMED');

    // Patient Rx list & detail endpoints work with signed PDF URL
    const listRx = await request(app)
      .get('/api/v1/patient/rx')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(listRx.status).toBe(200);
    expect(listRx.body.prescriptions.some((r) => r.id === signedRxId)).toBe(true);

    const getRx = await request(app)
      .get(`/api/v1/patient/rx/${signedRxId}`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(getRx.status).toBe(200);
    expect(getRx.body.pdf_download.url).toContain('/api/v1/storage/download/');
  });

  test('3. Offline idempotent adherence batch sync (client_event_uuid deduplication) & immediate DOCTOR_SHARE withdrawal', async () => {
    const evt1 = crypto.randomUUID();
    const evt2 = crypto.randomUUID();

    const sync1 = await request(app)
      .post('/api/v1/patient/adherence/sync')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        events: [
          {
            client_event_uuid: evt1,
            prescription_item_id: signedItemId,
            action: 'TAKEN',
            scheduled_at: new Date().toISOString(),
          },
          {
            client_event_uuid: evt2,
            prescription_item_id: signedItemId,
            action: 'SKIPPED',
            scheduled_at: new Date().toISOString(),
            skip_reason: 'Fasting check',
          },
        ],
      });
    expect(sync1.status).toBe(200);
    expect(sync1.body.synced_count).toBe(2);
    expect(sync1.body.deduplicated_count).toBe(0);

    // Re-send same batch + duplicate evt1 -> deduplicated cleanly
    const sync2 = await request(app)
      .post('/api/v1/patient/adherence/sync')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        events: [
          {
            client_event_uuid: evt1,
            prescription_item_id: signedItemId,
            action: 'TAKEN',
            scheduled_at: new Date().toISOString(),
          },
        ],
      });
    expect(sync2.status).toBe(200);
    expect(sync2.body.synced_count).toBe(0);
    expect(sync2.body.deduplicated_count).toBe(1);

    const summary = await request(app)
      .get('/api/v1/patient/adherence/summary?days=7')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(summary.status).toBe(200);
    expect(summary.body.taken_events).toBeGreaterThanOrEqual(1);
    expect(summary.body.skipped_events).toBeGreaterThanOrEqual(1);

    // Withdraw DOCTOR_SHARE -> Doctor adherence summary immediately blocks 403 CONSENT_REQUIRED
    const withdraw = await request(app)
      .post('/api/v1/patient/consents/DOCTOR_SHARE/withdraw')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({});
    expect(withdraw.status).toBe(200);

    const docAdh = await request(app)
      .get(`/api/v1/doctor/adherence/summary?patient_profile_id=${patientProfileId}`)
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(docAdh.status).toBe(403);
    expect(docAdh.body.error.code).toBe('CONSENT_REQUIRED');
  });

  test('4. Caregiver invite/revoke scoped strictly to CAREGIVER_ALERTS + grievances + DPDP erasure retains statutory logs', async () => {
    // Blocked without CAREGIVER_ALERTS consent
    const noConsentCg = await request(app)
      .post('/api/v1/patient/caregivers/invite')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ caregiver_contact: 'caregiver@medifind.local', caregiver_name: 'Meera Mehta' });
    expect(noConsentCg.status).toBe(403);
    expect(noConsentCg.body.error.code).toBe('CONSENT_REQUIRED');

    // Grant CAREGIVER_ALERTS -> invite works -> withdraw revokes caregiver link
    await request(app)
      .post('/api/v1/patient/consents/CAREGIVER_ALERTS/grant')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({});

    const invOk = await request(app)
      .post('/api/v1/patient/caregivers/invite')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ caregiver_contact: 'caregiver@medifind.local', caregiver_name: 'Meera Mehta' });
    expect(invOk.status).toBe(201);
    const cgId = invOk.body.caregiver.id;

    const revOk = await request(app)
      .post(`/api/v1/patient/caregivers/${cgId}/revoke`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({});
    expect(revOk.status).toBe(200);
    expect(revOk.body.caregiver.status).toBe('REVOKED');

    // Patient grievance
    const grvRes = await request(app)
      .post('/api/v1/patient/grievances')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        category: 'CONSENT_ISSUE',
        description: 'Testing patient DPDP privacy grievance flow.',
      });
    expect(grvRes.status).toBe(201);

    // Erasure request on patient2
    const eraseRes = await request(app)
      .post('/api/v1/patient/account/erasure-request')
      .set('Authorization', `Bearer ${patient2Token}`)
      .send({ confirm_phrase: 'DELETE MY ACCOUNT', reason: 'Closing test account' });
    expect(eraseRes.status).toBe(200);
    expect(eraseRes.body.erased).toBe(true);
    expect(eraseRes.body.retained_legal_records.length).toBeGreaterThanOrEqual(2);

    // Subsequent call with erased patient2 token is rejected
    const afterErase = await request(app)
      .get('/api/v1/patient/rx')
      .set('Authorization', `Bearer ${patient2Token}`);
    expect(afterErase.status).toBe(401);
  });
});
