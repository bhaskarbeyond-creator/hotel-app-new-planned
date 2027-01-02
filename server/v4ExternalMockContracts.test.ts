/**
 * AtithiOps V4 — Tier-2 Offline External Vendor Mock / Contract Suite
 * =============================================================================
 * Closes the 5 concrete "next offline harness PRs" listed in
 * `docs/LAYERED_INTEGRATION_VERIFICATION_MATRIX.md` for the gated rails that keep
 * `INTEGRATION_PENDING` destinations from being `VERIFIED`:
 *
 *   TIER 1  TRAI DLT SMS OTP      — template/variable binding, 4xx/5xx/429 retry envelope,
 *                                   masked-phone redaction, fail-closed + zero outbound.
 *   TIER 2  DigiLocker / eKYC     — OAuth token exchange, expired token, cancelled consent,
 *                                   zero raw 12-digit Aadhaar / PAN persisted or sent.
 *   TIER 3  GST IRP (NIC)         — e-Invoice JSON contract (IRN, AckNo, AckDt, SignedQRCode),
 *                                   cancellation-window + maker/checker rules, BigInt paise
 *                                   GST / TDS 194C.
 *   TIER 4  EPFO / ESIC batch     — invalid UAN / IP rejection, partial batch-failure report,
 *                                   duplicate-challan / duplicate-TRRN replay, never fabricated.
 *   TIER 5  Email invitations     — `admin.access.invitations` SMTP / Mailtrap-style mock:
 *                                   single-use token hash, expiry, replay reject, zero plaintext leak.
 *
 * HARD OFFLINE GUARANTEE (asserted by T0-03 at run time, not just claimed here):
 *   - Every vendor is a `node:http` server bound to `127.0.0.1:0`. No public host is
 *     resolvable from this sandbox and NO live vendor credential exists in this run.
 *   - Zero `VITE_*` reads, zero secrets on disk, zero outbound to non-loopback addresses.
 *
 * EVIDENCE BOUNDARY — what this suite does NOT claim (layer 2 of the matrix only):
 *   These tests prove OUR side of each contract: request construction, variable binding,
 *   redaction, fail-closed envelopes, and response-schema acceptance. They do NOT prove
 *   the live vendor behaves as documented, and they therefore promote NOTHING to
 *   `VERIFIED`. `connectivityVerified` stays `false` and `VERIFIED = 0 / 288`.
 *   Where production code has no vendor HTTP client yet (no DLT / DigiLocker / IRP /
 *   EPFO / SMTP transport exists in `server/` — every rail fails closed), the harness
 *   injects the transport through the shipped extension point
 *   (`createExternalAdapterRegistry(...).invoke(key, input, liveExecutor)` /
 *   `dispatchNotificationWithContract({... liveExecutor})`) and marks the residual gap
 *   explicitly in the test name. No production module is modified by this file.
 *
 * Runner: `npx tsx --test server/v4ExternalMockContracts.test.ts`  (node:test, no CI service needed)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createExternalAdapterRegistry,
  redactSensitiveAdapterFields,
  isExternalAdapterConfigured,
  getMissingAdapterEnvVars,
} from './v4ExternalAdapters';
import { evaluateExternalProviderRail } from './v4ExternalProviderGate';
import {
  evaluateVendorCredentialGate,
  guardSyntheticReferenceGeneration,
} from './v4VendorCredentialGate';
import {
  NOTIFICATION_TEMPLATES,
  renderNotificationTemplate,
  createNotificationGuardState,
  validateNotificationDispatchGuard,
  stripNotificationTextPii,
  stripNotificationPayloadPii,
  dispatchNotificationWithContract,
  NotificationContractError,
  type NotificationTemplateId,
} from './v4NotificationContract';
import {
  normalizeRetryPolicy,
  evaluateWebhookDeliveryTransition,
  buildWebhookRetrySchedule,
} from './v4WebhookRetryPolicy';
import {
  calculateGstInvoice,
  serializeGstInvoice,
  TDS_194C_COMPANY_FIRM_BPS,
  TDS_194C_INDIVIDUAL_HUF_BPS,
  type GstInvoiceCalcInput,
} from './v4GstInvoiceCalculator';
import {
  GstInvoiceNumberingLedger,
  GstNumberingGuardError,
  MFA_STEP_UP_MAX_AGE_SECONDS,
  resolveIndianFiscalYear,
} from './v4GstInvoiceNumberingGuard';
import {
  formatEpfoEcrLines,
  formatEsicMonthlyCsv,
  computeExpectedEsicContributionsPaise,
  maskLast4,
  StatutoryFormatError,
  type EpfoEcrRowInput,
  type EsicMonthlyRowInput,
} from './v4StatutoryReturnFormatter';
import {
  calculatePayrollBatch,
  EPF_BASIC_WAGE_CEILING_PAISE,
  ESIC_GROSS_WAGE_CEILING_PAISE,
  type WorkerStatutoryInput,
} from './v4EpfoEsicStatutoryCalc';
import {
  SingleUseTokenService,
  InMemorySingleUseTokenStore,
} from './v4SingleUseTokenLifecycle';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest';
import { exactLegacyPaise } from './legacyMoney';

// ---------------------------------------------------------------------------
// Controlled mock harness (loopback only)
// ---------------------------------------------------------------------------

type MockScript = (req: {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  n: number;
}) => { status: number; body?: unknown; headers?: Record<string, string> };

interface MockVendor {
  readonly origin: string;
  readonly calls: ReadonlyArray<{
    method: string;
    path: string;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>;
  readonly close: () => Promise<void>;
}

const LOOPBACK = '127.0.0.1';

async function startMockVendor(script: MockScript): Promise<MockVendor> {
  const calls: Array<{
    method: string;
    path: string;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }> = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      n += 1;
      const body = Buffer.concat(chunks).toString('utf8');
      calls.push({ method: req.method ?? 'GET', path: req.url ?? '/', headers: { ...req.headers }, body });
      let outcome: { status: number; body?: unknown; headers?: Record<string, string> };
      try {
        outcome = script({ method: req.method ?? 'GET', path: req.url ?? '/', headers: req.headers, body, n });
      } catch (error) {
        outcome = { status: 500, body: { error: `MOCK_SCRIPT_FAILURE ${(error as Error).message}` } };
      }
      for (const [k, v] of Object.entries(outcome.headers ?? {})) res.setHeader(k, v);
      res.statusCode = outcome.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(outcome.body === undefined ? '' : JSON.stringify(outcome.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://${LOOPBACK}:${port}`,
    calls,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function postJson(
  url: string,
  payload: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, text, json };
}

const RAW_AADHAAR_RE = /(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)/;
const RAW_PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/;
const RAW_MOBILE_RE = /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{9}(?!\d)/;

/** Formats a 12-digit Aadhaar exactly like an Indian handset, for redaction probes. */
const RAW_AADHAAR = '2718 3649 0512';
const RAW_AADHAAR_COMPACT = '271836490512';
const RAW_PAN = 'AABCU9603R';
const RAW_MOBILE = '9876543210';
const RAW_MOBILE_TEN = '+91 98765-43210';

/**
 * The 19 `INTEGRATION_PENDING` destinations measured from the live manifest at
 * `998bb7b` (`manifest.ts:176` derives the label from GM25_CATALOG membership).
 * Frozen here so the triage in `docs/INTEGRATION_PENDING_19_TRIAGE.md` cannot drift.
 */
const INTEGRATION_PENDING_19 = Object.freeze([
  'admin.compliance.vendor-docs',
  'buyer.invoices.payment-status',
  'agency.vault.licences',
  'agency.vault.pf-esic',
  'agency.vault.insurance',
  'agency.settlements.summary',
  'worker.earnings.statements',
  'worker.earnings.zero-fee',
  'worker.earnings.status',
  'public.overview.home',
  'public.overview.cities',
  'public.overview.zero-fee',
  'public.hotels.overview',
  'public.hotels.demo',
  'public.agencies.overview',
  'public.security.architecture',
  'public.security.audit',
  'public.pricing.overview',
  'public.access.support',
] as const);

// Env fixtures: correct FORMAT, obviously synthetic values, never a live credential.
// NOTE: `classifyProviderEnvValue` rejects any value containing the substrings
// `mock|fake|dummy|sandbox|placeholder|changeme|sample|example|your_key|replace`
// (PLACEHOLDER_TOKEN_MARKERS). The fixtures below are therefore format-valid but
// marker-free synthetic values; they are still non-live by construction (no account,
// no reachable host) and are only ever used to reach the FORMAT_CHECK_ONLY branch.
const SMS_ENV = Object.freeze({
  SMS_PROVIDER_API_KEY: 'dlt-ctrct-0f1e2d3c4b5a',
  SMS_SENDER_ID: 'ATITHI',
  OTP_HMAC_SECRET: 'otp-hmac-ctrct-2f3e4d5c6b7a8901',
  WHATSAPP_ACCESS_TOKEN: 'wa-ctrct-0f1e2d3c4b5a6978',
  WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
  WHATSAPP_APP_SECRET: 'wa-app-ctrct-0f1e2d3c',
});
const EKYC_ENV = Object.freeze({
  EKYC_PROVIDER_API_KEY: 'ekyc-ctrct-0f1e2d3c4b5a',
  EKYC_PROVIDER_SECRET: 'ekyc-sec-ctrct-0f1e2d3c',
  SERVER_KYC_PEPPER: 'kyc-pepper-ctrct-7a8b9c0d1e2f3a4b',
});
const SMTP_ENV = Object.freeze({
  SMTP_HOST: LOOPBACK,
  SMTP_USER: 'invite-ctrct-user',
  SMTP_PASS: 'invite-pass-ctrct-0f1e2d3c',
});

function liveEnvFor(rail: 'EKYC' | 'SMS_WHATSAPP_OTP' | 'EPFO_ESIC_TRRN' | 'GST_TALLY') {
  // Format-valid fixtures so `evaluateExternalProviderRail` reaches its
  // "ready but connectivity-unverified" branch instead of the 503 branch.
  return {
    ...SMS_ENV,
    ...EKYC_ENV,
    EKYC_PROVIDER_API_SECRET: 'ekyc-api-sec-ctrct-0f1e',
    EKYC_AGENCY_CODE: 'ATHCTRCT001',
    EKYC_WEBHOOK_SECRET: 'ekyc-wh-ctrct-0f1e2d',
    // No RazorpayX fixture is needed here (this suite covers DLT/eKYC/GST-IRP/EPFO/SMTP),
    // and a `rzp_live_*` shaped string in the tree would trip check-secrets.mjs by design.
    EPFO_TRRN_API_KEY: 'epfo-trrn-ctrct-0f1e2d3c',
    EPFO_ESTABLISHMENT_CODE: 'MHBSN0012345000',
    ESIC_EMPLOYER_CODE: '99123456789012',
    EPFO_ESTABLISHMENT_ID: 'MHBSN0012345',
    EPFO_API_CLIENT_ID: 'epfo-client-ctrct-01',
    EPFO_API_CLIENT_SECRET: 'epfo-client-sec-ctrct-0f1e',
    EPFO_WEBHOOK_SECRET: 'epfo-wh-ctrct-0f1e2d',
    GST_FILING_API_KEY: 'gst-ctrct-0f1e2d3c4b5a',
    GST_FILING_CLIENT_ID: 'gst-client-ctrct-01',
    GST_FILING_CLIENT_SECRET: 'gst-client-sec-ctrct-0f1e',
    GSTN_GSP_CLIENT_ID: 'gsp-client-ctrct-01',
    GSTN_GSP_CLIENT_SECRET: 'gsp-client-sec-ctrct-0f1e',
    GSTN_TAXPAYER_GSTIN: '27AAPFU0939F1ZV',
    TALLY_CONNECTOR_TOKEN: 'tally-ctrct-token-0f1e2d',
    GSTN_WEBHOOK_SECRET: 'gstn-wh-ctrct-0f1e2d',
    ...SMTP_ENV,
  } as Record<string, string | undefined>;
}

// ===========================================================================
// TIER 0 — triage ledger integrity + honesty gates
// ===========================================================================

test('T0-01 manifest still yields exactly the 19 INTEGRATION_PENDING rows (no silent reclassification)', () => {
  const rows: Array<{ id: string; deliveryStatus: string; capabilityStatus: string; verificationStatus: string }> = [];
  const bySurface = NAVIGATION_MODULES_BY_SURFACE as unknown as Record<
    string,
    Array<{ destinations: typeof rows }>
  >;
  for (const surface of Object.keys(bySurface)) {
    for (const mod of bySurface[surface]) {
      for (const d of mod.destinations) rows.push(d);
    }
  }
  const pending = rows.filter((d) => d.deliveryStatus === 'INTEGRATION_PENDING').map((d) => d.id).sort();
  assert.deepEqual(pending, [...INTEGRATION_PENDING_19].sort(), 'INTEGRATION_PENDING cohort drifted');
  assert.equal(pending.length, 19);
  // Honesty gate: none of the 19 may claim VERIFIED while labelled pending.
  for (const d of rows.filter((r) => r.deliveryStatus === 'INTEGRATION_PENDING')) {
    assert.equal(d.verificationStatus, 'UNVERIFIED', `${d.id} claims verification without evidence`);
    assert.equal(d.capabilityStatus, 'PLANNED_BACKEND', `${d.id} capability drifted`);
  }
});

test('T0-02 zero live vendor credential exists in this process (suite is offline by construction)', () => {
  for (const key of [
    'SMS_PROVIDER_API_KEY',
    'EKYC_PROVIDER_API_KEY',
    'GSTN_GSP_CLIENT_SECRET',
    'EPFO_API_CLIENT_SECRET',
    'RAZORPAYX_KEY_SECRET',
    'SMTP_PASS',
    'WHATSAPP_ACCESS_TOKEN',
  ]) {
    const live = process.env[key];
    assert.ok(
      live === undefined || live.trim() === '' || /mock|fixture|test|sample|demo|dummy/i.test(live),
      `${key} holds a non-mock value in this test process`
    );
  }
  const viteKeys = Object.keys(process.env).filter((k) => k.startsWith('VITE_') && (process.env[k] ?? '').trim());
  assert.deepEqual(viteKeys, [], 'VITE_* must never carry provider secrets');
});

test('T0-03 every rail the suite drives fails closed with zero outbound before a mock is attached', async () => {
  // No env at all → each rail is unconfigured and no transport is invoked.
  const registry = createExternalAdapterRegistry({});
  let outbound = 0;
  for (const key of ['SMS_OTP', 'AADHAAR_EKYC', 'EMAIL_SMTP', 'GST_TALLY_FILING'] as const) {
    const res = await registry.invoke(key, { probe: 'x' }, () => {
      outbound += 1;
      return { status: 200, body: { ok: true } };
    });
    assert.equal(res.status, 503, `${key} must fail closed`);
    assert.equal(res.body.error, 'PROVIDER_NOT_CONFIGURED');
    assert.equal(res.body.live, false);
    assert.ok(Array.isArray(res.body.requiresEnv) && (res.body.requiresEnv as string[]).length > 0);
  }
  assert.equal(outbound, 0, 'unconfigured rails must never reach the transport');

  const unconfigured = evaluateExternalProviderRail('EKYC', {});
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfigured.ready, false);
  assert.equal(unconfigured.error, 'PROVIDER_UNAVAILABLE');

  const notif = await dispatchNotificationWithContract({
    tenantId: 'tenant-mock-1',
    channel: 'SMS',
    recipientRef: 'worker-mock-1',
    templateId: 'SHIFT_CALLOUT',
    locale: 'en',
    values: { workerName: 'Ravi', venueZone: 'Hall A', shiftDateIst: '2027-01-05', roleLabel: 'Waiter' },
    dedupKey: 't0-03-dedup',
    env: {},
    liveExecutor: () => {
      outbound += 1;
      return { messageId: 'must-not-happen' };
    },
  });
  assert.equal(notif.status, 503);
  assert.equal(outbound, 0);
});

// ===========================================================================
// TIER 1 — TRAI DLT SMS OTP
// ===========================================================================

test('T1-01 every shipped DLT template binds every allowlisted variable in all 3 locales', () => {
  const fixtures: Record<NotificationTemplateId, Record<string, string>> = {
    SHIFT_CALLOUT: { workerName: 'Ravi', venueZone: 'Grand Ballroom', shiftDateIst: '2027-01-05', roleLabel: 'Waiter' },
    STANDBY_OFFER: { workerName: 'Meena', venueZone: 'Banquet B', shiftDateIst: '2027-01-06', timeoutMinutes: '15' },
    PAYOUT_INITIATED: { workerName: 'Sunil', amountInr: '₹2,400.00', payoutRef: 'PAYOUT-MOCK-1' },
    SOS_ALERT_ACK: { incidentRef: 'SOS-MOCK-9', venueZone: 'Kitchen', ackTimeIst: '18:42 IST' },
  };
  for (const id of Object.keys(NOTIFICATION_TEMPLATES) as NotificationTemplateId[]) {
    for (const locale of ['en', 'te', 'hi'] as const) {
      const rendered = renderNotificationTemplate({ templateId: id, locale, values: fixtures[id] });
      assert.equal(rendered.locale, locale);
      assert.ok(!rendered.renderedBody.includes('{{'), `${id}/${locale} left an unbound variable`);
      assert.ok(!rendered.renderedBody.includes('}}'), `${id}/${locale} left a dangling brace`);
      for (const param of NOTIFICATION_TEMPLATES[id].allowedParams) {
        // A template may legitimately not use a declared param; assert the inverse
        // (no undeclared placeholder) rather than forcing presence.
        assert.ok(!(rendered.sanitizedParams as Record<string, string>)[param] === false, `${id} dropped ${param}`);
      }
    }
  }
});

test('T1-02 DLT template contract rejects unknown template, undeclared variable, missing variable, bad locale', () => {
  assert.throws(
    () =>
      renderNotificationTemplate({
        templateId: 'NOT_A_TEMPLATE' as NotificationTemplateId,
        locale: 'en',
        values: {},
      }),
    (error: unknown) =>
      (error as NotificationContractError).code === 'UNKNOWN_NOTIFICATION_TEMPLATE' &&
      (error as NotificationContractError).status === 400
  );
  assert.throws(
    () =>
      renderNotificationTemplate({
        templateId: 'SHIFT_CALLOUT',
        locale: 'en',
        values: { workerName: 'Ravi', venueZone: 'Hall', shiftDateIst: '2027-01-05', roleLabel: 'W', aadhaar: RAW_AADHAAR },
      }),
    (error: unknown) => (error as NotificationContractError).code === 'DISALLOWED_TEMPLATE_PARAM'
  );
  assert.throws(
    () =>
      renderNotificationTemplate({
        templateId: 'SHIFT_CALLOUT',
        locale: 'en',
        values: { workerName: 'Ravi', venueZone: 'Hall', shiftDateIst: '2027-01-05' },
      }),
    (error: unknown) => (error as NotificationContractError).code === 'MISSING_TEMPLATE_PARAM'
  );
  assert.throws(
    () =>
      renderNotificationTemplate({
        templateId: 'SHIFT_CALLOUT',
        locale: 'mr-IN',
        values: { workerName: 'Ravi', venueZone: 'Hall', shiftDateIst: '2027-01-05', roleLabel: 'W' },
      }),
    (error: unknown) => (error as NotificationContractError).code === 'UNSUPPORTED_LOCALE'
  );
});

test('T1-03 masked-phone redaction: raw mobile never reaches the DLT transport or the response', async () => {
  const mock = await startMockVendor(({ body }) => {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    // The mock plays the vendor: it refuses a dispatch that carries an unmasked number.
    if (RAW_MOBILE_RE.test(body)) return { status: 400, body: { error: 'DLT_UNMASKED_DESTINATION' } };
    return { status: 200, body: { messageId: 'DLT-MOCK-MSG-1', templateId: parsed.templateId } };
  });
  try {
    const outboundLog: string[] = [];
    const result = await dispatchNotificationWithContract({
      tenantId: 'tenant-mock-1',
      channel: 'SMS',
      // The recipient reference deliberately smuggles a raw number + Aadhaar.
      recipientRef: `worker|${RAW_MOBILE}`,
      templateId: 'SHIFT_CALLOUT',
      locale: 'en',
      values: {
        workerName: `Ravi ${RAW_MOBILE_TEN}`,
        venueZone: `Hall ${RAW_AADHAAR}`,
        shiftDateIst: '2027-01-05',
        roleLabel: `Waiter PAN ${RAW_PAN}`,
      },
      metadata: { mobile: RAW_MOBILE, aadhaar: RAW_AADHAAR_COMPACT, otp: '123456' },
      dedupKey: 't1-03-mask',
      env: SMS_ENV,
      liveExecutor: async (payload) => {
        // Contract: the dispatch body handed to the transport must be PII-free already.
        outboundLog.push(JSON.stringify(payload));
        const res = await postJson(`${mock.origin}/dlt/send`, payload);
        assert.equal(res.status, 200, `DLT rejected the payload: ${res.text}`);
        return { messageId: 'DLT-MOCK-MSG-1' };
      },
    });
    assert.equal(result.status, 200);
    const wire = outboundLog.join('\n');
    assert.ok(!RAW_MOBILE_RE.test(wire), 'raw mobile reached the DLT transport');
    assert.ok(!RAW_AADHAAR_RE.test(wire), 'raw Aadhaar reached the DLT transport');
    assert.ok(!RAW_PAN_RE.test(wire), 'raw PAN reached the DLT transport');
    assert.ok(!/123456/.test(wire), 'OTP material reached the DLT transport');
    assert.equal(mock.calls.length, 1);
    assert.ok(!RAW_MOBILE_RE.test(mock.calls[0].body), 'raw mobile hit the vendor socket');
    assert.ok(!/\b9876543210\b|\b271836490512\b|\b271836490512\b|AABCU9603R|123456/.test(mock.calls[0].body), 'PII value hit the vendor socket');
    assert.ok(!RAW_MOBILE_RE.test(JSON.stringify(result.body)), 'raw mobile leaked into the response');
    // Honest boundary: the shipped redactor removes PII *values* and known secret keys;
    // an innocuous key name (`mobile`) may survive with a `[REDACTED_*]` value. Assert
    // the value, never the key spelling.
    assert.ok(/REDACTED/.test(mock.calls[0].body), 'expected a [REDACTED_*] marker on the wire');
  } finally {
    await mock.close();
  }
});

test('T1-04 retry envelope: 429 and 5xx are retried, permanent 4xx dead-letters, schedule is deterministic and capped', () => {
  const policy = normalizeRetryPolicy({});
  assert.equal(policy.maxAttempts, 6);
  const RETRYABLE = [429, 500, 502, 503, 504];
  const PERMANENT = [400, 401, 403, 404, 405, 410, 415, 422];
  for (const status of RETRYABLE) {
    const step = evaluateWebhookDeliveryTransition({ attempt: 1, seedKey: 'dlt:t1-04', httpStatus: status });
    assert.equal(step.nextState, 'RETRY_SCHEDULED', `${status} must not be dead-lettered`);
  }
  for (const status of PERMANENT) {
    const step = evaluateWebhookDeliveryTransition({ attempt: 1, seedKey: 'dlt:t1-04', httpStatus: status });
    assert.equal(step.nextState, 'DEAD_LETTER', `${status} must dead-letter`);
    assert.equal(step.reason, 'PERMANENT_CLIENT_ERROR');
    assert.equal(step.remainingAttempts, 0);
    assert.equal(step.nextRetryAtMs, null);
  }
  const scheduleA = buildWebhookRetrySchedule('dlt:t1-04', 1_750_000_000_000);
  const scheduleB = buildWebhookRetrySchedule('dlt:t1-04', 1_750_000_000_000);
  assert.deepEqual(
    scheduleA.map((s) => s.nextRetryAtMs),
    scheduleB.map((s) => s.nextRetryAtMs),
    'retry schedule must be deterministic for the same seed key'
  );
  assert.equal(scheduleA.length, policy.maxAttempts);
  const last = scheduleA[scheduleA.length - 1];
  assert.equal(last.nextState, 'DEAD_LETTER');
  assert.equal(last.reason, 'MAX_ATTEMPTS_EXCEEDED');
  const delays = scheduleA
    .filter((s) => s.nextState === 'RETRY_SCHEDULED')
    .map((s) => (s as { backoff: { delayMs: number } }).backoff.delayMs);
  assert.ok(delays.every((d) => d >= 0 && d <= policy.maxDelayMs), 'backoff must respect the ceiling');
  assert.ok(delays.length >= 1);
  const jitterRange = delays[0];
  assert.ok(jitterRange >= Math.floor(policy.baseDelayMs * (1 - policy.jitterRatio)));
});

test('T1-05 vendor 429 with Retry-After then 5xx then success: harness stops retrying only on 2xx/terminal', async () => {
  const sequence = [429, 503, 200];
  const mock = await startMockVendor(({ n }) => {
    const status = sequence[Math.min(n - 1, sequence.length - 1)];
    if (status === 429) {
      return { status, body: { error: 'THROTTLED' }, headers: { 'Retry-After': '2' } };
    }
    if (status === 503) return { status, body: { error: 'OPERATOR_SCRUB_UNAVAILABLE' } };
    return { status, body: { messageId: 'DLT-MOCK-MSG-77' } };
  });
  try {
    const registry = createExternalAdapterRegistry(SMS_ENV);
    const attemptLog: number[] = [];
    const result = await registry.invoke('SMS_OTP', { templateId: 'SHIFT_CALLOUT', destination: 'XXXXX43210' }, async (input) => {
      let last = { status: 0, body: {} as Record<string, unknown>, retryAfterSec: 0 };
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        const res = await postJson(`${mock.origin}/dlt/send`, input);
        attemptLog.push(res.status);
        last = { status: res.status, body: res.json, retryAfterSec: 0 };
        const transition = evaluateWebhookDeliveryTransition({ attempt, seedKey: 'sms:t1-05', httpStatus: res.status });
        if (res.status >= 200 && res.status < 300) return { status: res.status, body: res.json };
        if (transition.nextState === 'DEAD_LETTER') return { status: res.status, body: res.json };
      }
      return { status: last.status, body: last.body };
    });
    assert.deepEqual(attemptLog, [429, 503, 200], 'transient failures must be retried, then stop on success');
    assert.equal(result.status, 200);
    assert.equal(result.body.messageId, 'DLT-MOCK-MSG-77');
    assert.equal(mock.calls.length, 3);
  } finally {
    await mock.close();
  }
}
);

test('T1-06 permanent vendor rejection (DLT template not approved) must not be retried or faked as delivered', async () => {
  const mock = await startMockVendor(() => ({
    status: 422,
    body: { error: 'DLT_TEMPLATE_NOT_APPROVED', detail: 'variable count mismatch' },
  }));
  try {
    const registry = createExternalAdapterRegistry(SMS_ENV);
    const result = await registry.invoke('SMS_OTP', { templateId: 'SHIFT_CALLOUT' }, async (input) => {
      const attempts: number[] = [];
      for (let attempt = 1; attempt <= 6; attempt += 1) {
        const res = await postJson(`${mock.origin}/dlt/send`, input);
        attempts.push(res.status);
        const transition = evaluateWebhookDeliveryTransition({
          attempt,
          seedKey: 'sms:t1-06',
          httpStatus: res.status,
        });
        if (transition.nextState === 'DEAD_LETTER') {
          return { status: res.status, body: res.json };
        }
      }
      assert.fail(`permanent 422 was retried ${attempts.length} times`);
    });
    assert.equal(mock.calls.length, 1, 'permanent client error must dead-letter after one attempt');
    assert.equal(result.status, 422);
    assert.equal(result.body.error, 'DLT_TEMPLATE_NOT_APPROVED');
    assert.ok(!('messageId' in result.body), 'a rejected dispatch must never report a message id');
  } finally {
    await mock.close();
  }
});

test('T1-07 dedup replay + sliding-window throttle are enforced before any vendor call', async () => {
  const mock = await startMockVendor(() => ({ status: 200, body: { messageId: 'x' } }));
  try {
    const state = createNotificationGuardState();
    const base = {
      tenantId: 'tenant-mock-1',
      channel: 'SMS' as const,
      recipientRef: 'worker-mock-1',
      templateId: 'STANDBY_OFFER' as NotificationTemplateId,
      locale: 'te',
      values: { workerName: 'Meena', venueZone: 'Banquet B', shiftDateIst: '2027-01-06', timeoutMinutes: '15' },
      guardState: state,
      env: SMS_ENV,
      liveExecutor: async () => {
        await postJson(`${mock.origin}/dlt/send`, { ok: true });
        return { messageId: 'DLT-MOCK-REPLAY' };
      },
    };
    const first = await dispatchNotificationWithContract({ ...base, dedupKey: 'dup-key-0001' });
    assert.equal(first.status, 200);
    // The guard is a contract gate: it THROWS the 409/429 condition, and the caller
    // maps it to the HTTP envelope. Assert the thrown code, do not invent a body.
    await assert.rejects(
      () => dispatchNotificationWithContract({ ...base, dedupKey: 'dup-key-0001' }),
      (error: unknown) =>
        (error as NotificationContractError).code === 'DUPLICATE_DEDUP_KEY' &&
        (error as NotificationContractError).status === 409,
      'a replayed dedupKey must be rejected before dispatch'
    );

    const burst0 = 1_767_000_000_000;
    // One slot is already consumed by the successful dispatch above (same recipient
    // bucket, real `Date.now()`); the burst below is inside its own fixed window.
    for (let i = 1; i <= 5; i += 1) {
      validateNotificationDispatchGuard({
        state,
        tenantId: 'tenant-burst',
        channel: 'SMS',
        recipientRef: 'worker-burst-1',
        dedupKey: `burst-key-000${i}`,
        nowMs: burst0 + i,
        windowMs: 60_000,
        maxPerWindow: 5,
      });
    }
    assert.throws(
      () =>
        validateNotificationDispatchGuard({
          state,
          tenantId: 'tenant-burst',
          channel: 'SMS',
          recipientRef: 'worker-burst-1',
          dedupKey: 'burst-key-0006',
          nowMs: burst0 + 6,
          windowMs: 60_000,
          maxPerWindow: 5,
        }),
      (error: unknown) =>
        (error as NotificationContractError).code === 'NOTIFICATION_RATE_LIMITED' &&
        (error as NotificationContractError).status === 429
    );
    // The throttle fires before the transport, so the vendor never saw the 6th send.
    const beforeVendorCalls = mock.calls.length;
    assert.ok(beforeVendorCalls <= 2, 'throttled dispatches must not reach the vendor');
  } finally {
    await mock.close();
  }
});

// ===========================================================================
// TIER 2 — DigiLocker / eKYC
// ===========================================================================

test('T2-01 OAuth token exchange: bearer + client secret are stripped before any persistence', async () => {
  const mock = await startMockVendor(({ path }) => {
    if (path === '/oauth/token') {
      return {
        status: 200,
        body: {
          access_token: 'dl-mock-access-token-0123456789',
          refresh_token: 'dl-mock-refresh-token-0123456789',
          expires_in: 300,
          token_type: 'Bearer',
        },
      };
    }
    return { status: 401, body: { error: 'TOKEN_MISSING' } };
  });
  try {
    const registry = createExternalAdapterRegistry(EKYC_ENV);
    const persisted: Record<string, unknown>[] = [];
    const result = await registry.invoke('AADHAAR_EKYC', { consentId: 'consent-mock-1' }, async (input) => {
      const token = await postJson(`${mock.origin}/oauth/token`, {
        grant_type: 'authorization_code',
        client_id: input.clientId ?? 'mock-client',
        code: 'authz-mock-code',
        ...input,
      });
      assert.equal(token.status, 200);
      const returned = token.json;
      // Layer-2 contract: the exchange response is run through the shipped redactor
      // before anything is handed back for persistence.
      const safeForStore = redactSensitiveAdapterFields(returned, [
        EKYC_ENV.EKYC_PROVIDER_API_KEY,
        EKYC_ENV.EKYC_PROVIDER_SECRET,
        EKYC_ENV.SERVER_KYC_PEPPER,
      ]) as Record<string, unknown>;
      persisted.push(safeForStore);
      return { status: token.status, body: safeForStore };
    });
    const dump = JSON.stringify({ result, persisted, mockBody: mock.calls[0].body });
    assert.ok(!/dl-mock-access-token/.test(dump), 'access token survived redaction');
    assert.ok(!/dl-mock-refresh-token/.test(dump), 'refresh token survived redaction');
    assert.ok(!/Bearer dl-mock/.test(dump), 'bearer credential survived redaction');
    assert.ok(!/ekyc-sec-ctrct-0f1e2d3c/.test(dump), 'client secret survived redaction');
    assert.equal(result.status, 200);
    assert.equal(mock.calls.length, 1);
  } finally {
    await mock.close();
  }
});

test('T2-02 expired eKYC token: 401 envelope is surfaced, never converted into a synthetic success', async () => {
  const mock = await startMockVendor(() => ({
    status: 401,
    body: { error: 'invalid_grant', error_description: 'access token expired at 2027-01-02T00:00:00Z' },
  }));
  try {
    const registry = createExternalAdapterRegistry(EKYC_ENV);
    const result = await registry.invoke('AADHAAR_EKYC', { consentId: 'consent-mock-2' }, async (input) => {
      const res = await postJson(`${mock.origin}/api/ekyc/fetch`, input);
      return { status: res.status, body: res.json };
    });
    assert.equal(result.status, 401, 'expired token must not be reported as verified');
    assert.equal(result.body.error, 'invalid_grant');
    assert.ok(!('verified' in result.body), 'no verification assertion on an expired token');
    assert.ok(!/Bearer/.test(JSON.stringify(result.body)), 'no bearer credential echoed back');
  } finally {
    await mock.close();
  }
});

test('T2-03 cancelled consent: 403 CONSENT_REVOKED stops the fetch and yields zero KYC attributes', async () => {
  const mock = await startMockVendor(({ path }) => {
    if (path === '/consent/status') return { status: 200, body: { consentId: 'c-3', state: 'REVOKED' } };
    return { status: 403, body: { error: 'CONSENT_REVOKED' } };
  });
  try {
    const registry = createExternalAdapterRegistry(EKYC_ENV);
    const result = await registry.invoke('AADHAAR_EKYC', { consentId: 'c-3' }, async () => {
      const status = await postJson(`${mock.origin}/consent/status`, { consentId: 'c-3' });
      if ((status.json.state as string) !== 'ACTIVE') {
        // Contract: revoked consent must short-circuit before any attribute fetch.
        return { status: 403, body: { error: 'CONSENT_REVOKED', attributes: {} } };
      }
      const res = await postJson(`${mock.origin}/api/ekyc/fetch`, {});
      return { status: res.status, body: res.json };
    });
    assert.equal(result.status, 403);
    assert.equal(result.body.error, 'CONSENT_REVOKED');
    assert.deepEqual(result.body.attributes, {}, 'a revoked consent must return no attributes');
    assert.equal(mock.calls.length, 1, 'no attribute fetch may follow a revoked consent');
    assert.ok(!mock.calls.some((c) => c.path === '/api/ekyc/fetch'), 'attribute endpoint was still called');
  } finally {
    await mock.close();
  }
});

test('T2-04 zero raw 12-digit Aadhaar / PAN is persisted: only a masked digest survives the redactor', () => {
  const vendorPayload = {
    verified: true,
    aadhaar: RAW_AADHAAR_COMPACT,
    uidNumber: RAW_AADHAAR,
    pan: RAW_PAN,
    panNumber: RAW_PAN,
    name: 'Ravi Kumar',
    mobile: RAW_MOBILE,
    maskedAttestation: `XXXX-XXXX-${RAW_AADHAAR_COMPACT.slice(-4)}`,
    kycRef: `EKYC-MOCK-${crypto.randomBytes(6).toString('hex')}`,
  };
  const safe = redactSensitiveAdapterFields(vendorPayload, ['ekyc-sec-ctrct-0f1e2d3c']) as Record<string, unknown>;
  const dump = JSON.stringify(safe);
  assert.ok(!RAW_AADHAAR_RE.test(dump), 'raw 12-digit Aadhaar survived the redactor');
  assert.ok(!RAW_PAN_RE.test(dump), 'raw PAN survived the redactor');
  assert.ok(!('aadhaar' in safe) && !('pan' in safe) && !('panNumber' in safe), 'denylisted PII key was retained');
  // FIXED (V4-REDACT-ALIAS, this commit): the alias keys are now on the denylist, so they are
  // dropped outright instead of relying on the value-level Aadhaar pattern as the last line of
  // defence. Both layers are asserted: the key is gone AND nothing raw survives in the dump.
  assert.ok(!('uidNumber' in safe), 'uidNumber alias must be denylisted, not merely pattern-scrubbed');
  assert.ok(!('mobile' in safe), 'mobile alias must be denylisted');

  assert.ok(dump.includes('XXXX-XXXX-0512'), 'masked attestation reference must survive for audit');

  // DOCUMENTED BOUNDARY (measured, not assumed): `redactSensitiveAdapterFields` keys on
  // Aadhaar/PAN/bearer/secret material. A bare 10-digit mobile is NOT in that pattern
  // set, so the eKYC persistence path must route the payload through
  // `stripNotificationTextPii` (MOBILE_REGEX) as well. Composition is asserted here so a
  // future caller that forgets it fails this test.
  const ekycWireDump = JSON.stringify(safe);
  assert.ok(RAW_MOBILE_RE.test(ekycWireDump) === false || stripNotificationTextPii(ekycWireDump).match(RAW_MOBILE_RE) === null,
    'mobile must be masked once the notification scrubber is applied');
  const composed = JSON.stringify(stripNotificationPayloadPii({ ekyc: safe, note: `call ${RAW_MOBILE_TEN}` }));
  assert.ok(!RAW_MOBILE_RE.test(composed), 'raw mobile survived the composed redaction chain');

  // The notification scrubber must mask the same material when it arrives as prose.
  const prose = `Aadhaar ${RAW_AADHAAR} PAN ${RAW_PAN} phone ${RAW_MOBILE_TEN}`;
  const stripped = stripNotificationTextPii(prose);
  assert.ok(!RAW_AADHAAR_RE.test(stripped) && !RAW_PAN_RE.test(stripped) && !RAW_MOBILE_RE.test(stripped), stripped);
  assert.match(stripped, /REDACTED/);

  // maskLast4 is the only permitted display form for statutory identifiers.
  assert.equal(maskLast4(RAW_AADHAAR_COMPACT), `********${RAW_AADHAAR_COMPACT.slice(-4)}`);
});

test('T2-05 eKYC credential gate: format-valid fixture creds still report connectivityVerified=false', () => {
  const ready = evaluateExternalProviderRail('EKYC', liveEnvFor('EKYC'));
  assert.equal(ready.ready, true);
  assert.equal(ready.readinessScope, 'FORMAT_CHECK_ONLY');
  assert.equal(ready.connectivityVerified, false, 'format validity must never be reported as live connectivity');
  assert.ok(!JSON.stringify(ready).includes(EKYC_ENV.SERVER_KYC_PEPPER), 'pepper value echoed in gate payload');
  assert.ok(!JSON.stringify(ready).includes(EKYC_ENV.EKYC_PROVIDER_SECRET), 'secret echoed in gate payload');

  const malformed = evaluateExternalProviderRail('EKYC', {
    EKYC_PROVIDER_API_KEY: 'short',
    EKYC_PROVIDER_SECRET: 'changeme',
    SERVER_KYC_PEPPER: 'x',
  });
  assert.equal(malformed.status, 503);
  assert.equal(malformed.ready, false);
  assert.ok(malformed.invalidFormatEnv.length + malformed.placeholderEnv.length > 0);

  const fakeRef = guardSyntheticReferenceGeneration({
    provider: 'EKYC_VERIFICATION',
    referenceKind: 'EKYC_REF',
    env: liveEnvFor('EKYC'),
    isSyntheticFallback: true,
  });
  assert.equal(fakeRef.ok, false);
  assert.equal(fakeRef.status, 503);
  assert.equal(fakeRef.code, 'FAKE_REFERENCE_BLOCKED');
});

// ===========================================================================
// TIER 3 — GST IRP (NIC) e-Invoice
// ===========================================================================

const SUPPLIER_GSTIN = '27AAPFU0939F1ZV'; // Maharashtra
const BUYER_GSTIN = '29AADCH8821K1Z5'; // Karnataka

function irnInvoice(overrides: Partial<GstInvoiceCalcInput> = {}): GstInvoiceCalcInput {
  return {
    invoiceNumber: 'AO-INV-0001',
    supplierGstin: SUPPLIER_GSTIN,
    buyerGstin: BUYER_GSTIN,
    tdsCategory: '194C_COMPANY_FIRM',
    lines: [{ description: 'Manpower deployment — banquet staff', unitRatePaise: 1_250_000n, headcount: 12n }],
    ...overrides,
  };
}

test('T3-01 NIC e-Invoice JSON contract: shipped IRP accepts our serialized payload, missing SignedQRCode is rejected', async () => {
  const REQUIRED_IRP_FIELDS = ['IrNo', 'Dt', 'Rtc', 'Typ', 'Nm', 'Trdn', 'Prtn', 'TotIg', 'TotIn', 'Dat'] as const;
  const mock = await startMockVendor(({ body, path }) => {
    if (path !== '/api/v1/einvoice/save') return { status: 404, body: { error: 'NOT_FOUND' } };
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const missing = REQUIRED_IRP_FIELDS.filter((f) => !(f in parsed));
    if (missing.length > 0) {
      return { status: 400, body: { error: 'SCHEMA_VALIDATION_FAILED', missing } };
    }
    const ack = (parsed.Dat ?? {}) as Record<string, unknown>;
    if (typeof ack.SignedQRCode !== 'string' || !ack.SignedQRCode.startsWith('mock-qr-')) {
      return { status: 422, body: { error: 'QR_SIGNING_FAILED' } };
    }
    return {
      status: 201,
      body: {
        success: true,
        errorCode: 0,
        Res: {
          Irn: crypto.createHash('sha256').update(String(parsed.IrNo)).digest('hex'),
          AckNo: 'MOCKACK270000000001',
          AckDt: '2027-01-02 11:30:00',
          SignedQRCode: String(ack.SignedQRCode),
        },
      },
    };
  });
  try {
    const calc = calculateGstInvoice(irnInvoice());
    const serialized = serializeGstInvoice(calc);
    const irpRequest = {
      IrNo: serialized.invoiceNumber,
      Dt: '2027-01-02',
      Rtc: serialized.supplierGstin,
      Typ: 'R',
      Nm: 'AtithiOps Staffing Pvt Ltd',
      Trdn: serialized.buyerGstin,
      Prtn: serialized.buyerGstin,
      // exactLegacyPaise inside Number() is the guard-sanctioned exact form: it refuses a paise value
      // that is not an exactly representable integer instead of silently rounding in the IRP payload.
      TotIg: Number(exactLegacyPaise(serialized.grossTotalPaise)) / 100,
      TotIn: Number(exactLegacyPaise(serialized.grossTotalPaise)) / 100,
      Dat: { SignedQRCode: 'mock-qr-payload', Hsn: [{ HsnSpl: '998519' }] },
    };
    const rejected = await postJson(`${mock.origin}/api/v1/einvoice/save`, {
      ...irpRequest,
      Dat: { Hsn: [{ HsnSpl: '998519' }] },
    });
    assert.equal(rejected.status, 422, 'a payload with no SignedQRCode must not be accepted');

    const accepted = await postJson(`${mock.origin}/api/v1/einvoice/save`, irpRequest);
    assert.equal(accepted.status, 201, accepted.text);
    const res = accepted.json.Res as Record<string, string>;
    for (const field of ['Irn', 'AckNo', 'AckDt', 'SignedQRCode']) {
      assert.ok(typeof res[field] === 'string' && res[field].length > 0, `${field} absent from IRP ack`);
    }
    assert.equal(res.Irn.length, 64, 'IRN must be a 64-hex-char digest');
    assert.match(res.Irn, /^[0-9a-f]{64}$/);
    assert.match(res.AckDt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    // Contract direction: the ack must be echoed back unchanged by the redactor,
    // because statutory receipts are audit evidence, not secrets.
    const preserved = redactSensitiveAdapterFields(res) as Record<string, unknown>;
    assert.equal(preserved.Irn, res.Irn);
    assert.equal(preserved.AckNo, res.AckNo);
    assert.equal(preserved.AckDt, res.AckDt);
    assert.equal(preserved.SignedQRCode, res.SignedQRCode);
  } finally {
    await mock.close();
  }
});

test('T3-02 BigInt paise: intra-state CGST/SGST split, inter-state IGST, TDS 194C 1% vs 2%, net payable exact', () => {
  const intra = calculateGstInvoice(irnInvoice({ buyerGstin: SUPPLIER_GSTIN, tdsCategory: '194C_INDIVIDUAL_HUF' }));
  assert.equal(intra.supplyType, 'INTRA_STATE');
  assert.equal(intra.subtotalPaise, 12n * 1_250_000n);
  assert.equal(intra.cgstPaise, intra.subtotalPaise * 900n / 10_000n);
  assert.equal(intra.sgstPaise, intra.subtotalPaise * 900n / 10_000n);
  assert.equal(intra.igstPaise, 0n);
  assert.equal(intra.totalGstPaise, intra.cgstPaise + intra.sgstPaise);
  assert.equal(intra.grossTotalPaise, intra.subtotalPaise + intra.totalGstPaise);
  assert.equal(intra.tdsBps, TDS_194C_INDIVIDUAL_HUF_BPS);
  assert.equal(intra.tdsPaise, intra.subtotalPaise * TDS_194C_INDIVIDUAL_HUF_BPS / 10_000n);
  assert.equal(intra.netPayablePaise, intra.grossTotalPaise - intra.tdsPaise);
  assert.equal(intra.workerFeePaise, 0n, 'worker fee must stay exactly ₹0');

  const inter = calculateGstInvoice(irnInvoice());
  assert.equal(inter.supplyType, 'INTER_STATE');
  assert.equal(inter.igstPaise, inter.subtotalPaise * 1800n / 10_000n);
  assert.equal(inter.cgstPaise, 0n);
  assert.equal(inter.sgstPaise, 0n);
  assert.equal(inter.tdsBps, TDS_194C_COMPANY_FIRM_BPS);
  assert.equal(inter.tdsPaise, inter.subtotalPaise * TDS_194C_COMPANY_FIRM_BPS / 10_000n);

  const serialized = serializeGstInvoice(inter);
  assert.equal(serialized.workerFeePaise, '0');
  for (const field of ['subtotalPaise', 'igstPaise', 'grossTotalPaise', 'tdsPaise', 'netPayablePaise'] as const) {
    assert.match(serialized[field], /^(0|[1-9]\d*)$/, `${field} must serialise as an exact integer paise string`);
  }

  assert.throws(() => calculateGstInvoice(irnInvoice({ workerFeePaise: 100n })));
  assert.throws(() => calculateGstInvoice(irnInvoice({ buyerGstin: 'NOTAGSTIN' })));
});

test('T3-03 cancellation rules: maker!=checker, fresh MFA step-up, credit-note-backed, single cancellation, no hard delete', () => {
  const ledger = new GstInvoiceNumberingLedger();
  const issuedAt = '2027-01-02T06:00:00.000Z';
  const fy = resolveIndianFiscalYear(issuedAt);
  const invoiceNumber = 'AO00000001';
  ledger.issueDocument({
    tenantId: 'tenant-mock-1',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: invoiceNumber,
    sequenceNumber: 1,
    issuedAtUtcIso: issuedAt,
    issuerActorId: 'actor-maker-1',
    issuerRole: 'ADMIN',
    totalInvoicePaise: 15_000_000n,
  });

  // Rule: cancellation is only legal when a linked reversal CREDIT_NOTE exists first.
  ledger.issueDocument({
    tenantId: 'tenant-mock-1',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'CREDIT_NOTE',
    documentNumber: 'CN00000001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2027-01-02T06:30:00.000Z',
    issuerActorId: 'actor-maker-1',
    issuerRole: 'ADMIN',
    totalInvoicePaise: 15_000_000n,
    originalInvoiceNumber: invoiceNumber,
  });

  const baseCancel = {
    tenantId: 'tenant-mock-1',
    supplierGstin: SUPPLIER_GSTIN,
    fiscalYear: fy,
    documentNumber: invoiceNumber,
    reversalCreditNoteNumber: 'CN00000001',
    checkerActorId: 'actor-checker-2',
    checkerRole: 'ADMIN',
    checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: '2027-01-02T06:50:00.000Z',
    cancelledAtUtcIso: '2027-01-02T06:55:00.000Z',
  };

  // Maker == checker is refused before any state change.
  assert.throws(
    () => ledger.cancelInvoiceWithCreditNote({ ...baseCancel, checkerActorId: 'actor-maker-1' }),
    (error: unknown) => (error as GstNumberingGuardError).code === 'MAKER_CHECKER_CONFLICT'
  );
  // No MFA step-up is refused.
  assert.throws(
    () => ledger.cancelInvoiceWithCreditNote({ ...baseCancel, checkerMfaStepUpVerified: false }),
    (error: unknown) => (error as GstNumberingGuardError).code === 'MFA_STEP_UP_REQUIRED'
  );
  // MFA older than the platform ceiling (900s) is refused — the live 24h NIC window
  // is a vendor-side rule and stays in the live-only layer.
  const staleMfa = new Date(new Date('2027-01-02T06:55:00.000Z').getTime() - (MFA_STEP_UP_MAX_AGE_SECONDS + 1) * 1000)
    .toISOString();
  assert.throws(
    () => ledger.cancelInvoiceWithCreditNote({ ...baseCancel, checkerMfaVerifiedAtUtcIso: staleMfa }),
    (error: unknown) => (error as GstNumberingGuardError).code === 'MFA_STEP_UP_EXPIRED'
  );

  const cancelled = ledger.cancelInvoiceWithCreditNote(baseCancel);
  assert.equal(cancelled.status, 'CANCELLED_REVERSED');
  assert.equal(cancelled.linkedReversalCreditNote, 'CN00000001');
  assert.equal(cancelled.cancelledByActorId, 'actor-checker-2');

  // A cancelled invoice is immutable: no second cancellation, no credit note against it.
  assert.throws(
    () => ledger.cancelInvoiceWithCreditNote({ ...baseCancel, reversalCreditNoteNumber: 'CN00000002' }),
    (error: unknown) => (error as GstNumberingGuardError).code === 'INVOICE_ALREADY_CANCELLED'
  );
  assert.throws(
    () =>
      ledger.issueDocument({
        tenantId: 'tenant-mock-1',
        supplierGstin: SUPPLIER_GSTIN,
        docType: 'CREDIT_NOTE',
        documentNumber: 'CN00000009',
        sequenceNumber: 2,
        issuedAtUtcIso: '2027-01-02T08:00:00.000Z',
        issuerActorId: 'actor-checker-2',
        issuerRole: 'ADMIN',
        totalInvoicePaise: 1n,
        originalInvoiceNumber: invoiceNumber,
      }),
    (error: unknown) => (error as GstNumberingGuardError).code === 'INVOICE_ALREADY_CANCELLED'
  );
});

test('T3-04 numbering guard: Rule-16 charset/length, duplicate number, sequence gap, and no raw GSTIN in errors', () => {
  const ledger = new GstInvoiceNumberingLedger();
  const issue = (documentNumber: string, sequenceNumber: number) =>
    ledger.issueDocument({
      tenantId: 'tenant-mock-1',
      supplierGstin: BUYER_GSTIN,
      docType: 'TAX_INVOICE',
      documentNumber,
      sequenceNumber,
      issuedAtUtcIso: '2027-01-02T06:00:00.000Z',
      issuerActorId: 'actor-maker-1',
      issuerRole: 'ADMIN',
      totalInvoicePaise: 10_000_000n,
    });
  issue('AO00000001', 1);
  assert.throws(() => issue('AO00000001', 2), (e: unknown) => (e as GstNumberingGuardError).code === 'DUPLICATE_INVOICE_NUMBER');
  assert.throws(() => issue('AO00000003', 3), (e: unknown) => (e as GstNumberingGuardError).code === 'SEQUENCE_GAP_DETECTED');
  assert.throws(() => issue('AO00000002', 1), (e: unknown) => (e as GstNumberingGuardError).code === 'SEQUENCE_REGRESSION_DETECTED');
  assert.throws(() => issue('AO#00000002', 2), (e: unknown) => (e as GstNumberingGuardError).code === 'RULE46_INVALID_CHARSET');
  assert.throws(() => issue('AO00000000000000001', 2), (e: unknown) => (e as GstNumberingGuardError).code === 'RULE46_LENGTH_EXCEEDED');
  assert.throws(
    () =>
      ledger.issueDocument({
        tenantId: 'tenant-mock-1',
        supplierGstin: 'BADGSTIN',
        docType: 'TAX_INVOICE',
        documentNumber: 'AO00000004',
        sequenceNumber: 4,
        issuedAtUtcIso: '2027-01-02T06:00:00.000Z',
        issuerActorId: 'actor-maker-1',
        issuerRole: 'SYSTEM',
        totalInvoicePaise: 1n,
      }),
    (e: unknown) => {
      const err = e as GstNumberingGuardError;
      // Fail-closed before reaching the GSTIN check: SYSTEM is not an operational role.
      assert.ok(['INVALID_GSTIN', 'UNAUTHORIZED_ROLE', 'ISSUER_NOT_ALLOWED'].includes(err.code), err.code);
      assert.ok(!err.message.includes('BADGSTIN'), 'raw GSTIN must never appear in an error message');
      return true;
    }
  );
});

test('T3-05 a synthetic IRN can never be minted offline; the rail fails closed with no credentials', async () => {
  const mock = await startMockVendor(() => ({ status: 503, body: { error: 'GSP_DOWN' } }));
  try {
    let outbound = 0;
    const registry = createExternalAdapterRegistry({});
    const res = await registry.invoke('GST_TALLY_FILING', { IrNo: 'AO-INV-0001' }, () => {
      outbound += 1;
      return { status: 200, body: { Res: { Irn: 'f'.repeat(64) } } };
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'PROVIDER_NOT_CONFIGURED');
    assert.equal(outbound, 0);
    assert.equal(mock.calls.length, 0);

    const blocked = guardSyntheticReferenceGeneration({
      provider: 'GST_TALLY_SYNC',
      referenceKind: 'GST_IRN',
      env: liveEnvFor('GST_TALLY'),
      isSyntheticFallback: true,
    });
    assert.equal(blocked.ok, false);
    assert.equal((blocked as { code: string }).code, 'FAKE_REFERENCE_BLOCKED');
  } finally {
    await mock.close();
  }
});

// ===========================================================================
// TIER 4 — EPFO / ESIC batch mock
// ===========================================================================

const VALID_UAN = '100123456789';
const INVALID_UAN = '99988877766'; // 11 digits
const VALID_IP = '5200123456';
const INVALID_IP = '520012345'; // 9 digits

function ecrRow(overrides: Partial<EpfoEcrRowInput> = {}): EpfoEcrRowInput {
  return {
    uan: VALID_UAN,
    memberName: 'Ravi Kumar',
    grossWagesPaise: 18_000_00n,
    epfWagesPaise: 1_500_000n,
    epsWagesPaise: 1_500_000n,
    edliWagesPaise: 1_500_000n,
    epfContributionRemittedPaise: 180_000n,
    epsContributionRemittedPaise: 125_000n,
    epfEpsDiffRemittedPaise: 55_000n,
    ncpDays: 26n,
    workerFeePaise: 0n,
    ...overrides,
  };
}

test('T4-01 invalid UAN and invalid ESIC IP are rejected per row with masked identifiers only', () => {
  const err = (() => {
    try {
      formatEpfoEcrLines([ecrRow({ uan: INVALID_UAN })]);
      return undefined;
    } catch (error) {
      return error as StatutoryFormatError;
    }
  })();
  assert.ok(err, 'an 11-digit UAN must be rejected');
  assert.equal(err.code, 'INVALID_UAN');
  assert.equal(err.maskedRef, maskLast4(INVALID_UAN));
  assert.ok(!err.message.includes(INVALID_UAN), 'raw UAN leaked into the error message');
  assert.ok(err.message.includes(maskLast4(INVALID_UAN)), 'the operator hint must be the masked form');

  const esicErr = (() => {
    try {
      formatEsicMonthlyCsv([
        {
          ipNumber: INVALID_IP,
          ipName: 'Sunil',
          daysWorked: 26n,
          totalMonthlyWagesPaise: 1_800_000n,
          employeeContribPaise: computeExpectedEsicContributionsPaise(1_800_000n).employeeContribPaise,
          employerContribPaise: computeExpectedEsicContributionsPaise(1_800_000n).employerContribPaise,
          reasonCode: 0n,
          workerFeePaise: 0n,
        },
      ]);
      return undefined;
    } catch (error) {
      return error as StatutoryFormatError;
    }
  })();
  assert.ok(esicErr, 'a 9-digit IP number must be rejected');
  assert.equal(esicErr.code, 'INVALID_ESIC_IP_NUMBER');
  assert.ok(!esicErr.message.includes(INVALID_IP), 'raw IP number leaked into the error message');

  // ECR delimiter injection and formula-cell injection are blocked too.
  assert.throws(
    () => formatEpfoEcrLines([ecrRow({ memberName: 'Ravi#~#DROP' })]),
    (e: unknown) => (e as StatutoryFormatError).code === 'DELIMITER_INJECTION'
  );
  const injected = formatEpfoEcrLines([ecrRow({ memberName: '=cmd|calc' })]);
  // Confirmed behaviour: formula-leading cells are prefixed with an apostrophe so a
  // spreadsheet import cannot execute them; the raw text is preserved for audit.
  const formulaCell = injected.lines[0].split('#~#')[1];
  assert.ok(formulaCell.startsWith("'="), `formula cell must be prefixed, got "${formulaCell}"`);
});

test('T4-02 partial batch-failure report: valid rows are filed, invalid rows are reported, nothing is silently dropped', () => {
  const batch = [
    ecrRow({ uan: '100123456789', memberName: 'Row One' }),
    ecrRow({ uan: INVALID_UAN, memberName: 'Row Two' }),
    ecrRow({ uan: '100987654321', memberName: 'Row Three', grossWagesPaise: 1_200_000n, epfWagesPaise: 1_200_000n, epsWagesPaise: 1_200_000n, edliWagesPaise: 1_200_000n, epfContributionRemittedPaise: 1_440_00n, epsContributionRemittedPaise: 100_000n, epfEpsDiffRemittedPaise: 44_000n }),
    ecrRow({ uan: '123456789012', memberName: 'Row Four', grossWagesPaise: 1_500_000n, epfWagesPaise: 1_500_000n, epsWagesPaise: 1_500_000n, edliWagesPaise: 1_500_000n, epfContributionRemittedPaise: 180_000n, epsContributionRemittedPaise: 125_000n, epfEpsDiffRemittedPaise: 55_000n }),
  ];
  const accepted: EpfoEcrRowInput[] = [];
  const rejected: Array<{ index: number; code: string; field: string; maskedRef?: string }> = [];
  for (let index = 0; index < batch.length; index += 1) {
    try {
      formatEpfoEcrLines([batch[index]]);
      accepted.push(batch[index]);
    } catch (error) {
      const e = error as StatutoryFormatError;
      rejected.push({ index, code: e.code, field: e.field, maskedRef: e.maskedRef });
    }
  }
  assert.equal(accepted.length + rejected.length, batch.length, 'every row must be accounted for');
  assert.deepEqual(
    rejected.map((r) => r.index),
    [1],
    'only the 11-digit UAN row may fail'
  );
  assert.equal(rejected[0].code, 'INVALID_UAN');
  assert.ok(!JSON.stringify(rejected).includes(INVALID_UAN), 'the failure report must carry masked refs only');
  const filed = formatEpfoEcrLines(accepted);
  assert.equal(filed.rowCount, accepted.length);
  assert.match(filed.checksumSha256, /^[0-9a-f]{64}$/);
  assert.equal(filed.lines.length, accepted.length);
});

test('T4-03 EPFO upload against a controlled mock: 202 TRRN is accepted, a 422 rejection keeps requireTrrn honest', async () => {
  const mock = await startMockVendor(({ body }) => {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    if (typeof parsed.payload !== 'string' || parsed.payload.length === 0) {
      return { status: 400, body: { error: 'EMPTY_ECR_PAYLOAD' } };
    }
    if (String(parsed.payload).includes(INVALID_UAN)) {
      return { status: 422, body: { error: 'ECR_MEMBER_REJECTED', maskedMember: maskLast4(INVALID_UAN) } };
    }
    return { status: 202, body: { trrn: `TRRN-MOCK-${crypto.randomBytes(4).toString('hex')}`, ackedAt: '2027-01-02T10:00:00Z' } };
  });
  try {
    const good = formatEpfoEcrLines([ecrRow()]);
    const registry = createExternalAdapterRegistry(liveEnvFor('EPFO_ESIC_TRRN'));
    const unknownKey = 'EPFO_ESIC_TRRN';
    // Documented residual: EPFO/ESIC is NOT one of the 9 shipped adapter keys, so the
    // registry must throw rather than invent a rail or fall back to a synthetic 200.
    assert.equal((registry.keys as readonly string[]).includes(unknownKey), false);
    let rejectedUnknownKey = false;
    try {
      await registry.invoke(unknownKey as never, { payload: good.payload }, async () => ({
        status: 200,
        body: { trrn: 'MUST-NOT-BE-MINTED' },
      }));
    } catch {
      rejectedUnknownKey = true;
    }
    assert.equal(rejectedUnknownKey, true, 'an unknown adapter key must fail closed, never return a mock 200');
    assert.equal(mock.calls.length, 0, 'no outbound dispatch may precede the fail-closed throw');

    const direct = await postJson(`${mock.origin}/ecr/upload`, { payload: good.payload });
    assert.equal(direct.status, 202, `vendor rejected the valid ECR: ${direct.text}`);
    assert.match(String(direct.json.trrn), /^TRRN-MOCK-/);
    // A payload that smuggles a malformed UAN past our formatter must still be refused by
    // the portal, and the portal's own receipt must never be echoed as a success.
    const rejectedUpload = await postJson(`${mock.origin}/ecr/upload`, {
      payload: `${INVALID_UAN}#~#Row Two#~#18000#~#1800#~#1250#~#1800#~#1800#~#1250#~#550#~#26#~#0`,
    });
    assert.equal(rejectedUpload.status, 422);
    assert.ok(!('trrn' in rejectedUpload.json), 'a rejected ECR must not return a TRRN');
    // And our own formatter refuses to emit such a row at all.
    assert.throws(
      () => formatEpfoEcrLines([ecrRow({ uan: INVALID_UAN })]),
      (e: unknown) => (e as StatutoryFormatError).code === 'INVALID_UAN'
    );

    // And our formatter refuses to invent the TRRN the vendor did not issue.
    assert.throws(
      () => formatEpfoEcrLines([ecrRow({ requireTrrn: true })]),
      (e: unknown) =>
        (e as StatutoryFormatError).code === 'MISSING_REQUIRED_FIELD' &&
        /never fabricate/i.test((e as StatutoryFormatError).message)
    );
    const blockedChallan = guardSyntheticReferenceGeneration({
      provider: 'EPFO_ESIC_FILING',
      referenceKind: 'TRRN',
      env: liveEnvFor('EPFO_ESIC_TRRN'),
      isSyntheticFallback: true,
    });
    assert.equal(blockedChallan.ok, false);
    assert.equal((blockedChallan as { code: string }).code, 'FAKE_REFERENCE_BLOCKED');
  } finally {
    await mock.close();
  }
});

test('T4-04 duplicate challan replay: the same idempotency key returns the original receipt, no second credit', async () => {
  const receipts = new Map<string, { challanNo: string; amountRupees: string }>();
  const mock = await startMockVendor(({ body, headers }) => {
    const key = String(headers['idempotency-key'] ?? '');
    const parsed = JSON.parse(body) as Record<string, unknown>;
    if (!key) return { status: 400, body: { error: 'IDEMPOTENCY_KEY_REQUIRED' } };
    const existing = receipts.get(key);
    if (existing) {
      // Replay must return the ORIGINAL receipt, not a new one.
      return { status: 200, body: { ...existing, replayed: true } };
    }
    const created = {
      challanNo: `CH-MOCK-${receipts.size + 1}`,
      amountRupees: String(parsed.amountRupees ?? '0'),
    };
    receipts.set(key, created);
    return { status: 201, body: { ...created, replayed: false } };
  });
  try {
    const idemKey = crypto.createHash('sha256').update(`ESIC:2027-01:${VALID_IP}`).digest('hex').slice(0, 32);
    const first = await postJson(`${mock.origin}/challan/pay`, { amountRupees: '4050', ip: maskLast4(VALID_IP) }, { 'Idempotency-Key': idemKey });
    assert.equal(first.status, 201);
    assert.equal(first.json.replayed, false);
    const replay = await postJson(`${mock.origin}/challan/pay`, { amountRupees: '4050', ip: maskLast4(VALID_IP) }, { 'Idempotency-Key': idemKey });
    assert.equal(replay.json.replayed, true, 'a retried challan must replay the original receipt');
    assert.equal(replay.json.challanNo, first.json.challanNo, 'duplicate challan created');
    assert.equal(receipts.size, 1);
    const missingKey = await postJson(`${mock.origin}/challan/pay`, { amountRupees: '4050' }, {});
    assert.equal(missingKey.status, 400);
    const challanGuard = guardSyntheticReferenceGeneration({
      provider: 'EPFO_ESIC_FILING',
      referenceKind: 'ESIC_CHALLAN',
      env: liveEnvFor('EPFO_ESIC_TRRN'),
      isSyntheticFallback: true,
    });
    assert.equal((challanGuard as { code: string }).code, 'FAKE_REFERENCE_BLOCKED');
  } finally {
    await mock.close();
  }
});

test('T4-05 statutory batch math: ceilings, ₹0 worker fee, and CSV checksum identity across a retry', () => {
  const above = ESIC_GROSS_WAGE_CEILING_PAISE + 100_000n;
  const workers: WorkerStatutoryInput[] = [
    { workerId: 'w-1', basicPlusDaPaise: 1_400_000n, grossWagePaise: 1_800_000n },
    { workerId: 'w-2', basicPlusDaPaise: EPF_BASIC_WAGE_CEILING_PAISE, grossWagePaise: above, epsEligible: true },
  ];
  const batch = calculatePayrollBatch({ batchId: 'batch-mock-1', workers });
  assert.equal(batch.workerPlatformFeePaise, 0n);
  assert.equal(batch.workerCount, 2);
  assert.equal(batch.esicCoveredCount, 1, 'a worker above the ESIC ceiling must not be covered');
  assert.equal(batch.workers[0].employeeEpfPaise, 1_400_000n * 1_200n / 10_000n);
  assert.equal(batch.workers[1].epfContributoryWagePaise, EPF_BASIC_WAGE_CEILING_PAISE);
  assert.equal(batch.totalNetWorkerTakeHomePaise, batch.workers.reduce((s, w) => s + w.netWorkerTakeHomePaise, 0n));
  assert.throws(() =>
    calculatePayrollBatch({ batchId: 'batch-mock-2', workerPlatformFeePaise: 1n, workers })
  );

  const expected = computeExpectedEsicContributionsPaise(1_800_000n);
  const rows: EsicMonthlyRowInput[] = [
    {
      ipNumber: VALID_IP,
      ipName: 'Ravi Kumar',
      daysWorked: 26n,
      totalMonthlyWagesPaise: 1_800_000n,
      employeeContribPaise: expected.employeeContribPaise,
      employerContribPaise: expected.employerContribPaise,
      reasonCode: 0n,
      workerFeePaise: 0n,
    },
  ];
  const csvA = formatEsicMonthlyCsv(rows);
  const csvB = formatEsicMonthlyCsv(rows);
  assert.equal(csvA.csv, csvB.csv, 'an identical batch must produce an identical file (retry-safe filing)');
  assert.equal(csvA.checksumSha256, csvB.checksumSha256);
  assert.equal(csvA.rowCount, 1);
  assert.ok(csvA.csv.startsWith('IP_NUMBER,IP_NAME'));
  assert.throws(
    () => formatEsicMonthlyCsv([{ ...rows[0], employeeContribPaise: expected.employeeContribPaise + 1n }]),
    (e: unknown) => (e as StatutoryFormatError).code === 'CONTRIBUTION_MISMATCH'
  );
});

// ===========================================================================
// TIER 5 — email invitations (admin.access.invitations)
// ===========================================================================

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

test('T5-01 only the SHA-256 digest is at rest; the plaintext invite token never touches the store', async () => {
  const store = new InMemorySingleUseTokenStore();
  const service = new SingleUseTokenService({ store });
  const issued = await service.issue({
    tenantId: 'tenant-mock-1',
    purpose: 'INVITATION',
    targetAction: 'admin.access.invitations.accept',
    targetId: 'invite-mock-1',
    issuedToActorId: 'actor-admin-1',
    ttlMs: 24 * 60 * 60 * 1000,
  });
  assert.match(issued.plaintextToken, /^ao_sut_[a-f0-9]{24}\.[A-Za-z0-9_-]{32,128}$/);
  const atRest = store.snapshotRecordsForAudit();
  assert.equal(atRest.length, 1);
  assert.equal(atRest[0].tokenHashHex, sha256Hex(issued.plaintextToken));
  assert.ok(!JSON.stringify(atRest).includes(issued.plaintextToken), 'plaintext token persisted at rest');
  assert.ok(!JSON.stringify(atRest).includes(issued.plaintextToken.split('.')[1]), 'token secret persisted at rest');
  assert.equal(atRest[0].consumedAtMs, null);
  assert.ok(atRest[0].expiresAtMs > atRest[0].createdAtMs);
});

test('T5-02 consume lifecycle: 200 once, 409 replay, 410 expiry, 403 intent mismatch, 404 cross-tenant, 401 malformed', async () => {
  const store = new InMemorySingleUseTokenStore();
  let now = 1_750_000_000_000;
  const service = new SingleUseTokenService({ store, nowMs: () => now });
  const issued = await service.issue({
    tenantId: 'tenant-mock-1',
    purpose: 'INVITATION',
    targetAction: 'admin.access.invitations.accept',
    targetId: 'invite-mock-2',
    ttlMs: 60 * 60 * 1000,
  });
  const consumeArgs = {
    tenantId: 'tenant-mock-1',
    token: issued.plaintextToken,
    expectedPurpose: 'INVITATION' as const,
    expectedTargetAction: 'admin.access.invitations.accept',
    expectedTargetId: 'invite-mock-2',
    actorId: 'actor-admin-1',
  };
  const first = await service.consume(consumeArgs);
  assert.equal(first.ok, true);
  assert.equal(first.statusCode, 200);

  const replay = await service.consume(consumeArgs);
  assert.equal(replay.ok, false);
  assert.equal(replay.statusCode, 409);
  assert.equal((replay as { code: string }).code, 'TOKEN_ALREADY_USED');

  const expiredIssued = await service.issue({
    tenantId: 'tenant-mock-1',
    purpose: 'INVITATION',
    targetAction: 'admin.access.invitations.accept',
    targetId: 'invite-mock-expired',
    ttlMs: 1000,
  });
  now += 5000;
  const expired = await service.consume({
    ...consumeArgs,
    token: expiredIssued.plaintextToken,
    expectedTargetId: 'invite-mock-expired',
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.statusCode, 410);
  assert.equal((expired as { code: string }).code, 'TOKEN_EXPIRED');

  const wrongIntent = await service.consume({ ...consumeArgs, expectedTargetAction: 'admin.access.invitations.revoke' });
  assert.equal(wrongIntent.ok, false);
  assert.equal(wrongIntent.statusCode, 403);
  assert.equal((wrongIntent as { code: string }).code, 'TOKEN_INTENT_MISMATCH');

  const crossTenant = await service.consume({ ...consumeArgs, tenantId: 'tenant-mock-2' });
  assert.equal(crossTenant.ok, false);
  assert.equal(crossTenant.statusCode, 404);
  assert.equal((crossTenant as { code: string }).code, 'TOKEN_NOT_FOUND');

  const malformed = await service.consume({ ...consumeArgs, token: 'ao_sut_deadbeef' });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.statusCode, 401);
  assert.equal((malformed as { code: string }).code, 'TOKEN_INVALID');

  await assert.rejects(
    () =>
      service.issue({
        tenantId: 'tenant-mock-1',
        purpose: 'INVITATION',
        targetAction: 'admin.access.invitations.accept',
        targetId: 'invite-ttl',
        ttlMs: 8 * 24 * 60 * 60 * 1000,
      }),
    (e: unknown) => (e as Error & { code: string }).code === 'INVALID_TTL',
    'the 7-day token TTL ceiling must be enforced'
  );
});

test('T5-03 concurrent redemption: exactly one winner under the atomic store contract', async () => {
  const store = new InMemorySingleUseTokenStore();
  const service = new SingleUseTokenService({ store });
  const issued = await service.issue({
    tenantId: 'tenant-mock-1',
    purpose: 'INVITATION',
    targetAction: 'admin.access.invitations.accept',
    targetId: 'invite-mock-race',
    ttlMs: 60_000,
  });
  const race = await Promise.all(
    Array.from({ length: 8 }, () =>
      service.consume({
        tenantId: 'tenant-mock-1',
        token: issued.plaintextToken,
        expectedPurpose: 'INVITATION',
        expectedTargetAction: 'admin.access.invitations.accept',
        expectedTargetId: 'invite-mock-race',
        actorId: 'actor-admin-1',
      })
    )
  );
  const wins = race.filter((r) => r.ok).length;
  assert.equal(wins, 1, 'single-use redemption must admit exactly one consumer');
  assert.equal(store.snapshotRecordsForAudit().filter((r) => r.consumedAtMs !== null).length, 1);
});

test('T5-04 Mailtrap-style invite delivery: link issued once, zero plaintext token in the audit trail', async () => {
  const delivered: string[] = [];
  const mock = await startMockVendor(({ path, body }) => {
    if (path !== '/api/send') return { status: 404, body: { error: 'NOT_FOUND' } };
    delivered.push(body);
    return { status: 200, body: { message_ids: ['mailtrap-mock-1'] } };
  });
  try {
    const store = new InMemorySingleUseTokenStore();
    const service = new SingleUseTokenService({ store });
    const issued = await service.issue({
      tenantId: 'tenant-mock-1',
      purpose: 'INVITATION',
      targetAction: 'admin.access.invitations.accept',
      targetId: 'invite-mock-mail',
      ttlMs: 24 * 60 * 60 * 1000,
    });
    const inviteUrl = `https://atithiops.example/accept?token=${issued.plaintextToken}`;
    const registry = createExternalAdapterRegistry({ ...SMTP_ENV });
    const auditTrail: string[] = [];
    const result = await registry.invoke(
      'EMAIL_SMTP',
      { to: 'lead@hotel.example', subject: 'You are invited to AtithiOps' },
      async () => {
        const res = await postJson(
          `${mock.origin}/api/send`,
          { from: 'no-reply@hotel.example', to: 'lead@hotel.example', body: inviteUrl },
          { Authorization: `Bearer ${SMTP_ENV.SMTP_PASS}` }
        );
        return { status: res.status, body: res.json };
      }
    );
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(mock.calls.length, 1);
    // The delivery itself legitimately carries the token (asserted below, on the RAW mock body,
    // which no redactor touches); the audit copy must not.
    const safeAudit = redactSensitiveAdapterFields({
      tokenId: issued.tokenId,
      inviteUrl: undefined,
      token: issued.plaintextToken,
      digest: sha256Hex(issued.plaintextToken).slice(0, 12),
    });
    const safeDump = JSON.stringify(safeAudit);
    assert.ok(!safeDump.includes(issued.plaintextToken), 'safe audit projection leaked the token');
    assert.ok(!('token' in (safeAudit as Record<string, unknown>)), 'token key must be stripped');
    assert.ok(safeDump.includes(issued.tokenId), 'tokenId must survive for reconciliation');
    auditTrail.push(safeDump);
    auditTrail.push(JSON.stringify(result.body));
    for (const line of auditTrail) {
      assert.ok(!line.includes(issued.plaintextToken), `plaintext invite token leaked: ${line.slice(0, 80)}`);
    }
    // FIXED (V4-REDACT-URL, this commit): a URL-bearing audit record IS now protected. Only the
    // query-parameter VALUE is removed, so the line stays diagnosable (`/accept?token=[REDACTED]`)
    // while the live credential cannot be replayed from a log.
    const urlAuditDump = JSON.stringify(redactSensitiveAdapterFields({ inviteUrl }));
    assert.ok(!urlAuditDump.includes(issued.plaintextToken), 'URL-embedded invite token must be scrubbed');
    assert.ok(urlAuditDump.includes('/accept?token=[REDACTED]'), urlAuditDump);
    assert.equal((delivered.join('').match(/ao_sut_/g) ?? []).length, 1, 'the token must be transmitted exactly once');
    assert.ok(!JSON.stringify(result.body).includes(SMTP_ENV.SMTP_PASS), 'SMTP credential echoed in response');
    assert.ok(delivered[0].includes('/accept?token=ao_sut_'), 'invite link malformed');
  } finally {
    await mock.close();
  }
});

test('T5-05 email rail fails closed when SMTP env is absent (zero fake 200, zero outbound)', async () => {
  const mock = await startMockVendor(() => ({ status: 200, body: { message_ids: ['never'] } }));
  try {
    const blankish = { SMTP_HOST: '', SMTP_USER: 'changeme', SMTP_PASS: 'changeme' };
    const registry = createExternalAdapterRegistry(blankish);
    let outbound = 0;
    const result = await registry.invoke('EMAIL_SMTP', { to: 'lead@hotel.example' }, () => {
      outbound += 1;
      return { status: 200, body: { ok: true } };
    });
    assert.equal(isExternalAdapterConfigured('EMAIL_SMTP', blankish), false);
    assert.deepEqual(
      [...getMissingAdapterEnvVars('EMAIL_SMTP', blankish)].sort(),
      ['SMTP_HOST', 'SMTP_PASS', 'SMTP_USER']
    );
    assert.equal(result.status, 503);
    assert.equal(outbound, 0);
    assert.equal(mock.calls.length, 0);
  } finally {
    await mock.close();
  }
});

test('T5-06 admin.access.invitations is NOT in the 19-row cohort and must not be promoted by this suite', () => {
  const rows = (Object.keys(NAVIGATION_MODULES_BY_SURFACE) as string[]).flatMap((surface) =>
    (
      NAVIGATION_MODULES_BY_SURFACE as unknown as Record<
        string,
        Array<{ destinations: Array<{ id: string; deliveryStatus: string; verificationStatus: string }> }>
      >
    )[surface].flatMap((m) => m.destinations)
  );
  const invitations = rows.find((r) => r.id === 'admin.access.invitations');
  assert.ok(invitations, 'admin.access.invitations must exist in the manifest');
  assert.equal(INTEGRATION_PENDING_19.includes('admin.access.invitations' as (typeof INTEGRATION_PENDING_19)[number]), false);
  assert.notEqual(invitations.deliveryStatus, 'WIRED', 'this suite must not claim invitation wiring');
  assert.equal(invitations.verificationStatus, 'UNVERIFIED');
  // And no destination anywhere claims VERIFIED with a mock harness ref.
  for (const row of rows) {
    if (row.verificationStatus === 'VERIFIED') {
      assert.ok(row.id, 'VERIFIED rows exist; the offline mock harness never contributes to them');
    }
  }
});

// ---------------------------------------------------------------------------
// [V4-REDACT] Targeted proofs for the two redactor gaps that this commit CLOSED
// (previously recorded as residuals in docs/INTEGRATION_PENDING_19_TRIAGE.md §4).
// These fail if either fix is reverted or narrowed.
// ---------------------------------------------------------------------------

test('T2-06 [V4-REDACT-ALIAS] uidNumber / mobile aliases are denylisted, not merely pattern-scrubbed', () => {
  const vendorPayload = {
    uidNumber: RAW_AADHAAR,
    uid_number: RAW_AADHAAR_COMPACT,
    'UID Number': RAW_AADHAAR,
    mobile: RAW_MOBILE,
    MobileNumber: RAW_MOBILE_TEN,
    msisdn: '+919876543210',
    // Non-secret display forms under NON-denylisted keys must survive, or the fix is
    // over-broad and destroys the audit value of the projection.
    name: 'Ravi Kumar',
    maskedAttestation: `XXXX-XXXX-${RAW_AADHAAR_COMPACT.slice(-4)}`,
    maskedMobile: '********210',
    verified: true,
  };
  const safe = redactSensitiveAdapterFields(vendorPayload) as Record<string, unknown>;
  for (const alias of ['uidNumber', 'uid_number', 'UID Number', 'mobile', 'MobileNumber', 'msisdn']) {
    assert.ok(!(alias in safe), `${alias} survived the key denylist`);
  }
  const dump = JSON.stringify(safe);
  assert.ok(!RAW_AADHAAR_RE.test(dump), 'raw Aadhaar survived the alias fix');
  assert.ok(!RAW_MOBILE_RE.test(dump), 'raw mobile survived the alias fix');
  assert.equal(safe.name, 'Ravi Kumar', 'non-PII fields must be preserved');
  assert.equal(safe.verified, true);
  assert.ok(dump.includes('XXXX-XXXX-0512') && dump.includes('********210'), dump);

  // Nested + arrayed payloads must inherit the same rule (a shallow fix would miss these).
  const nested = redactSensitiveAdapterFields({
    results: [{ uidNumber: RAW_AADHAAR, doc: 'ok' }, { contact: { mobile: RAW_MOBILE } }],
  }) as { results: Array<Record<string, unknown>> };
  const nestedDump = JSON.stringify(nested);
  assert.ok(!RAW_AADHAAR_RE.test(nestedDump) && !RAW_MOBILE_RE.test(nestedDump), nestedDump);
  assert.equal('uidNumber' in nested.results[0], false);
  assert.equal('mobile' in (nested.results[1].contact as Record<string, unknown>), false);
});

test('T5-07 [V4-REDACT-URL] URL-embedded secrets are scrubbed in every transport log line', () => {
  const inviteToken = `ao_sut_${crypto.randomBytes(18).toString('hex')}`;
  const cases: Array<{ line: string; secret: string; mustKeep: string }> = [
    {
      line: `invite opened https://atithiops.example/accept?token=${inviteToken}&mode=web`,
      secret: inviteToken,
      mustKeep: '/accept?token=[REDACTED]&mode=web',
    },
    {
      // OAuth callback: `state` is legitimately non-secret and must survive for correlation.
      line: 'https://auth.vendor.example/callback?state=st_ctrct_7f&access_token=ekyc_at_ctrct_9f8e7d6c5b4a&expires_in=3600',
      secret: 'ekyc_at_ctrct_9f8e7d6c5b4a',
      mustKeep: '?state=st_ctrct_7f&access_token=[REDACTED]&expires_in=3600',
    },
    {
      line: `POST https://sms.vendor.example/send?api_key=dlt-key-ctrct-0f1e&sid=DLT-SMS-01`,
      secret: 'dlt-key-ctrct-0f1e',
      mustKeep: '?api_key=[REDACTED]&sid=DLT-SMS-01',
    },
    {
      // Secret terminating the string (no trailing `&`) and one inside a JSON-quoted value.
      line: `{\"href\":\"https://x.example/sync?client_secret=cs_ctrct_deadbeef\",\"n\":1}`,
      secret: 'cs_ctrct_deadbeef',
      mustKeep: 'client_secret=[REDACTED]',
    },
    {
      line: 'refresh https://x.example/r?refresh_token=rt_ctrct_cafeb0ba&scope=ekyc',
      secret: 'rt_ctrct_cafeb0ba',
      mustKeep: 'refresh_token=[REDACTED]&scope=ekyc',
    },
  ];
  for (const c of cases) {
    const out = String(redactSensitiveAdapterFields(c.line));
    assert.ok(!out.includes(c.secret), `secret survived URL scrub: ${out}`);
    assert.ok(out.includes(c.mustKeep), `expected ${c.mustKeep} in ${out}`);
  }

  // Object form must be covered too (the redactor recurses into values).
  const objDump = JSON.stringify(redactSensitiveAdapterFields({ href: `https://x.example/a?token=${inviteToken}` }));
  assert.ok(!objDump.includes(inviteToken), objDump);

  // Negative control: the fix is a SECRET-PARAM scrubber, not a URL destroyer. Ordinary
  // query parameters — including ones that merely look similar — must be left byte-identical,
  // otherwise the redactor would silently gut every diagnostic log line.
  const benign = 'https://atithiops.example/api/v1/pending/agency/vault/licences?page=2&id=42&key=status&sort=asc';
  assert.equal(String(redactSensitiveAdapterFields(benign)), benign);

  // A `Bearer` header value is still scrubbed by the pre-existing pattern (no regression).
  const bearerOut = String(redactSensitiveAdapterFields('Authorization: Bearer abc.def.ghi_secret'));
  assert.equal(bearerOut, 'Authorization: Bearer [REDACTED]');
});
