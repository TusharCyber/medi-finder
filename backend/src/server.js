const env = require('./config/env');
const pool = require('./db/pool');
const { runMigrations } = require('./db/migrate');
const { initFirebase } = require('./services/fcm');
const { startCronJobs, stopCronJobs } = require('./jobs/scheduler');
const {
  startVerificationWorker,
  stopVerificationWorker,
} = require('./services/verificationWorker');
const app = require('./app');

async function start() {
  await runMigrations();
  initFirebase();

  const server = app.listen(env.port, () => {
    console.log(`MediFind & Remind API listening on http://localhost:${env.port}`);
  });

  startCronJobs();
  startVerificationWorker();

  const shutdown = async () => {
    console.log('Shutting down server...');
    stopVerificationWorker();
    stopCronJobs();
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (!process.env.VERCEL && require.main === module) {
  start().catch((err) => {
    console.error('Failed to start backend server:', err);
    process.exit(1);
  });
}

module.exports = app;
