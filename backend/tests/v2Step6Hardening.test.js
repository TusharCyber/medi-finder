const path = require('path');
const { execFileSync } = require('child_process');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db/pool');
const { loadEnvConfig } = require('../src/config/env');
const { S3EncryptedStorageAdapter } = require('../src/services/storage');
const { scrubSensitiveText, redact } = require('../src/utils/securityLogger');
const { seedDatabase } = require('../src/db/seed');

beforeAll(async () => {
  await seedDatabase({ silent: true });
});

describe('Step 6B & 6C Production Hardening Suite', () => {
  test('GET /health/ready reports PG status, ai_queue metrics, and worker status', async () => {
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.postgres).toBe('ok');
    expect(typeof res.body.ai_queue.depth).toBe('number');
    expect(typeof res.body.ai_queue.failed_timeout_last_1h).toBe('number');
    expect(typeof res.body.ai_queue.alert).toBe('boolean');
    expect(res.body.worker).toBeDefined();
    expect(typeof res.body.worker.enabled).toBe('boolean');
  });

  test('POST /api/v1/auth/patient/logout revokes BOTH v2_patient_token and v1 token via token_version', async () => {
    const loginRes = await request(app).post('/api/auth/login').send({
      identifier: 'patient@medifind.local',
      password: 'Password123!',
    });
    expect(loginRes.status).toBe(200);
    const v1Token = loginRes.body.token;
    const v2Token = loginRes.body.v2_patient_token;
    expect(v1Token).toBeTruthy();
    expect(v2Token).toBeTruthy();

    // Confirm both tokens currently succeed before logout
    const preV2 = await request(app)
      .get('/api/v1/patient/consents')
      .set('Authorization', `Bearer ${v2Token}`);
    expect(preV2.status).toBe(200);

    const preV1 = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${v1Token}`);
    expect(preV1.status).toBe(200);

    // Server-side logout bumps users.token_version
    const logoutRes = await request(app)
      .post('/api/v1/auth/patient/logout')
      .set('Authorization', `Bearer ${v2Token}`);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.logged_out).toBe(true);

    // Captured V2 token immediately rejected with 401 TOKEN_REVOKED
    const postV2 = await request(app)
      .get('/api/v1/patient/consents')
      .set('Authorization', `Bearer ${v2Token}`);
    expect(postV2.status).toBe(401);
    expect(postV2.body.error.code).toBe('TOKEN_REVOKED');

    // Captured V1 token ALSO immediately rejected with 401 TOKEN_REVOKED
    const postV1 = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${v1Token}`);
    expect(postV1.status).toBe(401);
    expect(postV1.body.error.code).toBe('TOKEN_REVOKED');
  });

  test('S3EncryptedStorageAdapter validates config fail-fast and performs app-layer AES-256-GCM encryption', async () => {
    const unconfigured = new S3EncryptedStorageAdapter({
      bucket: '',
      region: '',
      accessKeyId: '',
      secretAccessKey: '',
    });
    expect(() => unconfigured.validateConfig()).toThrow(/missing: S3_BUCKET/);

    // Production env validation fails fast when STORAGE_DRIVER=s3 lacks bucket/region/keys
    const prevEnv = { ...process.env };
    try {
      process.env.NODE_ENV = 'production';
      process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/db';
      process.env.JWT_SECRET = 'prod_secret_1_abcdefghijklmnopqrstuvwxyz_32chars';
      process.env.JWT_SECRET_PATIENT = 'prod_secret_2_abcdefghijklmnopqrstuvwxyz_32chars';
      process.env.JWT_SECRET_DOCTOR = 'prod_secret_3_abcdefghijklmnopqrstuvwxyz_32chars';
      process.env.JWT_SECRET_ADMIN = 'prod_secret_4_abcdefghijklmnopqrstuvwxyz_32chars';
      process.env.DATA_ENCRYPTION_KEY = 'prod_enc_key_abcdefghijklmnopqrstuvwxyz_32chars';
      process.env.RX_SIGNING_SECRET = 'prod_rx_sig_abcdefghijklmnopqrstuvwxyz_32chars';
      process.env.CORS_ORIGIN = 'https://medifind-remind.vercel.app';
      process.env.AI_VERIFIER_PROVIDER = 'gemini';
      process.env.GEMINI_API_KEY = 'dummy-non-empty-key-for-env-check';
      process.env.STORAGE_DRIVER = 's3';
      delete process.env.S3_BUCKET;

      expect(() => loadEnvConfig()).toThrow(/STORAGE_DRIVER=s3 in production requires/);
    } finally {
      process.env = prevEnv;
    }

    // Mocked S3 round-trip verifies ciphertext uploaded in memory & signed URLs verify cleanly
    const objectStore = new Map();
    const fakeClient = {
      async send(cmd) {
        if (cmd.type === 'PUT') {
          objectStore.set(cmd.input.Key, cmd.input.Body);
          return {};
        }
        if (cmd.type === 'GET') {
          const body = objectStore.get(cmd.input.Key);
          return {
            Body: {
              async transformToByteArray() {
                return Uint8Array.from(body);
              },
            },
          };
        }
        if (cmd.type === 'DELETE') {
          objectStore.delete(cmd.input.Key);
          return {};
        }
        throw new Error(`Unknown command: ${cmd.type}`);
      },
    };
    const fakeCommands = {
      PutObjectCommand: class {
        constructor(input) {
          this.type = 'PUT';
          this.input = input;
        }
      },
      GetObjectCommand: class {
        constructor(input) {
          this.type = 'GET';
          this.input = input;
        }
      },
      DeleteObjectCommand: class {
        constructor(input) {
          this.type = 'DELETE';
          this.input = input;
        }
      },
    };

    const s3 = new S3EncryptedStorageAdapter({
      bucket: 'medifind-prod-vault',
      region: 'ap-south-1',
      accessKeyId: 'test-key-id',
      secretAccessKey: 'test-secret-key',
      client: fakeClient,
      commands: fakeCommands,
    });

    const plainBuf = Buffer.from('SENSITIVE_RX_PDF_PAYLOAD', 'utf8');
    const meta = await s3.put({
      objectKey: 'rx/test-rx-001',
      buffer: plainBuf,
      mimeType: 'application/pdf',
      fileName: 'rx_001.pdf',
    });

    const rawCiphertext = objectStore.get(meta.s3Key);
    expect(Buffer.isBuffer(rawCiphertext)).toBe(true);
    expect(rawCiphertext.toString('utf8')).not.toContain('SENSITIVE_RX_PDF_PAYLOAD');

    const decrypted = await s3.getBuffer('rx/test-rx-001');
    expect(decrypted.toString('utf8')).toBe('SENSITIVE_RX_PDF_PAYLOAD');

    const signed = s3.getSignedDownloadUrl({
      objectKey: 'rx/test-rx-001',
      actorUserId: 1,
      actorRole: 'PATIENT',
      fileName: 'rx_001.pdf',
      mimeType: 'application/pdf',
    });
    const verified = s3.verifySignedDownloadToken(signed.token);
    expect(verified.k).toBe('rx/test-rx-001');
  });

  test('securityLogger redacts API keys, JWTs, raw QR tokens, and patient PHI', () => {
    const cleaned = scrubSensitiveText(
      'GET /rx/claim/OpaqueToken123456 with Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig key AIzaSyFakeKey123456789012345'
    );
    expect(cleaned).not.toContain('OpaqueToken123456');
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(cleaned).not.toContain('AIzaSyFakeKey');

    const redacted = redact({
      patient_name: 'Aarav Mehta',
      qr_token: 'secret-qr-123',
      safe_code: 'OK',
    });
    expect(redacted.patient_name).toBe('[REDACTED]');
    expect(redacted.qr_token).toBe('[REDACTED]');
    expect(redacted.safe_code).toBe('OK');
  });

  test('seedDatabase refuses to execute when NODE_ENV=production', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      await expect(seedDatabase({ reset: false })).rejects.toThrow(
        /REFUSING to run demo\/dev seedDatabase/
      );
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  test('geminiLiveSmokeTest refuses execution without CONFIRM_PAID_TIER_GEMINI=true', () => {
    const scriptPath = path.resolve(__dirname, '../scripts/geminiLiveSmokeTest.js');
    let exitStatus = 0;
    let stderrText = '';
    try {
      execFileSync('node', [scriptPath], {
        env: { ...process.env, CONFIRM_PAID_TIER_GEMINI: 'false', GEMINI_API_KEY: '' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      exitStatus = err.status || 1;
      stderrText = err.stderr ? err.stderr.toString('utf8') : '';
    }
    expect(exitStatus).toBe(1);
    expect(stderrText).toContain('CONFIRM_PAID_TIER_GEMINI=true');
  });
});

afterAll(async () => {
  await pool.end();
});
