import { defineConfig, devices } from '@playwright/test';

const BACKEND_TEST_ENV: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  ),
  NODE_ENV: process.env.NODE_ENV || 'test',
  PORT: '4000',
  DATABASE_URL: process.env.DATABASE_URL ?? '',
  ALLOWED_ORIGINS: 'http://127.0.0.1:4173',
  PRODUCT_SESSION_SECRET:
    process.env.PRODUCT_SESSION_SECRET || 'core15-pg16-product-session-secret-0123456789abcdef',
  SESSION_SECRET:
    process.env.SESSION_SECRET || 'core15-pg16-server-session-secret-0123456789abcdef',
  QR_SIGNING_SECRET:
    process.env.QR_SIGNING_SECRET || 'core15-pg16-qr-signing-secret-0123456789abcdef01',
  ADMIN_MFA_ENC_KEY:
    process.env.ADMIN_MFA_ENC_KEY || 'core15-pg16-admin-mfa-enc-key-0123456789abcdef012',
};

export default defineConfig({
  testDir: './e2e',
  testMatch: /verify-core15\.pg16\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report-core15' }],
  ],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: [
    {
      command: 'npx tsx server/index.ts',
      url: 'http://127.0.0.1:4000/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
      env: BACKEND_TEST_ENV,
    },
    {
      command: 'npx vite preview --config vite.core15-preview.config.ts --host 127.0.0.1 --port 4173 --strictPort',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
