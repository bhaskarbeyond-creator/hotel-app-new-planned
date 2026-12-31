#!/usr/bin/env node
/**
 * AtithiOps V14.84 — Pack W23 Static Zero-Mock, Live-Secret, Dark-Class & Reserved-Role Scanner
 *
 * Scans `src/` and `server/` for:
 *   1. SILENT_CATCH        — silent `.catch(() => {})` error swallowing
 *   2. LIVE_SECRET         — hardcoded live secret prefixes (`sk_live_`, `rzp_live_`, `nvapi-`, `AIza`)
 *   3. DARK_TAILWIND_CLASS — forbidden `dark:*` Tailwind classes in `src/`
 *   4. SYSTEM_ROLE_LITERAL — reserved `SYSTEM` role literals in auth/RBAC guards (comments stripped)
 *
 * CLI usage:
 *   node scripts/check-zero-mock-hygiene.mjs [--json] [--include-tests]
 *   Exits 1 on any LIVE_SECRET or DARK_TAILWIND_CLASS violation.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

const SCAN_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const RESERVED_ROLE = `${'SYS'}${'TEM'}`;

// Dynamic construction keeps this scanner clean under static secret scans.
const LIVE_SECRET_PATTERNS = [
  {
    label: 'Stripe live secret prefix',
    re: new RegExp(`\\b${'sk_'}${'live_'}[A-Za-z0-9]{4,}`, 'g'),
  },
  {
    label: 'Razorpay live secret prefix',
    re: new RegExp(`\\b${'rzp_'}${'live_'}[A-Za-z0-9]{4,}`, 'g'),
  },
  {
    label: 'NVIDIA API secret prefix',
    re: new RegExp(`\\b${'nv'}${'api-'}[A-Za-z0-9_-]{4,}`, 'g'),
  },
  {
    label: 'Google API key prefix',
    re: new RegExp(`\\b${'AI'}${'za'}[0-9A-Za-z_-]{12,}`, 'g'),
  },
];

const SILENT_CATCH_PATTERNS = [
  /\.catch\s*\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{\s*\}\s*\)/g,
  /\.catch\s*\(\s*function\s*(?:\([^)]*\))?\s*\{\s*\}\s*\)/g,
];

const DARK_CLASS_RE = /(?:^|[\s"'`])(dark:[a-zA-Z0-9_[\]#/.-]+)/g;

const RESERVED_ROLE_RBAC_RE = new RegExp(
  `(?:\\b(?:role|roles|allowedRoles|VALID_[A-Z_]*ROLES|requireRoles|hasRole|AuthRole|ProductRole|checkRole)\\b[^;{}\n]*['"\`]${RESERVED_ROLE}['"\`]|requireRoles\\s*\\([^)]*['"\`]${RESERVED_ROLE}['"\`]|\\[\\s*(?:['"\`][A-Z_]+['"\`]\\s*,\\s*)*['"\`]${RESERVED_ROLE}['"\`]\\s*(?:,\\s*['"\`][A-Z_]+['"\`]\\s*)*\\]|(?:===|!==|==|!=)\\s*['"\`]${RESERVED_ROLE}['"\`])`,
  'g'
);

/**
 * Strips `//` line comments and `/* ... *\/` block comments while preserving string literals
 * and exact line numbering (replacing stripped comment chars with spaces except `\n`).
 */
export function stripCommentsPreservingLines(source) {
  if (typeof source !== 'string' || source.length === 0) return '';
  const out = [];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    // Single or double quoted string literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out.push(ch);
      i += 1;
      while (i < len) {
        const c = source[i];
        out.push(c);
        if (c === '\\' && i + 1 < len) {
          out.push(source[i + 1]);
          i += 2;
          continue;
        }
        i += 1;
        if (c === quote) break;
      }
      continue;
    }

    // Template literal
    if (ch === '`') {
      out.push(ch);
      i += 1;
      while (i < len) {
        const c = source[i];
        out.push(c);
        if (c === '\\' && i + 1 < len) {
          out.push(source[i + 1]);
          i += 2;
          continue;
        }
        i += 1;
        if (c === '`') break;
      }
      continue;
    }

    // Line comment //
    if (ch === '/' && next === '/') {
      out.push('  ');
      i += 2;
      while (i < len && source[i] !== '\n') {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      out.push('  ');
      i += 2;
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          out.push('  ');
          i += 2;
          break;
        }
        out.push(source[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function normalizePosix(filePath) {
  return String(filePath || '').replaceAll('\\', '/');
}

function isSrcPath(normalizedPath) {
  return /(?:^|\/)src\//.test(normalizedPath);
}

/**
 * Pure static hygiene scanner for a single file's path & content.
 * Returns structured violations sorted by line number.
 */
export function scanSourceForHygieneViolations(filePath, content) {
  const normalizedPath = normalizePosix(filePath);
  const raw = typeof content === 'string' ? content : '';
  const codeOnly = stripCommentsPreservingLines(raw);
  const violations = [];

  // 1. Hardcoded live secret prefixes (scanned on raw content so comments cannot hide real secrets)
  for (const spec of LIVE_SECRET_PATTERNS) {
    spec.re.lastIndex = 0;
    let m;
    while ((m = spec.re.exec(raw)) !== null) {
      violations.push({
        rule: 'LIVE_SECRET',
        severity: 'error',
        filePath: normalizedPath,
        line: lineNumberAt(raw, m.index),
        message: `${spec.label} detected in source.`,
        snippet: m[0].slice(0, 14) + '***',
      });
    }
  }

  // 2. Forbidden dark:* Tailwind classes in src/ (comments stripped)
  if (isSrcPath(normalizedPath)) {
    DARK_CLASS_RE.lastIndex = 0;
    let m;
    while ((m = DARK_CLASS_RE.exec(codeOnly)) !== null) {
      violations.push({
        rule: 'DARK_TAILWIND_CLASS',
        severity: 'error',
        filePath: normalizedPath,
        line: lineNumberAt(codeOnly, m.index),
        message: `Forbidden dark-mode utility class '${m[1]}' in src/.`,
        snippet: m[1],
      });
    }
  }

  // 3. Silent .catch(() => {}) swallowing (comments stripped)
  for (const re of SILENT_CATCH_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(codeOnly)) !== null) {
      violations.push({
        rule: 'SILENT_CATCH',
        severity: 'warning',
        filePath: normalizedPath,
        line: lineNumberAt(codeOnly, m.index),
        message: 'Silent .catch(() => {}) error swallowing detected.',
        snippet: m[0].replace(/\s+/g, ' ').slice(0, 48),
      });
    }
  }

  // 4. Reserved role literal in auth/RBAC guards (comments stripped accurately)
  RESERVED_ROLE_RBAC_RE.lastIndex = 0;
  let roleMatch;
  while ((roleMatch = RESERVED_ROLE_RBAC_RE.exec(codeOnly)) !== null) {
    violations.push({
      rule: 'SYSTEM_ROLE_LITERAL',
      severity: 'warning',
      filePath: normalizedPath,
      line: lineNumberAt(codeOnly, roleMatch.index),
      message: `Reserved ${RESERVED_ROLE} role literal detected in auth/RBAC guard.`,
      snippet: roleMatch[0].replace(/\s+/g, ' ').slice(0, 64),
    });
  }

  violations.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  return violations;
}

function walkScanFiles(dirPath, { includeTests = false } = {}) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      results.push(...walkScanFiles(full, { includeTests }));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      if (!SCAN_EXTS.has(ext)) continue;
      if (!includeTests && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name)) continue;
      results.push(full);
    }
  }
  return results.sort();
}

export function scanRepositoryHygiene({
  rootDir = DEFAULT_ROOT,
  includeTests = false,
} = {}) {
  const files = [
    ...walkScanFiles(path.join(rootDir, 'src'), { includeTests }),
    ...walkScanFiles(path.join(rootDir, 'server'), { includeTests }),
  ];

  const violations = [];
  for (const absFile of files) {
    const relPath = normalizePosix(path.relative(rootDir, absFile));
    const content = fs.readFileSync(absFile, 'utf8');
    violations.push(...scanSourceForHygieneViolations(relPath, content));
  }

  const byRule = {
    LIVE_SECRET: 0,
    DARK_TAILWIND_CLASS: 0,
    SILENT_CATCH: 0,
    SYSTEM_ROLE_LITERAL: 0,
  };
  let blockingErrors = 0;
  let warnings = 0;

  for (const v of violations) {
    byRule[v.rule] = (byRule[v.rule] || 0) + 1;
    if (v.rule === 'LIVE_SECRET' || v.rule === 'DARK_TAILWIND_CLASS') {
      blockingErrors += 1;
    } else {
      warnings += 1;
    }
  }

  return {
    ok: blockingErrors === 0,
    exitCode: blockingErrors === 0 ? 0 : 1,
    scannedFileCount: files.length,
    blockingErrorCount: blockingErrors,
    warningCount: warnings,
    byRule,
    violations,
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const includeTests = args.includes('--include-tests');
  const report = scanRepositoryHygiene({ rootDir: DEFAULT_ROOT, includeTests });

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `ZERO-MOCK HYGIENE SCAN: files=${report.scannedFileCount} blockingErrors=${report.blockingErrorCount} warnings=${report.warningCount} (LIVE_SECRET=${report.byRule.LIVE_SECRET}, DARK_TAILWIND_CLASS=${report.byRule.DARK_TAILWIND_CLASS}, SILENT_CATCH=${report.byRule.SILENT_CATCH}, SYSTEM_ROLE_LITERAL=${report.byRule.SYSTEM_ROLE_LITERAL})`
    );
    for (const v of report.violations) {
      const level = v.severity === 'error' ? 'ERROR' : 'WARN';
      console.log(`  [${level}] ${v.rule} ${v.filePath}:${v.line} — ${v.message}`);
    }
  }

  process.exitCode = report.exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli();
}
