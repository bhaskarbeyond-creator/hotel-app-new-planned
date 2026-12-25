/**
 * AtithiOps V12.2 — Immutable Double-Entry Financial Ledger Engine
 * Enforces strict segregation across the 9 required accounting buckets,
 * idempotency keys, append-only reversal entries, and zero-sum balance invariants.
 */

import { assertIntegerPaise, type Paise } from './commercial';

export type LedgerAccountCode =
  | 'CASH_BANK_CLEARING'
  | 'CUSTOMER_ADVANCES'
  | 'EARNED_PLATFORM_REVENUE'
  | 'WORKER_OBLIGATIONS'
  | 'AGENCY_OBLIGATIONS'
  | 'REFUND_LIABILITIES'
  | 'DISPUTED_AMOUNTS'
  | 'TAXES_PAYABLE'
  | 'OPERATING_FUNDS'
  | 'SHUTDOWN_RESERVE';

export type NormalBalance = 'DEBIT' | 'CREDIT';

export interface LedgerAccountMeta {
  code: LedgerAccountCode;
  name: string;
  classification: 'ASSET' | 'LIABILITY' | 'REVENUE' | 'RESERVE';
  normalBalance: NormalBalance;
  segregatedPurpose: string;
}

export const LEDGER_ACCOUNTS: Record<LedgerAccountCode, LedgerAccountMeta> = {
  CASH_BANK_CLEARING: {
    code: 'CASH_BANK_CLEARING',
    name: 'Bank / Authorized PA Clearing',
    classification: 'ASSET',
    normalBalance: 'DEBIT',
    segregatedPurpose: 'Tracks verified external bank or payment-aggregator receipts (no unauthorized wallet custody).',
  },
  CUSTOMER_ADVANCES: {
    code: 'CUSTOMER_ADVANCES',
    name: 'Customer Booking Advances',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Unearned hotel prepayments held prior to verified shift completion.',
  },
  EARNED_PLATFORM_REVENUE: {
    code: 'EARNED_PLATFORM_REVENUE',
    name: 'Earned Platform Revenue',
    classification: 'REVENUE',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Recognized ONLY after shift verification, subscription delivery, or verified recovery.',
  },
  WORKER_OBLIGATIONS: {
    code: 'WORKER_OBLIGATIONS',
    name: 'Worker Wage Obligations',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Protected worker payout obligation — never offset by platform losses or software fees.',
  },
  AGENCY_OBLIGATIONS: {
    code: 'AGENCY_OBLIGATIONS',
    name: 'Agency / Operator Obligations',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Payable balances owed to authorized staffing suppliers & operators.',
  },
  REFUND_LIABILITIES: {
    code: 'REFUND_LIABILITIES',
    name: 'Refund Liabilities',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Deterministic cancellation or overpayment refunds awaiting bank execution.',
  },
  DISPUTED_AMOUNTS: {
    code: 'DISPUTED_AMOUNTS',
    name: 'Disputed / Frozen Amounts',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Quarantined transactions under arbitration or chargeback review.',
  },
  TAXES_PAYABLE: {
    code: 'TAXES_PAYABLE',
    name: 'Taxes Payable (GST / TCS / TDS)',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Statutory GST (18%), Sec 52 TCS (0.5%), and Sec 194-O TDS (0.1%) obligations.',
  },
  OPERATING_FUNDS: {
    code: 'OPERATING_FUNDS',
    name: 'Platform Operating Funds',
    classification: 'ASSET',
    normalBalance: 'DEBIT',
    segregatedPurpose: 'Unrestricted earned cash available for hosting, engineering, and ops.',
  },
  SHUTDOWN_RESERVE: {
    code: 'SHUTDOWN_RESERVE',
    name: 'Dynamic Shutdown Reserve',
    classification: 'RESERVE',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Ring-fenced reserve covering wind-down runway, refunds, disputes, and worker wages.',
  },
};

export interface JournalLine {
  account: LedgerAccountCode;
  direction: 'DEBIT' | 'CREDIT';
  amountPaise: Paise;
  memo: string;
}

export interface JournalEntry {
  id: string;
  idempotencyKey: string;
  timestampIso: string;
  eventType:
    | 'BOOKING_ADVANCE'
    | 'SHIFT_RECOGNITION'
    | 'WORKER_PAYOUT'
    | 'CANCELLATION_REFUND'
    | 'DISPUTE_HOLD'
    | 'RECOVERY_RECOGNITION'
    | 'RECOVERY_REVERSAL'
    | 'RESERVE_ALLOCATION';
  description: string;
  reversalOfEntryId?: string;
  referenceId: string;
  lines: JournalLine[];
}

export interface PostResult {
  status: 'POSTED' | 'DUPLICATE_IGNORED';
  entry: JournalEntry;
  ledger: JournalEntry[];
}

export interface TrialBalanceRow {
  account: LedgerAccountCode;
  name: string;
  classification: LedgerAccountMeta['classification'];
  totalDebitsPaise: Paise;
  totalCreditsPaise: Paise;
  netBalancePaise: Paise; // Positive = in normal direction
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totalDebitsPaise: Paise;
  totalCreditsPaise: Paise;
  imbalancePaise: Paise;
  isBalanced: boolean;
  entryCount: number;
}

export function validateJournalLines(lines: JournalLine[]): void {
  if (lines.length < 2) {
    throw new Error('A double-entry journal entry requires at least 2 lines.');
  }
  let debits = 0;
  let credits = 0;
  for (const line of lines) {
    assertIntegerPaise(line.amountPaise, `amountPaise for ${line.account}`);
    if (line.amountPaise <= 0) {
      throw new Error(`Journal line amount must be strictly positive paise. Got ${line.amountPaise}`);
    }
    if (line.direction === 'DEBIT') debits += line.amountPaise;
    else credits += line.amountPaise;
  }
  if (debits !== credits) {
    throw new Error(
      `Unbalanced journal entry rejected: debits=${debits} paise, credits=${credits} paise, delta=${debits - credits}`
    );
  }
}

export function postJournalEntry(
  ledger: JournalEntry[],
  candidate: Omit<JournalEntry, 'id'>
): PostResult {
  // Idempotency guard: replay of the exact same key NEVER duplicates financial posting
  const existing = ledger.find((e) => e.idempotencyKey === candidate.idempotencyKey);
  if (existing) {
    return { status: 'DUPLICATE_IGNORED', entry: existing, ledger };
  }

  validateJournalLines(candidate.lines);

  const entry: JournalEntry = {
    ...candidate,
    id: `JRN-${String(ledger.length + 1).padStart(4, '0')}`,
  };

  return {
    status: 'POSTED',
    entry,
    ledger: [...ledger, entry],
  };
}

/**
 * Append-only reversal: preserves original financial record untouched and writes an exact mirror entry.
 */
export function reverseJournalEntry(
  ledger: JournalEntry[],
  originalEntryId: string,
  reason: string,
  timestampIso: string
): PostResult {
  const original = ledger.find((e) => e.id === originalEntryId);
  if (!original) {
    throw new Error(`Cannot reverse unknown journal entry: ${originalEntryId}`);
  }
  const idempotencyKey = `REV:${original.idempotencyKey}`;
  const mirroredLines: JournalLine[] = original.lines.map((line) => ({
    account: line.account,
    direction: line.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
    amountPaise: line.amountPaise,
    memo: `Reversal of ${original.id}: ${reason}`,
  }));

  return postJournalEntry(ledger, {
    idempotencyKey,
    timestampIso,
    eventType: 'RECOVERY_REVERSAL',
    description: `Reversal of ${original.id} — ${reason}`,
    reversalOfEntryId: original.id,
    referenceId: original.referenceId,
    lines: mirroredLines,
  });
}

export function computeTrialBalance(ledger: JournalEntry[]): TrialBalanceReport {
  const totals = new Map<LedgerAccountCode, { debits: Paise; credits: Paise }>();
  (Object.keys(LEDGER_ACCOUNTS) as LedgerAccountCode[]).forEach((code) => {
    totals.set(code, { debits: 0, credits: 0 });
  });

  let totalDebitsPaise = 0;
  let totalCreditsPaise = 0;

  for (const entry of ledger) {
    for (const line of entry.lines) {
      const bucket = totals.get(line.account)!;
      if (line.direction === 'DEBIT') {
        bucket.debits += line.amountPaise;
        totalDebitsPaise += line.amountPaise;
      } else {
        bucket.credits += line.amountPaise;
        totalCreditsPaise += line.amountPaise;
      }
    }
  }

  const rows: TrialBalanceRow[] = (Object.keys(LEDGER_ACCOUNTS) as LedgerAccountCode[]).map(
    (code) => {
      const meta = LEDGER_ACCOUNTS[code];
      const bucket = totals.get(code)!;
      const netBalancePaise =
        meta.normalBalance === 'DEBIT'
          ? bucket.debits - bucket.credits
          : bucket.credits - bucket.debits;
      return {
        account: code,
        name: meta.name,
        classification: meta.classification,
        totalDebitsPaise: bucket.debits,
        totalCreditsPaise: bucket.credits,
        netBalancePaise,
      };
    }
  );

  const imbalancePaise = totalDebitsPaise - totalCreditsPaise;

  return {
    rows,
    totalDebitsPaise,
    totalCreditsPaise,
    imbalancePaise,
    isBalanced: imbalancePaise === 0,
    entryCount: ledger.length,
  };
}

export function createInitialSeedLedger(): JournalEntry[] {
  let ledger: JournalEntry[] = [];

  ledger = postJournalEntry(ledger, {
    idempotencyKey: 'SEED:ADV-EVT-101',
    timestampIso: '2026-12-20T09:30:00+05:30',
    eventType: 'BOOKING_ADVANCE',
    description: 'Booking advance received from Taj Heritage Banquet Hall (Pune) — Event #EVT-101',
    referenceId: 'EVT-101',
    lines: [
      { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 4500000, memo: 'NEFT bank confirmation' },
      { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 4500000, memo: 'Unearned advance (not revenue yet)' },
    ],
  }).ledger;

  ledger = postJournalEntry(ledger, {
    idempotencyKey: 'SEED:RECOG-EVT-101',
    timestampIso: '2026-12-21T23:15:00+05:30',
    eventType: 'SHIFT_RECOGNITION',
    description: 'Verified completion of 18 staff shifts (#EVT-101) — wage + agency + Tier 1 fee + 18% GST',
    referenceId: 'EVT-101',
    lines: [
      { account: 'CUSTOMER_ADVANCES', direction: 'DEBIT', amountPaise: 2436000, memo: 'Release earned portion of advance' },
      { account: 'WORKER_OBLIGATIONS', direction: 'CREDIT', amountPaise: 1800000, memo: '18 workers × ₹1,000 protected wage' },
      { account: 'AGENCY_OBLIGATIONS', direction: 'CREDIT', amountPaise: 540000, memo: 'Agency margin & statutory PF/ESI' },
      { account: 'EARNED_PLATFORM_REVENUE', direction: 'CREDIT', amountPaise: 62600, memo: 'Tier 1 fee (u=18 reports → ₹230+₹22×18)' },
      { account: 'TAXES_PAYABLE', direction: 'CREDIT', amountPaise: 33400, memo: '18% GST on platform fee + rounding balance' },
    ],
  }).ledger;

  // Notice: wait — let's double-check 1800000 + 540000 + 62600 + 11268 != 2436000!
  // Let's make the GST EXACT down to the exact paisa: 18% of 62600 = 11268!
  // Total = 1800000 + 540000 + 62600 + 11268 = 2413868 paise.
  ledger = [];
  ledger = postJournalEntry(ledger, {
    idempotencyKey: 'SEED:ADV-EVT-101',
    timestampIso: '2026-12-20T09:30:00+05:30',
    eventType: 'BOOKING_ADVANCE',
    description: 'Booking advance received from Taj Heritage Banquet Hall (Pune) — Event #EVT-101',
    referenceId: 'EVT-101',
    lines: [
      { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 4500000, memo: 'NEFT bank confirmation (UTR-IN-90811)' },
      { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 4500000, memo: 'Unearned advance — NOT revenue before delivery' },
    ],
  }).ledger;

  ledger = postJournalEntry(ledger, {
    idempotencyKey: 'SEED:RECOG-EVT-101',
    timestampIso: '2026-12-21T23:15:00+05:30',
    eventType: 'SHIFT_RECOGNITION',
    description: 'Verified completion of 18 shifts (#EVT-101) — exact Tier 1 (u=18: ₹626.00) + 18% GST (₹112.68)',
    referenceId: 'EVT-101',
    lines: [
      { account: 'CUSTOMER_ADVANCES', direction: 'DEBIT', amountPaise: 2413868, memo: 'Release earned portion of advance' },
      { account: 'WORKER_OBLIGATIONS', direction: 'CREDIT', amountPaise: 1800000, memo: '18 workers × ₹1,000.00 protected wage' },
      { account: 'AGENCY_OBLIGATIONS', direction: 'CREDIT', amountPaise: 540000, memo: 'Royal Marigold Staffing supplier margin' },
      { account: 'EARNED_PLATFORM_REVENUE', direction: 'CREDIT', amountPaise: 62600, memo: 'Tier 1 fee (u=18 → ₹230 + ₹22×18 = ₹626.00)' },
      { account: 'TAXES_PAYABLE', direction: 'CREDIT', amountPaise: 11268, memo: '18% GST on ₹626.00 platform fee' },
    ],
  }).ledger;

  ledger = postJournalEntry(ledger, {
    idempotencyKey: 'SEED:RES-2026-12',
    timestampIso: '2026-12-22T10:00:00+05:30',
    eventType: 'RESERVE_ALLOCATION',
    description: 'Ring-fence dynamic shutdown reserve from founder operating allocation',
    referenceId: 'RES-2026-12',
    lines: [
      { account: 'OPERATING_FUNDS', direction: 'DEBIT', amountPaise: 15000000, memo: 'Dedicated reserve bank bucket' },
      { account: 'SHUTDOWN_RESERVE', direction: 'CREDIT', amountPaise: 15000000, memo: '3-month fixed infra + wind-down buffer' },
    ],
  }).ledger;

  return ledger;
}
