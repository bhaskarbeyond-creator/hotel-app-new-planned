import { randomBytes,randomUUID } from 'node:crypto';
import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:4173';
const secret = () => randomBytes(32).toString('hex');
const executablePath = process.env.GM25_CHROMIUM_PATH;
process.env.WAVE_C_TEST_PUBLIC_TENANT ??= randomUUID();
export default defineConfig({
  testDir: './e2e',
  testMatch: /(?:gm25|waveC|waveCE2e)\.pg16\.spec\.ts/,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  timeout: 60_000,
  reporter: 'list',
  use: {
    baseURL: origin,
    browserName: 'chromium',
    launchOptions: executablePath ? { executablePath } : {},
    viewport: { width: 375, height: 812 },
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  webServer: [
    {
      command: 'node --import tsx server/index.ts',
      url: 'http://127.0.0.1:4000/api/health',
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'test',
        GM25_TENANT_ID: process.env.WAVE_C_TEST_PUBLIC_TENANT,
        PORT: '4000',
        DATABASE_URL: process.env.DATABASE_URL ?? '',
        ALLOWED_ORIGINS: origin,
        PRODUCT_SESSION_SECRET: secret(),
        SESSION_SECRET: secret(),
        QR_SIGNING_SECRET: secret(),
        ADMIN_MFA_ENC_KEY: secret(),
      },
      timeout: 60_000,
    },
    {
      command: 'node node_modules/vite/bin/vite.js preview --config vite.core15-preview.config.ts --host 127.0.0.1 --port 4173 --strictPort',
      url: origin,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
