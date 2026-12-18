const { z } = require('zod');

/**
 * Strips script blocks, HTML tags, and null bytes from user-supplied text
 * to prevent stored XSS and control-byte injection.
 * @param {string} value
 * @returns {string}
 */
function sanitizeText(value) {
  return String(value)
    .replace(/\0/g, '')
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<[^>]*>/g, '')
    .trim();
}

function safeString(min = 1, max = 255) {
  return z
    .string()
    .transform(sanitizeText)
    .pipe(z.string().min(min).max(max));
}

function optionalSafeString(max = 500) {
  return z
    .string()
    .transform(sanitizeText)
    .pipe(z.string().max(max))
    .optional()
    .nullable();
}

const positiveIntId = z.coerce.number().int().positive().max(2147483647);

const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one symbol');

module.exports = {
  sanitizeText,
  safeString,
  optionalSafeString,
  positiveIntId,
  strongPasswordSchema,
};
