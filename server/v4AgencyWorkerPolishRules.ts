import crypto from 'node:crypto';

/**
 * AtithiOps V4 Static Polish Invariants Checker (AGENCY & WORKER Surfaces)
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Light Mode ONLY (forbids `dark:*`), WCAG 2.1 AA 44px/48px touch targets,
 *     zero worker fee / no wallet copy, anti-truncation on pay/shift numerals,
 *     and i18n `t(...)` key coverage across alerts/banners.
 *   - Uses Map / Set / Object.hasOwn ONLY — NEVER uses `key in obj`.
 *   - Comment-safe lexer ignores // and /* ... *\/ comments before scanning rules.
 *   - Zero secret or PII literals; zero swallowed catches.
 */

export type PolishSurfaceRole = 'AGENCY' | 'WORKER';

export type PolishRuleId =
  | 'DARK_MODE_CLASS_FORBIDDEN'
  | 'SUB_44PX_TAP_TARGET'
  | 'WORKER_FEE_OR_WALLET_VIOLATION'
  | 'CRITICAL_NUMERAL_TRUNCATED'
  | 'HARDCODED_ENGLISH_ALERT_NO_I18N';

export type PolishSeverity = 'ERROR' | 'WARNING';

export type PolishReportStatus = 'PASS' | 'WARN' | 'FAIL';

export interface PolishFinding {
  readonly filePath: string;
  readonly surface: PolishSurfaceRole;
  readonly ruleId: PolishRuleId;
  readonly severity: PolishSeverity;
  readonly line: number;
  readonly excerpt: string;
  readonly message: string;
}

export interface PolishAuditFileInput {
  readonly filePath: string;
  readonly surface: PolishSurfaceRole;
  readonly sourceCode: string;
}

export interface PolishAuditReport {
  readonly status: PolishReportStatus;
  readonly passed: boolean;
  readonly filesAudited: number;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly findings: readonly PolishFinding[];
  readonly reportDigestSha256: string;
}

export class AgencyWorkerPolishCheckerError extends Error {
  readonly code: 'INVALID_INPUT' | 'INVALID_SURFACE_ROLE';

  constructor(
    code: 'INVALID_INPUT' | 'INVALID_SURFACE_ROLE',
    message: string
  ) {
    super(message);
    this.name = 'AgencyWorkerPolishCheckerError';
    this.code = code;
  }
}

const VALID_SURFACES: ReadonlySet<string> = new Set(['AGENCY', 'WORKER']);

const DARK_CLASS_REGEX = /(?:^|[\s"'`])dark:[a-z0-9_-]+/i;
const SMALL_SIZE_TOKEN_REGEX =
  /\b(?:h-(?:[0-9]|10)|w-(?:[0-9]|10)|size-(?:[0-9]|10)|p-0|min-h-\[(?:[1-3]?[0-9]|4[0-3])px\]|min-w-\[(?:[1-3]?[0-9]|4[0-3])px\])\b/;
const INTERACTIVE_MARKER_REGEX =
  /<(?:button|a)\b|\brole\s*=\s*["']button["']|\bonClick\s*=/i;

const POSITIVE_TRUST_NEGATION_REGEX =
  /(?:₹\s*0|rs\.?\s*0|zero)\s*(?:worker\s*)?(?:platform\s*)?fee|no\s+wallet|zero\s+wallet/i;
const FORBIDDEN_FEE_OR_WALLET_REGEX =
  /\b(?:worker\s+wallet|wallet\s+balance|add\s+money\s+to\s+wallet|top\s*up\s+wallet|platform\s+fee|convenience\s+fee|service\s+charge|commission\s+deducted|wallet\s+deduction)\b/i;

const TRUNCATION_CLASS_REGEX = /\b(?:truncate|text-ellipsis|overflow-hidden)\b/;
const CRITICAL_NUMERAL_REGEX =
  /₹|\b(?:pay|wage|amount|shift|hours|paise|earning|payout|inr|salary)\b/i;

const ALERT_COMPONENT_OR_ATTR_REGEX =
  /(?:<(?:Alert|AlertBanner|Toast|Banner|Notice)\b[^>]*\b(?:title|message|description)\s*=\s*["']([A-Za-z][^"'{]{4,})["']|aria-label\s*=\s*["']([A-Za-z][^"'{]{4,})["']|\balert\s*\(\s*["']([A-Za-z][^"']{4,})["'])/;

/**
 * Strips // line comments and /* *\/ block comments while keeping string literals intact
 * and preserving exact line numbers (\n) for accurate finding reporting.
 */
function stripCommentsPreservingLines(source: string): string {
  let out = '';
  let i = 0;
  const len = source.length;
  let state:
    | 'CODE'
    | 'LINE_COMMENT'
    | 'BLOCK_COMMENT'
    | 'SINGLE_STR'
    | 'DOUBLE_STR'
    | 'TEMPLATE_STR' = 'CODE';

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (state === 'CODE') {
      if (ch === '/' && next === '/') {
        state = 'LINE_COMMENT';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'BLOCK_COMMENT';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === "'") {
        state = 'SINGLE_STR';
      } else if (ch === '"') {
        state = 'DOUBLE_STR';
      } else if (ch === '`') {
        state = 'TEMPLATE_STR';
      }
      out += ch;
      i += 1;
      continue;
    }

    if (state === 'LINE_COMMENT') {
      if (ch === '\n') {
        state = 'CODE';
        out += '\n';
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }

    if (state === 'BLOCK_COMMENT') {
      if (ch === '*' && next === '/') {
        state = 'CODE';
        out += '  ';
        i += 2;
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }

    // String / template literals: respect backslash escapes.
    if (ch === '\\' && i + 1 < len) {
      out += ch + next;
      i += 2;
      continue;
    }
    if (
      (state === 'SINGLE_STR' && ch === "'") ||
      (state === 'DOUBLE_STR' && ch === '"') ||
      (state === 'TEMPLATE_STR' && ch === '`')
    ) {
      state = 'CODE';
    }
    out += ch;
    i += 1;
  }

  return out;
}

function scanSingleFile(input: PolishAuditFileInput): PolishFinding[] {
  if (
    typeof input.filePath !== 'string' ||
    input.filePath.trim().length === 0 ||
    typeof input.sourceCode !== 'string'
  ) {
    throw new AgencyWorkerPolishCheckerError(
      'INVALID_INPUT',
      'Each audited entry requires non-empty filePath and string sourceCode.'
    );
  }
  if (!VALID_SURFACES.has(input.surface)) {
    throw new AgencyWorkerPolishCheckerError(
      'INVALID_SURFACE_ROLE',
      'Surface role must be strictly AGENCY or WORKER.'
    );
  }

  const filePath = input.filePath.trim();
  const surface = input.surface;
  const cleaned = stripCommentsPreservingLines(input.sourceCode);
  const lines = cleaned.split('\n');
  const findings: PolishFinding[] = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNo = idx + 1;
    const lineText = lines[idx];
    const trimmed = lineText.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const excerpt = trimmed.slice(0, 120);

    if (DARK_CLASS_REGEX.test(lineText)) {
      findings.push(
        Object.freeze({
          filePath,
          surface,
          ruleId: 'DARK_MODE_CLASS_FORBIDDEN',
          severity: 'ERROR',
          line: lineNo,
          excerpt,
          message:
            'Light Mode ONLY invariant violated: remove `dark:*` utility classes.',
        })
      );
    }

    if (
      INTERACTIVE_MARKER_REGEX.test(lineText) &&
      SMALL_SIZE_TOKEN_REGEX.test(lineText)
    ) {
      findings.push(
        Object.freeze({
          filePath,
          surface,
          ruleId: 'SUB_44PX_TAP_TARGET',
          severity: 'ERROR',
          line: lineNo,
          excerpt,
          message:
            'Interactive control violates >=44px (>=48px WORKER) touch-target minimum.',
        })
      );
    }

    // Check wallet / worker fee wording, allowing explicit ₹0 / No Wallet trust assertions.
    if (FORBIDDEN_FEE_OR_WALLET_REGEX.test(lineText)) {
      const sanitizedTrustPhrase = lineText.replace(
        POSITIVE_TRUST_NEGATION_REGEX,
        ''
      );
      if (FORBIDDEN_FEE_OR_WALLET_REGEX.test(sanitizedTrustPhrase)) {
        findings.push(
          Object.freeze({
            filePath,
            surface,
            ruleId: 'WORKER_FEE_OR_WALLET_VIOLATION',
            severity: 'ERROR',
            line: lineNo,
            excerpt,
            message:
              'Forbidden fee/wallet wording detected without ₹0 worker fee / No Wallet trust negation.',
          })
        );
      }
    }

    if (
      TRUNCATION_CLASS_REGEX.test(lineText) &&
      CRITICAL_NUMERAL_REGEX.test(lineText)
    ) {
      findings.push(
        Object.freeze({
          filePath,
          surface,
          ruleId: 'CRITICAL_NUMERAL_TRUNCATED',
          severity: 'ERROR',
          line: lineNo,
          excerpt,
          message:
            'Critical shift/pay numeral must never use `truncate` or `overflow-hidden`.',
        })
      );
    }

    const alertMatch = ALERT_COMPONENT_OR_ATTR_REGEX.exec(lineText);
    if (alertMatch && !/\bt\s*\(/.test(lineText)) {
      findings.push(
        Object.freeze({
          filePath,
          surface,
          ruleId: 'HARDCODED_ENGLISH_ALERT_NO_I18N',
          severity: 'WARNING',
          line: lineNo,
          excerpt,
          message:
            'Hardcoded English alert/banner string lacks `t(...)` i18n key hint for 5-locale coverage.',
        })
      );
    }
  }

  return findings;
}

export function auditAgencyWorkerPolish(
  filesOrDict:
    | readonly PolishAuditFileInput[]
    | Readonly<Record<string, Omit<PolishAuditFileInput, 'filePath'>>>
): PolishAuditReport {
  const fileInputs: PolishAuditFileInput[] = [];

  if (Array.isArray(filesOrDict)) {
    for (const item of filesOrDict) {
      fileInputs.push(item);
    }
  } else if (filesOrDict !== null && typeof filesOrDict === 'object') {
    const dict = filesOrDict as Record<string, unknown>;
    for (const key of Object.keys(dict).sort()) {
      if (!Object.hasOwn(dict, key)) {
        continue;
      }
      const entry = dict[key];
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new AgencyWorkerPolishCheckerError(
          'INVALID_INPUT',
          `Invalid polish entry for key "${key}".`
        );
      }
      const entryObj = entry as Record<string, unknown>;
      if (
        !Object.hasOwn(entryObj, 'surface') ||
        !Object.hasOwn(entryObj, 'sourceCode')
      ) {
        throw new AgencyWorkerPolishCheckerError(
          'INVALID_INPUT',
          `Entry "${key}" requires own properties surface and sourceCode.`
        );
      }
      fileInputs.push({
        filePath: key,
        surface: entryObj['surface'] as PolishSurfaceRole,
        sourceCode: entryObj['sourceCode'] as string,
      });
    }
  } else {
    throw new AgencyWorkerPolishCheckerError(
      'INVALID_INPUT',
      'Input must be a list of file snippets or a plain key-value map.'
    );
  }

  if (fileInputs.length === 0) {
    throw new AgencyWorkerPolishCheckerError(
      'INVALID_INPUT',
      'At least one TSX/CSS snippet must be provided for audit.'
    );
  }

  const allFindings: PolishFinding[] = [];
  const normalizedInputs = new Map<string, PolishAuditFileInput>();

  for (const item of fileInputs) {
    const findings = scanSingleFile(item);
    allFindings.push(...findings);
    normalizedInputs.set(`${item.surface}:${item.filePath.trim()}`, item);
  }

  allFindings.sort(
    (a, b) =>
      a.filePath.localeCompare(b.filePath) ||
      a.line - b.line ||
      a.ruleId.localeCompare(b.ruleId)
  );

  const errorCount = allFindings.filter((f) => f.severity === 'ERROR').length;
  const warningCount = allFindings.filter(
    (f) => f.severity === 'WARNING'
  ).length;
  const status: PolishReportStatus =
    errorCount > 0 ? 'FAIL' : warningCount > 0 ? 'WARN' : 'PASS';

  const canonical = [
    status,
    String(fileInputs.length),
    String(errorCount),
    String(warningCount),
    Array.from(normalizedInputs.keys())
      .sort()
      .map((k) => {
        const entry = normalizedInputs.get(k)!;
        const srcHash = crypto
          .createHash('sha256')
          .update(entry.sourceCode, 'utf8')
          .digest('hex');
        return `${k}=${srcHash}`;
      })
      .join(';'),
    allFindings
      .map((f) => `${f.filePath}:${f.line}:${f.ruleId}:${f.severity}`)
      .join(';'),
  ].join('|');

  const reportDigestSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    status,
    passed: errorCount === 0,
    filesAudited: fileInputs.length,
    errorCount,
    warningCount,
    findings: Object.freeze(allFindings),
    reportDigestSha256,
  });
}
