const cron = require('node-cron');
const { expireOverdueReservations } = require('./reservationExpiry');
const { sendDueDoseReminders, sendExpiryAlerts } = require('./remindersJob');

let tasks = [];

function startCronJobs() {
  if (tasks.length > 0) return tasks;

  // Every minute: expire overdue 2-hour reservations and release reserved stock
  const reservationJob = cron.schedule('* * * * *', async () => {
    try {
      const expired = await expireOverdueReservations();
      if (expired > 0) {
        console.log(`[Cron] Released ${expired} expired reservation(s).`);
      }
    } catch (err) {
      console.error('[Cron] Reservation expiry job failed:', err.message);
    }
  });

  // Every minute: send due dose reminders via FCM
  const doseJob = cron.schedule('* * * * *', async () => {
    try {
      await sendDueDoseReminders();
    } catch (err) {
      console.error('[Cron] Dose reminder job failed:', err.message);
    }
  });

  // Daily at 09:00 UTC: send 30-day home medicine expiry alerts
  const expiryJob = cron.schedule('0 9 * * *', async () => {
    try {
      const alerted = await sendExpiryAlerts();
      if (alerted > 0) {
        console.log(`[Cron] Sent ${alerted} expiry alert(s).`);
      }
    } catch (err) {
      console.error('[Cron] Expiry alert job failed:', err.message);
    }
  });

  tasks = [reservationJob, doseJob, expiryJob];
  console.log('Background cron jobs started (reservation expiry, dose reminders, expiry alerts).');
  return tasks;
}

function stopCronJobs() {
  for (const task of tasks) {
    task.stop();
  }
  tasks = [];
}

module.exports = { startCronJobs, stopCronJobs };
