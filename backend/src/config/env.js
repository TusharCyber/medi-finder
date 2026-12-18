const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DEFAULT_DEV_SECRETS = new Set([
  'dev_medifind_remind_super_secret_key_change_in_prod',
  'replace_with_a_long_random_secret_at_least_32_chars',
  'secret',
  'changeme',
]);

function loadEnvConfig() {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const databaseUrl = process.env.DATABASE_URL || '';
  const jwtSecret = process.env.JWT_SECRET || '';

  if (nodeEnv === 'production') {
    if (!databaseUrl.trim()) {
      throw new Error('FATAL: DATABASE_URL must be set in production.');
    }
    if (
      !jwtSecret.trim() ||
      jwtSecret.trim().length < 32 ||
      DEFAULT_DEV_SECRETS.has(jwtSecret.trim())
    ) {
      throw new Error(
        'FATAL: JWT_SECRET must be set to a strong non-default secret (>= 32 chars) in production.'
      );
    }
  } else {
    if (!databaseUrl.trim() || !jwtSecret.trim()) {
      throw new Error(
        'FATAL: DATABASE_URL and JWT_SECRET must be configured in backend/.env or environment.'
      );
    }
  }

  return {
    nodeEnv,
    port: Number(process.env.PORT || 5001),
    databaseUrl,
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    bcryptRounds: nodeEnv === 'test' ? 10 : 12,
    requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
    corsOrigin: process.env.CORS_ORIGIN || '*',
    allowEmbeddedPg: process.env.ALLOW_EMBEDDED_PG === 'true',
    firebaseServiceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '',
    firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
  };
}

const env = loadEnvConfig();

module.exports = env;
module.exports.loadEnvConfig = loadEnvConfig;
