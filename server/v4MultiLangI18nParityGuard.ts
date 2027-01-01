/**
 * AtithiOps V4 — 5-Language (`en`, `te`, `hi`, `ta`, `kn`) i18n Parity & Copy-Safety Verifier
 *
 * Pure zero-dependency TypeScript guard enforcing:
 *   1. 100% key parity across `en`, `te`, `hi`, `ta`, `kn` (missing keys, extra keys,
 *      empty/whitespace-only values, malformed leaf types).
 *   2. Exact ICU interpolation placeholder parity (`{count}`, `{amount}`, `{name}`,
 *      including balanced brace checks and nested ICU plural/select clauses).
 *   3. Fail-closed copy-safety hygiene rejecting raw HTML/`<script>`/`javascript:` tags,
 *      Light-Mode-violating `dark:*` Tailwind class strings, and Pan-India-breaking
 *      single-city/state lock regressions (e.g., `only in Hyderabad`, `Telangana only`).
 */

export const REQUIRED_I18N_LOCALES = ['en', 'te', 'hi', 'ta', 'kn'] as const;
export type SupportedI18nLocale = (typeof REQUIRED_I18N_LOCALES)[number];

export type I18nViolationCode =
  | 'INVALID_DICTIONARY'
  | 'MISSING_LOCALE'
  | 'UNSUPPORTED_LOCALE'
  | 'MISSING_KEY'
  | 'EXTRA_KEY'
  | 'EMPTY_VALUE'
  | 'UNBALANCED_ICU_BRACES'
  | 'PLACEHOLDER_MISMATCH'
  | 'FORBIDDEN_HTML_OR_SCRIPT'
  | 'FORBIDDEN_DARK_MODE_CLASS'
  | 'SINGLE_CITY_LOCK_REGRESSION';

export interface I18nViolation {
  code: I18nViolationCode;
  locale: string;
  key: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface I18nAuditReport {
  ok: boolean;
  localesChecked: SupportedI18nLocale[];
  totalBaselineKeys: number;
  issues: I18nViolation[];
}

export class I18nParityError extends Error {
  readonly code = 'I18N_PARITY_VIOLATION' as const;
  readonly issues: readonly I18nViolation[];

  constructor(issues: readonly I18nViolation[]) {
    const summary = issues
      .slice(0, 5)
      .map((i) => `[${i.locale}] ${i.key}: ${i.code}`)
      .join('; ');
    super(`i18n parity/copy-safety verification failed (${issues.length} issues): ${summary}`);
    this.name = 'I18nParityError';
    this.issues = issues;
  }
}

export type NestedLocaleDict = {
  [key: string]: string | NestedLocaleDict;
};

const REQUIRED_LOCALE_SET = new Set<string>(REQUIRED_I18N_LOCALES);
const INVISIBLE_OR_WHITESPACE_RE = /^[\s\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]*$/;
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

// Copy safety detectors
const RAW_HTML_TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9-]{0,30}(?:\s+[^>]*)?\/?>/;
const SCRIPT_OR_URI_RE = /(?:javascript\s*:|<script\b|<\/script>|on(?:error|load|click|mouseover)\s*=)/i;
const DARK_CLASS_RE = /(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]./-]+/;

const SINGLE_CITY_LOCK_PATTERNS: readonly RegExp[] = [
  /\bonly\s+in\s+(?:hyderabad|telangana|secunderabad|bengaluru|bangalore|chennai|mumbai|delhi|pune)\b/i,
  /\b(?:hyderabad|telangana|secunderabad)\s+only\b/i,
  /\bexclusive(?:ly)?\s+(?:to|in|for)\s+(?:hyderabad|telangana|secunderabad)\b/i,
  /\brestricted\s+to\s+(?:hyderabad|telangana|secunderabad)\b/i,
  /\bavailable\s+solely\s+in\s+(?:hyderabad|telangana)\b/i,
  /హైదరాబాద్[‌లో\s]*మాత్రమే/u,
  /తెలంగాణ[లో\s]*మాత్రమే/u,
  /केवल\s+(?:हैदराबाद|तेलंगाना)/u,
  /(?:हैदराबाद|तेलंगाना)\s+में\s+ही/u,
  /ஹைதராபாத்(?:தில்)?\s*மட்டும்/u,
  /ಹೈದರಾಬಾದ್(?:‌ನಲ್ಲಿ|ನಲ್ಲಿ)?\s*ಮಾತ್ರ/u,
];

const ICU_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_.]*$/;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (val === null || typeof val !== 'object' || Array.isArray(val)) {
    return false;
  }
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function flattenDictionary(
  input: unknown,
  locale: string,
  issues: I18nViolation[]
): Record<string, string> {
  const flat: Record<string, string> = {};
  if (!isPlainObject(input)) {
    issues.push({
      code: 'INVALID_DICTIONARY',
      locale,
      key: '$',
      message: `Dictionary for locale "${locale}" must be a plain object.`,
    });
    return flat;
  }

  const seen = new WeakSet<object>();

  const walk = (node: Record<string, unknown>, prefix: string): void => {
    if (seen.has(node)) {
      issues.push({
        code: 'INVALID_DICTIONARY',
        locale,
        key: prefix || '$',
        message: `Circular reference inside "${locale}" dictionary.`,
      });
      return;
    }
    seen.add(node);

    try {
      for (const rawKey of Object.keys(node)) {
        const nextKey = prefix ? `${prefix}.${rawKey}` : rawKey;
        const val = node[rawKey];

        if (typeof val === 'string') {
          flat[nextKey] = val;
        } else if (isPlainObject(val)) {
          walk(val, nextKey);
        } else {
          issues.push({
            code: 'INVALID_DICTIONARY',
            locale,
            key: nextKey,
            message: `Translation value at "${nextKey}" (${locale}) must be a string or nested object.`,
          });
        }
      }
    } finally {
      seen.delete(node);
    }
  };

  walk(input, '');
  return flat;
}

const ICU_BRANCHED_TYPES = new Set(['plural', 'select', 'selectordinal']);

/**
 * Parses balanced `{...}` ICU placeholders (supports `{name}`, `{amount}`, `{amount, number}`,
 * and nested `{count, plural, one {...} other {...}}`). Fails closed on unbalanced or empty braces.
 */
export function extractIcuPlaceholders(template: string):
  | { ok: true; placeholders: string[] }
  | { ok: false; reason: string } {
  const names = new Set<string>();
  const len = template.length;

  const parseArgument = (openBraceIdx: number): { endIdx: number } | { error: string } => {
    let i = openBraceIdx + 1;
    let identBuf = '';

    while (i < len) {
      const ch = template[i];
      if (ch === '{') {
        return { error: 'Unexpected nested "{" inside ICU placeholder identifier.' };
      }
      if (ch === '}' || ch === ',') {
        break;
      }
      identBuf += ch;
      i += 1;
    }

    if (i >= len) {
      return { error: 'Unclosed "{" placeholder brace in translation string.' };
    }

    const ident = identBuf.trim();
    if (!ICU_IDENT_RE.test(ident)) {
      return { error: `Malformed or empty ICU placeholder "${identBuf}".` };
    }
    names.add(ident);

    if (template[i] === '}') {
      return { endIdx: i };
    }

    // Comma encountered: read formatter type up to next `,` or `}`
    i += 1;
    let typeBuf = '';
    while (i < len && template[i] !== ',' && template[i] !== '}' && template[i] !== '{') {
      typeBuf += template[i];
      i += 1;
    }
    if (i >= len) {
      return { error: 'Unclosed ICU format expression.' };
    }
    if (template[i] === '{') {
      return { error: 'Unexpected "{" inside ICU format type.' };
    }
    const argType = typeBuf.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]*$/.test(argType)) {
      return { error: `Invalid ICU argument type "${typeBuf.trim()}".` };
    }

    if (template[i] === '}') {
      return { endIdx: i };
    }

    // After type comma: either plural/select option branches (`one {...}`) or simple format style
    i += 1;
    if (ICU_BRANCHED_TYPES.has(argType)) {
      while (i < len) {
        const ch = template[i];
        if (ch === "'" && i + 1 < len && (template[i + 1] === '{' || template[i + 1] === '}')) {
          i += 2;
          continue;
        }
        if (ch === '{') {
          const bodyRes = parseMessage(i + 1, true);
          if ('error' in bodyRes) return bodyRes;
          i = bodyRes.endIdx + 1;
          continue;
        }
        if (ch === '}') {
          return { endIdx: i };
        }
        i += 1;
      }
      return { error: `Unclosed ICU ${argType} expression.` };
    }

    // Simple ICU formatter style (e.g., `{amount, number, currency}`)
    while (i < len) {
      const ch = template[i];
      if (ch === "'" && i + 1 < len && (template[i + 1] === '{' || template[i + 1] === '}')) {
        i += 2;
        continue;
      }
      if (ch === '{') {
        return { error: `Unexpected "{" inside ICU ${argType} style.` };
      }
      if (ch === '}') {
        return { endIdx: i };
      }
      i += 1;
    }
    return { error: `Unclosed ICU ${argType} expression.` };
  };

  const parseMessage = (
    startIdx: number,
    stopOnCloseBrace: boolean
  ): { endIdx: number } | { error: string } => {
    let i = startIdx;
    while (i < len) {
      const ch = template[i];
      if (ch === "'" && i + 1 < len && (template[i + 1] === '{' || template[i + 1] === '}')) {
        i += 2;
        continue;
      }
      if (ch === '}') {
        if (stopOnCloseBrace) {
          return { endIdx: i };
        }
        return { error: 'Unmatched closing "}" brace in translation string.' };
      }
      if (ch === '{') {
        const argRes = parseArgument(i);
        if ('error' in argRes) return argRes;
        i = argRes.endIdx + 1;
        continue;
      }
      i += 1;
    }
    if (stopOnCloseBrace) {
      return { error: 'Unclosed "{" block inside ICU branch body.' };
    }
    return { endIdx: len };
  };

  const res = parseMessage(0, false);
  if ('error' in res) {
    return { ok: false, reason: res.error };
  }

  return { ok: true, placeholders: [...names].sort() };
}

function checkCopySafety(
  locale: string,
  key: string,
  value: string,
  issues: I18nViolation[]
): void {
  if (INVISIBLE_OR_WHITESPACE_RE.test(value) || CONTROL_CHAR_RE.test(value)) {
    issues.push({
      code: 'EMPTY_VALUE',
      locale,
      key,
      message: `Translation for "${key}" (${locale}) is empty, whitespace-only, or contains control chars.`,
    });
    return;
  }

  if (RAW_HTML_TAG_RE.test(value) || SCRIPT_OR_URI_RE.test(value)) {
    issues.push({
      code: 'FORBIDDEN_HTML_OR_SCRIPT',
      locale,
      key,
      message: `Translation for "${key}" (${locale}) contains forbidden HTML, <script>, or javascript: URI markup.`,
    });
  }

  if (DARK_CLASS_RE.test(value)) {
    issues.push({
      code: 'FORBIDDEN_DARK_MODE_CLASS',
      locale,
      key,
      message: `Translation for "${key}" (${locale}) contains forbidden "dark:" Tailwind class token (Light Mode only).`,
    });
  }

  for (const lockPattern of SINGLE_CITY_LOCK_PATTERNS) {
    if (lockPattern.test(value)) {
      issues.push({
        code: 'SINGLE_CITY_LOCK_REGRESSION',
        locale,
        key,
        message: `Translation for "${key}" (${locale}) contains a forbidden single-city/state lock phrase.`,
      });
      break;
    }
  }
}

/**
 * Verifies 100% key parity, ICU interpolation placeholder parity, and copy-safety
 * invariants across all 5 required locales (`en`, `te`, `hi`, `ta`, `kn`).
 */
export function auditI18nDictionaries(
  dictionaries: Partial<Record<SupportedI18nLocale | string, NestedLocaleDict | Record<string, string>>>
): I18nAuditReport {
  const issues: I18nViolation[] = [];

  if (!isPlainObject(dictionaries)) {
    return {
      ok: false,
      localesChecked: [],
      totalBaselineKeys: 0,
      issues: [
        {
          code: 'INVALID_DICTIONARY',
          locale: '$',
          key: '$',
          message: 'Top-level dictionaries bundle must be a plain object keyed by locale.',
        },
      ],
    };
  }

  for (const locKey of Object.keys(dictionaries)) {
    if (!REQUIRED_LOCALE_SET.has(locKey)) {
      issues.push({
        code: 'UNSUPPORTED_LOCALE',
        locale: locKey,
        key: '$',
        message: `Unsupported locale key "${locKey}"; required set is strictly ${REQUIRED_I18N_LOCALES.join(', ')}.`,
      });
    }
  }

  const flattenedByLocale = new Map<SupportedI18nLocale, Record<string, string>>();
  const presentLocales: SupportedI18nLocale[] = [];

  for (const locale of REQUIRED_I18N_LOCALES) {
    if (!Object.prototype.hasOwnProperty.call(dictionaries, locale) || dictionaries[locale] === undefined) {
      issues.push({
        code: 'MISSING_LOCALE',
        locale,
        key: '$',
        message: `Required locale "${locale}" dictionary is missing.`,
      });
      continue;
    }
    presentLocales.push(locale);
    flattenedByLocale.set(locale, flattenDictionary(dictionaries[locale], locale, issues));
  }

  const enDict = flattenedByLocale.get('en') ?? {};
  const enKeys = Object.keys(enDict).sort();

  // Check copy safety & ICU placeholder parity for English baseline first
  const baselinePlaceholders = new Map<string, string[]>();
  for (const key of enKeys) {
    const val = enDict[key];
    checkCopySafety('en', key, val, issues);
    const icu = extractIcuPlaceholders(val);
    if (!icu.ok) {
      issues.push({
        code: 'UNBALANCED_ICU_BRACES',
        locale: 'en',
        key,
        message: `Invalid ICU placeholder syntax in en.${key}: ${icu.reason}`,
      });
    } else {
      baselinePlaceholders.set(key, icu.placeholders);
    }
  }

  // Reconcile every non-English required locale against `en`
  for (const locale of REQUIRED_I18N_LOCALES) {
    if (locale === 'en') continue;
    const dict = flattenedByLocale.get(locale);
    if (!dict) continue;

    for (const key of enKeys) {
      if (!Object.prototype.hasOwnProperty.call(dict, key)) {
        issues.push({
          code: 'MISSING_KEY',
          locale,
          key,
          message: `Locale "${locale}" is missing translation key "${key}".`,
        });
        continue;
      }

      const translated = dict[key];
      checkCopySafety(locale, key, translated, issues);

      const icu = extractIcuPlaceholders(translated);
      if (!icu.ok) {
        issues.push({
          code: 'UNBALANCED_ICU_BRACES',
          locale,
          key,
          message: `Invalid ICU placeholder syntax in ${locale}.${key}: ${icu.reason}`,
        });
        continue;
      }

      const expected = baselinePlaceholders.get(key);
      if (expected) {
        const expectedSet = new Set(expected);
        const actualSet = new Set(icu.placeholders);
        const missing = expected.filter((p) => !actualSet.has(p));
        const extra = icu.placeholders.filter((p) => !expectedSet.has(p));
        if (missing.length > 0 || extra.length > 0) {
          issues.push({
            code: 'PLACEHOLDER_MISMATCH',
            locale,
            key,
            message: `ICU placeholder mismatch in ${locale}.${key} (expected [${expected.join(', ')}], got [${icu.placeholders.join(', ')}]).`,
            details: { expected, actual: icu.placeholders, missing, extra },
          });
        }
      }
    }

    for (const key of Object.keys(dict).sort()) {
      if (!Object.prototype.hasOwnProperty.call(enDict, key)) {
        issues.push({
          code: 'EXTRA_KEY',
          locale,
          key,
          message: `Locale "${locale}" has orphan key "${key}" absent from English baseline.`,
        });
        checkCopySafety(locale, key, dict[key], issues);
      }
    }
  }

  return {
    ok: issues.length === 0,
    localesChecked: presentLocales,
    totalBaselineKeys: enKeys.length,
    issues,
  };
}

export function assertValidI18nDictionaries(
  dictionaries: Parameters<typeof auditI18nDictionaries>[0]
): I18nAuditReport {
  const report = auditI18nDictionaries(dictionaries);
  if (!report.ok) {
    throw new I18nParityError(report.issues);
  }
  return report;
}
