const crypto = require('crypto');

const ALLOWED_STORAGE_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

const MAX_BYTES_BY_PURPOSE = {
  doctor_certificate: 5 * 1024 * 1024,
  clinic_letterhead: 5 * 1024 * 1024,
  rx_vault: 10 * 1024 * 1024,
  signed_rx_pdf: 10 * 1024 * 1024,
};

function detectMimeByMagic(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  return null;
}

function validateUpload({ buffer, declaredMime, purpose = 'rx_vault' }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Uploaded file cannot be empty');
  }
  const maxBytes = MAX_BYTES_BY_PURPOSE[purpose] || 5 * 1024 * 1024;
  if (buffer.length > maxBytes) {
    throw new Error(`Uploaded file exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`);
  }
  const detectedMime = detectMimeByMagic(buffer);
  if (!detectedMime || !ALLOWED_STORAGE_MIMES.has(detectedMime)) {
    throw new Error('Unsupported file content. Allowed types: PDF, JPEG, PNG.');
  }
  if (declaredMime && declaredMime !== detectedMime) {
    const normalizedDeclared = declaredMime.toLowerCase().trim();
    if (!(normalizedDeclared === 'image/jpg' && detectedMime === 'image/jpeg')) {
      throw new Error('File MIME type does not match actual file signature.');
    }
  }
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { mimeType: detectedMime, sizeBytes: buffer.length, sha256 };
}

class StorageAdapter {
  async put(/* { objectKey, buffer, mimeType, metadata } */) {
    throw new Error('StorageAdapter.put() not implemented');
  }

  async getStream(/* objectKey */) {
    throw new Error('StorageAdapter.getStream() not implemented');
  }

  async delete(/* objectKey */) {
    throw new Error('StorageAdapter.delete() not implemented');
  }

  getSignedDownloadUrl(/* { objectKey, actorUserId, actorRole, expiresInSeconds, fileName, mimeType } */) {
    throw new Error('StorageAdapter.getSignedDownloadUrl() not implemented');
  }
}

module.exports = {
  StorageAdapter,
  ALLOWED_STORAGE_MIMES,
  MAX_BYTES_BY_PURPOSE,
  validateUpload,
  detectMimeByMagic,
};
