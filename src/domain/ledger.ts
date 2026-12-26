/**
 * AtithiOps V14.2 — Hardened Immutable Double-Entry Financial Ledger Engine
 * Fixes V12.2, V12.2.1, V13.0, V14.0 & V14.1 defects:
 * 1. Removed dead unbalanced seed entry overwrite (V12.2).
 * 2. True FIPS 180-4 SHA-256 (64 lowercase hex chars) bound to Idempotency-Key — matches PostgreSQL CHECK regex.
 * 3. Canonical sorted lines including memo + timestampIso + description (D-05) so line reordering stays
 *    invariant while mutated GST period dates, descriptions, or memos return 409 CONFLICT_PAYLOAD_MISMATCH.
 * 4. Canonical 9-event taxonomy LEDGER_EVENT_TYPES identical 1:1 with PostgreSQL CHECK constraint (D-04).
 * 5. Validates reversalOfEntryId existence AND blocks duplicate reversals even under different idempotency keys.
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
    segregatedPurpose: 'Verified external bank or authorized PA receipts (no unauthorized wallet custody).',
  },
  CUSTOMER_ADVANCES: {
    code: 'CUSTOMER_ADVANCES',
    name: 'Customer Booking Advances',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Unearned hotel prepayments held strictly prior to independently accepted delivery.',
  },
  EARNED_PLATFORM_REVENUE: {
    code: 'EARNED_PLATFORM_REVENUE',
    name: 'Earned Platform Revenue',
    classification: 'REVENUE',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Recognized ONLY after independent hotel approval of a signed report or active SaaS cycle.',
  },
  WORKER_OBLIGATIONS: {
    code: 'WORKER_OBLIGATIONS',
    name: 'Worker Wage Obligations',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Agency-tracked protected wage obligation — never offset by platform fees or losses.',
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
    segregatedPurpose: 'Contractual cancellation or overpayment refunds awaiting bank execution.',
  },
  DISPUTED_AMOUNTS: {
    code: 'DISPUTED_AMOUNTS',
    name: 'Disputed / Frozen Amounts',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Quarantined entries under review, chargeback, or clawback arbitration.',
  },
  TAXES_PAYABLE: {
    code: 'TAXES_PAYABLE',
    name: 'Taxes Payable (GST / TCS / TDS)',
    classification: 'LIABILITY',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Statutory GST (18%) and conditional withholding obligations (pending CA confirmation).',
  },
  OPERATING_FUNDS: {
    code: 'OPERATING_FUNDS',
    name: 'Platform Operating Funds',
    classification: 'ASSET',
    normalBalance: 'DEBIT',
    segregatedPurpose: 'Unrestricted earned cash available for hosting, engineering, and operations.',
  },
  SHUTDOWN_RESERVE: {
    code: 'SHUTDOWN_RESERVE',
    name: 'Dynamic Shutdown Reserve',
    classification: 'RESERVE',
    normalBalance: 'CREDIT',
    segregatedPurpose: 'Ring-fenced cash covering wind-down runway, refunds, disputes, and outage remedies.',
  },
};

export interface JournalLine {
  account: LedgerAccountCode;
  direction: 'DEBIT' | 'CREDIT';
  amountPaise: Paise;
  memo: string;
}

/**
 * Canonical 9-event ledger taxonomy (D-04) — MUST match PostgreSQL
 * `atithi_v14.journal_entries.event_type` CHECK constraint 1:1.
 * Legacy short aliases mapped: EARN -> SHIFT_RECOGNITION, REFUND -> CANCELLATION_REFUND, REVERSAL -> RECOVERY_REVERSAL.
 */
export const LEDGER_EVENT_TYPES = [
  'SAAS_SUBSCRIPTION',
  'BOOKING_ADVANCE',
  'SHIFT_RECOGNITION',
  'WORKER_PAYOUT',
  'CANCELLATION_REFUND',
  'DISPUTE_HOLD',
  'RECOVERY_RECOGNITION',
  'RECOVERY_REVERSAL',
  'RESERVE_ALLOCATION',
] as const;

export type LedgerEventType = (typeof LEDGER_EVENT_TYPES)[number];

export interface JournalEntry {
  id: string;
  idempotencyKey: string;
  payloadFingerprint: string;
  timestampIso: string;
  eventType: LedgerEventType;
  description: string;
  reversalOfEntryId?: string;
  referenceId: string;
  lines: JournalLine[];
}

export interface PostResult {
  status: 'POSTED' | 'DUPLICATE_IGNORED' | 'CONFLICT_PAYLOAD_MISMATCH' | 'CONFLICT_ALREADY_REVERSED';
  entry: JournalEntry;
  ledger: JournalEntry[];
  error?: string;
}

export interface TrialBalanceRow {
  account: LedgerAccountCode;
  name: string;
  classification: LedgerAccountMeta['classification'];
  totalDebitsPaise: Paise;
  totalCreditsPaise: Paise;
  netBalancePaise: Paise;
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totalDebitsPaise: Paise;
  totalCreditsPaise: Paise;
  imbalancePaise: Paise;
  isBalanced: boolean;
  entryCount: number;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Pure synchronous FIPS 180-4 SHA-256 (UTF-8 safe, works identically in browser & Node.js) */
export function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const ror = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Deterministic canonical SHA-256 fingerprint (64 hex chars, line-order invariant).
 * D-05: Binds timestampIso, description, and per-line memo so replaying the same
 * idempotency key with a shifted GST period date, altered description, or modified memo
 * returns 409 CONFLICT_PAYLOAD_MISMATCH instead of silently returning DUPLICATE_IGNORED.
 */
export function computePayloadFingerprint(input: {
  eventType: LedgerEventType;
  referenceId: string;
  timestampIso: string;
  description: string;
  reversalOfEntryId?: string;
  lines: JournalLine[];
}): string {
  const canonicalLines = input.lines
    .map((l) => [l.account, l.direction, l.amountPaise, l.memo] as const)
    .sort((a, b) => {
      if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
      if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
      if (a[2] !== b[2]) return a[2] - b[2];
      return a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0;
    });
  const canonical = JSON.stringify({
    eventType: input.eventType,
    referenceId: input.referenceId,
    timestampIso: input.timestampIso,
    description: input.description,
    reversalOfEntryId: input.reversalOfEntryId ?? null,
    lines: canonicalLines,
  });
  return sha256HexSync(canonical);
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
  candidate: Omit<JournalEntry, 'id' | 'payloadFingerprint'> & { payloadFingerprint?: string }
): PostResult {
  // V14.2 FIX: ALWAYS recompute canonical SHA-256 from the actual payload (including timestampIso, description, memo);
  // NEVER trust caller-supplied payloadFingerprint to override server verification.
  const computedFingerprint = computePayloadFingerprint({
    eventType: candidate.eventType,
    referenceId: candidate.referenceId,
    timestampIso: candidate.timestampIso,
    description: candidate.description,
    reversalOfEntryId: candidate.reversalOfEntryId,
    lines: candidate.lines,
  });

  if (candidate.payloadFingerprint !== undefined) {
    const supplied = candidate.payloadFingerprint.trim();
    if (!/^[a-f0-9]{64}$/.test(supplied) || supplied !== computedFingerprint) {
      const dummyEntry: JournalEntry = {
        ...candidate,
        payloadFingerprint: computedFingerprint,
        id: 'REJECTED-FINGERPRINT',
      };
      return {
        status: 'CONFLICT_PAYLOAD_MISMATCH',
        entry: dummyEntry,
        ledger,
        error: `HTTP 409 Conflict: caller-supplied payloadFingerprint does not match server-recomputed canonical SHA-256 (${supplied.slice(0, 12)}… vs ${computedFingerprint.slice(0, 12)}…).`,
      };
    }
  }

  const fingerprint = computedFingerprint;

  // V14.1 Idempotency + Canonical SHA-256 Payload Binding Guard (HTTP 409 on mutated replay)
  const existing = ledger.find((e) => e.idempotencyKey === candidate.idempotencyKey);
  if (existing) {
    if (existing.payloadFingerprint !== fingerprint) {
      return {
        status: 'CONFLICT_PAYLOAD_MISMATCH',
        entry: existing,
        ledger,
        error: `HTTP 409 Conflict: idempotency key '${candidate.idempotencyKey}' was previously committed with a different SHA-256 payload fingerprint (${existing.payloadFingerprint.slice(0, 12)}… vs ${fingerprint.slice(0, 12)}…).`,
      };
    }
    return { status: 'DUPLICATE_IGNORED', entry: existing, ledger };
  }

  // V14.0 Reversal Integrity Guard: target must exist AND cannot be reversed twice under any key
  if (candidate.eventType === 'RECOVERY_REVERSAL') {
    if (!candidate.reversalOfEntryId) {
      throw new Error('RECOVERY_REVERSAL requires a valid reversalOfEntryId.');
    }
    const targetExists = ledger.some((e) => e.id === candidate.reversalOfEntryId);
    if (!targetExists) {
      throw new Error(`Cannot reverse unknown journal entry: ${candidate.reversalOfEntryId}`);
    }
    const alreadyReversed = ledger.find(
      (e) => e.eventType === 'RECOVERY_REVERSAL' && e.reversalOfEntryId === candidate.reversalOfEntryId
    );
    if (alreadyReversed) {
      return {
        status: 'CONFLICT_ALREADY_REVERSED',
        entry: alreadyReversed,
        ledger,
        error: `HTTP 409 Conflict: entry ${candidate.reversalOfEntryId} was already reversed by ${alreadyReversed.id}.`,
      };
    }
  } else if (candidate.reversalOfEntryId) {
    const targetExists = ledger.some((e) => e.id === candidate.reversalOfEntryId);
    if (!targetExists) {
      throw new Error(`reversalOfEntryId references unknown entry: ${candidate.reversalOfEntryId}`);
    }
  }

  validateJournalLines(candidate.lines);

  const entry: JournalEntry = {
    ...candidate,
    payloadFingerprint: fingerprint,
    id: `JRN-${String(ledger.length + 1).padStart(4, '0')}`,
  };

  return {
    status: 'POSTED',
    entry,
    ledger: [...ledger, entry],
  };
}

/**
 * Append-only reversal: preserves original record untouched and appends exact mirror entry.
 * Works cleanly even after EARN recognition and blocks double-reversal across all keys.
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
  const existingRev = ledger.find(
    (e) => e.eventType === 'RECOVERY_REVERSAL' && e.reversalOfEntryId === originalEntryId
  );
  if (existingRev) {
    return {
      status: 'DUPLICATE_IGNORED',
      entry: existingRev,
      ledger,
      error: `${originalEntryId} was already reversed by ${existingRev.id}.`,
    };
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
    description: `Immutable reversal of ${original.id} — ${reason}`,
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

  const imbalancePaise = totalDebitsPaise - totalCreditsPaise;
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
    idempotencyKey: 'SEED:SAAS-PROP-101-202612',
    timestampIso: '2026-12-01T10:00:00+05:30',
    eventType: 'SAAS_SUBSCRIPTION',
    description: 'V13.0 Hotel-First SaaS Growth subscription (₹6,999.00 + 18% GST ₹1,259.82) — Taj Heritage Pune',
    referenceId: 'PROP-101',
    lines: [
      { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 825882, memo: 'B2B NEFT subscription receipt' },
      { account: 'EARNED_PLATFORM_REVENUE', direction: 'CREDIT', amountPaise: 699900, memo: 'Monthly SaaS reconciliation platform' },
      { account: 'TAXES_PAYABLE', direction: 'CREDIT', amountPaise: 125982, memo: '18% GST (CGST+SGST)' },
    ],
  }).ledger;

  ledger = postJournalEntry(ledger, {
    idempotencyKey: 'SEED:ADV-EVT-101',
    timestampIso: '2026-12-20T09:30:00+05:30',
    eventType: 'BOOKING_ADVANCE',
    description: 'Simulated own-service advance (Taj Heritage Banquet Hall #EVT-101) — unearned liability',
    referenceId: 'EVT-101',
    lines: [
      { account: 'CASH_BANK_CLEARING', direction: 'DEBIT', amountPaise: 10000, memo: 'Mock advance receipt (₹100.00)' },
      { account: 'CUSTOMER_ADVANCES', direction: 'CREDIT', amountPaise: 10000, memo: 'Held unearned prior to acceptance' },
    ],
  }).ledger;

  ledger = postJournalEntry(ledger, {
    idempotencyKey: 'SEED:REF-EVT-101-PART',
    timestampIso: '2026-12-21T12:00:00+05:30',
    eventType: 'CANCELLATION_REFUND',
    description: 'Partial refund against #EVT-101 advance (₹40.00 refunded, ₹60.00 unearned remains)',
    referenceId: 'EVT-101',
    lines: [
      { account: 'CUSTOMER_ADVANCES', direction: 'DEBIT', amountPaise: 4000, memo: 'Reduce unearned liability' },
      { account: 'REFUND_LIABILITIES', direction: 'CREDIT', amountPaise: 4000, memo: 'Pending refund execution' },
    ],
  }).ledger;

  ledger = postJournalEntry(ledger, {
    idempotencyKey: 'SEED:RES-2026-12',
    timestampIso: '2026-12-22T10:00:00+05:30',
    eventType: 'RESERVE_ALLOCATION',
    description: 'Ring-fence dynamic shutdown reserve (zero commingling with operating funds)',
    referenceId: 'RES-2026-12',
    lines: [
      { account: 'OPERATING_FUNDS', direction: 'DEBIT', amountPaise: 15000000, memo: 'Dedicated reserve bank account' },
      { account: 'SHUTDOWN_RESERVE', direction: 'CREDIT', amountPaise: 15000000, memo: 'Wind-down runway + dispute buffer' },
    ],
  }).ledger;

  return ledger;
}
