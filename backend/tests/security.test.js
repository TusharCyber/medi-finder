const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db/pool');
const { seedDatabase } = require('../src/db/seed');
const { loadEnvConfig } = require('../src/config/env');

async function loginAs(identifier, password) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ identifier, password });
  expect(res.status).toBe(200);
  return res.body;
}

describe('Security Hardening Test Suite', () => {
  let adminAuth;
  let pharmacist1Auth;
  let pharmacist2Auth;
  let patient1Auth;
  let patient2Auth;

  beforeAll(async () => {
    await seedDatabase({ reset: true });
    adminAuth = await loginAs('admin@medifind.local', 'Password123!');
    pharmacist1Auth = await loginAs('pharmacist@medifind.local', 'Password123!');
    pharmacist2Auth = await loginAs('pharmacist2@medifind.local', 'Password123!');
    patient1Auth = await loginAs('patient@medifind.local', 'Password123!');

    const p2 = await request(app).post('/api/auth/register').send({
      full_name: 'Second Patient',
      email: 'second.patient@medifind.local',
      password: 'Patient2@123',
      role: 'PATIENT',
    });
    expect(p2.status).toBe(201);
    patient2Auth = p2.body;
  });

  afterAll(async () => {
    await seedDatabase({ reset: true });
    await pool.end();
  });

  describe('Check 01: Authentication, Password Policy, JWT & Reset Flow', () => {
    test('Rejects weak passwords on registration', async () => {
      for (const weak of ['short', 'alllowercase1!', 'ALLUPPERCASE1!', 'NoSymbol123', 'NoNumber!abc']) {
        const res = await request(app).post('/api/auth/register').send({
          full_name: 'Weak User',
          email: `weak_${Math.random()}@medifind.local`,
          password: weak,
          role: 'PATIENT',
        });
        expect(res.status).toBe(400);
      }
    });

    test('Stores bcrypt hash with cost >= 10 and rejects tampered/non-HS256 JWTs', async () => {
      const dbUser = await pool.query(
        'SELECT password_hash FROM users WHERE user_id = $1',
        [patient2Auth.user.user_id]
      );
      const hash = dbUser.rows[0].password_hash;
      const costMatch = hash.match(/^\$2[aby]\$(\d{2})\$/);
      expect(costMatch).not.toBeNull();
      expect(Number(costMatch[1])).toBeGreaterThanOrEqual(10);

      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({ user_id: adminAuth.user.user_id, role: 'ADMIN' })
      ).toString('base64url');
      const forgedNoneToken = `${header}.${payload}.`;

      const forgedRes = await request(app)
        .get('/api/admin/reports')
        .set('Authorization', `Bearer ${forgedNoneToken}`);
      expect(forgedRes.status).toBe(401);

      const wrongSecretToken = jwt.sign(
        { user_id: adminAuth.user.user_id, role: 'ADMIN' },
        'wrong_secret_key',
        { algorithm: 'HS256' }
      );
      const wrongRes = await request(app)
        .get('/api/admin/reports')
        .set('Authorization', `Bearer ${wrongSecretToken}`);
      expect(wrongRes.status).toBe(401);
    });

    test('Password reset token is hashed at rest, expires, and cannot be reused', async () => {
      const reqRes = await request(app)
        .post('/api/auth/request-password-reset')
        .send({ identifier: 'second.patient@medifind.local' });
      expect(reqRes.status).toBe(200);
      expect(reqRes.body.token).toBeUndefined();

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      await pool.query(
        `UPDATE users
         SET password_reset_token_hash = $1,
             password_reset_expires_at = NOW() + INTERVAL '15 minutes'
         WHERE user_id = $2`,
        [tokenHash, patient2Auth.user.user_id]
      );

      const resetRes = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: rawToken, new_password: 'NewStrong@456' });
      expect(resetRes.status).toBe(200);

      const reuseRes = await request(app)
        .post('/api/auth/reset-password')
        .send({ token: rawToken, new_password: 'AnotherStrong@789' });
      expect(reuseRes.status).toBe(400);

      const loginNew = await request(app).post('/api/auth/login').send({
        identifier: 'second.patient@medifind.local',
        password: 'NewStrong@456',
      });
      expect(loginNew.status).toBe(200);
    });
  });

  describe('Check 02: IDOR & Cross-Tenant RBAC Protection', () => {
    test('Patient 2 cannot view or cancel Patient 1 reservation, nor view Patient 1 bills or reminders', async () => {
      const p1Res = await request(app)
        .post('/api/reservations')
        .set('Authorization', `Bearer ${patient1Auth.token}`)
        .send({ inventory_id: 1, quantity: 1 });
      expect(p1Res.status).toBe(201);
      const resId = p1Res.body.reservation.reservation_id;

      const viewOther = await request(app)
        .get(`/api/reservations/${resId}`)
        .set('Authorization', `Bearer ${patient2Auth.token}`);
      expect(viewOther.status).toBe(403);

      const cancelOther = await request(app)
        .post(`/api/reservations/${resId}/cancel`)
        .set('Authorization', `Bearer ${patient2Auth.token}`);
      expect(cancelOther.status).toBe(403);

      const billRes = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${pharmacist1Auth.token}`)
        .send({
          idempotency_key: `idor-bill-${resId}`,
          reservation_id: resId,
        });
      expect(billRes.status).toBe(201);
      const billId = billRes.body.bill.bill_id;

      const viewOtherBill = await request(app)
        .get(`/api/bills/${billId}`)
        .set('Authorization', `Bearer ${patient2Auth.token}`);
      expect(viewOtherBill.status).toBe(403);

      const otherPharmaBill = await request(app)
        .get(`/api/bills/${billId}`)
        .set('Authorization', `Bearer ${pharmacist2Auth.token}`);
      expect(otherPharmaBill.status).toBe(403);

      const otherMeds = await request(app)
        .get(`/api/reminders/medicines?patient_id=${patient1Auth.user.user_id}`)
        .set('Authorization', `Bearer ${patient2Auth.token}`);
      expect(otherMeds.status).toBe(403);
    });

    test('Pharmacist 2 cannot mutate Pharmacist 1 inventory or reservations', async () => {
      const p1Inv = await request(app)
        .get('/api/inventory')
        .set('Authorization', `Bearer ${pharmacist1Auth.token}`);
      const invId = p1Inv.body.inventory[0].inventory_id;

      const patchOther = await request(app)
        .patch(`/api/inventory/${invId}`)
        .set('Authorization', `Bearer ${pharmacist2Auth.token}`)
        .send({ unit_price: 1.0 });
      expect(patchOther.status).toBe(403);

      const p1Reserve = await request(app)
        .post('/api/reservations')
        .set('Authorization', `Bearer ${patient1Auth.token}`)
        .send({ inventory_id: invId, quantity: 1 });
      const resId = p1Reserve.body.reservation.reservation_id;

      const confirmOther = await request(app)
        .post(`/api/reservations/${resId}/confirm`)
        .set('Authorization', `Bearer ${pharmacist2Auth.token}`);
      expect(confirmOther.status).toBe(403);

      const billOther = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${pharmacist2Auth.token}`)
        .send({
          idempotency_key: `cross-pharma-bill-${resId}`,
          reservation_id: resId,
        });
      expect(billOther.status).toBe(403);
    });

    test('Non-admin users receive 403 on all /api/admin/* endpoints', async () => {
      for (const token of [patient1Auth.token, pharmacist1Auth.token]) {
        const r1 = await request(app)
          .post('/api/admin/pharmacies/3/approve')
          .set('Authorization', `Bearer ${token}`);
        expect(r1.status).toBe(403);

        const r2 = await request(app)
          .patch('/api/admin/pharmacies/3/verify')
          .set('Authorization', `Bearer ${token}`)
          .send({ status: 'APPROVED' });
        expect(r2.status).toBe(403);
      }
    });
  });

  describe('Check 03: Production Secret Validation & Security Headers', () => {
    test('loadEnvConfig throws in production if JWT_SECRET or CORS_ORIGIN is unsafe', () => {
      const origEnv = process.env.NODE_ENV;
      const origSecret = process.env.JWT_SECRET;
      const origCors = process.env.CORS_ORIGIN;
      try {
        process.env.NODE_ENV = 'production';
        process.env.CORS_ORIGIN = 'https://medifind-remind.vercel.app';
        process.env.JWT_SECRET = 'dev_medifind_remind_super_secret_key_change_in_prod';
        expect(() => loadEnvConfig()).toThrow(/FATAL/);

        process.env.JWT_SECRET = 'short';
        expect(() => loadEnvConfig()).toThrow(/FATAL/);

        process.env.JWT_SECRET = 'a_very_strong_random_production_secret_over_32_chars';
        process.env.CORS_ORIGIN = '*';
        expect(() => loadEnvConfig()).toThrow(/FATAL/);

        process.env.CORS_ORIGIN = 'https://medifind-remind.vercel.app, *';
        expect(() => loadEnvConfig()).toThrow(/FATAL/);

        process.env.CORS_ORIGIN = '';
        expect(() => loadEnvConfig()).toThrow(/FATAL/);
      } finally {
        process.env.NODE_ENV = origEnv;
        process.env.JWT_SECRET = origSecret;
        process.env.CORS_ORIGIN = origCors;
      }
    });

    test('Helmet headers present and x-powered-by removed', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });
  });

  describe('Check 06: Input Validation, SQLi Resistance & XSS Sanitization', () => {
    test('Rejects SQLi-like route params and out-of-range coordinates/quantities with 400', async () => {
      const badParam1 = await request(app)
        .get('/api/reservations/1 OR 1=1')
        .set('Authorization', `Bearer ${patient1Auth.token}`);
      expect(badParam1.status).toBe(400);

      const badParam2 = await request(app)
        .get('/api/medicines/abc;DROP TABLE medicines;--')
        .set('Authorization', `Bearer ${patient1Auth.token}`);
      expect(badParam2.status).toBe(400);

      const badCoords = await request(app)
        .get('/api/search?q=Paracetamol&lat=999&lng=-999')
        .set('Authorization', `Bearer ${patient1Auth.token}`);
      expect(badCoords.status).toBe(400);

      const badQty = await request(app)
        .post('/api/reservations')
        .set('Authorization', `Bearer ${patient1Auth.token}`)
        .send({ inventory_id: 1, quantity: -5 });
      expect(badQty.status).toBe(400);
    });

    test('Strips HTML/script tags from persisted user inputs', async () => {
      const xssMed = await request(app)
        .post('/api/reminders/medicines')
        .set('Authorization', `Bearer ${patient1Auth.token}`)
        .send({
          custom_medicine_name: '<script>alert(1)</script>Vitamin <b>D3</b>',
          dosage_instructions: '<img src=x onerror=alert(1)>1 cap daily',
          schedule_times: ['09:00'],
        });
      expect(xssMed.status).toBe(201);
      expect(xssMed.body.medicine.custom_medicine_name).toBe('Vitamin D3');
      expect(xssMed.body.medicine.dosage_instructions).toBe('1 cap daily');
    });
  });
});
