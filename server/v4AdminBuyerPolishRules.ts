import { createHash } from 'node:crypto';

export type PolishRoleScope = 'ADMIN' | 'BUYER';
export type AtithiRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
export type SupportedLocale = 'en' | 'te' | 'hi' | 'ta' | 'kn';
export type PolishFileType = 'tsx' | 'css';
export type PolishSeverity = 'ERROR' | 'WARN';

export interface PolishLintInput {
  surfaceId: string;
  roleScope: PolishRoleScope;
  fileType?: PolishFileType;
  locale?: SupportedLocale;
  source: string;
  metadata?: Record<string, string>;
}

export interface PolishFinding {
  code: string;
  severity: PolishSeverity;
  line: number;
  snippet: string;
  message: string;
}

export interface PolishLintReport {
  surfaceId: string;
  roleScope: PolishRoleScope | 'INVALID';
  fileType: PolishFileType;
  locale: SupportedLocale;
  passed: boolean;
  errorCount: number;
  warningCount: number;
  findings: ReadonlyArray<PolishFinding>;
  reportSha256: string;
}

const ALLOWED_POLISH_ROLES = new Set<string>(['ADMIN', 'BUYER']);
const SUPPORTED_LOCALES = new Set<SupportedLocale>(['en', 'te', 'hi', 'ta', 'kn']);
const FORBIDDEN_PROTO_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

export function stripCommentsPreservingLines(
  source: string,
  fileType: PolishFileType,
): string {
  // Replace JSX comments {/* ... */}, CSS/JS block comments /* ... */, and TS line comments // ...
  // while keeping newline characters so line numbers remain 1-based and exact.
  let out = source;

  // 1. JSX comments {/* ... */}
  if (fileType === 'tsx') {
    out = out.replace(/\{\/\*[\s\S]*?\*\/\}/g, (match) =>
      match.replace(/[^\n]/g, ' '),
    );
  }

  // 2. CSS / TS block comments /* ... */
  out = out.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, ' '),
  );

  // 3. Single-line // comments in TSX/TS outside URLs like https:// or string literals
  if (fileType === 'tsx') {
    out = out
      .split('\n')
      .map((line) => {
        let inSingle = false;
        let inDouble = false;
        let inBacktick = false;
        for (let i = 0; i < line.length - 1; i += 1) {
          const ch = line[i];
          const prev = i > 0 ? line[i - 1] : '';
          if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') {
            inSingle = !inSingle;
          } else if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') {
            inDouble = !inDouble;
          } else if (ch === '`' && !inSingle && !inDouble && prev !== '\\') {
            inBacktick = !inBacktick;
          } else if (
            !inSingle &&
            !inDouble &&
            !inBacktick &&
            ch === '/' &&
            line[i + 1] === '/'
          ) {
            const head = line.slice(0, i);
            const tail = line.slice(i).replace(/./g, ' ');
            return head + tail;
          }
        }
        return line;
      })
      .join('\n');
  }

  return out;
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') {
      line += 1;
    }
  }
  return line;
}

function compactSnippet(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 96);
}

function extractTagAttr(tagSource: string, attrName: string): string | null {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const attrRe = new RegExp(
    `\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*["'\`]([^"'\`]*)["'\`]\\s*\\})`,
    'i',
  );
  const match = attrRe.exec(tagSource);
  if (match === null) {
    return null;
  }
  const value = match[1] ?? match[2] ?? match[3] ?? '';
  return value.trim();
}

function hasTextOrAccessibleChild(innerHtml: string): boolean {
  if (/\bsr-only\b/i.test(innerHtml)) {
    const srRe = /<[^>]*\bsr-only\b[^>]*>([\s\S]*?)<\/[^>]+>/i;
    const srMatch = srRe.exec(innerHtml);
    if (srMatch !== null && srMatch[1].replace(/<[^>]+>/g, '').trim().length > 0) {
      return true;
    }
  }
  // Remove child JSX tags (e.g., <svg .../>, <Icon ... />, <span></span>)
  const strippedTags = innerHtml.replace(/<[^>]+>/g, ' ').trim();
  // Remove simple JSX icon expressions like {icon} only if nothing readable?
  // Wait: readable text or {t('...')} counts as visible label!
  return strippedTags.length > 0;
}

// Returns true only when `max-w-full` is a token of the same className string as the match.
// A max-w-full on some other element within 80 characters must not suppress the overflow.
function hasEnclosingMaxWFull(source: string, index: number): boolean {
  const attr = 'className=';
  const attrAt = source.lastIndexOf(attr, index);
  if (attrAt < 0) return false;
  const quote = source[attrAt + attr.length];
  if (quote !== '"' && quote !== "'" && quote !== '`') return false;
  const close = source.indexOf(quote, attrAt + attr.length + 1);
  if (close < index) return false;
  const classes = source.slice(attrAt + attr.length + 1, close);
  return /(^|\s)max-w-full(\s|$)/.test(classes);
}

export function lintAdminBuyerPolish(input: PolishLintInput): PolishLintReport {
  const findings: PolishFinding[] = [];
  const surfaceId =
    typeof input.surfaceId === 'string' && input.surfaceId.trim().length > 0
      ? input.surfaceId.trim()
      : 'UNSPECIFIED_SURFACE';
  const fileType: PolishFileType = input.fileType === 'css' ? 'css' : 'tsx';
  const locale: SupportedLocale =
    typeof input.locale === 'string' &&
    SUPPORTED_LOCALES.has(input.locale as SupportedLocale)
      ? (input.locale as SupportedLocale)
      : 'en';

  const rawRole =
    typeof input.roleScope === 'string' ? input.roleScope.trim() : '';
  const roleScope: PolishRoleScope | 'INVALID' = ALLOWED_POLISH_ROLES.has(rawRole)
    ? (rawRole as PolishRoleScope)
    : 'INVALID';

  if (roleScope === 'INVALID') {
    findings.push({
      code: 'INVALID_POLISH_ROLE_SCOPE',
      severity: 'ERROR',
      line: 1,
      snippet: rawRole || '(empty)',
      message: 'Polish linter roleScope must strictly be ADMIN or BUYER.',
    });
  }

  // Prototype-key safety check on optional metadata record using Object.hasOwn
  if (input.metadata !== undefined && input.metadata !== null) {
    if (typeof input.metadata !== 'object' || Array.isArray(input.metadata)) {
      findings.push({
        code: 'INVALID_METADATA_OBJECT',
        severity: 'ERROR',
        line: 1,
        snippet: 'metadata',
        message: 'metadata must be a plain key-value object.',
      });
    } else {
      for (const key of Object.keys(input.metadata)) {
        if (FORBIDDEN_PROTO_KEYS.has(key)) {
          findings.push({
            code: 'UNSAFE_METADATA_KEY',
            severity: 'ERROR',
            line: 1,
            snippet: key,
            message: 'Prototype pollution key rejected in metadata.',
          });
          continue;
        }
        if (!Object.hasOwn(input.metadata, key)) {
          findings.push({
            code: 'UNOWNED_METADATA_KEY',
            severity: 'ERROR',
            line: 1,
            snippet: key,
            message: 'Inherited metadata property rejected.',
          });
        }
      }
    }
  }

  const rawSource = typeof input.source === 'string' ? input.source : '';
  const cleanSource = stripCommentsPreservingLines(rawSource, fileType);

  // 1. Light Mode ONLY — forbid dark: Tailwind utility classes & .dark CSS selectors
  const darkUtilityRe = /(?:^|[\s"'`{])(dark:[a-zA-Z0-9_/:.-]+)/g;
  let match: RegExpExecArray | null = null;
  while ((match = darkUtilityRe.exec(cleanSource)) !== null) {
    findings.push({
      code: 'NO_DARK_MODE',
      severity: 'ERROR',
      line: lineNumberAt(cleanSource, match.index),
      snippet: compactSnippet(match[1]),
      message: 'Light Mode only: dark:* utility classes are strictly forbidden.',
    });
  }

  const darkSelectorRe = /(?:^|[\s,{])\.dark(?:\b|[\s.:#>+~])/g;
  while ((match = darkSelectorRe.exec(cleanSource)) !== null) {
    findings.push({
      code: 'NO_DARK_MODE',
      severity: 'ERROR',
      line: lineNumberAt(cleanSource, match.index),
      snippet: '.dark',
      message: 'Light Mode only: .dark CSS selectors are strictly forbidden.',
    });
  }

  // 2. Hardcoded $ / USD currency warning
  const usdRe = /(?:\$\s*\d[\d,.]*|\bUSD\b)/g;
  while ((match = usdRe.exec(cleanSource)) !== null) {
    // Ignore template literal interpolations like ${...}
    if (cleanSource.slice(match.index, match.index + 2) === '${') {
      continue;
    }
    findings.push({
      code: 'USD_CURRENCY_LITERAL',
      severity: 'WARN',
      line: lineNumberAt(cleanSource, match.index),
      snippet: compactSnippet(match[0]),
      message: 'Use BigInt INR (₹) formatting instead of hardcoded $ or USD.',
    });
  }

  // 3. Wide fixed pixel widths > 375px without responsive cap / breakpoint prefix
  const twWideWidthRe =
    /\b(?:(sm:|md:|lg:|xl:|2xl:))?(?:w|min-w)-\[(\d+)px\]/g;
  while ((match = twWideWidthRe.exec(cleanSource)) !== null) {
    const breakpointPrefix = match[1];
    const px = Number(match[2]);
    if (breakpointPrefix === undefined && px > 375) {
      // Check nearby class context for max-w-full / w-full fallback
      const windowStart = Math.max(0, match.index - 80);
      const windowEnd = Math.min(cleanSource.length, match.index + 80);
      const context = cleanSource.slice(windowStart, windowEnd);
      if (!hasEnclosingMaxWFull(cleanSource, match.index)) {
        findings.push({
          code: 'WIDE_FIXED_WIDTH_OVERFLOW',
          severity: 'ERROR',
          line: lineNumberAt(cleanSource, match.index),
          snippet: compactSnippet(match[0]),
          message: `Fixed width ${px}px exceeds 375px mobile viewport without responsive prefix or max-w-full.`,
        });
      }
    }
  }

  const cssWideWidthRe = /\b(?:min-)?width\s*:\s*(\d+)px\s*;?/gi;
  while ((match = cssWideWidthRe.exec(cleanSource)) !== null) {
    const px = Number(match[1]);
    if (px > 375) {
      const windowStart = Math.max(0, match.index - 80);
      const windowEnd = Math.min(cleanSource.length, match.index + 100);
      const context = cleanSource.slice(windowStart, windowEnd);
      if (!/\bmax-width\s*:\s*100%/i.test(context)) {
        findings.push({
          code: 'WIDE_FIXED_WIDTH_OVERFLOW',
          severity: 'ERROR',
          line: lineNumberAt(cleanSource, match.index),
          snippet: compactSnippet(match[0]),
          message: `CSS width ${px}px exceeds 375px mobile viewport without max-width: 100%.`,
        });
      }
    }
  }

  if (fileType === 'tsx') {
    // 4. <nav> landmark must have non-empty unique aria-label / aria-labelledby
    const seenNavLabels = new Set<string>();
    const navRe = /<nav\b([^>]*)>/gi;
    while ((match = navRe.exec(cleanSource)) !== null) {
      const attrs = match[1];
      const ariaLabel = extractTagAttr(attrs, 'aria-label');
      const ariaLabelledBy = extractTagAttr(attrs, 'aria-labelledby');
      const effectiveLabel = ariaLabel ?? ariaLabelledBy ?? '';

      if (effectiveLabel.length === 0) {
        findings.push({
          code: 'UNLABELED_NAV_LANDMARK',
          severity: 'ERROR',
          line: lineNumberAt(cleanSource, match.index),
          snippet: compactSnippet(match[0]),
          message: '<nav> landmark must define a non-empty aria-label or aria-labelledby.',
        });
      } else {
        const normalized = effectiveLabel.toLowerCase();
        if (seenNavLabels.has(normalized)) {
          findings.push({
            code: 'DUPLICATE_NAV_LABEL',
            severity: 'ERROR',
            line: lineNumberAt(cleanSource, match.index),
            snippet: compactSnippet(match[0]),
            message: `Duplicate <nav> aria-label "${effectiveLabel}" impairs landmark navigation.`,
          });
        } else {
          seenNavLabels.add(normalized);
        }
      }
    }

    // 5. Icon-only <button> must have aria-label / aria-labelledby / sr-only / text
    const selfClosingBtnRe = /<button\b([^>]*)\/>/gi;
    while ((match = selfClosingBtnRe.exec(cleanSource)) !== null) {
      const attrs = match[1];
      const ariaLabel = extractTagAttr(attrs, 'aria-label');
      const ariaLabelledBy = extractTagAttr(attrs, 'aria-labelledby');
      if (!ariaLabel && !ariaLabelledBy) {
        findings.push({
          code: 'ICON_BUTTON_MISSING_LABEL',
          severity: 'ERROR',
          line: lineNumberAt(cleanSource, match.index),
          snippet: compactSnippet(match[0]),
          message: 'Self-closing/icon-only <button> requires aria-label or aria-labelledby.',
        });
      }
    }

    const blockBtnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
    while ((match = blockBtnRe.exec(cleanSource)) !== null) {
      const attrs = match[1];
      // Skip if matched slash before > (already handled above)
      if (attrs.trimEnd().endsWith('/')) {
        continue;
      }
      const inner = match[2];
      const ariaLabel = extractTagAttr(attrs, 'aria-label');
      const ariaLabelledBy = extractTagAttr(attrs, 'aria-labelledby');
      if (!ariaLabel && !ariaLabelledBy && !hasTextOrAccessibleChild(inner)) {
        findings.push({
          code: 'ICON_BUTTON_MISSING_LABEL',
          severity: 'ERROR',
          line: lineNumberAt(cleanSource, match.index),
          snippet: compactSnippet(match[0]),
          message: 'Icon-only <button> must include aria-label, aria-labelledby, or .sr-only text.',
        });
      }
    }

    // 6. Dead buttons & empty click stubs / lowercase onclick / href="#"
    const deadClickRe =
      /(?:\bonClick\s*=\s*\{\s*\(\s*\)\s*=>\s*(?:\{\s*\}|null|undefined|void\s+0)\s*\}|\bonclick\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\})|\bhref\s*=\s*(?:"#"|'#'|"javascript:void\(0\)"|'javascript:void\(0\)'))/g;
    while ((match = deadClickRe.exec(cleanSource)) !== null) {
      findings.push({
        code: 'DEAD_ONCLICK_STUB',
        severity: 'ERROR',
        line: lineNumberAt(cleanSource, match.index),
        snippet: compactSnippet(match[0]),
        message: 'Dead button/link stub detected; wire a real action or mark disabled with reason.',
      });
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  for (const f of findings) {
    if (f.severity === 'ERROR') {
      errorCount += 1;
    } else {
      warningCount += 1;
    }
  }

  const passed = errorCount === 0;
  const sourceSha256 = createHash('sha256')
    .update(cleanSource, 'utf8')
    .digest('hex');

  const canonicalReport = JSON.stringify({
    schema: 'atithiops.v4.admin_buyer_polish_report',
    surfaceId,
    roleScope,
    fileType,
    locale,
    passed,
    errorCount,
    warningCount,
    sourceSha256,
    findings: findings.map((f) => ({
      code: f.code,
      severity: f.severity,
      line: f.line,
      snippet: f.snippet,
    })),
  });

  const reportSha256 = createHash('sha256')
    .update(canonicalReport, 'utf8')
    .digest('hex');

  return {
    surfaceId,
    roleScope,
    fileType,
    locale,
    passed,
    errorCount,
    warningCount,
    findings,
    reportSha256,
  };
}
