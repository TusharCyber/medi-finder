const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const OTPAuth = require('otpauth');
const request = require('supertest');
const app = require('../src/app');
const env = require('../src/config/env');
const pool = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { seedDatabase } = require('../src/db/seed');
const {
  PuppeteerChromiumPdfRenderer,
  findChromeExecutable,
  generateSignedRxPdf,
} = require('../src/services/rxPdf.service');
const { processNextVerificationJob } = require('../src/services/verificationWorker');

function makeUniquePdfBase64(tag) {
  return Buffer.from(
    `%PDF-1.4\n% Step 4 Test Doc ${tag} ${crypto.randomUUID()}\n%%EOF`,
    'ascii'
  ).toString('base64');
}

async function enrollAndLoginStaff({ identifier, password }) {
  const loginRes = await request(app)
    .post('/api/v1/auth/doctor/login')
    .send({ identifier, password });
  expect(loginRes.status).toBe(200);

  let challenge = loginRes.body.mfa_challenge_token;
  let secretBase32;

  if (loginRes.body.mfa_setup_required) {
    const enrollRes = await request(app)
      .post('/api/v1/auth/doctor/mfa/setup')
      .set('Authorization', `Bearer ${loginRes.body.token}`)
      .send({});
    expect(enrollRes.status).toBe(200);
    challenge = enrollRes.body.mfa_challenge_token;
    secretBase32 = enrollRes.body.manual_key;
  }

  const totp = new OTPAuth.TOTP({
    issuer: 'MediFind & Remind',
    label: identifier,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });

  const verRes = await request(app)
    .post('/api/v1/auth/doctor/mfa/verify')
    .send({ mfa_challenge_token: challenge, code: totp.generate() });
  expect(verRes.status).toBe(200);
  return {
    token: verRes.body.token,
    doctorProfile: verRes.body.doctor_profile,
  };
}

async function onboardAndApproveStaff({
  email,
  fullName,
  roleCode,
  clinicalSubtype,
  department,
  primaryQualification,
  additionalQualifications = [],
  regNumber = null,
  stateCouncil = null,
  staffId,
  withSpecialty = false,
}) {
  const regRes = await request(app)
    .post('/api/v1/auth/doctor/register')
    .send({
      full_name: fullName,
      email,
      password: 'StrongDoc@2026!',
      role_code: roleCode,
      clinical_subtype: clinicalSubtype,
      department,
      primary_qualification: primaryQualification,
      additional_qualifications: additionalQualifications,
      reg_number: regNumber,
      state_council: stateCouncil,
      hospital_code: 'HOSP-CBE-001',
      invite_code: 'CBE-INVITE-2026',
      hospital_staff_id_ref: staffId,
      ...(regNumber
        ? {
            reg_certificate: {
              file_name: `${staffId}_reg.pdf`,
              mime_type: 'application/pdf',
              data_base64: makeUniquePdfBase64(`${staffId}-reg`),
            },
          }
        : {}),
      hospital_id_card: {
        file_name: `${staffId}_id.pdf`,
        mime_type: 'application/pdf',
        data_base64: makeUniquePdfBase64(`${staffId}-id`),
      },
      ...(withSpecialty
        ? {
            specialty_cert: {
              file_name: `${staffId}_spec.pdf`,
              mime_type: 'application/pdf',
              data_base64: makeUniquePdfBase64(`${staffId}-spec`),
            },
          }
        : {}),
    });
  expect(regRes.status).toBe(202);
  const job = await processNextVerificationJob();
  expect(job.verificationStatus).toBe('APPROVED');
  return enrollAndLoginStaff({
    identifier: job.doctorLoginId,
    password: 'StrongDoc@2026!',
  });
}

describe('V2 Step 4A: Rx Builder, Teleconsult Guardrails, Signed PDF/QR & Adherence APIs', () => {
  let doctorSession;
  let dentistSession;
  let paSession;
  let nurseSession;
  let pharmacistSession;
  let hospAdminSession;
  let patientToken;
  let patientProfileId;

  beforeAll(async () => {
    await runMigrations();
    await seedDatabase({ reset: true });

    doctorSession = await enrollAndLoginStaff({
      identifier: 'MFR-DOC-HOSP-CBE-001-0001',
      password: 'Password123!',
    });

    dentistSession = await onboardAndApproveStaff({
      email: 'sneha.dental@medifind.local',
      fullName: 'Dr. Sneha Dental',
      roleCode: 'DOCTOR',
      clinicalSubtype: 'DENTIST',
      department: 'Dentistry',
      primaryQualification: 'BDS',
      additionalQualifications: ['MDS (Orthodontics)'],
      regNumber: 'DCI-2026-2001',
      stateCouncil: 'Tamil Nadu Dental Council',
      staffId: 'KMCH-DEN-001',
      withSpecialty: true,
    });

    paSession = await onboardAndApproveStaff({
      email: 'ananya.pa@medifind.local',
      fullName: 'Ananya PA',
      roleCode: 'CLINICAL_SUPPORT',
      clinicalSubtype: 'PA',
      department: 'Cardiology',
      primaryQualification: 'B.Sc PA',
      staffId: 'KMCH-PA-001',
    });

    nurseSession = await onboardAndApproveStaff({
      email: 'divya.nurse@medifind.local',
      fullName: 'Divya Nurse',
      roleCode: 'CLINICAL_SUPPORT',
      clinicalSubtype: 'NURSE',
      department: 'Cardiology ICU',
      primaryQualification: 'B.Sc Nursing',
      regNumber: 'TNNMC-2026-3001',
      stateCouncil: 'Tamil Nadu Nurses and Midwives Council',
      staffId: 'KMCH-NUR-001',
    });

    pharmacistSession = await onboardAndApproveStaff({
      email: 'karthik.pharm@medifind.local',
      fullName: 'Karthik Pharmacist',
      roleCode: 'HOSPITAL_PHARMACIST',
      clinicalSubtype: 'PHARMACIST',
      department: 'Hospital Pharmacy',
      primaryQualification: 'B.Pharm',
      regNumber: 'TNPC-2026-4001',
      stateCouncil: 'Tamil Nadu Pharmacy Council',
      staffId: 'KMCH-PHM-001',
    });

    hospAdminSession = await onboardAndApproveStaff({
      email: 'hosp.admin@medifind.local',
      fullName: 'Meenakshi Hospital Admin',
      roleCode: 'HOSPITAL_ADMIN',
      clinicalSubtype: 'HOSPITAL_ADMIN',
      department: 'Administration',
      primaryQualification: 'MHA',
      staffId: 'KMCH-ADM-001',
    });

    const pLogin = await request(app)
      .post('/api/v1/auth/patient/login')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });
    expect(pLogin.status).toBe(200);
    patientToken = pLogin.body.token;

    const meRes = await request(app)
      .get('/api/v1/auth/patient/me')
      .set('Authorization', `Bearer ${patientToken}`);
    patientProfileId = meRes.body.profiles.find((p) => p.relationship === 'SELF').id;
  });

  afterAll(async () => {
    await seedDatabase({ reset: true });
    await pool.end();
  });

  test('1. Teleconsult blocks SCHEDULE_H1, NDPS, and SCHEDULE_X even if client spoofs regulatory_category = OTC', async () => {
    const prohibitedDrugs = [
      'Alprazolam',
      'Zolpidem Tartrate',
      'Morphine Sulfate',
      'Methylphenidate',
      'Ketamine Hydrochloride',
    ];

    for (const drug of prohibitedDrugs) {
      const res = await request(app)
        .post('/api/v1/doctor/rx/draft')
        .set('Authorization', `Bearer ${doctorSession.token}`)
        .send({
          patient_name: 'Aarav Mehta',
          patient_age: 34,
          patient_sex: 'M',
          patient_address: '14 Gandhi Nagar, Coimbatore',
          consultation_mode: 'TELECONSULT',
          items: [
            {
              generic_name: drug,
              strength: '10 mg',
              dose_instruction: '0-0-1',
              duration_days: 5,
              total_quantity: '5 tablets',
              regulatory_category: 'OTC', // Attempted client spoof!
            },
          ],
        });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('TELECONSULT_DRUG_PROHIBITED');
    }

    // Fast medicine search returns regulatory metadata cleanly
    const searchRes = await request(app)
      .get('/api/v1/doctor/rx/medicines/search?q=Paracetamol')
      .set('Authorization', `Bearer ${doctorSession.token}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.medicines.length).toBeGreaterThanOrEqual(1);
  });

  test('2. Rule 65(10) incomplete blocked, Clause 1.5 uppercases generic_name_upper, PA can draft only & non-prescribers blocked', async () => {
    // Non-prescribers blocked from drafting & signing
    for (const sess of [nurseSession, pharmacistSession, hospAdminSession]) {
      const blockDraft = await request(app)
        .post('/api/v1/doctor/rx/draft')
        .set('Authorization', `Bearer ${sess.token}`)
        .send({
          patient_name: 'Aarav Mehta',
          patient_address: '14 Gandhi Nagar',
          consultation_mode: 'IN_PERSON',
          items: [
            {
              generic_name: 'paracetamol',
              dose_instruction: '1-0-1',
              total_quantity: '6 tablets',
            },
          ],
        });
      expect(blockDraft.status).toBe(403);
      expect(blockDraft.body.error.code).toBe('RX_AUTHORITY_FORBIDDEN');
    }

    // PA creates draft (missing patient_address -> draft OK, but sign by doctor blocked 422 RULE_65_10_INCOMPLETE)
    const paDraft = await request(app)
      .post('/api/v1/doctor/rx/draft')
      .set('Authorization', `Bearer ${paSession.token}`)
      .send({
        patient_name: 'Aarav Mehta',
        patient_age: 32,
        patient_sex: 'M',
        patient_address: '', // intentionally missing for Rule 65(10) check
        consultation_mode: 'IN_PERSON',
        language: 'ta',
        items: [
          {
            generic_name: 'paracetamol',
            brand_name: 'Dolo 650',
            strength: '650 mg',
            dose_instruction: '1-0-1',
            duration_days: 3,
            total_quantity: '6 tablets',
            patient_note_localized: 'தினமும் காலை மற்றும் இரவு உணவுக்கு பின் எடுத்துக்கொள்ளவும்',
          },
        ],
      });
    expect(paDraft.status).toBe(201);
    expect(paDraft.body.items[0].generic_name_upper).toBe('PARACETAMOL');

    // PA cannot sign own draft -> 403 RX_AUTHORITY_FORBIDDEN
    const paSign = await request(app)
      .post(`/api/v1/doctor/rx/${paDraft.body.prescription.id}/sign`)
      .set('Authorization', `Bearer ${paSession.token}`)
      .send({});
    expect(paSign.status).toBe(403);
    expect(paSign.body.error.code).toBe('RX_AUTHORITY_FORBIDDEN');

    // Doctor cannot sign draft with missing patient_address -> 422 RULE_65_10_INCOMPLETE
    const missingAddrSign = await request(app)
      .post(`/api/v1/doctor/rx/${paDraft.body.prescription.id}/sign`)
      .set('Authorization', `Bearer ${doctorSession.token}`)
      .send({});
    expect(missingAddrSign.status).toBe(422);
    expect(missingAddrSign.body.error.code).toBe('RULE_65_10_INCOMPLETE');

    // Patch draft to add address + sign cleanly -> encrypted PDF + opaque QR
    const patchRes = await request(app)
      .patch(`/api/v1/doctor/rx/${paDraft.body.prescription.id}`)
      .set('Authorization', `Bearer ${paSession.token}`)
      .send({ patient_address: '42 RS Puram, Coimbatore, Tamil Nadu' });
    expect(patchRes.status).toBe(200);

    const signRes = await request(app)
      .post(`/api/v1/doctor/rx/${paDraft.body.prescription.id}/sign`)
      .set('Authorization', `Bearer ${doctorSession.token}`)
      .send({});
    expect(signRes.status).toBe(200);
    expect(signRes.body.prescription.status).toBe('SIGNED');
    expect(signRes.body.prescription.rx_number).toMatch(/^MFR-RX-\d{4}-\d{6}$/);
    expect(signRes.body.prescription.content_sha256).toHaveLength(64);
    expect(signRes.body.prescription.signature_hmac).toBeTruthy();

    // QR URL contains ONLY opaque token (zero patient name / medicine name / PHI)
    expect(signRes.body.qr.claim_url).toMatch(/\/rx\/claim\/[A-Za-z0-9_-]+$/);
    expect(signRes.body.qr.claim_url.toUpperCase()).not.toContain('AARAV');
    expect(signRes.body.qr.claim_url.toUpperCase()).not.toContain('PARACETAMOL');

    // Signed PDF stored encrypted at rest & downloadable via signed URL
    const pdfKey = signRes.body.prescription.pdf_object_key;
    const diskPath = path.join(env.localStorageDir, `${pdfKey}.enc`);
    expect(fs.existsSync(diskPath)).toBe(true);
    expect(fs.readFileSync(diskPath).includes(Buffer.from('PARACETAMOL'))).toBe(false);

    const pdfDl = await request(app)
      .get(signRes.body.pdf_download.url)
      .set('Authorization', `Bearer ${doctorSession.token}`);
    expect(pdfDl.status).toBe(200);
    expect(pdfDl.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(pdfDl.body).toString('utf8')).toContain('%PDF-1.4');

    // Nurse can print handout cleanly without edit/sign rights
    const handoutRes = await request(app)
      .get(`/api/v1/clinical-support/rx/${signRes.body.prescription.id}/handout`)
      .set('Authorization', `Bearer ${nurseSession.token}`);
    expect(handoutRes.status).toBe(200);
    expect(handoutRes.body.pdf_download.url).toContain('/api/v1/storage/download/');
    expect(handoutRes.body.qr.qr_data_url).toContain('data:image/png;base64,');

    // Pharmacist cannot access Nurse clinical-support handout route
    const pharmBlockedSupport = await request(app)
      .get('/api/v1/clinical-support/rx/handouts')
      .set('Authorization', `Bearer ${pharmacistSession.token}`);
    expect(pharmBlockedSupport.status).toBe(403);

    // Signed Rx cannot be PATCHed via API or mutated/deleted in SQL
    const patchSigned = await request(app)
      .patch(`/api/v1/doctor/rx/${signRes.body.prescription.id}`)
      .set('Authorization', `Bearer ${doctorSession.token}`)
      .send({ patient_name: 'Tampered' });
    expect(patchSigned.status).toBe(409);
    expect(patchSigned.body.error.code).toBe('RX_ALREADY_SIGNED');

    await expect(
      pool.query("UPDATE prescriptions SET patient_address = 'Tampered' WHERE id = $1", [
        signRes.body.prescription.id,
      ])
    ).rejects.toThrow(/immutable/i);
    await expect(
      pool.query('DELETE FROM prescriptions WHERE id = $1', [signRes.body.prescription.id])
    ).rejects.toThrow(/immutable/i);
    await expect(
      pool.query("UPDATE prescription_items SET strength = '999 mg' WHERE prescription_id = $1", [
        signRes.body.prescription.id,
      ])
    ).rejects.toThrow(/immutable/i);

    // Repeat Rx always creates a fresh DRAFT (never auto-signed)
    const repeatRes = await request(app)
      .post(`/api/v1/doctor/rx/${signRes.body.prescription.id}/repeat`)
      .set('Authorization', `Bearer ${doctorSession.token}`)
      .send({});
    expect(repeatRes.status).toBe(201);
    expect(repeatRes.body.prescription.status).toBe('DRAFT');
    expect(repeatRes.body.prescription.is_locked).toBe(false);
    expect(repeatRes.body.prescription.rx_number).toBeNull();
  });

  test('3. Pharmacist QR lookup, Rule 65(11) repeat cap, expired/revoked QR rejection & Dental Rx tagging', async () => {
    // Create & sign Rx by Dentist (DENTAL_RX, allow_repeats: false)
    const denDraft = await request(app)
      .post('/api/v1/doctor/rx/draft')
      .set('Authorization', `Bearer ${dentistSession.token}`)
      .send({
        patient_name: 'Aarav Mehta',
        patient_address: '14 Gandhi Nagar, Coimbatore',
        consultation_mode: 'IN_PERSON',
        allow_repeats: false,
        language: 'hi',
        items: [
          {
            generic_name: 'amoxicillin',
            strength: '500 mg',
            dose_instruction: '1-1-1',
            duration_days: 5,
            total_quantity: '15 capsules',
            patient_note_localized: 'भोजन के बाद दिन में तीन बार लें',
          },
        ],
      });
    expect(denDraft.status).toBe(201);

    const denSign = await request(app)
      .post(`/api/v1/doctor/rx/${denDraft.body.prescription.id}/sign`)
      .set('Authorization', `Bearer ${dentistSession.token}`)
      .send({});
    expect(denSign.status).toBe(200);

    // Pharmacist QR lookup & first dispense succeeds; second dispense blocked 422 REPEAT_LIMIT_EXCEEDED
    const lookupRes = await request(app)
      .post('/api/v1/hospital-pharmacy/qr/lookup')
      .set('Authorization', `Bearer ${pharmacistSession.token}`)
      .send({ qr_token_or_url: denSign.body.qr.claim_url });
    expect(lookupRes.status).toBe(200);
    expect(lookupRes.body.prescription.rx_number).toBe(denSign.body.prescription.rx_number);
    expect(lookupRes.body.prescription.remaining_dispenses).toBe(1);

    const disp1 = await request(app)
      .post(`/api/v1/hospital-pharmacy/rx/${denSign.body.prescription.id}/dispense`)
      .set('Authorization', `Bearer ${pharmacistSession.token}`)
      .send({ dispense_status: 'DISPENSED', pharmacist_note: 'Batch A dispensed' });
    expect(disp1.status).toBe(201);

    const disp2 = await request(app)
      .post(`/api/v1/hospital-pharmacy/rx/${denSign.body.prescription.id}/dispense`)
      .set('Authorization', `Bearer ${pharmacistSession.token}`)
      .send({ dispense_status: 'DISPENSED', pharmacist_note: 'Repeat attempt' });
    expect(disp2.status).toBe(422);
    expect(disp2.body.error.code).toBe('REPEAT_LIMIT_EXCEEDED');

    // Cancel Rx -> revokes QR token -> lookup returns 410 QR_TOKEN_REVOKED
    const cancelRes = await request(app)
      .post(`/api/v1/doctor/rx/${denSign.body.prescription.id}/cancel`)
      .set('Authorization', `Bearer ${dentistSession.token}`)
      .send({ reason: 'Switched antibiotic course after sensitivity check.' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.prescription.status).toBe('CANCELLED');

    const revokedLookup = await request(app)
      .post('/api/v1/hospital-pharmacy/qr/lookup')
      .set('Authorization', `Bearer ${pharmacistSession.token}`)
      .send({ qr_token_or_url: denSign.body.qr.token });
    expect(revokedLookup.status).toBe(410);
    expect(revokedLookup.body.error.code).toBe('QR_TOKEN_REVOKED');
  });

  test('4. Patient QR claim (enforcing DOCTOR_SHARE consent), adherence logging & immediate revocation block', async () => {
    const draft = await request(app)
      .post('/api/v1/doctor/rx/draft')
      .set('Authorization', `Bearer ${doctorSession.token}`)
      .send({
        patient_profile_id: patientProfileId,
        patient_name: 'Aarav Mehta',
        patient_address: '14 Gandhi Nagar, Coimbatore',
        consultation_mode: 'IN_PERSON',
        items: [
          {
            generic_name: 'paracetamol',
            strength: '650 mg',
            dose_instruction: '1-0-1',
            duration_days: 3,
            total_quantity: '6 tablets',
          },
        ],
      });
    expect(draft.status).toBe(201);

    const signed = await request(app)
      .post(`/api/v1/doctor/rx/${draft.body.prescription.id}/sign`)
      .set('Authorization', `Bearer ${doctorSession.token}`)
      .send({});
    expect(signed.status).toBe(200);

    // Without DOCTOR_SHARE consent -> 403 CONSENT_REQUIRED
    const blockedClaim = await request(app)
      .post('/api/v1/patient/rx/claim-qr')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ qr_token_or_url: signed.body.qr.claim_url });
    expect(blockedClaim.status).toBe(403);
    expect(blockedClaim.body.error.code).toBe('CONSENT_REQUIRED');

    // Claim with explicit DOCTOR_SHARE consent + activate alarms
    const okClaim = await request(app)
      .post('/api/v1/patient/rx/claim-qr')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        qr_token_or_url: signed.body.qr.claim_url,
        grant_doctor_share: true,
        activate_alarms: true,
      });
    expect(okClaim.status).toBe(200);
    expect(okClaim.body.claimed).toBe(true);
    expect(okClaim.body.schedules.length).toBe(1);

    // Patient logs adherence event
    const logRes = await request(app)
      .post('/api/v1/patient/adherence/log')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        schedule_id: okClaim.body.schedules[0].id,
        action: 'TAKEN',
        client_event_id: `evt-${crypto.randomUUID()}`,
      });
    expect(logRes.status).toBe(201);

    // Doctor views adherence summary cleanly
    const adhOk = await request(app)
      .get(`/api/v1/doctor/adherence/summary?patient_profile_id=${patientProfileId}`)
      .set('Authorization', `Bearer ${doctorSession.token}`);
    expect(adhOk.status).toBe(200);
    expect(adhOk.body.summaries[0].taken_30d).toBeGreaterThanOrEqual(1);

    // Patient withdraws DOCTOR_SHARE consent -> Doctor immediately gets 403 CONSENT_REQUIRED & patient vanishes from list
    const withdrawRes = await request(app)
      .post('/api/v1/privacy/consents/withdraw')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ purpose: 'DOCTOR_SHARE', patient_profile_id: patientProfileId });
    expect(withdrawRes.status).toBe(200);

    const adhBlocked = await request(app)
      .get(`/api/v1/doctor/adherence/summary?patient_profile_id=${patientProfileId}`)
      .set('Authorization', `Bearer ${doctorSession.token}`);
    expect(adhBlocked.status).toBe(403);
    expect(adhBlocked.body.error.code).toBe('CONSENT_REQUIRED');

    const adhList = await request(app)
      .get('/api/v1/doctor/adherence/summary')
      .set('Authorization', `Bearer ${doctorSession.token}`);
    expect(adhList.status).toBe(200);
    expect(adhList.body.summaries.find((s) => s.patient_profile_id === patientProfileId)).toBeUndefined();

    // Expired QR check
    await pool.query(
      "UPDATE prescription_qr_tokens SET expires_at = NOW() - INTERVAL '1 hour' WHERE prescription_id = $1",
      [signed.body.prescription.id]
    );
    const expLookup = await request(app)
      .post('/api/v1/hospital-pharmacy/qr/lookup')
      .set('Authorization', `Bearer ${pharmacistSession.token}`)
      .send({ qr_token_or_url: signed.body.qr.token });
    expect(expLookup.status).toBe(410);
    expect(expLookup.body.error.code).toBe('QR_TOKEN_EXPIRED');
  });

  test('5. Doctor specialty templates CRUD + Chromium Noto Tamil/Hindi PDF smoke test', async () => {
    const tplCreate = await request(app)
      .post('/api/v1/doctor/rx/templates')
      .set('Authorization', `Bearer ${doctorSession.token}`)
      .send({
        title: 'Cardiology Secondary Prevention',
        specialty: 'Cardiology',
        language: 'ta',
        items: [
          {
            generic_name: 'atorvastatin',
            strength: '20 mg',
            dose_instruction: '0-0-1',
            duration_days: 30,
            total_quantity: '30 tablets',
            patient_note_localized: 'இரவு உணவுக்குப் பிறகு எடுத்துக்கொள்ளவும்',
          },
        ],
      });
    expect(tplCreate.status).toBe(201);
    expect(tplCreate.body.template.specialty).toBe('Cardiology');

    const chromeExec = findChromeExecutable();
    if (!chromeExec) {
      console.warn('Skipping Chromium smoke test: local Chrome/Chromium executable not found.');
      return;
    }

    const renderer = new PuppeteerChromiumPdfRenderer();
    const out = await generateSignedRxPdf({
      prescription: {
        rx_number: 'MFR-RX-2026-999999',
        patient_name: 'Aarav Mehta',
        patient_age: 34,
        patient_sex: 'M',
        patient_address: '14 Gandhi Nagar, Coimbatore',
        consultation_mode: 'IN_PERSON',
        diagnosis_summary: 'Viral Fever',
        allow_repeats: false,
        max_repeats: 0,
        language: 'ta',
        signed_at: new Date().toISOString(),
      },
      items: [
        {
          generic_name_upper: 'PARACETAMOL',
          brand_name: 'Dolo 650',
          strength: '650 mg',
          dosage_form: 'TABLET',
          dose_instruction: '1-0-1',
          meal_timing: 'AFTER_FOOD',
          duration_days: 3,
          total_quantity: '6 tablets',
          regulatory_category: 'OTC',
          patient_note_localized: 'தமிழ்: உணவுக்குப் பின் | हिन्दी: भोजन के बाद लें',
        },
      ],
      doctorProfile: {
        full_name: 'Dr. Kavya Krishnan',
        qualification: 'MBBS, MD, DM (Cardiology)',
        reg_number: 'TNMC-54321',
        state_council: 'Tamil Nadu Medical Council',
        department: 'Cardiology',
        doctor_login_id: 'MFR-DOC-HOSP-CBE-001-0001',
        rx_authority: 'FULL_RX',
      },
      hospitalRow: {
        name: 'Kovai Medical Centre & Hospital',
        address: '99 Avinashi Road, Coimbatore',
        hospital_code: 'HOSP-CBE-001',
      },
      opaqueToken: 'test_opaque_qr_token_smoke_123456',
      renderer,
    });

    expect(Buffer.isBuffer(out.pdfBuffer)).toBe(true);
    expect(out.pdfBuffer.subarray(0, 4).toString('ascii')).toBe('%PDF');
    expect(out.pdfBuffer.length).toBeGreaterThan(5000);
  });
});
