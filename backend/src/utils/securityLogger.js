const env = require('../config/env');

const REDACTED_KEYS = new Set([
  'password',
  'new_password',
  'password_hash',
  'token',
  'fcm_token',
  'authorization',
  'jwt_secret',
]);

function redact(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const copy = {};
  for (const [k, v] of Object.entries(obj)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      copy[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      copy[k] = redact(v);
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

module.exports = { logSecurityEvent };
