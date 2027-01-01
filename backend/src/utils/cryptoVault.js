const crypto = require('crypto');
const env = require('../config/env');

const CIPHER_ALGO = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const BLOB_MAGIC = Buffer.from('MFRV2AES', 'ascii'); // 8 bytes

function getActiveKey(overrideKey) {
  const key = overrideKey || env.dataEncryptionKey;
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error('Invalid AES-256-GCM key: expected 32-byte Buffer');
  }
  return key;
}

/**
 * Encrypts a UTF-8 string using AES-256-GCM with random 12-byte IV.
 * Format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64>
 */
function encryptText(plaintext, key) {
  if (typeof plaintext !== 'string' || !plaintext.length) {
    throw new Error('encryptText requires a non-empty string');
  }
  const activeKey = getActiveKey(key);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(CIPHER_ALGO, activeKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptText(encoded, key) {
  if (typeof encoded !== 'string' || !encoded.startsWith('v1:')) {
    throw new Error('Unsupported encrypted payload format');
  }
  const parts = encoded.split(':');
  if (parts.length !== 4) {
    throw new Error('Malformed encrypted payload');
  }
  const [, ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Invalid IV or auth tag length');
  }
  const activeKey = getActiveKey(key);
  const decipher = crypto.createDecipheriv(CIPHER_ALGO, activeKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/**
 * Encrypts a binary Buffer using AES-256-GCM.
 * Binary format: [8-byte MAGIC][12-byte IV][16-byte AUTH_TAG][CIPHERTEXT]
 */
function encryptBuffer(plainBuffer, key) {
  if (!Buffer.isBuffer(plainBuffer)) {
    throw new Error('encryptBuffer requires a Buffer');
  }
  const activeKey = getActiveKey(key);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(CIPHER_ALGO, activeKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BLOB_MAGIC, iv, tag, ciphertext]);
}

function decryptBuffer(encryptedBuffer, key) {
  const minLen = BLOB_MAGIC.length + IV_BYTES + TAG_BYTES;
  if (!Buffer.isBuffer(encryptedBuffer) || encryptedBuffer.length < minLen) {
    throw new Error('Corrupt or truncated encrypted blob');
  }
  if (!encryptedBuffer.subarray(0, BLOB_MAGIC.length).equals(BLOB_MAGIC)) {
    throw new Error('Invalid encrypted blob header');
  }
  const ivStart = BLOB_MAGIC.length;
  const tagStart = ivStart + IV_BYTES;
  const ctStart = tagStart + TAG_BYTES;
  const iv = encryptedBuffer.subarray(ivStart, tagStart);
  const tag = encryptedBuffer.subarray(tagStart, ctStart);
  const ciphertext = encryptedBuffer.subarray(ctStart);

  const activeKey = getActiveKey(key);
  const decipher = crypto.createDecipheriv(CIPHER_ALGO, activeKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

module.exports = {
  encryptText,
  decryptText,
  encryptBuffer,
  decryptBuffer,
};
