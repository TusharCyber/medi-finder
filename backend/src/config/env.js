const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DEFAULT_DEV_SECRETS = new Set([
  'dev_medifind_remind_super_secret_key_change_in_prod',
  'replace_with_a_long_random_secret_at_least_32_chars',
  'secret',
  'changeme',
]);

function isStrongSecret(val) {
  const trimmed = (val || '').trim();
  return Boolean(trimmed) && trimmed.length >= 32 && !DEFAULT_DEV_SECRETS.has(trimmed);
}

function parseAes256Key(rawKey) {
  const trimmed = (rawKey || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  if (/^[A-Za-z0-9+/=]{43,44}$/.test(trimmed)) {
    const buf = Buffer.from(trimmed, 'base64');
    if (buf.length === 32) return buf;
  }
  if (trimmed.length >= 32) {
    return crypto.createHash('sha256').update(trimmed).digest();
  }
  return null;
}

function loadEnvConfig() {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const databaseUrl = process.env.DATABASE_URL || '';
  const jwtSecret = process.env.JWT_SECRET || '';

  if (nodeEnv === 'production') {
    if (!databaseUrl.trim()) {
      throw new Error('FATAL: DATABASE_URL must be set in production.');
    }
    if (!isStrongSecret(jwtSecret)) {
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

  let jwtSecretPatient = (process.env.JWT_SECRET_PATIENT || '').trim();
  let jwtSecretDoctor = (process.env.JWT_SECRET_DOCTOR || '').trim();
  let jwtSecretAdmin = (process.env.JWT_SECRET_ADMIN || '').trim();

  if (nodeEnv === 'production') {
    if (
      !isStrongSecret(jwtSecretPatient) ||
      !isStrongSecret(jwtSecretDoctor) ||
      !isStrongSecret(jwtSecretAdmin)
    ) {
      throw new Error(
        'FATAL: JWT_SECRET_PATIENT, JWT_SECRET_DOCTOR, and JWT_SECRET_ADMIN must each be strong (>= 32 chars) in production.'
      );
    }
    const distinctSecrets = new Set([
      jwtSecret.trim(),
      jwtSecretPatient,
      jwtSecretDoctor,
      jwtSecretAdmin,
    ]);
    if (distinctSecrets.size < 4) {
      throw new Error(
        'FATAL: Role JWT signing secrets (PATIENT, DOCTOR, ADMIN, legacy) must all be strictly distinct in production.'
      );
    }
  } else {
    if (!jwtSecretPatient) {
      jwtSecretPatient = crypto
        .createHmac('sha256', jwtSecret)
        .update('v2-isolated-secret:PATIENT')
        .digest('hex');
    }
    if (!jwtSecretDoctor) {
      jwtSecretDoctor = crypto
        .createHmac('sha256', jwtSecret)
        .update('v2-isolated-secret:DOCTOR')
        .digest('hex');
    }
    if (!jwtSecretAdmin) {
      jwtSecretAdmin = crypto
        .createHmac('sha256', jwtSecret)
        .update('v2-isolated-secret:ADMIN')
        .digest('hex');
    }
  }

  const rawDataKey = (process.env.DATA_ENCRYPTION_KEY || '').trim();
  let dataEncryptionKey = parseAes256Key(rawDataKey);
  if (nodeEnv === 'production') {
    if (!dataEncryptionKey || DEFAULT_DEV_SECRETS.has(rawDataKey)) {
      throw new Error(
        'FATAL: DATA_ENCRYPTION_KEY (>= 32 chars or 64-hex / 32-byte key) must be set in production.'
      );
    }
  } else if (!dataEncryptionKey) {
    dataEncryptionKey = crypto
      .createHmac('sha256', jwtSecret)
      .update('v2-data-encryption-key')
      .digest();
  }

  const rawStorageSecret = (process.env.STORAGE_SIGNING_SECRET || '').trim();
  let storageSigningSecret = rawStorageSecret;
  if (nodeEnv === 'production') {
    if (!isStrongSecret(storageSigningSecret)) {
      storageSigningSecret = crypto
        .createHmac('sha256', dataEncryptionKey)
        .update('v2-storage-signing')
        .digest('hex');
    }
  } else if (!storageSigningSecret) {
    storageSigningSecret = crypto
      .createHmac('sha256', jwtSecret)
      .update('v2-storage-signing-dev')
      .digest('hex');
  }

  const corsOrigin = (process.env.CORS_ORIGIN || '').trim();
  const corsOriginsList = corsOrigin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    nodeEnv === 'production' &&
    (corsOriginsList.length === 0 || corsOriginsList.includes('*'))
  ) {
    throw new Error(
      'FATAL: CORS_ORIGIN must be explicitly set and never contain "*" in production.'
    );
  }

  const enableDoctorPortal =
    (process.env.ENABLE_DOCTOR_PORTAL || 'false').trim().toLowerCase() === 'true';

  const aiVerifierProvider = (
    process.env.AI_VERIFIER_PROVIDER ||
    (nodeEnv === 'test' ? 'deterministic' : 'gemini')
  )
    .trim()
    .toLowerCase();
  const aiVerifierModel = (process.env.AI_VERIFIER_MODEL || 'gemini-helium').trim();
  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();

  if (nodeEnv === 'production' && enableDoctorPortal) {
    if (aiVerifierProvider !== 'gemini') {
      throw new Error(
        'FATAL: AI_VERIFIER_PROVIDER must be "gemini" in production when ENABLE_DOCTOR_PORTAL=true (deterministic stub is forbidden).'
      );
    }
    if (!geminiApiKey) {
      throw new Error(
        'FATAL: GEMINI_API_KEY must be set in production when ENABLE_DOCTOR_PORTAL=true.'
      );
    }
  }

  let rxSigningSecret = (process.env.RX_SIGNING_SECRET || '').trim();
  if (nodeEnv === 'production' && enableDoctorPortal) {
    if (!isStrongSecret(rxSigningSecret)) {
      throw new Error(
        'FATAL: RX_SIGNING_SECRET must be set to a strong non-default secret (>= 32 chars) in production when ENABLE_DOCTOR_PORTAL=true.'
      );
    }
  } else if (!rxSigningSecret) {
    rxSigningSecret = crypto
      .createHmac('sha256', jwtSecret)
      .update('v2-rx-signing-secret-dev')
      .digest('hex');
  }

  const pdfRenderer = (
    process.env.PDF_RENDERER || (nodeEnv === 'test' ? 'stub' : 'chromium')
  )
    .trim()
    .toLowerCase();
  const appDomain = (process.env.APP_DOMAIN || 'medifind-remind.vercel.app').trim();
  const storageDriver = (process.env.STORAGE_DRIVER || 'local').trim().toLowerCase();

  if (nodeEnv === 'production' && storageDriver === 's3') {
    const missingS3 = ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']
      .filter((k) => !(process.env[k] || '').trim());
    if (missingS3.length > 0) {
      throw new Error(
        `FATAL: STORAGE_DRIVER=s3 in production requires: ${missingS3.join(', ')}`
      );
    }
  }

  return {
    nodeEnv,
    port: Number(process.env.PORT || 5001),
    databaseUrl,
    jwtSecret,
    jwtSecretPatient,
    jwtSecretDoctor,
    jwtSecretAdmin,
    dataEncryptionKey,
    storageSigningSecret,
    rxSigningSecret,
    pdfRenderer,
    appDomain,
    storageDriver,
    localStorageDir:
      process.env.LOCAL_STORAGE_DIR ||
      path.resolve(__dirname, '../../.encrypted_storage'),
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    v2AccessTtlPatient: process.env.V2_ACCESS_TTL_PATIENT || '30m',
    v2AccessTtlDoctor: process.env.V2_ACCESS_TTL_DOCTOR || '30m',
    v2AccessTtlAdmin: process.env.V2_ACCESS_TTL_ADMIN || '15m',
    bcryptRounds: nodeEnv === 'test' ? 10 : 12,
    requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
    corsOrigin: nodeEnv === 'production' ? corsOrigin : (corsOrigin || '*'),
    allowEmbeddedPg: process.env.ALLOW_EMBEDDED_PG === 'true',
    firebaseServiceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '',
    firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
    aiVerifierProvider,
    aiVerifierModel,
    geminiApiKey,
    enableDoctorPortal,
    enableVerificationWorker:
      enableDoctorPortal &&
      nodeEnv !== 'test' &&
      process.env.ENABLE_VERIFICATION_WORKER === 'true',
  };
}

const env = loadEnvConfig();

module.exports = env;
module.exports.loadEnvConfig = loadEnvConfig;
