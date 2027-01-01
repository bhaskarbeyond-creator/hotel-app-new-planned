import crypto from 'node:crypto';

/**
 * AtithiOps V4 5-Locale Bundle Parity & Safety Checker
 *
 * Supported Locales: en (canonical source), te, hi, ta, kn
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Prototype-key safe: uses Map / Set / Object.hasOwn ONLY — never uses `key in obj`.
 *   - Preserves UTF-8 Unicode scripts (Telugu, Hindi, Tamil, Kannada) losslessly.
 *   - Detects MISSING_KEY, EXTRA_KEY, EMPTY_VALUE, PLACEHOLDER_MISMATCH,
 *     HTML_INJECTION_TAG, RAW_CONTROL_CHAR, and CURRENCY_FORMAT_WARNING ($ / USD).
 *   - Zero secret or PII literals; zero swallowed catches.
 */

export type SupportedLocale = 'en' | 'te' | 'hi' | 'ta' | 'kn';

export type LocaleIssueSeverity = 'ERROR' | 'WARNING';

export type LocaleIssueCode =
  | 'MISSING_KEY'
  | 'EXTRA_KEY'
  | 'EMPTY_VALUE'
  | 'PLACEHOLDER_MISMATCH'
  | 'HTML_INJECTION_TAG'
  | 'RAW_CONTROL_CHAR'
  | 'CURRENCY_FORMAT_WARNING';

export type LocaleCheckStatus = 'PASS' | 'WARN' | 'FAIL';

export type LocaleCheckerErrorCode =
  | 'INVALID_BUNDLE_INPUT'
  | 'MISSING_CANONICAL_LOCALE'
  | 'EMPTY_CANONICAL_BUNDLE'
  | 'INVALID_VALUE_TYPE';

export class LocaleParityCheckerError extends Error {
  readonly code: LocaleCheckerErrorCode;

  constructor(code: LocaleCheckerErrorCode, message: string) {
    super(message);
    this.name = 'LocaleParityCheckerError';
    this.code = code;
  }
}

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = Object.freeze([
  'en',
  'te',
  'hi',
  'ta',
  'kn',
]);

export type LocaleDictionaryInput = Record<string, string>;

export type LocaleBundlesInput = Readonly<
  Partial<Record<SupportedLocale, LocaleDictionaryInput>>
> &
  Readonly<Record<string, LocaleDictionaryInput | undefined>>;

export interface LocaleParityIssue {
  readonly locale: SupportedLocale;
  readonly key: string;
  readonly code: LocaleIssueCode;
  readonly severity: LocaleIssueSeverity;
  readonly detail: string;
}

export interface PerLocaleParitySummary {
  readonly locale: SupportedLocale;
  readonly status: LocaleCheckStatus;
  readonly canonicalKeyCount: number;
  readonly presentKeyCount: number;
  readonly translatedValidCount: number;
  readonly coveragePercent: number;
  readonly missingKeys: readonly string[];
  readonly extraKeys: readonly string[];
  readonly errorCount: number;
  readonly warningCount: number;
  readonly issues: readonly LocaleParityIssue[];
}

export interface LocaleParityReport {
  readonly canonicalLocale: 'en';
  readonly supportedLocales: readonly SupportedLocale[];
  readonly overallStatus: LocaleCheckStatus;
  readonly allLocales100PercentParity: boolean;
  readonly totalErrorCount: number;
  readonly totalWarningCount: number;
  readonly perLocale: Readonly<Record<SupportedLocale, PerLocaleParitySummary>>;
  readonly reportDigestSha256: string;
}

const PLACEHOLDER_REGEX =
  /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}|\{\s*([A-Za-z0-9_.-]+)\s*\}/g;
const HTML_TAG_OR_HANDLER_REGEX =
  /<\s*\/?\s*(?:script|iframe|object|embed|svg)\b|\bon(?:error|load|click|mouseover|focus|blur|submit)\s*=|javascript\s*:/i;
const RAW_CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const NON_INR_CURRENCY_REGEX = /\$|\bUSD\b/i;

function extractSafeDictionaryMap(
  rawDict: unknown,
  locale: SupportedLocale
): Map<string, string> {
  if (rawDict === null || typeof rawDict !== 'object' || Array.isArray(rawDict)) {
    throw new LocaleParityCheckerError(
      'INVALID_BUNDLE_INPUT',
      `Locale dictionary for "${locale}" must be a plain key-value object.`
    );
  }
  const obj = rawDict as Record<string, unknown>;
  const map = new Map<string, string>();
  const keys = Object.keys(obj).sort();
  for (const key of keys) {
    if (!Object.hasOwn(obj, key)) {
      continue;
    }
    const val = obj[key];
    if (typeof val !== 'string') {
      throw new LocaleParityCheckerError(
        'INVALID_VALUE_TYPE',
        `Translation value for locale "${locale}" key "${key}" must be a string.`
      );
    }
    map.set(key, val);
  }
  return map;
}

function extractPlaceholderMultiset(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  PLACEHOLDER_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = PLACEHOLDER_REGEX.exec(text);
  while (match !== null) {
    const token =
      match[1] !== undefined ? `double:${match[1]}` : `single:${match[2]}`;
    counts.set(token, (counts.get(token) ?? 0) + 1);
    match = PLACEHOLDER_REGEX.exec(text);
  }
  return counts;
}

function placeholdersMatch(
  expected: Map<string, number>,
  actual: Map<string, number>
): boolean {
  if (expected.size !== actual.size) {
    return false;
  }
  for (const [token, count] of expected.entries()) {
    if (actual.get(token) !== count) {
      return false;
    }
  }
  return true;
}

function formatPlaceholderSummary(tokens: Map<string, number>): string {
  if (tokens.size === 0) {
    return 'none';
  }
  return Array.from(tokens.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, count]) => `${k}x${count}`)
    .join(',');
}

export function checkLocaleBundleParity(
  bundles: LocaleBundlesInput
): LocaleParityReport {
  if (bundles === null || typeof bundles !== 'object' || Array.isArray(bundles)) {
    throw new LocaleParityCheckerError(
      'INVALID_BUNDLE_INPUT',
      'Locale bundles container must be an object.'
    );
  }

  const bundlesRecord = bundles as Record<string, unknown>;
  if (!Object.hasOwn(bundlesRecord, 'en') || bundlesRecord['en'] === undefined) {
    throw new LocaleParityCheckerError(
      'MISSING_CANONICAL_LOCALE',
      'Canonical "en" locale dictionary is required.'
    );
  }

  const dictionaries = new Map<SupportedLocale, Map<string, string>>();
  const enMap = extractSafeDictionaryMap(bundlesRecord['en'], 'en');
  if (enMap.size === 0) {
    throw new LocaleParityCheckerError(
      'EMPTY_CANONICAL_BUNDLE',
      'Canonical "en" locale dictionary cannot be empty.'
    );
  }
  dictionaries.set('en', enMap);

  for (const locale of SUPPORTED_LOCALES) {
    if (locale === 'en') continue;
    if (!Object.hasOwn(bundlesRecord, locale) || bundlesRecord[locale] === undefined) {
      dictionaries.set(locale, new Map<string, string>());
    } else {
      dictionaries.set(
        locale,
        extractSafeDictionaryMap(bundlesRecord[locale], locale)
      );
    }
  }

  const canonicalKeys = Array.from(enMap.keys()).sort();
  const canonicalPlaceholders = new Map<string, Map<string, number>>();
  for (const key of canonicalKeys) {
    const enVal = enMap.get(key) ?? '';
    canonicalPlaceholders.set(key, extractPlaceholderMultiset(enVal));
  }

  const summaryByLocale = new Map<SupportedLocale, PerLocaleParitySummary>();
  let totalErrorCount = 0;
  let totalWarningCount = 0;
  let allLocales100PercentParity = true;

  for (const locale of SUPPORTED_LOCALES) {
    const dict = dictionaries.get(locale) ?? new Map<string, string>();
    const missingKeys: string[] = [];
    const extraKeys: string[] = [];
    const issues: LocaleParityIssue[] = [];
    let translatedValidCount = 0;

    for (const key of canonicalKeys) {
      if (!dict.has(key)) {
        missingKeys.push(key);
        issues.push(
          Object.freeze({
            locale,
            key,
            code: 'MISSING_KEY',
            severity: 'ERROR',
            detail: `Key missing from "${locale}" bundle.`,
          })
        );
        continue;
      }

      const value = dict.get(key) ?? '';
      let hasBlockingForKey = false;

      if (value.trim().length === 0) {
        hasBlockingForKey = true;
        issues.push(
          Object.freeze({
            locale,
            key,
            code: 'EMPTY_VALUE',
            severity: 'ERROR',
            detail: `Translation value is empty or whitespace-only in "${locale}".`,
          })
        );
      }

      if (RAW_CONTROL_CHAR_REGEX.test(value)) {
        hasBlockingForKey = true;
        issues.push(
          Object.freeze({
            locale,
            key,
            code: 'RAW_CONTROL_CHAR',
            severity: 'ERROR',
            detail: `Contains forbidden ASCII control character in "${locale}".`,
          })
        );
      }

      if (HTML_TAG_OR_HANDLER_REGEX.test(value)) {
        hasBlockingForKey = true;
        issues.push(
          Object.freeze({
            locale,
            key,
            code: 'HTML_INJECTION_TAG',
            severity: 'ERROR',
            detail: `Contains unsafe HTML/script/event-handler sequence in "${locale}".`,
          })
        );
      }

      if (locale !== 'en') {
        const expectedPh =
          canonicalPlaceholders.get(key) ?? new Map<string, number>();
        const actualPh = extractPlaceholderMultiset(value);
        if (!placeholdersMatch(expectedPh, actualPh)) {
          hasBlockingForKey = true;
          issues.push(
            Object.freeze({
              locale,
              key,
              code: 'PLACEHOLDER_MISMATCH',
              severity: 'ERROR',
              detail: `Placeholder mismatch (expected [${formatPlaceholderSummary(expectedPh)}], got [${formatPlaceholderSummary(actualPh)}]).`,
            })
          );
        }
      }

      if (NON_INR_CURRENCY_REGEX.test(value)) {
        issues.push(
          Object.freeze({
            locale,
            key,
            code: 'CURRENCY_FORMAT_WARNING',
            severity: 'WARNING',
            detail: `Contains non-INR currency symbol or code ($ / USD) in "${locale}".`,
          })
        );
      }

      if (!hasBlockingForKey) {
        translatedValidCount += 1;
      }
    }

    for (const key of dict.keys()) {
      if (!enMap.has(key)) {
        extraKeys.push(key);
        issues.push(
          Object.freeze({
            locale,
            key,
            code: 'EXTRA_KEY',
            severity: 'WARNING',
            detail: `Orphan key present in "${locale}" but absent from canonical "en".`,
          })
        );
      }
    }

    missingKeys.sort();
    extraKeys.sort();
    issues.sort(
      (a, b) => a.key.localeCompare(b.key) || a.code.localeCompare(b.code)
    );

    const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
    const warningCount = issues.filter((i) => i.severity === 'WARNING').length;
    totalErrorCount += errorCount;
    totalWarningCount += warningCount;

    const coveragePercent =
      Math.round((translatedValidCount / canonicalKeys.length) * 10_000) / 100;
    const status: LocaleCheckStatus =
      errorCount > 0 ? 'FAIL' : warningCount > 0 ? 'WARN' : 'PASS';

    if (
      errorCount > 0 ||
      extraKeys.length > 0 ||
      translatedValidCount !== canonicalKeys.length
    ) {
      allLocales100PercentParity = false;
    }

    summaryByLocale.set(
      locale,
      Object.freeze({
        locale,
        status,
        canonicalKeyCount: canonicalKeys.length,
        presentKeyCount: dict.size,
        translatedValidCount,
        coveragePercent,
        missingKeys: Object.freeze(missingKeys),
        extraKeys: Object.freeze(extraKeys),
        errorCount,
        warningCount,
        issues: Object.freeze(issues),
      })
    );
  }

  const overallStatus: LocaleCheckStatus =
    totalErrorCount > 0 ? 'FAIL' : totalWarningCount > 0 ? 'WARN' : 'PASS';

  const canonicalDigestChunks: string[] = [
    overallStatus,
    String(allLocales100PercentParity),
    String(totalErrorCount),
    String(totalWarningCount),
  ];
  for (const locale of SUPPORTED_LOCALES) {
    const s = summaryByLocale.get(locale)!;
    const dict = dictionaries.get(locale)!;
    const sortedEntries = Array.from(dict.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const entryHash = crypto
      .createHash('sha256')
      .update(sortedEntries, 'utf8')
      .digest('hex');
    const issueDigest = s.issues
      .map((i) => `${i.key}:${i.code}:${i.severity}`)
      .join(',');
    canonicalDigestChunks.push(
      `${locale}:${s.status}:${s.coveragePercent}:${entryHash}:${issueDigest}`
    );
  }

  const reportDigestSha256 = crypto
    .createHash('sha256')
    .update(canonicalDigestChunks.join('|'), 'utf8')
    .digest('hex');

  const perLocaleRecord = Object.freeze(
    Object.fromEntries(summaryByLocale.entries())
  ) as Readonly<Record<SupportedLocale, PerLocaleParitySummary>>;

  return Object.freeze({
    canonicalLocale: 'en',
    supportedLocales: SUPPORTED_LOCALES,
    overallStatus,
    allLocales100PercentParity,
    totalErrorCount,
    totalWarningCount,
    perLocale: perLocaleRecord,
    reportDigestSha256,
  });
}
