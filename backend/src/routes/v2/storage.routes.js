const express = require('express');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');
const { verifyRoleAccessToken } = require('../../services/v2Auth.service');
const { getStorageAdapter } = require('../../services/storage');
const { recordAuditEvent } = require('../../services/auditLog.service');

const router = express.Router();

function extractBearer(req) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new AppError(401, 'Authentication required to download protected file', 'UNAUTHORIZED');
  }
  return authHeader.slice(7).trim();
}

/**
 * Serves AES-256-GCM encrypted objects ONLY to the authorized bearer whose identity
 * matches the HMAC-signed download token (or an MFA-verified ADMIN).
 */
router.get(
  '/download/:token',
  asyncHandler(async (req, res) => {
    const bearer = extractBearer(req);
    const storage = getStorageAdapter();

    let payload;
    try {
      payload = storage.verifySignedDownloadToken(req.params.token);
    } catch (err) {
      throw new AppError(403, err.message || 'Invalid or expired download link', 'INVALID_DOWNLOAD_TOKEN');
    }

    const authResult = await verifyRoleAccessToken(payload.r, bearer);
    if ((payload.r === 'DOCTOR' || payload.r === 'ADMIN') && authResult.claims.mfa_verified !== true) {
      throw new AppError(403, 'MFA required', 'MFA_REQUIRED');
    }
    if (authResult.user.user_id !== payload.u) {
      throw new AppError(403, 'Signed URL does not belong to current user', 'FORBIDDEN');
    }

    let fileData;
    try {
      fileData = await storage.getStream(payload.k);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw new AppError(404, 'Encrypted file not found', 'NOT_FOUND');
      }
      throw new AppError(500, 'Unable to decrypt stored file', 'STORAGE_READ_ERROR');
    }

    const mimeType = fileData.metadata?.mimeType || payload.m || 'application/octet-stream';
    const fileName = fileData.metadata?.fileName || payload.f || 'document';

    await recordAuditEvent(null, {
      actorUserId: authResult.user.user_id,
      actorRole: authResult.user.role,
      action: 'PROTECTED_FILE_DOWNLOADED',
      targetType: 'STORAGE_OBJECT',
      targetId: payload.k,
    });

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');

    return fileData.stream.pipe(res);
  })
);

module.exports = router;
