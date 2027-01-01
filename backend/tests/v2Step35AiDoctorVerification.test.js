const crypto = require('crypto');
const OTPAuth = require('otpauth');
const request = require('supertest');
const app = require('../src/app');
const { loadEnvConfig } = require('../src/config/env');
const pool = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { seedDatabase } = require('../src/db/seed');
const {
  DECISION_JSON_SCHEMA,
  GeminiAiDecisionProvider,
  enforceFailClosedPolicy,
} = require('../src/services/doctorVerificationAgent');
const { processNextVerificationJob } = require('../src/services/verificationWorker');

function makeUniquePdfBase64(tag) {
  return Buffer.from(
    `%PDF-1.4\n% Step 3.5 Test Cert ${tag} ${crypto.randomUUID()}\n%%EOF`,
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

describe('V2 Step 3.5: Hospital-Scoped Doctor ID & Autonomous Fail-Closed AI Verification Agent', () => {
  let adminToken;

  beforeAll(async () => {
    await runMigrations();
    await seedDatabase({ reset: true });
    adminToken = await loginAdminWith2fa();
  });

  afterAll(async () => {
    await seedDatabase({ reset: true });
    await pool.end();
  });

  test('1. Valid doctor application is queued (202), auto-APPROVED by async worker, receives unique doctor_login_id, and is NOT queued for admin review', async () => {
    const res = await request(app)
      .post('/api/v1/auth/doctor/register')
      .send({
        full_name: 'Dr. Meera Subramanian',
        email: 'meera.subramanian@medifind.local',
        password: 'StrongDoc@2026!',
        role_code: 'DOCTOR',
        clinical_subtype: 'PHYSICIAN',
        department: 'Internal Medicine',
        primary_qualification: 'MBBS',
        additional_qualifications: ['MD (General Medicine)'],
        qualification: 'MBBS, MD (General Medicine)',
        reg_number: 'TNMC-2026-1001',
        state_council: 'Tamil Nadu Medical Council',
        hospital_code: 'HOSP-CBE-001',
        invite_code: 'CBE-INVITE-2026',
        hospital_staff_id_ref: 'KMCH-EMP-441',
        reg_certificate: {
          file_name: 'tnmc_cert.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('meera'),
        },
        hospital_id_card: {
          file_name: 'kmch_id.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('meera-id'),
        },
        specialty_cert: {
          file_name: 'md_degree.pdf',
          mime_type: 'application/pdf',
          data_base64: makeUniquePdfBase64('meera-md'),
        },
      });

    expect(res.status).toBe(202);
    expect(res.body.next_step).toBe('VERIFICATION_IN_PROGRESS');
    expect(res.body.verification_status).toBe('QUEUED');

    const workerRes = await processNextVerificationJob();
    expect(workerRes.processed).toBe(true);
    expect(workerRes.verificationStatus).toBe('APPROVED');
    expect(workerRes.doctorLoginId).toMatch(/^MFR-DOC-HOSP-CBE-001-\d{4}$/);
    expect(workerRes.summaryReason.length).toBeGreaterThanOrEqual(15);
    expect(workerRes.checks.every((c) => c.status === 'PASS')).toBe(true);

    // Not queued in admin_review_queue
    const qRes = await pool.query(
      'SELECT * FROM admin_review_queue WHERE doctor_profile_id = $1',
      [res.body.application_ref]
    );
    expect(qRes.rowCount).toBe(0);

    // Applicant-only status endpoint returns ISSUED doctor_login_id and blocks other users
    const okStatus = await request(app)
      .get(`/api/v1/auth/doctor/application-status/${res.body.application_ref}`)
      .set('Authorization', `Bearer ${res.body.application_status_token}`);
    expect(okStatus.status).toBe(200);
    expect(okStatus.body.verification_status).toBe('APPROVED');
    expect(okStatus.body.doctor_login_id).toBe(workerRes.doctorLoginId);

    const noAuthStatus = await request(app).get(
      `/api/v1/auth/doctor/application-status/${res.body.application_ref}`
    );
    expect(noAuthStatus.status).toBe(401);

    // Login using issued hospital-scoped doctor_login_id + MFA works cleanly
    const docLogin = await request(app)
      .post('/api/v1/auth/doctor/login')
      .send({ identifier: workerRes.doctorLoginId, password: 'StrongDoc@2026!' });
    expect(docLogin.status).toBe(200);
    expect(docLogin.body.mfa_required).toBe(true);
    expect(docLogin.body.next_step).toBe('MFA_SETUP_REQUIRED');
  });

  test('2. Non-doctor accounts attempting Doctor Portal login get 403 NON_DOCTOR_FORBIDDEN + audit log', async () => {
    for (const identifier of ['patient@medifind.local', 'pharmacist@medifind.local']) {
      const res = await request(app)
        .post('/api/v1/auth/doctor/login')
        .send({ identifier, password: 'Password123!' });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('NON_DOCTOR_FORBIDDEN');
    }

    const auditRes = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM audit_logs WHERE action = 'NON_DOCTOR_PORTAL_LOGIN_BLOCKED'"
    );
    expect(auditRes.rows[0].cnt).toBeGreaterThanOrEqual(2);
  });

  test('3. Fake reg no., mismatched name, blacklisted doctor, bad invite code, and duplicate reg no. are auto-CANCELLED & escalated', async () => {
    const scenarios = [
      {
        label: 'fake_reg',
        email: 'fake.reg@medifind.local',
        full_name: 'Dr. Fake Number',
        reg_number: 'TNMC-000000-FAKE',
        qualification: 'MBBS',
        staff_id: 'KMCH-EMP-002',
        invite_code: 'CBE-INVITE-2026',
      },
      {
        label: 'name_mismatch',
        email: 'mismatch.name@medifind.local',
        full_name: 'Dr. Wrong Person Name',
        reg_number: 'TNMC-2026-8888',
        qualification: 'MBBS, DNB',
        staff_id: 'KMCH-EMP-8888',
        invite_code: 'CBE-INVITE-2026',
      },
      {
        label: 'blacklisted',
        email: 'blacklisted.doc@medifind.local',
        full_name: 'Dr. Blacklisted Fraud',
        reg_number: 'BLACKLISTED-999',
        qualification: 'MBBS',
        staff_id: 'KMCH-EMP-BLACKLIST',
        invite_code: 'CBE-INVITE-2026',
      },
      {
        label: 'bad_invite',
        email: 'bad.invite@medifind.local',
        full_name: 'Dr. Priya Ramanathan',
        reg_number: 'TNMC-2026-8888',
        qualification: 'MBBS, DNB (Pediatrics)',
        primary_qualification: 'MBBS',
        additional_qualifications: ['DNB (Pediatrics)'],
        department: 'Pediatrics',
        staff_id: 'KMCH-EMP-8888',
        invite_code: 'WRONG-INVITE-CODE',
        withSpecCert: true,
      },
      {
        label: 'duplicate_reg',
        email: 'dup.reg@medifind.local',
        full_name: 'Dr. Meera Subramanian',
        reg_number: 'TNMC-2026-1001',
        qualification: 'MBBS, MD (General Medicine)',
        staff_id: 'KMCH-EMP-441',
        invite_code: 'CBE-INVITE-2026',
      },
    ];

    for (const s of scenarios) {
      const regRes = await request(app)
        .post('/api/v1/auth/doctor/register')
        .send({
          full_name: s.full_name,
          email: s.email,
          password: 'StrongDoc@2026!',
          qualification: s.qualification,
          primary_qualification: s.primary_qualification || 'MBBS',
          additional_qualifications: s.additional_qualifications || [],
          department: s.department || 'General Medicine',
          reg_number: s.reg_number,
          state_council: 'Tamil Nadu Medical Council',
          hospital_code: 'HOSP-CBE-001',
          invite_code: s.invite_code,
          hospital_staff_id_ref: s.staff_id,
          reg_certificate: {
            file_name: `${s.label}.pdf`,
            mime_type: 'application/pdf',
            data_base64: makeUniquePdfBase64(s.label),
          },
          hospital_id_card: {
            file_name: `${s.label}-id.pdf`,
            mime_type: 'application/pdf',
            data_base64: makeUniquePdfBase64(`${s.label}-id`),
          },
          ...(s.withSpecCert
            ? {
                specialty_cert: {
                  file_name: `${s.label}-spec.pdf`,
                  mime_type: 'application/pdf',
                  data_base64: makeUniquePdfBase64(`${s.label}-spec`),
                },
              }
            : {}),
        });

      expect(regRes.status).toBe(202);
      const jobRes = await processNextVerificationJob();
      expect(jobRes.processed).toBe(true);
      expect(jobRes.verificationStatus).toBe('CANCELLED');
      expect(jobRes.doctorLoginId).toBeNull();
      expect(jobRes.summaryReason.length).toBeGreaterThanOrEqual(15);

      // Cancelled applicant login receives APPLICANT_STATUS_ONLY REQUEST_CANCELLED state (no portal access)
      const cancelledLogin = await request(app)
        .post('/api/v1/auth/doctor/login')
        .send({ identifier: s.email, password: 'StrongDoc@2026!' });
      expect(cancelledLogin.status).toBe(200);
      expect(cancelledLogin.body.next_step).toBe('REQUEST_CANCELLED');
      expect(cancelledLogin.body.doctor_login_id).toBeNull();

      const clinicalBlock = await request(app)
        .get('/api/v1/doctor/verified-status')
        .set('Authorization', `Bearer ${cancelledLogin.body.token}`);
      expect(clinicalBlock.status).toBe(403);
      expect(clinicalBlock.body.error.code).toBe('INSUFFICIENT_TOKEN_SCOPE');
    }

    // All 5 cancelled cases exist in OPEN admin_review_queue
    const qRes = await request(app)
      .get('/api/v1/admin/review-queue?status=OPEN')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(qRes.status).toBe(200);
    expect(qRes.body.review_queue.length).toBeGreaterThanOrEqual(5);
  });

  test('4. Code-level fail-closed guard overrides optimistic AI approval on failed hard gate, low confidence, high risk, or AI error', () => {
    const passingChecks = [
      { code: 'HOSPITAL_AUTH', status: 'PASS', detail: 'Active' },
      { code: 'REGISTRY_MATCH', status: 'PASS', detail: 'Matched' },
    ];

    const hardFail = enforceFailClosedPolicy({
      hardChecks: [
        { code: 'HOSPITAL_AUTH', status: 'FAIL', detail: 'Invalid invite' },
      ],
      registryStatus: 'MATCHED',
      aiResult: {
        modelVersion: 'gemini-helium',
        output: {
          decision: 'APPROVED',
          confidence_score: 99,
          risk_score: 1,
          summary_reason: 'Optimistic model output that must be overridden.',
          checks: passingChecks,
        },
      },
      aiError: null,
    });
    expect(hardFail.decision).toBe('CANCELLED');

    const lowConf = enforceFailClosedPolicy({
      hardChecks: passingChecks,
      registryStatus: 'MATCHED',
      aiResult: {
        modelVersion: 'gemini-helium',
        output: {
          decision: 'APPROVED',
          confidence_score: 84,
          risk_score: 5,
          summary_reason: 'Low confidence model output that must fail closed.',
          checks: passingChecks,
        },
      },
      aiError: null,
    });
    expect(lowConf.decision).toBe('CANCELLED');

    const highRisk = enforceFailClosedPolicy({
      hardChecks: passingChecks,
      registryStatus: 'MATCHED',
      aiResult: {
        modelVersion: 'gemini-helium',
        output: {
          decision: 'APPROVED',
          confidence_score: 95,
          risk_score: 21,
          summary_reason: 'High risk model output that must fail closed.',
          checks: passingChecks,
        },
      },
      aiError: null,
    });
    expect(highRisk.decision).toBe('CANCELLED');

    const timeoutErr = enforceFailClosedPolicy({
      hardChecks: passingChecks,
      registryStatus: 'MATCHED',
      aiResult: null,
      aiError: new Error('AI verification request timed out'),
    });
    expect(timeoutErr.decision).toBe('CANCELLED');

    const malformed = enforceFailClosedPolicy({
      hardChecks: passingChecks,
      registryStatus: 'MATCHED',
      aiResult: { modelVersion: 'gemini-helium', output: { bad: 'json' } },
      aiError: null,
    });
    expect(malformed.decision).toBe('CANCELLED');
  });

  test('5. GeminiAiDecisionProvider passes store:false, plain JSON schema response_format, and validates output via Zod; production fails fast if deterministic/missing key', async () => {
    const createMock = jest.fn().mockResolvedValue({
      output_text: JSON.stringify({
        decision: 'APPROVED',
        confidence_score: 97,
        risk_score: 3,
        summary_reason: 'Multimodal certificate layout, stamps, and NMC fields match registry.',
        checks: [{ code: 'MULTIMODAL_CERT_LAYOUT', status: 'PASS', detail: 'Consistent official seal.' }],
      }),
    });

    const provider = new GeminiAiDecisionProvider({
      client: { interactions: { create: createMock } },
      model: 'gemini-helium',
    });

    const result = await provider.evaluate({
      mergedDossier: { merge_integrity_status: 'ALL_MATCHED', field_matrix: [] },
      hardChecks: [],
      regCert: {
        buffer: Buffer.from('%PDF-1.4\nTEST', 'ascii'),
        mimeType: 'application/pdf',
        fileName: 'cert.pdf',
      },
      hospitalIdCard: {
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        mimeType: 'image/png',
        fileName: 'id.png',
      },
    });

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
    const callArgs = createMock.mock.calls[0][0];
    expect(callArgs.input.some((p) => p.type === 'document' && p.mime_type === 'application/pdf')).toBe(true);
    expect(callArgs.input.some((p) => p.type === 'image' && p.mime_type === 'image/png')).toBe(true);
    expect(result.output.decision).toBe('APPROVED');

    // Production fail-fast checks
    const saved = { ...process.env };
    try {
      process.env.NODE_ENV = 'production';
      process.env.ENABLE_DOCTOR_PORTAL = 'true';
      process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
      process.env.CORS_ORIGIN = 'https://medifind-remind.vercel.app';
      process.env.JWT_SECRET = 'Strong_Legacy_Secret_Over_32_Characters_Long!!';
      process.env.JWT_SECRET_PATIENT = 'Strong_Patient_Secret_Over_32_Characters_Long!';
      process.env.JWT_SECRET_DOCTOR = 'Strong_Doctor_Secret_Over_32_Characters_Long!!';
      process.env.JWT_SECRET_ADMIN = 'Strong_Admin_Secret_Over_32_Characters_Long!!!';
      process.env.DATA_ENCRYPTION_KEY = 'Strong_Data_Encryption_Key_Over_32_Chars_Long!';
      process.env.RX_SIGNING_SECRET = 'Strong_Rx_Signing_Secret_Over_32_Characters_Long!!';
      process.env.AI_VERIFIER_PROVIDER = 'deterministic';
      process.env.GEMINI_API_KEY = 'paid-key-123';
      expect(() => loadEnvConfig()).toThrow(/deterministic stub is forbidden/i);

      process.env.AI_VERIFIER_PROVIDER = 'gemini';
      delete process.env.GEMINI_API_KEY;
      expect(() => loadEnvConfig()).toThrow(/GEMINI_API_KEY must be set/i);
    } finally {
      process.env = saved;
    }
  });

  test('6. Admin inspects BOTH APPROVED and CANCELLED AI reasons, overrides safely without mutating AI row, triggers enforce append-only decisions, and hospital management works', async () => {
    const approvedList = await request(app)
      .get('/api/v1/admin/ai-decisions?decision=APPROVED')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approvedList.status).toBe(200);
    expect(approvedList.body.ai_decisions.length).toBeGreaterThanOrEqual(2);
    expect(approvedList.body.ai_decisions[0].summary_reason.length).toBeGreaterThanOrEqual(15);

    const cancelledList = await request(app)
      .get('/api/v1/admin/ai-decisions?decision=CANCELLED')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cancelledList.status).toBe(200);
    expect(cancelledList.body.ai_decisions.length).toBeGreaterThanOrEqual(5);

    // Pick bad_invite case (unique non-duplicate registration TNMC-2026-8888) and override to APPROVED
    const queueRes = await request(app)
      .get('/api/v1/admin/review-queue?status=OPEN')
      .set('Authorization', `Bearer ${adminToken}`);
    const badInviteItem = queueRes.body.review_queue.find(
      (q) => q.reg_number === 'TNMC-2026-8888' && q.doctor_name === 'Dr. Priya Ramanathan'
    );
    expect(badInviteItem).toBeTruthy();
    expect(badInviteItem.reg_cert_download.url).toContain('/api/v1/storage/download/');

    const originalDecisionId = badInviteItem.ai_decision_id;

    const overrideRes = await request(app)
      .post(`/api/v1/admin/review-queue/${badInviteItem.id}/override`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'APPROVED',
        admin_notes: 'Confirmed employment and updated hospital invite verbally with medical director.',
      });
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body.override_decision.decision_source).toBe('ADMIN_OVERRIDE');
    expect(overrideRes.body.override_decision.id).not.toBe(originalDecisionId);
    expect(overrideRes.body.doctor_login_id).toMatch(/^MFR-DOC-HOSP-CBE-001-\d{4}$/);

    // Original AI decision row remains unchanged
    const origCheck = await pool.query(
      'SELECT decision, decision_source FROM ai_verification_decisions WHERE id = $1',
      [originalDecisionId]
    );
    expect(origCheck.rows[0].decision).toBe('CANCELLED');
    expect(origCheck.rows[0].decision_source).toBe('AI_AGENT');

    // Append-only PostgreSQL trigger blocks UPDATE and DELETE on ai_verification_decisions
    await expect(
      pool.query("UPDATE ai_verification_decisions SET decision = 'APPROVED' WHERE id = $1", [
        originalDecisionId,
      ])
    ).rejects.toThrow(/append-only/i);
    await expect(
      pool.query('DELETE FROM ai_verification_decisions WHERE id = $1', [originalDecisionId])
    ).rejects.toThrow(/append-only/i);

    // Admin hospital creation works
    const newHosp = await request(app)
      .post('/api/v1/admin/hospitals')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        hospital_code: 'HOSP-CHN-002',
        name: 'Madras City Clinic',
        city: 'Chennai',
        state: 'Tamil Nadu',
        address: '12 Anna Salai, Chennai',
        invite_code: 'CHN-INV-2026',
      });
    expect(newHosp.status).toBe(201);
    expect(newHosp.body.hospital.hospital_code).toBe('HOSP-CHN-002');
  });
});
