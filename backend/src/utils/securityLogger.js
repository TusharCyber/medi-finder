const env = require('../config/env');

const REDACTED_KEYS = new Set([
  'password',
  'new_password',
  'password_hash',
  'token',
  'fcm_token',
  'authorization',
  'jwt_secret',
  'api_key',
  'apikey',
  'gemini_api_key',
  'secret',
  'qr_token',
  'qr_token_or_url',
  'data_base64',
  'patient_name',
  'patient_address',
  'email',
  'phone',
  'caregiver_contact',
]);

function scrubSensitiveText(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_JWT]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/(\/rx\/claim\/)[A-Za-z0-9._-]{8,}/gi, '$1[REDACTED_TOKEN]')
    .replace(/(\/storage\/download\/)[A-Za-z0-9._-]{8,}/gi, '$1[REDACTED_TOKEN]');
}

function redact(obj) {
  if (typeof obj === 'string') return scrubSensitiveText(obj);
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(redact);
  const copy = {};
  for (const [k, v] of Object.entries(obj)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      copy[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      copy[k] = redact(v);
    } else if (typeof v === 'string') {
      copy[k] = scrubSensitiveText(v);
    } else {
      copy[k] = v;
    }
  }
  return copy;
}

function logSecurityEvent(event, meta = {}, severity = 'info') {
  if (env.nodeEnv === 'test' && severity !== 'error') {
    return;
  }

  const entry = {
    timestamp: new Date().toISOString(),
    type: 'SECURITY_EVENT',
    severity,
    event,
    ...redact(meta),
  };

  const line = JSON.stringify(entry);
  if (severity === 'error') {
    console.error(line);
  } else if (severity === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

module.exports = { logSecurityEvent, redact, scrubSensitiveText };
