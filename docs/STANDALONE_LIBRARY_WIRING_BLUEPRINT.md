# Standalone `server/v4*.ts` Library Wiring Blueprint

> **BRANCH CAVEAT**: Inspecting `origin/main` (`5e29188`), **NOT** `audit/v4-isolated-slices` (`1f3e5a9`).
> Container workspace note: no `.git` directory is present in this snapshot export; every non-test `server/v4*.ts` module on disk (`18/18`) and live server routers (`server/index.ts`, `server/webhooks.ts`, `server/db.ts`, `server/productApi.ts`, `server/waveCApi.ts`, `server/waveJApi.ts`, `server/waveLApi.ts`, `server/waveSApi.ts`, `server/safetySosApi.ts`) were inspected directly.

## Inventory & Wave Plan (`18` Non-Test Modules, `0` Live Call Sites Wired Today)

Across the repository, **0 of 18** non-test `server/v4*.ts` modules are imported by `server/index.ts` or any `server/*Api.ts` route handler. Existing cross-imports exist only between tests and 6 internal `v4*` modules (`v4ExternalAdapters`, `v4PrivacyPiiShield`, `v4WebhookCryptoGuard`, `v4HubMountHelper`, `v4HubWaveXAlias`).

To maximize parallel engineering velocity with **zero file contention**, modules are split into **2 waves of 9 modules each**:
- **Wave 1 (9 modules — P0 Core Security, Webhooks, DB/RLS, RBAC, PII & Accounting)**: Core runtime perimeter, webhook signatures/retries, DB/RLS role guards, RBAC matrix, compliance, SOS privacy, PII redaction, and CSV formula/BigInt safe exports.
- **Wave 2 (9 modules — P1/P2 Probes, External Gates, Notifications, Hub Routing & CI Guard CLIs)**: Kubernetes health probes, external adapter/provider readiness gates, localized notifications, Wave-X alias/hub mounting, contract lock, and manifest coverage audit CLIs.

| # | Module | Risk | Target Type | Primary Target | Wave |
|---|---|---|---|---|---|
| 1 | `server/v4SecurityMiddlewareBundle.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/index.ts` (`createAtithiOpsServer` ingress + `catch`) | Wave 1 |
| 2 | `server/v4WebhookCryptoGuard.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/webhooks.ts` + `server/index.ts` (`/api/webhooks/razorpay`) | Wave 1 |
| 3 | `server/v4WebhookRetryPolicy.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/webhooks.ts` (webhook attempt scheduling + `t=...,v1=...`) | Wave 1 |
| 4 | `server/v4DbSecurityGuards.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/db.ts` (`withTenantTx` / boot pool guard) | Wave 1 |
| 5 | `server/v4TenantRbacMatrix.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/productApi.ts` (`reports` & `disputes` handlers) | Wave 1 |
| 6 | `server/v4AgencyCompliance.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/waveCApi.ts` (quote accept + compliance submission/review) | Wave 1 |
| 7 | `server/v4SafetySosContract.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/safetySosApi.ts` (`/summary` & `POST /sos`) | Wave 1 |
| 8 | `server/v4PrivacyPiiShield.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/waveLApi.ts` (`admin/live-roster` & `statutory-register`) | Wave 1 |
| 9 | `server/v4CsvSafeExporter.ts` | `P0` | `WIRED_CORE_ROUTER` | `server/waveJApi.ts` (`?format=csv` on `/api/v1/finance-reports/*`) | Wave 1 |
| 10 | `server/v4HealthReadinessGuard.ts` | `P1` | `WIRED_CORE_ROUTER` | `server/index.ts` (`/livez`, `/readyz`, `/startupz`, `shutdown`) | Wave 2 |
| 11 | `server/v4ExternalAdapters.ts` | `P1` | `WIRED_CORE_ROUTER` | `server/waveSApi.ts` (`GET /api/wave-s/integrations/razorpay-sandbox`) | Wave 2 |
| 12 | `server/v4ExternalProviderGate.ts` | `P1` | `GUARD_CLI` | `scripts/verify-v4-provider-gate.ts` (`package.json` `verify:v4-providers`) | Wave 2 |
| 13 | `server/v4NotificationContract.ts` | `P1` | `WIRED_CORE_ROUTER` | `server/index.ts` (`POST /api/integrations/whatsapp/send`) | Wave 2 |
| 14 | `server/v4HubWaveXAlias.ts` | `P1` | `WIRED_CORE_ROUTER` | `server/index.ts` (wraps `handleWaveXRequest` at `/api/wave-x/*`) | Wave 2 |
| 15 | `server/v4HubMountHelper.ts` | `P1` | `GUARD_CLI` | `scripts/verify-v4-hub-mounts.ts` (`package.json` `verify:v4-hub-mounts`) | Wave 2 |
| 16 | `server/v4HubIndexWiring.ts` | `P1` | `WIRED_CORE_ROUTER` | `server/index.ts` (hub slice dispatch before `404 NOT_FOUND`) | Wave 2 |
| 17 | `server/v4ContractLock.ts` | `P2` | `GUARD_CLI` | `scripts/verify-v4-contract-lock.ts` (`package.json` `verify:v4-contracts`) | Wave 2 |
| 18 | `server/v4HubCoverageAudit.ts` | `P2` | `GUARD_CLI` | `scripts/verify-v4-hub-coverage.ts` (`package.json` `verify:v4-hub-coverage`) | Wave 2 |

---

## Wave 1 — Core Security, Webhooks, DB/RLS, RBAC, Privacy & Accounting (`9` Modules)

### 1. `server/v4SecurityMiddlewareBundle.ts`
- **Verbatim Exports**:
  - Constants: `DEFAULT_RATE_LIMIT_WINDOW_MS`, `DEFAULT_RATE_LIMIT_MAX_REQUESTS`, `DEFAULT_RATE_LIMIT_GLOBAL_MAX`, `DEFAULT_RATE_LIMIT_MAX_BUCKETS`, `DEFAULT_NO_STORE_ROUTE_PATTERNS`
  - Functions:
    - `scrubDpdpErrorPayload<T>(value: T): T`
    - `applyBaselineSecurityHeaders(req: V4SecurityRequest, res: V4SecurityResponse, options: { readonly patterns: readonly RegExp[]; readonly alwaysNoStore: boolean; }): void`
    - `createV4SecurityMiddlewareBundle(config?: V4SecurityMiddlewareBundleConfig): V4SecurityMiddlewareBundle` returning `{ correlationIdMiddleware, csrfOriginMiddleware, rateLimitMiddleware, securityHeadersMiddleware, errorScrubberMiddleware, requestMiddlewares, middleware, handleHttpRequest }`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/index.ts` inside `createAtithiOpsServer` wrapping the `http.createServer(async (req, res) => ...)` dispatcher (lines ~568–580) and its terminal `catch` handler (line ~2711).
- **Minimal Call Snippet**:
```ts
import { createV4SecurityMiddlewareBundle, scrubDpdpErrorPayload } from './v4SecurityMiddlewareBundle';
// Inside createAtithiOpsServer(config):
const securityBundle = createV4SecurityMiddlewareBundle({
  nodeEnv,
  csrfSecret: sessionSecret,
  csrfExemptPaths: ['/api/webhooks/razorpay', '/api/integrations/whatsapp/webhook', '/api/integrations/razorpay/payments/webhook'],
  allowBearerWithoutOrigin: true,
  logger,
});
return http.createServer((req, res) =>
  securityBundle.handleHttpRequest(req, res, async () => {
    // existing route dispatch body; replace logger.error(..., err) with scrubDpdpErrorPayload(err)
  })
);
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: bypass `securityBundle.handleHttpRequest` or remove `csrfOriginMiddleware` from ingress. Assertion: cookie-authenticated `POST /api/v1/bookings` with forged `Origin: https://evil.example` and missing `X-CSRF-Token` fails-before with `200`/`401` and passes-after with `403`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and zero raw Aadhaar/PAN/phone in `onErrorLog` when an error throws.
- **Dependencies & Risk Tier**: Internal `./cookieSession`, `./logger`, `./v4PrivacyPiiShield`; zero external packages. Risk: **`P0`** (CSRF/Origin bypass, sliding-window DoS, and PII leakage in error logs).

### 2. `server/v4WebhookCryptoGuard.ts`
- **Verbatim Exports**:
  - Constants: `DEFAULT_WEBHOOK_MAX_SKEW_SEC` (`300`)
  - Class: `WebhookCryptoGuardError extends Error` (`status: 401 | 503`, `code: string`)
  - Functions:
    - `isNonPlaceholderWebhookSecret(raw: string | null | undefined): raw is string`
    - `computeRawWebhookHmacHex(rawBody: Buffer | Uint8Array, secret: string): string`
    - `verifyRawWebhookSignature(input: VerifyRawWebhookSignatureInput): VerifyRawWebhookSignatureResult`
    - `assertWebhookTimestampFresh(input: AssertWebhookTimestampFreshInput): number`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/webhooks.ts` inside `verifyRazorpayWebhookSignature` (lines ~24–71) + `server/index.ts` `POST /api/webhooks/razorpay` (lines ~1435–1454) for optional `x-razorpay-timestamp` anti-replay skew validation.
- **Minimal Call Snippet**:
```ts
// server/webhooks.ts -> verifyRazorpayWebhookSignature()
import { isNonPlaceholderWebhookSecret, verifyRawWebhookSignature } from './v4WebhookCryptoGuard';
if (!isNonPlaceholderWebhookSecret(secret)) {
  return { status: 'UNCONFIGURED', verified: false, reason: 'WEBHOOK_SECRET_NOT_CONFIGURED' };
}
const guardRes = verifyRawWebhookSignature({
  rawBody: Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody ?? '', 'utf8'),
  signatureHeader,
  secret,
});
if (!guardRes.ok) {
  return { status: guardRes.status === 503 ? 'UNCONFIGURED' : 'INVALID', verified: false, reason: guardRes.code };
}
return { status: 'VERIFIED', verified: true };
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: replace `isNonPlaceholderWebhookSecret` with truthy `.trim()` check in `verifyRazorpayWebhookSignature`. Assertion: `RAZORPAY_WEBHOOK_SECRET="changeme"` signed webhook falsely returns `VERIFIED` before fix and returns `503 WEBHOOK_SECRET_NOT_CONFIGURED` after fix; stale timestamp `nowSec - 301` throws `WebhookCryptoGuardError(401, 'WEBHOOK_TIMESTAMP_OUT_OF_WINDOW')`.
- **Dependencies & Risk Tier**: Node `node:crypto` only; depended on by `server/v4WebhookRetryPolicy.ts`. Risk: **`P0`** (webhook forgery & placeholder secret acceptance on money reconciliation).

### 3. `server/v4WebhookRetryPolicy.ts`
- **Verbatim Exports**:
  - Constants: `MAX_WEBHOOK_REPLAY_WINDOW_SEC`, `DEFAULT_WEBHOOK_MAX_ATTEMPTS`, `ABSOLUTE_MAX_WEBHOOK_ATTEMPTS`, `DEFAULT_RETRY_BASE_DELAY_MS`, `DEFAULT_RETRY_MAX_DELAY_MS`, `ABSOLUTE_MAX_RETRY_DELAY_MS`, `DEFAULT_BACKOFF_FACTOR`, `DEFAULT_JITTER_RATIO`, `MAX_JITTER_RATIO`, `MAX_SIGNATURE_HEADER_LENGTH`
  - Class: `WebhookRetryPolicyError extends Error` (`code: string`)
  - Functions:
    - `normalizeWebhookRetryPolicy(config?: WebhookRetryPolicyConfig): NormalizedWebhookRetryPolicy`
    - `computeDeterministicWebhookBackoff(input: ComputeRetryDelayInput): ComputedRetryDelay`
    - `isRetryableWebhookHttpStatus(httpStatus: number | null | undefined): boolean`
    - `evaluateWebhookAttemptTransition(input: EvaluateWebhookAttemptInput): EvaluatedWebhookAttemptTransition`
    - `computeTimestampedWebhookSignature(input: ComputeTimestampedWebhookSignatureInput): ComputedTimestampedWebhookSignature`
    - `parseTimestampedWebhookSignatureHeader(headerValue: string | string[] | undefined | null): ParsedTimestampedWebhookHeader | null`
    - `verifyTimestampedWebhookSignature(input: VerifyTimestampedWebhookSignatureInput): VerifyTimestampedWebhookSignatureResult`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/webhooks.ts` right after `processRazorpayWebhookEvent` outcome determination (lines ~200–372) when recording retryable downstream failures into `provider_webhook_attempts`, plus timestamped `t=...,v1=...` webhook header verification.
- **Minimal Call Snippet**:
```ts
import {
  evaluateWebhookAttemptTransition,
  verifyTimestampedWebhookSignature,
} from './v4WebhookRetryPolicy';
// When a signed webhook carries `x-webhook-signature: t=...,v1=...`:
const tsSig = verifyTimestampedWebhookSignature({ rawBody: rawBuf, signatureHeader, secret });
if (!tsSig.ok) return tsSig;
// On transient reconciliation / downstream failure at attemptNo:
const transition = evaluateWebhookAttemptTransition({
  currentStatus: 'PENDING',
  attemptNo,
  outcome: 'RETRYABLE_FAILURE',
  httpStatus: 503,
  jitterSeed: `${tenantId}:${eventId}`,
});
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: force `maxAttempts` check to `>` instead of `>=` or ignore non-retryable `400` status. Assertion: attempt #6 with `503` fails-before by returning `RETRY_WAIT` (infinite retry), and passes-after with `nextStatus === 'DEAD_LETTER'`, `deadLettered === true`, `attemptsRemaining === 0`; expired `t=` (`301s` old) rejects with `401 WEBHOOK_TIMESTAMP_OUT_OF_WINDOW`.
- **Dependencies & Risk Tier**: Depends on `./v4WebhookCryptoGuard` + `node:crypto`; aligned with `db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql`. Risk: **`P0`** (replay attacks, unbounded retry storms, and lost dead-letter payout webhooks).

### 4. `server/v4DbSecurityGuards.ts`
- **Verbatim Exports**:
  - Constants: `MAX_KEYSET_CURSOR_BYTES`, `PG_IDENTIFIER_REGEX`, `SHA256_HEX_REGEX`, `SNAPSHOT_DIGEST_MISMATCH_STATUS` (`409`), `SNAPSHOT_DIGEST_MISMATCH_CODE` (`'DIGEST_MISMATCH'`)
  - Class: `DbSecurityGuardError extends Error` (`status: number`, `code: string`)
  - Functions:
    - `assertNonPrivilegedAppRole(roleOrInfo: string | PgRoleInspectionInput): string`
    - `assertSafePgIdentifier(name: string, allowlist?: ReadonlySet<string> | readonly string[]): string`
    - `buildKeysetCursor(input: KeysetCursorInput): string`
    - `parseKeysetCursor(cursor: string): KeysetCursorData`
    - `canonicalJsonStringify(canonicalPayload: unknown): string`
    - `computeExportSnapshotSha256(canonicalPayload: unknown): string`
    - `verifySnapshotDigest(expected: string, actual: string): boolean`
    - `assertSnapshotDigest(expected: string, actual: string): void`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/db.ts` inside `withTenantTx` (lines ~96–101) to assert active session role is non-privileged before tenant queries, and in `server/waveJApi.ts` export/reconciliation snapshot verification.
- **Minimal Call Snippet**:
```ts
// server/db.ts inside withTenantTx(pool, ctx, fn) right after SET LOCAL ROLE:
import { assertNonPrivilegedAppRole } from './v4DbSecurityGuards';
const roleCheck = await client.query<{ current_user: string; rolsuper: boolean; rolbypassrls: boolean }>(
  'SELECT current_user, r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user'
);
const r = roleCheck.rows[0];
assertNonPrivilegedAppRole({ currentUser: r?.current_user ?? '', rolsuper: r?.rolsuper, rolbypassrls: r?.rolbypassrls });
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: skip `assertNonPrivilegedAppRole` check when `rolbypassrls: true`. Assertion: DB pool running as `postgres` or `rolbypassrls: true` silently queries across RLS tenants before fix and throws `DbSecurityGuardError(503, 'DB_ROLE_UNSAFE')` after fix.
- **Dependencies & Risk Tier**: Depends on `./db` (`STRICT_UUID_REGEX`) and `node:crypto`. Risk: **`P0`** (PostgreSQL RLS bypass via privileged/migrator DB role & SQL identifier injection).

### 5. `server/v4TenantRbacMatrix.ts`
- **Verbatim Exports**:
  - Constants: `APP_ROLES` (`['ADMIN', 'BUYER', 'AGENCY', 'WORKER']`), `RBAC_RESOURCES`, `RBAC_ACTIONS`
  - Function: `evaluateTenantRbacDecision(request: TenantRbacRequest): TenantRbacDecision`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/productApi.ts` in `PATCH /api/v1/reports/:id`, `POST /api/v1/bookings/:id/disputes`, and `PATCH /api/v1/disputes/:id` (lines ~4187–4275) alongside existing `ensureRole` checks so tenant/property/agency/ownership boundaries fail closed centrally.
- **Minimal Call Snippet**:
```ts
import { evaluateTenantRbacDecision } from './v4TenantRbacMatrix';
// Inside handleProductApiRequest on APPROVAL_DECISION / EXPORT_JOB / BOOKING actions:
const decision = evaluateTenantRbacDecision({
  actorRole: claims.role,
  actorTenantId: claims.tenantId,
  targetTenantId: claims.tenantId, // or fetched resource tenantId
  resource: 'EXPORT_JOB',
  action: 'APPROVE',
  actorUserId: claims.sub,
  resourceOwnerUserId: reportOwnerId,
  actorPropertyId: claims.propertyId,
  resourcePropertyId: reportPropertyId,
});
if (!decision.allowed) throw new ProductApiError(decision.status, decision.reason);
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: allow `'SYSTEM'` or `'SUPER_ADMIN'` in `ALLOWED_ROLE_SET`, or omit `actorPropertyId === resourcePropertyId` for `BUYER`. Assertion: cross-property `BUYER` or non-app `'SYSTEM'` role returns `200 ALLOWED` before fix and fails closed with `{ allowed: false, status: 403, code: 'FORBIDDEN', reason: 'CROSS_PROPERTY_DENIED' | 'INVALID_ROLE' }` after fix.
- **Dependencies & Risk Tier**: Zero dependencies. Risk: **`P0`** (cross-tenant IDOR, cross-property data leakage, and privilege escalation).

### 6. `server/v4AgencyCompliance.ts`
- **Verbatim Exports**:
  - Constants: `COMPLIANCE_ALLOWED_ROLES`, `AGENCY_COMPLIANCE_STATUSES`, `AGENCY_COMPLIANCE_TRANSITIONS`
  - Class: `AgencyComplianceError extends Error` (`status: number`, `code: string`)
  - Functions:
    - `getCurrentIstDateString(now?: Date): string`
    - `detectRawPiiOrBankTokens(node: unknown, pathPrefix?: string): readonly string[]`
    - `assertSafeComplianceMetadata(metadata: unknown): ComplianceMetadataRecord`
    - `submitAgencyComplianceDoc(input: SubmitComplianceDocInput): AgencyComplianceDocument`
    - `transitionAgencyComplianceDoc(input: TransitionComplianceDocInput): AgencyComplianceDocument`
    - `evaluateAgencyDispatchEligibility(params: { readonly tenantId: string; readonly agencyId: string; readonly docs: readonly AgencyComplianceDocument[]; readonly todayIst?: string; }): DispatchEligibilityResult`
    - `assertAgencyDispatchEligible(params: { readonly tenantId: string; readonly agencyId: string; readonly docs: readonly AgencyComplianceDocument[]; readonly todayIst?: string; }): string`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/waveCApi.ts` inside `POST /api/v1/marketplace/quotes/:id/accept` (lines ~824–875), `POST /api/v1/marketplace/compliance-docs` (lines ~1010–1068), and `POST /api/v1/marketplace/compliance-docs/:id/review` (lines ~1099–1160).
- **Minimal Call Snippet**:
```ts
import { assertSafeComplianceMetadata, getCurrentIstDateString } from './v4AgencyCompliance';
// In waveCApi.ts POST compliance-docs (after Zod parse):
assertSafeComplianceMetadata({ refMasked: parsed.data.refMasked, notes: parsed.data.notes ?? '' });
const todayIst = getCurrentIstDateString();
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: skip `assertSafeComplianceMetadata` or allow `submittedByUserId === actorUserId` on `APPROVED`. Assertion: submitting raw Aadhaar/IFSC/UPI or self-approving compliance doc succeeds before fix and throws `AgencyComplianceError` (`400 COMPLIANCE_METADATA_PII_FORBIDDEN` or `409 MAKER_CHECKER_VIOLATION` / `409 COMPLIANCE_EXPIRED`) after fix.
- **Dependencies & Risk Tier**: Zero dependencies. Risk: **`P0`** (uncompliant/expired agency dispatch, maker-checker bypass, and raw Aadhaar/bank token storage).

### 7. `server/v4SafetySosContract.ts`
- **Verbatim Exports**:
  - Constant: `SOS_MIN_K_ANONYMITY` (`5`), `EMERGENCY_DISPATCH_ENV_KEYS`
  - Class: `SosContractError extends Error` (`status: number`, `code: string`, `reasons: readonly GpsViolationReason[]`)
  - Functions:
    - `suppressSosIncidentBands(rows: readonly SosIncidentBandInputRow[]): readonly SosIncidentBandOutputRow[]`
    - `detectRawGpsInSosNote(note: unknown): SosGpsCheckResult`
    - `assertNoRawGpsInSosNote(note: unknown): string`
    - `resolveEmergencyDispatchStatus(env?: DispatchStatusEnv): EmergencyDispatchStatusResult`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/safetySosApi.ts` inside `GET /api/v1/safety/summary` (`zoneSupplyBands` aggregation, lines ~924–1040) and `POST /api/v1/safety/sos` (`coarseZone` validation, lines ~1670–1675).
- **Minimal Call Snippet**:
```ts
import { assertNoRawGpsInSosNote, suppressSosIncidentBands } from './v4SafetySosContract';
// In safetySosApi.ts POST /api/v1/safety/sos:
const safeCoarseZone = assertNoRawGpsInSosNote(parsed.data.coarseZone);
// In GET /api/v1/safety/summary:
const zoneSupplyBands = suppressSosIncidentBands(
  zRes.rows.map((r) => ({ zone: String(r.zone_code), count: Number(r.raw_worker_count) }))
);
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: disable complementary suppression (`primarySuppressedCount === 1`) or return raw GPS `17.6868, 83.2185` in SOS `coarseZone`. Assertion: single `<5` zone is differenced from total or raw decimal GPS coordinates pass before fix, while after fix complementary suppression redacts next-smallest bucket and `assertNoRawGpsInSosNote` throws `400 RAW_GPS_FORBIDDEN` while still allowing `"Banjara Hills"`.
- **Dependencies & Risk Tier**: Zero dependencies. Risk: **`P0`** (worker de-anonymization via small-k differencing & live GPS coordinate disclosure).

### 8. `server/v4PrivacyPiiShield.ts`
- **Verbatim Exports**:
  - Constant: `M3_MIN_K_ANONYMITY` (`5`)
  - Functions:
    - `applyM3BandSuppression(rows: readonly M3BandInputRow[]): readonly M3BandOutputRow[]`
    - `escapeCsvCell(value: unknown): string`
    - `detectRawPii(text: string): RawPiiDetectionResult`
    - `redactPii(text: string): string`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/waveLApi.ts` inside `GET /api/wave-l/admin/live-roster` and `GET /api/wave-l/admin/statutory-register` (routes declared at lines ~290–297) to apply `applyM3BandSuppression` on venue headcount cohorts and `redactPii` on operator notes (note: `v4SecurityMiddlewareBundle.ts` already imports `redactPii`).
- **Minimal Call Snippet**:
```ts
import { applyM3BandSuppression, redactPii } from './v4PrivacyPiiShield';
// In waveLApi.ts live-roster response formatting:
const safeBands = applyM3BandSuppression(rosterZones.map((z) => ({ zone: z.zoneCode, count: z.workerCount })));
const cleanNotes = redactPii(String(row.notes ?? ''));
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: emit raw `count` or skip `redactPii` on worker roster notes. Assertion: raw `count: 2` or unmasked Indian mobile/Aadhaar leaks in payload before fix; after fix `band === 'SUPPRESSED'` with no `count`/`cohortSize` property and all Aadhaar/PAN/mobile/UPI/GPS spans replaced by `[REDACTED_*]`.
- **Dependencies & Risk Tier**: Zero dependencies; imported by `server/v4SecurityMiddlewareBundle.ts`. Risk: **`P0`** (DPDP Act PII exposure & k-anonymity cohort re-identification).

### 9. `server/v4CsvSafeExporter.ts`
- **Verbatim Exports**:
  - Constants: `DEFAULT_CSV_CHUNK_MAX_BYTES`, `DEFAULT_CSV_CHUNK_MAX_ROWS`, `MAX_CSV_CHUNK_MAX_BYTES`, `MAX_CSV_CHUNK_MAX_ROWS`, `MAX_CSV_HEADER_COUNT`, `MAX_CSV_CELL_CHARS`
  - Class: `CsvExporterError extends Error` (`code: string`, `status: number`)
  - Functions:
    - `toExactBigIntPaise(value: bigint | number | string): bigint`
    - `formatPaiseInrExact(paise: bigint | number | string, options?: ExactPaiseFormatOptions): string`
    - `neutralizeCsvFormulaText(text: string): { readonly value: string; readonly neutralized: boolean; }`
    - `escapeRfc4180CsvCell(value: unknown, options?: { readonly neutralizeFormulas?: boolean; readonly maxCellChars?: number }): string`
    - `sanitizeCsvExportFilename(filename?: string): string`
    - `buildCsvResponseHeaders(sha256Hex: string, options?: { readonly filename?: string; readonly byteLength?: number; readonly rowCount?: number }): CsvResponseHeaders`
    - `generateCsvExportChunks<TRow>(columnsInput: readonly CsvColumnDef<TRow>[], rows: Iterable<TRow> | AsyncIterable<TRow>, optionsInput?: CsvExportOptions): AsyncGenerator<Buffer, CsvExportSummary, void>`
    - `streamCsvExport<TRow>(columnsInput: readonly CsvColumnDef<TRow>[], rows: Iterable<TRow> | AsyncIterable<TRow>, optionsInput?: CsvExportOptions): CsvStreamSession`
    - `exportCsvSafe<TRow>(columnsInput: readonly CsvColumnDef<TRow>[], rows: Iterable<TRow>, optionsInput?: CsvExportOptions): CsvMaterializedExportResult`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/waveJApi.ts` (`GET /api/v1/finance-reports/trial-balance`, `event-profitability`, lines ~315–680) when `?format=csv` is requested by an `ADMIN`.
- **Minimal Call Snippet**:
```ts
import { exportCsvSafe } from './v4CsvSafeExporter';
if (parsedUrl.searchParams.get('format') === 'csv') {
  const exported = exportCsvSafe(
    [
      { key: 'invoiceNo', header: 'Invoice Ref', type: 'text' },
      { key: 'totalPaise', header: 'Total INR', type: 'paise_inr' },
    ],
    rows,
    { filename: `finance-${route}.csv` }
  );
  res.writeHead(200, exported.headers as unknown as Record<string, string>);
  res.end(exported.buffer);
  return true;
}
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: format paise with `Number(p) / 100` or remove leading `'` prefix on `=cmd()`. Assertion: `9007199254740993n` (`> MAX_SAFE_INTEGER`) drifts or `=HYPERLINK(...)` exports unquoted before fix; after fix exact `₹9,00,71,99,25,47,409.93` renders with `0` float drift, `=cmd()` becomes `"'=cmd()"`, and `X-Content-SHA256` matches SHA-256 of streamed bytes.
- **Dependencies & Risk Tier**: Node `node:crypto` only. Risk: **`P0`** (spreadsheet DDE/formula RCE & IEEE-754 financial ledger rounding drift).

---

## Wave 2 — Health Probes, External Provider Gates, Notifications, Hub Routing & CI Guard CLIs (`9` Modules)

### 10. `server/v4HealthReadinessGuard.ts`
- **Verbatim Exports**:
  - Constants: `DEFAULT_DB_PING_TIMEOUT_MS`, `DEFAULT_MIGRATION_CHECK_TIMEOUT_MS`, `DEFAULT_REQUIRED_MIGRATION_VERSION`, `DEFAULT_MIN_SECRET_LENGTH_PROD`, `DEFAULT_MIN_SECRET_LENGTH_DEV`, `DEFAULT_MAX_HEAP_USED_BYTES`, `DEFAULT_MAX_RSS_BYTES`, `DEFAULT_MAX_HEAP_RATIO`, `DEFAULT_REQUIRED_SECRET_ENV_VARS`
  - Functions:
    - `parseMigrationVersionNumber(rawVersion: string | undefined | null): number | null`
    - `isMigrationVersionAtLeast(currentVersion: string | undefined | null, requiredVersion: string): boolean`
    - `createV4HealthReadinessGuard(config?: V4HealthReadinessGuardConfig): V4HealthReadinessGuard` returning `{ evaluateLivez, evaluateReadyz, evaluateStartupz, handleLivez, handleReadyz, handleStartupz, handleProbeRequest, middleware, beginDrain, isDraining, markStartupComplete, isStartupComplete, registerSignalHandlers, getState }`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/index.ts` inside `createAtithiOpsServer` immediately before `if (method === 'GET' && url === '/api/health')` (line ~596) and inside `shutdown()` on `SIGTERM`/`SIGINT` (line ~2724).
- **Minimal Call Snippet**:
```ts
import { createV4HealthReadinessGuard } from './v4HealthReadinessGuard';
const healthGuard = createV4HealthReadinessGuard({
  nodeEnv,
  pool: activePgPool,
  allowMemoryMode: !activePgPool,
  requiredSecretEnvVars: ['SESSION_SECRET'],
  env: { SESSION_SECRET: sessionSecret },
});
// Before `/api/health` in server request handler:
if (await healthGuard.handleProbeRequest(req, res)) return;
// Inside shutdown(signal): healthGuard.beginDrain(signal);
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: keep `/readyz` returning `200` after `beginDrain('SIGTERM')` or include `pgPool` connection host on failure. Assertion: `/readyz` stays `200` during drain before fix and immediately fails closed `503 { ok: false, reason: 'DRAINING' }` while `/livez` stays `200` after fix, with zero stack traces, DB hosts, or secrets in JSON.
- **Dependencies & Risk Tier**: Node `node:http`, `node:v8`, internal `./v4ExternalAdapters`. Risk: **`P1`** (k8s zero-downtime drain traffic drops & readiness false-positives).

### 11. `server/v4ExternalAdapters.ts`
- **Verbatim Exports**:
  - Constants: `EXTERNAL_ADAPTER_KEYS` (`9` rails), `EXTERNAL_ADAPTER_SPECS`
  - Functions:
    - `isNonPlaceholderEnvValue(raw: string | undefined): boolean`
    - `getExternalAdapterSpec(key: ExternalAdapterKey): ExternalAdapterSpec`
    - `getMissingAdapterEnvVars(key: ExternalAdapterKey, env?: ExternalAdapterEnv): readonly string[]`
    - `isExternalAdapterConfigured(key: ExternalAdapterKey, env?: ExternalAdapterEnv): boolean`
    - `getExternalAdapterStatus(key: ExternalAdapterKey, env?: ExternalAdapterEnv): ExternalAdapterStatus`
    - `listExternalAdapterStatuses(env?: ExternalAdapterEnv): readonly ExternalAdapterStatus[]`
    - `buildProviderNotConfiguredPayload(key: ExternalAdapterKey): ProviderNotConfiguredResponse`
    - `redactSensitiveAdapterFields(value: unknown, envValuesToRedact?: readonly string[]): unknown`
    - `sendProviderNotConfigured(res: ServerResponse, key: ExternalAdapterKey): ProviderNotConfiguredResponse`
    - `createExternalAdapterRegistry(env?: ExternalAdapterEnv): ExternalAdapterRegistry`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/waveSApi.ts` inside `GET /api/wave-s/integrations/razorpay-sandbox` (lines ~1221–1244) so admin integration diagnostics read normalized placeholder-safe status across all 9 adapters (with zero secret values).
- **Minimal Call Snippet**:
```ts
import { listExternalAdapterStatuses } from './v4ExternalAdapters';
// In waveSApi.ts GET integrations/razorpay-sandbox (ADMIN only):
const adapters = listExternalAdapterStatuses(process.env);
sendOk(res, 200, {
  source: 'ENV_FLAGS_ONLY',
  mode: 'SANDBOX_READ_ONLY',
  liveSettlementEnabled: false,
  adapters,
  checkedAtUtc: new Date().toISOString(),
});
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: replace `isNonPlaceholderEnvValue` check with `Boolean(env[k]?.trim())`. Assertion: placeholder `RAZORPAYX_KEY_ID="your_key_here"` reports `configured: true, live: true` before fix and fails closed `configured: false, live: false` (`503 PROVIDER_UNAVAILABLE` on invoke) after fix.
- **Dependencies & Risk Tier**: Node `node:http` types; imported by `v4ExternalProviderGate.ts`, `v4HealthReadinessGuard.ts`, `v4NotificationContract.ts`. Risk: **`P1`** (fake live integration claims & leaked provider keys).

### 12. `server/v4ExternalProviderGate.ts`
- **Verbatim Exports**:
  - Constants: `EXTERNAL_PROVIDER_RAIL_KEYS` (`['RAZORPAYX_DBT', 'EPFO_ESIC_TRRN', 'SMS_WHATSAPP_OTP', 'EKYC', 'GST_TALLY']`), `EXTERNAL_PROVIDER_SPECS`
  - Class: `ExternalProviderGateError extends Error` (`status: 503`, `code: 'PROVIDER_UNAVAILABLE'`, `ready: false`, `payload`)
  - Functions:
    - `classifyProviderEnvValue(raw: string | undefined, formatRegex: RegExp): ProviderEnvCheckStatus`
    - `evaluateExternalProviderRail(rail: ExternalProviderRailKey, env?: ExternalAdapterEnv): ExternalProviderRailEvaluation`
    - `evaluateAllExternalProviders(env?: ExternalAdapterEnv): ExternalProvidersGateSummary`
    - `assertExternalProviderReady(rail: ExternalProviderRailKey, env?: ExternalAdapterEnv): ExternalProviderRailReadyResult`
    - `sendProviderUnavailable(res: ServerResponse, payload: ExternalProviderRailUnavailableResult | ExternalProvidersGateSummary): void`
    - `requireExternalProviderHttpGate(res: ServerResponse, rail: ExternalProviderRailKey, env?: ExternalAdapterEnv): boolean`
- **Integration Target**: `GUARD_CLI` -> `scripts/verify-v4-provider-gate.ts` + `"verify:v4-providers": "tsx scripts/verify-v4-provider-gate.ts"` in `package.json` for release-gate credential format auditing across the 5 live rails (while failing closed `503 PROVIDER_UNAVAILABLE` if invoked at runtime with missing/placeholder keys).
- **Minimal Call Snippet**:
```ts
// scripts/verify-v4-provider-gate.ts
import { evaluateAllExternalProviders } from '../server/v4ExternalProviderGate';
const summary = evaluateAllExternalProviders(process.env);
console.log(JSON.stringify({ status: summary.status, readyCount: summary.readyCount, blockedRails: summary.blockedRails, scope: summary.readinessScope }));
if (process.env.REQUIRE_LIVE_PROVIDERS === 'true' && !summary.ready) process.exit(1);
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: permit `rzp_test_...` prefix on `RAZORPAYX_KEY_ID` or echo failing secret value in `message`. Assertion: test-mode key passes readiness check before fix; after fix `evaluateExternalProviderRail('RAZORPAYX_DBT', { RAZORPAYX_KEY_ID: 'rzp_test_12345678', ... })` returns `503 PROVIDER_UNAVAILABLE`, `invalidFormatEnv: ['RAZORPAYX_KEY_ID']`, and zero env secret values in serialized payload.
- **Dependencies & Risk Tier**: Depends on `./v4ExternalAdapters` + `node:http` types. Risk: **`P1`** (silent acceptance of sandbox/placeholder credentials in production deployment).

### 13. `server/v4NotificationContract.ts`
- **Verbatim Exports**:
  - Constants: `NOTIFICATION_LOCALES` (`['en', 'te', 'hi']`), `NOTIFICATION_CHANNELS` (`['SMS', 'WHATSAPP', 'FCM']`), `CHANNEL_TO_ADAPTER_KEY`, `NOTIFICATION_TEMPLATE_IDS`, `NOTIFICATION_TEMPLATES`
  - Class: `NotificationContractError extends Error` (`status: number`, `code: string`)
  - Functions:
    - `resolveNotificationLocale(locale: unknown): NotificationLocale`
    - `stripNotificationTextPii(text: string): string`
    - `stripNotificationPayloadPii<T>(payload: T, extraSecrets?: readonly string[]): T`
    - `renderNotificationTemplate(params: { readonly templateId: NotificationTemplateId; readonly locale: unknown; readonly values: Readonly<Record<string, unknown>>; }): RenderTemplateResult`
    - `createNotificationGuardState(): NotificationGuardState`
    - `validateNotificationDispatchGuard(input: ValidateDispatchGuardInput): { readonly scopedDedupKey: string; readonly remainingQuota: number; }`
    - `dispatchNotificationWithContract(input: DispatchNotificationInput): Promise<DispatchNotificationResult>`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/index.ts` inside `POST /api/integrations/whatsapp/send` (lines ~1038–1170) to enforce localized template parameter allowlisting, DPDP PII/GPS stripping, and dedup/rate limits prior to `sendTemplateMessage`.
- **Minimal Call Snippet**:
```ts
import { createNotificationGuardState, renderNotificationTemplate, stripNotificationPayloadPii, validateNotificationDispatchGuard } from './v4NotificationContract';
const notifGuardState = createNotificationGuardState();
// Inside POST /api/integrations/whatsapp/send (after RBAC ADMIN/SYSTEM & consent checks):
const cleanComponents = stripNotificationPayloadPii(body.components ?? [], [whatsappAppSecret]);
validateNotificationDispatchGuard({ state: notifGuardState, tenantId: auth.ctx.tenantId, channel: 'WHATSAPP', recipientRef: phoneCheck.digits, dedupKey: idemKey });
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: skip `stripNotificationPayloadPii` or `DEDUP_KEY_REGEX` validation. Assertion: SMS/WhatsApp payload containing Aadhaar/decimal GPS `17.4123, 78.4312` passes unredacted before fix and strips to `[REDACTED_AADHAAR]` / `[REDACTED_GPS]` (and `disallowedParam` throws `400 DISALLOWED_TEMPLATE_PARAM`) after fix.
- **Dependencies & Risk Tier**: Depends on `./v4ExternalAdapters.ts` (explicit `.ts` import specifier). Risk: **`P1`** (unredacted PII/GPS leakage over external SMS/WhatsApp/FCM carriers).

### 14. `server/v4HubWaveXAlias.ts`
- **Verbatim Exports**:
  - Constants: `WAVE_X_LEGACY_PREFIX` (`'/api/wave-x/'`), `WAVE_X_V1_ALIAS_PREFIX` (`'/api/v1/wave-x/'`)
  - Functions:
    - `rewriteWaveXAliasUrl(rawUrl: string | undefined): WaveXAliasRewriteResult`
    - `handleWaveXWithV1Alias(req: IncomingMessage, res: ServerResponse, ctx: WaveXApiContext, handler?: WaveXHandler): Promise<boolean>`
    - `createWaveXAliasRouter(handler?: WaveXHandler): (req: IncomingMessage, res: ServerResponse, ctx: WaveXApiContext) => Promise<boolean>`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/index.ts` replacing direct `url.startsWith('/api/wave-x/')` check (lines ~839–847) with `createWaveXAliasRouter(handleWaveXRequest)` so both `/api/v1/wave-x/*` and `/api/wave-x/*` work without breaking legacy clients.
- **Minimal Call Snippet**:
```ts
import { createWaveXAliasRouter } from './v4HubWaveXAlias';
const handleWaveXAliased = createWaveXAliasRouter(handleWaveXRequest);
// In request dispatch (replacing lines 839-847):
if (
  (url.startsWith('/api/wave-x/') || url.startsWith('/api/v1/wave-x/')) &&
  (await handleWaveXAliased(req, res, { pool: activePgPool, productApiCtx }))
) {
  return;
}
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: keep only `url.startsWith('/api/wave-x/')` or fail to restore `req.url` in `finally`. Assertion: `GET /api/v1/wave-x/opt-in` falls through to `404` before fix and routes cleanly to `handleWaveXRequest` while preserving caller `req.url` and failing closed `503 SLICE_NOT_MOUNTED` when `handler` is `undefined` after fix.
- **Dependencies & Risk Tier**: Type-only import `./waveXApi`; imported by `v4HubIndexWiring.ts`. Risk: **`P1`** (`404` outage on v1 Wave-X hub endpoints).

### 15. `server/v4HubMountHelper.ts`
- **Verbatim Exports**:
  - Constants: `HUB_SLICE_KEYS`, `V4_HUB_SLICE_DESCRIPTORS`
  - Functions:
    - `extractPathname(rawUrl: string | undefined): string`
    - `matchHubSliceDescriptor(pathname: string): HubSliceRouteDescriptor | null`
    - `sendSliceNotMounted(res: ServerResponse, slice: HubSliceKey): void`
    - `auditHubSliceMountState(handlers: HubSliceHandlers): HubSliceMountAudit`
    - `createV4HubMountDispatcher(handlers?: HubSliceHandlers): V4HubMountDispatcher`
- **Integration Target**: `GUARD_CLI` -> `scripts/verify-v4-hub-mounts.ts` + `"verify:v4-hub-mounts": "tsx scripts/verify-v4-hub-mounts.ts"` in `package.json` (plus align descriptor prefixes: note `V4_HUB_SLICE_DESCRIPTORS` uses `/api/v1/reports/exports` and `/api/v1/ops/038` while `v4HubIndexWiring.ts` uses `/api/v1/reports-exports` and `/api/v1/ext-038` — standardize before mounting optional handlers).
- **Minimal Call Snippet**:
```ts
// scripts/verify-v4-hub-mounts.ts
import { auditHubSliceMountState, HUB_SLICE_KEYS } from '../server/v4HubMountHelper';
import { handleWaveBRequest } from '../server/waveBApi';
import { handleWaveXRequest } from '../server/waveXApi';
// ...pass all mounted slice handlers to auditHubSliceMountState
const audit = auditHubSliceMountState({ waveBApi: handleWaveBRequest, waveXApi: handleWaveXRequest });
console.log(JSON.stringify({ totalSlices: HUB_SLICE_KEYS.length, mounted: audit.mounted, missing: audit.missing }));
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: omit `sendSliceNotMounted` when handler is missing and return `200 { ok: true }`. Assertion: unmounted `/api/v1/finance-controls/health` returns synthetic `200` before fix and fails closed with `503 { ok: false, error: 'SLICE_NOT_MOUNTED', code: 'SLICE_NOT_MOUNTED' }` after fix.
- **Dependencies & Risk Tier**: Type-only imports `./db`, `./productApi`; imported by `v4HubIndexWiring.ts`. Risk: **`P1`** (silent 404 or fake 200 on unmounted hub slices & route prefix drift).

### 16. `server/v4HubIndexWiring.ts`
- **Verbatim Exports**:
  - Constant: `UNIFIED_HUB_SLICE_PREFIXES` (`{ waveXV1Alias: '/api/v1/wave-x/', waveXLegacy: '/api/wave-x/', financeControls: '/api/v1/finance-controls', reportsExports: '/api/v1/reports-exports', remainingOps038: '/api/v1/ext-038' }`)
  - Function: `createUnifiedHubDispatcher<C extends HubSliceContext = HubSliceContext>(options: UnifiedHubDispatcherOptions<C>): UnifiedHubDispatcher<C>`
- **Integration Target**: `WIRED_CORE_ROUTER` -> `server/index.ts` inside `createAtithiOpsServer` guarding optional slice prefixes (`/api/v1/finance-controls/*`, `/api/v1/reports-exports/*`, `/api/v1/ext-038/*`) before the `url.startsWith('/api/v1/')` catch-all at line ~924 (note: if `v4HubWaveXAlias.ts` handles `/api/wave-x/*` independently, pass `waveXHandler: handleWaveXRequest` here and remove the duplicate Wave-X check so only one dispatch block owns Wave-X).
- **Minimal Call Snippet**:
```ts
import { createUnifiedHubDispatcher } from './v4HubIndexWiring';
const dispatchOptionalHubSlices = createUnifiedHubDispatcher({
  baseHandler: async () => false,
  waveXHandler: handleWaveXRequest,
});
// Before handleProductApiRequest (line 924):
if (await dispatchOptionalHubSlices(req, res, { pool: activePgPool, productApiCtx })) return;
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: fall through to `handleProductApiRequest` `404` when `financeControlsHandler` is unmounted. Assertion: `GET /api/v1/finance-controls/summary` returns `404 NOT_FOUND` (ambiguous unmounted vs bad URL) before fix and returns `503 SLICE_NOT_MOUNTED` with `X-Content-Type-Options: nosniff` after fix.
- **Dependencies & Risk Tier**: Depends on `./v4HubMountHelper` and `./v4HubWaveXAlias`. Risk: **`P1`** (unmounted slice ambiguity & missing fail-closed 503 contract).

### 17. `server/v4ContractLock.ts`
- **Verbatim Exports**:
  - Constants: `LOCKED_APP_ROLES` (`['ADMIN', 'BUYER', 'AGENCY', 'WORKER']`), `LOCKED_API_ENDPOINTS`, `LOCKED_API_CONTRACT_SNAPSHOT`
  - Function: `validateApiContractEnvelope(endpoint: LockedApiEndpoint, statusCode: number, payload: unknown, options?: ContractValidationOptions): ContractValidationResult`
- **Integration Target**: `GUARD_CLI` -> `scripts/verify-v4-contract-lock.ts` + `"verify:v4-contracts": "tsx scripts/verify-v4-contract-lock.ts"` in `package.json` validating live/ephemeral server responses for all 6 locked endpoint groups (`/api/health`, `/api/v1/auth/login`, `/api/v1/reports-exports/*`, `/api/v1/finance-controls/*`, `/api/v1/ext-038/*`, `/api/v1/wave-x/*`).
- **Minimal Call Snippet**:
```ts
// scripts/verify-v4-contract-lock.ts
import { LOCKED_API_ENDPOINTS, validateApiContractEnvelope } from '../server/v4ContractLock';
const healthRes = validateApiContractEnvelope('/api/health', 200, { status: 'ok', service: 'atithiops-api', databaseConnected: false });
if (!healthRes.ok) { console.error(healthRes.violations); process.exit(1); }
console.log(`Validated ${LOCKED_API_ENDPOINTS.length} locked API contracts.`);
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: pass `{ ok: true, workerFeePaise: 100 }` or `{ ok: true, live: true, configured: false }` to `/api/v1/finance-controls/*`. Assertion: payload accepted before fix and rejected with `NON_ZERO_WORKER_FEE` / `FAKE_LIVE_INTEGRATION_CLAIM` (`ok: false`) after fix.
- **Dependencies & Risk Tier**: Zero dependencies. Risk: **`P2`** (API schema drift, non-zero worker fee regression, and disallowed role regressions).

### 18. `server/v4HubCoverageAudit.ts`
- **Verbatim Exports**:
  - Constant: `AUDIT_SURFACES` (`['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC']`)
  - Functions:
    - `hasValidStructuredVerificationEvidence(dest: ManifestDestination): boolean`
    - `computeHubCoverageAudit(modules?: readonly NavModule[]): HubCoverageAuditSummary`
- **Integration Target**: `GUARD_CLI` -> `scripts/verify-v4-hub-coverage.ts` + `"verify:v4-hub-coverage": "tsx scripts/verify-v4-hub-coverage.ts"` in `package.json` (can also feed summary checks alongside `scripts/print-hub-truth.mjs`).
- **Minimal Call Snippet**:
```ts
// scripts/verify-v4-hub-coverage.ts
import { computeHubCoverageAudit } from '../server/v4HubCoverageAudit';
const summary = computeHubCoverageAudit();
console.log(JSON.stringify(summary));
if (summary.unverifiedClaims.length > 0 || summary.total !== summary.wired + summary.stub + summary.externalGated) {
  process.exit(1);
}
```
- **Mutation-Verified Regression Test (`R-test`)**: Mutation: mark a destination `verificationStatus: 'VERIFIED'` with non-SHA evidence `{ status: 'PASS', ref: 'arbitrary' }`. Assertion: passes before fix when skipping `isPassingVerificationEvidence` and fails CI (`unverifiedClaims.length > 0`, exit `1`) after fix.
- **Dependencies & Risk Tier**: Depends on `../src/navigation/manifest`, `../src/navigation/types`, `../src/navigation/v4HubUnifiedRegistry`. Risk: **`P2`** (unverified manifest claims & release-gate coverage drift).

---

## Fast Batchable Execution Checklists (Zero Overlap)

### Wave 1 Engineer Assignments (`9` P0 Modules)
- **Track 1A (`server/index.ts`, `server/webhooks.ts`)**: `v4SecurityMiddlewareBundle`, `v4WebhookCryptoGuard`, `v4WebhookRetryPolicy`
- **Track 1B (`server/db.ts`, `server/waveJApi.ts`)**: `v4DbSecurityGuards`, `v4CsvSafeExporter`
- **Track 1C (`server/productApi.ts`, `server/waveCApi.ts`)**: `v4TenantRbacMatrix`, `v4AgencyCompliance`
- **Track 1D (`server/safetySosApi.ts`, `server/waveLApi.ts`)**: `v4SafetySosContract`, `v4PrivacyPiiShield`

### Wave 2 Engineer Assignments (`9` P1/P2 Modules)
- **Track 2A (`server/index.ts`, `server/waveSApi.ts`)**: `v4HealthReadinessGuard`, `v4ExternalAdapters`, `v4NotificationContract`, `v4HubWaveXAlias`, `v4HubIndexWiring` *(coalesce `createUnifiedHubDispatcher` so Wave-X is mounted once)*
- **Track 2B (`scripts/verify-v4-*.ts` + `package.json`)**: `v4ExternalProviderGate`, `v4HubMountHelper`, `v4ContractLock`, `v4HubCoverageAudit`
