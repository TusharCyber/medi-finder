import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3000',
    ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}),
    headless: true,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command:
        `ENABLE_DOCTOR_PORTAL=${process.env.ENABLE_DOCTOR_PORTAL || 'false'} AI_VERIFIER_PROVIDER=deterministic ENABLE_VERIFICATION_WORKER=${process.env.ENABLE_DOCTOR_PORTAL || 'false'} PORT=5001 CORS_ORIGIN=http://127.0.0.1:3000,http://localhost:3000 node src/server.js`,
      cwd: '../backend',
      url: 'http://127.0.0.1:5001/api/health',
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command:
        `ENABLE_DOCTOR_PORTAL=${process.env.ENABLE_DOCTOR_PORTAL || 'false'} NEXT_PUBLIC_ENABLE_DOCTOR_PORTAL=${process.env.NEXT_PUBLIC_ENABLE_DOCTOR_PORTAL || process.env.ENABLE_DOCTOR_PORTAL || 'false'} API_INTERNAL_URL=http://127.0.0.1:5001 NEXT_PUBLIC_API_URL=http://127.0.0.1:5001 ./node_modules/.bin/next start -p 3000 -H 127.0.0.1`,
      cwd: '../web',
      url: 'http://127.0.0.1:3000/privacy',
      reuseExistingServer: false,
      timeout: 45_000,
    },
  ],
});
