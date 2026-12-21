const request = require('supertest');
const bcrypt = require('bcrypt');
const app = require('../src/app');
const pool = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { seedDatabase } = require('../src/db/seed');
const {
  STATE_LICENSE_PORTALS,
  getStateLicensePortalUrl,
} = require('../src/config/stateLicensePortals');
const ocrImage = require('../src/utils/ocrImage');

// Minimal valid 1x1 PNG bytes
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

// Minimal valid PDF header bytes
const VALID_PDF_BASE64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n').toString('base64');

async function login(email, password = 'Password123!') {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email, password });
  expect(res.status).toBe(200);
  return { token: res.body.token, user: res.body.user };
}

async function createFreshPharmacist(tag) {
  const unique = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const email = `lic_test_${tag}_${unique}@medifind.local`;
  const passwordHash = await bcrypt.hash('Password123!', 10);
  const res = await pool.query(
    `INSERT INTO users (full_name, email, phone, password_hash, role, email_verified)
     VALUES ($1, $2, NULL, $3, 'PHARMACIST', TRUE)
     RETURNING user_id, email, role`,
    [`Pharmacist ${tag}`, email, passwordHash]
  );
  const user = res.rows[0];
  const auth = await login(email, 'Password123!');
  return { userId: user.user_id, email, token: auth.token };
}

describe('Drug License Verification & Admin Approval Workflow', () => {
  let adminToken;
  let patientToken;
  const createdUserIds = [];

  beforeAll(async () => {
    await runMigrations();
    await seedDatabase({ reset: false });
    adminToken = (await login('admin@medifind.local')).token;
    patientToken = (await login('patient@medifind.local')).token;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [createdUserIds]);
    }
    await pool.end();
  });

  test('Preserves existing 77 pharmacies and 31 medicines cleanly after migration 006', async () => {
    const pRes = await pool.query(
      'SELECT source, verification_status, COUNT(*)::int AS count FROM pharmacies GROUP BY source, verification_status'
    );
    const total = pRes.rows.reduce((sum, r) => sum + Number(r.count), 0);
    expect(total).toBeGreaterThanOrEqual(77);

    const mRes = await pool.query('SELECT COUNT(*)::int AS count FROM medicines');
    expect(Number(mRes.rows[0].count)).toBeGreaterThanOrEqual(31);

    const portalKeys = Object.keys(STATE_LICENSE_PORTALS);
    expect(portalKeys.length).toBe(36);
    expect(portalKeys).not.toContain('[object Object]');
    expect(portalKeys.every((k) => typeof k === 'string' && STATE_LICENSE_PORTALS[k] === null)).toBe(true);
    expect(getStateLicensePortalUrl('Tamil Nadu')).toBeNull();

    const idxRes = await pool.query(
      "SELECT indexname FROM pg_indexes WHERE tablename = 'pharmacies' AND indexname = 'idx_pharmacies_approved_license_norm'"
    );
    expect(idxRes.rowCount).toBe(1);
  });

  test('Preserves license_type as nullable without default when omitted', async () => {
    const pharm = await createFreshPharmacist('nullltype');
    createdUserIds.push(pharm.userId);

    const regRes = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${pharm.token}`)
      .send({
        pharmacy_name: 'Unspecified License Type Pharmacy',
        license_number: `KL-EKM-20-${Date.now().toString().slice(-6)}`,
        address: '10 MG Road, Kochi',
        latitude: 9.9312,
        longitude: 76.2673,
      });
    expect(regRes.status).toBe(201);
    expect(regRes.body.pharmacy.license_type).toBeNull();
  });

  test('Enforces ADMIN RBAC on all license verification endpoints and /reports returns finite numbers', async () => {
    const unauth = await request(app).post('/api/admin/pharmacies/3/verify-license');
    expect(unauth.status).toBe(401);

    const patientDenied1 = await request(app)
      .post('/api/admin/pharmacies/3/verify-license')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patientDenied1.status).toBe(403);

    const patientDenied2 = await request(app)
      .patch('/api/admin/pharmacies/3/license-verdict')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ verdict: 'GENUINE' });
    expect(patientDenied2.status).toBe(403);

    const patientDenied3 = await request(app)
      .get('/api/admin/pharmacies/3/license-logs')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patientDenied3.status).toBe(403);

    const reportsRes = await request(app)
      .get('/api/admin/reports')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reportsRes.status).toBe(200);
    expect(typeof reportsRes.body.sales_summary.total_revenue).toBe('number');
    expect(typeof reportsRes.body.sales_summary.revenue_last_30d).toBe('number');
    expect(typeof reportsRes.body.sales_summary.total_bills).toBe('number');
  });

  test('Rejects spoofed file magic bytes (400) and files > 2 MB (413)', async () => {
    const pharm = await createFreshPharmacist('badfile');
    createdUserIds.push(pharm.userId);

    const spoofedBase64 = Buffer.from('#!/bin/sh\nfake_image_data\n').toString('base64');
    const spoofRes = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${pharm.token}`)
      .send({
        pharmacy_name: 'Spoof File Pharmacy',
        license_number: 'TN/CHE/20/901234',
        license_type: 'RETAIL_20_21',
        license_expiry_date: '2029-12-31',
        address: '10 Test Road, Chennai',
        latitude: 13.0827,
        longitude: 80.2707,
        license_document: {
          file_name: 'spoof.png',
          data_base64: spoofedBase64,
        },
      });
    expect(spoofRes.status).toBe(400);
    expect(spoofRes.body.error.code).toBe('INVALID_DOCUMENT_TYPE');

    const hugeBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(2 * 1024 * 1024 + 512, 0x41),
    ]);
    const bigRes = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${pharm.token}`)
      .send({
        pharmacy_name: 'Oversize File Pharmacy',
        license_number: 'TN/CHE/20/901235',
        license_type: 'RETAIL_20_21',
        license_expiry_date: '2029-12-31',
        address: '10 Test Road, Chennai',
        latitude: 13.0827,
        longitude: 80.2707,
        license_document: {
          file_name: 'huge.png',
          data_base64: hugeBuf.toString('base64'),
        },
      });
    expect(bigRes.status).toBe(413);
    expect(bigRes.body.error.code).toBe('DOCUMENT_TOO_LARGE');
  });

  test('Flags invalid format and expired license during registration without auto-approving', async () => {
    const invalidUser = await createFreshPharmacist('invalidfmt');
    createdUserIds.push(invalidUser.userId);

    const badFmtRes = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${invalidUser.token}`)
      .send({
        pharmacy_name: 'Invalid Format Pharmacy',
        license_number: '12345',
        license_type: 'RETAIL_20_21',
        license_expiry_date: '2029-12-31',
        address: '21 Sample Street',
        latitude: 11.0168,
        longitude: 76.9558,
      });
    expect(badFmtRes.status).toBe(201);
    expect(badFmtRes.body.pharmacy.verification_status).toBe('PENDING');
    expect(badFmtRes.body.pharmacy.license_check_status).toBe('FORMAT_INVALID');

    const expUser = await createFreshPharmacist('expired');
    createdUserIds.push(expUser.userId);

    const expRes = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${expUser.token}`)
      .send({
        pharmacy_name: 'Expired License Pharmacy',
        license_number: `TN-CBE-20-${Date.now().toString().slice(-6)}`,
        license_type: 'WHOLESALE_20B_21B',
        license_expiry_date: '2021-01-15',
        address: '22 Sample Street',
        latitude: 11.0168,
        longitude: 76.9558,
      });
    expect(expRes.status).toBe(201);
    expect(expRes.body.pharmacy.verification_status).toBe('PENDING');
    expect(expRes.body.pharmacy.license_check_status).toBe('EXPIRED');
  });

  test('Flags duplicate normalized license as DUPLICATE and blocks APPROVED with HTTP 409', async () => {
    const dupUser = await createFreshPharmacist('dup');
    createdUserIds.push(dupUser.userId);

    // Collides with seeded APPROVED Town Square Pharmacy (DL-KA-2025-1001) despite punctuation differences
    const regRes = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${dupUser.token}`)
      .send({
        pharmacy_name: 'Duplicate Clone Pharmacy',
        license_number: 'dl ka 2025/1001',
        license_type: 'RETAIL_20_21',
        license_expiry_date: '2029-12-31',
        address: '88 Duplicate Lane',
        latitude: 12.9716,
        longitude: 77.5946,
      });
    expect(regRes.status).toBe(201);
    expect(regRes.body.pharmacy.verification_status).toBe('PENDING');
    expect(regRes.body.pharmacy.license_check_status).toBe('DUPLICATE');

    const dupId = regRes.body.pharmacy.pharmacy_id;

    // Even if admin overrides check verdict, approving duplicate of already APPROVED license must return 409
    const approveRes = await request(app)
      .patch(`/api/admin/pharmacies/${dupId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        override_unverified: true,
        override_notes: 'Trying override on duplicate approved license',
      });
    expect(approveRes.status).toBe(409);
    expect(approveRes.body.error.code).toBe('DUPLICATE_APPROVED_LICENSE');
  });

  test('Full workflow: PNG upload, OCR match/mismatch, manual verdict, override guard, reject + resubmit & audit log', async () => {
    const pharm = await createFreshPharmacist('fullflow');
    createdUserIds.push(pharm.userId);

    const uniqueSuffix = Date.now().toString().slice(-6);
    const licenseNo = `TN/CBE/20/${uniqueSuffix}`;

    const regRes = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${pharm.token}`)
      .send({
        pharmacy_name: 'Kovai Botanical Pharmacy',
        license_number: licenseNo,
        license_type: 'RETAIL_20_21',
        license_expiry_date: '2030-05-01',
        address: '45 Race Course Rd, Coimbatore',
        state: 'Tamil Nadu',
        pincode: '641018',
        latitude: 11.0168,
        longitude: 76.9558,
        license_document: {
          file_name: 'cert.png',
          data_base64: VALID_PNG_BASE64,
        },
      });
    expect(regRes.status).toBe(201);
    const pharmacyId = regRes.body.pharmacy.pharmacy_id;
    expect(regRes.body.pharmacy.verification_status).toBe('PENDING');
    expect(regRes.body.pharmacy.license_check_status).toBe('FORMAT_VALID');

    // Admin fetches filtered list and views certificate with strict headers
    const listRes = await request(app)
      .get('/api/admin/pharmacies?status=PENDING')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    const found = listRes.body.pharmacies.find((p) => p.pharmacy_id === pharmacyId);
    expect(found).toBeDefined();
    expect(found.has_license_document).toBe(true);
    expect(found.official_portal_url).toBeNull();

    const docRes = await request(app)
      .get(`/api/admin/pharmacies/${pharmacyId}/license-document`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(docRes.status).toBe(200);
    expect(docRes.headers['x-content-type-options']).toBe('nosniff');
    expect(docRes.headers['cache-control']).toBe('private, no-store');
    expect(docRes.headers['content-type']).toMatch(/^image\/png/);

    // OCR mismatch -> NEEDS_MANUAL_REVIEW (never GENUINE)
    const ocrSpy = jest
      .spyOn(ocrImage, 'recognizeImageText')
      .mockResolvedValueOnce('UNRELATED TEXT WITHOUT LICENSE')
      .mockResolvedValueOnce(`Form 20 Drug License No ${licenseNo} Kovai Botanical`);

    const mismatchCheck = await request(app)
      .post(`/api/admin/pharmacies/${pharmacyId}/verify-license`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(mismatchCheck.status).toBe(200);
    expect(mismatchCheck.body.license_check.check_status).toBe('NEEDS_MANUAL_REVIEW');
    expect(mismatchCheck.body.license_check.details.ocr.matched_license).toBe(false);

    // OCR match -> FORMAT_VALID (still NEVER GENUINE!)
    const matchCheck = await request(app)
      .post(`/api/admin/pharmacies/${pharmacyId}/verify-license`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(matchCheck.status).toBe(200);
    expect(matchCheck.body.license_check.check_status).toBe('FORMAT_VALID');
    expect(matchCheck.body.license_check.details.ocr.matched_license).toBe(true);
    expect(matchCheck.body.license_check.details.is_legally_verified).toBe(false);

    ocrSpy.mockRestore();

    // Flagged filter includes NEEDS_MANUAL_REVIEW/FORMAT_INVALID/etc. when applicable
    // Approving without GENUINE & without override_unverified must fail (400)
    const unverifiedApprove = await request(app)
      .patch(`/api/admin/pharmacies/${pharmacyId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(unverifiedApprove.status).toBe(400);
    expect(unverifiedApprove.body.error.code).toBe('LICENSE_VERIFICATION_REQUIRED');

    // Marking NOT_GENUINE requires notes
    const badVerdict = await request(app)
      .patch(`/api/admin/pharmacies/${pharmacyId}/license-verdict`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verdict: 'NOT_GENUINE', notes: 'no' });
    expect(badVerdict.status).toBe(400);
    expect(badVerdict.body.error.code).toBe('NOTES_REQUIRED');

    // Rejecting requires rejection_reason
    const badReject = await request(app)
      .patch(`/api/admin/pharmacies/${pharmacyId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'REJECTED', rejection_reason: '' });
    expect(badReject.status).toBe(400);
    expect(badReject.body.error.code).toBe('REJECTION_REASON_REQUIRED');

    // Mark GENUINE -> stays PENDING until explicit approval
    const genuineRes = await request(app)
      .patch(`/api/admin/pharmacies/${pharmacyId}/license-verdict`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        verdict: 'GENUINE',
        notes: 'Verified manually against official TN Drugs Control register.',
      });
    expect(genuineRes.status).toBe(200);
    expect(genuineRes.body.pharmacy.license_check_status).toBe('GENUINE');
    expect(genuineRes.body.pharmacy.verification_status).toBe('PENDING');

    // Now explicit Approve succeeds
    const approveRes = await request(app)
      .patch(`/api/admin/pharmacies/${pharmacyId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.pharmacy.verification_status).toBe('APPROVED');

    // Pharmacist resubmitting PDF replaces certificate, can clear license_type to null, and resets verification_status to PENDING
    const resubmitRes = await request(app)
      .put('/api/pharmacies/mine')
      .set('Authorization', `Bearer ${pharm.token}`)
      .send({
        resubmit: true,
        license_type: null,
        license_document: {
          file_name: 'renewed.pdf',
          data_base64: VALID_PDF_BASE64,
        },
      });
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.body.pharmacy.verification_status).toBe('PENDING');
    expect(resubmitRes.body.pharmacy.license_type).toBeNull();
    expect(resubmitRes.body.pharmacy.license_verified_by).toBeNull();
    expect(resubmitRes.body.pharmacy.license_verified_at).toBeNull();
    expect(resubmitRes.body.pharmacy.license_check_status).toBe('FORMAT_VALID');
    expect(resubmitRes.body.pharmacy.license_check_mode).toBe('AUTO_PRECHECK');

    // Audit trail captures exact chronological sequence (newest-first from API)
    const logsRes = await request(app)
      .get(`/api/admin/pharmacies/${pharmacyId}/license-logs`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(logsRes.status).toBe(200);
    const chronologicalActions = [...logsRes.body.logs].reverse().map((l) => l.action);
    expect(chronologicalActions).toEqual([
      'DOC_UPLOADED',
      'AUTO_CHECK',
      'AUTO_CHECK',
      'AUTO_CHECK',
      'MARK_GENUINE',
      'APPROVE',
      'DOC_UPLOADED',
      'RESUBMITTED',
    ]);
  });

  test('Audit trail records exact sequence across NOT_GENUINE, REJECT, RESUBMITTED, and APPROVE_OVERRIDE', async () => {
    const pharm = await createFreshPharmacist('rejectoverride');
    createdUserIds.push(pharm.userId);

    const suffix = Date.now().toString().slice(-6);
    const regRes = await request(app)
      .post('/api/pharmacies')
      .set('Authorization', `Bearer ${pharm.token}`)
      .send({
        pharmacy_name: 'Override Audit Pharmacy',
        license_number: `KA/BLR/20/${suffix}`,
        license_type: 'BOTH',
        license_expiry_date: '2030-01-01',
        address: '15 Indiranagar, Bengaluru',
        latitude: 12.9784,
        longitude: 77.6408,
      });
    expect(regRes.status).toBe(201);
    const pharmacyId = regRes.body.pharmacy.pharmacy_id;

    const notGenuineRes = await request(app)
      .patch(`/api/admin/pharmacies/${pharmacyId}/license-verdict`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        verdict: 'NOT_GENUINE',
        notes: 'Portal lookup returned mismatch on proprietor name.',
      });
    expect(notGenuineRes.status).toBe(200);
    expect(notGenuineRes.body.pharmacy.license_check_status).toBe('NOT_GENUINE');

    const rejectRes = await request(app)
      .patch(`/api/admin/pharmacies/${pharmacyId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'REJECTED',
        rejection_reason: 'Certificate number did not match Drugs Control portal.',
      });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.pharmacy.verification_status).toBe('REJECTED');

    const resubmitRes = await request(app)
      .put('/api/pharmacies/mine')
      .set('Authorization', `Bearer ${pharm.token}`)
      .send({
        resubmit: true,
        license_number: `KA/BLR/20/${Number(suffix) + 1}`,
      });
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.body.pharmacy.verification_status).toBe('PENDING');
    expect(resubmitRes.body.pharmacy.license_verified_by).toBeNull();
    expect(resubmitRes.body.pharmacy.license_verified_at).toBeNull();
    expect(resubmitRes.body.pharmacy.license_check_status).toBe('NEEDS_MANUAL_REVIEW');

    const overrideApproveRes = await request(app)
      .patch(`/api/admin/pharmacies/${pharmacyId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'APPROVED',
        override_unverified: true,
        override_notes: 'Provisional approval with physical inspection report signed.',
      });
    expect(overrideApproveRes.status).toBe(200);
    expect(overrideApproveRes.body.pharmacy.verification_status).toBe('APPROVED');

    const logsRes = await request(app)
      .get(`/api/admin/pharmacies/${pharmacyId}/license-logs`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(logsRes.status).toBe(200);
    const chronologicalActions = [...logsRes.body.logs].reverse().map((l) => l.action);
    expect(chronologicalActions).toEqual([
      'AUTO_CHECK',
      'MARK_NOT_GENUINE',
      'REJECT',
      'RESUBMITTED',
      'APPROVE_OVERRIDE',
    ]);
  });
});
