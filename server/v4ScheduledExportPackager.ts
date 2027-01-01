/** AtithiOps V4 — Deterministic CSV/JSON Export Packager (RFC-4180, formula guard, SHA-256, M3 k>=5, BigInt paise) */

import crypto from 'node:crypto';

export const EXPORT_ALLOWED_ROLES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'] as const;
export type ExportActorRole = (typeof EXPORT_ALLOWED_ROLES)[number];

export const M3_K_ANONYMITY_MIN = 5 as const;
export const SUPPRESSED_LOW_N_TOKEN = 'SUPPRESSED_K_LT_5' as const;

export type ExportFormat = 'CSV' | 'JSON';
export type ExportMode = 'AGGREGATE' | 'DETAIL';

const PAISE_STR_RE = /^(?:0|[1-9]\d*)$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FORMULA_PREFIX_RE = /^[ \t\r\n]*[=+\-@]/;
const CTRL_LEADING_RE = /^[\t\r]/;
const EMBEDDED_LINE_FORMULA_RE = /([\r\n][ \t]*)(?=[=+\-@])/g;

const FORBIDDEN_PII_KEYS = new Set([
  'aadhaar',
  'aadhar',
  'pan',
  'pan_number',
  'otp',
  'password',
  'passwordhash',
  'password_hash',
  'secret',
  'tokenhash',
  'token_hash',
  'upi_id',
  'upiid',
  'bank_account_no',
  'bankaccountno',
]);

const RAW_PII_PATTERNS: readonly RegExp[] = [
  /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/,
  /\b[A-Z]{5}\d{4}[A-Z]\b/,
  /\+91[\s-]?[6-9]\d{9}\b/,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
];

export interface ScheduledExportRowInput {
  readonly bucketKey: string;
  readonly cityCode: string;
  readonly roleTag: string;
  readonly distinctWorkerIds?: readonly string[];
  readonly distinctWorkerCount?: number | bigint;
  readonly metrics?: Readonly<Record<string, string | number | boolean | null>>;
  readonly amountsPaise: Readonly<Record<string, string | bigint>>;
}

export interface ScheduledExportInput {
  readonly exportId: string;
  readonly tenantId: string;
  readonly actorRole: string;
  readonly reportKey: string;
  readonly format: ExportFormat;
  readonly mode: ExportMode;
  readonly generatedAtIso: string;
  readonly kMin?: number;
  readonly columns?: readonly string[];
  readonly rows: readonly ScheduledExportRowInput[];
}

export interface ScheduledExportPackage {
  readonly ok: boolean;
  readonly format: ExportFormat;
  readonly mode: ExportMode;
  readonly payload: string;
  readonly manifest: {
    readonly exportId: string;
    readonly tenantId: string;
    readonly actorRole: ExportActorRole;
    readonly reportKey: string;
    readonly format: ExportFormat;
    readonly mode: ExportMode;
    readonly generatedAtIso: string;
    readonly kMinEnforced: number;
    readonly rowCount: number;
    readonly visibleRowCount: number;
    readonly suppressedRowCount: number;
    readonly totalsPaise: Readonly<Record<string, string>>;
    readonly byteLength: number;
    readonly sha256Hex: string;
  };
}

export class ScheduledExportError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ScheduledExportError';
    this.code = code;
  }
}

function assertCleanString(val: unknown, label: string): string {
  if (typeof val !== 'string' || !val.trim()) {
    throw new ScheduledExportError('INVALID_STRING', `${label} must be a non-empty string`);
  }
  const s = val.trim();
  const strippedUuid = s.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
    ''
  );
  for (const re of RAW_PII_PATTERNS) {
    if (re.test(strippedUuid)) {
      throw new ScheduledExportError('PII_LEAK_BLOCKED', `${label} contains raw PII pattern`);
    }
  }
  return s;
}

function parsePaiseExact(raw: unknown, fieldName: string): bigint {
  if (typeof raw === 'bigint') {
    if (raw < 0n) {
      throw new ScheduledExportError('INVALID_MONEY', `Negative BigInt paise on ${fieldName}`);
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!PAISE_STR_RE.test(t)) {
      throw new ScheduledExportError(
        'INVALID_MONEY',
        `Invalid unsigned integer paise string on ${fieldName}`
      );
    }
    return BigInt(t);
  }
  throw new ScheduledExportError(
    'INVALID_MONEY',
    `${fieldName} must be unsigned decimal string or bigint (JS number forbidden)`
  );
}

export function neutralizeFormulaCell(raw: string): string {
  const s = raw.replace(/\u0000/g, '');
  let neutralized = s.replace(EMBEDDED_LINE_FORMULA_RE, "$1'");
  if (FORMULA_PREFIX_RE.test(neutralized) || CTRL_LEADING_RE.test(neutralized)) {
    neutralized = neutralized.startsWith("'") ? neutralized : `'${neutralized}`;
  }
  return neutralized;
}

export function escapeRfc4180Field(raw: unknown): string {
  const str = neutralizeFormulaCell(String(raw ?? ''));
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function encodeRfc4180Csv(
  columns: readonly string[],
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>
): string {
  const headerLine = columns.map((c) => escapeRfc4180Field(c)).join(',');
  const dataLines = rows.map((row) =>
    columns.map((col) => escapeRfc4180Field(row[col] ?? '')).join(',')
  );
  return [headerLine, ...dataLines].join('\r\n') + '\r\n';
}

function resolveDistinctWorkerCount(row: ScheduledExportRowInput, idx: number): bigint {
  if (Array.isArray(row.distinctWorkerIds)) {
    const unique = new Set<string>();
    for (const id of row.distinctWorkerIds) {
      unique.add(assertCleanString(id, `rows[${idx}].distinctWorkerIds`).toLowerCase());
    }
    return BigInt(unique.size);
  }
  if (typeof row.distinctWorkerCount === 'bigint') {
    if (row.distinctWorkerCount < 0n) {
      throw new ScheduledExportError('INVALID_COHORT', `Negative distinctWorkerCount on row ${idx}`);
    }
    return row.distinctWorkerCount;
  }
  if (typeof row.distinctWorkerCount === 'number') {
    if (!Number.isSafeInteger(row.distinctWorkerCount) || row.distinctWorkerCount < 0) {
      throw new ScheduledExportError('INVALID_COHORT', `Invalid distinctWorkerCount on row ${idx}`);
    }
    return BigInt(row.distinctWorkerCount);
  }
  throw new ScheduledExportError(
    'MISSING_COHORT_COUNT',
    `AGGREGATE export row ${idx} requires distinctWorkerCount or distinctWorkerIds`
  );
}

function canonicalSortObject(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalSortObject);
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[k] = canonicalSortObject((value as Record<string, unknown>)[k]);
    }
    return sorted;
  }
  return value;
}

export function buildScheduledExportPackage(
  input: ScheduledExportInput
): ScheduledExportPackage {
  if (
    input.actorRole !== 'ADMIN' &&
    input.actorRole !== 'BUYER' &&
    input.actorRole !== 'AGENCY' &&
    input.actorRole !== 'WORKER'
  ) {
    throw new ScheduledExportError(
      'INVALID_ROLE',
      `actorRole must be ADMIN|BUYER|AGENCY|WORKER (got "${input.actorRole}")`
    );
  }
  if (!UUID_RE.test(input.tenantId?.trim() ?? '')) {
    throw new ScheduledExportError('INVALID_TENANT_ID', 'tenantId must be a valid UUID');
  }
  const exportId = assertCleanString(input.exportId, 'exportId');
  const reportKey = assertCleanString(input.reportKey, 'reportKey');
  const generatedAtIso = assertCleanString(input.generatedAtIso, 'generatedAtIso');
  if (Number.isNaN(Date.parse(generatedAtIso))) {
    throw new ScheduledExportError('INVALID_TIMESTAMP', 'generatedAtIso must be valid ISO-8601');
  }

  const kMin = input.kMin ?? M3_K_ANONYMITY_MIN;
  if (!Number.isSafeInteger(kMin) || kMin < M3_K_ANONYMITY_MIN) {
    throw new ScheduledExportError(
      'INVALID_K_THRESHOLD',
      `M3 privacy gate requires kMin >= ${M3_K_ANONYMITY_MIN}`
    );
  }

  const actorRole = input.actorRole as ExportActorRole;
  const tenantId = input.tenantId.trim().toLowerCase();
  const moneyTotalMap = new Map<string, bigint>();
  const amountKeysSet = new Set<string>();
  const metricKeysSet = new Set<string>();

  for (let i = 0; i < input.rows.length; i++) {
    const r = input.rows[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)) {
      throw new ScheduledExportError('INVALID_ROW', `rows[${i}] must be an object`);
    }
    if (!r.amountsPaise || typeof r.amountsPaise !== 'object' || Array.isArray(r.amountsPaise)) {
      throw new ScheduledExportError(
        'INVALID_ROW',
        `rows[${i}].amountsPaise must be an object`
      );
    }
    for (const key of Object.keys(r.amountsPaise)) {
      if (FORBIDDEN_PII_KEYS.has(key.toLowerCase())) {
        throw new ScheduledExportError('PII_LEAK_BLOCKED', `Forbidden PII key "${key}"`);
      }
      amountKeysSet.add(key);
    }
    if (r.metrics) {
      for (const [k, v] of Object.entries(r.metrics)) {
        if (FORBIDDEN_PII_KEYS.has(k.toLowerCase())) {
          throw new ScheduledExportError('PII_LEAK_BLOCKED', `Forbidden PII key "${k}"`);
        }
        if (typeof v === 'string') assertCleanString(v, `rows[${i}].metrics.${k}`);
        metricKeysSet.add(k);
      }
    }
  }

  const sortedAmountKeys = [...amountKeysSet].sort();
  const sortedMetricKeys = [...metricKeysSet].sort();

  let visibleRowCount = 0;
  let suppressedRowCount = 0;

  const processedRows: Array<Record<string, string | null>> = [];

  for (let i = 0; i < input.rows.length; i++) {
    const r = input.rows[i];
    const bucketKey = assertCleanString(r.bucketKey, `rows[${i}].bucketKey`);
    const cityCode = assertCleanString(r.cityCode, `rows[${i}].cityCode`);
    const roleTag = assertCleanString(r.roleTag, `rows[${i}].roleTag`);

    const parsedAmounts = new Map<string, bigint>();
    for (const ak of sortedAmountKeys) {
      if (ak in r.amountsPaise) {
        parsedAmounts.set(ak, parsePaiseExact(r.amountsPaise[ak], `rows[${i}].amountsPaise.${ak}`));
      }
    }

    let suppressed = false;
    let distinctCountStr = 'N/A';

    if (input.mode === 'AGGREGATE') {
      const workerCount = resolveDistinctWorkerCount(r, i);
      if (workerCount < BigInt(kMin)) {
        suppressed = true;
        distinctCountStr = SUPPRESSED_LOW_N_TOKEN;
      } else {
        distinctCountStr = workerCount.toString(10);
      }
    }

    const rowOut: Record<string, string | null> = {
      bucketKey,
      cityCode,
      roleTag,
      privacyStatus: suppressed ? 'SUPPRESSED_LOW_N' : 'VISIBLE',
      distinctWorkerCount: distinctCountStr,
    };

    if (suppressed) {
      suppressedRowCount += 1;
      for (const mk of sortedMetricKeys) {
        rowOut[mk] = input.format === 'CSV' ? SUPPRESSED_LOW_N_TOKEN : null;
      }
      for (const ak of sortedAmountKeys) {
        rowOut[ak] = input.format === 'CSV' ? SUPPRESSED_LOW_N_TOKEN : null;
      }
    } else {
      visibleRowCount += 1;
      for (const mk of sortedMetricKeys) {
        const val = r.metrics?.[mk];
        rowOut[mk] = val === undefined || val === null ? (input.format === 'CSV' ? '' : null) : String(val);
      }
      for (const ak of sortedAmountKeys) {
        const amt = parsedAmounts.get(ak) ?? 0n;
        moneyTotalMap.set(ak, (moneyTotalMap.get(ak) ?? 0n) + amt);
        rowOut[ak] = amt.toString(10);
      }
    }

    processedRows.push(rowOut);
  }

  const totalsPaise: Record<string, string> = {};
  for (const ak of sortedAmountKeys) {
    totalsPaise[ak] = (moneyTotalMap.get(ak) ?? 0n).toString(10);
  }

  const defaultColumns = [
    'bucketKey',
    'cityCode',
    'roleTag',
    'privacyStatus',
    'distinctWorkerCount',
    ...sortedMetricKeys,
    ...sortedAmountKeys,
  ];
  const columns = input.columns ? [...input.columns] : defaultColumns;

  let payload: string;
  if (input.format === 'CSV') {
    payload = encodeRfc4180Csv(columns, processedRows);
  } else {
    const jsonObj = canonicalSortObject({
      exportId,
      tenantId,
      actorRole,
      reportKey,
      mode: input.mode,
      generatedAtIso,
      kMinEnforced: kMin,
      totalsPaise,
      rows: processedRows,
    });
    payload = JSON.stringify(jsonObj, null, 2) + '\n';
  }

  const payloadBytes = Buffer.from(payload, 'utf8');
  const sha256Hex = crypto.createHash('sha256').update(payloadBytes).digest('hex');

  return {
    ok: true,
    format: input.format,
    mode: input.mode,
    payload,
    manifest: {
      exportId,
      tenantId,
      actorRole,
      reportKey,
      format: input.format,
      mode: input.mode,
      generatedAtIso,
      kMinEnforced: kMin,
      rowCount: processedRows.length,
      visibleRowCount,
      suppressedRowCount,
      totalsPaise,
      byteLength: payloadBytes.byteLength,
      sha256Hex,
    },
  };
}
