const crypto = require('crypto');
const fs = require('fs');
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

class LocalEncryptedDiskDriver extends StorageAdapter {
  constructor(baseDir = env.localStorageDir) {
    super();
    this.baseDir = path.resolve(baseDir);
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  _resolveBlobPath(objectKey) {
    assertSafeObjectKey(objectKey);
    const full = path.resolve(this.baseDir, `${objectKey}.enc`);
    if (!full.startsWith(`${this.baseDir}${path.sep}`)) {
      throw new Error('Path traversal blocked');
    }
    return full;
  }

  _resolveMetaPath(objectKey) {
    assertSafeObjectKey(objectKey);
    return path.resolve(this.baseDir, `${objectKey}.meta.json`);
  }

  async put({ objectKey, buffer, mimeType, fileName = 'file', metadata = {} }) {
    const blobPath = this._resolveBlobPath(objectKey);
    const metaPath = this._resolveMetaPath(objectKey);
    fs.mkdirSync(path.dirname(blobPath), { recursive: true });

    const encrypted = encryptBuffer(buffer);
    fs.writeFileSync(blobPath, encrypted);

    const meta = {
      objectKey,
      mimeType,
      fileName: path.basename(fileName).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file',
      sizeBytes: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      metadata,
      storedAt: new Date().toISOString(),
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta));
    return meta;
  }

  async getMetadata(objectKey) {
    const metaPath = this._resolveMetaPath(objectKey);
    if (!fs.existsSync(metaPath)) return null;
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  }

  async getBuffer(objectKey) {
    const blobPath = this._resolveBlobPath(objectKey);
    if (!fs.existsSync(blobPath)) {
      const err = new Error('Stored file not found');
      err.code = 'ENOENT';
      throw err;
    }
    const encrypted = fs.readFileSync(blobPath);
    return decryptBuffer(encrypted);
  }

  async getStream(objectKey) {
    const plain = await this.getBuffer(objectKey);
    const meta = await this.getMetadata(objectKey);
    return {
      stream: Readable.from(plain),
      metadata: meta,
    };
  }

  async delete(objectKey) {
    const blobPath = this._resolveBlobPath(objectKey);
    const metaPath = this._resolveMetaPath(objectKey);
    if (fs.existsSync(blobPath)) fs.unlinkSync(blobPath);
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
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

module.exports = { LocalEncryptedDiskDriver };
