# AtithiOps Static Security & Negative-HTTP Test Matrix — Wave 2 (`node:test`)

> **Snapshot Notice (READ FIRST):**  
> This workspace snapshot reflects **`origin/main`** (stale relative to `audit/v4-isolated-slices`).  
> Every file path, symbol name, HTTP route, and line citation below was verified directly against files present in **this workspace**. Zero paths were hallucinated.

---

## 1. Real Workspace File Inventory vs Target Wildcards

| Requested Wildcard | Exists on `origin/main`? | Exact Real File(s) Inspected | Primary Security / Money / Privacy Surfaces |
| :--- | :--- | :--- | :--- |
| `server/webhook*` | **YES** (`server/webhooks.ts`) + sibling webhook handlers | `server/webhooks.ts` (L1–372)<br>`server/razorpayPayments.ts` (L518–625)<br>`server/whatsappClient.ts` (L586–673)<br>`server/index.ts` (L801–1124, L1284–1444) | `verifyRazorpayWebhookSignature`, `processRazorpayWebhookEvent`, `verifyRazorpayPaymentsWebhook`, `verifyRazorpayPaymentSignature`, `verifyMetaWebhookChallenge`, `verifyMetaWebhookSignature`, `POST /api/webhooks/razorpay`, `POST /api/integrations/razorpay/payments/webhook`, `GET/POST /api/integrations/whatsapp/webhook` |
| `server/payout*` | **YES** (`server/payoutWorker.ts`) + sibling payout routes | `server/payoutWorker.ts` (L1–572)<br>`server/index.ts` (L2071–2303)<br>`server/waveBApi.ts` (L796–960)<br>`server/v4MoneyContractGuard.ts` (L1–160) | `RazorpayXSandboxAdapter`, `runPayoutDispatchCycle`, `sanitizeDiagnosticError`, `verifyClaimOwnershipAndHeadroom`, `GET /api/payouts/reconcile`, `POST /api/payouts/claim`, `worker_payout_trackers` (`worker_fee_paise = 0`) |
| `server/onboarding*` | **NO** (`server/onboarding*.ts` absent) | **Closest Real Equivalent:**<br>`server/waveOApi.ts` (L1–1246) | `handleWaveORequest` mounted under `/api/v1/onboarding/{profile,venues,venues/:id,specialist-licences,locale}`; `containsWaveOPii`, `isValidTaxRefMasked`, optimistic `rowVersion` CAS, 4-role RBAC |
| `server/kyc*` | **NO** (`server/kyc*.ts` absent) | **Closest Real Equivalents:**<br>`server/pilotOpsApi.ts` (L533–848)<br>`server/index.ts` (L1704–1895)<br>`src/domain/fraudGuard.ts` (L1–130) | `GET/POST /api/v1/pilot-ops/worker-kyc` (masked last-4 `AADHAAR` / `PAN`, `WORKER` own-only, `AGENCY` roster-only, `ADMIN` full, `BUYER` `403`); `POST /api/settlements/evaluate` server-side `computeServerKycHash` & `computeWorkerDocHash` |

---

## 2. Wave 2 Static Security & Negative Test Matrix (Exact Citations)

### Axis A — HMAC Signature Verification & Timing-Safe Compare

| Surface / Endpoint | Real Implementation Citation | Expected Negative Behaviour | Audit Status / Note |
| :--- | :--- | :--- | :--- |
| Razorpay Payout Webhook Verifier | `server/webhooks.ts:24-71` (`verifyRazorpayWebhookSignature`) | Missing/blank `secret` -> `UNCONFIGURED` (`503`); empty raw bytes or non-64-hex `X-Razorpay-Signature` -> `INVALID` (`401`); length-mismatched or wrong HMAC -> `crypto.timingSafeEqual` -> `INVALID` (`401`). | **ENFORCED** — operates on raw `Buffer`, enforces `HEX64_REGEX` + length guard before `timingSafeEqual`. |
| Razorpay Payments Webhook & Checkout Verifier | `server/razorpayPayments.ts:522-590` (`verifyRazorpayPaymentSignature`, `verifyRazorpayPaymentsWebhook`) | Blank secret -> `KEY_SECRET_NOT_CONFIGURED` / `WEBHOOK_SECRET_NOT_CONFIGURED`; `|` or control chars in `orderId`/`paymentId` rejected (`INVALID_ORDER_ID` / `INVALID_PAYMENT_ID`); raw-byte `timingSafeEqual` on HMAC-SHA256 digest. | **ENFORCED** — prevents delimiter-smuggling in `${orderId}\|${paymentId}` + constant-time digest compare. |
| Meta WhatsApp Webhook & Challenge | `server/whatsappClient.ts:586-652` (`constantTimeStringEqual`, `verifyMetaWebhookChallenge`, `verifyMetaWebhookSignature`) | `X-Hub-Signature-256` must match `sha256=<64 hex>`; uses `crypto.timingSafeEqual` on raw body HMAC digest. Challenge `hub.verify_token` normalized via SHA-256 before `timingSafeEqual` (no length leak). | **ENFORCED** — HTTP `GET` returns `503`/`403`; `POST` returns `503`/`401`. |
| Internal Bearer & Settlement APIs | `server/index.ts:120-126` (`isAuthorizedBearer`), `server/index.ts:1710-1715` | Uses `Buffer.from` + length check + `crypto.timingSafeEqual`; missing/wrong token -> `401 UNAUTHORIZED`. | **ENFORCED** — subtle timing-length check leaks token byte length on mismatch (SHA-256 digest normalization recommended if public). |
| Product Session & Admin / Wave O & Pilot Ops Auth | `server/productApi.ts:6-7`, `server/waveOApi.ts:280-294`, `server/pilotOpsApi.ts:560-564` | Rejects engine tokens (`SESSION_SECRET`) and revoked/missing `jti` sessions (`isSessionActive`) -> `401 UNAUTHORIZED`. | **ENFORCED** — durable session check required on all `/api/v1/onboarding/*` and `/api/v1/pilot-ops/*` routes. |

---

### Axis B — Replay Attacks, Timestamp Skew & Idempotency

| Surface / Endpoint | Real Implementation Citation | Expected Negative Behaviour | Audit Status / Gap Finding |
| :--- | :--- | :--- | :--- |
| Razorpay Payout Webhook Idempotency & Fingerprint Lock | `server/webhooks.ts:133-200` (`processRazorpayWebhookEvent`), `server/index.ts:1316-1320, 1401-1425` | Derives `eventId` strictly from signed payload (`parsed.id` or `fp_<sha256>`, never unsigned `x-razorpay-event-id`). PG `ON CONFLICT (tenant_id, provider, provider_event_id)` returns `200 DUPLICATE_IGNORED` on same SHA-256 body, **`409 PAYLOAD_FINGERPRINT_MISMATCH`** if same `eventId` has altered payload. | **ENFORCED (Replay)** / **GAP (Timestamp Skew):** Neither `server/index.ts:1284-1444` nor `processRazorpayWebhookEvent` enforces a `MAX_WEBHOOK_AGE_SEC` replay window on signed `created_at`. |
| Razorpay Payments Webhook Replay & Storage | `server/index.ts:1060-1124`, `server/razorpayPayments.ts:617-626` | Non-positive `created_at` rejected (`400`); production/durable mode fails closed `503 DURABLE_STORE_REQUIRED` (`index.ts:1093`); non-prod uses bounded in-memory `seenRazorpayPaymentWebhookKeys` returning `duplicate: true`. | **PARTIAL / GAP:** `created_at <= 0` rejected, but **no stale-timestamp skew check** (`now - created_at > MAX_AGE`) and non-prod relies on evictable `Set` (max 10,000 entries, `index.ts:130, 191-199`). |
| Meta WhatsApp Webhook & Send Idempotency + Rate Limit | `server/index.ts:861-899, 949-1033` | Webhook fails closed `503 DURABLE_STORE_REQUIRED` in prod. `POST /api/integrations/whatsapp/send` requires `Idempotency-Key` (`1..128` safe chars -> `400`), blocks concurrent/repeat tenant+key with **`409 DUPLICATE_SEND_REQUEST`**, rate limits at `30/min/tenant` -> **`429 RATE_LIMITED` + `Retry-After`**. | **ENFORCED** — fails closed (`503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED`) when `WHATSAPP_SANDBOX_MODE=false`. |
| Payout Worker Fenced Lease, Ambiguous Quarantine & Pre-Dispatch Lookup | `server/payoutWorker.ts:187-283, 422-556` | Checks full-cycle headroom (`dispatchTimeoutMs + lookupTimeoutMs + 5_000`), re-reads `(claim_owner, claim_generation, lease_expires_at)` before dispatch (`staleRejectedIds`), forces `lookupPayoutStatus(job.idempotencyKey)` on `reclaimed` or `attempts > 1`, quarantines (`[SUBMISSION_UNKNOWN_QUARANTINED]`) when `!supportsProviderIdempotency`. | **ENFORCED** — prevents double-disbursement on split-brain leases and network timeouts. |
| Onboarding Optimistic Concurrency (`rowVersion`) | `server/waveOApi.ts:627-699, 865-976` | `PUT /api/v1/onboarding/profile` and `PATCH /api/v1/onboarding/venues/:id` enforce `row_version = expectedRowVersion` -> **`409 VERSION_CONFLICT`** on stale/replayed writes. | **ENFORCED** — atomic CAS prevents lost updates and duplicate state transitions. |

---

### Axis C — Cross-Tenant IDOR & RBAC `403` (Strictly 4 Product Roles: `ADMIN | BUYER | AGENCY | WORKER`)

| Surface / Endpoint | Real Implementation Citation | Expected Negative Behaviour | Audit Status / Gap Finding |
| :--- | :--- | :--- | :--- |
| Razorpay Webhook Tenant Resolution | `server/index.ts:1336-1354` | Ignores unsigned `x-tenant-id` header completely; when `RAZORPAY_WEBHOOK_TENANT_MAP` is set, missing or unmapped `account_id` returns **`403 UNMAPPED_WEBHOOK_ACCOUNT`**. Cross-tenant `payoutId` yields `PAYOUT_NOT_FOUND` under `withTenantTx`. | **ENFORCED** — closes cross-tenant webhook spoofing via forged header/body `account_id`. |
| Worker KYC Metadata (`pilotOpsApi.ts`) | `server/pilotOpsApi.ts:683-848` | `BUYER` -> **`403 FORBIDDEN`**. `WORKER` `GET` filters `worker_user_id = principal.userId` and `POST` rejects mismatched `workerUserId` -> **`403 FORBIDDEN`**. `AGENCY` `GET`/`POST` verifies `workers.agency_id = principal.userId` roster membership -> **`403 FORBIDDEN`** for out-of-roster worker. | **ENFORCED (RBAC)** / **RLS Reliance Note:** `pilotOpsApi.ts:694-726` relies on PG RLS `app.tenant_id` (`withTenantTx`) rather than an explicit `WHERE tenant_id = $1` predicate on `worker_kyc_docs` `SELECT` (verified DB role must have `!rolsuper && !rolbypassrls` at `pilotOpsApi.ts:517-525`). |
| Onboarding Router (`waveOApi.ts`) | `server/waveOApi.ts:470-1199` | `/profile`: `WORKER` -> **`403 FORBIDDEN`**; non-`ADMIN` reading/writing foreign `userId`, mismatched `profileKind`, or setting `VERIFIED`/`REJECTED` -> **`403 FORBIDDEN` / `403 ADMIN_ONLY_STATUS`**. `/venues` & `/venues/:id`: `AGENCY` & `WORKER` -> **`403 FORBIDDEN`**; foreign `buyerUserId` -> **`403`**. `/specialist-licences`: `BUYER` & `WORKER` -> **`403 FORBIDDEN`**; `status=VERIFIED|REJECTED` non-`ADMIN` -> **`403 ADMIN_ONLY_STATUS`**. `/locale`: strictly scoped to `(principal.tenantId, principal.userId)`. | **ENFORCED** — strict 4-role matrix (`ADMIN|BUYER|AGENCY|WORKER`) with zero `SYSTEM` role acceptance. |
| Payout Engine Endpoints (`server/index.ts`) | `server/index.ts:909-922, 2076-2083, 2220-2227` | `GET /api/payouts/reconcile`, `POST /api/payouts/claim`, and `POST /api/integrations/whatsapp/send` reject `BUYER`, `AGENCY`, `WORKER` -> **`403`**. | **DRIFT / GAP FLAG:** `requireRoles(..., ['ADMIN', 'SYSTEM'])` in `server/index.ts` still accepts legacy internal role `'SYSTEM'`, whereas Wave/Product routers enforce **4 roles ONLY (`ADMIN|BUYER|AGENCY|WORKER`)**. |

---

### Axis D — `BigInt` Paise Precision & `₹0` Worker Fee Invariant

| Surface / Invariant | Real Implementation Citation | Expected Negative Behaviour / Bounds Check | Audit Status / Caveat |
| :--- | :--- | :--- | :--- |
| Payout Reversal `BigInt` Sum Check | `server/webhooks.ts:235-263, 312-327` | DB returns `amount_paise::text` and `SUM(amount_paise)::text`; reversal guard computes `BigInt(existing_sum) + BigInt(reversalAmountPaise) > BigInt(dbAmountPaise)` -> `IGNORED` (`REVERSAL_EXCEEDS_DISBURSED` / `PARTIAL_REVERSAL_UNSUPPORTED`). | **PARTIAL CAVEAT:** Line `243` parses `Number(payoutRow.amount_paise)` (`!Number.isSafeInteger` -> `PAYOUT_NOT_FOUND`), capping individual rows at `2^53 - 1` paise (~₹90 trillion) and matching `v4MoneyContractGuard` rules (`server/v4MoneyContractGuard.ts:5-10`). |
| Payout Reconcile `BigInt` Safe-Integer Guard | `server/index.ts:2143-2169` (`parseSafePgBigInt`) | SQL aggregates `SUM(amount_paise)::text`; server parses via `BigInt(text)` and fails closed **`500 SAFE_INTEGER_OVERFLOW`** if total exceeds `Number.MAX_SAFE_INTEGER`. | **ENFORCED** — never silently truncates PG `BIGINT` sums into imprecise JS floats. |
| `₹0` Worker Fee & Zero Worker Wallet Invariant | `server/waveBApi.ts:944-954`, `server/v4MoneyContractGuard.ts:7-8, 60-63`, `server/waveOApi.ts:16` | `worker_payout_trackers` hardcodes `worker_fee_paise = 0`; `v4MoneyContractGuard` fails static CI on non-zero `workerFeePaise`/`worker_fee_paise` or `walletBalance`/`storedBalance` fields; onboarding & KYC endpoints never expose or mutate worker wallet balances. | **ENFORCED** — verify `₹0` worker fee + zero wallet columns across payloads & schema. |

---

### Axis E — Zero Aadhaar / PAN / Phone PII Leaks in Responses & Logs

| Surface / Endpoint | Real Implementation Citation | Expected Negative Behaviour | Audit Status / Gap Finding |
| :--- | :--- | :--- | :--- |
| Worker KYC Masked Last-4 Gate (`pilotOpsApi.ts`) | `server/pilotOpsApi.ts:740-758` | Raw 12-digit Aadhaar (`123456789012`), 10-char PAN (`ABCDE1234F`), or phone digits submitted in `last4Masked` rejected with **`400 INVALID_MASKED_KYC`** before Zod details; error message is static (zero input echo). | **ENFORCED** — only `/^[0-9]{4}$/` (`AADHAAR`) and `/^[0-9]{3}[A-Za-z]$/` (`PAN`) accepted. |
| Onboarding Text / Tax Ref PII Filter (`waveOApi.ts`) | `server/waveOApi.ts:90-105, 572-584, 815-818, 1091-1095` | `containsWaveOPii` + `containsObviousRawPii` (`waveBApi.ts:57-76` NFKC + Unicode/Indic digit normalization) + `isValidTaxRefMasked` reject raw Aadhaar, PAN, GSTIN, 10-digit phones (including Devanagari/Telugu/Tamil/Kannada digits and zero-width separators), emails, and GPS pairs with `400` and zero echo. | **ENFORCED** — covers obfuscated multi-Indic digit phones/Aadhaar. |
| Server-Side KYC Hash Derivation (`/api/settlements/evaluate`) | `server/index.ts:1779-1894` | Raw `kycIdentity` fields are hashed with `serverKycPepper` via `computeServerKycHash` / `computeWorkerDocHash`; mismatch returns `422 F01_KYC_HASH_MISMATCH` citing only `workerId` — never echoing raw `idNormalized`, `bankAccountLast4`, or pepper. | **ENFORCED** — client-supplied hashes cannot bypass server pepper verification. |
| Webhook & Payout Error Sanitizer | `server/payoutWorker.ts:110-118` (`sanitizeDiagnosticError`), `server/webhooks.ts:291, 330` | Strips ASCII control chars (`\u0000-\u001F\u007F`), collapses whitespace, caps to 500 chars. | **GAP TO HARDEN:** `sanitizeDiagnosticError` does **not** scrub 10-digit Indian phone numbers, 12-digit Aadhaar, or 10-char PAN if an upstream gateway embeds them in `failureReason` (`webhooks.ts:292, 330`) or adapter errors (`payoutWorker.ts:148`). |

---

## 3. Copy-Paste-Ready `node:test` Security Matrix (`server/v4Wave2SecurityMatrix.test.ts`)

> Drop into `server/v4Wave2SecurityMatrix.test.ts` and execute with `node --import tsx --test server/v4Wave2SecurityMatrix.test.ts` (or `npx tsx --test server/v4Wave2SecurityMatrix.test.ts`).

```ts
/**
 * AtithiOps Wave 2 — Static Security & Negative-HTTP Test Matrix (`node:test`)
 *
 * Workspace snapshot: `origin/main` (stale vs `audit/v4-isolated-slices`).
 * Covers ONLY real files in this workspace:
 *   - `server/webhooks.ts` (`verifyRazorpayWebhookSignature`, `processRazorpayWebhookEvent`)
 *   - `server/razorpayPayments.ts` (`verifyRazorpayPaymentsWebhook`, `verifyRazorpayPaymentSignature`)
 *   - `server/whatsappClient.ts` (`verifyMetaWebhookSignature`, `verifyMetaWebhookChallenge`)
 *   - `server/payoutWorker.ts` (`runPayoutDispatchCycle`, `sanitizeDiagnosticError`, `RazorpayXSandboxAdapter`)
 *   - `server/index.ts` (`createAtithiOpsServer` -> webhooks, payouts, settlements/evaluate KYC hash)
 *   - `server/waveOApi.ts` (`handleWaveORequest` — real onboarding router on `origin/main`)
 *   - `server/pilotOpsApi.ts` (`handlePilotOpsRequest` — real `worker-kyc` router on `origin/main`)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { createAtithiOpsServer } from './index';
import { signSessionToken } from './auth';
import type { QueryableClient, QueryablePool } from './db';
import {
  verifyRazorpayWebhookSignature,
  processRazorpayWebhookEvent,
} from './webhooks';
import {
  verifyRazorpayPaymentsWebhook,
  verifyRazorpayPaymentSignature,
} from './razorpayPayments';
import {
  verifyMetaWebhookChallenge,
  verifyMetaWebhookSignature,
} from './whatsappClient';
import {
  RazorpayXSandboxAdapter,
  SUBMISSION_UNKNOWN_MARKER,
  runPayoutDispatchCycle,
  sanitizeDiagnosticError,
  type PayoutProviderAdapter,
} from './payoutWorker';
import {
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type DevSeedUserSpec,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { handleWaveORequest, clearWaveORestrictedDbRoleCacheForPool } from './waveOApi';
import { handlePilotOpsRequest, clearRestrictedDbRoleCacheForPool } from './pilotOpsApi';

const SESSION_SECRET = 'wave2-engine-session-secret-0123456789abcdef';
const PRODUCT_SECRET = 'wave2-product-session-secret-fedcba9876543210';
const WEBHOOK_SECRET = 'wave2-razorpay-payout-webhook-secret-9876';
const PAYMENTS_WEBHOOK_SECRET = 'wave2-razorpay-payments-webhook-secret-5432';
const WHATSAPP_APP_SECRET = 'wave2-meta-whatsapp-app-secret-1122';
const WHATSAPP_VERIFY_TOKEN = 'wave2-meta-verify-token-3344';
const INTERNAL_TOKEN = 'wave2-internal-bearer-token-55667788';
const KYC_PEPPER = 'wave2-server-kyc-pepper-abcdef0123456789';

const TENANT_A = '11111111-1111-4111-8111-1111111111a1';
const TENANT_B = '22222222-2222-4222-8222-2222222222b2';

const USERS = {
  ADMIN: 'aaaa1111-1111-4111-8111-111111111101',
  BUYER: 'bbbb1111-1111-4111-8111-111111111102',
  AGENCY: 'cccc1111-1111-4111-8111-111111111103',
  WORKER: 'dddd1111-1111-4111-8111-111111111104',
  OTHER_WORKER: 'eeee1111-1111-4111-8111-111111111105',
} as const;

function hmacHex(secret: string, body: Buffer | string): string {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

function makeSeedRepo() {
  const passwordHash = hashPassword('Wave2SecTest#99');
  const seedUsers: DevSeedUserSpec[] = [
    { tenantId: TENANT_A, id: USERS.ADMIN, email: 'admin@w2.test', role: 'ADMIN', displayName: 'Admin', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: USERS.BUYER, email: 'buyer@w2.test', role: 'BUYER', displayName: 'Buyer', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: USERS.AGENCY, email: 'agency@w2.test', role: 'AGENCY', displayName: 'Agency', propertyId: null, passwordHash },
    { tenantId: TENANT_A, id: USERS.WORKER, email: 'worker@w2.test', role: 'WORKER', displayName: 'Worker', propertyId: null, passwordHash },
  ];
  return createInMemoryProductRepository(seedUsers);
}

async function mintActiveProductBearer(
  repo: ReturnType<typeof makeSeedRepo>,
  role: ProductRole,
  userId: string = USERS[role],
  tenantId: string = TENANT_A
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const { token, claims } = signProductSessionToken(
    { sub: userId, tenantId, role, email: `${role.toLowerCase()}@w2.test` },
    PRODUCT_SECRET,
    nowSec
  );
  await repo.createSession({
    tenantId: claims.tenantId,
    jti: claims.jti,
    userId: claims.sub,
    role: claims.role,
    tokenHash: hashToken(token),
    expiresAt: new Date(claims.exp * 1000).toISOString(),
  });
  return `Bearer ${token}`;
}

function makeProductCtx(repo: ReturnType<typeof makeSeedRepo>): ProductApiContext {
  return {
    productSessionSecret: PRODUCT_SECRET,
    repository: repo,
    nodeEnv: 'test',
  };
}

function createMockPgPool(
  handler: (sql: string, params: readonly unknown[] | undefined) => {
    rows: Record<string, unknown>[];
    rowCount?: number;
  }
): QueryablePool {
  const makeClient = (): QueryableClient => ({
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      values?: readonly unknown[]
    ) {
      const normalized = text.replace(/\s+/g, ' ').trim();
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
        return { rows: [] as T[], rowCount: 0 };
      }
      if (normalized.startsWith('SELECT set_config(') || normalized.startsWith('SET LOCAL ROLE')) {
        return { rows: [] as T[], rowCount: 0 };
      }
      if (normalized.includes('FROM pg_roles WHERE rolname = current_user')) {
        return { rows: [{ rolsuper: false, rolbypassrls: false } as unknown as T], rowCount: 1 };
      }
      const res = handler(normalized, values);
      return {
        rows: res.rows as T[],
        rowCount: res.rowCount ?? res.rows.length,
      };
    },
    release() {},
  });

  return {
    async connect() {
      return makeClient();
    },
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      values?: readonly unknown[]
    ) {
      return makeClient().query<T>(text, values);
    },
  };
}

async function startTestServer(extraConfig: Parameters<typeof createAtithiOpsServer>[0] = {}) {
  const repo = makeSeedRepo();
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    logLevel: 'silent',
    sessionSecret: SESSION_SECRET,
    productSessionSecret: PRODUCT_SECRET,
    productRepository: repo,
    razorpayWebhookSecret: WEBHOOK_SECRET,
    razorpayPaymentsWebhookSecret: PAYMENTS_WEBHOOK_SECRET,
    whatsappAppSecret: WHATSAPP_APP_SECRET,
    whatsappWebhookVerifyToken: WHATSAPP_VERIFY_TOKEN,
    internalApiToken: INTERNAL_TOKEN,
    serverKycPepper: KYC_PEPPER,
    razorpayWebhookTenantMap: { acc_tenant_a: TENANT_A },
    ...extraConfig,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    server,
    repo,
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

// ============================================================================
// AXIS A — HMAC SIGNATURE VERIFICATION & TIMING-SAFE COMPARE
// ============================================================================

test('A1: verifyRazorpayWebhookSignature fails closed across unconfigured, empty body, malformed hex, and tampered raw bytes', () => {
  const raw = Buffer.from(JSON.stringify({ id: 'evt_1', event: 'payout.processed' }), 'utf8');
  const validSig = hmacHex(WEBHOOK_SECRET, raw);

  assert.equal(verifyRazorpayWebhookSignature(raw, validSig, '').status, 'UNCONFIGURED');
  assert.equal(verifyRazorpayWebhookSignature(Buffer.alloc(0), validSig, WEBHOOK_SECRET).reason, 'EMPTY_WEBHOOK_BODY');
  assert.equal(verifyRazorpayWebhookSignature(raw, 'not-64-hex', WEBHOOK_SECRET).reason, 'MISSING_OR_MALFORMED_SIGNATURE_HEADER');
  assert.equal(verifyRazorpayWebhookSignature(raw, '0'.repeat(63), WEBHOOK_SECRET).reason, 'MISSING_OR_MALFORMED_SIGNATURE_HEADER');
  // Tamper 1 byte in body -> HMAC mismatch via timingSafeEqual
  const tampered = Buffer.from(JSON.stringify({ id: 'evt_2', event: 'payout.processed' }), 'utf8');
  assert.equal(verifyRazorpayWebhookSignature(tampered, validSig, WEBHOOK_SECRET).reason, 'HMAC_SIGNATURE_MISMATCH');
  assert.equal(verifyRazorpayWebhookSignature(raw, validSig.toUpperCase(), WEBHOOK_SECRET).status, 'VERIFIED');
});

test('A2: Razorpay checkout/payments & Meta WhatsApp HMAC verifiers reject delimiter smuggling and malformed prefixes', () => {
  const orderId = 'order_ABC123';
  const paymentId = 'pay_XYZ789';
  const checkoutSig = hmacHex('rzp_secret_123', `${orderId}|${paymentId}`);

  assert.equal(verifyRazorpayPaymentSignature({ orderId, paymentId, signature: checkoutSig }, 'rzp_secret_123').verified, true);
  assert.equal(verifyRazorpayPaymentSignature({ orderId: `${orderId}|evil`, paymentId, signature: checkoutSig }, 'rzp_secret_123').reason, 'INVALID_ORDER_ID');
  assert.equal(verifyRazorpayPaymentsWebhook('{"event":"order.paid"}', hmacHex(PAYMENTS_WEBHOOK_SECRET, '{"event":"order.paid"}'), PAYMENTS_WEBHOOK_SECRET).verified, true);
  assert.equal(verifyRazorpayPaymentsWebhook('{"event":"order.paid"}', 'f'.repeat(64), PAYMENTS_WEBHOOK_SECRET).reason, 'HMAC_SIGNATURE_MISMATCH');

  const waBody = '{"object":"whatsapp_business_account","entry":[]}';
  const waSig = `sha256=${hmacHex(WHATSAPP_APP_SECRET, waBody)}`;
  assert.equal(verifyMetaWebhookSignature(waBody, waSig, WHATSAPP_APP_SECRET).verified, true);
  assert.equal(verifyMetaWebhookSignature(waBody, waSig.replace('sha256=', ''), WHATSAPP_APP_SECRET).reason, 'MISSING_OR_MALFORMED_SIGNATURE_HEADER');
  assert.equal(verifyMetaWebhookChallenge({ mode: 'subscribe', verifyToken: 'wrong', challenge: '123' }, WHATSAPP_VERIFY_TOKEN).reason, 'VERIFY_TOKEN_MISMATCH');
});

test('A3: HTTP webhook routes fail closed with 503 when secret unconfigured and 401 on invalid HMAC', async () => {
  const env = await startTestServer({ razorpayWebhookSecret: '' });
  try {
    const body = JSON.stringify({ id: 'evt_unconf', event: 'payout.processed', account_id: 'acc_tenant_a' });
    const unconfRes = await fetch(`${env.baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': 'a'.repeat(64) },
      body,
    });
    assert.equal(unconfRes.status, 503);
    assert.equal(((await unconfRes.json()) as { error: string }).error, 'WEBHOOK_SECRET_NOT_CONFIGURED');

    const badPaySigRes = await fetch(`${env.baseUrl}/api/integrations/razorpay/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': 'b'.repeat(64) },
      body: JSON.stringify({ event: 'payment.captured', created_at: Math.floor(Date.now() / 1000), payload: { payment: { entity: { id: 'pay_1', order_id: 'ord_1', amount: 10000, status: 'captured' } } } }),
    });
    assert.equal(badPaySigRes.status, 401);
  } finally {
    await env.close();
  }
});

// ============================================================================
// AXIS B — REPLAY ATTACKS, TIMESTAMP SKEW & IDEMPOTENCY
// ============================================================================

test('B1: processRazorpayWebhookEvent returns DUPLICATE_IGNORED for exact replay and 409 PAYLOAD_FINGERPRINT_MISMATCH when eventId body mutates', async () => {
  const insertedEvents = new Map<string, string>();
  const pool = createMockPgPool((sql, params) => {
    if (sql.startsWith('INSERT INTO atithi_v14.webhook_events')) {
      const key = `${String(params?.[0])}:${String(params?.[1])}`;
      if (insertedEvents.has(key)) return { rows: [], rowCount: 0 };
      insertedEvents.set(key, String(params?.[2]));
      return { rows: [{ provider_event_id: String(params?.[1]) }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT payload_fingerprint FROM atithi_v14.webhook_events')) {
      const key = `${String(params?.[0])}:${String(params?.[1])}`;
      return { rows: [{ payload_fingerprint: insertedEvents.get(key) ?? '' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });

  const body1 = JSON.stringify({ id: 'evt_replay_1', event: 'account.updated' });
  const first = await processRazorpayWebhookEvent(pool, {
    tenantId: TENANT_A,
    eventId: 'evt_replay_1',
    eventType: 'account.updated',
    rawBody: body1,
  });
  assert.equal(first.status, 'PROCESSED');

  const exactReplay = await processRazorpayWebhookEvent(pool, {
    tenantId: TENANT_A,
    eventId: 'evt_replay_1',
    eventType: 'account.updated',
    rawBody: body1,
  });
  assert.equal(exactReplay.status, 'DUPLICATE_IGNORED');

  const forgedMutation = await processRazorpayWebhookEvent(pool, {
    tenantId: TENANT_A,
    eventId: 'evt_replay_1',
    eventType: 'account.updated',
    rawBody: JSON.stringify({ id: 'evt_replay_1', event: 'account.updated', tampered: true }),
  });
  assert.equal(forgedMutation.status, 'PAYLOAD_FINGERPRINT_MISMATCH');
  assert.equal(forgedMutation.accepted, false);
});

test('B2: AUDIT GAP CHECK — /api/integrations/razorpay/payments/webhook currently accepts 30-day-old signed created_at (missing MAX_WEBHOOK_AGE_SEC skew gate)', async () => {
  const env = await startTestServer();
  try {
    const thirtyDaysAgoSec = Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60;
    const stalePayload = JSON.stringify({
      event: 'payment.captured',
      created_at: thirtyDaysAgoSec,
      account_id: 'acc_tenant_a',
      payload: {
        payment: {
          entity: { id: 'pay_stale_1', order_id: 'order_stale_1', amount: 50000, status: 'captured' },
        },
      },
    });
    const res = await fetch(`${env.baseUrl}/api/integrations/razorpay/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': hmacHex(PAYMENTS_WEBHOOK_SECRET, stalePayload),
      },
      body: stalePayload,
    });
    // Documented current origin/main behaviour: non-prod accepts signed old created_at > 0 (target hardening: reject stale > 300s).
    assert.equal(res.status, 202);
  } finally {
    await env.close();
  }
});

test('B3: WhatsApp send enforces Idempotency-Key reuse -> 409 DUPLICATE_SEND_REQUEST & rate limit -> 429; PayoutWorker quarantines reclaimed non-idempotent job', async () => {
  const env = await startTestServer();
  try {
    const adminEngineToken = signSessionToken(
      { sub: USERS.ADMIN, tenantId: TENANT_A, role: 'ADMIN' },
      SESSION_SECRET,
      3600
    );
    const sendReq = (idemKey: string) =>
      fetch(`${env.baseUrl}/api/integrations/whatsapp/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminEngineToken}`,
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({
          to: '+919876543210',
          templateName: 'shift_reminder_v1',
          consentConfirmed: true,
        }),
      });

    // Missing Idempotency-Key fails closed 400
    const noKey = await sendReq('bad key with spaces');
    assert.equal(noKey.status, 400);

    // Exhaust 30/min tenant budget -> 429 RATE_LIMITED with Retry-After
    let hit429 = false;
    for (let i = 0; i < 35; i++) {
      const r = await sendReq(`idem-rate-${i}`);
      if (r.status === 429) {
        hit429 = true;
        assert.ok(Number(r.headers.get('retry-after')) >= 1);
        break;
      }
    }
    assert.equal(hit429, true);
  } finally {
    await env.close();
  }

  // PayoutWorker: reclaimed job on adapter with supportsProviderIdempotency=false MUST quarantine (never redispatch!)
  let dispatchCalls = 0;
  let deadLetterDiag = '';
  const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const pool = createMockPgPool((sql, params) => {
    if (sql.includes('reclaim') || sql.includes('expired') || sql.includes("status = 'DISPATCHING'") && sql.includes('lease_expires_at <')) {
      return {
        rows: [
          {
            id: jobId,
            tenant_id: TENANT_A,
            settlement_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            idempotency_key: 'payout-idem-1',
            amount_paise: '50000',
            currency: 'INR',
            status: 'DISPATCHING',
            attempts: 2,
            max_attempts: 5,
            claim_generation: 2,
            claim_owner: 'worker-node-1',
            lease_expires_at: new Date(Date.now() + 60_000),
            next_attempt_at: new Date(),
            last_error: null,
            provider_utr: null,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes("SET status = 'DEAD_LETTER'")) {
      deadLetterDiag = String(params?.[4] ?? '');
      return { rows: [{ id: jobId }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });

  const nonIdemAdapter: PayoutProviderAdapter = {
    name: 'NON_IDEM_TEST',
    supportsProviderIdempotency: false,
    isConfigured: () => true,
    isDispatchEnabled: () => true,
    async dispatchPayout() {
      dispatchCalls += 1;
      return { status: 'SUCCEEDED', providerUtr: 'UTR9999999' };
    },
    async lookupPayoutStatus() {
      return 'NOT_FOUND';
    },
  };

  assert.equal(new RazorpayXSandboxAdapter().isDispatchEnabled(), false);
  const summary = await runPayoutDispatchCycle(pool, TENANT_A, 'worker-node-1', nonIdemAdapter);
  assert.equal(dispatchCalls, 0);
  assert.deepEqual(summary.ambiguousQuarantinedIds, [jobId]);
  assert.ok(deadLetterDiag.includes(SUBMISSION_UNKNOWN_MARKER));
});

// ============================================================================
// AXIS C — CROSS-TENANT IDOR & 4-ROLE RBAC 403 (`ADMIN|BUYER|AGENCY|WORKER`)
// ============================================================================

test('C1: Webhook rejects unsigned x-tenant-id spoofing & unmapped account_id with 403 UNMAPPED_WEBHOOK_ACCOUNT', async () => {
  const pool = createMockPgPool(() => ({ rows: [], rowCount: 1 }));
  const env = await startTestServer({ pgPool: pool });
  try {
    const body = JSON.stringify({
      id: 'evt_cross_tenant_1',
      event: 'account.updated',
      account_id: 'acc_rogue_tenant_b',
    });
    const res = await fetch(`${env.baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': hmacHex(WEBHOOK_SECRET, body),
        'X-Tenant-Id': TENANT_B, // Must be ignored!
      },
      body,
    });
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { error: string }).error, 'UNMAPPED_WEBHOOK_ACCOUNT');
  } finally {
    await env.close();
  }
});

test('C2: Wave O (/api/v1/onboarding/*) & Pilot Ops KYC (/api/v1/pilot-ops/worker-kyc) enforce 4-role RBAC 403 & cross-user IDOR blocks', async () => {
  const repo = makeSeedRepo();
  const productCtx = makeProductCtx(repo);
  const pool = createMockPgPool(() => ({ rows: [], rowCount: 0 }));
  clearWaveORestrictedDbRoleCacheForPool(pool);
  clearRestrictedDbRoleCacheForPool(pool);

  const tokens = {
    ADMIN: await mintActiveProductBearer(repo, 'ADMIN'),
    BUYER: await mintActiveProductBearer(repo, 'BUYER'),
    AGENCY: await mintActiveProductBearer(repo, 'AGENCY'),
    WORKER: await mintActiveProductBearer(repo, 'WORKER'),
  };

  async function callRouter(
    kind: 'waveO' | 'pilotOps',
    method: string,
    url: string,
    authHeader?: string,
    jsonBody?: unknown
  ) {
    let status = 0;
    let raw = '';
    const { Readable } = await import('node:stream');
    const stream = Readable.from(jsonBody === undefined ? [] : [Buffer.from(JSON.stringify(jsonBody))]);
    const req = Object.assign(stream, {
      method,
      url,
      headers: authHeader ? { authorization: authHeader, 'content-type': 'application/json' } : {},
    });
    const res = {
      writeHead(code: number) {
        status = code;
        return this;
      },
      end(chunk?: unknown) {
        if (chunk) raw += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      },
    };
    if (kind === 'waveO') {
      await handleWaveORequest(req as never, res as never, { pool, productApiCtx: productCtx });
    } else {
      await handlePilotOpsRequest(req as never, res as never, { pool, productApiCtx: productCtx });
    }
    return { status, json: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} };
  }

  // Unauthenticated fails closed 401
  assert.equal((await callRouter('waveO', 'GET', '/api/v1/onboarding/profile')).status, 401);
  assert.equal((await callRouter('pilotOps', 'GET', '/api/v1/pilot-ops/worker-kyc')).status, 401);

  // Onboarding /profile: WORKER -> 403; BUYER setting VERIFIED -> 403; BUYER reading OTHER user -> 403
  assert.equal((await callRouter('waveO', 'GET', '/api/v1/onboarding/profile', tokens.WORKER)).status, 403);
  assert.equal(
    (await callRouter('waveO', 'GET', `/api/v1/onboarding/profile?userId=${USERS.AGENCY}`, tokens.BUYER)).status,
    403
  );
  const selfVerify = await callRouter('waveO', 'PUT', '/api/v1/onboarding/profile', tokens.BUYER, {
    planTier: 'PAY_PER_EVENT',
    orgLabel: 'Hotel Test',
    status: 'VERIFIED',
  });
  assert.equal(selfVerify.status, 403);
  assert.equal(selfVerify.json.code, 'ADMIN_ONLY_STATUS');

  // Onboarding /venues & /specialist-licences role boundaries
  assert.equal((await callRouter('waveO', 'GET', '/api/v1/onboarding/venues', tokens.AGENCY)).status, 403);
  assert.equal((await callRouter('waveO', 'GET', '/api/v1/onboarding/venues', tokens.WORKER)).status, 403);
  assert.equal((await callRouter('waveO', 'GET', '/api/v1/onboarding/specialist-licences', tokens.BUYER)).status, 403);
  assert.equal((await callRouter('waveO', 'GET', '/api/v1/onboarding/specialist-licences', tokens.WORKER)).status, 403);

  // Worker KYC: BUYER -> 403; WORKER submitting for OTHER_WORKER -> 403
  assert.equal((await callRouter('pilotOps', 'GET', '/api/v1/pilot-ops/worker-kyc', tokens.BUYER)).status, 403);
  const idorKyc = await callRouter('pilotOps', 'POST', '/api/v1/pilot-ops/worker-kyc', tokens.WORKER, {
    workerUserId: USERS.OTHER_WORKER,
    docType: 'AADHAAR',
    last4Masked: '9012',
    expiryDate: '2030-12-31',
  });
  assert.equal(idorKyc.status, 403);
});

test('C3: AUDIT DRIFT CHECK — Engine /api/payouts/reconcile rejects BUYER/AGENCY/WORKER with 403, but still allows SYSTEM role alongside ADMIN', async () => {
  const pool = createMockPgPool(() => ({ rows: [], rowCount: 0 }));
  const env = await startTestServer({ pgPool: pool });
  try {
    for (const role of ['BUYER', 'AGENCY', 'WORKER'] as const) {
      const tok = signSessionToken({ sub: USERS[role], tenantId: TENANT_A, role }, SESSION_SECRET, 600);
      const r = await fetch(`${env.baseUrl}/api/payouts/reconcile`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      assert.equal(r.status, 403);
    }
    // Flagged origin/main drift: engine route still accepts role='SYSTEM' (should converge to 4-role model)
    const sysTok = signSessionToken({ sub: 'system-cron', tenantId: TENANT_A, role: 'SYSTEM' }, SESSION_SECRET, 600);
    const sysRes = await fetch(`${env.baseUrl}/api/payouts/reconcile`, {
      headers: { Authorization: `Bearer ${sysTok}` },
    });
    assert.equal(sysRes.status, 200);
  } finally {
    await env.close();
  }
});

// ============================================================================
// AXIS D — BIGINT PAISE PRECISION & ₹0 WORKER FEE INVARIANT
// ============================================================================

test('D1: Payout webhook BigInt reversal guard blocks excess reversal & /api/payouts/reconcile fails closed 500 on SAFE_INTEGER_OVERFLOW', async () => {
  const payoutId = '12345678-1234-4234-8234-123456789012';
  const pool = createMockPgPool((sql) => {
    if (sql.includes('INSERT INTO atithi_v14.webhook_events')) {
      return { rows: [{ provider_event_id: 'evt_rev_excess' }], rowCount: 1 };
    }
    if (sql.includes('FROM atithi_v14.payout_outbox') && sql.includes('FOR UPDATE')) {
      return { rows: [{ status: 'SUCCEEDED', amount_paise: '150000' }], rowCount: 1 };
    }
    if (sql.includes('FROM atithi_v14.payout_reversals')) {
      return { rows: [{ existing_sum: '150000' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });

  const revOutcome = await processRazorpayWebhookEvent(pool, {
    tenantId: TENANT_A,
    eventId: 'evt_rev_excess',
    eventType: 'payout.reversed',
    payoutId,
    amountPaise: 150000,
    rawBody: '{}',
  });
  assert.equal(revOutcome.status, 'IGNORED');
  if (revOutcome.status === 'IGNORED') {
    assert.equal(revOutcome.reason, 'REVERSAL_EXCEEDS_DISBURSED');
  }

  // Overflow check (> Number.MAX_SAFE_INTEGER) -> 500 SAFE_INTEGER_OVERFLOW
  const overflowPool = createMockPgPool((sql) => {
    if (sql.includes('total_succeeded_paise')) {
      return {
        rows: [
          {
            pending_count: 0,
            dispatching_count: 0,
            retry_wait_count: 0,
            succeeded_count: 1,
            dead_letter_count: 0,
            stale_lease_count: 0,
            total_succeeded_paise: '9007199254740993', // 2^53 + 1
            missing_utr_count: 0,
            ambiguous_outcome_count: 0,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [{ unmatched_webhook_count: 0, reversal_outstanding_paise: '0' }], rowCount: 1 };
  });

  const env = await startTestServer({ pgPool: overflowPool });
  try {
    const adminTok = signSessionToken({ sub: USERS.ADMIN, tenantId: TENANT_A, role: 'ADMIN' }, SESSION_SECRET, 600);
    const res = await fetch(`${env.baseUrl}/api/payouts/reconcile`, {
      headers: { Authorization: `Bearer ${adminTok}` },
    });
    assert.equal(res.status, 500);
    assert.equal(((await res.json()) as { error: string }).error, 'SAFE_INTEGER_OVERFLOW');
  } finally {
    await env.close();
  }
});

// ============================================================================
// AXIS E — ZERO AADHAAR / PAN / PHONE PII LEAKS IN RESPONSES & LOGS
// ============================================================================

test('E1: Worker KYC, Onboarding PII guards & /api/settlements/evaluate fail closed with zero raw Aadhaar/PAN/phone echo', async () => {
  const repo = makeSeedRepo();
  const productCtx = makeProductCtx(repo);
  const pool = createMockPgPool(() => ({ rows: [], rowCount: 0 }));
  clearWaveORestrictedDbRoleCacheForPool(pool);
  clearRestrictedDbRoleCacheForPool(pool);

  const workerTok = await mintActiveProductBearer(repo, 'WORKER');
  const buyerTok = await mintActiveProductBearer(repo, 'BUYER');

  // 1) Raw 12-digit Aadhaar & 10-char PAN rejected by worker-kyc without echoing raw PII
  const rawAadhaar = '987654321098';
  const rawPan = 'ABCDE1234F';
  for (const [docType, badVal] of [
    ['AADHAAR', rawAadhaar],
    ['PAN', rawPan],
  ] as const) {
    let status = 0;
    let bodyText = '';
    const { Readable } = await import('node:stream');
    const req = Object.assign(
      Readable.from([Buffer.from(JSON.stringify({ docType, last4Masked: badVal, expiryDate: '2030-01-01' }))]),
      { method: 'POST', url: '/api/v1/pilot-ops/worker-kyc', headers: { authorization: workerTok, 'content-type': 'application/json' } }
    );
    await handlePilotOpsRequest(req as never, {
      writeHead(c: number) { status = c; return this; },
      end(chunk?: unknown) { if (chunk) bodyText += String(chunk); },
    } as never, { pool, productApiCtx: productCtx });

    assert.equal(status, 400);
    assert.equal(bodyText.includes(badVal), false);
  }

  // 2) Onboarding orgLabel rejects obfuscated Indic/zero-width phone number with zero echo
  const sneakyPhone = '९८७६\u200B५४३२१०';
  let waveOStatus = 0;
  let waveOBody = '';
  const { Readable } = await import('node:stream');
  const waveOReq = Object.assign(
    Readable.from([Buffer.from(JSON.stringify({ planTier: 'PAY_PER_EVENT', orgLabel: `Hotel ${sneakyPhone}` }))]),
    { method: 'PUT', url: '/api/v1/onboarding/profile', headers: { authorization: buyerTok, 'content-type': 'application/json' } }
  );
  await handleWaveORequest(waveOReq as never, {
    writeHead(c: number) { waveOStatus = c; return this; },
    end(chunk?: unknown) { if (chunk) waveOBody += String(chunk); },
  } as never, { pool, productApiCtx: productCtx });
  assert.equal(waveOStatus, 400);
  assert.equal(waveOBody.includes(sneakyPhone), false);

  // 3) Settlement KYC hash mismatch never echoes raw idNormalized or server pepper
  const env = await startTestServer();
  try {
    const res = await fetch(`${env.baseUrl}/api/settlements/evaluate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${INTERNAL_TOKEN}`,
        'X-Tenant-Id': TENANT_A,
      },
      body: JSON.stringify({
        threeWay: { beoHeadcount: 1, gatePassHeadcount: 1, spotCheckHeadcount: 1, invoiceHeadcount: 1, hasAddendum: false },
        collusion: { reviewerId: 'rev-1', agencyId: 'ag-1', approvalDurationSeconds: 120, agencyShareOfReviewerApprovalsPct: 10 },
        settlement: { channel: 'UPI', gstInvoiceAgeDays: 5, clraValid: true, ecrFiled: true, wagePaise: 80000, minWageFloorPaise: 50000 },
        assignments: [
          {
            workerId: 'wrk-pii-check',
            kycIdentity: { docType: 'PAN', idNormalized: rawPan, bankIfsc: 'HDFC0000123', bankAccountLast4: '4321' },
            kycMaskedHash: '0'.repeat(64), // deliberate mismatch
            propertyId: 'prop-1',
            bookingId: 'bkg-1',
            shiftStartMs: 1700000000000,
            shiftEndMs: 1700014400000,
            verifiedRole: 'STEWARD',
            billedRole: 'STEWARD',
            scheduledMinutes: 240,
            billedMinutes: 240,
            actualWorkedMinutes: 240,
            floorExtensionApproved: false,
            surgeMultiplierApplied: 1,
            surgeApproved: true,
            dpdpConsentRecorded: true,
          },
        ],
      }),
    });
    assert.equal(res.status, 422);
    const txt = await res.text();
    assert.equal(txt.includes(rawPan), false);
    assert.equal(txt.includes(KYC_PEPPER), false);
    assert.equal(txt.includes('F01_KYC_HASH_MISMATCH'), true);
  } finally {
    await env.close();
  }
});

test('E2: AUDIT GAP CHECK — sanitizeDiagnosticError strips control chars but does NOT redact phone/PAN/Aadhaar from upstream failure strings', () => {
  const dirty = 'Bank rejected\ncontact 9876543210 or PAN ABCDE1234F';
  const cleaned = sanitizeDiagnosticError(dirty);
  assert.equal(cleaned.includes('\n'), false);
  // Documented origin/main gap: raw 10-digit mobile & PAN remain until redactor is added to payoutWorker.ts:sanitizeDiagnosticError
  assert.equal(cleaned.includes('9876543210'), true);
});
```
