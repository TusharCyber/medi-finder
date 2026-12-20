const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db/pool');
const { seedDatabase } = require('../src/db/seed');
const { expireOverdueReservations } = require('../src/jobs/reservationExpiry');
const { sendExpiryAlerts } = require('../src/jobs/remindersJob');

async function loginAs(identifier, password) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ identifier, password });
  expect(res.status).toBe(200);
  return res.body.token;
}

describe('MediFind & Remind Backend Integration Tests', () => {
  let adminToken;
  let pharmacistToken;
  let pharmacist3Token;
  let patientToken;
  let caregiverToken;

  beforeAll(async () => {
    await seedDatabase({ reset: true });
    adminToken = await loginAs('admin@medifind.local', 'Password123!');
    pharmacistToken = await loginAs('pharmacist@medifind.local', 'Password123!');
    pharmacist3Token = await loginAs('pharmacist3@medifind.local', 'Password123!');
    patientToken = await loginAs('patient@medifind.local', 'Password123!');
    caregiverToken = await loginAs('caregiver@medifind.local', 'Password123!');
  });

  afterAll(async () => {
    await seedDatabase({ reset: true });
    await pool.end();
  });

  describe('1. RBAC denials & Auth security', () => {
    test('Rejects public registration as ADMIN', async () => {
      const res = await request(app).post('/api/auth/register').send({
        full_name: 'Rogue Admin',
        email: 'rogue@medifind.local',
        password: 'Password@123',
        role: 'ADMIN',
      });
      expect(res.status).toBe(403);
    });

    test('Denies unauthenticated access to protected routes', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
    });

    test('Denies PATIENT from ADMIN endpoints (catalogue & pharmacy approval & reports)', async () => {
      const r1 = await request(app)
        .get('/api/admin/pharmacies')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(r1.status).toBe(403);

      const r2 = await request(app)
        .post('/api/medicines')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({
          brand_name: 'TestMed',
          generic_salt: 'TestSalt',
          dosage_form: 'Tablet',
          strength: '100mg',
          manufacturer: 'TestLab',
        });
      expect(r2.status).toBe(403);

      const r3 = await request(app)
        .get('/api/admin/reports')
        .set('Authorization', `Bearer ${pharmacistToken}`);
      expect(r3.status).toBe(403);
    });

    test('Denies PATIENT from PHARMACIST inventory and billing endpoints', async () => {
      const invRes = await request(app)
        .get('/api/inventory')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(invRes.status).toBe(403);

      const billRes = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({
          idempotency_key: 'rbac-test-key',
          items: [{ inventory_id: 1, quantity: 1 }],
        });
      expect(billRes.status).toBe(403);
    });

    test('Denies PHARMACIST from PATIENT reservation creation', async () => {
      const res = await request(app)
        .post('/api/reservations')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({ inventory_id: 1, quantity: 1 });
      expect(res.status).toBe(403);
    });

    test('Denies CAREGIVER without approved link from viewing patient medicines', async () => {
      const newCaregiver = await request(app).post('/api/auth/register').send({
        full_name: 'Unlinked Caregiver',
        email: 'unlinked.caregiver@medifind.local',
        password: 'Password@123',
        role: 'CAREGIVER',
      });
      expect(newCaregiver.status).toBe(201);

      const mePatient = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${patientToken}`);
      const patientId = mePatient.body.user.user_id;

      const denied = await request(app)
        .get(`/api/reminders/medicines?patient_id=${patientId}`)
        .set('Authorization', `Bearer ${newCaregiver.body.token}`);
      expect(denied.status).toBe(403);
    });
  });

  describe('2. Pharmacy approval & Search visibility', () => {
    test('PENDING pharmacy is blocked from inventory ops and hidden from search; APPROVED pharmacies & generics appear', async () => {
      const blockedInv = await request(app)
        .get('/api/inventory')
        .set('Authorization', `Bearer ${pharmacist3Token}`);
      expect(blockedInv.status).toBe(403);
      expect(blockedInv.body.error.code).toBe('PHARMACY_NOT_APPROVED');

      const searchRes = await request(app)
        .get('/api/search?q=Dolo&lat=12.9716&lng=77.5946&radius_km=10')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(searchRes.status).toBe(200);

      const pharmacyNames = searchRes.body.results.map((r) => r.pharmacy_name);
      expect(pharmacyNames).toContain('Town Square Pharmacy');
      expect(pharmacyNames).not.toContain('Sunrise Chemist');

      const altBrands = searchRes.body.generic_alternatives.map((r) => r.brand_name);
      expect(altBrands).toEqual(expect.arrayContaining(['Calpol 650', 'Crocin Advance']));
    });
  });

  describe('3. Duplicate invoice scan rejected (409) and atomic rollback', () => {
    test('POST /api/inventory/purchase increases stock once and rejects duplicate invoice with 409', async () => {
      const invBefore = await request(app)
        .get('/api/inventory')
        .set('Authorization', `Bearer ${pharmacistToken}`);
      const med1 = invBefore.body.inventory.find((i) => i.batch_number === 'TS-D650-A');
      const initialQty = med1.stock_qty;

      const invoicePayload = {
        supplier_name: 'MedPlus Distributors',
        invoice_number: 'INV-2026-001',
        invoice_date: '2026-12-14',
        total_amount: 320,
        items: [
          {
            medicine_id: med1.medicine_id,
            batch_number: 'TS-D650-A',
            expiry_date: '2027-12-31',
            quantity: 10,
            unit_price: 32.0,
          },
        ],
      };

      const first = await request(app)
        .post('/api/inventory/purchase')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send(invoicePayload);
      expect(first.status).toBe(201);
      expect(first.body.items[0].stock_qty).toBe(initialQty + 10);

      const duplicate = await request(app)
        .post('/api/inventory/purchase')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send(invoicePayload);
      expect(duplicate.status).toBe(409);
      expect(duplicate.body.error.code).toBe('DUPLICATE_INVOICE');

      const invAfter = await request(app)
        .get('/api/inventory')
        .set('Authorization', `Bearer ${pharmacistToken}`);
      const med1After = invAfter.body.inventory.find((i) => i.batch_number === 'TS-D650-A');
      expect(med1After.stock_qty).toBe(initialQty + 10);
    });
  });

  describe('4. Concurrent reservation of the last unit (no double booking)', () => {
    test('Two simultaneous reservation requests for the final unit yield exactly one 201 and one 409', async () => {
      const refillRes = await request(app)
        .post('/api/inventory/refill')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          medicine_id: 5,
          batch_number: 'LAST-UNIT-BATCH',
          expiry_date: '2027-11-30',
          quantity: 1,
          unit_price: 215.0,
        });
      expect(refillRes.status).toBe(201);
      const lastUnitInventoryId = refillRes.body.item.inventory_id;

      const patient2Res = await request(app).post('/api/auth/register').send({
        full_name: 'Racing Patient Two',
        email: 'patient2@medifind.local',
        password: 'Password@123',
        role: 'PATIENT',
      });
      expect(patient2Res.status).toBe(201);
      const patient2Token = patient2Res.body.token;

      const [resA, resB] = await Promise.all([
        request(app)
          .post('/api/reservations')
          .set('Authorization', `Bearer ${patientToken}`)
          .send({ inventory_id: lastUnitInventoryId, quantity: 1 }),
        request(app)
          .post('/api/reservations')
          .set('Authorization', `Bearer ${patient2Token}`)
          .send({ inventory_id: lastUnitInventoryId, quantity: 1 }),
      ]);

      expect([resA.status, resB.status].sort()).toEqual([201, 409]);

      const checkDb = await pool.query(
        'SELECT stock_qty, reserved_qty FROM pharmacy_inventory WHERE inventory_id = $1',
        [lastUnitInventoryId]
      );
      expect(checkDb.rows[0].stock_qty).toBe(1);
      expect(checkDb.rows[0].reserved_qty).toBe(1);
    });
  });

  describe('5. Reservation expiry restores availability', () => {
    test('Overdue PENDING/CONFIRMED reservations expire via cron handler and restore available stock', async () => {
      const refillRes = await request(app)
        .post('/api/inventory/refill')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          medicine_id: 8,
          batch_number: 'EXPIRY-CRON-BATCH',
          expiry_date: '2027-10-15',
          quantity: 3,
          unit_price: 120.0,
        });
      expect(refillRes.status).toBe(201);
      const invId = refillRes.body.item.inventory_id;

      const reserveRes = await request(app)
        .post('/api/reservations')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ inventory_id: invId, quantity: 2 });
      expect(reserveRes.status).toBe(201);
      const reservationId = reserveRes.body.reservation.reservation_id;

      await pool.query(
        `UPDATE reservations SET expires_at = NOW() - INTERVAL '1 minute' WHERE reservation_id = $1`,
        [reservationId]
      );

      const expiredCount = await expireOverdueReservations();
      expect(expiredCount).toBeGreaterThanOrEqual(1);

      const resAfter = await pool.query(
        'SELECT status FROM reservations WHERE reservation_id = $1',
        [reservationId]
      );
      expect(resAfter.rows[0].status).toBe('EXPIRED');

      const invAfter = await pool.query(
        'SELECT stock_qty, reserved_qty FROM pharmacy_inventory WHERE inventory_id = $1',
        [invId]
      );
      expect(invAfter.rows[0].stock_qty).toBe(3);
      expect(invAfter.rows[0].reserved_qty).toBe(0);

      const txnAfter = await pool.query(
        `SELECT type FROM stock_transactions
         WHERE inventory_id = $1 AND ref_id = $2
         ORDER BY txn_id ASC`,
        [invId, reservationId]
      );
      expect(txnAfter.rows.map((t) => t.type)).toEqual([
        'RESERVATION_HOLD',
        'RESERVATION_RELEASE',
      ]);
    });
  });

  describe('6. Duplicate bill idempotency & stock deduction', () => {
    test('Replaying POST /api/bills with same idempotency_key returns original bill without deducting twice', async () => {
      const refillRes = await request(app)
        .post('/api/inventory/refill')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          medicine_id: 11,
          batch_number: 'BILL-IDEMP-BATCH',
          expiry_date: '2027-09-30',
          quantity: 5,
          unit_price: 50.0,
        });
      expect(refillRes.status).toBe(201);
      const invId = refillRes.body.item.inventory_id;

      const reserveRes = await request(app)
        .post('/api/reservations')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ inventory_id: invId, quantity: 2 });
      expect(reserveRes.status).toBe(201);
      const reservationId = reserveRes.body.reservation.reservation_id;

      const confirmRes = await request(app)
        .post(`/api/reservations/${reservationId}/confirm`)
        .set('Authorization', `Bearer ${pharmacistToken}`);
      expect(confirmRes.status).toBe(200);

      const idempKey = 'bill-idem-key-123456';
      const firstBill = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          idempotency_key: idempKey,
          reservation_id: reservationId,
        });
      expect(firstBill.status).toBe(201);
      expect(firstBill.body.idempotent_replay).toBe(false);
      expect(Number(firstBill.body.bill.total_amount)).toBe(100);

      const replayBill = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          idempotency_key: idempKey,
          reservation_id: reservationId,
        });
      expect(replayBill.status).toBe(200);
      expect(replayBill.body.idempotent_replay).toBe(true);
      expect(replayBill.body.bill.bill_id).toBe(firstBill.body.bill.bill_id);

      const invAfter = await pool.query(
        'SELECT stock_qty, reserved_qty, is_available FROM pharmacy_inventory WHERE inventory_id = $1',
        [invId]
      );
      expect(invAfter.rows[0].stock_qty).toBe(3);
      expect(invAfter.rows[0].reserved_qty).toBe(0);
      expect(invAfter.rows[0].is_available).toBe(true);
    });

    test('Walk-in bill reaching 0 stock sets is_available = FALSE and rejects oversell', async () => {
      const refillRes = await request(app)
        .post('/api/inventory/refill')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          medicine_id: 14,
          batch_number: 'ZERO-OUT-BATCH',
          expiry_date: '2027-09-30',
          quantity: 2,
          unit_price: 95.0,
        });
      const invId = refillRes.body.item.inventory_id;

      const overSell = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          idempotency_key: 'oversell-key-1',
          items: [{ inventory_id: invId, quantity: 3 }],
        });
      expect(overSell.status).toBe(409);

      const exactSell = await request(app)
        .post('/api/bills')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          idempotency_key: 'exact-sell-key-1',
          customer_name: 'Walk-in Guest',
          items: [{ inventory_id: invId, quantity: 2 }],
        });
      expect(exactSell.status).toBe(201);

      const invAfter = await pool.query(
        'SELECT stock_qty, is_available FROM pharmacy_inventory WHERE inventory_id = $1',
        [invId]
      );
      expect(invAfter.rows[0].stock_qty).toBe(0);
      expect(invAfter.rows[0].is_available).toBe(false);
    });
  });

  describe('7. Reminders, Caregiver access, Expiry alerts & Admin reports', () => {
    test('Approved caregiver can view/mark patient dose and expiry job sets expiry_alert_sent', async () => {
      const mePatient = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${patientToken}`);
      const patientId = mePatient.body.user.user_id;

      const dosesRes = await request(app)
        .get(`/api/reminders/doses?patient_id=${patientId}`)
        .set('Authorization', `Bearer ${caregiverToken}`);
      expect(dosesRes.status).toBe(200);
      expect(dosesRes.body.doses.length).toBeGreaterThan(0);

      const firstDoseId = dosesRes.body.doses[0].log_id;
      const markRes = await request(app)
        .patch(`/api/reminders/doses/${firstDoseId}`)
        .set('Authorization', `Bearer ${caregiverToken}`)
        .send({ status: 'TAKEN' });
      expect(markRes.status).toBe(200);
      expect(markRes.body.dose.status).toBe('TAKEN');

      const alerted = await sendExpiryAlerts();
      expect(alerted).toBeGreaterThanOrEqual(1);

      const reportsRes = await request(app)
        .get('/api/admin/reports')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(reportsRes.status).toBe(200);
      expect(reportsRes.body.pharmacies_by_status.APPROVED).toBeGreaterThanOrEqual(22);
      expect(reportsRes.body.pharmacies_by_status.PENDING).toBe(1);

      const sales = reportsRes.body.sales_summary;
      expect(typeof sales.total_bills).toBe('number');
      expect(typeof sales.total_revenue).toBe('number');
      expect(typeof sales.bills_last_30d).toBe('number');
      expect(typeof sales.revenue_last_30d).toBe('number');
      expect(sales.total_bills).toBeGreaterThan(0);
      expect(sales.total_revenue).toBeGreaterThan(0);

      expect(reportsRes.body.top_medicines.length).toBeGreaterThan(0);
      const topMed = reportsRes.body.top_medicines[0];
      expect(typeof topMed.medicine_id).toBe('number');
      expect(typeof topMed.total_units_sold).toBe('number');
      expect(typeof topMed.total_sales_amount).toBe('number');
      expect(topMed.total_sales_amount).toBeGreaterThan(0);
    });
  });

  describe('8. Bulk Medicine Search (up to 100 medicines)', () => {
    test('Ranks approved pharmacies by matchedCount descending, excludes PENDING, deduplicates, and computes itemSummary', async () => {
      const bulkRes = await request(app)
        .post('/api/medicines/bulk-search')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({
          medicines: [
            '  Dolo 650mg ',
            'dolo 650mg',
            'Metformin 500mg',
            'Atorvastatin 10mg',
            'Azithromycin 500mg',
            'Pantoprazole 40mg',
            'Cetirizine 10mg',
            'Vitamin D3',
            '',
          ],
          lat: 12.9716,
          lng: 77.5946,
          radiusKm: 10,
        });

      expect(bulkRes.status).toBe(200);
      expect(bulkRes.body.requestedCount).toBe(7);

      const pharmacies = bulkRes.body.pharmacies;
      expect(pharmacies.length).toBeGreaterThanOrEqual(2);
      // Town Square stocks Dolo, Glycomet, Atorva, Azithral, Pan, Zyrtec (6 matches)
      // Campus Care stocks Calpol (Paracetamol), Glucophage (Metformin), Azee, Pantocid, Cetzine (4 matches)
      expect(pharmacies[0].pharmacyName).toBe('Town Square Pharmacy');
      expect(pharmacies[0].matchedCount).toBeGreaterThanOrEqual(pharmacies[1].matchedCount);
      expect(pharmacies.map((p) => p.pharmacyName)).not.toContain('Sunrise Chemist');
      expect(pharmacies[0].availableItems.length).toBe(pharmacies[0].matchedCount);
      expect(pharmacies[0].missingItems).toContain('Vitamin D3');
      expect(pharmacies[0].estimatedTotalPrice).toBeGreaterThan(0);

      const vitD3 = bulkRes.body.itemSummary.find((i) => i.query === 'Vitamin D3');
      expect(vitD3).toBeDefined();
      expect(vitD3.found).toBe(false);

      const dolo = bulkRes.body.itemSummary.find((i) => i.query === 'Dolo 650mg');
      expect(dolo.found).toBe(true);
      expect(dolo.lowestPrice).toBeGreaterThan(0);
    });

    test('Rejects empty array or > 100 medicines with HTTP 400', async () => {
      const emptyRes = await request(app)
        .post('/api/medicines/bulk-search')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ medicines: ['   ', ''] });
      expect(emptyRes.status).toBe(400);

      const overLimit = Array.from({ length: 101 }, (_, i) => `Med-${i + 1}`);
      const tooManyRes = await request(app)
        .post('/api/medicines/bulk-search')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ medicines: overLimit });
      expect(tooManyRes.status).toBe(400);
      expect(tooManyRes.body.error.code).toBe('BULK_LIMIT_EXCEEDED');
    });
  });

  describe('9. Global Pharmacy World Map Endpoint', () => {
    test('GET /api/pharmacies/world returns global hubs across continents and excludes PENDING pharmacies', async () => {
      const res = await request(app).get('/api/pharmacies/world');
      expect(res.status).toBe(200);
      expect(res.body.totalApprovedPharmacies).toBeGreaterThanOrEqual(22);

      const pharmacies = res.body.pharmacies;
      const names = pharmacies.map((p) => p.name);
      const cities = pharmacies.map((p) => p.city);

      expect(names).not.toContain('Sunrise Chemist');
      expect(cities).toEqual(
        expect.arrayContaining([
          'Chennai',
          'Bengaluru',
          'Mumbai',
          'New Delhi',
          'Singapore',
          'Tokyo',
          'Seoul',
          'Dubai',
          'London',
          'Paris',
          'Berlin',
          'Zurich',
          'New York',
          'San Francisco',
          'Toronto',
          'São Paulo',
          'Buenos Aires',
          'Nairobi',
          'Cairo',
          'Sydney',
          'Auckland',
        ])
      );

      for (const hub of pharmacies) {
        expect(typeof hub.id).toBe('number');
        expect(typeof hub.lat).toBe('number');
        expect(typeof hub.lng).toBe('number');
        expect(hub.totalMedicinesInStock).toBeGreaterThan(0);
        expect(hub.hasMatch).toBe(false);
        expect(Array.isArray(hub.matchedMedicines)).toBe(true);
      }
    });

    test('GET /api/pharmacies/world?q= filters matchedMedicines and sets hasMatch accurately', async () => {
      const paraRes = await request(app).get('/api/pharmacies/world?q=Paracetamol');
      expect(paraRes.status).toBe(200);
      expect(paraRes.body.query).toBe('Paracetamol');
      expect(paraRes.body.matchingHubCount).toBeGreaterThanOrEqual(15);

      const matchedHubs = paraRes.body.pharmacies.filter((p) => p.hasMatch);
      expect(matchedHubs.length).toBe(paraRes.body.matchingHubCount);
      for (const hub of matchedHubs) {
        expect(hub.matchedMedicines.length).toBeGreaterThan(0);
        expect(
          hub.matchedMedicines.some(
            (m) =>
              m.genericSalt.toLowerCase().includes('paracetamol') ||
              m.brandName.toLowerCase().includes('paracetamol')
          )
        ).toBe(true);
      }

      const vitD3Res = await request(app).get('/api/pharmacies/world?q=Vitamin%20D3');
      expect(vitD3Res.status).toBe(200);
      expect(vitD3Res.body.matchingHubCount).toBeGreaterThanOrEqual(15);

      const noneRes = await request(app).get('/api/pharmacies/world?q=UnicornElixir999');
      expect(noneRes.status).toBe(200);
      expect(noneRes.body.matchingHubCount).toBe(0);
      expect(noneRes.body.pharmacies.every((p) => p.hasMatch === false)).toBe(true);
    });
  });

  describe('10. End-to-End Cross-Role Sync: Patient -> Pharmacist -> Reminders -> Caregiver', () => {
    test('Reserving, fulfilling, and tracking medicine updates Patient Reminders and Caregiver live overview', async () => {
      // 1. Patient searches Dolo 650 at Town Square Pharmacy
      const searchRes = await request(app)
        .get('/api/search?q=Dolo&lat=12.9716&lng=77.5946&radius_km=10')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(searchRes.status).toBe(200);
      const doloBatch = searchRes.body.results.find(
        (r) => r.pharmacy_name === 'Town Square Pharmacy'
      );
      expect(doloBatch).toBeDefined();

      // 2. Patient reserves 2 units
      const reserveRes = await request(app)
        .post('/api/reservations')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ inventory_id: doloBatch.inventory_id, quantity: 2 });
      expect(reserveRes.status).toBe(201);
      const reservationId = reserveRes.body.reservation.reservation_id;

      // 3. Caregiver immediately sees the active reservation before fulfillment
      const mePatient = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${patientToken}`);
      const patientId = mePatient.body.user.user_id;

      const cgBeforeRes = await request(app)
        .get(`/api/caregivers/patients/${patientId}/overview`)
        .set('Authorization', `Bearer ${caregiverToken}`);
      expect(cgBeforeRes.status).toBe(200);
      expect(
        cgBeforeRes.body.active_reservations.some(
          (r) => r.reservation_id === reservationId && r.status === 'PENDING'
        )
      ).toBe(true);

      // 4. Pharmacist sees the reservation in their pharmacy queue and fulfills it
      const pharmQueueRes = await request(app)
        .get('/api/reservations/pharmacy')
        .set('Authorization', `Bearer ${pharmacistToken}`);
      expect(pharmQueueRes.status).toBe(200);
      expect(
        pharmQueueRes.body.reservations.some(
          (r) => r.reservation_id === reservationId
        )
      ).toBe(true);

      const fulfillRes = await request(app)
        .post(`/api/reservations/${reservationId}/fulfill`)
        .set('Authorization', `Bearer ${pharmacistToken}`);
      expect(fulfillRes.status).toBe(200);
      expect(fulfillRes.body.reservation.status).toBe('FULFILLED');
      expect(fulfillRes.body.patient_medicine.stock_qty).toBe(2);

      // 5. Patient Reminders cabinet now contains Dolo 650 with stock_qty = 2
      const patientMedsRes = await request(app)
        .get('/api/reminders/medicines')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(patientMedsRes.status).toBe(200);
      const syncedDolo = patientMedsRes.body.medicines.find(
        (m) => m.medicine_id === doloBatch.medicine_id
      );
      expect(syncedDolo).toBeDefined();
      expect(syncedDolo.stock_qty).toBe(2);

      // 6. Fulfilling an existing cabinet medicine (Pan 40) increases its pill balance
      const panBefore = patientMedsRes.body.medicines.find(
        (m) => m.brand_name === 'Pan 40'
      );
      expect(panBefore).toBeDefined();
      const panSearch = await request(app)
        .get('/api/search?q=Pan%2040&lat=12.9716&lng=77.5946&radius_km=10')
        .set('Authorization', `Bearer ${patientToken}`);
      const panBatch = panSearch.body.results.find(
        (r) => r.pharmacy_name === 'Town Square Pharmacy'
      );
      const panReserve = await request(app)
        .post('/api/reservations')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ inventory_id: panBatch.inventory_id, quantity: 4 });
      expect(panReserve.status).toBe(201);

      const panFulfill = await request(app)
        .post(`/api/reservations/${panReserve.body.reservation.reservation_id}/fulfill`)
        .set('Authorization', `Bearer ${pharmacistToken}`);
      expect(panFulfill.status).toBe(200);
      expect(panFulfill.body.patient_medicine.stock_qty).toBe(panBefore.stock_qty + 4);

      // 7. Caregiver dashboard reads live updated medicine stock, adherence, and low-stock status
      const cgDashRes = await request(app)
        .get('/api/caregivers/dashboard')
        .set('Authorization', `Bearer ${caregiverToken}`);
      expect(cgDashRes.status).toBe(200);
      const aaravOverview = cgDashRes.body.patients.find(
        (p) => p.patient_id === patientId
      );
      expect(aaravOverview).toBeDefined();
      expect(typeof aaravOverview.adherence.adherence_percent).toBe('number');
      const cgDolo = aaravOverview.medicines.find(
        (m) => m.medicine_id === doloBatch.medicine_id
      );
      expect(cgDolo).toBeDefined();
      expect(cgDolo.stock_qty).toBe(2);
      expect(aaravOverview.low_stock_warnings.some((m) => m.medicine_id === doloBatch.medicine_id)).toBe(true);
    });
  });

  describe('11. Cross-Platform OCR & Invoice/Prescription Parser', () => {
    test('POST /api/ocr/extract validates payload and parses invoice & prescription against medicine catalogue', async () => {
      // 1. Validation rejects missing payload / bad mode / non-image base64
      const badMissing = await request(app)
        .post('/api/ocr/extract')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({ mode: 'invoice' });
      expect(badMissing.status).toBe(400);

      const badFormat = await request(app)
        .post('/api/ocr/extract')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          mode: 'invoice',
          imageBase64: Buffer.from('not-an-image').toString('base64'),
        });
      expect(badFormat.status).toBe(400);

      // 2. Invoice parsing with explicit + defaulted fields
      const invoiceRes = await request(app)
        .post('/api/ocr/extract')
        .set('Authorization', `Bearer ${pharmacistToken}`)
        .send({
          mode: 'invoice',
          rawText: [
            'Apollo Pharma Distributors',
            'Invoice No: AP-2026-889',
            'Date: 2026-12-16',
            'Dolo 650  BATCH99  2028-05-01  25  32.50',
            'Glycomet 500',
          ].join('\n'),
        });
      expect(invoiceRes.status).toBe(200);
      expect(invoiceRes.body.supplierName).toBe('Apollo Pharma Distributors');
      expect(invoiceRes.body.invoiceNumber).toBe('AP-2026-889');
      expect(invoiceRes.body.invoiceDate).toBe('2026-12-16');
      expect(invoiceRes.body.items.length).toBeGreaterThanOrEqual(2);

      const doloItem = invoiceRes.body.items.find((i) =>
        i.medicineName.includes('Dolo 650')
      );
      expect(doloItem).toBeDefined();
      expect(doloItem.medicineId).toBeGreaterThan(0);
      expect(doloItem.batchNumber).toBe('BATCH99');
      expect(doloItem.quantity).toBe(25);
      expect(doloItem.unitPrice).toBe(32.5);

      const glycometItem = invoiceRes.body.items.find((i) =>
        i.medicineName.includes('Glycomet 500')
      );
      expect(glycometItem).toBeDefined();
      expect(glycometItem.batchNumber).toMatch(/^B-/);
      expect(glycometItem.quantity).toBe(10);

      // 3. Prescription parsing against catalogue
      const rxRes = await request(app)
        .post('/api/ocr/extract')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({
          mode: 'prescription',
          rawText: 'Rx\n1. Tab. Azithral 500 OD\n2. Tab. Pan 40 before breakfast',
        });
      expect(rxRes.status).toBe(200);
      expect(rxRes.body.matchedMedicines.length).toBeGreaterThanOrEqual(2);
      const matchedBrands = rxRes.body.matchedMedicines.map((m) => m.brandName);
      expect(matchedBrands).toEqual(
        expect.arrayContaining(['Azithral 500', 'Pan 40'])
      );

      // 4. Real imageBase64 PNG processed cleanly through Tesseract.js
      const tinyPngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
      const imgRes = await request(app)
        .post('/api/ocr/extract')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({
          mode: 'prescription',
          imageBase64: `data:image/png;base64,${tinyPngBase64}`,
        });
      expect(imgRes.status).toBe(200);
      expect(typeof imgRes.body.rawText).toBe('string');
      expect(Array.isArray(imgRes.body.matchedMedicines)).toBe(true);
    }, 30000);
  });
});
