/**
 * AtithiOps V4 — GM25 Append-Only SHA-256 Event Ledger & BigInt Paise Conservation Contract
 * (Pure TypeScript · Zero Float Money Math · Tamper-Evident SHA-256 Hash Chain)
 *
 * Security & Accounting Invariants:
 *   1. Links operational lifecycle stages cleanly:
 *      `dispatch` -> `attendance` -> `standby` -> `muster` -> `invoice` -> `settlement`.
 *   2. Monotonic `seq` (`1, 2, 3, ...`) paired with SHA-256 `prevHash` -> `entryHash` linkage
 *      detects any deleted, inserted, reordered, or payload-modified ledger entry.
 *   3. Strictly enforces BigInt paise conservation across every financial event (`workerFeePaise === 0n`,
 *      `grossTaxablePaise === workerWagePaise + agencyCommissionPaise + platformFeePaise`,
 *      `grossWithGstPaise === grossTaxablePaise + gstPaise`,
 *      `netPayablePaise === grossWithGstPaise - tdsPaise`).
 */

import crypto from 'node:crypto';

export const GENESIS_LEDGER_PREV_HASH = '0'.repeat(64);
export const LEDGER_WORKER_FEE_PAISE_INVARIANT = 0n;

export const GM25_LEDGER_STAGES = [
  'dispatch',
  'attendance',
  'standby',
  'muster',
  'invoice',
  'settlement',
] as const;

export type Gm25LedgerStage = (typeof GM25_LEDGER_STAGES)[number];

export interface LedgerPaiseBreakdown {
  workerWagePaise: bigint;
  agencyCommissionPaise: bigint;
  platformFeePaise: bigint;
  workerFeePaise: bigint;
  grossTaxablePaise: bigint;
  gstPaise: bigint;
  grossWithGstPaise: bigint;
  tdsPaise: bigint;
  netPayablePaise: bigint;
}

export interface Gm25LedgerEventInput {
  eventId: string;
  bookingId: string;
  stage: Gm25LedgerStage;
  occurredAtIso: string;
  actorId: string;
  metadata: Record<string, string | number | boolean | null>;
  financials: LedgerPaiseBreakdown;
}

export interface Gm25LedgerEntry {
  readonly seq: number;
  readonly eventId: string;
  readonly bookingId: string;
  readonly stage: Gm25LedgerStage;
  readonly occurredAtIso: string;
  readonly actorId: string;
  readonly metadata: Readonly<Record<string, string | number | boolean | null>>;
  readonly financials: Readonly<LedgerPaiseBreakdown>;
  readonly payloadHash: string;
  readonly prevHash: string;
  readonly entryHash: string;
}

export type LedgerVerificationResult =
  | {
      ok: true;
      length: number;
      headSeq: number;
      headHash: string;
      stageTrace: Gm25LedgerStage[];
      totals: {
        workerWagePaise: bigint;
        agencyCommissionPaise: bigint;
        platformFeePaise: bigint;
        grossTaxablePaise: bigint;
        gstPaise: bigint;
        tdsPaise: bigint;
        netPayablePaise: bigint;
      };
    }
  | {
      ok: false;
      code:
        | 'EMPTY_LEDGER'
        | 'SEQUENCE_DISCONTINUITY'
        | 'BROKEN_PREV_HASH'
        | 'PAYLOAD_TAMPERED'
        | 'ENTRY_HASH_TAMPERED'
        | 'PAISE_CONSERVATION_VIOLATION'
        | 'NON_ZERO_WORKER_FEE'
        | 'INVALID_STAGE';
      index: number;
      message: string;
    };

const SAFE_ID_RE = /^[A-Za-z0-9_.:-]{3,80}$/;

function assertNonNegBigInt(val: unknown, name: string): bigint {
  if (typeof val !== 'bigint' || val < 0n) {
    throw new RangeError(`${name} must be a non-negative bigint paise amount.`);
  }
  return val;
}

/**
 * Validates exact integer BigInt paise conservation without floating-point arithmetic.
 */
export function verifyPaiseConservation(
  financials: LedgerPaiseBreakdown
): { ok: true } | { ok: false; code: 'NON_ZERO_WORKER_FEE' | 'PAISE_CONSERVATION_VIOLATION'; message: string } {
  try {
    const workerWagePaise = assertNonNegBigInt(financials.workerWagePaise, 'workerWagePaise');
    const agencyCommissionPaise = assertNonNegBigInt(financials.agencyCommissionPaise, 'agencyCommissionPaise');
    const platformFeePaise = assertNonNegBigInt(financials.platformFeePaise, 'platformFeePaise');
    const workerFeePaise = assertNonNegBigInt(financials.workerFeePaise, 'workerFeePaise');
    const grossTaxablePaise = assertNonNegBigInt(financials.grossTaxablePaise, 'grossTaxablePaise');
    const gstPaise = assertNonNegBigInt(financials.gstPaise, 'gstPaise');
    const grossWithGstPaise = assertNonNegBigInt(financials.grossWithGstPaise, 'grossWithGstPaise');
    const tdsPaise = assertNonNegBigInt(financials.tdsPaise, 'tdsPaise');
    const netPayablePaise = assertNonNegBigInt(financials.netPayablePaise, 'netPayablePaise');

    if (workerFeePaise !== LEDGER_WORKER_FEE_PAISE_INVARIANT) {
      return {
        ok: false,
        code: 'NON_ZERO_WORKER_FEE',
        message: `₹0 worker fee invariant violated: workerFeePaise=${workerFeePaise.toString(10)}.`,
      };
    }

    const expectedGrossTaxable = workerWagePaise + agencyCommissionPaise + platformFeePaise;
    if (grossTaxablePaise !== expectedGrossTaxable) {
      return {
        ok: false,
        code: 'PAISE_CONSERVATION_VIOLATION',
        message: `Taxable gross mismatch: ${grossTaxablePaise.toString(10)} !== component sum ${expectedGrossTaxable.toString(10)}.`,
      };
    }

    const expectedGrossWithGst = grossTaxablePaise + gstPaise;
    if (grossWithGstPaise !== expectedGrossWithGst) {
      return {
        ok: false,
        code: 'PAISE_CONSERVATION_VIOLATION',
        message: `Gross-with-GST mismatch: ${grossWithGstPaise.toString(10)} !== ${expectedGrossWithGst.toString(10)}.`,
      };
    }

    if (tdsPaise > grossTaxablePaise) {
      return {
        ok: false,
        code: 'PAISE_CONSERVATION_VIOLATION',
        message: 'TDS deduction cannot exceed taxable gross amount.',
      };
    }

    const expectedNetPayable = grossWithGstPaise - tdsPaise;
    if (netPayablePaise !== expectedNetPayable) {
      return {
        ok: false,
        code: 'PAISE_CONSERVATION_VIOLATION',
        message: `Net payable conservation violated: ${netPayablePaise.toString(10)} !== ${expectedNetPayable.toString(10)}.`,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      code: 'PAISE_CONSERVATION_VIOLATION',
      message: err instanceof Error ? err.message : 'Invalid bigint paise breakdown.',
    };
  }
}

function serializeCanonicalJson(value: unknown): string {
  if (typeof value === 'bigint') {
    return JSON.stringify(value.toString(10));
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => serializeCanonicalJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${serializeCanonicalJson(v)}`)
    .join(',')}}`;
}

export function computeLedgerPayloadHash(input: {
  eventId: string;
  bookingId: string;
  stage: Gm25LedgerStage;
  occurredAtIso: string;
  actorId: string;
  metadata: Record<string, string | number | boolean | null>;
  financials: LedgerPaiseBreakdown;
}): string {
  const canonicalPayload = serializeCanonicalJson({
    eventId: input.eventId,
    bookingId: input.bookingId,
    stage: input.stage,
    occurredAtIso: input.occurredAtIso,
    actorId: input.actorId,
    metadata: input.metadata,
    financials: {
      workerWagePaise: input.financials.workerWagePaise,
      agencyCommissionPaise: input.financials.agencyCommissionPaise,
      platformFeePaise: input.financials.platformFeePaise,
      workerFeePaise: input.financials.workerFeePaise,
      grossTaxablePaise: input.financials.grossTaxablePaise,
      gstPaise: input.financials.gstPaise,
      grossWithGstPaise: input.financials.grossWithGstPaise,
      tdsPaise: input.financials.tdsPaise,
      netPayablePaise: input.financials.netPayablePaise,
    },
  });
  return crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

export function computeLedgerEntryHash(params: {
  seq: number;
  prevHash: string;
  stage: Gm25LedgerStage;
  eventId: string;
  bookingId: string;
  occurredAtIso: string;
  payloadHash: string;
}): string {
  const preimage = [
    String(params.seq),
    params.prevHash,
    params.stage,
    params.eventId,
    params.bookingId,
    params.occurredAtIso,
    params.payloadHash,
  ].join('|');
  return crypto.createHash('sha256').update(preimage, 'utf8').digest('hex');
}

/**
 * Appends a tamper-evident hash-chained event onto an immutable ledger array.
 * Fails closed on invalid IDs, invalid stages, or BigInt paise conservation violations.
 */
export function appendLedgerEvent(
  chain: readonly Gm25LedgerEntry[],
  input: Gm25LedgerEventInput
): Gm25LedgerEntry[] {
  if (!GM25_LEDGER_STAGES.includes(input.stage)) {
    throw new RangeError(`Unsupported ledger stage '${String(input.stage)}'.`);
  }
  if (!SAFE_ID_RE.test(input.eventId) || !SAFE_ID_RE.test(input.bookingId) || !SAFE_ID_RE.test(input.actorId)) {
    throw new RangeError('eventId, bookingId, and actorId must match safe ledger identifier format.');
  }
  if (Number.isNaN(Date.parse(input.occurredAtIso))) {
    throw new RangeError(`Invalid occurredAtIso '${input.occurredAtIso}'.`);
  }

  const conservation = verifyPaiseConservation(input.financials);
  if (!conservation.ok) {
    throw new RangeError(`${conservation.code}: ${conservation.message}`);
  }

  const prevEntry = chain.length > 0 ? chain[chain.length - 1] : null;
  const seq = prevEntry ? prevEntry.seq + 1 : 1;
  const prevHash = prevEntry ? prevEntry.entryHash : GENESIS_LEDGER_PREV_HASH;

  const frozenMeta: Record<string, string | number | boolean | null> = { ...input.metadata };
  const frozenFinancials: LedgerPaiseBreakdown = { ...input.financials };

  const payloadHash = computeLedgerPayloadHash({
    eventId: input.eventId,
    bookingId: input.bookingId,
    stage: input.stage,
    occurredAtIso: input.occurredAtIso,
    actorId: input.actorId,
    metadata: frozenMeta,
    financials: frozenFinancials,
  });

  const entryHash = computeLedgerEntryHash({
    seq,
    prevHash,
    stage: input.stage,
    eventId: input.eventId,
    bookingId: input.bookingId,
    occurredAtIso: input.occurredAtIso,
    payloadHash,
  });

  const nextEntry: Gm25LedgerEntry = Object.freeze({
    seq,
    eventId: input.eventId,
    bookingId: input.bookingId,
    stage: input.stage,
    occurredAtIso: input.occurredAtIso,
    actorId: input.actorId,
    metadata: Object.freeze(frozenMeta),
    financials: Object.freeze(frozenFinancials),
    payloadHash,
    prevHash,
    entryHash,
  });

  return [...chain, nextEntry];
}

/**
 * Deterministic tamper detector verifying monotonic `seq`, `prevHash` links,
 * recomputed payload SHA-256 hashes, entry hashes, and BigInt paise conservation across every entry.
 */
export function verifyEventLedgerChain(chain: readonly Gm25LedgerEntry[]): LedgerVerificationResult {
  if (chain.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_LEDGER',
      index: 0,
      message: 'Ledger chain is empty.',
    };
  }

  let totalWorkerWage = 0n;
  let totalAgencyCommission = 0n;
  let totalPlatformFee = 0n;
  let totalGrossTaxable = 0n;
  let totalGst = 0n;
  let totalTds = 0n;
  let totalNetPayable = 0n;
  const stageTrace: Gm25LedgerStage[] = [];

  for (let i = 0; i < chain.length; i += 1) {
    const entry = chain[i];
    const expectedSeq = i + 1;
    if (!Number.isInteger(entry.seq) || entry.seq !== expectedSeq) {
      return {
        ok: false,
        code: 'SEQUENCE_DISCONTINUITY',
        index: i,
        message: `Expected monotonic seq ${expectedSeq} at index ${i}, got ${String(entry.seq)}.`,
      };
    }

    if (!GM25_LEDGER_STAGES.includes(entry.stage)) {
      return {
        ok: false,
        code: 'INVALID_STAGE',
        index: i,
        message: `Invalid lifecycle stage '${String(entry.stage)}' at seq ${entry.seq}.`,
      };
    }

    const expectedPrevHash = i === 0 ? GENESIS_LEDGER_PREV_HASH : chain[i - 1].entryHash;
    if (entry.prevHash !== expectedPrevHash) {
      return {
        ok: false,
        code: 'BROKEN_PREV_HASH',
        index: i,
        message: `Broken prevHash chain at seq ${entry.seq}.`,
      };
    }

    const conservation = verifyPaiseConservation(entry.financials);
    if (!conservation.ok) {
      return {
        ok: false,
        code: conservation.code,
        index: i,
        message: `Entry seq ${entry.seq} conservation check failed: ${conservation.message}`,
      };
    }

    const recomputedPayloadHash = computeLedgerPayloadHash({
      eventId: entry.eventId,
      bookingId: entry.bookingId,
      stage: entry.stage,
      occurredAtIso: entry.occurredAtIso,
      actorId: entry.actorId,
      metadata: { ...entry.metadata },
      financials: { ...entry.financials },
    });

    if (recomputedPayloadHash !== entry.payloadHash) {
      return {
        ok: false,
        code: 'PAYLOAD_TAMPERED',
        index: i,
        message: `Payload SHA-256 mismatch at seq ${entry.seq} (tamper detected).`,
      };
    }

    const recomputedEntryHash = computeLedgerEntryHash({
      seq: entry.seq,
      prevHash: entry.prevHash,
      stage: entry.stage,
      eventId: entry.eventId,
      bookingId: entry.bookingId,
      occurredAtIso: entry.occurredAtIso,
      payloadHash: entry.payloadHash,
    });

    if (recomputedEntryHash !== entry.entryHash) {
      return {
        ok: false,
        code: 'ENTRY_HASH_TAMPERED',
        index: i,
        message: `Entry SHA-256 header mismatch at seq ${entry.seq} (tamper detected).`,
      };
    }

    stageTrace.push(entry.stage);
    totalWorkerWage += entry.financials.workerWagePaise;
    totalAgencyCommission += entry.financials.agencyCommissionPaise;
    totalPlatformFee += entry.financials.platformFeePaise;
    totalGrossTaxable += entry.financials.grossTaxablePaise;
    totalGst += entry.financials.gstPaise;
    totalTds += entry.financials.tdsPaise;
    totalNetPayable += entry.financials.netPayablePaise;
  }

  const head = chain[chain.length - 1];
  return {
    ok: true,
    length: chain.length,
    headSeq: head.seq,
    headHash: head.entryHash,
    stageTrace,
    totals: {
      workerWagePaise: totalWorkerWage,
      agencyCommissionPaise: totalAgencyCommission,
      platformFeePaise: totalPlatformFee,
      grossTaxablePaise: totalGrossTaxable,
      gstPaise: totalGst,
      tdsPaise: totalTds,
      netPayablePaise: totalNetPayable,
    },
  };
}
