const pool = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { seedDatabase } = require('../src/db/seed');

describe('V2 Migration 008 & Seed Data Verification', () => {
  beforeAll(async () => {
    await runMigrations();
    await seedDatabase({ reset: true });
  });

  afterAll(async () => {
    await pool.end();
  });

  test('Preserves all v1.2.0 seed data alongside V2 seed accounts, templates, profiles, and drug classes', async () => {
    const adminRes = await pool.query(
      "SELECT user_id, role FROM users WHERE email = 'admin@medifind.local'"
    );
    expect(adminRes.rowCount).toBe(1);
    expect(adminRes.rows[0].role).toBe('ADMIN');

    const docsRes = await pool.query(
      `SELECT u.email, d.doctor_id, d.verification_status
         FROM doctor_profiles d
         JOIN users u ON u.user_id = d.user_id
        ORDER BY d.verification_status ASC`
    );
    expect(docsRes.rowCount).toBe(2);
    const verifiedDoc = docsRes.rows.find((r) => r.verification_status === 'APPROVED');
    const pendingDoc = docsRes.rows.find((r) => r.verification_status === 'PENDING');
    expect(verifiedDoc.email).toBe('doctor@medifind.local');
    expect(pendingDoc.email).toBe('doctor.pending@medifind.local');

    const tplRes = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM rx_templates WHERE doctor_id = $1',
      [verifiedDoc.doctor_id]
    );
    expect(tplRes.rows[0].cnt).toBe(5);

    const profilesRes = await pool.query(
      `SELECT pp.relationship, pp.patient_code
         FROM patient_profiles pp
         JOIN users u ON u.user_id = pp.owner_user_id
        WHERE u.email = 'patient@medifind.local'
        ORDER BY pp.relationship DESC`
    );
    expect(profilesRes.rowCount).toBe(2);
    expect(profilesRes.rows.map((r) => r.relationship)).toEqual(
      expect.arrayContaining(['SELF', 'FAMILY'])
    );

    const linksRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM doctor_patient_links');
    expect(linksRes.rows[0].cnt).toBe(0);

    const classesRes = await pool.query(
      'SELECT DISTINCT teleconsult_class FROM v2_drug_reference ORDER BY teleconsult_class'
    );
    expect(classesRes.rows.map((r) => r.teleconsult_class)).toEqual([
      'LIST_A',
      'LIST_B',
      'LIST_O',
      'PROHIBITED',
    ]);

    const prohibitedRes = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM v2_drug_reference WHERE teleconsult_class = 'PROHIBITED'"
    );
    expect(prohibitedRes.rows[0].cnt).toBeGreaterThanOrEqual(3);
  });

  test('Enforces append-only audit_logs trigger at database level', async () => {
    const ins = await pool.query(
      `INSERT INTO audit_logs (actor_user_id, actor_role, action, target_type, target_id)
       VALUES (1, 'ADMIN', 'TEST_AUDIT', 'SYSTEM', '008')
       RETURNING id`
    );
    const logId = ins.rows[0].id;

    await expect(
      pool.query("UPDATE audit_logs SET action = 'TAMPERED' WHERE id = $1", [logId])
    ).rejects.toThrow(/append-only/i);

    await expect(
      pool.query('DELETE FROM audit_logs WHERE id = $1', [logId])
    ).rejects.toThrow(/append-only/i);
  });

  test('Enforces immutability on locked prescriptions & items and blocks unconfirmed active schedules', async () => {
    const profileRes = await pool.query(
      "SELECT id FROM patient_profiles WHERE patient_code = 'MFR-PAT-1001' LIMIT 1"
    );
    const doctorRes = await pool.query(
      "SELECT doctor_id FROM doctor_profiles WHERE verification_status = 'APPROVED' LIMIT 1"
    );
    const patientProfileId = profileRes.rows[0].id;
    const doctorId = doctorRes.rows[0].doctor_id;

    const rxRes = await pool.query(
      `INSERT INTO prescriptions (
         source, doctor_id, patient_profile_id, visit_mode, signed_at, is_locked
       )
       VALUES ('DOCTOR_PORTAL', $1, $2, 'IN_PERSON_OPD', NOW(), FALSE)
       RETURNING id`,
      [doctorId, patientProfileId]
    );
    const rxId = rxRes.rows[0].id;

    const itemRes = await pool.query(
      `INSERT INTO prescription_items (
         prescription_id, generic_name, strength, dose_amount, frequency_code, duration_days, teleconsult_class
       )
       VALUES ($1, 'PARACETAMOL', '650 mg', '1 tablet', '1-0-1', 3, 'LIST_O')
       RETURNING id`,
      [rxId]
    );
    const itemId = itemRes.rows[0].id;

    await pool.query('UPDATE prescriptions SET is_locked = TRUE WHERE id = $1', [rxId]);

    await expect(
      pool.query("UPDATE prescriptions SET diagnosis_notes = 'Edited' WHERE id = $1", [rxId])
    ).rejects.toThrow(/immutable/i);

    await expect(
      pool.query('DELETE FROM prescriptions WHERE id = $1', [rxId])
    ).rejects.toThrow(/immutable/i);

    await expect(
      pool.query("UPDATE prescription_items SET strength = '500 mg' WHERE id = $1", [itemId])
    ).rejects.toThrow(/immutable/i);

    await expect(
      pool.query(
        `INSERT INTO v2_medication_schedules (
           patient_profile_id, medicine_name, dosage_instructions, confirmed_by_patient, is_active
         )
         VALUES ($1, 'Paracetamol', '1 tab', FALSE, TRUE)`,
        [patientProfileId]
      )
    ).rejects.toThrow();
  });
});
