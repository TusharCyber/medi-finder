const crypto = require('crypto');
const bcrypt = require('bcrypt');
const OTPAuth = require('otpauth');
const env = require('../config/env');
const { encryptText, decryptText } = require('../utils/cryptoVault');

const TOTP_ISSUER = 'MediFind & Remind';

function generatePlainBackupCodes(count = 8) {
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

async function generateMfaEnrollment({ label }) {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: TOTP_ISSUER,
    label: label || 'Account',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret,
  });

  const backupCodes = generatePlainBackupCodes(8);
  const backupHashes = await Promise.all(
    backupCodes.map((c) => bcrypt.hash(c, env.bcryptRounds))
  );

  return {
    otpauthUri: totp.toString(),
    manualKey: secret.base32,
    encryptedSecret: encryptText(secret.base32),
    backupCodes,
    backupHashes,
  };
}

function verifyTotpAgainstEncryptedSecret({ encryptedSecret, label, code }) {
  if (!encryptedSecret || typeof code !== 'string') return false;
  const normalized = code.replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(normalized)) return false;

  const base32 = decryptText(encryptedSecret);
  const totp = new OTPAuth.TOTP({
    issuer: TOTP_ISSUER,
    label: label || 'Account',
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(base32),
  });

  const delta = totp.validate({ token: normalized, window: 1 });
  return delta !== null;
}

/**
 * Verifies a 6-digit TOTP code OR consumes a single-use bcrypt-hashed backup code
 * inside an active DB transaction. Dev/test bypass is disabled by default and
 * strictly blocked in production.
 */
async function verifyMfaAndConsumeBackup({ client, user, code }) {
  if (
    env.nodeEnv !== 'production' &&
    process.env.ALLOW_MFA_DEV_BYPASS === 'true' &&
    code === '000000'
  ) {
    return { valid: true, method: 'DEV_STUB' };
  }

  const label = user.email || user.phone || `user-${user.user_id}`;
  if (verifyTotpAgainstEncryptedSecret({
    encryptedSecret: user.mfa_secret_encrypted,
    label,
    code,
  })) {
    return { valid: true, method: 'TOTP' };
  }

  const normalizedBackup = typeof code === 'string' ? code.trim().toUpperCase() : '';
  const hashes = Array.isArray(user.mfa_backup_codes_hash)
    ? user.mfa_backup_codes_hash
    : [];

  if (!normalizedBackup || hashes.length === 0) {
    return { valid: false, method: null };
  }

  // Lock row so concurrent requests cannot replay the same single-use backup code
  const locked = await client.query(
    'SELECT mfa_backup_codes_hash FROM users WHERE user_id = $1 FOR UPDATE',
    [user.user_id]
  );
  const currentHashes = Array.isArray(locked.rows[0]?.mfa_backup_codes_hash)
    ? locked.rows[0].mfa_backup_codes_hash
    : [];

  for (let i = 0; i < currentHashes.length; i += 1) {
    const match = await bcrypt.compare(normalizedBackup, currentHashes[i]);
    if (match) {
      const remaining = currentHashes.filter((_, idx) => idx !== i);
      await client.query(
        'UPDATE users SET mfa_backup_codes_hash = $1::jsonb, updated_at = NOW() WHERE user_id = $2',
        [JSON.stringify(remaining), user.user_id]
      );
      return { valid: true, method: 'BACKUP_CODE' };
    }
  }

  return { valid: false, method: null };
}

module.exports = {
  generateMfaEnrollment,
  verifyTotpAgainstEncryptedSecret,
  verifyMfaAndConsumeBackup,
};
