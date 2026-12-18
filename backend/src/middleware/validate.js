const { AppError } = require('../utils/errors');

/**
 * Validates req.body, req.query, or req.params using a Zod schema.
 * @param {import('zod').ZodSchema} schema
 * @param {'body'|'query'|'params'} [source='body']
 */
function validate(schema, source = 'body') {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      return next(
        new AppError(400, 'Validation failed', 'VALIDATION_ERROR', parsed.error.flatten())
      );
    }
    req[source] = parsed.data;
    return next();
  };
}

module.exports = { validate };
