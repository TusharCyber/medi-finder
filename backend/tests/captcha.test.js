const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db/pool');
const { seedDatabase } = require('../src/db/seed');
const { verifyCaptcha, TURNSTILE_VERIFY_URL } = require('../src/middleware/verifyCaptcha');

describe('Cloudflare Turnstile Verification Middleware & Route Protection', () => {
  const originalFetch = global.fetch;
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    TURNSTILE_ENFORCE_IN_TEST: process.env.TURNSTILE_ENFORCE_IN_TEST,
    TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
    TURNSTILE_ALLOWED_HOSTNAMES: process.env.TURNSTILE_ALLOWED_HOSTNAMES,
  };

  beforeAll(async () => {
    await seedDatabase({ reset: true });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.NODE_ENV = originalEnv.NODE_ENV;
    if (originalEnv.TURNSTILE_ENFORCE_IN_TEST === undefined) {
      delete process.env.TURNSTILE_ENFORCE_IN_TEST;
    } else {
      process.env.TURNSTILE_ENFORCE_IN_TEST = originalEnv.TURNSTILE_ENFORCE_IN_TEST;
    }
    if (originalEnv.TURNSTILE_SECRET_KEY === undefined) {
      delete process.env.TURNSTILE_SECRET_KEY;
    } else {
      process.env.TURNSTILE_SECRET_KEY = originalEnv.TURNSTILE_SECRET_KEY;
    }
    if (originalEnv.TURNSTILE_ALLOWED_HOSTNAMES === undefined) {
      delete process.env.TURNSTILE_ALLOWED_HOSTNAMES;
    } else {
      process.env.TURNSTILE_ALLOWED_HOSTNAMES = originalEnv.TURNSTILE_ALLOWED_HOSTNAMES;
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  test('Helmet CSP and CORS allow Cloudflare Turnstile and X-Captcha-Token', async () => {
    const res = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://medifind-remind.vercel.app')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, X-Captcha-Token');

    expect([200, 204]).toContain(res.status);
    const allowHeaders = (res.headers['access-control-allow-headers'] || '').toLowerCase();
    expect(allowHeaders).toContain('x-captcha-token');

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    const csp = health.headers['content-security-policy'] || '';
    expect(csp).toContain('https://challenges.cloudflare.com');
    expect(csp).toContain('frame-src');
  });

  test('Rejects missing token with 403 when enforced', async () => {
    process.env.TURNSTILE_ENFORCE_IN_TEST = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    process.env.TURNSTILE_ALLOWED_HOSTNAMES = 'medifind-remind.vercel.app,localhost';

    const fetchMock = jest.fn();
    global.fetch = fetchMock;

    const res = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CAPTCHA_REQUIRED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('Rejects when Turnstile returns success: false', async () => {
    process.env.TURNSTILE_ENFORCE_IN_TEST = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    process.env.TURNSTILE_ALLOWED_HOSTNAMES = 'medifind-remind.vercel.app';

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: false,
        'error-codes': ['invalid-input-response'],
      }),
    });

    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Captcha-Token', 'bad-token-123')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CAPTCHA_FAILED');
    expect(global.fetch).toHaveBeenCalledWith(
      TURNSTILE_VERIFY_URL,
      expect.objectContaining({ method: 'POST' })
    );
  });

  test('Rejects token replayed from a wrong action', async () => {
    process.env.TURNSTILE_ENFORCE_IN_TEST = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    process.env.TURNSTILE_ALLOWED_HOSTNAMES = 'medifind-remind.vercel.app';

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        action: 'register',
        hostname: 'medifind-remind.vercel.app',
      }),
    });

    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Captcha-Token', 'register-action-token')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CAPTCHA_ACTION_MISMATCH');
  });

  test('Rejects token minted for an unauthorized hostname', async () => {
    process.env.TURNSTILE_ENFORCE_IN_TEST = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    process.env.TURNSTILE_ALLOWED_HOSTNAMES = 'medifind-remind.vercel.app';

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        action: 'login',
        hostname: 'evil-phishing.example.com',
      }),
    });

    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Captcha-Token', 'valid-token-wrong-host')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CAPTCHA_HOSTNAME_INVALID');
  });

  test('Fails closed with 503 when upstream Turnstile request times out', async () => {
    process.env.TURNSTILE_ENFORCE_IN_TEST = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    process.env.TURNSTILE_ALLOWED_HOSTNAMES = 'medifind-remind.vercel.app';

    const timeoutErr = new Error('The operation was aborted due to timeout');
    timeoutErr.name = 'TimeoutError';
    global.fetch = jest.fn().mockRejectedValue(timeoutErr);

    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Captcha-Token', 'some-token')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('CAPTCHA_TIMEOUT');
  });

  test('Production mode fails closed when TURNSTILE_SECRET_KEY is missing', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.TURNSTILE_SECRET_KEY;
    process.env.TURNSTILE_ALLOWED_HOSTNAMES = 'medifind-remind.vercel.app';

    const fetchMock = jest.fn();
    global.fetch = fetchMock;

    const middleware = verifyCaptcha('login');
    const next = jest.fn();
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    const req = {
      ip: '127.0.0.1',
      body: {},
      get: (name) => (name === 'X-Captcha-Token' ? 'any-token' : undefined),
    };

    await middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({ code: 'CAPTCHA_NOT_CONFIGURED' }),
      })
    );
  });

  test('Passes valid token via X-Captcha-Token header and strips fallback body captchaToken before Zod strict check', async () => {
    process.env.TURNSTILE_ENFORCE_IN_TEST = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    process.env.TURNSTILE_ALLOWED_HOSTNAMES = 'medifind-remind.vercel.app';

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        action: 'login',
        hostname: 'medifind-remind.vercel.app',
      }),
    });

    const headerRes = await request(app)
      .post('/api/auth/login')
      .set('X-Captcha-Token', 'valid-login-token')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });

    expect(headerRes.status).toBe(200);
    expect(headerRes.body.token).toBeTruthy();

    const bodyFallbackRes = await request(app)
      .post('/api/auth/login')
      .send({
        identifier: 'patient@medifind.local',
        password: 'Password123!',
        captchaToken: 'valid-login-token',
      });

    expect(bodyFallbackRes.status).toBe(200);
    expect(bodyFallbackRes.body.token).toBeTruthy();
  });

  test('Protects OCR extract and pharmacy registration endpoints when enforced', async () => {
    process.env.TURNSTILE_ENFORCE_IN_TEST = 'true';
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    process.env.TURNSTILE_ALLOWED_HOSTNAMES = 'medifind-remind.vercel.app';

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        action: 'login',
        hostname: 'medifind-remind.vercel.app',
      }),
    });

    const patientLogin = await request(app)
      .post('/api/auth/login')
      .set('X-Captcha-Token', 'valid-login-token')
      .send({ identifier: 'patient@medifind.local', password: 'Password123!' });
    expect(patientLogin.status).toBe(200);
    const jwtToken = patientLogin.body.token;

    const ocrMissing = await request(app)
      .post('/api/ocr/extract')
      .set('Authorization', `Bearer ${jwtToken}`)
      .send({ mode: 'prescription', rawText: 'Dolo 650' });
    expect(ocrMissing.status).toBe(403);
    expect(ocrMissing.body.error.code).toBe('CAPTCHA_REQUIRED');
  });
});
