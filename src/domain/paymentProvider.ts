/**
 * AtithiOps V12.2 — Payment Provider Abstraction & Safe Mock Implementation
 * Enforces Stage A/B compliance: NO unauthorized wallet/escrow custody,
 * NO live payment calls, idempotent webhook handling, and RBI PA turnover gate checks.
 */

import { assertIntegerPaise, type Paise } from './commercial';
import { rupeesToPaiseRounded } from './decimalShift';

export type ProviderCode = 'DIRECT_BANK_B2B' | 'RAZORPAY_ROUTE' | 'CASHFREE_EASY_SPLIT' | 'MOCK_SANDBOX';

export interface CancellationPolicyInput {
  advancePaidPaise: Paise;
  hoursBeforeEvent: number;
  shiftAlreadyStarted: boolean;
}

export interface RefundQuote {
  refundablePaise: Paise;
  retainedCancellationFeePaise: Paise;
  tierApplied: string;
}

/**
 * Deterministic cancellation refund schedule (disclosed pre-booking).
 * - >= 48 hours before event: 100% refundable
 * - 24–47 hours before event: 75% refundable (25% standby mobilization fee)
 * - < 24 hours before event (not started): 50% refundable
 * - Shift already started: 0% refundable (worker protection)
 */
export function calculateDeterministicRefund(input: CancellationPolicyInput): RefundQuote {
  assertIntegerPaise(input.advancePaidPaise, 'advancePaidPaise');
  if (!Number.isFinite(input.hoursBeforeEvent) || input.hoursBeforeEvent < 0) {
    throw new RangeError(`hoursBeforeEvent must be a finite non-negative number. Received: ${input.hoursBeforeEvent}`);
  }
  const paid = Math.max(0, input.advancePaidPaise);

  if (input.shiftAlreadyStarted) {
    return {
      refundablePaise: 0,
      retainedCancellationFeePaise: paid,
      tierApplied: 'Shift started — 0% refundable (protects dispatched workers)',
    };
  }
  if (input.hoursBeforeEvent >= 48) {
    return {
      refundablePaise: paid,
      retainedCancellationFeePaise: 0,
      tierApplied: '≥ 48 hours notice — 100% refundable',
    };
  }
  if (input.hoursBeforeEvent >= 24) {
    // V14.0: Floor retained fee so any odd-paisa rounding remainder favors the customer.
    const retained = Math.floor((paid * 25) / 100);
    return {
      refundablePaise: paid - retained,
      retainedCancellationFeePaise: retained,
      tierApplied: '24–47 hours notice — 75% refundable (25% mobilization retained)',
    };
  }
  const retained = Math.floor((paid * 50) / 100);
  return {
    refundablePaise: paid - retained,
    retainedCancellationFeePaise: retained,
    tierApplied: '< 24 hours notice — 50% refundable',
  };
}

export interface ProviderEligibilityCheck {
  allowed: boolean;
  provider: ProviderCode;
  blockers: string[];
  estimatedFeeNote: string;
}

/**
 * Real-world RBI PA & official Indian provider onboarding rules (verified Dec 2026).
 */
export function checkPaymentProviderEligibility(
  provider: ProviderCode,
  annualDomesticTurnoverPaise: Paise
): ProviderEligibilityCheck {
  if (provider === 'DIRECT_BANK_B2B' || provider === 'MOCK_SANDBOX') {
    return {
      allowed: true,
      provider,
      blockers: [],
      estimatedFeeNote: provider === 'MOCK_SANDBOX' ? '₹0 (local simulation)' : '₹0–₹15 per NEFT/RTGS/UPI settlement',
    };
  }

  if (provider === 'RAZORPAY_ROUTE') {
    const minTurnoverPaise = rupeesToPaiseRounded(40_00_000); // ₹40 Lakh GSTR-3B requirement
    const blockers: string[] = [];
    if (annualDomesticTurnoverPaise <= minTurnoverPaise) {
      blockers.push(
        'Requires strictly > ₹40 Lakh annual domestic turnover substantiated by GSTR-3B filings (confirm current FY rules & payer-payee transparency in writing with provider).'
      );
    }
    blockers.push('Requires Linked Account KYC & payer-payee transparency review before live activation.');
    return {
      allowed: annualDomesticTurnoverPaise > minTurnoverPaise,
      provider,
      blockers,
      estimatedFeeNote: '~2.0% PG TDR + transfer/payout fee + 18% GST',
    };
  }

  // CASHFREE_EASY_SPLIT
  return {
    allowed: false,
    provider,
    blockers: [
      'Requires verified vendor KYC (PAN, bank, GSTIN where applicable) and merchant PA approval.',
      '45-day order split window: unsplit funds auto-settle to primary merchant account.',
      'Chargebacks/refunds are withheld from primary merchant balance.',
    ],
    estimatedFeeNote: 'PG TDR + ~0.2% Easy Split add-on per split + 18% GST',
  };
}

export interface WebhookEvent {
  eventId: string;
  referenceId: string;
  amountPaise: Paise;
  type: 'PAYMENT_CAPTURED' | 'PAYMENT_FAILED' | 'REFUND_PROCESSED' | 'CHARGEBACK_OPENED';
}

export interface WebhookVerificationResult {
  verified: boolean;
  reason: string;
  mode: 'HMAC_SHA256_VERIFIED' | 'REJECTED_FAIL_CLOSED';
}

/**
 * Pure synchronous FIPS 198-1 HMAC-SHA256 over UTF-8 bytes (works identically in Node.js & browser).
 * Uses raw SHA-256 block math so server-side handlers and domain tests share exact behavior.
 */
function sha256BytesSync(inputBytes: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const bitLen = inputBytes.length * 8;
  const paddedLen = Math.ceil((inputBytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(inputBytes);
  padded[inputBytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const ror = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => ov.setUint32(idx * 4, val, false));
  return out;
}

export function hmacSha256HexSync(secret: string, message: string): string {
  const enc = new TextEncoder();
  const blockSize = 64;
  let keyBytes: Uint8Array = enc.encode(secret);
  if (keyBytes.length > blockSize) {
    keyBytes = sha256BytesSync(keyBytes);
  }
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(keyBytes);

  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    ipad[i] = paddedKey[i] ^ 0x36;
    opad[i] = paddedKey[i] ^ 0x5c;
  }

  const msgBytes = enc.encode(message);
  const innerInput = new Uint8Array(blockSize + msgBytes.length);
  innerInput.set(ipad);
  innerInput.set(msgBytes, blockSize);
  const innerHash = sha256BytesSync(innerInput);

  const outerInput = new Uint8Array(blockSize + innerHash.length);
  outerInput.set(opad);
  outerInput.set(innerHash, blockSize);
  const digest = sha256BytesSync(outerInput);

  return Array.from(digest)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Constant-time equality comparison for lowercase 64-char hex HMAC signatures. */
export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Production Razorpay webhook signature verifier (X-Razorpay-Signature header).
 * NOTE: Server-side helper ONLY. Pass `process.env.RAZORPAY_WEBHOOK_SECRET` from your backend API route.
 * Live Razorpay API integration & endpoint hosting remain PENDING EXTERNAL GATE in this frontend sandbox.
 *
 * Fails CLOSED when:
 *  - webhook secret is missing/blank (unconfigured)
 *  - raw request body is empty
 *  - signature header is missing or not 64 lowercase hex chars
 *  - constant-time HMAC-SHA256 comparison fails
 */
export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined | null,
  webhookSecret: string | undefined | null
): WebhookVerificationResult {
  const secret = typeof webhookSecret === 'string' ? webhookSecret.trim() : '';
  if (!secret) {
    return {
      verified: false,
      reason: 'RAZORPAY_WEBHOOK_SECRET is not configured — failing closed.',
      mode: 'REJECTED_FAIL_CLOSED',
    };
  }
  if (typeof rawBody !== 'string' || rawBody.length === 0) {
    return {
      verified: false,
      reason: 'Raw webhook body is empty — failing closed.',
      mode: 'REJECTED_FAIL_CLOSED',
    };
  }
  const sig = typeof signatureHeader === 'string' ? signatureHeader.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{64}$/.test(sig)) {
    return {
      verified: false,
      reason: 'Missing or malformed X-Razorpay-Signature header (expected 64 hex chars).',
      mode: 'REJECTED_FAIL_CLOSED',
    };
  }
  const expected = hmacSha256HexSync(secret, rawBody);
  if (!constantTimeEqualHex(expected, sig)) {
    return {
      verified: false,
      reason: 'HMAC-SHA256 signature mismatch — webhook rejected.',
      mode: 'REJECTED_FAIL_CLOSED',
    };
  }
  return {
    verified: true,
    reason: 'HMAC-SHA256 signature verified (constant-time compare).',
    mode: 'HMAC_SHA256_VERIFIED',
  };
}

export interface PaymentProviderAdapter {
  readonly code: ProviderCode;
  readonly isSimulated: boolean;
  readonly liveIntegrationStatus: 'SIMULATED_SANDBOX_ONLY' | 'NOT_WIRED_PENDING_EXTERNAL_GATE';
  createAdvanceIntent(referenceId: string, amountPaise: Paise): { intentId: string; status: 'SIMULATED_PENDING' };
  processWebhook(event: WebhookEvent): { accepted: boolean; duplicate: boolean; simulated: boolean; message: string };
}

/**
 * MOCK_SANDBOX ONLY — strictly for local simulation and unit tests.
 * Does NOT call Razorpay, Cashfree, or any banking rail.
 */
export class MockPaymentProvider implements PaymentProviderAdapter {
  readonly code: ProviderCode = 'MOCK_SANDBOX';
  readonly isSimulated = true;
  readonly liveIntegrationStatus = 'SIMULATED_SANDBOX_ONLY' as const;
  private seenEvents = new Set<string>();

  createAdvanceIntent(referenceId: string, amountPaise: Paise) {
    assertIntegerPaise(amountPaise, 'amountPaise');
    if (amountPaise <= 0) {
      throw new Error('Advance intent amount must be greater than ₹0.');
    }
    return {
      intentId: `SIM-INT-${referenceId}`,
      status: 'SIMULATED_PENDING' as const,
    };
  }

  processWebhook(event: WebhookEvent) {
    assertIntegerPaise(event.amountPaise, 'event.amountPaise');
    if (this.seenEvents.has(event.eventId)) {
      return {
        accepted: false,
        duplicate: true,
        simulated: true,
        message: `[SIMULATED MOCK_SANDBOX] Webhook ${event.eventId} already processed — idempotently ignored.`,
      };
    }
    this.seenEvents.add(event.eventId);
    return {
      accepted: true,
      duplicate: false,
      simulated: true,
      message: `[SIMULATED MOCK_SANDBOX] Webhook ${event.eventId} (${event.type}) accepted locally (NOT live Razorpay).`,
    };
  }
}
