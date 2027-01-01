const request = require('supertest');

describe('Parked Doctor/Hospital Portal Feature Flag (ENABLE_DOCTOR_PORTAL=false)', () => {
  let app;
  let pool;
  let seedDatabase;
  let loadEnvConfig;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    jest.resetModules();
    process.env.ENABLE_DOCTOR_PORTAL = 'false';
    process.env.ENABLE_VERIFICATION_WORKER = 'true';

    ({ loadEnvConfig } = require('../src/config/env'));
    app = require('../src/app');
    pool = require('../src/db/pool');
    ({ seedDatabase } = require('../src/db/seed'));
    await seedDatabase({ reset: true });
  });

  afterAll(async () => {
    if (pool) await pool.end();
    process.env = savedEnv;
    jest.resetModules();
  });

  test('production env boots cleanly without GEMINI_API_KEY or RX_SIGNING_SECRET when ENABLE_DOCTOR_PORTAL=false', () => {
    const prev = { ...process.env };
    try {
      process.env.NODE_ENV = 'production';
      process.env.ENABLE_DOCTOR_PORTAL = 'false';
      process.env.ENABLE_VERIFICATION_WORKER = 'true';
      process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db';
      process.env.CORS_ORIGIN = 'https://medifind-remind.vercel.app';
      process.env.JWT_SECRET = 'Strong_Legacy_Secret_Over_32_Characters_Long!!';
      process.env.JWT_SECRET_PATIENT = 'Strong_Patient_Secret_Over_32_Characters_Long!';
      process.env.JWT_SECRET_DOCTOR = 'Strong_Doctor_Secret_Over_32_Characters_Long!!';
      process.env.JWT_SECRET_ADMIN = 'Strong_Admin_Secret_Over_32_Characters_Long!!!';
      process.env.DATA_ENCRYPTION_KEY = 'Strong_Data_Encryption_Key_Over_32_Chars_Long!';
      delete process.env.GEMINI_API_KEY;
      delete process.env.RX_SIGNING_SECRET;

      const cfg = loadEnvConfig();
      expect(cfg.enableDoctorPortal).toBe(false);
      expect(cfg.enableVerificationWorker).toBe(false);
    } finally {
      process.env = prev;
    }
  });

  test('all Doctor/Hospital Portal routes return 404 { error: FEATURE_DISABLED }', async () => {
    const endpoints = [
      ['get', '/api/v1/auth/doctor/roles'],
      ['post', '/api/v1/auth/doctor/login'],
      ['get', '/api/v1/doctor/verified-status'],
      ['post', '/api/v1/doctor/rx/draft'],
      ['get', '/api/v1/clinical-support/queue'],
      ['get', '/api/v1/hospital-admin/staff'],
      ['get', '/api/v1/hospital-pharmacy/queue'],
    ];

    for (const [method, url] of endpoints) {
      const res = await request(app)[method](url).send({});
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'FEATURE_DISABLED' });
    }
  });

  test('/health/ready succeeds with doctor_portal_enabled=false and worker disabled', async () => {
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.postgres).toBe('ok');
    expect(res.body.doctor_portal_enabled).toBe(false);
    expect(res.body.worker.enabled).toBe(false);
    expect(res.body.ai_queue.disabled).toBe(true);
  });

  test('v1.2.0 Pharmacy Finder, Patient Auth, DPDP Notices/Consents/Grievances, Logout revocation & Erasure remain active', async () => {
    const patientEmail = 'patient@medifind.local';
    const patientPassword = 'Password123!';

    const loginPayload = {
      identifier: patientEmail,
      password: patientPassword,
    };

    const v1Login = await request(app).post('/api/auth/login').send(loginPayload);
    expect(v1Login.status).toBe(200);
    const v1Token = v1Login.body.token;

    const medicinesRes = await request(app)
      .get('/api/medicines?q=Paracetamol')
      .set('Authorization', `Bearer ${v1Token}`);
    expect(medicinesRes.status).toBe(200);
    expect(Array.isArray(medicinesRes.body.medicines)).toBe(true);

    const searchRes = await request(app)
      .get('/api/search')
      .set('Authorization', `Bearer ${v1Token}`)
      .query({ q: 'Paracetamol', lat: 11.0168, lng: 76.9558, radius_km: 50 });
    expect(searchRes.status).toBe(200);
    expect(Array.isArray(searchRes.body.results)).toBe(true);

    const pLogin = await request(app).post('/api/v1/auth/patient/login').send(loginPayload);
    expect(pLogin.status).toBe(200);
    const pToken = pLogin.body.token;
    const patientUserId = pLogin.body.user.user_id;

    for (const lang of ['en', 'ta', 'hi']) {
      const noticeRes = await request(app).get(`/api/v1/patient/consent/notices?lang=${lang}`);
      expect(noticeRes.status).toBe(200);
      expect(noticeRes.body.lang).toBe(lang);
      expect(noticeRes.body.purposes).toBeDefined();
    }

    const grantAlarms = await request(app)
      .post('/api/v1/patient/consents/MEDICATION_ALARMS/grant')
      .set('Authorization', `Bearer ${pToken}`)
      .send({ channel: 'MOBILE_APP', language: 'en' });
    expect(grantAlarms.status).toBe(201);

    const grantCaregiver = await request(app)
      .post('/api/v1/patient/consents/CAREGIVER_ALERTS/grant')
      .set('Authorization', `Bearer ${pToken}`)
      .send({ channel: 'MOBILE_APP', language: 'ta' });
    expect(grantCaregiver.status).toBe(201);

    const withdrawCaregiver = await request(app)
      .post('/api/v1/patient/consents/CAREGIVER_ALERTS/withdraw')
      .set('Authorization', `Bearer ${pToken}`)
      .send({ channel: 'MOBILE_APP', language: 'ta' });
    expect(withdrawCaregiver.status).toBe(200);
    expect(withdrawCaregiver.body.withdrawn).toBe(true);

    const grievRes = await request(app)
      .post('/api/v1/patient/grievances')
      .set('Authorization', `Bearer ${pToken}`)
      .send({
        category: 'CORRECTION_REQUEST',
        description: 'Testing privacy grievance intake with portal parked.',
      });
    expect(grievRes.status).toBe(201);

    // Patient logout revokes BOTH v2_patient_token and v1 token via token_version bump
    const logoutRes = await request(app)
      .post('/api/v1/auth/patient/logout')
      .set('Authorization', `Bearer ${pToken}`)
      .send({});
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.logged_out).toBe(true);

    const revokedV2 = await request(app)
      .get('/api/v1/auth/patient/me')
      .set('Authorization', `Bearer ${pToken}`);
    expect(revokedV2.status).toBe(401);
    expect(revokedV2.body.error?.code).toBe('TOKEN_REVOKED');

    const revokedV1 = await request(app)
      .get('/api/search')
      .set('Authorization', `Bearer ${v1Token}`)
      .query({ q: 'Paracetamol', lat: 11.0168, lng: 76.9558, radius_km: 50 });
    expect(revokedV1.status).toBe(401);
    expect(revokedV1.body.error?.code).toBe('TOKEN_REVOKED');

    // Re-login and verify DPDP erasure wipes consents, links, and PII while parked
    const pLogin2 = await request(app).post('/api/v1/auth/patient/login').send(loginPayload);
    expect(pLogin2.status).toBe(200);
    const pToken2 = pLogin2.body.token;

    const erasureRes = await request(app)
      .post('/api/v1/patient/account/erasure-request')
      .set('Authorization', `Bearer ${pToken2}`)
      .send({ confirm_phrase: 'DELETE MY ACCOUNT', reason: 'Testing parked-mode DPDP erasure' });
    expect(erasureRes.status).toBe(200);
    expect(erasureRes.body.erased).toBe(true);

    const userRow = await pool.query(
      'SELECT full_name, status, deleted_at FROM users WHERE user_id = $1',
      [patientUserId]
    );
    expect(userRow.rows[0].full_name).toBe('Erased User');
    expect(userRow.rows[0].status).toBe('DELETED');
    expect(userRow.rows[0].deleted_at).not.toBeNull();

    const activeConsents = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM consent_records WHERE user_id = $1 AND granted = TRUE AND revoked_at IS NULL',
      [patientUserId]
    );
    expect(activeConsents.rows[0].cnt).toBe(0);

    const erasedAuth = await request(app)
      .get('/api/v1/auth/patient/me')
      .set('Authorization', `Bearer ${pToken2}`);
    expect(erasedAuth.status).toBe(401);
  });
});
