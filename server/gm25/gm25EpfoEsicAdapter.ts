/**
 * AtithiOps V4 — GM25 EPFO TRRN & ESIC Statutory Provider Adapter
 *
 * Fail-closed HTTP adapter + circuit-breaker for live statutory challan verification:
 *   - Returns HTTP 503 `PROVIDER_UNCONFIGURED` with `PENDING_PROVIDER_CONFIRMATION`
 *     whenever provider endpoint or credentials are absent (NEVER fakes VERIFIED or PAID).
 *   - Validates wagePeriod (`YYYY-MM`), TRRN/ESIC challan numbers, paid status,
 *     exact BigInt remittance amounts (ZERO JS Number/float money math), and worker coverage.
 *   - Strictly accepts & emits masked UAN / ESIC identifiers ONLY (rejects any raw
 *     12-digit UAN, PAN, mobile, email, or raw digits in inputs, provider responses, or errors).
 *   - Enforces strict AbortController request timeout and deterministic circuit-breaker
 *     (`CLOSED -> OPEN -> HALF_OPEN -> CLOSED`) with injectable clock & fetch for tests.
 *   - Produces a deterministic SHA-256 verification digest over canonical verified fields.
 */

import { createHash } from 'node:crypto';
import {
  COMPLIANCE_WORKER_FEE_PAISE,
  containsRawPiiOrUnmaskedId,
  evaluateStatutoryComplianceGate,
  formatPaiseToInrBigInt,
  validateMaskedStatutoryIdentifier,
  validateWagePeriod,
  type ChallanCoveredWorkerEntry,
  type ComplianceGateErrorCode,
  type DeployedWorkerStatutoryRef,
  type EpfoTrrnChallanRecord,
  type EsicChallanRecord,
  type VerifiedWorkerStatutoryCoverage,
} from '../../src/domain/gm25/gm25ComplianceGates';

export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export type EpfoEsicProviderErrorCode =
  | ComplianceGateErrorCode
  | 'PROVIDER_UNCONFIGURED'
  | 'PROVIDER_TIMEOUT'
  | 'CIRCUIT_OPEN'
  | 'PROVIDER_HTTP_ERROR'
  | 'PROVIDER_INVALID_RESPONSE';

export type EpfoEsicVerificationStatus =
  | 'CHALLAN_CLEARED'
  | 'PENDING_PROVIDER_CONFIRMATION'
  | 'REJECTED';

export type PaiseAmountInput = bigint | string;

export interface EpfoEsicVerifyRequest {
  readonly tenantId: string;
  readonly agencyId: string;
  readonly bookingId: string;
  readonly expectedWagePeriod: string;
  readonly trrn: string;
  readonly expectedPfRemittancePaise: PaiseAmountInput;
  readonly esicChallanNo?: string;
  readonly expectedEsicRemittancePaise?: PaiseAmountInput;
  readonly requireEsic?: boolean;
  readonly workerFeePaise: PaiseAmountInput;
  readonly deployedWorkers: readonly DeployedWorkerStatutoryRef[];
}

export interface EpfoEsicAdapterConfig {
  readonly endpointUrl?: string;
  readonly apiToken?: string;
  readonly clientId?: string;
  readonly timeoutMs?: number;
  readonly failureThreshold?: number;
  readonly cooldownMs?: number;
  readonly fetchFn?: typeof fetch;
  readonly nowMs?: () => number;
}

export interface CircuitBreakerSnapshot {
  readonly state: CircuitBreakerState;
  readonly consecutiveFailures: number;
  readonly failureThreshold: number;
  readonly cooldownMs: number;
  readonly openedAtMs: number | null;
  readonly nextProbeAtMs: number | null;
}

export interface EpfoEsicVerifiedSuccess {
  readonly ok: true;
  readonly httpStatus: 200;
  readonly status: 'CHALLAN_CLEARED';
  readonly providerReceiptRef: string;
  readonly tenantId: string;
  readonly agencyId: string;
  readonly bookingId: string;
  readonly wagePeriod: string;
  readonly trrn: string;
  readonly esicChallanNo: string | null;
  readonly pfRemittedPaise: bigint;
  readonly pfRemittedInr: string;
  readonly esicRemittedPaise: bigint;
  readonly esicRemittedInr: string;
  readonly deployedCount: number;
  readonly verifiedCoveredCount: number;
  readonly verifiedWorkers: readonly VerifiedWorkerStatutoryCoverage[];
  readonly workerFeePaise: 0n;
  readonly verificationDigest: string;
  readonly circuit: CircuitBreakerSnapshot;
}

export interface EpfoEsicAdapterFailure {
  readonly ok: false;
  readonly httpStatus: 400 | 422 | 502 | 503 | 504;
  readonly code: EpfoEsicProviderErrorCode;
  readonly status: 'PENDING_PROVIDER_CONFIRMATION' | 'REJECTED';
  readonly message: string;
  readonly retryAfterMs?: number;
  readonly circuit: CircuitBreakerSnapshot;
}

export type EpfoEsicVerificationResult = EpfoEsicVerifiedSuccess | EpfoEsicAdapterFailure;

export interface EpfoEsicProviderAdapter {
  verifyChallans(request: EpfoEsicVerifyRequest): Promise<EpfoEsicVerificationResult>;
  getCircuitState(): CircuitBreakerSnapshot;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_FAILURE_THRESHOLD = 3;
const DEFAULT_COOLDOWN_MS = 30_000;
const TRRN_OR_CHALLAN_REGEX = /^[A-Z0-9-]{10,24}$/;
const UNSIGNED_PAISE_STR_REGEX = /^\d{1,20}$/;

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && globalThis.Number.isSafeInteger(value) && value >= 1;
}

function parseUnsignedPaise(value: unknown, fieldName: string): { ok: true; value: bigint } | { ok: false; message: string } {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      return { ok: false, message: `${fieldName} cannot be negative` };
    }
    return { ok: true, value };
  }
  if (typeof value === 'string' && UNSIGNED_PAISE_STR_REGEX.test(value.trim())) {
    return { ok: true, value: BigInt(value.trim()) };
  }
  return {
    ok: false,
    message: `${fieldName} must be a non-negative bigint or unsigned integer decimal string in paise`,
  };
}

function isValidConfiguredEndpoint(rawUrl: string | undefined): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password) {
      return false;
    }
    if (parsed.protocol === 'https:') {
      return true;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const STRUCTURED_NON_PII_KEYS = new Set([
  'remittedPaise',
  'expectedRemittancePaise',
  'pfContributedPaise',
  'esicContributedPaise',
  'trrn',
  'challanNo',
  'paidAtIso',
]);

function scanObjectForRawPii(value: unknown, keyName = '', depth = 0): boolean {
  if (depth > 10) return true;
  if (typeof value === 'string') {
    if (STRUCTURED_NON_PII_KEYS.has(keyName)) {
      return false;
    }
    return containsRawPiiOrUnmaskedId(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => scanObjectForRawPii(item, keyName, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
      scanObjectForRawPii(v, k, depth + 1)
    );
  }
  return false;
}

function canonicalizeValue(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      sorted[key] = canonicalizeValue(obj[key]);
    }
    return sorted;
  }
  return value;
}

export interface DigestableStatutoryEvaluation {
  readonly status: 'CHALLAN_CLEARED';
  readonly providerReceiptRef: string;
  readonly tenantId: string;
  readonly agencyId: string;
  readonly bookingId: string;
  readonly wagePeriod: string;
  readonly trrn: string;
  readonly esicChallanNo: string | null;
  readonly pfRemittedPaise: bigint;
  readonly esicRemittedPaise: bigint;
  readonly deployedCount: number;
  readonly verifiedCoveredCount: number;
  readonly verifiedWorkers: readonly VerifiedWorkerStatutoryCoverage[];
  readonly workerFeePaise: 0n;
}

/**
 * Computes a deterministic SHA-256 verification digest over canonicalized statutory clearance fields.
 */
export function computeStatutoryVerificationDigest(
  evaluation: DigestableStatutoryEvaluation
): string {
  const sortedWorkers = [...evaluation.verifiedWorkers].sort((a, b) =>
    a.workerId.localeCompare(b.workerId)
  );
  const canonical = canonicalizeValue({
    status: evaluation.status,
    providerReceiptRef: evaluation.providerReceiptRef,
    tenantId: evaluation.tenantId,
    agencyId: evaluation.agencyId,
    bookingId: evaluation.bookingId,
    wagePeriod: evaluation.wagePeriod,
    trrn: evaluation.trrn,
    esicChallanNo: evaluation.esicChallanNo,
    pfRemittedPaise: evaluation.pfRemittedPaise,
    esicRemittedPaise: evaluation.esicRemittedPaise,
    deployedCount: evaluation.deployedCount,
    verifiedCoveredCount: evaluation.verifiedCoveredCount,
    verifiedWorkers: sortedWorkers,
    workerFeePaise: evaluation.workerFeePaise,
  });
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}

/**
 * Recomputes and verifies a previously emitted `verificationDigest` in constant/canonical comparison.
 */
export function verifyStatutoryVerificationDigest(success: EpfoEsicVerifiedSuccess): boolean {
  const expected = computeStatutoryVerificationDigest(success);
  return expected === success.verificationDigest;
}

/**
 * Reads EPFO/ESIC provider config exclusively from runtime environment variables (never hardcoded).
 */
export function loadEpfoEsicConfigFromEnv(
  env: Record<string, string | undefined> = process.env
): EpfoEsicAdapterConfig {
  return {
    endpointUrl: env.EPFO_ESIC_API_ENDPOINT,
    apiToken: env.EPFO_ESIC_API_TOKEN,
    clientId: env.EPFO_ESIC_CLIENT_ID,
  };
}

/**
 * Fail-closed HTTP EPFO TRRN / ESIC challan adapter with AbortController timeout and
 * deterministic circuit breaker (`CLOSED -> OPEN -> HALF_OPEN -> CLOSED`).
 */
export class HttpEpfoEsicProviderAdapter implements EpfoEsicProviderAdapter {
  private readonly endpointUrl: string | undefined;
  private readonly apiToken: string | undefined;
  private readonly clientId: string | undefined;
  private readonly timeoutMs: number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowMs: () => number;

  private circuitState: CircuitBreakerState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAtMs: number | null = null;
  private halfOpenProbeInFlight = false;

  constructor(config: EpfoEsicAdapterConfig = {}) {
    this.endpointUrl = config.endpointUrl?.trim() || undefined;
    this.apiToken = config.apiToken?.trim() || undefined;
    this.clientId = config.clientId?.trim() || undefined;

    const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!isPositiveSafeInt(timeoutMs)) {
      throw new RangeError('timeoutMs must be a positive safe integer');
    }
    this.timeoutMs = timeoutMs;

    const failureThreshold = config.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD;
    if (!isPositiveSafeInt(failureThreshold)) {
      throw new RangeError('failureThreshold must be a positive safe integer');
    }
    this.failureThreshold = failureThreshold;

    const cooldownMs = config.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    if (!isPositiveSafeInt(cooldownMs)) {
      throw new RangeError('cooldownMs must be a positive safe integer');
    }
    this.cooldownMs = cooldownMs;

    this.fetchFn = config.fetchFn ?? globalThis.fetch;
    this.nowMs = config.nowMs ?? (() => Date.now());
  }

  public getCircuitState(): CircuitBreakerSnapshot {
    const now = this.nowMs();
    let effectiveState = this.circuitState;
    if (
      effectiveState === 'OPEN' &&
      this.openedAtMs !== null &&
      now - this.openedAtMs >= this.cooldownMs
    ) {
      effectiveState = 'HALF_OPEN';
    }
    return Object.freeze({
      state: effectiveState,
      consecutiveFailures: this.consecutiveFailures,
      failureThreshold: this.failureThreshold,
      cooldownMs: this.cooldownMs,
      openedAtMs: this.openedAtMs,
      nextProbeAtMs:
        this.openedAtMs !== null && effectiveState !== 'CLOSED'
          ? this.openedAtMs + this.cooldownMs
          : null,
    });
  }

  private recordTransportSuccess(): void {
    this.circuitState = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAtMs = null;
  }

  private recordTransportFailure(now: number): void {
    if (this.circuitState === 'HALF_OPEN') {
      this.circuitState = 'OPEN';
      this.consecutiveFailures = this.failureThreshold;
      this.openedAtMs = now;
      return;
    }
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.circuitState = 'OPEN';
      this.openedAtMs = now;
    }
  }

  private isConfigured(): boolean {
    return (
      isValidConfiguredEndpoint(this.endpointUrl) &&
      typeof this.apiToken === 'string' &&
      this.apiToken.length > 0 &&
      typeof this.fetchFn === 'function'
    );
  }

  public async verifyChallans(request: EpfoEsicVerifyRequest): Promise<EpfoEsicVerificationResult> {
    if (!this.isConfigured()) {
      return Object.freeze({
        ok: false,
        httpStatus: 503,
        code: 'PROVIDER_UNCONFIGURED',
        status: 'PENDING_PROVIDER_CONFIRMATION',
        message:
          'EPFO/ESIC verification provider is unconfigured; explicit credentials and HTTPS endpoint required',
        circuit: this.getCircuitState(),
      });
    }

    // Validate request inputs strictly before network I/O or touching breaker
    if (!request || typeof request !== 'object') {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: 'INVALID_INPUT',
        status: 'REJECTED',
        message: 'Verification request payload is required',
        circuit: this.getCircuitState(),
      });
    }

    const tenantId = typeof request.tenantId === 'string' ? request.tenantId.trim() : '';
    const agencyId = typeof request.agencyId === 'string' ? request.agencyId.trim() : '';
    const bookingId = typeof request.bookingId === 'string' ? request.bookingId.trim() : '';
    if (!tenantId || !agencyId || !bookingId) {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: 'INVALID_INPUT',
        status: 'REJECTED',
        message: 'tenantId, agencyId, and bookingId are required',
        circuit: this.getCircuitState(),
      });
    }
    if (
      containsRawPiiOrUnmaskedId(tenantId) ||
      containsRawPiiOrUnmaskedId(agencyId) ||
      containsRawPiiOrUnmaskedId(bookingId)
    ) {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: 'UNMASKED_PII_REJECTED',
        status: 'REJECTED',
        message: 'Request identifiers must not contain raw PII',
        circuit: this.getCircuitState(),
      });
    }

    const feeRes = parseUnsignedPaise(request.workerFeePaise, 'workerFeePaise');
    if (!feeRes.ok || feeRes.value !== COMPLIANCE_WORKER_FEE_PAISE) {
      return Object.freeze({
        ok: false,
        httpStatus: 422,
        code: 'WORKER_FEE_FORBIDDEN',
        status: 'REJECTED',
        message: 'Worker fee invariant violated: workerFeePaise must strictly equal 0n',
        circuit: this.getCircuitState(),
      });
    }

    const periodRes = validateWagePeriod(request.expectedWagePeriod);
    if (!periodRes.ok) {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: periodRes.code,
        status: 'REJECTED',
        message: periodRes.message,
        circuit: this.getCircuitState(),
      });
    }

    const trrn = typeof request.trrn === 'string' ? request.trrn.trim().toUpperCase() : '';
    if (!TRRN_OR_CHALLAN_REGEX.test(trrn)) {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: 'INVALID_TRRN',
        status: 'REJECTED',
        message: 'EPFO TRRN must be 10-24 uppercase alphanumeric characters',
        circuit: this.getCircuitState(),
      });
    }

    const expectedPfRes = parseUnsignedPaise(
      request.expectedPfRemittancePaise,
      'expectedPfRemittancePaise'
    );
    if (!expectedPfRes.ok || expectedPfRes.value === 0n) {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: 'INVALID_BIGINT_AMOUNT',
        status: 'REJECTED',
        message: expectedPfRes.ok
          ? 'expectedPfRemittancePaise must be greater than 0n'
          : expectedPfRes.message,
        circuit: this.getCircuitState(),
      });
    }

    const requireEsic = request.requireEsic ?? Boolean(request.esicChallanNo);
    let expectedEsicChallanNo: string | undefined;
    let expectedEsicAmount = 0n;
    if (requireEsic) {
      expectedEsicChallanNo =
        typeof request.esicChallanNo === 'string' ? request.esicChallanNo.trim().toUpperCase() : '';
      if (!TRRN_OR_CHALLAN_REGEX.test(expectedEsicChallanNo)) {
        return Object.freeze({
          ok: false,
          httpStatus: 400,
          code: 'INVALID_TRRN',
          status: 'REJECTED',
          message: 'ESIC challan number must be 10-24 uppercase alphanumeric characters',
          circuit: this.getCircuitState(),
        });
      }
      const esicAmtRes = parseUnsignedPaise(
        request.expectedEsicRemittancePaise,
        'expectedEsicRemittancePaise'
      );
      if (!esicAmtRes.ok || esicAmtRes.value === 0n) {
        return Object.freeze({
          ok: false,
          httpStatus: 400,
          code: 'INVALID_BIGINT_AMOUNT',
          status: 'REJECTED',
          message: esicAmtRes.ok
            ? 'expectedEsicRemittancePaise must be greater than 0n'
            : esicAmtRes.message,
          circuit: this.getCircuitState(),
        });
      }
      expectedEsicAmount = esicAmtRes.value;
    }

    if (!Array.isArray(request.deployedWorkers) || request.deployedWorkers.length === 0) {
      return Object.freeze({
        ok: false,
        httpStatus: 400,
        code: 'MISSING_WORKER_COVERAGE',
        status: 'REJECTED',
        message: 'At least one masked deployed worker reference is required',
        circuit: this.getCircuitState(),
      });
    }

    const normalizedDeployed: DeployedWorkerStatutoryRef[] = [];
    for (const worker of request.deployedWorkers) {
      const workerId = typeof worker?.workerId === 'string' ? worker.workerId.trim() : '';
      if (!workerId || containsRawPiiOrUnmaskedId(workerId)) {
        return Object.freeze({
          ok: false,
          httpStatus: 400,
          code: 'UNMASKED_PII_REJECTED',
          status: 'REJECTED',
          message: 'Deployed workerId missing or contains raw PII',
          circuit: this.getCircuitState(),
        });
      }
      const uanRes = validateMaskedStatutoryIdentifier(worker.uanMasked, 'EPFO_UAN');
      if (!uanRes.ok) {
        return Object.freeze({
          ok: false,
          httpStatus: 400,
          code: uanRes.code,
          status: 'REJECTED',
          message: uanRes.message,
          circuit: this.getCircuitState(),
        });
      }
      let esicMasked: string | undefined;
      if (worker.esicMasked !== undefined) {
        const esicRes = validateMaskedStatutoryIdentifier(worker.esicMasked, 'ESIC_IP');
        if (!esicRes.ok) {
          return Object.freeze({
            ok: false,
            httpStatus: 400,
            code: esicRes.code,
            status: 'REJECTED',
            message: esicRes.message,
            circuit: this.getCircuitState(),
          });
        }
        esicMasked = esicRes.value;
      } else if (requireEsic) {
        return Object.freeze({
          ok: false,
          httpStatus: 400,
          code: 'MISSING_WORKER_COVERAGE',
          status: 'REJECTED',
          message: 'Masked ESIC identifier required for each deployed worker when ESIC applies',
          circuit: this.getCircuitState(),
        });
      }
      normalizedDeployed.push({ workerId, uanMasked: uanRes.value, esicMasked });
    }

    // Circuit-breaker admission check
    const now = this.nowMs();
    if (this.circuitState === 'OPEN') {
      const elapsed = this.openedAtMs !== null ? now - this.openedAtMs : 0;
      if (elapsed < this.cooldownMs) {
        const retryAfterMs = this.cooldownMs - elapsed;
        return Object.freeze({
          ok: false,
          httpStatus: 503,
          code: 'CIRCUIT_OPEN',
          status: 'PENDING_PROVIDER_CONFIRMATION',
          message: 'EPFO/ESIC verification circuit breaker is OPEN; failing fast',
          retryAfterMs,
          circuit: this.getCircuitState(),
        });
      }
      this.circuitState = 'HALF_OPEN';
    }

    if (this.circuitState === 'HALF_OPEN' && this.halfOpenProbeInFlight) {
      return Object.freeze({
        ok: false,
        httpStatus: 503,
        code: 'CIRCUIT_OPEN',
        status: 'PENDING_PROVIDER_CONFIRMATION',
        message: 'EPFO/ESIC circuit breaker half-open probe already in flight',
        retryAfterMs: 1_000,
        circuit: this.getCircuitState(),
      });
    }

    const isHalfOpenProbe = this.circuitState === 'HALF_OPEN';
    if (isHalfOpenProbe) {
      this.halfOpenProbeInFlight = true;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    let response: Response;
    try {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${this.apiToken}`,
      };
      if (this.clientId) {
        headers['x-client-id'] = this.clientId;
      }

      const targetUrl = new URL('/v1/challans/verify', this.endpointUrl).toString();
      response = await this.fetchFn(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          tenantId,
          agencyId,
          bookingId,
          wagePeriod: periodRes.value,
          trrn,
          esicChallanNo: expectedEsicChallanNo ?? null,
          workers: normalizedDeployed,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      this.recordTransportFailure(this.nowMs());
      const isAbort =
        (err instanceof Error && err.name === 'AbortError') || controller.signal.aborted;
      return Object.freeze({
        ok: false,
        httpStatus: isAbort ? 504 : 503,
        code: isAbort ? 'PROVIDER_TIMEOUT' : 'PROVIDER_HTTP_ERROR',
        status: 'PENDING_PROVIDER_CONFIRMATION',
        message: isAbort
          ? `EPFO/ESIC provider request timed out after ${this.timeoutMs}ms`
          : 'EPFO/ESIC provider transport failure',
        circuit: this.getCircuitState(),
      });
    } finally {
      clearTimeout(timer);
      if (isHalfOpenProbe) {
        this.halfOpenProbeInFlight = false;
      }
    }

    if (response.status >= 500 || response.status === 429) {
      this.recordTransportFailure(this.nowMs());
      return Object.freeze({
        ok: false,
        httpStatus: 503,
        code: 'PROVIDER_HTTP_ERROR',
        status: 'PENDING_PROVIDER_CONFIRMATION',
        message: `EPFO/ESIC provider unavailable (HTTP ${response.status})`,
        circuit: this.getCircuitState(),
      });
    }

    if (!response.ok) {
      this.recordTransportFailure(this.nowMs());
      return Object.freeze({
        ok: false,
        httpStatus: 502,
        code: 'PROVIDER_HTTP_ERROR',
        status: 'PENDING_PROVIDER_CONFIRMATION',
        message: `EPFO/ESIC provider returned unexpected HTTP ${response.status}`,
        circuit: this.getCircuitState(),
      });
    }

    let rawBody: unknown;
    try {
      rawBody = await response.json();
    } catch {
      this.recordTransportFailure(this.nowMs());
      return Object.freeze({
        ok: false,
        httpStatus: 502,
        code: 'PROVIDER_INVALID_RESPONSE',
        status: 'PENDING_PROVIDER_CONFIRMATION',
        message: 'EPFO/ESIC provider returned invalid JSON payload',
        circuit: this.getCircuitState(),
      });
    }

    if (!rawBody || typeof rawBody !== 'object') {
      this.recordTransportFailure(this.nowMs());
      return Object.freeze({
        ok: false,
        httpStatus: 502,
        code: 'PROVIDER_INVALID_RESPONSE',
        status: 'PENDING_PROVIDER_CONFIRMATION',
        message: 'EPFO/ESIC provider response must be a JSON object',
        circuit: this.getCircuitState(),
      });
    }

    // Provider responded cleanly with HTTP 200 JSON -> close circuit
    this.recordTransportSuccess();

    // Never allow raw PII from provider payloads into memory outputs or logs
    if (scanObjectForRawPii(rawBody)) {
      return Object.freeze({
        ok: false,
        httpStatus: 502,
        code: 'UNMASKED_PII_REJECTED',
        status: 'REJECTED',
        message: 'Provider response contained unmasked PII or raw 12-digit identifier; rejected fail-closed',
        circuit: this.getCircuitState(),
      });
    }

    const body = rawBody as Record<string, unknown>;
    const providerReceiptRef =
      typeof body.providerReceiptRef === 'string' && body.providerReceiptRef.trim().length > 0
        ? body.providerReceiptRef.trim()
        : '';
    if (!providerReceiptRef) {
      return Object.freeze({
        ok: false,
        httpStatus: 502,
        code: 'PROVIDER_INVALID_RESPONSE',
        status: 'PENDING_PROVIDER_CONFIRMATION',
        message: 'Provider response missing providerReceiptRef',
        circuit: this.getCircuitState(),
      });
    }

    const rawPf = body.pfChallan as Record<string, unknown> | undefined;
    if (!rawPf || typeof rawPf !== 'object') {
      return Object.freeze({
        ok: false,
        httpStatus: 502,
        code: 'PROVIDER_INVALID_RESPONSE',
        status: 'REJECTED',
        message: 'Provider response missing pfChallan record',
        circuit: this.getCircuitState(),
      });
    }

    const pfRemittedRes = parseUnsignedPaise(rawPf.remittedPaise, 'pfChallan.remittedPaise');
    if (!pfRemittedRes.ok) {
      return Object.freeze({
        ok: false,
        httpStatus: 502,
        code: 'INVALID_BIGINT_AMOUNT',
        status: 'REJECTED',
        message: pfRemittedRes.message,
        circuit: this.getCircuitState(),
      });
    }

    const returnedTrrn =
      typeof rawPf.trrn === 'string' ? rawPf.trrn.trim().toUpperCase() : '';
    if (returnedTrrn !== trrn) {
      return Object.freeze({
        ok: false,
        httpStatus: 422,
        code: 'INVALID_TRRN',
        status: 'REJECTED',
        message: 'Provider returned mismatched EPFO TRRN reference',
        circuit: this.getCircuitState(),
      });
    }

    const pfChallan: EpfoTrrnChallanRecord = {
      trrn: returnedTrrn,
      wagePeriod: typeof rawPf.wagePeriod === 'string' ? rawPf.wagePeriod : '',
      paymentStatus: typeof rawPf.paymentStatus === 'string' ? rawPf.paymentStatus : 'PENDING',
      expectedRemittancePaise: expectedPfRes.value,
      remittedPaise: pfRemittedRes.value,
      paidAtIso: typeof rawPf.paidAtIso === 'string' ? rawPf.paidAtIso : undefined,
    };

    let esicChallan: EsicChallanRecord | undefined;
    if (requireEsic) {
      const rawEsic = body.esicChallan as Record<string, unknown> | undefined;
      if (!rawEsic || typeof rawEsic !== 'object') {
        return Object.freeze({
          ok: false,
          httpStatus: 422,
          code: 'UNPAID_CHALLAN',
          status: 'REJECTED',
          message: 'Provider response missing required esicChallan record',
          circuit: this.getCircuitState(),
        });
      }
      const esicRemRes = parseUnsignedPaise(rawEsic.remittedPaise, 'esicChallan.remittedPaise');
      if (!esicRemRes.ok) {
        return Object.freeze({
          ok: false,
          httpStatus: 502,
          code: 'INVALID_BIGINT_AMOUNT',
          status: 'REJECTED',
          message: esicRemRes.message,
          circuit: this.getCircuitState(),
        });
      }
      const returnedEsicNo =
        typeof rawEsic.challanNo === 'string' ? rawEsic.challanNo.trim().toUpperCase() : '';
      if (returnedEsicNo !== expectedEsicChallanNo) {
        return Object.freeze({
          ok: false,
          httpStatus: 422,
          code: 'INVALID_TRRN',
          status: 'REJECTED',
          message: 'Provider returned mismatched ESIC challan number',
          circuit: this.getCircuitState(),
        });
      }
      esicChallan = {
        challanNo: returnedEsicNo,
        wagePeriod: typeof rawEsic.wagePeriod === 'string' ? rawEsic.wagePeriod : '',
        paymentStatus: typeof rawEsic.paymentStatus === 'string' ? rawEsic.paymentStatus : 'PENDING',
        expectedRemittancePaise: expectedEsicAmount,
        remittedPaise: esicRemRes.value,
        paidAtIso: typeof rawEsic.paidAtIso === 'string' ? rawEsic.paidAtIso : undefined,
      };
    }

    if (!Array.isArray(body.coveredWorkers)) {
      return Object.freeze({
        ok: false,
        httpStatus: 502,
        code: 'PROVIDER_INVALID_RESPONSE',
        status: 'REJECTED',
        message: 'Provider response missing coveredWorkers array',
        circuit: this.getCircuitState(),
      });
    }

    const coveredWorkers: ChallanCoveredWorkerEntry[] = [];
    for (const rawWorker of body.coveredWorkers) {
      if (!rawWorker || typeof rawWorker !== 'object') {
        return Object.freeze({
          ok: false,
          httpStatus: 502,
          code: 'PROVIDER_INVALID_RESPONSE',
          status: 'REJECTED',
          message: 'Provider coveredWorkers entry must be an object',
          circuit: this.getCircuitState(),
        });
      }
      const w = rawWorker as Record<string, unknown>;
      const pfAmtRes = parseUnsignedPaise(w.pfContributedPaise, 'coveredWorker.pfContributedPaise');
      if (!pfAmtRes.ok) {
        return Object.freeze({
          ok: false,
          httpStatus: 502,
          code: 'INVALID_BIGINT_AMOUNT',
          status: 'REJECTED',
          message: pfAmtRes.message,
          circuit: this.getCircuitState(),
        });
      }
      const esicAmtRes = parseUnsignedPaise(
        w.esicContributedPaise ?? '0',
        'coveredWorker.esicContributedPaise'
      );
      if (!esicAmtRes.ok) {
        return Object.freeze({
          ok: false,
          httpStatus: 502,
          code: 'INVALID_BIGINT_AMOUNT',
          status: 'REJECTED',
          message: esicAmtRes.message,
          circuit: this.getCircuitState(),
        });
      }
      coveredWorkers.push({
        workerId: typeof w.workerId === 'string' ? w.workerId : '',
        uanMasked: typeof w.uanMasked === 'string' ? w.uanMasked : '',
        esicMasked: typeof w.esicMasked === 'string' ? w.esicMasked : undefined,
        pfContributedPaise: pfAmtRes.value,
        esicContributedPaise: esicAmtRes.value,
        active: w.active === true,
      });
    }

    const gateRes = evaluateStatutoryComplianceGate({
      tenantId,
      agencyId,
      bookingId,
      expectedWagePeriod: periodRes.value,
      workerFeePaise: COMPLIANCE_WORKER_FEE_PAISE,
      pfChallan,
      esicChallan,
      requireEsic,
      deployedWorkers: normalizedDeployed,
      coveredWorkers,
    });

    if (!gateRes.ok) {
      return Object.freeze({
        ok: false,
        httpStatus: 422,
        code: gateRes.code,
        status: 'REJECTED',
        message: gateRes.message,
        circuit: this.getCircuitState(),
      });
    }

    const baseSuccess: DigestableStatutoryEvaluation = {
      status: 'CHALLAN_CLEARED',
      providerReceiptRef,
      tenantId: gateRes.value.tenantId,
      agencyId: gateRes.value.agencyId,
      bookingId: gateRes.value.bookingId,
      wagePeriod: gateRes.value.wagePeriod,
      trrn: gateRes.value.trrn,
      esicChallanNo: gateRes.value.esicChallanNo,
      pfRemittedPaise: gateRes.value.pfRemittedPaise,
      esicRemittedPaise: gateRes.value.esicRemittedPaise,
      deployedCount: gateRes.value.deployedCount,
      verifiedCoveredCount: gateRes.value.verifiedCoveredCount,
      verifiedWorkers: gateRes.value.verifiedWorkers,
      workerFeePaise: COMPLIANCE_WORKER_FEE_PAISE,
    };

    const verificationDigest = computeStatutoryVerificationDigest(baseSuccess);

    return Object.freeze({
      ok: true,
      httpStatus: 200,
      ...baseSuccess,
      pfRemittedInr: formatPaiseToInrBigInt(gateRes.value.pfRemittedPaise),
      esicRemittedInr: formatPaiseToInrBigInt(gateRes.value.esicRemittedPaise),
      verificationDigest,
      circuit: this.getCircuitState(),
    });
  }
}

export function createEpfoEsicProviderAdapter(
  config: EpfoEsicAdapterConfig = {}
): EpfoEsicProviderAdapter {
  return new HttpEpfoEsicProviderAdapter(config);
}
