/**
 * AtithiOps V4 — GM25 Multilingual Bulk Crew CSV Onboarding Validator (Competitor SWOT #8)
 *
 * Pure, deterministic TypeScript + Zod validation pipeline enforcing:
 *   - Multilingual EN / TE / HI CSV header & hospitality role normalization.
 *   - Strict spreadsheet formula-injection neutralization (leading =, +, -, @, tab, CR).
 *   - Aadhaar, PAN, and Indian mobile masking ONLY (never stores or echoes raw IDs).
 *   - Deterministic SHA-256 deduplication across rows (`mobileHash`, `aadhaarHash`, `panHash`).
 *   - Fail-closed rejection of malformed CSVs (unterminated quotes, NUL bytes, missing headers, bounds).
 *   - Immutable ₹0 worker fee invariant (`workerFeePaise === 0n`).
 */

import Papa from 'papaparse';
import { z } from 'zod';

export const BULK_ONBOARDING_WORKER_FEE_PAISE = 0n as const;
export const GM25_MAX_CSV_BYTES = 2 * 1024 * 1024;
export const GM25_MAX_CSV_ROWS = 2_000;

export type BulkLocale = 'EN' | 'TE' | 'HI';

export type CanonicalWorkerRole =
  | 'STEWARD'
  | 'SERVER'
  | 'CHEF'
  | 'CAPTAIN'
  | 'HOUSEKEEPING'
  | 'DISHWASHER'
  | 'BARTENDER'
  | 'RUNNER';

export type BulkRowErrorCode =
  | 'INVALID_NAME'
  | 'INVALID_MOBILE'
  | 'INVALID_ROLE'
  | 'INVALID_AADHAAR'
  | 'INVALID_PAN'
  | 'DUPLICATE_WORKER_IDENTIFIER'
  | 'ZOD_VALIDATION_FAILED';

export interface ValidatedCrewOnboardingRow {
  readonly rowNumber: number;
  readonly workerName: string;
  readonly role: CanonicalWorkerRole;
  readonly city: string;
  readonly mobileMasked: string;
  readonly mobileHash: string;
  readonly aadhaarMasked: string | null;
  readonly aadhaarHash: string | null;
  readonly panMasked: string | null;
  readonly panHash: string | null;
  readonly formulaNeutralized: boolean;
  readonly workerFeePaise: 0n;
}

export interface RejectedCrewOnboardingRow {
  readonly rowNumber: number;
  readonly safeNamePreview: string;
  readonly reasonCodes: readonly BulkRowErrorCode[];
  readonly message: string;
  readonly duplicateOfRow?: number;
}

export interface BulkOnboardingOptions {
  readonly locale?: BulkLocale;
  readonly requireAadhaar?: boolean;
  readonly requirePan?: boolean;
}

export interface BulkCrewOnboardingSummary {
  readonly ok: boolean;
  readonly locale: BulkLocale;
  readonly localizedSummaryTitle: string;
  readonly error?: string;
  readonly fatalCode?:
    | 'EMPTY_CSV'
    | 'CSV_TOO_LARGE'
    | 'MALFORMED_CSV_QUOTES'
    | 'NUL_BYTE_FORBIDDEN'
    | 'MISSING_REQUIRED_COLUMNS';
  readonly totalDataRows: number;
  readonly validRows: readonly ValidatedCrewOnboardingRow[];
  readonly invalidRows: readonly RejectedCrewOnboardingRow[];
  readonly duplicateCount: number;
  readonly formulaNeutralizedCount: number;
  readonly workerFeePaise: 0n;
}

type CanonicalColumnKey = 'name' | 'mobile' | 'role' | 'city' | 'aadhaar' | 'pan';

const HEADER_ALIASES: Readonly<Record<CanonicalColumnKey, readonly string[]>> = {
  name: ['name', 'workername', 'fullname', 'పేరు', 'కార్మికుడిపేరు', 'नाम', 'कर्मचारीनाम'],
  mobile: ['phone', 'mobile', 'mobilenumber', 'phonenumber', 'ఫోన్', 'మొబైల్', 'फोन', 'फ़ोन', 'मोबाइल'],
  role: ['role', 'skill', 'designation', 'పాత్ర', 'పని', 'भूमिका', 'पद'],
  city: ['city', 'zone', 'location', 'నగరం', 'ప్రాంతం', 'शहर', 'स्थान'],
  aadhaar: ['aadhaar', 'aadhar', 'uid', 'ఆధార్', 'आधार'],
  pan: ['pan', 'pannumber', 'పాన్', 'पैन'],
};

const ROLE_ALIASES: Readonly<Record<string, CanonicalWorkerRole>> = {
  steward: 'STEWARD',
  banquetsteward: 'STEWARD',
  'స్టీవర్డ్': 'STEWARD',
  'स्टीवर्ड': 'STEWARD',
  server: 'SERVER',
  waiter: 'SERVER',
  'సర్వర్': 'SERVER',
  'सर्वर': 'SERVER',
  'वेटर': 'SERVER',
  chef: 'CHEF',
  cook: 'CHEF',
  'వంటమనిషి': 'CHEF',
  'చెఫ్': 'CHEF',
  'शेफ': 'CHEF',
  'रसोइया': 'CHEF',
  captain: 'CAPTAIN',
  supervisor: 'CAPTAIN',
  'కెప్టెన్': 'CAPTAIN',
  'कप्तान': 'CAPTAIN',
  housekeeping: 'HOUSEKEEPING',
  housekeeper: 'HOUSEKEEPING',
  'హౌస్కీపింగ్': 'HOUSEKEEPING',
  'हाउसकीपिंग': 'HOUSEKEEPING',
  dishwasher: 'DISHWASHER',
  utility: 'DISHWASHER',
  'డిష్వాషర్': 'DISHWASHER',
  'डिशवॉशर': 'DISHWASHER',
  bartender: 'BARTENDER',
  'బార్టెండర్': 'BARTENDER',
  'बारटेंडर': 'BARTENDER',
  runner: 'RUNNER',
  'రన్నర్': 'RUNNER',
  'रनर': 'RUNNER',
};

const LOCALE_TITLES: Readonly<Record<BulkLocale, string>> = {
  EN: 'GM25 Bulk Crew Onboarding Validation Summary',
  TE: 'GM25 బల్క్ సిబ్బంది ఆన్‌బోర్డింగ్ నిర్ధారణ సారాంశం',
  HI: 'GM25 बल्क क्रू ऑनबोर्डिंग सत्यापन सारांश',
};

const CANONICAL_ROLE_SCHEMA = z.enum([
  'STEWARD',
  'SERVER',
  'CHEF',
  'CAPTAIN',
  'HOUSEKEEPING',
  'DISHWASHER',
  'BARTENDER',
  'RUNNER',
]);

const sanitizedRowZodSchema = z.object({
  workerName: z.string().min(2).max(120),
  role: CANONICAL_ROLE_SCHEMA,
  city: z.string().max(80),
  mobileMasked: z.string().regex(/^\+91-X{6}\d{4}$/),
  mobileHash: z.string().regex(/^[0-9a-f]{64}$/),
  aadhaarMasked: z.string().regex(/^XXXX-XXXX-\d{4}$/).nullable(),
  aadhaarHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  panMasked: z.string().regex(/^XXXXXX\d{3}[A-Z]$/).nullable(),
  panHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  workerFeePaise: z.bigint().refine((v) => v === 0n, {
    message: 'workerFeePaise must equal 0n',
  }),
});

/**
 * Pure TypeScript SHA-256 hex digest (RFC 6234 / FIPS 180-4) with zero Node built-in dependencies.
 */
function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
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
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = BigInt(bytes.length) * 8n;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(paddedLen - 8, bitLen, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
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
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H, (word) => word.toString(16).padStart(8, '0')).join('');
}

export function deterministicIdentityHash(
  scheme: 'MOBILE' | 'AADHAAR' | 'PAN',
  canonicalValue: string
): string {
  return sha256Hex(`GM25:V4:${scheme}:${canonicalValue}`);
}

/**
 * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * including attempts hidden behind leading spaces.
 */
export function neutralizeCsvFormulaInjection(rawValue: string): {
  readonly value: string;
  readonly neutralized: boolean;
} {
  if (typeof rawValue !== 'string' || rawValue.length === 0) {
    return { value: '', neutralized: false };
  }
  const normalized = rawValue.replace(/\u200B|\uFEFF/g, '');
  if (/^[=+\-@\t\r]/.test(normalized) || /^\s+[=+\-@]/.test(normalized)) {
    return { value: `'${normalized}`, neutralized: true };
  }
  return { value: normalized, neutralized: false };
}

function toAsciiDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x30 && code <= 0x39) {
      out += ch;
    } else if (code >= 0x0c66 && code <= 0x0c6f) {
      // Telugu digits
      out += String(code - 0x0c66);
    } else if (code >= 0x0966 && code <= 0x096f) {
      // Devanagari digits
      out += String(code - 0x0966);
    }
  }
  return out;
}

function normalizeAndMaskMobile(raw: string): { masked: string; hash: string } | null {
  const trimmed = raw.trim();
  if (!trimmed || /[a-zA-Z=]/.test(trimmed)) return null;
  const digits = toAsciiDigits(trimmed);
  let ten: string | null = null;
  if (digits.length === 10) ten = digits;
  else if (digits.length === 11 && digits.startsWith('0')) ten = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith('91')) ten = digits.slice(2);
  else if (digits.length === 14 && digits.startsWith('0091')) ten = digits.slice(4);
  if (!ten || !/^[6-9]\d{9}$/.test(ten)) return null;
  return {
    masked: `+91-XXXXXX${ten.slice(-4)}`,
    hash: deterministicIdentityHash('MOBILE', `+91${ten}`),
  };
}

function normalizeAndMaskAadhaar(raw: string): { masked: string; hash: string } | null {
  const trimmed = raw.trim();
  if (!trimmed || /[a-zA-Z=]/.test(trimmed)) return null;
  const digits = toAsciiDigits(trimmed);
  if (!/^[2-9]\d{11}$/.test(digits)) return null;
  return {
    masked: `XXXX-XXXX-${digits.slice(-4)}`,
    hash: deterministicIdentityHash('AADHAAR', digits),
  };
}

function normalizeAndMaskPan(raw: string): { masked: string; hash: string } | null {
  const cleaned = raw.trim().toUpperCase();
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(cleaned)) return null;
  return {
    masked: `XXXXXX${cleaned.slice(-4)}`,
    hash: deterministicIdentityHash('PAN', cleaned),
  };
}

function normalizeHeaderKey(header: string): string {
  return header
    .replace(/^\uFEFF/, '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-()[\].:/\\]/g, '');
}

function mapMultilingualRole(rawRole: string): CanonicalWorkerRole | null {
  const neutralized = neutralizeCsvFormulaInjection(rawRole);
  if (neutralized.neutralized) return null;
  const key = rawRole
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-]+/g, '')
    .replace(/\u200C|\u200D/g, '');
  return ROLE_ALIASES[key] ?? null;
}

function cleanDisplayText(raw: string): { text: string; neutralized: boolean } {
  const collapsed = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').trim();
  const { value, neutralized } = neutralizeCsvFormulaInjection(collapsed);
  return { text: value.replace(/\s+/g, ' ').trim(), neutralized };
}

/**
 * Parses, formula-neutralizes, validates via Zod, masks all PII, and deduplicates
 * an EN / TE / HI bulk crew onboarding CSV.
 */
export function validateBulkCrewOnboardingCsv(
  rawCsv: string,
  options: BulkOnboardingOptions = {}
): BulkCrewOnboardingSummary {
  const locale: BulkLocale = options.locale ?? 'EN';
  const requireAadhaar = options.requireAadhaar ?? false;
  const requirePan = options.requirePan ?? false;
  const localizedSummaryTitle = LOCALE_TITLES[locale];

  if (typeof rawCsv !== 'string' || rawCsv.trim().length === 0) {
    return {
      ok: false,
      locale,
      localizedSummaryTitle,
      error: 'CSV input is empty',
      fatalCode: 'EMPTY_CSV',
      totalDataRows: 0,
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      formulaNeutralizedCount: 0,
      workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
    };
  }

  if (rawCsv.includes('\u0000')) {
    return {
      ok: false,
      locale,
      localizedSummaryTitle,
      error: 'NUL byte forbidden in CSV payload',
      fatalCode: 'NUL_BYTE_FORBIDDEN',
      totalDataRows: 0,
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      formulaNeutralizedCount: 0,
      workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
    };
  }

  const byteLen = new TextEncoder().encode(rawCsv).byteLength;
  if (byteLen > GM25_MAX_CSV_BYTES) {
    return {
      ok: false,
      locale,
      localizedSummaryTitle,
      error: 'CSV exceeds 2 MB maximum size cap',
      fatalCode: 'CSV_TOO_LARGE',
      totalDataRows: 0,
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      formulaNeutralizedCount: 0,
      workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
    };
  }

  const parsed = Papa.parse<string[]>(rawCsv.replace(/^\uFEFF/, ''), {
    header: false,
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
    preview: GM25_MAX_CSV_ROWS + 2,
  });

  const quoteErr = parsed.errors.find(
    (err) => err.code === 'MissingQuotes' || err.type === 'Quotes'
  );
  if (quoteErr) {
    return {
      ok: false,
      locale,
      localizedSummaryTitle,
      error: `Malformed CSV: unterminated quoted field near row ${(quoteErr.row ?? 0) + 1}`,
      fatalCode: 'MALFORMED_CSV_QUOTES',
      totalDataRows: 0,
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      formulaNeutralizedCount: 0,
      workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
    };
  }

  const records = parsed.data
    .map((row) => row.map((cell) => (typeof cell === 'string' ? cell : String(cell ?? ''))))
    .filter((r) => r.some((cell) => cell.trim().length > 0));

  if (records.length === 0) {
    return {
      ok: false,
      locale,
      localizedSummaryTitle,
      error: 'CSV contains no header or data rows',
      fatalCode: 'EMPTY_CSV',
      totalDataRows: 0,
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      formulaNeutralizedCount: 0,
      workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
    };
  }

  const headers = records[0].map(normalizeHeaderKey);
  const colIndex: Record<CanonicalColumnKey, number | null> = {
    name: null,
    mobile: null,
    role: null,
    city: null,
    aadhaar: null,
    pan: null,
  };
  const usedCols = new Set<number>();

  for (const key of Object.keys(HEADER_ALIASES) as CanonicalColumnKey[]) {
    const aliases = HEADER_ALIASES[key].map((a) => normalizeHeaderKey(a));
    for (let idx = 0; idx < headers.length; idx += 1) {
      if (usedCols.has(idx)) continue;
      if (aliases.includes(headers[idx])) {
        colIndex[key] = idx;
        usedCols.add(idx);
        break;
      }
    }
  }

  if (colIndex.name === null || colIndex.mobile === null || colIndex.role === null) {
    const missing: string[] = [];
    if (colIndex.name === null) missing.push('name');
    if (colIndex.mobile === null) missing.push('mobile');
    if (colIndex.role === null) missing.push('role');
    return {
      ok: false,
      locale,
      localizedSummaryTitle,
      error: `Missing required CSV column(s): ${missing.join(', ')}`,
      fatalCode: 'MISSING_REQUIRED_COLUMNS',
      totalDataRows: Math.max(0, records.length - 1),
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      formulaNeutralizedCount: 0,
      workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
    };
  }

  const dataRows = records.slice(1);
  if (dataRows.length > GM25_MAX_CSV_ROWS) {
    return {
      ok: false,
      locale,
      localizedSummaryTitle,
      error: `CSV exceeds ${GM25_MAX_CSV_ROWS} row cap`,
      fatalCode: 'CSV_TOO_LARGE',
      totalDataRows: dataRows.length,
      validRows: [],
      invalidRows: [],
      duplicateCount: 0,
      formulaNeutralizedCount: 0,
      workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
    };
  }

  const validRows: ValidatedCrewOnboardingRow[] = [];
  const invalidRows: RejectedCrewOnboardingRow[] = [];
  const seenHashes = new Map<string, number>();
  let duplicateCount = 0;
  let formulaNeutralizedCount = 0;

  for (let i = 0; i < dataRows.length; i += 1) {
    const cells = dataRows[i];
    const rowNumber = i + 2;

    const rawNameCell = cells[colIndex.name] ?? '';
    const rawMobileCell = cells[colIndex.mobile] ?? '';
    const rawRoleCell = cells[colIndex.role] ?? '';
    const rawCityCell = colIndex.city !== null ? (cells[colIndex.city] ?? '') : '';
    const rawAadhaarCell = colIndex.aadhaar !== null ? (cells[colIndex.aadhaar] ?? '') : '';
    const rawPanCell = colIndex.pan !== null ? (cells[colIndex.pan] ?? '') : '';

    const nameClean = cleanDisplayText(rawNameCell);
    const cityClean = cleanDisplayText(rawCityCell);
    const roleNeutral = neutralizeCsvFormulaInjection(rawRoleCell);
    const rowNeutralized = nameClean.neutralized || cityClean.neutralized || roleNeutral.neutralized;
    if (rowNeutralized) {
      formulaNeutralizedCount += 1;
    }

    const reasonCodes: BulkRowErrorCode[] = [];
    if (nameClean.text.length < 2) {
      reasonCodes.push('INVALID_NAME');
    }

    const mobileRes = normalizeAndMaskMobile(rawMobileCell);
    if (!mobileRes) {
      reasonCodes.push('INVALID_MOBILE');
    }

    const mappedRole = mapMultilingualRole(rawRoleCell);
    if (!mappedRole) {
      reasonCodes.push('INVALID_ROLE');
    }

    let aadhaarRes: { masked: string; hash: string } | null = null;
    if (rawAadhaarCell.trim().length > 0) {
      aadhaarRes = normalizeAndMaskAadhaar(rawAadhaarCell);
      if (!aadhaarRes) reasonCodes.push('INVALID_AADHAAR');
    } else if (requireAadhaar) {
      reasonCodes.push('INVALID_AADHAAR');
    }

    let panRes: { masked: string; hash: string } | null = null;
    if (rawPanCell.trim().length > 0) {
      panRes = normalizeAndMaskPan(rawPanCell);
      if (!panRes) reasonCodes.push('INVALID_PAN');
    } else if (requirePan) {
      reasonCodes.push('INVALID_PAN');
    }

    // Deterministic cross-row duplicate detection across masked hashes
    let duplicateOfRow: number | undefined;
    for (const hash of [mobileRes?.hash, aadhaarRes?.hash, panRes?.hash]) {
      if (!hash) continue;
      const prior = seenHashes.get(hash);
      if (prior !== undefined) {
        duplicateOfRow = prior;
        break;
      }
    }
    if (duplicateOfRow !== undefined) {
      reasonCodes.push('DUPLICATE_WORKER_IDENTIFIER');
      duplicateCount += 1;
    }

    if (reasonCodes.length > 0) {
      invalidRows.push(
        Object.freeze({
          rowNumber,
          safeNamePreview: nameClean.text.slice(0, 24) || '(blank)',
          reasonCodes: Object.freeze(reasonCodes),
          message: `Row ${rowNumber} rejected: ${reasonCodes.join(', ')}`,
          duplicateOfRow,
        })
      );
      continue;
    }

    const zodCheck = sanitizedRowZodSchema.safeParse({
      workerName: nameClean.text,
      role: mappedRole!,
      city: cityClean.text,
      mobileMasked: mobileRes!.masked,
      mobileHash: mobileRes!.hash,
      aadhaarMasked: aadhaarRes?.masked ?? null,
      aadhaarHash: aadhaarRes?.hash ?? null,
      panMasked: panRes?.masked ?? null,
      panHash: panRes?.hash ?? null,
      workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
    });

    if (!zodCheck.success) {
      invalidRows.push(
        Object.freeze({
          rowNumber,
          safeNamePreview: nameClean.text.slice(0, 24) || '(blank)',
          reasonCodes: Object.freeze(['ZOD_VALIDATION_FAILED'] as const),
          message: `Row ${rowNumber} failed Zod contract validation`,
        })
      );
      continue;
    }

    if (zodCheck.data.mobileHash) seenHashes.set(zodCheck.data.mobileHash, rowNumber);
    if (zodCheck.data.aadhaarHash) seenHashes.set(zodCheck.data.aadhaarHash, rowNumber);
    if (zodCheck.data.panHash) seenHashes.set(zodCheck.data.panHash, rowNumber);

    validRows.push(
      Object.freeze({
        rowNumber,
        workerName: zodCheck.data.workerName,
        role: zodCheck.data.role,
        city: zodCheck.data.city,
        mobileMasked: zodCheck.data.mobileMasked,
        mobileHash: zodCheck.data.mobileHash,
        aadhaarMasked: zodCheck.data.aadhaarMasked,
        aadhaarHash: zodCheck.data.aadhaarHash,
        panMasked: zodCheck.data.panMasked,
        panHash: zodCheck.data.panHash,
        formulaNeutralized: rowNeutralized,
        workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
      })
    );
  }

  return Object.freeze({
    ok: validRows.length > 0 && invalidRows.length === 0,
    locale,
    localizedSummaryTitle,
    totalDataRows: dataRows.length,
    validRows: Object.freeze(validRows),
    invalidRows: Object.freeze(invalidRows),
    duplicateCount,
    formulaNeutralizedCount,
    workerFeePaise: BULK_ONBOARDING_WORKER_FEE_PAISE,
  });
}
