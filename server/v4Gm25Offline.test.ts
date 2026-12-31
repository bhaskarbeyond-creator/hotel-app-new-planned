import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BuyerGateCheckoutsPanel,
  WorkerScanOfflineQueuePanel,
  WorkerScanReceiptsPanel,
  WorkerScanFallbackPanel,
  WorkerScanHistoryPanel,
  OfflineStateNotice,
  classifyOfflineErrorKind,
  classifyOfflineQueueItem,
  containsForbiddenPiiOrGps,
  formatServerTimestampOrUnavailable,
  GM25_OFFLINE_DESTINATIONS,
  QR_TOKEN_MAX_AGE_MINUTES,
  QR_TOKEN_MAX_AGE_MS,
} from '../src/components/gm25/offline/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OFFLINE_DIR = path.join(ROOT, 'src', 'components', 'gm25', 'offline');

const EXPECTED_FILES = [
  'offlineTypes.ts',
  'OfflineStateNotice.tsx',
  'BuyerGateCheckoutsPanel.tsx',
  'WorkerScanOfflineQueuePanel.tsx',
  'WorkerScanReceiptsPanel.tsx',
  'WorkerScanFallbackPanel.tsx',
  'WorkerScanHistoryPanel.tsx',
  'index.ts',
];

const PANEL_FILES = [
  {
    file: 'BuyerGateCheckoutsPanel.tsx',
    destinationKey: 'buyerCheckouts',
    destinationId: 'buyer.gate.checkouts',
    testId: 'buyer-gate-checkouts-panel',
  },
  {
    file: 'WorkerScanOfflineQueuePanel.tsx',
    destinationKey: 'workerOfflineQueue',
    destinationId: 'worker.scan.offline-queue',
    testId: 'worker-scan-offline-queue-panel',
  },
  {
    file: 'WorkerScanReceiptsPanel.tsx',
    destinationKey: 'workerReceipts',
    destinationId: 'worker.scan.receipts',
    testId: 'worker-scan-receipts-panel',
  },
  {
    file: 'WorkerScanFallbackPanel.tsx',
    destinationKey: 'workerFallback',
    destinationId: 'worker.scan.fallback',
    testId: 'worker-scan-fallback-panel',
  },
  {
    file: 'WorkerScanHistoryPanel.tsx',
    destinationKey: 'workerHistory',
    destinationId: 'worker.scan.history',
    testId: 'worker-scan-history-panel',
  },
] as const;

test('PACK-W114: barrel exports all 5 GM25 offline panels, OfflineStateNotice, and guards', () => {
  assert.equal(typeof BuyerGateCheckoutsPanel, 'function');
  assert.equal(typeof WorkerScanOfflineQueuePanel, 'function');
  assert.equal(typeof WorkerScanReceiptsPanel, 'function');
  assert.equal(typeof WorkerScanFallbackPanel, 'function');
  assert.equal(typeof WorkerScanHistoryPanel, 'function');
  assert.equal(typeof OfflineStateNotice, 'function');
  assert.equal(typeof classifyOfflineQueueItem, 'function');
  assert.equal(typeof containsForbiddenPiiOrGps, 'function');
  assert.equal(typeof formatServerTimestampOrUnavailable, 'function');
  assert.equal(typeof classifyOfflineErrorKind, 'function');

  assert.equal(QR_TOKEN_MAX_AGE_MINUTES, 15);
  assert.equal(QR_TOKEN_MAX_AGE_MS, 15 * 60 * 1000);
  assert.deepEqual(GM25_OFFLINE_DESTINATIONS, {
    buyerCheckouts: 'buyer.gate.checkouts',
    workerOfflineQueue: 'worker.scan.offline-queue',
    workerReceipts: 'worker.scan.receipts',
    workerFallback: 'worker.scan.fallback',
    workerHistory: 'worker.scan.history',
  });
});

test('PACK-W114: strict Light Mode, zero mock arrays, zero unsafe sinks, zero PII/GPS fields across all offline files', () => {
  const bannedSinks = [
    `${'dangerously'}${'SetInnerHTML'}`,
    `${'inner'}${'HTML'}`,
    `${'outer'}${'HTML'}`,
    `${'insert'}${'AdjacentHTML'}`,
    `${'document'}.${'write'}`,
    `${'ev'}${'al'}(`,
  ];
  const bannedBlueprintTokens = [
    `${'engineering'}/${'blueprints'}`,
    `${'pending'}${'Blueprints'}`,
    `${'PENDING_'}${'BLUEPRINTS'}`,
  ];

  for (const fileName of EXPECTED_FILES) {
    const filePath = path.join(OFFLINE_DIR, fileName);
    assert.equal(fs.existsSync(filePath), true, `Missing expected file: ${fileName}`);
    const src = fs.readFileSync(filePath, 'utf8');

    // 0 dark mode & raw hex/banned Tailwind utility classes
    assert.equal(/\bdark:/.test(src), false, `${fileName} must not contain dark:* utilities`);
    assert.equal(/#[0-9A-Fa-f]{6}\b/.test(src), false, `${fileName} must not contain raw 6-digit hex colors`);
    assert.equal(
      /\b(?:bg-white|text-white|text-slate-\d+|text-gray-\d+|bg-slate-\d+|bg-gray-\d+)\b/.test(src),
      false,
      `${fileName} must use --ao-* tokens rather than white/slate/gray utilities`
    );

    // 0 sub-44px height tokens
    assert.equal(
      /\bmin-h-\[(?:32|36|40)px\]/.test(src),
      false,
      `${fileName} must honor >=44px (min-h-11) touch targets`
    );

    // 0 browser storage or unsafe popup APIs
    assert.equal(
      /\b(?:localStorage|sessionStorage)\b/.test(src),
      false,
      `${fileName} must not access browser web storage directly`
    );
    assert.equal(
      /window\.(?:alert|confirm|open)\b/.test(src),
      false,
      `${fileName} must not invoke window.alert/confirm/open`
    );

    // 0 dangerous DOM/eval sinks or blueprint leaks
    for (const sink of bannedSinks) {
      assert.equal(src.includes(sink), false, `${fileName} contains forbidden sink: ${sink}`);
    }
    for (const token of bannedBlueprintTokens) {
      assert.equal(src.includes(token), false, `${fileName} leaked blueprint token: ${token}`);
    }

    // 0 client clock timestamp fabrication (`new Date().toISOString()` / `Date.now()`)
    assert.equal(
      /new\s+Date\s*\(\s*\)\s*\.toISOString/.test(src),
      false,
      `${fileName} must never fabricate timestamps from client clock`
    );
    assert.equal(
      /\bDate\.now\s*\(/.test(src),
      false,
      `${fileName} must not call Date.now() to forge receipt timestamps`
    );

    // 0 raw GPS or PII field bindings
    assert.equal(
      /\b(?:latitude|longitude|latLng|rawGps|aadhaarNumber|panNumber|phoneNumber)\s*[?:=]/.test(src),
      false,
      `${fileName} must use coarse zoneCode only with zero raw GPS/PII fields`
    );
  }
});

test('PACK-W114: every panel uses WCAG 2.1 AA landmarks, explicit OfflineStateNotice, zero mock arrays, and min-h-11 controls', () => {
  for (const spec of PANEL_FILES) {
    const src = fs.readFileSync(path.join(OFFLINE_DIR, spec.file), 'utf8');

    assert.equal(
      src.includes(`<section`),
      true,
      `${spec.file} must render a semantic <section> landmark`
    );
    assert.equal(
      src.includes('aria-labelledby={titleId}'),
      true,
      `${spec.file} must associate <section> with heading via aria-labelledby`
    );
    assert.equal(
      src.includes(`data-testid="${spec.testId}"`),
      true,
      `${spec.file} must expose data-testid="${spec.testId}"`
    );
    assert.equal(
      src.includes(`GM25_OFFLINE_DESTINATIONS.${spec.destinationKey}`),
      true,
      `${spec.file} must bind destination ${spec.destinationId}`
    );
    assert.equal(
      src.includes('<OfflineStateNotice'),
      true,
      `${spec.file} must render explicit 401/503/offline state handling`
    );
    // Button primitive handles min-h-11; raw tab <button> elements must also carry min-h-11
    if (src.includes('role="tab"')) {
      assert.equal(src.includes('min-h-11'), true, `${spec.file} role="tab" buttons must use min-h-11`);
    }
    // Zero mock array constants (e.g. `const MOCK_` / `const SAMPLE_`)
    assert.equal(
      /\b(?:MOCK|SAMPLE|FAKE|DUMMY)_[A-Z0-9_]+\b/.test(src),
      false,
      `${spec.file} must contain zero hardcoded mock arrays`
    );
    assert.equal(
      src.includes('= []'),
      true,
      `${spec.file} array props should default cleanly to empty array = []`
    );
  }
});

test('PACK-W114: classifyOfflineQueueItem enforces strict 15-min QR expiry and never fakes SYNCED', () => {
  const baseMs = Date.parse('2026-04-12T10:00:00.000Z');
  const tenMinLaterMs = baseMs + 10 * 60 * 1000;
  const sixteenMinLaterMs = baseMs + 16 * 60 * 1000;
  const expiresAtIso = new Date(baseMs + 15 * 60 * 1000).toISOString();
  const capturedAtIso = new Date(baseMs).toISOString();

  // 1. Within 15m, no server receipt -> QUEUED_RETRYABLE (never SYNCED!)
  const retryable = classifyOfflineQueueItem(
    {
      capturedAt: capturedAtIso,
      qrExpiresAt: expiresAtIso,
      serverReceiptId: null,
      serverVerifiedAt: null,
    },
    tenMinLaterMs
  );
  assert.equal(retryable.state, 'QUEUED_RETRYABLE');
  assert.equal(retryable.canRetryQrSync, true);
  assert.equal(retryable.requiresSupervisorFallback, false);
  assert.equal(retryable.ageMinutes, 10);

  // 2. >15m basement outage -> EXPIRED_NEEDS_SUPERVISOR_FALLBACK, canRetryQrSync strictly false
  const over15m = classifyOfflineQueueItem(
    {
      capturedAt: capturedAtIso,
      qrExpiresAt: expiresAtIso,
      serverReceiptId: null,
      serverVerifiedAt: null,
    },
    sixteenMinLaterMs
  );
  assert.equal(over15m.state, 'EXPIRED_NEEDS_SUPERVISOR_FALLBACK');
  assert.equal(over15m.canRetryQrSync, false);
  assert.equal(over15m.requiresSupervisorFallback, true);
  assert.equal(over15m.ageMinutes, 16);

  // 3. Explicit qrExpired flag forces supervisor fallback even without clock reference
  const flaggedExpired = classifyOfflineQueueItem(
    {
      capturedAt: capturedAtIso,
      qrExpiresAt: expiresAtIso,
      serverReceiptId: null,
      serverVerifiedAt: null,
      qrExpired: true,
    },
    tenMinLaterMs
  );
  assert.equal(flaggedExpired.state, 'EXPIRED_NEEDS_SUPERVISOR_FALLBACK');
  assert.equal(flaggedExpired.canRetryQrSync, false);
  assert.equal(flaggedExpired.requiresSupervisorFallback, true);

  // 4. Adversarial: serverReceiptId present WITHOUT serverVerifiedAt must NEVER classify as SYNCED
  const halfReceipt = classifyOfflineQueueItem(
    {
      capturedAt: capturedAtIso,
      qrExpiresAt: expiresAtIso,
      serverReceiptId: 'RCPT-901',
      serverVerifiedAt: null,
    },
    tenMinLaterMs
  );
  assert.notEqual(halfReceipt.state, 'SYNCED');
  assert.equal(halfReceipt.state, 'QUEUED_RETRYABLE');

  // 5. Full server receipt + verified timestamp -> SYNCED
  const verified = classifyOfflineQueueItem(
    {
      capturedAt: capturedAtIso,
      qrExpiresAt: expiresAtIso,
      serverReceiptId: 'RCPT-901',
      serverVerifiedAt: '2026-04-12T10:03:00.000Z',
    },
    tenMinLaterMs
  );
  assert.equal(verified.state, 'SYNCED');
  assert.equal(verified.canRetryQrSync, false);
  assert.equal(verified.requiresSupervisorFallback, false);
});

test('PACK-W114: containsForbiddenPiiOrGps rejects raw PII & GPS coordinates while allowing coarse zone notes', () => {
  // Positive: valid coarse zone notes pass
  assert.equal(containsForbiddenPiiOrGps('Basement Service Dock B2 steward desk check-in'), false);
  assert.equal(containsForbiddenPiiOrGps('ZONE_HALL_A2 held 20m for banquet teardown'), false);

  // Adversarial negative: raw phone, Aadhaar, PAN, email, OTP, decimal GPS, control chars blocked
  assert.equal(containsForbiddenPiiOrGps('Call worker at 9876543210'), true);
  assert.equal(containsForbiddenPiiOrGps('Contact +91 9876543210 at gate'), true);
  assert.equal(containsForbiddenPiiOrGps('Aadhaar 4123 5678 9012 verified'), true);
  assert.equal(containsForbiddenPiiOrGps('ID 412356789012'), true);
  assert.equal(containsForbiddenPiiOrGps('PAN ABCDE1234F on badge'), true);
  assert.equal(containsForbiddenPiiOrGps('Send receipt to steward@hotel.example'), true);
  assert.equal(containsForbiddenPiiOrGps('OTP: 482910'), true);
  assert.equal(containsForbiddenPiiOrGps('Coords 19.0760, 72.8777'), true);
  assert.equal(containsForbiddenPiiOrGps('lat: 12.9716 Basement'), true);
  assert.equal(containsForbiddenPiiOrGps('Alert\u0007control'), true);
});

test('PACK-W114: formatServerTimestampOrUnavailable and classifyOfflineErrorKind handle missing & error states honestly', () => {
  // Missing / malformed timestamps never synthesize client clock values
  assert.equal(formatServerTimestampOrUnavailable(null), 'Pending server timestamp');
  assert.equal(formatServerTimestampOrUnavailable(undefined, 'Unavailable'), 'Unavailable');
  assert.equal(formatServerTimestampOrUnavailable('', 'Unavailable'), 'Unavailable');
  assert.equal(formatServerTimestampOrUnavailable('not-an-iso', 'Unavailable'), 'Unavailable');

  const formatted = formatServerTimestampOrUnavailable('2026-04-12T04:30:00.000Z');
  assert.equal(formatted.endsWith('IST'), true);
  assert.equal(formatted.includes('10:00'), true);

  // Banner priority: 401 -> UNAUTHENTICATED, 503 -> SERVICE_UNAVAILABLE, OFFLINE -> OFFLINE
  assert.equal(
    classifyOfflineErrorKind({ status: 401, code: 'UNAUTHENTICATED', message: 'Expired' }, 'ONLINE'),
    'UNAUTHENTICATED'
  );
  assert.equal(
    classifyOfflineErrorKind({ status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Down' }, 'ONLINE'),
    'SERVICE_UNAVAILABLE'
  );
  assert.equal(classifyOfflineErrorKind(null, 'OFFLINE'), 'OFFLINE');
  assert.equal(classifyOfflineErrorKind(null, 'ONLINE'), 'NONE');
});
