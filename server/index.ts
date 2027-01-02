/**
 * AtithiOps Stage 4 — Central Pre-Settlement & Webhook API Server Foundation
 *
 * Uses built-in `node:http` + `node:crypto` (zero added dependencies, zero supply-chain bloat).
 * Implements:
 *   - GET  /api/health                -> runtime readiness & payment mode (never exposes secrets)
 *   - POST /api/webhooks/razorpay     -> raw-body HMAC-SHA256 verification (fail-closed when unset)
 *   - POST /api/settlements/evaluate  -> single central gate running evaluateZeroToleranceFraudGate()
 *
 * Security invariants:
 *   - Strict body size cap (1 MB)
 *   - Fail-closed 503 if RAZORPAY_WEBHOOK_SECRET is missing
 *   - Constant-time HMAC comparison via verifyRazorpayWebhookSignature()
 *   - Security headers (nosniff, DENY framing, no-store)
 */

import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import {
  checkPgHealth,
  createPgPool,
  withTenantTx,
  type QueryablePool,
} from './db';
import {
  requireRoles,
  resolveSessionSecret,
  type AuthRole,
} from './auth';
import {
  SPONSOR_TIER_PRICING_PAISE,
  ShiftMessageValidationError,
  appendShiftMessage,
  claimNextPayoutBatch,
  reclaimExpiredPayoutClaims,
  redeemQrTokenAtomic,
  reserveSponsorBudget,
  verifyShiftAccess,
  verifySponsorWalletAccess,
  type SponsorTierCode,
} from './pgRepositories';
import {
  processRazorpayWebhookEvent,
  verifyRazorpayWebhookSignature,
} from './webhooks';
import {
  computeServerKycHash,
  computeWorkerDocHash,
  evaluateZeroToleranceFraudGate,
  normalizeKycDocType,
  type WorkerAssignmentCheck,
} from '../src/domain/fraudGuard';
import {
  MAX_QR_ID_BYTES,
  MAX_QR_TOKEN_LENGTH,
  mintBoundGateQrToken,
  verifyBoundGateQrToken,
} from '../src/domain/geoLocation';
import { evaluateContactChannelPolicy, scanAndRedactMessage } from '../src/domain/commGuard';
import { signFloorOverrideApproval, type SaasTierCode } from '../src/domain/promotions';
import { DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION_REASON, SUBMISSION_UNKNOWN_MARKER } from './payoutWorker';
import {
  authenticateProductRequest,
  createProductApiContext,
  formatMethodAllowList,
  handleProductApiRequest,
  legacyRouteAllowedMethods,
  type ProductRepository,
} from './productApi';
import { createPgProductRepository } from './productPgRepository';
import { createPgAdminMfaService, type AdminMfaService } from './adminMfa';
import { handlePilotOpsRequest } from './pilotOpsApi';
import { handleWaveBRequest } from './waveBApi';
import {handleWaveCClientRead} from './waveCBatch3Api';
import { handleWaveCE2eRequest } from './waveCE2eApi';
import { handleStubGapPackBRequest } from './stubGapPackBApi';
import { handleWaveCRequest } from './waveCApi';
import { handleWaveDRequest } from './waveDApi';
import { handleWaveERequest } from './waveEApi';
import { handleWaveFRequest } from './waveFApi';
import { handleOpsEngineRequest } from './opsEngineApi';
import { handleWaveIRequest } from './waveIApi';
import { handleWaveJRequest } from './waveJApi';
import { handleWaveKRequest } from './waveKApi';
import { handleWaveLRequest } from './waveLApi';
import { handleWaveMRequest } from './waveMApi';
import { handleWaveNRequest } from './waveNApi';
import { handleWaveORequest } from './waveOApi';
import { handleWavePRequest } from './wavePApi';
import { handleWaveQRequest } from './waveQApi';
import { handleWaveRRequest } from './waveRApi';
import { handleWaveSRequest } from './waveSApi';
import { handleWaveURequest } from './waveUApi';
import { handleWaveXRequest } from './waveXApi';
import { handleSchedulingRequest } from './schedulingApi';
import { handleAttendanceCoverageRequest } from './attendanceCoverageApi';
import { handleStandbyReplacementRequest } from './standbyReplacementApi';
import { handleUnifiedApprovalsRequest } from './unifiedApprovalsApi';
import { handleSafetySosRequest } from './safetySosApi';
import { handleFinanceControlsRequest } from './financeControlsApi';
import { handleV4ReportsExportsRequest } from './v4ReportsExportsApi';
// PACK-W80: v4FinalWorkerOpsApi mount (closes the /api/v1/final-ops/worker/* 404 catch-all).
// Auth (401) is enforced inside the router BEFORE any pool access; import order mirrors
// the other v4Final slice mounts (financeControlsApi / v4ReportsExportsApi pattern).
import { handleV4FinalWorkerOpsRequest } from './v4FinalWorkerOpsApi';
import { handleV4FinalAdminOpsRequest } from './v4FinalAdminOpsApi';
import { handleV4FinalAgencyOpsRequest } from './v4FinalAgencyOpsApi';
import { handleV4FinalBuyerOpsRequest } from './v4FinalBuyerOpsApi';
import { handlePendingBuyerRequest } from './v4PendingBuyerApi';
import { handlePendingWorkerRequest } from './v4PendingWorkerApi';
import { handlePendingAgencyRequest } from './v4PendingAgencyApi';
import { handlePendingPublicRequest } from './v4PendingPublicApi';
import { handleStandbyCalloutsRequest } from './standbyCalloutsApi';
import { handleGovernanceSettingsRequest } from './governanceSettingsApi';
import { createGm25Runtime, type Gm25BootstrapPoolLike } from './gm25/gm25Bootstrap';
import { validateSameOriginRequest } from './cookieSession';
import { handleRemainingOps038Route } from './remainingOps038Api';
import { handleStubGapPackARequest } from './stubGapPackAApi';
import { handleWaveCCanonicalEffectsRequest } from './waveCCanonicalEffectsA';
import { handleWaveCCanonicalEffectsBRequest } from './waveCCanonicalEffectsBApi';
import { handleWaveXWithV1Alias } from './v4HubWaveXAlias';
import { createLogger } from './logger';
import {
  parseWhatsAppWebhookPayload,
  sendTemplateMessage,
  verifyMetaWebhookChallenge,
  verifyMetaWebhookSignature,
  type WhatsAppEnv,
} from './whatsappClient';
import {
  MAX_NOTES_ENTRIES,
  MAX_NOTE_STRING_LENGTH,
  MAX_ORDER_AMOUNT_PAISE,
  MAX_RECEIPT_LENGTH,
  MIN_ORDER_AMOUNT_PAISE,
  isRazorpayPaymentsConfigured,
  parseRazorpayPaymentWebhook,
  verifyRazorpayPaymentsWebhook,
  type RazorpayPaymentsEnv,
} from './razorpayPayments';
import {
  InvoicePdfError,
  generateInvoicePdfBytes,
  type GenerateInvoicePdfInput,
} from './invoicePdf';
import { parseIndianMobile } from './phoneValidation';
import { applyV4RuntimeGuards } from './v4RuntimeGuardMiddleware';
// [V4-WIRE-RFC9110] RFC 9110 method-not-allowed observability is built exclusively from audited v4 helper
// modules instead of hand-rolled constants: abuse tiering, privacy-preserving network masking, PII key
// rejection, deterministic webhook backoff and the SLO latency budget. Every import below is executed on a
// cold path (405 / rejected webhook / slow API response) and changes no status, body, auth, MFA or RLS outcome.
import {
  classifyHospitalityRouteTier,
  getTierPolicy,
  type RateLimitTier,
} from './v4RateLimitAndAbusePolicy';
import { maskNetworkPrefix } from './v4SessionPolicyEvaluator';
import { isRejectedPiiKey } from './v4AuditEventDigestChain';
import { computeDeterministicBackoff } from './v4WebhookRetryPolicy';
import { resolveSloThresholds } from './v4SloAndAlertThresholds';
// [V4-WIRE-CORE-T15] Core-lane security libraries: the inbound webhook digest, the rate-limit bucket model
// and the webhook secret-posture probe are all observability-only here — no status code, response body,
// auth decision, MFA gate or RLS query changes.
import { computePayloadSha256 } from './v4InboundEventDeduper';
import { classifyRouteBucket, normalizeRouteForRateLimit } from './v4SlidingWindowRateLimiter';
import { DEFAULT_WEBHOOK_MAX_SKEW_SEC, isNonPlaceholderWebhookSecret } from './v4WebhookCryptoGuard';

function isAuthorizedBearer(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !expectedToken) return false;
  const providedBuf = Buffer.from(authHeader, 'utf8');
  const expectedBuf = Buffer.from(`Bearer ${expectedToken}`, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB hard cap
const MAX_OVERRIDE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days max override approval TTL
const MAX_INTEGRATION_DEDUPE_ENTRIES = 10_000;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
const WHATSAPP_TEMPLATE_NAME_REGEX = /^[a-z0-9_]{1,512}$/;
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const FORBIDDEN_NOTE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const WHATSAPP_SEND_RATE_LIMIT_MAX = 30;
const WHATSAPP_SEND_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_RATE_LIMIT_TENANTS = 10_000;
const KNOWN_STATIC_ROUTES = new Set([
  '/api/health',
  '/api/integrations/whatsapp/webhook',
  '/api/integrations/whatsapp/send',
  '/api/integrations/razorpay/payments/webhook',
  '/api/integrations/razorpay/orders',
  '/api/invoices/draft-pdf',
  '/api/webhooks/razorpay',
  '/api/qr/mint',
  '/api/qr/verify',
  '/api/overrides/sign',
  '/api/settlements/evaluate',
  '/api/chat/sanitize',
  '/api/qr/redeem',
  '/api/payouts/reconcile',
  '/api/payouts/claim',
  '/api/chat/messages',
  '/api/sponsor/reservations',
]);

function normalizeRouteLabel(pathname: string): string {
  if (KNOWN_STATIC_ROUTES.has(pathname)) return pathname;
  if (pathname.startsWith('/api/v1/pilot-ops/')) return '/api/v1/pilot-ops/:route';
  if (pathname.startsWith('/api/v1/marketplace/')) return '/api/v1/marketplace/:route';
  if (pathname.startsWith('/api/v1/trust/')) return '/api/v1/trust/:route';
  if (pathname.startsWith('/api/v1/commercial/')) return '/api/v1/commercial/:route';
  if (pathname.startsWith('/api/v1/governance/')) return '/api/v1/governance/:route';
  if (pathname.startsWith('/api/v1/ops-engine/')) return '/api/v1/ops-engine/:route';
  if (pathname === '/api/v1/disputes/cases' || pathname.startsWith('/api/v1/disputes/cases/')) {
    return '/api/v1/disputes/cases/:route';
  }
  if (pathname === '/api/v1/disputes/appeals' || pathname.startsWith('/api/v1/disputes/appeals/')) {
    return '/api/v1/disputes/appeals/:route';
  }
  if (pathname.startsWith('/api/v1/finance-reports/')) return '/api/v1/finance-reports/:route';
  if (pathname.startsWith('/api/v1/portals/')) return '/api/v1/portals/:portal/:route';
  if (pathname.startsWith('/api/v1/ops-views/')) return '/api/v1/ops-views/:scope/:route';
  if (pathname.startsWith('/api/v1/readiness-views/')) return '/api/v1/readiness-views/:scope/:route';
  if (pathname.startsWith('/api/v1/final-views/')) return '/api/v1/final-views/:scope/:route';
  if (pathname.startsWith('/api/v1/onboarding/')) return '/api/v1/onboarding/:route';
  if (pathname.startsWith('/api/v1/core-ops/')) return '/api/v1/core-ops/:route';
  if (pathname.startsWith('/api/v1/day-one/')) return '/api/v1/day-one/:route';
  if (pathname.startsWith('/api/wave-r/')) return '/api/wave-r/:route';
  if (pathname.startsWith('/api/wave-s/')) return '/api/wave-s/:route';
  if (pathname === '/api/v1/approvals/queue' || pathname.startsWith('/api/v1/approvals/')) {
    return '/api/v1/approvals/:route';
  }
  if (pathname.startsWith('/api/v1/safety/')) return '/api/v1/safety/:route';
  if (pathname.startsWith('/api/v1/')) return '/api/v1/:route';
  return '/:unmatched';
}

// RFC-4122 / RFC-9562 UUID versions 1-7 (rejects 36 hyphens and invalid variant/version nibbles)
const STRICT_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

function recordBoundedKey(set: Set<string>, key: string, maxEntries = MAX_INTEGRATION_DEDUPE_ENTRIES): boolean {
  if (set.has(key)) return true;
  if (set.size >= maxEntries) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(key);
  return false;
}

function validateRazorpayNotes(raw: unknown): { ok: true; notes?: Readonly<Record<string, string>> } | { ok: false } {
  if (raw === undefined) return { ok: true };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false };
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return { ok: false };
  const ownKeys = Object.getOwnPropertyNames(raw);
  if (ownKeys.length > MAX_NOTES_ENTRIES) return { ok: false };
  for (const key of ownKeys) {
    if (FORBIDDEN_NOTE_KEYS.has(key)) return { ok: false };
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_NOTES_ENTRIES) return { ok: false };
  const clean = Object.create(null) as Record<string, string>;
  for (const [k, v] of entries) {
    if (
      FORBIDDEN_NOTE_KEYS.has(k) ||
      !k.trim() ||
      k.length > MAX_NOTE_STRING_LENGTH ||
      CONTROL_CHARS_REGEX.test(k) ||
      typeof v !== 'string' ||
      v.length > MAX_NOTE_STRING_LENGTH ||
      CONTROL_CHARS_REGEX.test(v)
    ) {
      return { ok: false };
    }
    clean[k] = v;
  }
  return { ok: true, notes: clean };
}

function isValidQrIdentifier(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return Buffer.byteLength(trimmed, 'utf8') <= MAX_QR_ID_BYTES;
}

export interface ServerConfig {
  paymentProvider?: string;
  razorpayWebhookSecret?: string;
  /** E18: Bearer API token required for internal mutation/verification endpoints (fail-closed when unset) */
  internalApiToken?: string;
  /** N4 / V14.13: HMAC secret for server-signed short-TTL single-use basement gate QR tokens */
  qrSigningSecret?: string;
  /** V14.13: Server-side pepper for authoritative KYC hash derivation in /api/settlements/evaluate */
  serverKycPepper?: string;
  /** V14.15: HMAC secret for authenticated server-side floor-override signing */
  overrideSigningSecret?: string;
  /** V14.24: Optional PostgreSQL connection string (defaults to process.env.DATABASE_URL) */
  databaseUrl?: string;
  /** V14.24: Optional externally managed PostgreSQL pool (caller retains ownership) */
  pgPool?: QueryablePool;
  /** V14.25: HMAC-SHA256 secret for verified session tokens (defaults to process.env.SESSION_SECRET) */
  sessionSecret?: string;
  /** V14.25: Optional environment override (defaults to process.env.NODE_ENV) */
  nodeEnv?: string;
  /** V14.26: Optional default server-resolved tenant UUID for Razorpay webhooks */
  razorpayWebhookTenantId?: string;
  /** V14.26.1: Optional server-side mapping of Razorpay account_id -> tenant UUID */
  razorpayWebhookTenantMap?: Record<string, string>;
  /** V14.29: Dedicated HMAC secret for /api/v1 product-v1 tokens (distinct from SESSION_SECRET) */
  productSessionSecret?: string;
  /** V14.29: Optional pluggable ProductRepository (defaults to PG16 when pgPool/DATABASE_URL is configured) */
  productRepository?: ProductRepository;
  /** V14.29: Optional dev/test password overrides for non-production in-memory seed */
  productDevPasswordMap?: Record<string, string>;
  /** V14.48: Optional Meta WhatsApp webhook verify token (defaults to process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) */
  whatsappWebhookVerifyToken?: string;
  /** V14.48: Optional Meta WhatsApp App Secret for raw-body HMAC-SHA256 verification */
  whatsappAppSecret?: string;
  /** V14.48.1: Optional Meta WhatsApp Cloud API access token */
  whatsappAccessToken?: string;
  /** V14.48.1: Optional Meta WhatsApp Cloud API phone number ID */
  whatsappPhoneNumberId?: string;
  /** V14.48.1: Optional Meta WhatsApp Business Account ID */
  whatsappWabaId?: string;
  /** V14.48.1: Optional Razorpay Payments webhook secret (strictly RAZORPAY_PAYMENTS_WEBHOOK_SECRET — no legacy fallback) */
  razorpayPaymentsWebhookSecret?: string;
  /** V14.48: Optional Razorpay Payments Key ID for order creation */
  razorpayKeyId?: string;
  /** V14.48: Optional Razorpay Payments Key Secret for order creation */
  razorpayKeySecret?: string;
  /** V14.48: Optional log level override (defaults to process.env.LOG_LEVEL, or 'silent' in test) */
  logLevel?: string;
  /** V4-08F.1: Optional injected AdminMfaService for unit/integration testing */
  adminMfaService?: AdminMfaService;
  /** V4-08F.1: Optional explicit MFA encryption key material */
  adminMfaEncKey?: string;
  /** V4-08F.1: Optional override for ADMIN MFA step-up enforcement */
  enforceAdminMfaStepUp?: boolean;
  /** Public GM25 intake trusts X-Forwarded-* only from these exact proxy socket IPs.
   * The proxy must overwrite forwarding headers, not append client-supplied values. */
  gm25TrustedProxyIps?: readonly string[];
  /** V4-08F.1: Optional clock injection forwarded into ProductApiContext */
  nowMs?: () => number;
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    ...(extraHeaders ?? {}),
  });
  res.end(payload);
}

// ---------------------------------------------------------------------------
// [V4-WIRE-RFC9110] RFC 9110 §15.5.6 / §9.3.1 — method-allow registry and 405 `Allow` safety net
// ---------------------------------------------------------------------------

/**
 * Every path family this entry answers directly, mapped to exactly the methods its handler accepts.
 * The rows mirror the `method === '<M>' && url === '<path>'` guard sites inside
 * `createAtithiOpsRequestListener` one-for-one; `server/v4MethodAllowContract.test.ts` re-derives the
 * guard sites from this file's source and proves the table cannot drift.
 */
export const TOP_LEVEL_ROUTE_METHODS: ReadonlyArray<{ readonly pattern: RegExp; readonly allow: readonly string[] }> = [
  { pattern: /^\/api\/v1\/public\/csrf$/, allow: ['GET'] },
  { pattern: /^\/api\/health$/, allow: ['GET'] },
  // WhatsApp webhook: GET answers the Meta challenge, POST ingests signed events.
  { pattern: /^\/api\/integrations\/whatsapp\/webhook$/, allow: ['GET', 'POST'] },
  { pattern: /^\/api\/integrations\/whatsapp\/send$/, allow: ['POST'] },
  { pattern: /^\/api\/integrations\/razorpay\/payments\/webhook$/, allow: ['POST'] },
  { pattern: /^\/api\/integrations\/razorpay\/orders$/, allow: ['POST'] },
  { pattern: /^\/api\/invoices\/draft-pdf$/, allow: ['POST'] },
  { pattern: /^\/api\/webhooks\/razorpay$/, allow: ['POST'] },
  { pattern: /^\/api\/qr\/mint$/, allow: ['POST'] },
  { pattern: /^\/api\/qr\/verify$/, allow: ['POST'] },
  { pattern: /^\/api\/qr\/redeem$/, allow: ['POST'] },
  { pattern: /^\/api\/overrides\/sign$/, allow: ['POST'] },
  { pattern: /^\/api\/settlements\/evaluate$/, allow: ['POST'] },
  { pattern: /^\/api\/chat\/sanitize$/, allow: ['POST'] },
  { pattern: /^\/api\/chat\/messages$/, allow: ['POST'] },
  { pattern: /^\/api\/payouts\/reconcile$/, allow: ['GET'] },
  { pattern: /^\/api\/payouts\/claim$/, allow: ['POST'] },
  { pattern: /^\/api\/sponsor\/reservations$/, allow: ['POST'] },
];

/**
 * Delegated routers whose accepted methods are verified from their own source but which do not advertise
 * `Allow` themselves. Only rows proven against a real socket by `server/v4MethodAllowContract.test.ts` may
 * live here — an unverified guess is never emitted, because an inaccurate `Allow` is worse than an absent one.
 * (`server/attendanceCoverageApi.ts`: `handleAttendanceCoverageRequest` answers 405 for any method that is
 * not GET on exactly these two path families, before principal resolution.)
 */
export const DELEGATED_ROUTE_METHODS: ReadonlyArray<{ readonly pattern: RegExp; readonly allow: readonly string[] }> = [
  { pattern: /^\/api\/v1\/venues\/coverage$/, allow: ['GET'] },
  { pattern: /^\/api\/v1\/bookings\/[^/]+\/attendance-summary$/, allow: ['GET'] },
];

/**
 * Audited API latency budget (p95 warn) resolved once at module load from `v4SloAndAlertThresholds`, so the
 * request log tags slow responses against the same number the SLO contract test suite asserts on.
 */
const SLO_LATENCY_BUDGET_MS = resolveSloThresholds().p95WarnMs;

/**
 * Accepted methods for a path this server knows, or `null` for an unknown family.
 * Exported so contract tests (and the router itself) read one source of truth.
 */
export function serverRouteAllowedMethods(pathname: string): readonly string[] | null {
  for (const route of TOP_LEVEL_ROUTE_METHODS) {
    if (route.pattern.test(pathname)) return route.allow;
  }
  for (const route of DELEGATED_ROUTE_METHODS) {
    if (route.pattern.test(pathname)) return route.allow;
  }
  return legacyRouteAllowedMethods(pathname);
}

function allowHeaderValueForPath(pathname: string): string | null {
  const allow = serverRouteAllowedMethods(pathname);
  return allow ? formatMethodAllowList(allow) : null;
}

/** True when a `writeHead` argument list already carries an explicit `allow` header (any casing). */
function writeHeadCarriesAllow(args: readonly unknown[]): boolean {
  for (const arg of args) {
    if (!arg || typeof arg !== 'object') continue;
    for (const key of Object.keys(arg as Record<string, unknown>)) {
      if (key.toLowerCase() === 'allow') return true;
    }
  }
  return false;
}

/**
 * Guarantees RFC 9110 §15.5.6 on the wire for every registered path family: if any handler answers 405 for
 * this request without setting `Allow`, the value derived from the method-allow registry is attached.
 * A handler that already set `Allow` is never overridden, and paths with no verified registry row are left
 * untouched (the header is never invented). Installed once per `/api/` request; zero cost for other routes.
 */
function attachMethodAllowSafetyNet(res: ServerResponse, pathname: string): void {
  const allowValue = allowHeaderValueForPath(pathname);
  if (!allowValue) return;
  const originalWriteHead = res.writeHead as unknown as (
    this: ServerResponse,
    ...args: unknown[]
  ) => ServerResponse;
  const patchedWriteHead = function patched(this: ServerResponse, ...args: unknown[]): ServerResponse {
    const statusCode = typeof args[0] === 'number' ? args[0] : this.statusCode;
    if (statusCode === 405 && !writeHeadCarriesAllow(args) && !this.hasHeader('Allow')) {
      this.setHeader('Allow', allowValue);
    }
    return originalWriteHead.apply(this, args);
  } as unknown as typeof res.writeHead;
  res.writeHead = patchedWriteHead;
}

/**
 * Cold-path security telemetry for a 405, composed only from audited v4 helpers. Returns privacy-safe fields
 * that never alter the response: the abuse-policy tier for the route, its declared window, and a /16 (or /48)
 * network prefix instead of a client address. Every key passes `isRejectedPiiKey` before it is emitted.
 */
function buildMethodNotAllowedAuditFields(
  tier: RateLimitTier,
  maskedNetworkPrefix: string,
  allow: readonly string[],
  method: string,
  pathname: string
): Record<string, string> {
  const policy = getTierPolicy(tier);
  const candidate: Record<string, string> = {
    abuseTier: tier,
    abuseWindowSec: String(policy.windowSec),
    abuseMaxRequests: String(policy.maxRequests),
    // [V4-WIRE-CORE-T15] The security-bucket vocabulary the limiter itself uses, so a 405 log line can be
    // correlated with limiter metrics instead of only with the hospitality tier. `normalizeRouteForRateLimit`
    // strips the query string and canonicalises id segments, so no request data reaches the log.
    rateBucket: classifyRouteBucket(pathname, method),
    rateLimitKey: normalizeRouteForRateLimit(pathname),
    clientNetPrefix: maskedNetworkPrefix,
    allowedMethods: formatMethodAllowList(allow),
    attemptedMethod: method,
  };
  const safe: Record<string, string> = {};
  for (const key of Object.keys(candidate)) {
    if (isRejectedPiiKey(key)) continue;
    safe[key] = candidate[key];
  }
  return safe;
}

/**
 * [V4-WIRE-RFC9110] Deterministic provider-retry hint for a rejected signed webhook delivery. Computed from
 * `v4WebhookRetryPolicy` (attempt 1 of the audited backoff) with a seed derived from the payload digest, so
 * repeated rejections of the same provider event surface the same retry window in logs and no request
 * identifier can change it. Observability only — the HTTP response is untouched.
 */
function webhookRetryHint(
  rawBody: Buffer,
  requestPath: string,
  configuredSecret: string
): Record<string, string> {
  // Same function the inbound event deduper uses for its replay keys, so a rejection log line and a dedupe
  // record for the same delivery carry the same digest by construction.
  const payloadDigest = computePayloadSha256(rawBody);
  const backoff = computeDeterministicBackoff({ attempt: 1, seedKey: `${requestPath}:${payloadDigest}` });
  return {
    payloadDigest16: payloadDigest.slice(0, 16),
    retryDelayMs: String(backoff.delayMs),
    retryWindowMs: `${backoff.jitterMinMs}-${backoff.jitterMaxMs}`,
    // [V4-WIRE-CORE-T15] Distinguishes "provider signed with a key we do not trust" from "operator deployed a
    // placeholder secret", which is the difference between an incident and an attack. The response is unchanged.
    secretPosture: isNonPlaceholderWebhookSecret(configuredSecret) ? 'NON_PLACEHOLDER' : 'PLACEHOLDER_OR_MISSING',
    skewPolicySec: String(DEFAULT_WEBHOOK_MAX_SKEW_SEC),
  };
}

/**
 * P2-04: Maps PostgreSQL SQLSTATE codes to safe HTTP statuses and business error codes.
 * Never leaks raw SQL, table names, constraint names, or driver messages.
 */
export function mapPgErrorToHttp(err: unknown): { status: number; error: string } | null {
  if (!err || typeof err !== 'object' || !('code' in err)) return null;
  const code = (err as { code?: unknown }).code;
  if (typeof code !== 'string') return null;
  switch (code) {
    case '23505':
      return { status: 409, error: 'RESOURCE_CONFLICT' };
    case '23503':
      return { status: 404, error: 'REFERENCED_RESOURCE_NOT_FOUND' };
    case '23514':
      return { status: 400, error: 'CONSTRAINT_VIOLATION' };
    case '22P02':
      return { status: 400, error: 'INVALID_IDENTIFIER_FORMAT' };
    case '42501':
      return { status: 403, error: 'ACCESS_DENIED' };
    default:
      return null;
  }
}

function readRawBodyBytes(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;
    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        aborted = true;
        // F-01 FIX: Drain stream cleanly with req.resume() so keep-alive sockets never wedge!
        req.resume();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!aborted) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  return (await readRawBodyBytes(req)).toString('utf8');
}

/** GM25 repositories use transaction-local tenant context; the adapter ensures every
 * transaction also runs under the restricted role, never the connection owner. */
function restrictedGm25Pool(pool: QueryablePool): Gm25BootstrapPoolLike {
  const connect = async () => {
    const client = await pool.connect();
    return {
      async query<R>(sql: string, values?: readonly unknown[]) {
        const result = await client.query(sql, values ? [...values] : undefined);
        if (sql.trim().toUpperCase() === 'BEGIN') {
          await client.query('SET LOCAL ROLE app_runtime');
        }
        return { rows: result.rows as R[], rowCount: result.rowCount };
      },
      release: (err?: Error | boolean) => client.release(err),
    };
  };
  return {
    connect,
    async query<R>(sql: string, values?: readonly unknown[]) {
      const client = await connect();
      let releaseError: Error | undefined;
      try {
        await client.query('BEGIN');
        const result = await client.query<R>(sql, values);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try { await client.query('ROLLBACK'); }
        catch { releaseError = new Error('ROLLBACK_FAILED'); }
        throw err;
      } finally { client.release(releaseError); }
    },
    end: () => pool.end(),
  };
}

type AtithiOpsRequestListener = http.RequestListener & { shutdown(): Promise<void> };

export function createAtithiOpsRequestListener(config?: ServerConfig): AtithiOpsRequestListener {
  const paymentMode = config?.paymentProvider ?? process.env.PAYMENT_PROVIDER ?? 'UNCONFIGURED';
  const webhookSecret = config?.razorpayWebhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET ?? '';
  const internalApiToken = config?.internalApiToken ?? process.env.INTERNAL_API_TOKEN ?? '';
  const qrSigningSecret = config?.qrSigningSecret ?? process.env.QR_SIGNING_SECRET ?? '';
  const serverKycPepper = config?.serverKycPepper ?? process.env.SERVER_KYC_PEPPER ?? '';
  const overrideSigningSecret = config?.overrideSigningSecret ?? process.env.OVERRIDE_SIGNING_SECRET ?? '';
  const webhookTenantId = config?.razorpayWebhookTenantId ?? process.env.RAZORPAY_WEBHOOK_TENANT_ID ?? '';
  let webhookTenantMap: Record<string, string> = {};
  if (config?.razorpayWebhookTenantMap) {
    webhookTenantMap = { ...config.razorpayWebhookTenantMap };
  } else if (process.env.RAZORPAY_WEBHOOK_TENANT_MAP?.trim()) {
    try {
      const parsedMap = JSON.parse(process.env.RAZORPAY_WEBHOOK_TENANT_MAP) as unknown;
      if (parsedMap && typeof parsedMap === 'object' && !Array.isArray(parsedMap)) {
        for (const [k, v] of Object.entries(parsedMap as Record<string, unknown>)) {
          if (typeof v === 'string') {
            webhookTenantMap[k] = v;
          }
        }
      }
    } catch {
      webhookTenantMap = {};
    }
  }
  const hasWebhookTenantMap = Object.keys(webhookTenantMap).length > 0;
  const nodeEnv = config?.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const sessionSecret = resolveSessionSecret(config?.sessionSecret, nodeEnv);
  const databaseUrl = config?.databaseUrl ?? process.env.DATABASE_URL ?? '';
  const hasPgConfig = Boolean(config?.pgPool) || databaseUrl.trim().length > 0;
  if (nodeEnv === 'production' && !hasPgConfig) {
    throw new Error('DATABASE_URL_REQUIRED_IN_PRODUCTION');
  }
  const activePgPool: QueryablePool | null =
    config?.pgPool ?? (databaseUrl.trim().length > 0 ? createPgPool({ connectionString: databaseUrl }) : null);
  const dbMode: 'postgres' | 'memory' = activePgPool ? 'postgres' : 'memory';
  const productRepository: ProductRepository | undefined =
    config?.productRepository ?? (activePgPool ? createPgProductRepository(activePgPool) : undefined);
  const productApiCtx = createProductApiContext({
    productSessionSecret: config?.productSessionSecret,
    engineSessionSecret: sessionSecret,
    qrSigningSecret: config?.qrSigningSecret,
    nodeEnv,
    repository: productRepository,
    devPasswordMap: config?.productDevPasswordMap,
    adminMfaService: config?.adminMfaService,
    adminMfaEncKey: config?.adminMfaEncKey,
    enforceAdminMfaStepUp: config?.enforceAdminMfaStepUp,
    nowMs: config?.nowMs,
    adminMfaServiceFactory:
      activePgPool && !config?.adminMfaService
        ? (keyMaterial) => createPgAdminMfaService({ pool: activePgPool, keyMaterial, txRole: 'app_runtime' })
        : undefined,
  });
  const normalizeProxyIp = (ip: string) => ip.trim().toLowerCase().replace(/^::ffff:/, '');
  const trustedGm25Proxies = new Set(
    (config?.gm25TrustedProxyIps ?? (process.env.GM25_TRUSTED_PROXY_IPS ?? '').split(','))
      .map(normalizeProxyIp).filter(ip => isIP(ip) !== 0)
  );
  const sanitizePublicForwardingHeaders = (req: IncomingMessage) => {
    const peer = normalizeProxyIp(req.socket.remoteAddress ?? '');
    // An untrusted direct caller must not choose either its rate-limit bucket
    // or expected origin through forwarding headers. A trusted proxy supplies
    // exactly one canonical client IP; a chain is ambiguous and ignored.
    if (!trustedGm25Proxies.has(peer)) {
      delete req.headers['x-forwarded-for'];
      delete req.headers['x-forwarded-host'];
      delete req.headers['x-forwarded-proto'];
    } else {
      const forwarded = req.headers['x-forwarded-for'];
      if (typeof forwarded !== 'string' || !isIP(normalizeProxyIp(forwarded))) {
        req.headers['x-forwarded-for'] = '';
      } else {
        req.headers['x-forwarded-for'] = normalizeProxyIp(forwarded);
      }
      for (const name of ['x-forwarded-host', 'x-forwarded-proto'] as const) {
        const value = req.headers[name];
        if (typeof value !== 'string' || value.includes(',')) delete req.headers[name];
      }
    }
  };
  const policyPeer = (req: IncomingMessage) => {
    const socketPeer = normalizeProxyIp(req.socket.remoteAddress ?? '');
    if (!trustedGm25Proxies.has(socketPeer)) return socketPeer;
    const forwarded = req.headers['x-forwarded-for'];
    return typeof forwarded === 'string' && isIP(normalizeProxyIp(forwarded)) ? normalizeProxyIp(forwarded) : '';
  };
  const adminIpAllowed = async (req: IncomingMessage, tenantId: string) => {
    if (!activePgPool) return true;
    const peer = policyPeer(req);
    return withTenantTx(activePgPool, {tenantId, role:'app_runtime'}, async db => {
      const rule=(await db.query(`SELECT rule_state,network FROM atithi_product_v1.wave_c_ip_versions
        ORDER BY version DESC LIMIT 1`)).rows[0];
      if (rule?.rule_state !== 'ENABLED') return true;
      if (!isIP(peer)) return false;
      return (await db.query('SELECT $1::inet <<= $2::cidr AS allowed',[peer,rule.network])).rows[0]?.allowed===true;
    });
  };
  productApiCtx.authorizeAdminLogin = adminIpAllowed;
  const gm25Tenant = process.env.GM25_TENANT_ID?.trim();
  const validGm25Tenant = gm25Tenant && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(gm25Tenant)
    ? gm25Tenant : undefined;
  // Public intake and settlement must be bound to a deployment tenant, never one supplied by a caller.
  const publicCsrfCookieName = '__Host-ao_public_csrf';
  const publicCsrfSecret = productApiCtx.productSessionSecret;
  const csrfMac = (nonce: string) => crypto.createHmac('sha256', publicCsrfSecret)
    .update('gm25-public-csrf:v1:' + nonce).digest('base64url');
  const verifyPublicCsrf = (token: string, req: IncomingMessage): boolean => {
    const cookies = (req.headers.cookie ?? '').split(';').map(part => part.trim())
      .filter(part => part.startsWith(publicCsrfCookieName + '='));
    if (cookies.length !== 1 || !publicCsrfSecret) return false;
    const nonce = cookies[0].slice(publicCsrfCookieName.length + 1);
    const match = /^([A-Za-z0-9_-]{43})\.([0-9]{13})$/.exec(nonce);
    if (!match || Number(match[2]) < Date.now() || Number(match[2]) > Date.now() + 600_000) return false;
    const expected = Buffer.from(csrfMac(nonce));
    const provided = Buffer.from(token);
    return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
  };
  const gm25Runtime = createGm25Runtime({
    env: { ...process.env, NODE_ENV: nodeEnv },
    pool: activePgPool && validGm25Tenant ? restrictedGm25Pool(activePgPool) : null,
    tenantId: validGm25Tenant,
    setTenantRlsContext: true,
    verifyCsrfToken: verifyPublicCsrf,
    pingDb: async () => Boolean(activePgPool && (await checkPgHealth(activePgPool)).ok),
    closePoolOnShutdown: false,
  });
  let shutdownPromise: Promise<void> | undefined;
  const shutdown = () => shutdownPromise ??= (async () => {
    await gm25Runtime.shutdown();
    if (activePgPool && !config?.pgPool) await activePgPool.end();
  })();
  // Bounded in-memory replay guard keyed globally by jti and scoped by tenant (adapter ready for PG16 qr_token_redemptions)
  const redeemedGlobalJtis = new Map<string, number>();
  const redeemedTenantJtis = new Map<string, number>();

  const pruneExpiredJtis = (nowMs: number) => {
    for (const [k, exp] of redeemedGlobalJtis) {
      if (exp <= nowMs) redeemedGlobalJtis.delete(k);
    }
    for (const [k, exp] of redeemedTenantJtis) {
      if (exp <= nowMs) redeemedTenantJtis.delete(k);
    }
  };

  const whatsappVerifyToken =
    config?.whatsappWebhookVerifyToken ?? process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '';
  const whatsappAppSecret =
    config?.whatsappAppSecret ?? process.env.WHATSAPP_APP_SECRET ?? '';
  // Pass only explicit WhatsApp env vars (never spread process.env)
  const whatsappEnv: WhatsAppEnv = {
    WHATSAPP_ACCESS_TOKEN: config?.whatsappAccessToken ?? process.env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: config?.whatsappPhoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID,
    WHATSAPP_WABA_ID: config?.whatsappWabaId ?? process.env.WHATSAPP_WABA_ID,
    WHATSAPP_API_VERSION: process.env.WHATSAPP_API_VERSION,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN:
      config?.whatsappWebhookVerifyToken ?? process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    WHATSAPP_APP_SECRET: config?.whatsappAppSecret ?? process.env.WHATSAPP_APP_SECRET,
    WHATSAPP_SANDBOX_MODE: process.env.WHATSAPP_SANDBOX_MODE,
    WHATSAPP_PRODUCTION_ENABLED: process.env.WHATSAPP_PRODUCTION_ENABLED,
    WHATSAPP_SANDBOX_ALLOWLIST: process.env.WHATSAPP_SANDBOX_ALLOWLIST,
  };
  // H-10: Require dedicated RAZORPAY_PAYMENTS_WEBHOOK_SECRET explicitly — never fall back to legacy RAZORPAY_WEBHOOK_SECRET
  const razorpayPaymentsWebhookSecret =
    config?.razorpayPaymentsWebhookSecret ??
    process.env.RAZORPAY_PAYMENTS_WEBHOOK_SECRET ??
    '';
  // Pass only the 3 required Razorpay env vars (never spread process.env)
  const razorpayPaymentsEnv: RazorpayPaymentsEnv = {
    RAZORPAY_KEY_ID: config?.razorpayKeyId ?? process.env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: config?.razorpayKeySecret ?? process.env.RAZORPAY_KEY_SECRET,
    RAZORPAY_PAYMENTS_WEBHOOK_SECRET:
      config?.razorpayPaymentsWebhookSecret ?? process.env.RAZORPAY_PAYMENTS_WEBHOOK_SECRET,
  };
  // H-04/H-05/H-14/H-17: Bounded in-process replay/in-flight sets & per-tenant rate limiter
  const seenWhatsAppIdempotencyKeys = new Set<string>();
  const inFlightWhatsAppIdempotencyKeys = new Set<string>();
  const seenWhatsAppWebhookKeys = new Set<string>();
  const seenRazorpayPaymentWebhookKeys = new Set<string>();
  const whatsappSendRateBuckets = new Map<string, { count: number; windowStartMs: number }>();

  const isDurableWebhookStoreRequired = (): boolean =>
    nodeEnv === 'production' || process.env.REQUIRE_DURABLE_WEBHOOK_STORE === 'true';

  const checkWhatsAppSendRateLimit = (
    tenantId: string,
    nowMs: number
  ): { allowed: true } | { allowed: false; retryAfterSec: number } => {
    const existing = whatsappSendRateBuckets.get(tenantId);
    if (!existing || nowMs - existing.windowStartMs >= WHATSAPP_SEND_RATE_LIMIT_WINDOW_MS) {
      if (!existing && whatsappSendRateBuckets.size >= MAX_RATE_LIMIT_TENANTS) {
        const oldest = whatsappSendRateBuckets.keys().next().value;
        if (oldest !== undefined) whatsappSendRateBuckets.delete(oldest);
      }
      whatsappSendRateBuckets.set(tenantId, { count: 1, windowStartMs: nowMs });
      return { allowed: true };
    }
    if (existing.count >= WHATSAPP_SEND_RATE_LIMIT_MAX) {
      const retryAfterMs = Math.max(
        1000,
        WHATSAPP_SEND_RATE_LIMIT_WINDOW_MS - (nowMs - existing.windowStartMs)
      );
      return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
    }
    existing.count += 1;
    return { allowed: true };
  };

  const logger = createLogger({
    level: config?.logLevel ?? (nodeEnv === 'test' ? 'silent' : (process.env.LOG_LEVEL ?? 'info')),
  });

  const authenticateDurableRoles = async (
    req: IncomingMessage,
    allowedRoles: readonly AuthRole[]
  ): Promise<
    | { ok: true; ctx: { sub: string; tenantId: string; role: AuthRole } }
    | { ok: false; status: 401 | 403; error: string }
  > => {
    const auth = await authenticateProductRequest(req, productApiCtx);
    if (!auth.ok) {
      return { ok: false, status: auth.status, error: auth.error };
    }
    const roleCheck = requireRoles(
      {
        sub: auth.claims.sub,
        tenantId: auth.claims.tenantId,
        role: auth.claims.role,
        exp: auth.claims.exp,
      },
      allowedRoles
    );
    if (!roleCheck.ok) {
      return { ok: false, status: roleCheck.status, error: roleCheck.error };
    }
    return {
      ok: true,
      ctx: {
        sub: auth.claims.sub,
        tenantId: auth.claims.tenantId,
        role: auth.claims.role,
      },
    };
  };

  const requestListener: http.RequestListener = async (req, res) => {
    if (!applyV4RuntimeGuards(req, res)) return;
    const startMs = Date.now();
    // H-09: Use a single server-generated UUID for both X-Request-Id response header and logger reqId.
    // Never trust the untrusted inbound X-Request-Id header: always mint a fresh UUID so client-supplied
    // identifiers cannot leak into logs or responses (the guard's safe-echo is overridden here).
    const reqId = crypto.randomUUID();
    res.setHeader('X-Request-Id', reqId);
    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    let url = '/';
    try {
      url = new URL(rawUrl, 'http://127.0.0.1').pathname;
    } catch {
      url = rawUrl.split('?')[0] || '/';
    }
    const routeLabel = normalizeRouteLabel(url);
    // RFC 9110 §15.5.6 safety net: any 405 this request produces for a registered path family carries an
    // accurate `Allow`, even if the answering handler forgot to set one. Handlers that set `Allow` themselves
    // are never overridden, and unknown families are never given an invented value.
    if (url.startsWith('/api/')) attachMethodAllowSafetyNet(res, url);
    res.on('finish', () => {
      const durationMs = Date.now() - startMs;
      const fields: Record<string, unknown> = {
        reqId,
        method,
        route: routeLabel,
        statusCode: res.statusCode,
        durationMs,
      };
      // Cold-path enrichment only: 405s emit privacy-safe abuse telemetry, and API responses that blow the
      // audited p95 warn budget are tagged so a latency regression is visible in the request log itself.
      if (res.statusCode === 405) {
        Object.assign(
          fields,
          buildMethodNotAllowedAuditFields(
            classifyHospitalityRouteTier(method, url),
            maskNetworkPrefix(policyPeer(req)),
            serverRouteAllowedMethods(url) ?? [],
            method,
            url
          )
        );
      } else if (durationMs > SLO_LATENCY_BUDGET_MS && url.startsWith('/api/')) {
        fields.sloBudgetMs = SLO_LATENCY_BUDGET_MS;
        fields.sloBudgetExceeded = true;
      }
      logger.info(fields, 'http_request');
    });

    try {
      if (method === 'GET' && url === '/api/v1/public/csrf') {
        if (!publicCsrfSecret) { sendJson(res, 503, { error: 'CSRF_UNCONFIGURED' }); return; }
        const current=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(publicCsrfCookieName+'='));
        if(current.length===1){const existing=current[0].slice(publicCsrfCookieName.length+1);if(verifyPublicCsrf(csrfMac(existing),req)){sendJson(res,200,{csrfToken:csrfMac(existing)});return;}}
        const nonce = crypto.randomBytes(32).toString('base64url') + '.' + (Date.now() + 600_000);
        sendJson(res, 200, { csrfToken: csrfMac(nonce) }, {
          'Set-Cookie': publicCsrfCookieName + '=' + nonce + '; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600',
        });
        return;
      }
      const isPublicIntake = url === '/api/v1/public/demo-requests' || url === '/api/v1/public/support-tickets';
      const isWaveCPublicApplication = url === '/api/v1/wave-c-bindings/public/agencies/apply' || url === '/api/v1/wave-c-bindings/public/access/invite';
      if (url.startsWith('/api/')) sanitizePublicForwardingHeaders(req);
      if ((isPublicIntake || isWaveCPublicApplication) && method === 'POST' && !validateSameOriginRequest(req, { nodeEnv, allowedOrigins: productApiCtx.allowedOrigins }).ok) {
        sendJson(res, 403, { error: 'ORIGIN_FORBIDDEN' });
        return;
      }
      // Shared policy gate runs before the legacy and isolated product adapters.
      // Authentication still belongs to each handler; unauthorized requests retain its error contract.
      // Session exit and worker emergency recording/acknowledgement remain reachable during maintenance.
      const isSessionExit = method === 'POST' && (url === '/api/v1/auth/logout' ||
        url === '/api/v1/auth/sessions/revoke-others' || /^\/api\/v1\/auth\/sessions\/sess_[0-9a-f]{16}\/revoke$/i.test(url));
      const isEmergency = method === 'POST' && (url === '/api/v1/safety/sos' ||
        /^\/api\/v1\/safety\/sos\/[0-9a-f-]{36}\/ack$/i.test(url) ||
        url === '/api/v1/wave-c-bindings/worker/safety/emergency' || /^\/api\/v1\/stub-gap-pack-b\/sos\/[0-9a-f-]{36}\/(ack|escalate)$/i.test(url));
      if (activePgPool && url.startsWith('/api/') && !isSessionExit &&
          url !== '/api/v1/auth/login' && (req.headers.authorization || req.headers.cookie?.includes('__Host-ao_session='))) {
        const auth = await authenticateProductRequest(req, productApiCtx);
        if (auth.ok) {
          if (auth.claims.role === 'ADMIN' && !(await adminIpAllowed(req, auth.claims.tenantId))) {
            sendJson(res,403,{error:'IP_RULE_DENIED',code:'IP_RULE_DENIED'}); return;
          }
          if (auth.claims.role !== 'ADMIN' && !isEmergency && !url.startsWith('/api/v1/auth/') &&
              !['GET','HEAD','OPTIONS'].includes(method)) {
            const maintenance = await withTenantTx(activePgPool,{tenantId:auth.claims.tenantId,role:'app_runtime'},async db =>
              (await db.query(`SELECT 1 FROM (SELECT maintenance_state,ends_at FROM
                atithi_product_v1.wave_c_maintenance_versions ORDER BY version DESC LIMIT 1) p
                WHERE p.maintenance_state='MAINTENANCE' AND p.ends_at>=current_date`)).rowCount);
            if (maintenance) {sendJson(res,503,{error:'MAINTENANCE',code:'MAINTENANCE'});return;}
          }
        }
      }

      if ((url.startsWith('/api/v1/gm25/') || isPublicIntake || url === '/api/v1/webhooks/razorpayx-settlement') &&
          await gm25Runtime.handleRequest(req, res)) {
        return;
      }

      if (method === 'GET' && url === '/api/health') {
        if (!activePgPool) {
          sendJson(res, 200, {
            status: 'ok',
            service: 'atithiops-api',
            paymentMode,
            webhookSecretConfigured: webhookSecret.length > 0,
            dbMode,
            databaseConnected: false,
          });
          return;
        }
        const dbHealth = await checkPgHealth(activePgPool);
        if (!dbHealth.ok) {
          sendJson(res, 503, {
            status: 'degraded',
            service: 'atithiops-api',
            paymentMode,
            webhookSecretConfigured: webhookSecret.length > 0,
            dbMode,
            databaseConnected: false,
            dbHealth,
          });
          return;
        }
        sendJson(res, 200, {
          status: 'ok',
          service: 'atithiops-api',
          paymentMode,
          webhookSecretConfigured: webhookSecret.length > 0,
          dbMode,
          databaseConnected: true,
          dbHealth,
        });
        return;
      }

      if (
        url.startsWith('/api/v1/pilot-ops/') &&
        (await handleWaveBRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/pilot-ops/') &&
        (await handlePilotOpsRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (url.startsWith('/api/v1/stub-gap-pack-b/') && await handleStubGapPackBRequest(req,res,{pool:activePgPool,productApiCtx})) return;
      if (url.startsWith('/api/v1/wave-c-client/') && await handleWaveCClientRead(req,res,activePgPool)) return;
      if (url.startsWith('/api/v1/wave-c-bindings/') && await handleWaveCE2eRequest(req,res,{pool:activePgPool,productApiCtx,publicTenantId:validGm25Tenant,publicScope:(r)=>{
        const cookies=(r.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(publicCsrfCookieName+'='));
        if(cookies.length!==1)return null;const nonce=cookies[0].slice(publicCsrfCookieName.length+1),match=/^([A-Za-z0-9_-]{43})\.([0-9]{13})$/.exec(nonce);
        if(!match||!verifyPublicCsrf(csrfMac(nonce),r))return null;
        if(r.method==='POST'&&(typeof r.headers['x-csrf-token']!=='string'||!verifyPublicCsrf(r.headers['x-csrf-token'],r)))return null;
        return computePayloadSha256(nonce);
      }})) return;

      if (
        url.startsWith('/api/v1/marketplace/') &&
        (await handleWaveCRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/trust/') &&
        (await handleWaveDRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/commercial/') &&
        (await handleWaveERequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/governance/') &&
        (await handleWaveFRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/ops-engine/') &&
        (await handleOpsEngineRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        (url === '/api/v1/disputes/cases' ||
          url.startsWith('/api/v1/disputes/cases/') ||
          url === '/api/v1/disputes/appeals' ||
          url.startsWith('/api/v1/disputes/appeals/')) &&
        (await handleWaveIRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/finance-reports/') &&
        (await handleWaveJRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/portals/') &&
        (await handleWaveKRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/ops-views/') &&
        (await handleWaveLRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/readiness-views/') &&
        (await handleWaveMRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/final-views/') &&
        (await handleWaveNRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/onboarding/') &&
        (await handleWaveORequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/core-ops/') &&
        (await handleWavePRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/day-one/') &&
        (await handleWaveQRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/wave-r/') &&
        (await handleWaveRRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/wave-s/') &&
        (await handleWaveSRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/wave-u/') &&
        (await handleWaveURequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/wave-x/') &&
        (await handleWaveXRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        (url === '/api/v1/schedule/calendar' ||
          url.startsWith('/api/v1/schedule/changes/') ||
          (url.startsWith('/api/v1/bookings/') && url.endsWith('/schedule-changes'))) &&
        (await handleSchedulingRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        (url === '/api/v1/venues/coverage' ||
          (url.startsWith('/api/v1/bookings/') && url.endsWith('/attendance-summary'))) &&
        (await handleAttendanceCoverageRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        (url === '/api/v1/swap-requests' ||
          url.startsWith('/api/v1/swap-requests/') ||
          url === '/api/v1/quotes' ||
          (url.startsWith('/api/v1/bookings/') && url.endsWith('/quotes'))) &&
        (await handleStandbyReplacementRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
        }))
      ) {
        return;
      }

      if (
        (url === '/api/v1/approvals/queue' || url.startsWith('/api/v1/approvals/')) &&
        (await handleUnifiedApprovalsRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/safety/') &&
        (await handleSafetySosRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
        }))
      ) {
        return;
      }

      // PACK-W13: remaining slice mounts + /api/v1/wave-x alias. Fail closed (503) without a DB pool.
      // PACK-W80: /api/v1/final-ops/worker/ joins the same fail-closed guard.
      if (
        (url.startsWith('/api/v1/finance-controls/') ||
          url.startsWith('/api/v1/reports-exports/') ||
          url.startsWith('/api/v1/final-ops/worker/') ||
          url.startsWith('/api/v1/ext-038/') ||
          url.startsWith('/api/v1/wave-x/')) &&
        !activePgPool
      ) {
        sendJson(res, 503, { ok: false, error: 'DB_UNAVAILABLE', code: 'DB_UNAVAILABLE' });
        return;
      }

      if (
        url.startsWith('/api/v1/finance-controls/') &&
        (await handleFinanceControlsRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/reports-exports/') &&
        (await handleV4ReportsExportsRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
        }))
      ) {
        return;
      }

      // PACK-W80: mount v4FinalWorkerOpsApi under /api/v1/final-ops/worker/*.
      // Closes the previous 404 catch-all for every worker ops route. The router
      // authenticates FIRST (401 UNAUTHORIZED before any pool use); the shared
      // guard above already failed closed with 503 when activePgPool is null.
      if (
        url.startsWith('/api/v1/final-ops/worker/') &&
        (await handleV4FinalWorkerOpsRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
        }))
      ) {
        return;
      }

      if (
        (url.startsWith('/api/v1/admin/approvals/') || url.startsWith('/api/v1/buyer/approvals/')) &&
        (await handleWaveCCanonicalEffectsRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
        }))
      ) {
        return;
      }

      if (
        (url.startsWith('/api/v1/admin/canonical-b/') || url.startsWith('/api/v1/agency/canonical-b/')) &&
        (await handleWaveCCanonicalEffectsBRequest(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/ext-038/') &&
        (await handleRemainingOps038Route(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/stub-gap-a/') &&
        (await handleStubGapPackARequest(req, res, {
          pool: activePgPool,
          productApiCtx,
          txRole: 'app_runtime',
          envLookup: (key) => process.env[key],
        }))
      ) {
        return;
      }

      if (
        url.startsWith('/api/v1/wave-x/') &&
        (await handleWaveXWithV1Alias(req, res, { pool: activePgPool, productApiCtx }, handleWaveXRequest))
      ) {
        return;
      }

      // Final-ops and governance routers must precede the generic product fallback.
      if (url.startsWith('/api/v1/final-ops/admin/') &&
          await handleV4FinalAdminOpsRequest(req, res, { pool: activePgPool, productApiCtx, txRole: 'app_runtime' })) return;
      if (url.startsWith('/api/v1/final-ops/agency/') &&
          await handleV4FinalAgencyOpsRequest(req, res, { pool: activePgPool, productApiCtx, txRole: 'app_runtime' })) return;
      if (url.startsWith('/api/v1/final-ops/buyer/') &&
          await handleV4FinalBuyerOpsRequest(req, res, { pool: activePgPool, productApiCtx, txRole: 'app_runtime' })) return;
      // Standby callouts owns the team-reliability delegation; never dispatch it twice.
      if (url.startsWith('/api/v1/standby-callouts/') &&
          await handleStandbyCalloutsRequest(req, res, { pool: activePgPool, productApiCtx, txRole: 'app_runtime' })) return;
      if (url.startsWith('/api/v1/governance-settings/') &&
          await handleGovernanceSettingsRequest(req, res, { pool: activePgPool, productApiCtx, txRole: 'app_runtime' })) return;

      // Public overview catalog (unauthenticated, read-only). Falls through when the path is not a catalog route.
      if (url.startsWith('/api/v1/public/catalog') && handlePendingPublicRequest(req, res)) return;

      // Backend-only pending read models. Do not promote manifest/UI verification status.
      if (
        url.startsWith('/api/v1/pending/buyer/') ||
        url.startsWith('/api/v1/pending/worker/') ||
        url.startsWith('/api/v1/pending/agency/') ||
        url.startsWith('/api/v1/pending/admin/compliance/')
      ) {
        const authenticate = async (request: IncomingMessage) => {
          const auth = await authenticateProductRequest(request, productApiCtx);
          return auth.ok
            ? { ok: true as const, principal: { userId: auth.claims.sub, tenantId: auth.claims.tenantId, role: auth.claims.role } }
            : { ok: false as const, status: auth.status };
        };
        const deps = { pool: activePgPool, authenticate, txRole: 'app_runtime' as const };
        if (url.startsWith('/api/v1/pending/buyer/') && await handlePendingBuyerRequest(req, res, deps)) return;
        if (url.startsWith('/api/v1/pending/worker/') && await handlePendingWorkerRequest(req, res, deps)) return;
        if (url.startsWith('/api/v1/pending/agency/') && await handlePendingAgencyRequest(req, res, deps)) return;
        if (url.startsWith('/api/v1/pending/admin/compliance/') && await handlePendingAgencyRequest(req, res, deps)) return;
      }

      if (url.startsWith('/api/v1/') && (await handleProductApiRequest(req, res, productApiCtx))) {
        return;
      }

      // V14.48: Meta WhatsApp webhook challenge verification (GET)
      if (method === 'GET' && url === '/api/integrations/whatsapp/webhook') {
        const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
        const result = verifyMetaWebhookChallenge(
          {
            mode: parsedUrl.searchParams.get('hub.mode') ?? undefined,
            verifyToken: parsedUrl.searchParams.get('hub.verify_token') ?? undefined,
            challenge: parsedUrl.searchParams.get('hub.challenge') ?? undefined,
          },
          whatsappVerifyToken
        );
        if (!result.ok) {
          if (result.reason === 'VERIFY_TOKEN_NOT_CONFIGURED') {
            sendJson(res, 503, { error: 'WHATSAPP_VERIFY_TOKEN_NOT_CONFIGURED' });
            return;
          }
          sendJson(res, 403, { error: 'WEBHOOK_CHALLENGE_FAILED', reason: result.reason });
          return;
        }
        const challengeBuf = Buffer.from(result.challenge, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Cache-Control': 'no-store',
          'Content-Length': challengeBuf.length,
        });
        res.end(challengeBuf);
        return;
      }

      // Intentionally fails closed (503 DURABLE_STORE_REQUIRED) in production until a durable DB webhook inbox is authorized post-freeze.
      if (method === 'POST' && url === '/api/integrations/whatsapp/webhook') {
        if (!whatsappAppSecret.trim()) {
          sendJson(res, 503, { error: 'WHATSAPP_APP_SECRET_NOT_CONFIGURED' });
          return;
        }
        const sigHeader = req.headers['x-hub-signature-256'];
        const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
        const rawBuf = await readRawBodyBytes(req);
        const sigCheck = verifyMetaWebhookSignature(rawBuf, signature, whatsappAppSecret);
        if (!sigCheck.ok) {
          if (sigCheck.reason === 'APP_SECRET_NOT_CONFIGURED') {
            sendJson(res, 503, { error: 'WHATSAPP_APP_SECRET_NOT_CONFIGURED' });
            return;
          }
          logger.warn(
            {
              reqId,
              provider: 'meta_whatsapp',
              route: '/api/integrations/whatsapp/webhook',
              reason: sigCheck.reason,
              ...webhookRetryHint(rawBuf, '/api/integrations/whatsapp/webhook', whatsappAppSecret),
            },
            'webhook_ingress_rejected'
          );
          sendJson(res, 401, { error: 'INVALID_WEBHOOK_SIGNATURE', reason: sigCheck.reason });
          return;
        }
        let decoded: unknown;
        try {
          decoded = JSON.parse(rawBuf.toString('utf8'));
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        if (isDurableWebhookStoreRequired()) {
          sendJson(res, 503, {
            error: 'DURABLE_STORE_REQUIRED',
            message: 'Durable webhook persistence is required in production or when REQUIRE_DURABLE_WEBHOOK_STORE=true.',
          });
          return;
        }
        const parsed = parseWhatsAppWebhookPayload(decoded);
        const waKeys = [
          ...parsed.messages.map((m) => `wa:msg:${m.wabaId}:${m.id}`),
          ...parsed.statuses.map((s) => `wa:sts:${s.wabaId}:${s.id}:${s.status}`),
        ];
        if (waKeys.length === 0) {
          waKeys.push(`wa:raw:${computePayloadSha256(rawBuf)}`);
        }
        let allDuplicates = true;
        for (const k of waKeys) {
          if (!recordBoundedKey(seenWhatsAppWebhookKeys, k)) {
            allDuplicates = false;
          }
        }
        logger.info(
          {
            reqId,
            duplicate: allDuplicates,
            statusesCount: parsed.statuses.length,
            messagesCount: parsed.messages.length,
          },
          'whatsapp_webhook_received'
        );
        sendJson(res, 503, {
          error: 'DURABLE_STORE_REQUIRED',
          accepted: false,
          persisted: false,
          durableStorage: false,
          signatureVerified: true,
          duplicate: allDuplicates,
          statusesCount: parsed.statuses.length,
          messagesCount: parsed.messages.length,
          message: 'Webhook signature verified, but durable webhook persistence is not configured.',
        });
        return;
      }

      // V14.48.2 H-13/H-14: ADMIN-only WhatsApp template send with consent, idempotency, and per-tenant rate limit
      if (method === 'POST' && url === '/api/integrations/whatsapp/send') {
        if (!sessionSecret) {
          sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
          return;
        }
        const auth = await authenticateDurableRoles(req, ['ADMIN']);
        if (!auth.ok) {
          sendJson(res, auth.status, {
            error: auth.error,
            message:
              auth.status === 403
                ? 'ADMIN role required for WhatsApp dispatch.'
                : 'Active authenticated session required for WhatsApp dispatch.',
          });
          return;
        }
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const body = parsed as {
          to?: unknown;
          templateName?: unknown;
          languageCode?: unknown;
          components?: unknown;
          consentConfirmed?: unknown;
        };
        if (body.consentConfirmed !== true) {
          sendJson(res, 400, {
            error: 'CONSENT_REQUIRED',
            message: 'Explicit consentConfirmed: true is required before dispatching WhatsApp messages.',
          });
          return;
        }
        const rawIdemKey = req.headers['idempotency-key'];
        const idemKey = (Array.isArray(rawIdemKey) ? rawIdemKey[0] : rawIdemKey)?.trim() ?? '';
        if (!IDEMPOTENCY_KEY_REGEX.test(idemKey)) {
          sendJson(res, 400, { error: 'MISSING_OR_INVALID_IDEMPOTENCY_KEY' });
          return;
        }
        const phoneCheck = parseIndianMobile(body.to);
        if (!phoneCheck.ok) {
          sendJson(res, 400, { error: 'INVALID_RECIPIENT_PHONE', reason: phoneCheck.reason });
          return;
        }
        if (
          typeof body.templateName !== 'string' ||
          !WHATSAPP_TEMPLATE_NAME_REGEX.test(body.templateName.trim())
        ) {
          sendJson(res, 400, { error: 'INVALID_TEMPLATE_NAME' });
          return;
        }
        if (body.languageCode !== undefined && typeof body.languageCode !== 'string') {
          sendJson(res, 400, { error: 'INVALID_LANGUAGE_CODE' });
          return;
        }
        if (
          body.components !== undefined &&
          (!Array.isArray(body.components) ||
            body.components.some((c) => !c || typeof c !== 'object' || Array.isArray(c)))
        ) {
          sendJson(res, 400, { error: 'INVALID_TEMPLATE_COMPONENTS' });
          return;
        }
        const scopedSendKey = `${auth.ctx.tenantId}:${idemKey}`;
        if (
          seenWhatsAppIdempotencyKeys.has(scopedSendKey) ||
          inFlightWhatsAppIdempotencyKeys.has(scopedSendKey)
        ) {
          sendJson(res, 409, {
            error: 'DUPLICATE_SEND_REQUEST',
            message: 'A WhatsApp send request with this Idempotency-Key has already been received.',
          });
          return;
        }
        // H-13/H-14: Unconditionally fail closed on production WhatsApp dispatch until persistent consent/idempotency DB lands
        const waSandboxMode = (whatsappEnv.WHATSAPP_SANDBOX_MODE ?? '').trim().toLowerCase();
        if (waSandboxMode === 'false' || waSandboxMode === '0' || waSandboxMode === 'no') {
          sendJson(res, 503, {
            error: 'PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED',
            message: 'Production WhatsApp dispatch requires persistent consent and idempotency storage.',
          });
          return;
        }
        const rateCheck = checkWhatsAppSendRateLimit(auth.ctx.tenantId, Date.now());
        if (!rateCheck.allowed) {
          sendJson(
            res,
            429,
            {
              error: 'RATE_LIMITED',
              message: 'Per-tenant WhatsApp send rate limit exceeded.',
            },
            { 'Retry-After': String(rateCheck.retryAfterSec) }
          );
          return;
        }
        // H-17: Synchronously reserve key in-flight before await to prevent concurrent duplicate sends
        inFlightWhatsAppIdempotencyKeys.add(scopedSendKey);
        let sendResult: Awaited<ReturnType<typeof sendTemplateMessage>>;
        try {
          sendResult = await sendTemplateMessage(
            {
              to: phoneCheck.digits,
              templateName: body.templateName.trim(),
              ...(typeof body.languageCode === 'string' ? { languageCode: body.languageCode } : {}),
              ...(Array.isArray(body.components)
                ? { components: body.components as ReadonlyArray<Record<string, unknown>> }
                : {}),
            },
            { env: whatsappEnv }
          );
          // H-16: Record idempotency key ONLY when dispatched or outcome is ambiguous (never burn key on NOT_CONFIGURED/REJECTED)
          if (sendResult.ok || sendResult.outcome === 'UNKNOWN') {
            recordBoundedKey(seenWhatsAppIdempotencyKeys, scopedSendKey);
          }
        } finally {
          inFlightWhatsAppIdempotencyKeys.delete(scopedSendKey);
        }
        if (!sendResult.ok) {
          const status =
            sendResult.errorCode === 'NOT_CONFIGURED' ||
            sendResult.errorCode === 'PRODUCTION_NOT_ENABLED' ||
            sendResult.errorCode === 'SANDBOX_RECIPIENT_BLOCKED'
              ? 503
              : sendResult.errorCode.startsWith('INVALID_')
                ? 400
                : 502;
          sendJson(res, status, {
            error: sendResult.errorCode,
            message: sendResult.errorMessage,
            outcome: sendResult.outcome,
            retryable: sendResult.retryable,
          });
          return;
        }
        sendJson(res, 200, {
          sent: true,
          messageId: sendResult.messageId,
          sandbox: sendResult.sandbox,
        });
        return;
      }

      // Intentionally fails closed (503 DURABLE_STORE_REQUIRED) in production until a durable DB webhook inbox is authorized post-freeze.
      if (method === 'POST' && url === '/api/integrations/razorpay/payments/webhook') {
        if (!razorpayPaymentsWebhookSecret.trim()) {
          sendJson(res, 503, { error: 'RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED' });
          return;
        }
        const sigHeader = req.headers['x-razorpay-signature'];
        const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
        const rawBuf = await readRawBodyBytes(req);
        const sigCheck = verifyRazorpayPaymentsWebhook(rawBuf, signature, razorpayPaymentsWebhookSecret);
        if (!sigCheck.ok) {
          if (sigCheck.reason === 'WEBHOOK_SECRET_NOT_CONFIGURED') {
            sendJson(res, 503, { error: 'RAZORPAY_PAYMENTS_WEBHOOK_SECRET_NOT_CONFIGURED' });
            return;
          }
          logger.warn(
            {
              reqId,
              provider: 'razorpay_payments',
              route: '/api/integrations/razorpay/payments/webhook',
              reason: sigCheck.reason,
              ...webhookRetryHint(rawBuf, '/api/integrations/razorpay/payments/webhook', razorpayPaymentsWebhookSecret),
            },
            'webhook_ingress_rejected'
          );
          sendJson(res, 401, { error: 'INVALID_WEBHOOK_SIGNATURE', reason: sigCheck.reason });
          return;
        }
        let decoded: unknown;
        try {
          decoded = JSON.parse(rawBuf.toString('utf8'));
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const parsed = parseRazorpayPaymentWebhook(decoded);
        if (!parsed) {
          sendJson(res, 400, { error: 'INVALID_RAZORPAY_WEBHOOK_PAYLOAD' });
          return;
        }
        if (isDurableWebhookStoreRequired()) {
          sendJson(res, 503, {
            error: 'DURABLE_STORE_REQUIRED',
            message: 'Durable webhook persistence is required in production or when REQUIRE_DURABLE_WEBHOOK_STORE=true.',
          });
          return;
        }
        const rzpEventKey =
          parsed.event === 'order.paid'
            ? `rzp:${parsed.event}:${parsed.orderId}:${parsed.paymentId ?? ''}:${parsed.createdAt}`
            : `rzp:${parsed.event}:${parsed.paymentId}:${parsed.createdAt}`;
        const duplicate = recordBoundedKey(seenRazorpayPaymentWebhookKeys, rzpEventKey);
        logger.info(
          {
            reqId,
            duplicate,
            event: parsed.event,
            createdAt: parsed.createdAt,
          },
          'razorpay_payments_webhook_received'
        );
        sendJson(res, 503, {
          error: 'DURABLE_STORE_REQUIRED',
          accepted: false,
          persisted: false,
          durableStorage: false,
          signatureVerified: true,
          duplicate,
          event: parsed.event,
          createdAt: parsed.createdAt,
          message: 'Webhook signature verified, but durable webhook persistence is not configured.',
        });
        return;
      }

      // Intentionally fails closed (503 PAYABLE_VERIFICATION_REQUIRED) until an authoritative DB payable table is authorized post-freeze.
      if (method === 'POST' && url === '/api/integrations/razorpay/orders') {
        if (!sessionSecret) {
          sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
          return;
        }
        const auth = await authenticateDurableRoles(req, ['BUYER', 'AGENCY', 'ADMIN']);
        if (!auth.ok) {
          sendJson(res, auth.status, {
            error: auth.error,
            message: 'Active authenticated session required for order creation.',
          });
          return;
        }
        const rawIdemKey = req.headers['idempotency-key'];
        const idemKey = (Array.isArray(rawIdemKey) ? rawIdemKey[0] : rawIdemKey)?.trim() ?? '';
        if (!IDEMPOTENCY_KEY_REGEX.test(idemKey)) {
          sendJson(res, 400, { error: 'MISSING_OR_INVALID_IDEMPOTENCY_KEY' });
          return;
        }
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const body = parsed as {
          amountPaise?: unknown;
          currency?: unknown;
          receipt?: unknown;
          notes?: unknown;
          contactPhone?: unknown;
        };
        const notesCheck = validateRazorpayNotes(body.notes);
        if (!notesCheck.ok) {
          sendJson(res, 400, { error: 'INVALID_NOTES' });
          return;
        }
        if (body.contactPhone !== undefined) {
          const phoneCheck = parseIndianMobile(body.contactPhone);
          if (!phoneCheck.ok) {
            sendJson(res, 400, { error: 'INVALID_CONTACT_PHONE', reason: phoneCheck.reason });
            return;
          }
        }
        if (
          typeof body.amountPaise !== 'number' ||
          !Number.isSafeInteger(body.amountPaise) ||
          body.amountPaise < MIN_ORDER_AMOUNT_PAISE ||
          body.amountPaise > MAX_ORDER_AMOUNT_PAISE ||
          body.currency !== 'INR' ||
          typeof body.receipt !== 'string' ||
          body.receipt.length < 1 ||
          body.receipt.length > MAX_RECEIPT_LENGTH ||
          body.receipt !== body.receipt.trim() ||
          CONTROL_CHARS_REGEX.test(body.receipt)
        ) {
          sendJson(res, 400, { error: 'INVALID_ORDER_INPUT' });
          return;
        }
        if (!isRazorpayPaymentsConfigured(razorpayPaymentsEnv)) {
          sendJson(res, 503, {
            error: 'NOT_CONFIGURED',
            message: 'Razorpay Payments API keys are not configured.',
          });
          return;
        }
        // H-08/H-15: Unconditionally fail closed until an authoritative payable-lookup table is authorized.
        // Never create an unverified order and never burn the Idempotency-Key on a 400/503 rejection.
        sendJson(res, 503, {
          error: 'PAYABLE_VERIFICATION_REQUIRED',
          message: 'Live order creation requires verified server-side payable lookup.',
        });
        return;
      }

      // V14.48 / V14.48.1: Authenticated draft-only GST invoice PDF generator (H-01: forbids caApproved:true)
      if (method === 'POST' && url === '/api/invoices/draft-pdf') {
        if (!sessionSecret) {
          sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
          return;
        }
        const auth = await authenticateDurableRoles(req, ['BUYER', 'AGENCY', 'ADMIN']);
        if (!auth.ok) {
          sendJson(res, auth.status, {
            error: auth.error,
            message: 'Active authenticated session required for draft PDF generation.',
          });
          return;
        }
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const body = parsed as Record<string, unknown>;
        if (body.caApproved !== undefined) {
          if (typeof body.caApproved !== 'boolean') {
            sendJson(res, 400, { error: 'INVALID_CA_APPROVED_FLAG' });
            return;
          }
          if (body.caApproved === true) {
            sendJson(res, 400, {
              error: 'CA_APPROVAL_NOT_PERMITTED_ON_DRAFT_ENDPOINT',
              message: 'Draft PDF endpoint unconditionally forces caApproved: false.',
            });
            return;
          }
        }
        if (body.contactPhone !== undefined) {
          const phoneCheck = parseIndianMobile(body.contactPhone);
          if (!phoneCheck.ok) {
            sendJson(res, 400, { error: 'INVALID_CONTACT_PHONE', reason: phoneCheck.reason });
            return;
          }
        }
        try {
          const draftInput = { ...body, caApproved: false } as unknown as GenerateInvoicePdfInput;
          const pdfBytes = await generateInvoicePdfBytes(draftInput);
          const pdfBuf = Buffer.from(pdfBytes);
          res.writeHead(200, {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="draft-invoice.pdf"',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Cache-Control': 'no-store',
            'Content-Length': pdfBuf.length,
          });
          res.end(pdfBuf);
        } catch (err) {
          if (err instanceof InvoicePdfError) {
            sendJson(res, 400, { error: err.code, message: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      if (method === 'POST' && url === '/api/webhooks/razorpay') {
        const sigHeader = req.headers['x-razorpay-signature'];
        const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
        const rawBuf = await readRawBodyBytes(req);
        const check = verifyRazorpayWebhookSignature(rawBuf, signature, webhookSecret);
        if (check.status === 'UNCONFIGURED') {
          sendJson(res, 503, {
            error: 'WEBHOOK_SECRET_NOT_CONFIGURED',
            message: 'Fail-closed: RAZORPAY_WEBHOOK_SECRET must be set to accept webhooks.',
          });
          return;
        }
        if (check.status === 'INVALID') {
          sendJson(res, 401, {
            error: 'INVALID_WEBHOOK_SIGNATURE',
            reason: check.reason,
          });
          return;
        }
        let parsed: Record<string, unknown>;
        try {
          const decoded = JSON.parse(rawBuf.toString('utf8')) as unknown;
          if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
            sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
            return;
          }
          parsed = decoded as Record<string, unknown>;
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        // P1-02: Never trust unsigned x-razorpay-event-id header; derive eventId strictly from signed payload.
        const rawEventId =
          typeof parsed.id === 'string' && parsed.id.trim()
            ? parsed.id.trim()
            : `fp_${computePayloadSha256(rawBuf)}`;
        const eventType = typeof parsed.event === 'string' && parsed.event.trim() ? parsed.event.trim() : 'unknown';

        // P1-03: Never return HTTP 200 accepted when durable webhook persistence is unavailable
        if (!activePgPool) {
          sendJson(res, 503, {
            error: 'WEBHOOK_STORE_UNAVAILABLE',
            message: 'Fail-closed: PostgreSQL webhook persistence store is required to accept webhooks.',
          });
          return;
        }

        if (rawEventId.length > 128) {
          sendJson(res, 400, { error: 'INVALID_EVENT_ID' });
          return;
        }

        // P1-01: Never read unsigned x-tenant-id header on webhooks; resolve strictly from server-side config.
        const rawAccountId = typeof parsed.account_id === 'string' ? parsed.account_id.trim() : '';
        let resolvedTenantId = '';
        if (hasWebhookTenantMap) {
          if (!rawAccountId || !Object.prototype.hasOwnProperty.call(webhookTenantMap, rawAccountId)) {
            sendJson(res, 403, { error: 'UNMAPPED_WEBHOOK_ACCOUNT' });
            return;
          }
          resolvedTenantId = (webhookTenantMap[rawAccountId] ?? '').trim();
        } else if (webhookTenantId.trim()) {
          resolvedTenantId = webhookTenantId.trim();
        } else {
          sendJson(res, 503, { error: 'WEBHOOK_TENANT_MAPPING_NOT_CONFIGURED' });
          return;
        }
        if (!STRICT_UUID_REGEX.test(resolvedTenantId)) {
          sendJson(res, 503, { error: 'WEBHOOK_TENANT_MAPPING_INVALID' });
          return;
        }

        const payoutEntity = (
          (parsed.payload as { payout?: { entity?: Record<string, unknown> } } | undefined)?.payout?.entity ??
          undefined
        );
        const payoutNotes = (payoutEntity?.notes as Record<string, unknown> | undefined) ?? undefined;
        const payoutId =
          typeof parsed.payoutId === 'string'
            ? parsed.payoutId
            : typeof payoutNotes?.payout_id === 'string'
              ? payoutNotes.payout_id
              : undefined;
        const providerUtr =
          typeof parsed.providerUtr === 'string'
            ? parsed.providerUtr
            : typeof payoutEntity?.utr === 'string'
              ? payoutEntity.utr
              : undefined;
        const failureReason =
          typeof parsed.failureReason === 'string'
            ? parsed.failureReason
            : typeof payoutEntity?.failure_reason === 'string'
              ? payoutEntity.failure_reason
              : undefined;
        const rawAmountPaise =
          parsed.amountPaise !== undefined ? parsed.amountPaise : payoutEntity?.amount;
        let amountPaise: number | undefined;
        if (rawAmountPaise !== undefined) {
          if (typeof rawAmountPaise !== 'number' || !Number.isSafeInteger(rawAmountPaise) || rawAmountPaise < 0) {
            sendJson(res, 400, { error: 'INVALID_AMOUNT_PAISE' });
            return;
          }
          amountPaise = rawAmountPaise;
        }

        try {
          const outcome = await processRazorpayWebhookEvent(activePgPool, {
            tenantId: resolvedTenantId,
            eventId: rawEventId,
            eventType,
            rawBody: rawBuf,
            payoutId,
            providerUtr,
            failureReason,
            amountPaise,
          });
          if (outcome.status === 'PAYLOAD_FINGERPRINT_MISMATCH') {
            sendJson(res, 409, {
              accepted: false,
              signatureVerified: true,
              status: outcome.status,
              event: eventType,
              eventId: rawEventId,
              payloadFingerprint: outcome.payloadFingerprint,
            });
            return;
          }
          if (outcome.status === 'IGNORED') {
            sendJson(res, 200, {
              accepted: true,
              signatureVerified: true,
              status: outcome.status,
              event: eventType,
              eventId: rawEventId,
              payloadFingerprint: outcome.payloadFingerprint,
              persistence: 'PG16_WEBHOOK_EVENTS',
              payoutReconciled: false,
              reason: outcome.reason,
            });
            return;
          }
          sendJson(res, 200, {
            accepted: true,
            signatureVerified: true,
            status: outcome.status,
            event: eventType,
            eventId: rawEventId,
            payloadFingerprint: outcome.payloadFingerprint,
            persistence: 'PG16_WEBHOOK_EVENTS',
            payoutReconciled: outcome.payoutReconciled,
          });
        } catch (err) {
          if (err instanceof Error && err.message.startsWith('INVALID_')) {
            sendJson(res, 400, { error: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      if (method === 'POST' && url === '/api/qr/mint') {
        if (!internalApiToken || !qrSigningSecret) {
          sendJson(res, 503, { error: 'QR_MINT_NOT_CONFIGURED' });
          return;
        }
        const authHeader = Array.isArray(req.headers.authorization) ? req.headers.authorization[0] : req.headers.authorization;
        const tenantHeader = Array.isArray(req.headers['x-tenant-id']) ? req.headers['x-tenant-id'][0] : req.headers['x-tenant-id'];
        if (!isAuthorizedBearer(authHeader, internalApiToken)) {
          sendJson(res, 401, { error: 'UNAUTHORIZED' });
          return;
        }
        if (!tenantHeader || !STRICT_UUID_REGEX.test(tenantHeader.trim())) {
          sendJson(res, 400, { error: 'MISSING_OR_INVALID_TENANT_ID' });
          return;
        }
        const tenantId = tenantHeader.trim().toLowerCase();
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const { venueId, assignmentId, ttlMs } = parsed as { venueId?: unknown; assignmentId?: unknown; ttlMs?: unknown };
        if (!isValidQrIdentifier(venueId)) {
          sendJson(res, 400, { error: 'INVALID_VENUE_ID' });
          return;
        }
        if (!isValidQrIdentifier(assignmentId)) {
          sendJson(res, 400, { error: 'INVALID_ASSIGNMENT_ID' });
          return;
        }
        let safeTtl = 5 * 60 * 1000;
        if (ttlMs !== undefined) {
          if (typeof ttlMs !== 'number' || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
            sendJson(res, 400, { error: 'INVALID_TTL' });
            return;
          }
          safeTtl = ttlMs;
        }
        const jti = crypto.randomUUID();
        try {
          const token = mintBoundGateQrToken({
            tenantId,
            venueId,
            assignmentId,
            jti,
            nowMs: Date.now(),
            secret: qrSigningSecret,
            ttlMs: safeTtl,
          });
          if (token.length > MAX_QR_TOKEN_LENGTH) {
            sendJson(res, 400, { error: 'QR_TOKEN_TOO_LONG' });
            return;
          }
          sendJson(res, 200, { token, tenantId, venueId: venueId.trim(), assignmentId: assignmentId.trim(), jti, ttlMs: safeTtl });
        } catch {
          sendJson(res, 400, { error: 'INVALID_TTL' });
        }
        return;
      }

      if (method === 'POST' && url === '/api/qr/verify') {
        if (!internalApiToken || !qrSigningSecret) {
          sendJson(res, 503, { error: 'QR_VERIFY_NOT_CONFIGURED' });
          return;
        }
        const authHeader = Array.isArray(req.headers.authorization) ? req.headers.authorization[0] : req.headers.authorization;
        const tenantHeader = Array.isArray(req.headers['x-tenant-id']) ? req.headers['x-tenant-id'][0] : req.headers['x-tenant-id'];
        if (!isAuthorizedBearer(authHeader, internalApiToken)) {
          sendJson(res, 401, { error: 'UNAUTHORIZED' });
          return;
        }
        if (!tenantHeader || !STRICT_UUID_REGEX.test(tenantHeader.trim())) {
          sendJson(res, 400, { error: 'MISSING_OR_INVALID_TENANT_ID' });
          return;
        }
        const tenantId = tenantHeader.trim().toLowerCase();
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const { token, venueId, assignmentId } = parsed as { token?: unknown; venueId?: unknown; assignmentId?: unknown };
        if (
          typeof token !== 'string' ||
          !token.trim() ||
          token.length > MAX_QR_TOKEN_LENGTH ||
          !isValidQrIdentifier(venueId) ||
          !isValidQrIdentifier(assignmentId)
        ) {
          sendJson(res, 400, { error: 'INVALID_TOKEN_VENUE_OR_ASSIGNMENT_ID' });
          return;
        }
        const nowMs = Date.now();
        const check = verifyBoundGateQrToken({
          token,
          expectedTenantId: tenantId,
          expectedVenueId: venueId,
          expectedAssignmentId: assignmentId,
          nowMs,
          secret: qrSigningSecret,
        });
        if (!check.valid || !check.jti || !check.expiresAtMs) {
          sendJson(res, 401, { valid: false, reason: check.reason ?? 'Invalid QR token' });
          return;
        }
        // P1-01: When PostgreSQL is active, legacy /api/qr/verify MUST share the same durable replay table
        if (activePgPool) {
          const result = await withTenantTx(activePgPool, { tenantId }, (client) =>
            redeemQrTokenAtomic(client, {
              tenantId,
              jti: check.jti!,
              venueId: venueId.trim(),
              assignmentId: assignmentId.trim(),
              expiresAt: new Date(check.expiresAtMs!),
            })
          );
          if (!result.redeemed) {
            sendJson(res, 409, {
              valid: false,
              error: 'QR_TOKEN_REPLAYED',
              reason: 'Single-use QR token has already been redeemed.',
            });
            return;
          }
          sendJson(res, 200, {
            valid: true,
            tenantId: result.record.tenantId,
            jti: result.record.jti,
            venueId: result.record.venueId,
            assignmentId: result.record.assignmentId,
            replayStore: 'PG16_QR_TOKEN_REDEMPTIONS',
          });
          return;
        }
        pruneExpiredJtis(nowMs);
        const replayKey = `${tenantId}:${check.jti}`;
        if (redeemedGlobalJtis.has(check.jti) || redeemedTenantJtis.has(replayKey)) {
          sendJson(res, 409, {
            valid: false,
            error: 'QR_TOKEN_REPLAYED',
            reason: 'Single-use QR token has already been redeemed.',
          });
          return;
        }
        redeemedGlobalJtis.set(check.jti, check.expiresAtMs);
        redeemedTenantJtis.set(replayKey, check.expiresAtMs);
        sendJson(res, 200, {
          valid: true,
          tenantId: check.tenantId,
          jti: check.jti,
          venueId: check.venueId,
          assignmentId: check.assignmentId,
          replayStore: 'IN_MEMORY_READY_FOR_PG16',
        });
        return;
      }

      if (method === 'POST' && url === '/api/overrides/sign') {
        if (!internalApiToken || !overrideSigningSecret) {
          sendJson(res, 503, { error: 'OVERRIDE_SIGNING_NOT_CONFIGURED' });
          return;
        }
        const authHeader = Array.isArray(req.headers.authorization) ? req.headers.authorization[0] : req.headers.authorization;
        const tenantHeader = Array.isArray(req.headers['x-tenant-id']) ? req.headers['x-tenant-id'][0] : req.headers['x-tenant-id'];
        if (!isAuthorizedBearer(authHeader, internalApiToken)) {
          sendJson(res, 401, { error: 'UNAUTHORIZED' });
          return;
        }
        if (!tenantHeader || !STRICT_UUID_REGEX.test(tenantHeader.trim())) {
          sendJson(res, 400, { error: 'MISSING_OR_INVALID_TENANT_ID' });
          return;
        }
        const tenantId = tenantHeader.trim().toLowerCase();
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const body = parsed as {
          tenantId?: unknown;
          quoteId?: unknown;
          tier?: unknown;
          minAllowedArrPaise?: unknown;
          approverId?: unknown;
          expiresAtMs?: unknown;
          reason?: unknown;
        };
        if (typeof body.tenantId === 'string' && body.tenantId.trim().toLowerCase() !== tenantId) {
          sendJson(res, 400, { error: 'TENANT_ID_MISMATCH' });
          return;
        }
        const issuedAtMs = Date.now();
        if (
          typeof body.expiresAtMs !== 'number' ||
          !Number.isSafeInteger(body.expiresAtMs) ||
          body.expiresAtMs <= issuedAtMs ||
          body.expiresAtMs - issuedAtMs > MAX_OVERRIDE_TTL_MS
        ) {
          sendJson(res, 400, {
            error: 'INVALID_OVERRIDE_EXPIRY',
            reason: 'expiresAtMs must be a future safe integer within 7 days of issuance.',
          });
          return;
        }
        try {
          const approval = signFloorOverrideApproval(
            {
              tenantId,
              quoteId: body.quoteId as string,
              tier: body.tier as SaasTierCode,
              minAllowedArrPaise: body.minAllowedArrPaise as number,
              approverId: body.approverId as string,
              expiresAtMs: body.expiresAtMs,
              reason: body.reason as string,
            },
            overrideSigningSecret
          );
          const auditEvent = {
            eventType: 'FLOOR_OVERRIDE_SIGNED' as const,
            tenantId: approval.tenantId,
            quoteId: approval.quoteId,
            approverId: approval.approverId,
            minAllowedArrPaise: approval.minAllowedArrPaise,
            issuedAtMs,
            expiresAtMs: approval.expiresAtMs,
          };
          console.info(JSON.stringify(auditEvent));
          sendJson(res, 200, { approval, auditEvent });
        } catch (err) {
          sendJson(res, 400, {
            error: 'INVALID_OVERRIDE_REQUEST',
            reason: err instanceof Error ? err.message : 'Unable to sign floor override.',
          });
        }
        return;
      }

      if (method === 'POST' && url === '/api/settlements/evaluate') {
        // E18 + V14.13/V14.14: Fail-closed authentication, tenant header, and server KYC pepper enforcement
        if (!internalApiToken || !serverKycPepper) {
          sendJson(res, 503, { error: 'SETTLEMENT_AUTH_OR_KYC_PEPPER_NOT_CONFIGURED' });
          return;
        }
        const authHeader = Array.isArray(req.headers.authorization) ? req.headers.authorization[0] : req.headers.authorization;
        const tenantHeader = Array.isArray(req.headers['x-tenant-id']) ? req.headers['x-tenant-id'][0] : req.headers['x-tenant-id'];
        if (!isAuthorizedBearer(authHeader, internalApiToken)) {
          sendJson(res, 401, { error: 'UNAUTHORIZED' });
          return;
        }
        if (!tenantHeader || !STRICT_UUID_REGEX.test(tenantHeader.trim())) {
          sendJson(res, 400, { error: 'MISSING_OR_INVALID_TENANT_ID' });
          return;
        }
        const rawBody = await readRawBody(req);
        type IncomingAssignment = WorkerAssignmentCheck & {
          kycIdentity?: {
            docType: 'AADHAAR_LAST4' | 'PAN' | 'VOTER_ID';
            idNormalized: string;
            bankIfsc: string;
            bankAccountLast4: string;
          };
        };
        let payload: Omit<Parameters<typeof evaluateZeroToleranceFraudGate>[0], 'assignments'> & {
          assignments: IncomingAssignment[];
        };
        try {
          payload = JSON.parse(rawBody) as typeof payload;
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!payload?.threeWay || !Array.isArray(payload.assignments) || !payload.collusion || !payload.settlement) {
          sendJson(res, 400, { error: 'MISSING_REQUIRED_FIELDS' });
          return;
        }
        // Reject settlements with ZERO assignment evidence (ChatGPT 6.2 Sol catch!)
        if (payload.assignments.length === 0) {
          sendJson(res, 422, {
            decision: 'BLOCK_SETTLEMENT',
            passed: false,
            noBlock: false,
            requiresManualReview: true,
            findings: [
              {
                code: 'F02_MISSING_ASSIGNMENT_EVIDENCE',
                severity: 'BLOCK',
                message: 'Settlement evaluation requires at least one verified worker assignment record.',
              },
            ],
          });
          return;
        }
        // E19: Reject null or non-object rows in assignments[] with 422
        if (payload.assignments.some((a) => !a || typeof a !== 'object' || Array.isArray(a))) {
          sendJson(res, 422, {
            decision: 'BLOCK_SETTLEMENT',
            passed: false,
            noBlock: false,
            requiresManualReview: true,
            findings: [
              {
                code: 'F05_INVALID_NUMERIC_INPUT',
                severity: 'BLOCK',
                message: 'One or more assignment rows are null or malformed objects.',
              },
            ],
          });
          return;
        }
        // V14.13 (ChatGPT P0): Authoritative server-side KYC hash derivation & mismatch blocking
        const normalizedAssignments: WorkerAssignmentCheck[] = [];
        for (const row of payload.assignments) {
          if (!row.kycIdentity || typeof row.kycIdentity !== 'object') {
            sendJson(res, 422, {
              decision: 'BLOCK_SETTLEMENT',
              passed: false,
              noBlock: false,
              requiresManualReview: true,
              findings: [
                {
                  code: 'F01_MISSING_SERVER_KYC_IDENTITY',
                  severity: 'BLOCK',
                  message: `Authoritative kycIdentity tuple required for server-side hash derivation (worker ${String(row.workerId ?? 'unknown')}).`,
                },
              ],
            });
            return;
          }
          let serverHash: string;
          try {
            serverHash = computeServerKycHash(row.kycIdentity, serverKycPepper);
          } catch {
            sendJson(res, 422, {
              decision: 'BLOCK_SETTLEMENT',
              passed: false,
              noBlock: false,
              requiresManualReview: true,
              findings: [
                {
                  code: 'F01_INVALID_KYC_IDENTITY',
                  severity: 'BLOCK',
                  message: `Malformed kycIdentity fields for worker ${String(row.workerId ?? 'unknown')}.`,
                },
              ],
            });
            return;
          }
          if (row.kycMaskedHash !== undefined) {
            if (typeof row.kycMaskedHash !== 'string' || !SHA256_HEX_REGEX.test(row.kycMaskedHash.trim())) {
              sendJson(res, 422, {
                decision: 'BLOCK_SETTLEMENT',
                passed: false,
                noBlock: false,
                requiresManualReview: true,
                findings: [
                  {
                    code: 'F01_INVALID_KYC_HASH',
                    severity: 'BLOCK',
                    message: `Provided kycMaskedHash must be a valid 64-character hex SHA-256/HMAC string (worker ${String(row.workerId ?? 'unknown')}).`,
                  },
                ],
              });
              return;
            }
            if (row.kycMaskedHash.trim().toLowerCase() !== serverHash) {
              sendJson(res, 422, {
                decision: 'BLOCK_SETTLEMENT',
                passed: false,
                noBlock: false,
                requiresManualReview: true,
                findings: [
                  {
                    code: 'F01_KYC_HASH_MISMATCH',
                    severity: 'BLOCK',
                    message: `Client-supplied kycMaskedHash does not match server-derived KYC hash (worker ${String(row.workerId ?? 'unknown')}).`,
                  },
                ],
              });
              return;
            }
          }
          // V14.15 / V14.15.1: Normalize & validate docType strictly; never trust client-supplied workerDocType or workerDocHash
          const workerDocType = normalizeKycDocType(row.kycIdentity.docType);
          if (!workerDocType) {
            sendJson(res, 422, {
              decision: 'BLOCK_SETTLEMENT',
              passed: false,
              noBlock: false,
              requiresManualReview: true,
              findings: [
                {
                  code: 'F01_INVALID_KYC_IDENTITY',
                  severity: 'BLOCK',
                  message: `Unsupported kycIdentity.docType for worker ${String(row.workerId ?? 'unknown')}.`,
                },
              ],
            });
            return;
          }
          if (row.workerDocType !== undefined) {
            const clientDocType = normalizeKycDocType(row.workerDocType);
            if (!clientDocType || clientDocType !== workerDocType) {
              sendJson(res, 422, {
                decision: 'BLOCK_SETTLEMENT',
                passed: false,
                noBlock: false,
                requiresManualReview: true,
                findings: [
                  {
                    code: 'F01_INVALID_KYC_IDENTITY',
                    severity: 'BLOCK',
                    message: `Client-supplied workerDocType does not match authoritative kycIdentity.docType (worker ${String(row.workerId ?? 'unknown')}).`,
                  },
                ],
              });
              return;
            }
          }
          const workerDocHash =
            workerDocType === 'PAN' || workerDocType === 'VOTER_ID'
              ? computeWorkerDocHash(workerDocType, row.kycIdentity.idNormalized, serverKycPepper)
              : undefined;
          normalizedAssignments.push({
            ...row,
            kycMaskedHash: serverHash,
            workerDocType,
            workerDocHash,
          });
        }

        const result = evaluateZeroToleranceFraudGate({
          threeWay: payload.threeWay,
          assignments: normalizedAssignments,
          collusion: payload.collusion,
          settlement: payload.settlement,
        });
        sendJson(res, result.passed ? 200 : 422, {
          decision: result.passed ? 'ALLOW_DBT_QUEUE' : result.noBlock ? 'HOLD_FOR_MANUAL_REVIEW' : 'BLOCK_SETTLEMENT',
          ...result,
        });
        return;
      }

      if (method === 'POST' && url === '/api/chat/sanitize') {
        if (!internalApiToken) {
          sendJson(res, 503, { error: 'CHAT_AUTH_NOT_CONFIGURED' });
          return;
        }
        const authHeader = Array.isArray(req.headers.authorization) ? req.headers.authorization[0] : req.headers.authorization;
        const tenantHeader = Array.isArray(req.headers['x-tenant-id']) ? req.headers['x-tenant-id'][0] : req.headers['x-tenant-id'];
        if (!isAuthorizedBearer(authHeader, internalApiToken)) {
          sendJson(res, 401, { error: 'UNAUTHORIZED' });
          return;
        }
        if (!tenantHeader || !STRICT_UUID_REGEX.test(tenantHeader.trim())) {
          sendJson(res, 400, { error: 'MISSING_OR_INVALID_TENANT_ID' });
          return;
        }
        const tenantId = tenantHeader.trim().toLowerCase();
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const { body, shiftStartMs, shiftEndMs } = parsed as {
          body?: unknown;
          shiftStartMs?: unknown;
          shiftEndMs?: unknown;
        };
        if (typeof body !== 'string') {
          sendJson(res, 400, { error: 'INVALID_MESSAGE_BODY' });
          return;
        }
        const scan = scanAndRedactMessage(body);
        if (!scan.ok) {
          sendJson(res, 422, {
            ok: false,
            error: scan.reason ?? 'INVALID_MESSAGE',
            codePointLength: scan.codePointLength,
            leakBlocked: scan.leakBlocked,
            leakCodes: scan.leakCodes,
          });
          return;
        }
        // V14.20 R-01: ALWAYS use server Date.now() so expired shifts can never spoof MASKED_RELAY_ALLOWED
        const serverNowMs = Date.now();
        let contactChannelPolicy: 'MASKED_RELAY_ALLOWED' | 'STRICT_IN_APP_ONLY' = 'STRICT_IN_APP_ONLY';
        if (shiftStartMs !== undefined || shiftEndMs !== undefined) {
          try {
            contactChannelPolicy = evaluateContactChannelPolicy({
              nowMs: serverNowMs,
              shiftStartMs: shiftStartMs as number,
              shiftEndMs: shiftEndMs as number,
            });
          } catch (err) {
            sendJson(res, 422, {
              ok: false,
              error: 'INVALID_SHIFT_WINDOW',
              reason: err instanceof Error ? err.message : 'Invalid shift window timestamps.',
            });
            return;
          }
        }
        sendJson(res, 200, {
          ok: true,
          tenantId,
          sanitizedText: scan.sanitizedText,
          leakBlocked: scan.leakBlocked,
          leakCodes: scan.leakCodes,
          codePointLength: scan.codePointLength,
          contactChannelPolicy,
          persistence: 'PENDING_PG16_POOL',
        });
        return;
      }

      // V14.25 Stage 4B: Server-verified Auth/RBAC + live HTTP -> PG16 routes (never trust x-tenant-id or body tenantId)
      if (method === 'POST' && url === '/api/qr/redeem') {
        if (!sessionSecret || !qrSigningSecret) {
          sendJson(res, 503, { error: 'QR_REDEEM_NOT_CONFIGURED' });
          return;
        }
        const auth = await authenticateDurableRoles(req, ['AGENCY', 'ADMIN']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error });
          return;
        }
        if (!activePgPool) {
          sendJson(res, 503, { error: 'DATABASE_NOT_CONFIGURED' });
          return;
        }
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const { token, venueId, assignmentId } = parsed as {
          token?: unknown;
          venueId?: unknown;
          assignmentId?: unknown;
        };
        if (
          typeof token !== 'string' ||
          !token.trim() ||
          token.length > MAX_QR_TOKEN_LENGTH ||
          !isValidQrIdentifier(venueId) ||
          !isValidQrIdentifier(assignmentId)
        ) {
          sendJson(res, 400, { error: 'INVALID_TOKEN_VENUE_OR_ASSIGNMENT_ID' });
          return;
        }
        const check = verifyBoundGateQrToken({
          token,
          expectedTenantId: auth.ctx.tenantId,
          expectedVenueId: venueId,
          expectedAssignmentId: assignmentId,
          nowMs: Date.now(),
          secret: qrSigningSecret,
        });
        if (!check.valid || !check.jti || !check.expiresAtMs) {
          sendJson(res, 401, { valid: false, reason: check.reason ?? 'Invalid QR token' });
          return;
        }
        const result = await withTenantTx(activePgPool, { tenantId: auth.ctx.tenantId }, (client) =>
          redeemQrTokenAtomic(client, {
            tenantId: auth.ctx.tenantId,
            jti: check.jti!,
            venueId: venueId.trim(),
            assignmentId: assignmentId.trim(),
            expiresAt: new Date(check.expiresAtMs!),
          })
        );
        if (!result.redeemed) {
          sendJson(res, 409, {
            redeemed: false,
            error: 'REPLAY_DETECTED',
            reason: result.reason,
          });
          return;
        }
        sendJson(res, 200, {
          redeemed: true,
          record: result.record,
        });
        return;
      }

      if (method === 'GET' && url === '/api/payouts/reconcile') {
        if (!sessionSecret) {
          sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
          return;
        }
        const auth = await authenticateDurableRoles(req, ['ADMIN']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error });
          return;
        }
        if (!activePgPool) {
          sendJson(res, 503, { error: 'DATABASE_NOT_CONFIGURED' });
          return;
        }
        const reconcileData = await withTenantTx(activePgPool, { tenantId: auth.ctx.tenantId }, async (client) => {
          const r = await client.query<{
            pending_count: number;
            dispatching_count: number;
            retry_wait_count: number;
            pending_reconciliation_count: number;
            duplicate_utr_reconciliation_count: number;
            pending_reconciliation_paise: string;
            succeeded_count: number;
            dead_letter_count: number;
            stale_lease_count: number;
            total_succeeded_paise: string;
            missing_utr_count: number;
            ambiguous_outcome_count: number;
          }>(
            `SELECT
               COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_count,
               COUNT(*) FILTER (WHERE status = 'DISPATCHING')::int AS dispatching_count,
               COUNT(*) FILTER (WHERE status = 'RETRY_WAIT')::int AS retry_wait_count,
               COUNT(*) FILTER (WHERE status = 'PENDING_RECONCILIATION')::int AS pending_reconciliation_count,
               COUNT(*) FILTER (WHERE status = 'SUCCEEDED')::int AS succeeded_count,
               COUNT(*) FILTER (WHERE status = 'DEAD_LETTER')::int AS dead_letter_count,
               COUNT(*) FILTER (
                 WHERE status = 'DISPATCHING'
                   AND COALESCE(lease_expires_at, next_attempt_at) < now()
               )::int AS stale_lease_count,
               COALESCE(SUM(amount_paise) FILTER (WHERE status = 'SUCCEEDED'), 0)::text AS total_succeeded_paise,
               COUNT(*) FILTER (
                 WHERE status = 'SUCCEEDED'
                   AND (provider_utr IS NULL OR btrim(provider_utr) = '')
               )::int AS missing_utr_count,
               COUNT(*) FILTER (
                 WHERE last_error LIKE $2
               )::int AS ambiguous_outcome_count,
               COUNT(*) FILTER (
                 WHERE status = 'PENDING_RECONCILIATION'
                   AND last_error LIKE $3
               )::int AS duplicate_utr_reconciliation_count,
               COALESCE(SUM(amount_paise) FILTER (WHERE status = 'PENDING_RECONCILIATION'), 0)::text AS pending_reconciliation_paise
             FROM atithi_v14.payout_outbox
             WHERE tenant_id = $1`,
            [
              auth.ctx.tenantId,
              `%${SUBMISSION_UNKNOWN_MARKER}%`,
              `%${DUPLICATE_PROVIDER_UTR_PENDING_RECONCILIATION_REASON}%`,
            ]
          );
          const whRes = await client.query<{ unmatched_webhook_count: number }>(
            `SELECT COUNT(*)::int AS unmatched_webhook_count
             FROM atithi_v14.webhook_events
             WHERE tenant_id = $1 AND status IN ('FAILED', 'IGNORED')`,
            [auth.ctx.tenantId]
          );
          // P1-05: Compute reversalOutstandingPaise directly from append-only payout_reversals table
          const revRes = await client.query<{ reversal_outstanding_paise: string }>(
            `SELECT COALESCE(SUM(amount_paise), 0)::text AS reversal_outstanding_paise
             FROM atithi_v14.payout_reversals
             WHERE tenant_id = $1`,
            [auth.ctx.tenantId]
          );
          return {
            metrics: r.rows[0],
            unmatchedWebhookCount: Number(whRes.rows[0]?.unmatched_webhook_count ?? 0),
            reversalOutstandingRaw: revRes.rows[0]?.reversal_outstanding_paise ?? '0',
          };
        });

        const metrics = reconcileData.metrics;
        const parseSafePgBigInt = (raw: string | undefined): number | null => {
          const text = (raw ?? '0').trim();
          if (!/^-?\d+$/.test(text)) return null;
          const big = BigInt(text);
          if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < BigInt(Number.MIN_SAFE_INTEGER)) {
            return null;
          }
          return Number(big);
        };

        const totalSucceededPaise = parseSafePgBigInt(metrics?.total_succeeded_paise);
        if (totalSucceededPaise === null) {
          sendJson(res, 500, { error: 'SAFE_INTEGER_OVERFLOW' });
          return;
        }

        const reversalOutstandingPaise = parseSafePgBigInt(reconcileData.reversalOutstandingRaw);
        if (reversalOutstandingPaise === null || reversalOutstandingPaise < 0) {
          sendJson(res, 500, { error: 'SAFE_INTEGER_OVERFLOW' });
          return;
        }

        const netDisbursedPaise = totalSucceededPaise - reversalOutstandingPaise;
        if (!Number.isSafeInteger(netDisbursedPaise)) {
          sendJson(res, 500, { error: 'SAFE_INTEGER_OVERFLOW' });
          return;
        }

        const pendingCount = Number(metrics?.pending_count ?? 0);
        const dispatchingCount = Number(metrics?.dispatching_count ?? 0);
        const retryWaitCount = Number(metrics?.retry_wait_count ?? 0);
        const succeededCount = Number(metrics?.succeeded_count ?? 0);
        const deadLetterCount = Number(metrics?.dead_letter_count ?? 0);
        const staleLeaseCount = Number(metrics?.stale_lease_count ?? 0);
        const missingUtrCount = Number(metrics?.missing_utr_count ?? 0);
        const ambiguousOutcomeCount = Number(metrics?.ambiguous_outcome_count ?? 0);
        // PENDING_RECONCILIATION is a provider-confirmed, non-terminal park: the payout may already have
        // moved but the row is not SUCCEEDED. Its money stays OUT of totalSucceededPaise /
        // totalDisbursedPaise and is reported separately as pendingReconciliationPaise.
        const pendingReconciliationCount = Number(metrics?.pending_reconciliation_count ?? 0);
        const duplicateUtrReconciliationCount = Number(metrics?.duplicate_utr_reconciliation_count ?? 0);
        const pendingReconciliationPaise = parseSafePgBigInt(metrics?.pending_reconciliation_paise);
        if (pendingReconciliationPaise === null || pendingReconciliationPaise < 0) {
          sendJson(res, 500, { error: 'SAFE_INTEGER_OVERFLOW' });
          return;
        }
        const unmatchedWebhookCount = reconcileData.unmatchedWebhookCount;

        const outboxConsistent = staleLeaseCount === 0 && missingUtrCount === 0;
        // P1-07: Include unmatchedWebhookCount === 0 in fullySettled & reconciled
        const fullySettled =
          outboxConsistent &&
          pendingCount === 0 &&
          dispatchingCount === 0 &&
          retryWaitCount === 0 &&
          pendingReconciliationCount === 0 &&
          deadLetterCount === 0 &&
          ambiguousOutcomeCount === 0 &&
          unmatchedWebhookCount === 0 &&
          reversalOutstandingPaise === 0;

        sendJson(res, 200, {
          tenantId: auth.ctx.tenantId,
          pendingCount,
          dispatchingCount,
          retryWaitCount,
          pendingReconciliationCount,
          duplicateUtrReconciliationCount,
          pendingReconciliationPaise,
          succeededCount,
          deadLetterCount,
          staleLeaseCount,
          missingUtrCount,
          ambiguousOutcomeCount,
          unmatchedWebhookCount,
          totalSucceededPaise,
          totalDisbursedPaise: totalSucceededPaise,
          reversalOutstandingPaise,
          netDisbursedPaise,
          outboxConsistent,
          fullySettled,
          reconciled: fullySettled,
        });
        return;
      }

      if (method === 'POST' && url === '/api/payouts/claim') {
        if (!sessionSecret) {
          sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
          return;
        }
        const auth = await authenticateDurableRoles(req, ['ADMIN']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error });
          return;
        }
        if (!activePgPool) {
          sendJson(res, 503, { error: 'DATABASE_NOT_CONFIGURED' });
          return;
        }
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const { limit, leaseSeconds, reclaimExpired } = parsed as {
          limit?: unknown;
          leaseSeconds?: unknown;
          reclaimExpired?: unknown;
        };
        if (
          typeof limit !== 'number' ||
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > 50
        ) {
          sendJson(res, 400, { error: 'INVALID_BATCH_LIMIT', reason: 'limit must be an integer between 1 and 50.' });
          return;
        }
        if (leaseSeconds !== undefined && (typeof leaseSeconds !== 'number' || !Number.isSafeInteger(leaseSeconds))) {
          sendJson(res, 400, { error: 'INVALID_LEASE_SECONDS' });
          return;
        }
        if (reclaimExpired !== undefined && typeof reclaimExpired !== 'boolean') {
          sendJson(res, 400, { error: 'INVALID_RECLAIM_EXPIRED_FLAG' });
          return;
        }
        try {
          const claimOptions = {
            claimOwner: auth.ctx.sub,
            ...(typeof leaseSeconds === 'number' ? { leaseSeconds } : {}),
          };
          if (reclaimExpired) {
            const recovery = await withTenantTx(activePgPool, { tenantId: auth.ctx.tenantId }, (client) =>
              reclaimExpiredPayoutClaims(client, limit, claimOptions)
            );
            sendJson(res, 200, {
              mode: 'RECLAIM_EXPIRED',
              reclaimed: recovery.reclaimed,
              deadLettered: recovery.deadLettered,
              reclaimedCount: recovery.reclaimedCount,
              deadLetteredCount: recovery.deadLetteredCount,
              deadLetteredIds: recovery.deadLetteredIds,
              claimed: recovery.reclaimed,
              count: recovery.reclaimedCount,
            });
            return;
          }
          const claimed = await withTenantTx(activePgPool, { tenantId: auth.ctx.tenantId }, (client) =>
            claimNextPayoutBatch(client, limit, claimOptions)
          );
          sendJson(res, 200, {
            claimed,
            count: claimed.length,
            mode: 'CLAIM_DUE',
          });
        } catch (err) {
          if (err instanceof Error && err.message.startsWith('INVALID_')) {
            sendJson(res, 400, { error: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      if (method === 'POST' && url === '/api/chat/messages') {
        if (!sessionSecret) {
          sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
          return;
        }
        const auth = await authenticateDurableRoles(req, ['BUYER', 'AGENCY', 'WORKER', 'ADMIN']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error });
          return;
        }
        if (!activePgPool) {
          sendJson(res, 503, { error: 'DATABASE_NOT_CONFIGURED' });
          return;
        }
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        // Explicitly ignore any client-supplied tenantId, senderId, senderRole, leak_blocked, or leak_codes
        const { id, shiftId, body } = parsed as { id?: unknown; shiftId?: unknown; body?: unknown };
        if (typeof shiftId !== 'string' || !shiftId.trim() || typeof body !== 'string') {
          sendJson(res, 400, { error: 'INVALID_CHAT_MESSAGE_INPUT' });
          return;
        }
        if (id !== undefined && (typeof id !== 'string' || !STRICT_UUID_REGEX.test(id))) {
          sendJson(res, 400, { error: 'INVALID_MESSAGE_ID' });
          return;
        }
        try {
          const outcome = await withTenantTx(activePgPool, { tenantId: auth.ctx.tenantId }, async (client) => {
            const access = await verifyShiftAccess(client, {
              tenantId: auth.ctx.tenantId,
              shiftId,
              actorSub: auth.ctx.sub,
              role: auth.ctx.role,
            });
            if (!access.ok) {
              return { ok: false as const, status: access.status, error: access.error };
            }
            const saved = await appendShiftMessage(client, {
              ...(typeof id === 'string' ? { id } : {}),
              tenantId: auth.ctx.tenantId,
              shiftId,
              senderRole: auth.ctx.role,
              senderId: auth.ctx.sub,
              rawBody: body,
            });
            return { ok: true as const, saved };
          });
          if (!outcome.ok) {
            sendJson(res, outcome.status, { error: outcome.error });
            return;
          }
          sendJson(res, 201, {
            senderId: auth.ctx.sub,
            senderRole: auth.ctx.role,
            message: outcome.saved,
            leakBlocked: outcome.saved.leakBlocked,
            leakCodes: outcome.saved.leakCodes,
          });
        } catch (err) {
          if (err instanceof ShiftMessageValidationError) {
            sendJson(res, 422, { error: err.code });
            return;
          }
          if (err instanceof Error && err.message.startsWith('INVALID_')) {
            sendJson(res, 400, { error: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      if (method === 'POST' && url === '/api/sponsor/reservations') {
        if (!sessionSecret) {
          sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
          return;
        }
        const auth = await authenticateDurableRoles(req, ['BUYER', 'ADMIN']);
        if (!auth.ok) {
          sendJson(res, auth.status, { error: auth.error });
          return;
        }
        if (!activePgPool) {
          sendJson(res, 503, { error: 'DATABASE_NOT_CONFIGURED' });
          return;
        }
        const rawBody = await readRawBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, { error: 'INVALID_JSON_PAYLOAD' });
          return;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(res, 400, { error: 'INVALID_JSON_OBJECT' });
          return;
        }
        const { id, walletId, idempotencyKey, trialHotelRef, tierCode, amountPaise } = parsed as {
          id?: unknown;
          walletId?: unknown;
          idempotencyKey?: unknown;
          trialHotelRef?: unknown;
          tierCode?: unknown;
          amountPaise?: unknown;
        };
        if (
          typeof walletId !== 'string' ||
          !STRICT_UUID_REGEX.test(walletId) ||
          typeof idempotencyKey !== 'string' ||
          !idempotencyKey.trim() ||
          typeof trialHotelRef !== 'string' ||
          !trialHotelRef.trim()
        ) {
          sendJson(res, 400, { error: 'INVALID_RESERVATION_INPUT' });
          return;
        }
        if (id !== undefined && (typeof id !== 'string' || !STRICT_UUID_REGEX.test(id))) {
          sendJson(res, 400, { error: 'INVALID_RESERVATION_ID' });
          return;
        }
        // P1-01: Derive authoritative amountPaise strictly from server-side tier pricing
        let resolvedTier: SponsorTierCode;
        if (tierCode === undefined) {
          if (amountPaise === SPONSOR_TIER_PRICING_PAISE.TRIAL_STANDARD) {
            resolvedTier = 'TRIAL_STANDARD';
          } else if (amountPaise !== undefined) {
            sendJson(res, 400, {
              error: 'INVALID_TIER_AMOUNT',
              reason: 'Omitted tierCode defaults to TRIAL_STANDARD (77500 paise); supply explicit tierCode for pack tiers.',
            });
            return;
          } else {
            sendJson(res, 400, { error: 'INVALID_TIER_CODE' });
            return;
          }
        } else if (
          typeof tierCode === 'string' &&
          Object.prototype.hasOwnProperty.call(SPONSOR_TIER_PRICING_PAISE, tierCode)
        ) {
          resolvedTier = tierCode as SponsorTierCode;
        } else {
          sendJson(res, 400, { error: 'INVALID_TIER_CODE' });
          return;
        }
        const authoritativeAmountPaise = SPONSOR_TIER_PRICING_PAISE[resolvedTier];
        if (amountPaise !== undefined) {
          if (typeof amountPaise !== 'number' || !Number.isSafeInteger(amountPaise) || amountPaise !== authoritativeAmountPaise) {
            sendJson(res, 400, {
              error: 'INVALID_TIER_AMOUNT',
              reason: 'Client-supplied amountPaise does not match authoritative server tier price.',
            });
            return;
          }
        }
        const normalizedTrialHotelRef = trialHotelRef.trim().toUpperCase();
        if (resolvedTier === 'TRIAL_STANDARD' && normalizedTrialHotelRef.length < 4) {
          sendJson(res, 400, {
            error: 'INVALID_TRIAL_HOTEL_REF',
            reason: 'TRIAL_STANDARD requires a canonical trialHotelRef of at least 4 characters.',
          });
          return;
        }
        try {
          const outcome = await withTenantTx(activePgPool, { tenantId: auth.ctx.tenantId }, async (client) => {
            const access = await verifySponsorWalletAccess(client, {
              tenantId: auth.ctx.tenantId,
              walletId,
              actorSub: auth.ctx.sub,
              role: auth.ctx.role,
            });
            if (!access.ok) {
              return { ok: false as const, status: access.status, error: access.error };
            }
            const result = await reserveSponsorBudget(client, {
              ...(typeof id === 'string' ? { id } : {}),
              tenantId: auth.ctx.tenantId,
              walletId,
              idempotencyKey,
              trialHotelRef: normalizedTrialHotelRef,
              tierCode: resolvedTier,
              amountPaise: authoritativeAmountPaise,
            });
            return { ok: true as const, result };
          });
          if (!outcome.ok) {
            sendJson(res, outcome.status, { error: outcome.error });
            return;
          }
          const result = outcome.result;
          if (result.reserved) {
            sendJson(res, 201, result);
            return;
          }
          if (result.reason === 'REPLAY_MATCHED') {
            sendJson(res, 200, result);
            return;
          }
          if (result.reason === 'TRIAL_ALREADY_REDEEMED') {
            sendJson(res, 409, {
              reserved: false,
              error: 'TRIAL_ALREADY_REDEEMED',
              reason: result.reason,
            });
            return;
          }
          sendJson(res, 409, {
            reserved: false,
            error: 'IDEMPOTENCY_CONFLICT',
            reason: result.reason,
            existing: result.existing,
          });
        } catch (err) {
          if (err instanceof Error && err.message.startsWith('INVALID_')) {
            sendJson(res, 400, { error: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      // [V4-WIRE-RFC9110] A known path family with an unsupported method is a 405 with an accurate Allow
      // (RFC 9110 §15.5.6), never a bare 404. This runs last, so every handler that claimed the request —
      // including 401/403 auth, MFA and CSRF outcomes — has already answered and cannot be bypassed.
      // HEAD keeps the pre-existing 404 fallback, matching the productApi legacy-route contract.
      const allowedHere = serverRouteAllowedMethods(url);
      if (allowedHere && method !== 'HEAD' && !allowedHere.includes(method)) {
        sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', path: url, allow: [...allowedHere] }, {
          Allow: formatMethodAllowList(allowedHere),
        });
        return;
      }

      sendJson(res, 404, { error: 'NOT_FOUND', path: url });
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE' }, { Connection: 'close' });
        return;
      }
      const mapped = mapPgErrorToHttp(err);
      if (mapped) {
        sendJson(res, mapped.status, { error: mapped.error });
        return;
      }
      logger.error({ reqId, method, route: routeLabel, err }, 'unhandled_server_error');
      sendJson(res, 500, { error: 'INTERNAL_SERVER_ERROR' });
    }
  };
  return Object.assign(requestListener, { shutdown });
}

export function createAtithiOpsServer(config?: ServerConfig): http.Server & { shutdownGm25(): Promise<void> } {
  const listener = createAtithiOpsRequestListener(config);
  const server = Object.assign(http.createServer(listener), { shutdownGm25: listener.shutdown });
  server.once('close', () => {
    void listener.shutdown().catch(() => { console.error('ATITHIOPS_RUNTIME_SHUTDOWN_FAILED'); });
  });
  return server;
}

// Start standalone when invoked directly: `npx tsx server/index.ts`
const isMain = Boolean(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href);
if (isMain) {
  const port = Number(process.env.PORT ?? 4000);
  const pgPool = process.env.DATABASE_URL?.trim() ? createPgPool() : undefined;
  const server = createAtithiOpsServer(pgPool ? { pgPool } : undefined);
  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.close(async () => {
      try { await server.shutdownGm25(); } catch { console.error('ATITHIOPS_RUNTIME_SHUTDOWN_FAILED'); }
      if (pgPool) {
        try {
          await pgPool.end();
        } catch (err) {
          // Pool close is best-effort during shutdown; log only a scrubbed error code, never the message.
          const code = (err as { code?: unknown } | null)?.code;
          console.warn('ATITHIOPS_PG_POOL_CLOSE_WARN', typeof code === 'string' ? code : 'UNKNOWN');
        }
      }
      process.exit(0);
    });
    // Force exit only if keep-alive connections hang during shutdown
    setTimeout(() => process.exit(signal === 'SIGINT' ? 130 : 143), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, '127.0.0.1', () => {
    console.log(`AtithiOps API listening on http://127.0.0.1:${port}`);
  });
}
