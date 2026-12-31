/**
 * AtithiOps V4 — GM25 GST/TDS Settlement, Direct Bank Payout & Callback Replay HTTP Adapter
 * (Pure TypeScript · Strict Decimal-String BigInt Paise · Zero Worker Fee · Zero Worker Wallet)
 *
 * Non-Negotiable Enforcement:
 *   1. Every monetary amount is deserialized strictly via `parseDecimalBigIntPaise` (zero float casts).
 *   2. Rejects any non-zero `workerFeePaise` on both outbound requests and inbound payloads.
 *   3. Rejects any wallet custody fields (`walletBalance`, `workerWallet`, `walletId`, `WALLET`, etc.).
 *   4. Attaches `X-CSRF-Token`, CSPRNG `Idempotency-Key`, `X-UTR-Reference`, and replay-guard headers
 *      on settlement callback submissions.
 */

import {
  gm25RequestJson,
  parseDecimalBigIntPaise,
  serializeDecimalBigIntPaise,
  type Gm25AdapterRequestContext,
  type Gm25ApiResult,
} from './gm25HttpCore';

const ALLOWED_DBT_RAILS = new Set([
  'BANK_DBT_IMPS',
  'BANK_DBT_NEFT',
  'BANK_DBT_UPI_BANK',
]);

const FORBIDDEN_WALLET_KEY_RE = /wallet|stored_?value|prepaid_?balance/i;

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function asNonEmptyStr(val: unknown): string | null {
  return typeof val === 'string' && val.trim().length > 0 ? val : null;
}

/**
 * Recursively detects any wallet custody keys or `WALLET` rail values anywhere in an API payload.
 */
export function findForbiddenWalletLeak(node: unknown, path = '$'): string | null {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      const hit = findForbiddenWalletLeak(node[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (!isRecord(node)) {
    return null;
  }
  for (const [key, val] of Object.entries(node)) {
    if (FORBIDDEN_WALLET_KEY_RE.test(key)) {
      if (val !== false && val !== null && val !== undefined && val !== 0 && val !== '0') {
        return `${path}.${key}`;
      }
      if (/walletBalance|workerWallet|walletId|walletLedger|storedValue/i.test(key)) {
        return `${path}.${key}`;
      }
    }
    if (key === 'disbursementRail' && typeof val === 'string' && /WALLET/i.test(val)) {
      return `${path}.${key}=${val}`;
    }
    const nested = findForbiddenWalletLeak(val, `${path}.${key}`);
    if (nested) return nested;
  }
  return null;
}

export interface Gm25GstTdsInvoiceSummary {
  invoiceId: string;
  settlementId: string;
  payeeType: 'AGENCY_CONTRACTOR' | 'WORKER_DIRECT_DBT';
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  disbursementRail: 'BANK_DBT_IMPS' | 'BANK_DBT_NEFT' | 'BANK_DBT_UPI_BANK';
  taxableAmountPaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  totalGstPaise: bigint;
  tdsDeductedPaise: bigint;
  netPayablePaise: bigint;
  workerFeePaise: 0n;
  issuedAt: string;
}

export interface Gm25PayoutTrackerItem {
  payoutId: string;
  settlementId: string;
  payeeType: 'AGENCY_CONTRACTOR' | 'WORKER_DIRECT_DBT';
  disbursementRail: 'BANK_DBT_IMPS' | 'BANK_DBT_NEFT' | 'BANK_DBT_UPI_BANK';
  status: 'PENDING_BANK_ACK' | 'DISBURSED' | 'REVERSED' | 'FAILED';
  utrReference: string | null;
  netAmountPaise: bigint;
  workerFeePaise: 0n;
  walletUsed: false;
  updatedAt: string;
}

export interface Gm25CallbackReplayInput {
  providerEventId: string;
  utrReference: string;
  settlementId: string;
  payeeType: 'AGENCY_CONTRACTOR' | 'WORKER_DIRECT_DBT';
  disbursementRail: 'BANK_DBT_IMPS' | 'BANK_DBT_NEFT' | 'BANK_DBT_UPI_BANK';
  netPayablePaise: bigint;
  tdsDeductedPaise: bigint;
  workerFeePaise: bigint;
  status: 'SETTLED' | 'FAILED';
}

export interface Gm25CallbackReplayResult {
  outcome: 'ACCEPTED_FIRST_EXECUTION' | 'IDEMPOTENT_REPLAY_IGNORED';
  payoutDispatched: boolean;
  settlementId: string;
  utrReference: string;
  workerFeePaise: 0n;
}

export function fetchGstTdsInvoices(
  context: Gm25AdapterRequestContext
): Promise<Gm25ApiResult<Gm25GstTdsInvoiceSummary[]>> {
  return gm25RequestJson({
    method: 'GET',
    path: '/api/v1/settlements/gst-tds-invoices',
    context,
    validateResponse(raw) {
      const walletHit = findForbiddenWalletLeak(raw);
      if (walletHit) {
        return {
          ok: false,
          code: 'WALLET_FIELD_FORBIDDEN',
          message: `Forbidden worker/beneficiary wallet field detected at ${walletHit}.`,
        };
      }
      if (!isRecord(raw) || !Array.isArray(raw.items)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected GST/TDS invoice items array.' };
      }

      const items: Gm25GstTdsInvoiceSummary[] = [];
      for (let i = 0; i < raw.items.length; i += 1) {
        const row = raw.items[i];
        if (!isRecord(row)) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Malformed invoice[${i}].` };
        }
        const invoiceId = asNonEmptyStr(row.invoiceId);
        const settlementId = asNonEmptyStr(row.settlementId);
        const issuedAt = asNonEmptyStr(row.issuedAt);
        const payeeType = row.payeeType;
        const supplyType = row.supplyType;
        const rail = row.disbursementRail;

        if (
          !invoiceId ||
          !settlementId ||
          !issuedAt ||
          (payeeType !== 'AGENCY_CONTRACTOR' && payeeType !== 'WORKER_DIRECT_DBT') ||
          (supplyType !== 'INTRA_STATE' && supplyType !== 'INTER_STATE') ||
          typeof rail !== 'string' ||
          !ALLOWED_DBT_RAILS.has(rail)
        ) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Invalid invoice[${i}] metadata.` };
        }

        const taxable = parseDecimalBigIntPaise(row.taxableAmountPaise, `items[${i}].taxableAmountPaise`);
        const cgst = parseDecimalBigIntPaise(row.cgstPaise, `items[${i}].cgstPaise`);
        const sgst = parseDecimalBigIntPaise(row.sgstPaise, `items[${i}].sgstPaise`);
        const igst = parseDecimalBigIntPaise(row.igstPaise, `items[${i}].igstPaise`);
        const totalGst = parseDecimalBigIntPaise(row.totalGstPaise, `items[${i}].totalGstPaise`);
        const tds = parseDecimalBigIntPaise(row.tdsDeductedPaise, `items[${i}].tdsDeductedPaise`);
        const net = parseDecimalBigIntPaise(row.netPayablePaise, `items[${i}].netPayablePaise`);
        const fee = parseDecimalBigIntPaise(row.workerFeePaise, `items[${i}].workerFeePaise`);

        for (const p of [taxable, cgst, sgst, igst, totalGst, tds, net, fee]) {
          if (!p.ok) return { ok: false, code: 'INVALID_RESPONSE', message: p.error };
        }

        if (fee.ok && fee.value !== 0n) {
          return {
            ok: false,
            code: 'NON_ZERO_WORKER_FEE_REJECTED',
            message: `workerFeePaise must equal '0' on invoice ${invoiceId}.`,
          };
        }

        items.push({
          invoiceId,
          settlementId,
          payeeType,
          supplyType,
          disbursementRail: rail as Gm25GstTdsInvoiceSummary['disbursementRail'],
          taxableAmountPaise: taxable.ok ? taxable.value : 0n,
          cgstPaise: cgst.ok ? cgst.value : 0n,
          sgstPaise: sgst.ok ? sgst.value : 0n,
          igstPaise: igst.ok ? igst.value : 0n,
          totalGstPaise: totalGst.ok ? totalGst.value : 0n,
          tdsDeductedPaise: tds.ok ? tds.value : 0n,
          netPayablePaise: net.ok ? net.value : 0n,
          workerFeePaise: 0n,
          issuedAt,
        });
      }

      return { ok: true, data: items };
    },
  });
}

export function fetchDirectBankPayoutTracker(
  context: Gm25AdapterRequestContext
): Promise<Gm25ApiResult<Gm25PayoutTrackerItem[]>> {
  return gm25RequestJson({
    method: 'GET',
    path: '/api/v1/settlements/payout-tracker',
    context,
    validateResponse(raw) {
      const walletHit = findForbiddenWalletLeak(raw);
      if (walletHit) {
        return {
          ok: false,
          code: 'WALLET_FIELD_FORBIDDEN',
          message: `Worker wallet custody forbidden (detected ${walletHit}).`,
        };
      }
      if (!isRecord(raw) || !Array.isArray(raw.items)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected payout tracker items array.' };
      }

      const items: Gm25PayoutTrackerItem[] = [];
      for (let i = 0; i < raw.items.length; i += 1) {
        const row = raw.items[i];
        if (!isRecord(row)) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Malformed payout row[${i}].` };
        }
        const payoutId = asNonEmptyStr(row.payoutId);
        const settlementId = asNonEmptyStr(row.settlementId);
        const updatedAt = asNonEmptyStr(row.updatedAt);
        const payeeType = row.payeeType;
        const rail = row.disbursementRail;
        const status = row.status;

        if (
          !payoutId ||
          !settlementId ||
          !updatedAt ||
          (payeeType !== 'AGENCY_CONTRACTOR' && payeeType !== 'WORKER_DIRECT_DBT') ||
          typeof rail !== 'string' ||
          !ALLOWED_DBT_RAILS.has(rail) ||
          (status !== 'PENDING_BANK_ACK' &&
            status !== 'DISBURSED' &&
            status !== 'REVERSED' &&
            status !== 'FAILED')
        ) {
          return { ok: false, code: 'INVALID_RESPONSE', message: `Invalid payout row[${i}] metadata.` };
        }

        const net = parseDecimalBigIntPaise(row.netAmountPaise, `items[${i}].netAmountPaise`);
        if (!net.ok) return { ok: false, code: 'INVALID_RESPONSE', message: net.error };
        const fee = parseDecimalBigIntPaise(row.workerFeePaise, `items[${i}].workerFeePaise`);
        if (!fee.ok) return { ok: false, code: 'INVALID_RESPONSE', message: fee.error };
        if (fee.value !== 0n) {
          return {
            ok: false,
            code: 'NON_ZERO_WORKER_FEE_REJECTED',
            message: `Non-zero workerFeePaise rejected on payout ${payoutId}.`,
          };
        }

        items.push({
          payoutId,
          settlementId,
          payeeType,
          disbursementRail: rail as Gm25PayoutTrackerItem['disbursementRail'],
          status,
          utrReference: typeof row.utrReference === 'string' && row.utrReference ? row.utrReference : null,
          netAmountPaise: net.value,
          workerFeePaise: 0n,
          walletUsed: false,
          updatedAt,
        });
      }
      return { ok: true, data: items };
    },
  });
}

export async function submitSettlementCallbackReplay(
  context: Gm25AdapterRequestContext,
  input: Gm25CallbackReplayInput
): Promise<Gm25ApiResult<Gm25CallbackReplayResult>> {
  if (typeof input.workerFeePaise !== 'bigint' || input.workerFeePaise !== 0n) {
    return {
      ok: false,
      kind: 'INVALID_RESPONSE',
      status: 0,
      code: 'NON_ZERO_WORKER_FEE_REJECTED',
      message: 'workerFeePaise must equal 0n before submitting settlement callback.',
      retryable: false,
    };
  }
  if (!ALLOWED_DBT_RAILS.has(input.disbursementRail)) {
    return {
      ok: false,
      kind: 'INVALID_RESPONSE',
      status: 0,
      code: 'WALLET_FIELD_FORBIDDEN',
      message: 'Only direct bank DBT disbursement rails are permitted.',
      retryable: false,
    };
  }

  return gm25RequestJson({
    method: 'POST',
    path: '/api/v1/settlements/callback-replay',
    context,
    extraHeaders: {
      'X-Callback-Replay-Guard': 'strict',
      'X-UTR-Reference': input.utrReference,
    },
    body: {
      providerEventId: input.providerEventId,
      utrReference: input.utrReference,
      settlementId: input.settlementId,
      payeeType: input.payeeType,
      disbursementRail: input.disbursementRail,
      netPayablePaise: serializeDecimalBigIntPaise(input.netPayablePaise, 'netPayablePaise'),
      tdsDeductedPaise: serializeDecimalBigIntPaise(input.tdsDeductedPaise, 'tdsDeductedPaise'),
      workerFeePaise: serializeDecimalBigIntPaise(input.workerFeePaise, 'workerFeePaise'),
      status: input.status,
    },
    validateResponse(raw) {
      const walletHit = findForbiddenWalletLeak(raw);
      if (walletHit) {
        return {
          ok: false,
          code: 'WALLET_FIELD_FORBIDDEN',
          message: `Forbidden wallet field leaked in callback response at ${walletHit}.`,
        };
      }
      if (!isRecord(raw)) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Expected callback replay response.' };
      }
      const outcome = raw.outcome;
      const settlementId = asNonEmptyStr(raw.settlementId);
      const utrReference = asNonEmptyStr(raw.utrReference);
      if (
        (outcome !== 'ACCEPTED_FIRST_EXECUTION' && outcome !== 'IDEMPOTENT_REPLAY_IGNORED') ||
        !settlementId ||
        !utrReference ||
        typeof raw.payoutDispatched !== 'boolean'
      ) {
        return { ok: false, code: 'INVALID_RESPONSE', message: 'Malformed callback replay response.' };
      }
      const fee = parseDecimalBigIntPaise(raw.workerFeePaise, 'workerFeePaise');
      if (!fee.ok) return { ok: false, code: 'INVALID_RESPONSE', message: fee.error };
      if (fee.value !== 0n) {
        return {
          ok: false,
          code: 'NON_ZERO_WORKER_FEE_REJECTED',
          message: 'workerFeePaise must equal 0.',
        };
      }
      return {
        ok: true,
        data: {
          outcome,
          payoutDispatched: raw.payoutDispatched,
          settlementId,
          utrReference,
          workerFeePaise: 0n,
        },
      };
    },
  });
}
