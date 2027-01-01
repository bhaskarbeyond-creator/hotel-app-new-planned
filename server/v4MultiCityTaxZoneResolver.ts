/**
 * AtithiOps V4 — Zero-Dependency Pan-India GST Place-of-Supply & Tax-Zone Resolver
 *
 * Invariants:
 *   1. Covers all 28 Indian States + 8 Union Territories (codes 01..38), including
 *      legacy AP (28 -> 37) and DNH&DD merger (25 -> 26).
 *   2. Distinguishes UTs without legislature (04 Chandigarh, 26 DNH&DD, 31 Lakshadweep,
 *      35 Andaman & Nicobar, 38 Ladakh -> CGST_UTGST) from States and UTs with
 *      legislature (01 J&K, 07 Delhi, 34 Puducherry -> CGST_SGST).
 *   3. Validates 15-char GSTIN syntax AND official GSTN mod-36 check digit.
 *   4. Fail-closed on supplier/recipient state-code mismatches, invalid GSTIN checksums,
 *      unknown state codes, or SEZ supplies lacking verified LUT metadata.
 *   5. Masks GSTIN/PAN in every error and log payload (last 4 characters ONLY).
 *   6. Strictly 4 roles (ADMIN, BUYER, AGENCY, WORKER); zero float money math.
 */

export const TAX_ZONE_SCHEMA_VERSION = '1' as const;
export const ALLOWED_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type PlatformRole = (typeof ALLOWED_ROLES)[number];

export type JurisdictionCategory = 'STATE' | 'UT_WITH_LEGISLATURE' | 'UT_WITHOUT_LEGISLATURE';
export type GstTaxSplitMode = 'CGST_SGST' | 'CGST_UTGST' | 'IGST' | 'ZERO_RATED_SEZ';

export interface TaxJurisdiction {
  readonly code: string;
  readonly canonicalCode: string;
  readonly name: string;
  readonly category: JurisdictionCategory;
  readonly intraTaxMode: 'CGST_SGST' | 'CGST_UTGST';
  readonly legacyAlias?: boolean;
}

export const INDIA_GST_JURISDICTIONS: Readonly<Record<string, TaxJurisdiction>> = {
  '01': { code: '01', canonicalCode: '01', name: 'Jammu and Kashmir', category: 'UT_WITH_LEGISLATURE', intraTaxMode: 'CGST_SGST' },
  '02': { code: '02', canonicalCode: '02', name: 'Himachal Pradesh', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '03': { code: '03', canonicalCode: '03', name: 'Punjab', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '04': { code: '04', canonicalCode: '04', name: 'Chandigarh', category: 'UT_WITHOUT_LEGISLATURE', intraTaxMode: 'CGST_UTGST' },
  '05': { code: '05', canonicalCode: '05', name: 'Uttarakhand', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '06': { code: '06', canonicalCode: '06', name: 'Haryana', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '07': { code: '07', canonicalCode: '07', name: 'Delhi', category: 'UT_WITH_LEGISLATURE', intraTaxMode: 'CGST_SGST' },
  '08': { code: '08', canonicalCode: '08', name: 'Rajasthan', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '09': { code: '09', canonicalCode: '09', name: 'Uttar Pradesh', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '10': { code: '10', canonicalCode: '10', name: 'Bihar', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '11': { code: '11', canonicalCode: '11', name: 'Sikkim', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '12': { code: '12', canonicalCode: '12', name: 'Arunachal Pradesh', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '13': { code: '13', canonicalCode: '13', name: 'Nagaland', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '14': { code: '14', canonicalCode: '14', name: 'Manipur', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '15': { code: '15', canonicalCode: '15', name: 'Mizoram', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '16': { code: '16', canonicalCode: '16', name: 'Tripura', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '17': { code: '17', canonicalCode: '17', name: 'Meghalaya', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '18': { code: '18', canonicalCode: '18', name: 'Assam', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '19': { code: '19', canonicalCode: '19', name: 'West Bengal', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '20': { code: '20', canonicalCode: '20', name: 'Jharkhand', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '21': { code: '21', canonicalCode: '21', name: 'Odisha', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '22': { code: '22', canonicalCode: '22', name: 'Chhattisgarh', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '23': { code: '23', canonicalCode: '23', name: 'Madhya Pradesh', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '24': { code: '24', canonicalCode: '24', name: 'Gujarat', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '25': { code: '25', canonicalCode: '26', name: 'Daman and Diu (Legacy Merged to 26)', category: 'UT_WITHOUT_LEGISLATURE', intraTaxMode: 'CGST_UTGST', legacyAlias: true },
  '26': { code: '26', canonicalCode: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', category: 'UT_WITHOUT_LEGISLATURE', intraTaxMode: 'CGST_UTGST' },
  '27': { code: '27', canonicalCode: '27', name: 'Maharashtra', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '28': { code: '28', canonicalCode: '37', name: 'Andhra Pradesh (Pre-Reorganisation Code)', category: 'STATE', intraTaxMode: 'CGST_SGST', legacyAlias: true },
  '29': { code: '29', canonicalCode: '29', name: 'Karnataka', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '30': { code: '30', canonicalCode: '30', name: 'Goa', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '31': { code: '31', canonicalCode: '31', name: 'Lakshadweep', category: 'UT_WITHOUT_LEGISLATURE', intraTaxMode: 'CGST_UTGST' },
  '32': { code: '32', canonicalCode: '32', name: 'Kerala', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '33': { code: '33', canonicalCode: '33', name: 'Tamil Nadu', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '34': { code: '34', canonicalCode: '34', name: 'Puducherry', category: 'UT_WITH_LEGISLATURE', intraTaxMode: 'CGST_SGST' },
  '35': { code: '35', canonicalCode: '35', name: 'Andaman and Nicobar Islands', category: 'UT_WITHOUT_LEGISLATURE', intraTaxMode: 'CGST_UTGST' },
  '36': { code: '36', canonicalCode: '36', name: 'Telangana', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '37': { code: '37', canonicalCode: '37', name: 'Andhra Pradesh', category: 'STATE', intraTaxMode: 'CGST_SGST' },
  '38': { code: '38', canonicalCode: '38', name: 'Ladakh', category: 'UT_WITHOUT_LEGISLATURE', intraTaxMode: 'CGST_UTGST' },
};

const MOD36_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Own-property jurisdiction lookup. A bare `INDIA_GST_JURISDICTIONS[code]` returned
 * Object.prototype members for codes such as "constructor" or "__proto__", producing
 * a bogus jurisdiction (undefined canonicalCode and intraTaxMode) and a wrong tax split.
 */
function lookupJurisdiction(code: string): TaxJurisdiction | undefined {
  return Object.prototype.hasOwnProperty.call(INDIA_GST_JURISDICTIONS, code)
    ? INDIA_GST_JURISDICTIONS[code]
    : undefined;
}
const GSTIN_SYNTAX_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const LUT_REF_RE = /^[A-Za-z0-9/_-]{6,48}$/;
const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;
const VALID_ROLES_SET = new Set<string>(ALLOWED_ROLES);
const BPS_DENOM = 10_000n;

export type TaxZoneErrorCode =
  | 'MALFORMED_INPUT'
  | 'UNAUTHORIZED_ROLE'
  | 'INVALID_PARTY_ROLE'
  | 'UNKNOWN_STATE_CODE'
  | 'INVALID_GSTIN_FORMAT'
  | 'INVALID_GSTIN_CHECKSUM'
  | 'SUPPLIER_STATE_MISMATCH'
  | 'RECIPIENT_STATE_MISMATCH'
  | 'MISSING_SEZ_LUT';

export class TaxZoneResolverError extends Error {
  readonly code: TaxZoneErrorCode;

  constructor(code: TaxZoneErrorCode, message: string) {
    super(message);
    this.name = 'TaxZoneResolverError';
    this.code = code;
  }
}

export interface TaxZoneResolutionInput {
  readonly supplierRole: string;
  readonly recipientRole: string;
  readonly supplierGstin: string;
  readonly supplierStateCode: string;
  readonly recipientGstin?: string | null;
  readonly placeOfSupplyStateCode: string;
  readonly isSezSupply?: boolean;
  readonly sezLutVerified?: boolean;
  readonly lutReferenceNumber?: string;
  readonly taxableValuePaise?: bigint;
  readonly totalGstRateBps?: bigint;
}

export interface TaxZoneResolutionResult {
  readonly schemaVersion: typeof TAX_ZONE_SCHEMA_VERSION;
  readonly taxSplitMode: GstTaxSplitMode;
  readonly supplierState: TaxJurisdiction;
  readonly placeOfSupplyState: TaxJurisdiction;
  readonly maskedSupplierGstin: string;
  readonly maskedRecipientGstin: string | null;
  readonly isIntraJurisdiction: boolean;
  readonly isSezZeroRated: boolean;
  readonly lutReferenceNumber: string | null;
  readonly taxAmountsPaise: {
    readonly taxableValuePaise: bigint;
    readonly totalGstRateBps: bigint;
    readonly cgstPaise: bigint;
    readonly sgstPaise: bigint;
    readonly utgstPaise: bigint;
    readonly igstPaise: bigint;
    readonly totalTaxPaise: bigint;
    readonly invoiceTotalPaise: bigint;
  };
}

/**
 * Masks any GSTIN/PAN exposing ONLY the final 4 characters (e.g. `***********Z1A5`).
 */
export function maskTaxIdentifier(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '****';
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toUpperCase();
  if (cleaned.length <= 4) return '****';
  const maskLen = cleaned.length - 4;
  return `${'*'.repeat(maskLen)}${cleaned.slice(-4)}`;
}

/**
 * Computes the official GSTN mod-36 check character for a 14-char GSTIN prefix.
 */
export function computeGstinMod36CheckDigit(prefix14: string): string {
  if (typeof prefix14 !== 'string' || prefix14.length !== 14) {
    throw new TaxZoneResolverError('INVALID_GSTIN_FORMAT', 'Prefix must be exactly 14 characters.');
  }
  const upper = prefix14.toUpperCase();
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const codePoint = MOD36_CHARSET.indexOf(upper[i]);
    if (codePoint < 0) {
      throw new TaxZoneResolverError('INVALID_GSTIN_FORMAT', `Unsupported character at position ${i + 1}.`);
    }
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const checkCodePoint = (36 - (sum % 36)) % 36;
  return MOD36_CHARSET[checkCodePoint];
}

/**
 * Validates 15-character GSTIN format, state code existence (01..38), and mod-36 checksum.
 * Masks GSTIN (last 4 only) in every thrown error.
 */
export function validateGstinOrThrow(rawGstin: string, label: string): {
  readonly normalized: string;
  readonly stateCode: string;
  readonly masked: string;
} {
  if (typeof rawGstin !== 'string' || CONTROL_CHARS_RE.test(rawGstin)) {
    throw new TaxZoneResolverError('INVALID_GSTIN_FORMAT', `${label} GSTIN (****) is missing or contains invalid characters.`);
  }
  const normalized = rawGstin.trim().toUpperCase();
  const masked = maskTaxIdentifier(normalized);

  if (!GSTIN_SYNTAX_RE.test(normalized)) {
    throw new TaxZoneResolverError(
      'INVALID_GSTIN_FORMAT',
      `${label} GSTIN (${masked}) does not match 15-character GSTIN syntax.`,
    );
  }

  const stateCode = normalized.slice(0, 2);
  if (!lookupJurisdiction(stateCode)) {
    throw new TaxZoneResolverError(
      'UNKNOWN_STATE_CODE',
      `${label} GSTIN (${masked}) embeds unknown GST state code.`,
    );
  }

  const expectedCheck = computeGstinMod36CheckDigit(normalized.slice(0, 14));
  if (normalized[14] !== expectedCheck) {
    throw new TaxZoneResolverError(
      'INVALID_GSTIN_CHECKSUM',
      `${label} GSTIN (${masked}) failed official mod-36 check digit verification.`,
    );
  }

  return { normalized, stateCode, masked };
}

export function resolveJurisdictionOrThrow(stateCode: string, label: string): TaxJurisdiction {
  if (typeof stateCode !== 'string' || CONTROL_CHARS_RE.test(stateCode)) {
    throw new TaxZoneResolverError('UNKNOWN_STATE_CODE', `${label} state code is malformed.`);
  }
  const key = stateCode.trim();
  const found = lookupJurisdiction(key);
  if (!found) {
    const shown = key.slice(0, 16);
    throw new TaxZoneResolverError('UNKNOWN_STATE_CODE', `Unknown GST state/UT code '${shown}' for ${label}.`);
  }
  return found;
}

function halfUpPaise(basePaise: bigint, bps: bigint): bigint {
  return (basePaise * bps + BPS_DENOM / 2n) / BPS_DENOM;
}

/**
 * Resolves exact Pan-India GST tax split mode (`CGST_SGST`, `CGST_UTGST`, `IGST`,
 * or `ZERO_RATED_SEZ`) and computes BigInt paise splits with fail-closed checks.
 */
export function resolveMultiCityTaxZone(input: TaxZoneResolutionInput): TaxZoneResolutionResult {
  if (!input || typeof input !== 'object') {
    throw new TaxZoneResolverError('MALFORMED_INPUT', 'Tax zone resolution input object is required.');
  }

  if (!VALID_ROLES_SET.has(input.supplierRole) || !VALID_ROLES_SET.has(input.recipientRole)) {
    throw new TaxZoneResolverError(
      'UNAUTHORIZED_ROLE',
      'Only ADMIN, BUYER, AGENCY, WORKER roles are recognized.',
    );
  }
  if (input.supplierRole !== 'AGENCY' || input.recipientRole !== 'BUYER') {
    throw new TaxZoneResolverError(
      'INVALID_PARTY_ROLE',
      `GST B2B staffing supply requires AGENCY -> BUYER (received ${input.supplierRole} -> ${input.recipientRole}).`,
    );
  }

  const supplierState = resolveJurisdictionOrThrow(input.supplierStateCode, 'supplierStateCode');
  const placeOfSupplyState = resolveJurisdictionOrThrow(input.placeOfSupplyStateCode, 'placeOfSupplyStateCode');
  const supplierGstinInfo = validateGstinOrThrow(input.supplierGstin, 'Supplier');

  if (lookupJurisdiction(supplierGstinInfo.stateCode)!.canonicalCode !== supplierState.canonicalCode) {
    throw new TaxZoneResolverError(
      'SUPPLIER_STATE_MISMATCH',
      `Supplier GSTIN (${supplierGstinInfo.masked}) state prefix does not match declared supplierStateCode.`,
    );
  }

  let maskedRecipientGstin: string | null = null;
  if (input.recipientGstin !== undefined && input.recipientGstin !== null && input.recipientGstin.trim() !== '') {
    const recipientInfo = validateGstinOrThrow(input.recipientGstin, 'Recipient');
    maskedRecipientGstin = recipientInfo.masked;
    if (lookupJurisdiction(recipientInfo.stateCode)!.canonicalCode !== placeOfSupplyState.canonicalCode) {
      throw new TaxZoneResolverError(
        'RECIPIENT_STATE_MISMATCH',
        `Recipient GSTIN (${recipientInfo.masked}) state prefix does not match placeOfSupplyStateCode.`,
      );
    }
  }

  const taxableValuePaise = input.taxableValuePaise ?? 0n;
  const totalGstRateBps = input.totalGstRateBps ?? 1800n;
  if (typeof taxableValuePaise !== 'bigint' || taxableValuePaise < 0n) {
    throw new TaxZoneResolverError('MALFORMED_INPUT', 'taxableValuePaise must be a non-negative BigInt.');
  }
  if (typeof totalGstRateBps !== 'bigint' || totalGstRateBps < 0n || totalGstRateBps > 2800n) {
    throw new TaxZoneResolverError('MALFORMED_INPUT', 'totalGstRateBps must be a BigInt between 0 and 2800.');
  }

  const isIntraJurisdiction = supplierState.canonicalCode === placeOfSupplyState.canonicalCode;
  let taxSplitMode: GstTaxSplitMode;
  let isSezZeroRated = false;
  let lutReferenceNumber: string | null = null;

  if (input.isSezSupply === true) {
    if (
      input.sezLutVerified !== true ||
      typeof input.lutReferenceNumber !== 'string' ||
      !LUT_REF_RE.test(input.lutReferenceNumber.trim())
    ) {
      throw new TaxZoneResolverError(
        'MISSING_SEZ_LUT',
        'SEZ zero-rated supply requires explicit sezLutVerified === true and valid lutReferenceNumber.',
      );
    }
    taxSplitMode = 'ZERO_RATED_SEZ';
    isSezZeroRated = true;
    lutReferenceNumber = input.lutReferenceNumber.trim();
  } else if (isIntraJurisdiction) {
    taxSplitMode = placeOfSupplyState.intraTaxMode;
  } else {
    taxSplitMode = 'IGST';
  }

  let cgstPaise = 0n;
  let sgstPaise = 0n;
  let utgstPaise = 0n;
  let igstPaise = 0n;

  if (taxableValuePaise > 0n && totalGstRateBps > 0n && taxSplitMode !== 'ZERO_RATED_SEZ') {
    if (taxSplitMode === 'IGST') {
      igstPaise = halfUpPaise(taxableValuePaise, totalGstRateBps);
    } else {
      const halfBps = totalGstRateBps / 2n;
      const otherHalfBps = totalGstRateBps - halfBps;
      cgstPaise = halfUpPaise(taxableValuePaise, halfBps);
      if (taxSplitMode === 'CGST_UTGST') {
        utgstPaise = halfUpPaise(taxableValuePaise, otherHalfBps);
      } else {
        sgstPaise = halfUpPaise(taxableValuePaise, otherHalfBps);
      }
    }
  }

  const totalTaxPaise = cgstPaise + sgstPaise + utgstPaise + igstPaise;

  return {
    schemaVersion: TAX_ZONE_SCHEMA_VERSION,
    taxSplitMode,
    supplierState,
    placeOfSupplyState,
    maskedSupplierGstin: supplierGstinInfo.masked,
    maskedRecipientGstin,
    isIntraJurisdiction,
    isSezZeroRated,
    lutReferenceNumber,
    taxAmountsPaise: {
      taxableValuePaise,
      totalGstRateBps,
      cgstPaise,
      sgstPaise,
      utgstPaise,
      igstPaise,
      totalTaxPaise,
      invoiceTotalPaise: taxableValuePaise + totalTaxPaise,
    },
  };
}
