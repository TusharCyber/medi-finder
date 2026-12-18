/**
 * Atomically tops up or creates an active patient_medicines cabinet record
 * whenever a reservation is fulfilled or a patient-linked bill completes.
 */
async function syncPatientCabinetFromReservation(
  client,
  { patientId, medicineId, quantity, expiryDate = null }
) {
  if (!patientId || !medicineId || !quantity || quantity <= 0) {
    return null;
  }

  const existingRes = await client.query(
    `SELECT * FROM patient_medicines
     WHERE patient_id = $1 AND medicine_id = $2
     ORDER BY patient_med_id ASC
     LIMIT 1
     FOR UPDATE`,
    [patientId, medicineId]
  );

  let patientMed;
  if (existingRes.rowCount > 0) {
    const upd = await client.query(
      `UPDATE patient_medicines
       SET stock_qty = stock_qty + $1,
           expiry_date = COALESCE(expiry_date, $2::date),
           updated_at = NOW()
       WHERE patient_med_id = $3
       RETURNING *`,
      [quantity, expiryDate || null, existingRes.rows[0].patient_med_id]
    );
    patientMed = upd.rows[0];
  } else {
    const ins = await client.query(
      `INSERT INTO patient_medicines (
         patient_id, medicine_id, dosage_instructions, schedule_times, expiry_date, stock_qty
       )
       VALUES ($1, $2, '1 unit as prescribed', ARRAY['09:00'], $3::date, $4)
       RETURNING *`,
      [patientId, medicineId, expiryDate || null, quantity]
    );
    patientMed = ins.rows[0];

    const todayIso = new Date().toISOString().slice(0, 10);
    await client.query(
      `INSERT INTO dose_logs (patient_med_id, scheduled_for, status)
       VALUES ($1, $2, 'PENDING')
       ON CONFLICT (patient_med_id, scheduled_for) DO NOTHING`,
      [patientMed.patient_med_id, `${todayIso}T09:00:00.000Z`]
    );
  }

  return patientMed;
}

module.exports = { syncPatientCabinetFromReservation };
