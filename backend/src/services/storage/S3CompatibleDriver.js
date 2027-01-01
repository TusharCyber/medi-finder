const crypto = require('crypto');
const path = require('path');
const { Readable } = require('stream');
const env = require('../../config/env');
const { encryptBuffer, decryptBuffer } = require('../../utils/cryptoVault');
const { StorageAdapter } = require('./StorageAdapter');

function assertSafeObjectKey(objectKey) {
  if (
    typeof objectKey !== 'string' ||
    !objectKey ||
    objectKey.includes('..') ||
    path.isAbsolute(objectKey) ||
    !/^[a-zA-Z0-9/_.-]+$/.test(objectKey)
  ) {
    throw new Error('Invalid storage objectKey');
  }
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', env.storageSigningSecret)
    .update(payloadB64)
    .digest('base64url');
}

/**
 * Cloud S3 / Cloudflare R2 StorageAdapter with app-layer AES-256-GCM envelope encryption.
 * Plaintext bytes never touch temporary files and object storage only stores ciphertext.
 */
class S3EncryptedStorageAdapter extends StorageAdapter {
  constructor(options = {}) {
    super();
    this.bucket = (options.bucket ?? process.env.S3_BUCKET ?? '').trim();
    this.region = (options.region ?? process.env.S3_REGION ?? '').trim();
    this.endpoint = (options.endpoint ?? process.env.S3_ENDPOINT ?? '').trim();
    this.accessKeyId = (options.accessKeyId ?? process.env.S3_ACCESS_KEY_ID ?? '').trim();
    this.secretAccessKey = (options.secretAccessKey ?? process.env.S3_SECRET_ACCESS_KEY ?? '').trim();
    this.prefix = (options.prefix ?? process.env.S3_KEY_PREFIX ?? 'medifind/').trim();
    this._client = options.client || null;
    this._commands = options.commands || null;
  }

  validateConfig() {
    const missing = [];
    if (!this.bucket) missing.push('S3_BUCKET');
    if (!this.region) missing.push('S3_REGION');
    if (!this.accessKeyId && !this._client) missing.push('S3_ACCESS_KEY_ID');
    if (!this.secretAccessKey && !this._client) missing.push('S3_SECRET_ACCESS_KEY');
    if (missing.length > 0) {
      throw new Error(
        `S3EncryptedStorageAdapter configuration invalid; missing: ${missing.join(', ')}`
      );
    }
  }

  _getSdk() {
    this.validateConfig();
    if (this._client && this._commands) {
      return { client: this._client, commands: this._commands };
    }
    let sdk;
    try {
      // Optional dependency; loaded only when STORAGE_DRIVER=s3 in live runtime.
      // eslint-disable-next-line global-require
      sdk = require('@aws-sdk/client-s3');
    } catch (_err) {
      throw new Error(
        'S3EncryptedStorageAdapter requires @aws-sdk/client-s3 installed when STORAGE_DRIVER=s3 without an injected client.'
      );
    }
    if (!this._client) {
      this._client = new sdk.S3Client({
        region: this.region,
        ...(this.endpoint ? { endpoint: this.endpoint, forcePathStyle: true } : {}),
        credentials: {
          accessKeyId: this.accessKeyId,
          secretAccessKey: this.secretAccessKey,
        },
      });
    }
    this._commands = {
      PutObjectCommand: sdk.PutObjectCommand,
      GetObjectCommand: sdk.GetObjectCommand,
      DeleteObjectCommand: sdk.DeleteObjectCommand,
    };
    return { client: this._client, commands: this._commands };
  }

  _fullKey(objectKey) {
    assertSafeObjectKey(objectKey);
    const cleanPrefix = this.prefix.replace(/^\/+|\/+$/g, '');
    return cleanPrefix ? `${cleanPrefix}/${objectKey}.enc` : `${objectKey}.enc`;
  }

  async put({ objectKey, buffer, mimeType, fileName = 'file', metadata = {} }) {
    const { client, commands } = this._getSdk();
    const s3Key = this._fullKey(objectKey);
    const encrypted = encryptBuffer(buffer);
    const safeFileName =
      path.basename(fileName).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file';

    await client.send(
      new commands.PutObjectCommand({
        Bucket: this.bucket,
        Key: s3Key,
        Body: encrypted,
        ContentType: 'application/octet-stream',
        Metadata: {
          'original-mime': String(mimeType || 'application/octet-stream'),
          'original-filename': safeFileName,
          'encryption-mode': 'app-aes-256-gcm',
        },
      })
    );

    return {
      objectKey,
      s3Key,
      mimeType,
      fileName: safeFileName,
      sizeBytes: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      metadata,
      storedAt: new Date().toISOString(),
    };
  }

  async getBuffer(objectKey) {
    const { client, commands } = this._getSdk();
    const s3Key = this._fullKey(objectKey);
    const resp = await client.send(
      new commands.GetObjectCommand({
        Bucket: this.bucket,
        Key: s3Key,
      })
    );

    const chunks = [];
    if (resp && resp.Body) {
      if (typeof resp.Body.transformToByteArray === 'function') {
        const arr = await resp.Body.transformToByteArray();
        return decryptBuffer(Buffer.from(arr));
      }
      for await (const chunk of resp.Body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    }
    const encrypted = Buffer.concat(chunks);
    return decryptBuffer(encrypted);
  }

  async getStream(objectKey) {
    const plain = await this.getBuffer(objectKey);
    return {
      stream: Readable.from(plain),
      metadata: { objectKey },
    };
  }

  async delete(objectKey) {
    const { client, commands } = this._getSdk();
    const s3Key = this._fullKey(objectKey);
    await client.send(
      new commands.DeleteObjectCommand({
        Bucket: this.bucket,
        Key: s3Key,
      })
    );
    return true;
  }

  getSignedDownloadUrl({
    objectKey,
    actorUserId,
    actorRole,
    expiresInSeconds = 300,
    fileName = 'document',
    mimeType = 'application/octet-stream',
  }) {
    assertSafeObjectKey(objectKey);
    const ttl = Math.min(Math.max(Number(expiresInSeconds) || 300, 30), 3600);
    const payload = {
      k: objectKey,
      u: actorUserId,
      r: actorRole,
      f: path.basename(fileName).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'document',
      m: mimeType,
      exp: Math.floor(Date.now() / 1000) + ttl,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = signPayload(payloadB64);
    const token = `${payloadB64}.${sig}`;
    return {
      token,
      url: `/api/v1/storage/download/${token}`,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
    };
  }

  verifySignedDownloadToken(token) {
    if (typeof token !== 'string' || !token.includes('.')) {
      throw new Error('Malformed download token');
    }
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new Error('Invalid download token structure');
    }
    const [payloadB64, providedSig] = parts;
    const expectedSig = signPayload(payloadB64);
    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('Invalid download signature');
    }
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      throw new Error('Download link expired');
    }
    assertSafeObjectKey(parsed.k);
    return parsed;
  }
}

module.exports = {
  S3EncryptedStorageAdapter,
  S3CompatibleDriver: S3EncryptedStorageAdapter,
};
