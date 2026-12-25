/**
 * AtithiOps V12.2 — Payment Provider Abstraction & Safe Mock Implementation
 * Enforces Stage A/B compliance: NO unauthorized wallet/escrow custody,
 * NO live payment calls, idempotent webhook handling, and RBI PA turnover gate checks.
 */

import { assertIntegerPaise, type Paise } from './commercial';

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
    const minTurnoverPaise = 40_00_000 * 100; // ₹40 Lakh GSTR-3B requirement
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

export interface PaymentProviderAdapter {
  readonly code: ProviderCode;
  createAdvanceIntent(referenceId: string, amountPaise: Paise): { intentId: string; status: 'SIMULATED_PENDING' };
  processWebhook(event: WebhookEvent): { accepted: boolean; duplicate: boolean; message: string };
}

export class MockPaymentProvider implements PaymentProviderAdapter {
  readonly code: ProviderCode = 'MOCK_SANDBOX';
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
        message: `Webhook ${event.eventId} already processed — idempotently ignored.`,
      };
    }
    this.seenEvents.add(event.eventId);
    return {
      accepted: true,
      duplicate: false,
      message: `Webhook ${event.eventId} (${event.type}) accepted in sandbox mode.`,
    };
  }
}
