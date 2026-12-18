const pool = require('../db/pool');
const { sendPushNotification } = require('../services/fcm');
const { generateDoseLogsForPatient } = require('../routes/reminder.routes');

/**
 * Generates today's dose logs for all patients and sends FCM notifications
 * for due PENDING doses that haven't been alerted yet.
 */
async function sendDueDoseReminders() {
  const patientsRes = await pool.query(
    `SELECT DISTINCT patient_id FROM patient_medicines`
  );
  for (const row of patientsRes.rows) {
    await generateDoseLogsForPatient(row.patient_id, null, 1);
  }

  const dueRes = await pool.query(
    `SELECT dl.log_id,
            dl.scheduled_for,
            pm.patient_id,
            pm.dosage_instructions,
            COALESCE(m.brand_name, pm.custom_medicine_name) AS medicine_name,
            u.fcm_token,
            u.full_name AS patient_name
     FROM dose_logs dl
     JOIN patient_medicines pm ON pm.patient_med_id = dl.patient_med_id
     LEFT JOIN medicines m ON m.medicine_id = pm.medicine_id
     JOIN users u ON u.user_id = pm.patient_id
     WHERE dl.status = 'PENDING'
       AND dl.reminder_sent = FALSE
       AND dl.scheduled_for <= NOW()
       AND dl.scheduled_for >= NOW() - INTERVAL '15 minutes'`
  );

  let sentCount = 0;
  for (const dose of dueRes.rows) {
    await sendPushNotification(
      dose.fcm_token,
      `Medicine Reminder: ${dose.medicine_name}`,
      `Time to take ${dose.medicine_name} (${dose.dosage_instructions})`,
      {
        type: 'DOSE_REMINDER',
        log_id: String(dose.log_id),
      }
    );

    // Notify approved caregivers too
    const cgRes = await pool.query(
      `SELECT u.fcm_token
       FROM caregiver_links cl
       JOIN users u ON u.user_id = cl.caregiver_id
       WHERE cl.patient_id = $1 AND cl.status = 'APPROVED' AND u.fcm_token IS NOT NULL`,
      [dose.patient_id]
    );
    for (const cg of cgRes.rows) {
      await sendPushNotification(
        cg.fcm_token,
        `Caregiver Alert: ${dose.patient_name}`,
        `Dose due for ${dose.patient_name}: ${dose.medicine_name}`,
        {
          type: 'CAREGIVER_DOSE_REMINDER',
          log_id: String(dose.log_id),
          patient_id: String(dose.patient_id),
        }
      );
    }

    await pool.query(
      'UPDATE dose_logs SET reminder_sent = TRUE WHERE log_id = $1',
      [dose.log_id]
    );
    sentCount += 1;
  }

  return sentCount;
}

/**
 * Daily job: sends FCM alerts for home medicines expiring within 30 days
 * and marks expiry_alert_sent = TRUE.
 */
async function sendExpiryAlerts() {
  const expRes = await pool.query(
    `SELECT pm.patient_med_id,
            pm.patient_id,
            pm.expiry_date,
            COALESCE(m.brand_name, pm.custom_medicine_name) AS medicine_name,
            u.fcm_token,
            u.full_name AS patient_name
     FROM patient_medicines pm
     LEFT JOIN medicines m ON m.medicine_id = pm.medicine_id
     JOIN users u ON u.user_id = pm.patient_id
     WHERE pm.expiry_date IS NOT NULL
       AND pm.expiry_alert_sent = FALSE
       AND pm.expiry_date <= (CURRENT_DATE + INTERVAL '30 days')`
  );

  let alertedCount = 0;
  for (const item of expRes.rows) {
    const expiryIso = new Date(item.expiry_date).toISOString().slice(0, 10);
    await sendPushNotification(
      item.fcm_token,
      `Expiry Alert: ${item.medicine_name}`,
      `${item.medicine_name} expires on ${expiryIso}. Check or replace your stock.`,
      {
        type: 'EXPIRY_ALERT',
        patient_med_id: String(item.patient_med_id),
      }
    );

    const cgRes = await pool.query(
      `SELECT u.fcm_token
       FROM caregiver_links cl
       JOIN users u ON u.user_id = cl.caregiver_id
       WHERE cl.patient_id = $1 AND cl.status = 'APPROVED' AND u.fcm_token IS NOT NULL`,
      [item.patient_id]
    );
    for (const cg of cgRes.rows) {
      await sendPushNotification(
        cg.fcm_token,
        `Caregiver Expiry Alert: ${item.patient_name}`,
        `${item.patient_name}'s ${item.medicine_name} expires on ${expiryIso}.`,
        {
          type: 'CAREGIVER_EXPIRY_ALERT',
          patient_med_id: String(item.patient_med_id),
          patient_id: String(item.patient_id),
        }
      );
    }

    await pool.query(
      'UPDATE patient_medicines SET expiry_alert_sent = TRUE, updated_at = NOW() WHERE patient_med_id = $1',
      [item.patient_med_id]
    );
    alertedCount += 1;
  }

  return alertedCount;
}

module.exports = { sendDueDoseReminders, sendExpiryAlerts };
