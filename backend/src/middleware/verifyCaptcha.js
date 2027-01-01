const TURNSTILE_VERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 5000;

function parseAllowedHostnames() {
  return (process.env.TURNSTILE_ALLOWED_HOSTNAMES || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Strips any fallback captchaToken field from JSON body so strict Zod schemas
 * do not fail with unrecognized_keys.
 */
function extractAndStripCaptchaToken(req) {
  const headerToken = req.get('X-Captcha-Token');
  let bodyToken = '';

  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    if (typeof req.body.captchaToken === 'string') {
      bodyToken = req.body.captchaToken;
    }
    if ('captchaToken' in req.body) {
      delete req.body.captchaToken;
    }
  }

  const raw = typeof headerToken === 'string' && headerToken.trim()
    ? headerToken
    : bodyToken;
  return raw.trim();
}

function failClosed(res, status, code, message) {
  return res.status(status).json({
    error: {
      code,
      message,
    },
  });
}

/**
 * Express middleware enforcing Cloudflare Turnstile verification server-side.
 * Always fails closed outside explicit NODE_ENV=test runs (unless
 * TURNSTILE_ENFORCE_IN_TEST=true). Never logs tokens or secrets.
 */
function verifyCaptcha(expectedAction) {
  if (!expectedAction || typeof expectedAction !== 'string') {
    throw new Error('verifyCaptcha(expectedAction) requires a non-empty action string');
  }

  return async (req, res, next) => {
    const token = extractAndStripCaptchaToken(req);

    if (
      process.env.NODE_ENV === 'test' &&
      process.env.TURNSTILE_ENFORCE_IN_TEST !== 'true'
    ) {
      return next();
    }

    const secretKey = (process.env.TURNSTILE_SECRET_KEY || '').trim();
    const allowedHostnames = parseAllowedHostnames();

    // Missing server secret or hostname allowlist must ALWAYS fail closed
    if (!secretKey || allowedHostnames.length === 0) {
      return failClosed(
        res,
        503,
        'CAPTCHA_NOT_CONFIGURED',
        'CAPTCHA verification service is unavailable.'
      );
    }

    if (!token) {
      return failClosed(
        res,
        403,
        'CAPTCHA_REQUIRED',
        'CAPTCHA verification is required. Please complete the challenge and try again.'
      );
    }

    try {
      const form = new URLSearchParams();
      form.set('secret', secretKey);
      form.set('response', token);
      if (req.ip) {
        form.set('remoteip', req.ip);
      }

      const upstreamRes = await fetch(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      });

      if (!upstreamRes.ok) {
        return failClosed(
          res,
          503,
          'CAPTCHA_UNAVAILABLE',
          'Unable to reach CAPTCHA verification service. Please retry.'
        );
      }

      const data = await upstreamRes.json();
      if (!data || data.success !== true) {
        return failClosed(
          res,
          403,
          'CAPTCHA_FAILED',
          'CAPTCHA verification failed. Please complete the challenge again.'
        );
      }

      if (data.action !== expectedAction) {
        return failClosed(
          res,
          403,
          'CAPTCHA_ACTION_MISMATCH',
          'CAPTCHA challenge did not match this action. Please retry.'
        );
      }

      const verifiedHostname =
        typeof data.hostname === 'string' ? data.hostname.trim().toLowerCase() : '';
      if (!verifiedHostname || !allowedHostnames.includes(verifiedHostname)) {
        return failClosed(
          res,
          403,
          'CAPTCHA_HOSTNAME_INVALID',
          'CAPTCHA verification origin is not authorized. Please retry from the official app.'
        );
      }

      return next();
    } catch (err) {
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        return failClosed(
          res,
          503,
          'CAPTCHA_TIMEOUT',
          'CAPTCHA verification timed out. Please retry.'
        );
      }
      return failClosed(
        res,
        503,
        'CAPTCHA_UNAVAILABLE',
        'Unable to verify CAPTCHA right now. Please try again.'
      );
    }
  };
}

module.exports = {
  verifyCaptcha,
  TURNSTILE_VERIFY_URL,
};
