const crypto = require('crypto');
const path = require('path');
const env = require('../config/env');
const { getStateLicensePortalUrl } = require('../config/stateLicensePortals');
const { AppError } = require('../utils/errors');
const ocrImage = require('../utils/ocrImage');

const MAX_LICENSE_DOC_BYTES = 2 * 1024 * 1024; // 2 MB

const ALLOWED_LICENSE_TYPES = [
  'RETAIL_20_21',
  'WHOLESALE_20B_21B',
  'BOTH',
  'OTHER',
];

const PLACEHOLDER_LICENSE_KEYS = new Set([
  'NONE',
  'NULL',
  'NA',
  'UNKNOWN',
  'TEMP',
  'PLACEHOLDER',
  'SAMPLE',
  'INVALID',
  'TEST',
  'DEMO',
]);

function normalizeLicenseNumber(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, ' ');
}

function comparableLicenseKey(raw) {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function detectAllowedMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) {
    return null;
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // PDF: %PDF-
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  return null;
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sanitizeFileName(rawName, mimeType) {
  const extByMime = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'application/pdf': '.pdf',
  };
  const base = path
    .basename(String(rawName || 'license_certificate'))
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);
  if (!base || base === '.' || base === '..') {
    return `license_certificate${extByMime[mimeType] || ''}`;
  }
  return base;
}

function decodeLicenseDocument(docPayload) {
  if (!docPayload || typeof docPayload !== 'object') {
    throw new AppError(400, 'Invalid license document payload', 'INVALID_DOCUMENT');
  }
  const rawBase64 =
    typeof docPayload.data_base64 === 'string'
      ? docPayload.data_base64
      : typeof docPayload.dataBase64 === 'string'
        ? docPayload.dataBase64
        : '';

  const cleaned = rawBase64
    .replace(/^data:(image\/[a-zA-Z0-9+.-]+|application\/pdf);base64,/, '')
    .trim();

  if (!cleaned || !/^[A-Za-z0-9+/=\r\n]+$/.test(cleaned)) {
    throw new AppError(400, 'Invalid base64 license document payload', 'INVALID_DOCUMENT');
  }

  const buffer = Buffer.from(cleaned, 'base64');
  if (!buffer || buffer.length === 0) {
    throw new AppError(400, 'Uploaded license document is empty', 'INVALID_DOCUMENT');
  }

  if (buffer.length > MAX_LICENSE_DOC_BYTES) {
    throw new AppError(
      413,
      'Uploaded license document exceeds the 2 MB limit.',
      'DOCUMENT_TOO_LARGE'
    );
  }

  const mimeType = detectAllowedMime(buffer);
  if (!mimeType) {
    throw new AppError(
      400,
      'Unsupported document format. Allowed magic-byte formats: JPG, PNG, or PDF.',
      'INVALID_DOCUMENT_TYPE'
    );
  }

  const rawName = docPayload.file_name || docPayload.fileName || 'license_certificate';
  return {
    fileName: sanitizeFileName(rawName, mimeType),
    mimeType,
    fileSizeBytes: buffer.length,
    fileSha256: sha256Hex(buffer),
    fileData: buffer,
  };
}

function isValidLicenseFormat(normalized) {
  if (!normalized || typeof normalized !== 'string') {
    return { valid: false, reason: 'License number is empty' };
  }
  const key = comparableLicenseKey(normalized);
  if (key.length < 6 || key.length > 36) {
    return { valid: false, reason: 'License number must contain 6 to 36 alphanumeric characters' };
  }
  if (PLACEHOLDER_LICENSE_KEYS.has(key)) {
    return { valid: false, reason: 'Placeholder license values are not allowed' };
  }
  if (!/^[A-Z0-9][A-Z0-9/.\-\s]{4,38}[A-Z0-9]$/.test(normalized)) {
    return {
      valid: false,
      reason: 'Only letters, digits, hyphens (-), slashes (/), dots (.), and spaces are allowed',
    };
  }
  if (!/[A-Z]/.test(key)) {
    return { valid: false, reason: 'License number must include state/form letters (e.g., DL-TN-20-...)' };
  }
  const digitCount = (key.match(/\d/g) || []).length;
  if (digitCount < 3) {
    return { valid: false, reason: 'License number must include at least 3 digits' };
  }
  return { valid: true, reason: null };
}

function formatDateYmd(value) {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function runSandboxSignal(normalizedLicense) {
  if (env.nodeEnv === 'production' || process.env.ALLOW_LICENSE_SANDBOX !== 'true') {
    return null;
  }
  if (!normalizedLicense.startsWith('TEST-') && !comparableLicenseKey(normalizedLicense).startsWith('TEST')) {
    return null;
  }
  return {
    sandbox: true,
    note: 'Sandbox demo mode active (ALLOW_LICENSE_SANDBOX=true). Non-production synthetic signal only.',
  };
}

async function evaluateLicensePreChecks(client, pharmacy, options = {}) {
  const { runOcr = false } = options;
  const normalized = normalizeLicenseNumber(pharmacy.license_number || '');
  const compKey = comparableLicenseKey(normalized);
  const formatResult = isValidLicenseFormat(normalized);

  // 1. Check duplicates by normalized alphanumeric key
  let duplicates = [];
  if (compKey.length > 0) {
    const dupRes = await client.query(
      `SELECT pharmacy_id, pharmacy_name, license_number, verification_status
         FROM pharmacies
        WHERE pharmacy_id <> $1
          AND UPPER(REGEXP_REPLACE(license_number, '[^A-Za-z0-9]', '', 'g')) = $2
        ORDER BY CASE WHEN verification_status = 'APPROVED' THEN 0 ELSE 1 END, pharmacy_id ASC`,
      [pharmacy.pharmacy_id, compKey]
    );
    duplicates = dupRes.rows;
  }

  // 2. Check expiry date
  const expiryYmd = formatDateYmd(pharmacy.license_expiry_date);
  const todayYmd = new Date().toISOString().slice(0, 10);
  const expiryMissing = !expiryYmd;
  const isExpired = Boolean(expiryYmd && expiryYmd < todayYmd);

  // 3. Check uploaded certificate metadata (+ bytes when runOcr = true)
  const docQuery = runOcr
    ? `SELECT pharmacy_id, file_name, mime_type, file_size_bytes, file_sha256, uploaded_at, file_data
         FROM pharmacy_license_documents
        WHERE pharmacy_id = $1`
    : `SELECT pharmacy_id, file_name, mime_type, file_size_bytes, file_sha256, uploaded_at
         FROM pharmacy_license_documents
        WHERE pharmacy_id = $1`;
  const docRes = await client.query(docQuery, [pharmacy.pharmacy_id]);
  const docRow = docRes.rows[0] || null;
  const hasDocument = Boolean(docRow);

  // 4. Optional OCR extraction on uploaded image certificate (never fails whole request)
  let ocrDetails = {
    attempted: false,
    matched_license: null,
    matched_name: null,
    reason: null,
  };

  if (runOcr && docRow) {
    if (docRow.mime_type === 'image/jpeg' || docRow.mime_type === 'image/png') {
      try {
        const rawText = await ocrImage.recognizeImageText(docRow.file_data);
        const ocrCompKey = comparableLicenseKey(rawText);
        const tailToken = compKey.length >= 6 ? compKey.slice(-6) : compKey;
        const matchedLicense =
          compKey.length > 0 &&
          (ocrCompKey.includes(compKey) || (tailToken.length >= 6 && ocrCompKey.includes(tailToken)));

        const nameWords = String(pharmacy.pharmacy_name || '')
          .toUpperCase()
          .split(/[^A-Z0-9]+/)
          .filter((w) => w.length >= 4 && !['PHARMACY', 'CHEMIST', 'MEDICOS', 'MEDICAL', 'STORE'].includes(w));
        const upperOcr = String(rawText || '').toUpperCase();
        const matchedName =
          nameWords.length === 0 ? null : nameWords.some((word) => upperOcr.includes(word));

        ocrDetails = {
          attempted: true,
          matched_license: Boolean(matchedLicense),
          matched_name: matchedName,
          extracted_chars: rawText.length,
          reason: matchedLicense
            ? 'License number detected in uploaded certificate image.'
            : 'License number did not match text extracted from uploaded certificate image.',
        };
      } catch (err) {
        ocrDetails = {
          attempted: true,
          matched_license: null,
          matched_name: null,
          reason: `OCR skipped or failed: ${err.message || 'unknown error'}`,
        };
      }
    } else {
      ocrDetails = {
        attempted: false,
        matched_license: null,
        matched_name: null,
        reason: 'PDF document uploaded; visual inspection in Admin portal required.',
      };
    }
  } else if (runOcr && !docRow) {
    ocrDetails = {
      attempted: false,
      matched_license: null,
      matched_name: null,
      reason: 'No license certificate document uploaded.',
    };
  }

  // 5. Sandbox hook (strictly opt-in via ALLOW_LICENSE_SANDBOX=true; never GENUINE)
  const sandboxSignal = runSandboxSignal(normalized);
  const checkMode = sandboxSignal ? 'SANDBOX_DEMO' : 'AUTO_PRECHECK';

  // 6. Compute honest pre-check status (NEVER returns GENUINE or auto-approves)
  let checkStatus = 'NEEDS_MANUAL_REVIEW';
  const notes = [];

  if (duplicates.length > 0) {
    checkStatus = 'DUPLICATE';
    const dupSummary = duplicates
      .map((d) => `#${d.pharmacy_id} ${d.pharmacy_name} (${d.verification_status})`)
      .join(', ');
    notes.push(`Duplicate normalized license matches existing pharmacy: ${dupSummary}.`);
  } else if (!formatResult.valid) {
    checkStatus = 'FORMAT_INVALID';
    notes.push(formatResult.reason);
  } else if (isExpired) {
    checkStatus = 'EXPIRED';
    notes.push(`Submitted license expiry date (${expiryYmd}) is in the past.`);
  } else if (ocrDetails.attempted && ocrDetails.matched_license === false) {
    checkStatus = 'NEEDS_MANUAL_REVIEW';
    notes.push('Format valid, but OCR did not find matching license number on certificate image.');
  } else if (!hasDocument || expiryMissing) {
    checkStatus = 'NEEDS_MANUAL_REVIEW';
    if (!hasDocument) notes.push('No supporting license certificate uploaded yet.');
    if (expiryMissing) notes.push('License expiry date not provided.');
    notes.push('License syntax valid; manual Drugs Control check required before marking Genuine.');
  } else {
    checkStatus = 'FORMAT_VALID';
    notes.push(
      'Format, expiry, uniqueness, and certificate pre-checks passed. Requires Admin manual verification against official State Drugs Control records before marking Genuine.'
    );
  }

  if (sandboxSignal) {
    notes.push(sandboxSignal.note);
  }

  const portalUrl = getStateLicensePortalUrl(pharmacy.state);
  const details = {
    normalized_license: normalized,
    comparable_key: compKey,
    format_valid: formatResult.valid,
    format_reason: formatResult.reason,
    duplicate_count: duplicates.length,
    duplicate_pharmacies: duplicates.map((d) => ({
      pharmacy_id: d.pharmacy_id,
      pharmacy_name: d.pharmacy_name,
      verification_status: d.verification_status,
    })),
    expiry_date: expiryYmd,
    expiry_missing: expiryMissing,
    is_expired: isExpired,
    has_document: hasDocument,
    document: docRow
      ? {
          file_name: docRow.file_name,
          mime_type: docRow.mime_type,
          file_size_bytes: docRow.file_size_bytes,
          file_sha256: docRow.file_sha256,
          uploaded_at: docRow.uploaded_at,
        }
      : null,
    ocr: ocrDetails,
    official_portal_url: portalUrl,
    sandbox_demo: Boolean(sandboxSignal),
    is_legally_verified: false,
  };

  const notesStr = notes.join(' ');

  const updated = await client.query(
    `UPDATE pharmacies
        SET license_check_status = $1,
            license_check_mode = $2,
            license_check_notes = $3,
            license_check_details = $4::jsonb,
            license_checked_at = NOW(),
            updated_at = NOW()
      WHERE pharmacy_id = $5
      RETURNING *`,
    [checkStatus, checkMode, notesStr, JSON.stringify(details), pharmacy.pharmacy_id]
  );

  return {
    pharmacy: updated.rows[0],
    check_status: checkStatus,
    check_mode: checkMode,
    notes: notesStr,
    details,
  };
}

/**
 * Clean provider abstraction entrypoint so a future official CDSCO / State Drugs Control
 * API client can plug into `EXTERNAL_API` mode without changing callers.
 */
async function verifyLicense(client, pharmacy, options = {}) {
  return evaluateLicensePreChecks(client, pharmacy, options);
}

module.exports = {
  MAX_LICENSE_DOC_BYTES,
  ALLOWED_LICENSE_TYPES,
  normalizeLicenseNumber,
  comparableLicenseKey,
  detectAllowedMime,
  sha256Hex,
  decodeLicenseDocument,
  isValidLicenseFormat,
  evaluateLicensePreChecks,
  verifyLicense,
};
