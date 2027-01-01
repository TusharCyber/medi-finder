const pool = require('../db/pool');

const SENSITIVE_KEY_PATTERN =
  /(password|passcode|secret|token|jwt|otp|totp|backup|authorization|cookie|signature_data|raw_text|ciphertext|encrypted|mfa_secret|key)/i;

const AUDIT_RETENTION_DAYS = 365;
const AUDIT_POLICY_TAG = 'DPDP_MANDATORY_MIN_1Y';

/**
 * Recursively strips sensitive secrets, raw tokens, passwords, and TOTP material
 * before persisting immutable audit metadata.
 */
function sanitizeAuditMetadata(input, depth = 0) {
  if (input === null || input === undefined) return {};
  if (depth > 4) return '[TRUNCATED]';

  if (Array.isArray(input)) {
    return input.slice(0, 25).map((item) => {
      if (item && typeof item === 'object') {
        return sanitizeAuditMetadata(item, depth + 1);
      }
      return item;
    });
  }

  if (typeof input !== 'object') {
    return { value: String(input).slice(0, 300) };
  }

  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      continue;
    }
    if (v === undefined) continue;
    if (v !== null && typeof v === 'object') {
      out[k] = sanitizeAuditMetadata(v, depth + 1);
    } else if (typeof v === 'string') {
      out[k] = v.length > 300 ? `${v.slice(0, 300)}...` : v;
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Inserts an immutable append-only audit log event with minimum 1-year retention.
 * Accepts either a Pool or transactional PoolClient.
 */
async function recordAuditEvent(
  clientOrPool,
  { actorUserId = null, actorRole = 'SYSTEM', action, targetType, targetId = null, metadata = {} }
) {
  const runner = clientOrPool && typeof clientOrPool.query === 'function' ? clientOrPool : pool;
  if (!action || !targetType) {
    throw new Error('recordAuditEvent requires action and targetType');
  }

  const sanitizedMeta = sanitizeAuditMetadata(metadata);
  const res = await runner.query(
    `INSERT INTO audit_logs (
       actor_user_id, actor_role, action, target_type, target_id,
       metadata_json, retention_until, policy_tag
     )
     VALUES (
       $1, $2, $3, $4, $5,
       $6::jsonb, NOW() + ($7 * INTERVAL '1 day'), $8
     )
     RETURNING id, actor_user_id, actor_role, action, target_type, target_id, metadata_json, retention_until, policy_tag, created_at`,
    [
      actorUserId,
      String(actorRole || 'SYSTEM').slice(0, 30),
      String(action).slice(0, 80),
      String(targetType).slice(0, 60),
      targetId !== null && targetId !== undefined ? String(targetId).slice(0, 120) : null,
      JSON.stringify(sanitizedMeta),
      AUDIT_RETENTION_DAYS,
      AUDIT_POLICY_TAG,
    ]
  );

  return res.rows[0];
}

module.exports = {
  recordAuditEvent,
  sanitizeAuditMetadata,
  AUDIT_RETENTION_DAYS,
  AUDIT_POLICY_TAG,
};
