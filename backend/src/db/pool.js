const { Pool } = require('pg');
const env = require('../config/env');

const connectionString = process.env.DATABASE_URL || env.databaseUrl;

function isRemoteDatabaseHost(connStr) {
  try {
    const parsed = new URL(connStr);
    const host = (parsed.hostname || '').toLowerCase();
    return Boolean(host) && !['localhost', '127.0.0.1', '::1'].includes(host);
  } catch (_) {
    return false;
  }
}

const useSsl =
  (process.env.NODE_ENV || env.nodeEnv) === 'production' &&
  isRemoteDatabaseHost(connectionString);

const pool = new Pool({
  connectionString,
  ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  if (env.nodeEnv !== 'test') {
    console.error('Unexpected PostgreSQL idle client error:', err.message);
  }
});

module.exports = pool;
