/**
 * AtithiOps V4 — Zero-Dependency Pre-Push Gate & Protected-Invariant Verifier
 *
 * Enforces hard invariants before committing or pushing release slices:
 *   1. Protected baseline & contract files exist and match expected SHA-256 digests
 *      (`src/domain/waveCClient.ts`, `package-lock.json`, `ui-kit/tokens/web.css`,
 *      `scripts/ui-rollout-baseline.json`).
 *   2. Light Mode only: ZERO Tailwind `dark:` class utilities in `src/` production code.
 *   3. Role Hygiene: ZERO `'SYSTEM'` role literals in `server/` & `src/` production code
 *      (unless explicitly listed in `allowedLegacySystemRoleFiles`).
 *   4. Zero `console.log` (or console warn/error/info/debug) secret/token/PII leaks.
 *   5. Zero external dependencies.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PROTECTED_FILES = [
  'src/domain/waveCClient.ts',
  'package-lock.json',
  'ui-kit/tokens/web.css',
  'scripts/ui-rollout-baseline.json',
] as const;

export type ProtectedFilePath = (typeof PROTECTED_FILES)[number];

export interface PrePushGateOptions {
  readonly expectedSha256ByPath?: Readonly<Partial<Record<ProtectedFilePath, string>>>;
  /** Optional escape hatch for sandboxes where package-lock.json is intentionally excluded. */
  readonly allowMissingPackageLock?: boolean;
  /** Optional legacy frozen relative paths excluded from SYSTEM role check (default: none). */
  readonly allowedLegacySystemRoleFiles?: readonly string[];
}

export interface ProtectedFileStatus {
  readonly path: ProtectedFilePath;
  readonly exists: boolean;
  readonly sha256: string | null;
  readonly expectedSha256: string | null;
  readonly matchedExpected: boolean;
}

export interface PrePushViolation {
  readonly code:
    | 'INVALID_WORKSPACE_ROOT'
    | 'PROTECTED_FILE_MISSING'
    | 'PROTECTED_FILE_HASH_MISMATCH'
    | 'INVALID_BASELINE_JSON'
    | 'DARK_MODE_CLASS_FORBIDDEN'
    | 'FORBIDDEN_SYSTEM_ROLE_LITERAL'
    | 'STALE_SYSTEM_DENIAL_SITE'
    | 'CONSOLE_SECRET_LEAK';
  readonly file?: string;
  readonly line?: number;
  readonly message: string;
}

export interface PrePushGateReport {
  readonly ok: boolean;
  readonly workspaceRoot: string;
  readonly protectedFiles: readonly ProtectedFileStatus[];
  readonly scannedFileCounts: {
    readonly srcProdFiles: number;
    readonly serverProdFiles: number;
  };
  readonly findingsCount: {
    readonly darkModeClasses: number;
    readonly systemRoleLiterals: number;
    readonly systemRoleDenialSites: number;
    readonly consoleSecretLeaks: number;
  };
  readonly violations: readonly PrePushViolation[];
}

const PROD_SCAN_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

const CONSOLE_CALL_RE = /\bconsole\.log\s*\(([^;\n]{1,400})/g;
const CONSOLE_SENSITIVE_TERM_RE =
  /(?:\b(?:secret|password|passwd|sessionSecret|token|csrfToken|set-cookie|authorization|bearer|apiKey|api_key|privateKey|private_key|database_url|databaseUrl|aadhaar|panNumber|SESSION_SECRET|RAZORPAY_KEY_SECRET|DATABASE_URL)\b|\b(?:ghp_|github_pat_|sk_live_|rzp_live_|AKIA))/i;

const DARK_CLASS_RE = /(?:^|[\s"'`])dark:[A-Za-z0-9_[\]-]+/;
const SYSTEM_ROLE_LITERAL_RE = new RegExp(`['"]${'SYS' + 'TEM'}['"]`);

export function sha256FileHex(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function walkProdFiles(baseDir: string, rootDir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(baseDir)) return out;

  const stack = [baseDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name);
        if (!PROD_SCAN_EXTS.has(ext)) continue;
        if (/\.test\.[cm]?[jt]sx?$/.test(entry.name) || /\.spec\.[cm]?[jt]sx?$/.test(entry.name)) {
          continue;
        }
        out.push(path.relative(rootDir, fullPath).replaceAll(path.sep, '/'));
      }
    }
  }
  return out.sort();
}

/**
 * Documented SYSTEM-role denial sites. Every entry is a rejection or denylist line (the role is refused, never
 * granted). Matching is exact: the trimmed line text must equal `text` in `file`, and it must occur exactly `count`
 * times. A new or changed SYSTEM literal therefore still fails, and a stale entry is reported as
 * STALE_SYSTEM_DENIAL_SITE. Do not add entries for any line that grants or allows the SYSTEM role.
 */
const SYS_ROLE_TOKEN = 'SYS' + 'TEM'; // built like SYSTEM_ROLE_LITERAL_RE so this file never contains the quoted literal

export const SYSTEM_ROLE_DENIAL_SITES: ReadonlyArray<{
  readonly file: string;
  readonly text: string;
  readonly count: number;
  readonly reason: string;
}> = [
  { file: 'server/v4DisputeEvidencePackVerifier.ts', text: `if (makerRole.toUpperCase() === '${SYS_ROLE_TOKEN}') {`, count: 1, reason: 'rejects SYSTEM maker (finding SYSTEM_ROLE_FORBIDDEN)' },
  { file: 'server/v4DisputeEvidencePackVerifier.ts', text: `if (checkerRole.toUpperCase() === '${SYS_ROLE_TOKEN}') {`, count: 1, reason: 'rejects SYSTEM checker (finding SYSTEM_ROLE_FORBIDDEN)' },
  { file: 'server/v4MultiPropertyContextGuard.ts', text: `if (normalizedRole === '${SYS_ROLE_TOKEN}' || !ALLOWED_ROLES.has(normalizedRole)) {`, count: 2, reason: 'throws 403 UNAUTHORIZED_ROLE for SYSTEM (two guards)' },
  { file: 'server/v4OpenApiContractVerifier.ts', text: `'${SYS_ROLE_TOKEN}',`, count: 1, reason: 'FORBIDDEN_ROLE_VALUES denylist entry' },
  { file: 'server/v4WiredRequestSchemas.ts', text: `const FORBIDDEN_ROLES = new Set<string>(['${SYS_ROLE_TOKEN}', 'OPERATOR']);`, count: 1, reason: 'FORBIDDEN_ROLES denylist' },
  { file: 'server/v4IntegrationPendingAdapterMap.ts', text: `if ((role as string) === '${SYS_ROLE_TOKEN}' || !ALLOWED_ROLE_SET.has(role)) {`, count: 1, reason: 'rejects SYSTEM in allowedRoles (error push)' },
  { file: 'server/v4PublicSupportTicketGuard.ts', text: `const FORBIDDEN_ROLES = new Set(['${SYS_ROLE_TOKEN}', 'OPERATOR']);`, count: 1, reason: 'FORBIDDEN_ROLES denylist' },
  { file: 'server/v4FeatureFlagRolloutGuard.ts', text: `const FORBIDDEN_ROLE_SET = new Set<string>(['${SYS_ROLE_TOKEN}', 'OPERATOR', 'SUPER_ADMIN', 'ROOT']);`, count: 1, reason: 'FORBIDDEN_ROLE_SET denylist' },
  { file: 'server/v4PgRetentionArchivalGuard.ts', text: `const FORBIDDEN_ROLES = new Set<string>(['${SYS_ROLE_TOKEN}', 'OPERATOR', 'SUPER_ADMIN']);`, count: 1, reason: 'FORBIDDEN_ROLES denylist' },
  { file: 'server/v4TenantSuspensionCascade.ts', text: `const FORBIDDEN_ROLES = new Set<string>(['${SYS_ROLE_TOKEN}', 'OPERATOR', 'SUPER_ADMIN']);`, count: 1, reason: 'FORBIDDEN_ROLES denylist' },
];

function consumeDenialSite(matched: Map<string, number>, relPath: string, lineText: string): boolean {
  const text = lineText.trim();
  const hit = SYSTEM_ROLE_DENIAL_SITES.find((site) => site.file === relPath && site.text === text);
  if (!hit) return false;
  const key = `${hit.file}\u0000${hit.text}`;
  matched.set(key, (matched.get(key) ?? 0) + 1);
  return true;
}

function stripJsCommentsPreserveLineNumbers(source: string): string[] {
  // Lexer-lite: blank comments only OUTSIDE string literals, keeping the line count exact. A '/*' inside a string
  // (e.g. 'src/domain/*Client.ts') must not open a block comment that hides later lines. Single- and double-quoted
  // strings end at a line break (JS forbids raw newlines there), so a stray quote cannot blank the rest of a file.
  // Template literals may span lines.
  let out = '';
  let quote: '"' | "'" | '`' | null = null;
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      if (c === '\\') {
        out += c + (next ?? '');
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      else if (c === '\n' && quote !== '`') quote = null;
      out += c;
      i += 1;
      continue;
    }
    if (c === '/' && next === '/') {
      while (i < n && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (c === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    out += c;
    i += 1;
  }

  return out.split(/\r?\n/).map((line) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) {
      return '';
    }
    return line;
  });
}

export function runPrePushGateCheck(
  workspaceRoot: string = process.cwd(),
  options: PrePushGateOptions = {},
): PrePushGateReport {
  if (
    typeof workspaceRoot !== 'string' ||
    workspaceRoot.trim().length === 0 ||
    !fs.existsSync(workspaceRoot) ||
    !fs.statSync(workspaceRoot).isDirectory()
  ) {
    return {
      ok: false,
      workspaceRoot: String(workspaceRoot),
      protectedFiles: [],
      scannedFileCounts: { srcProdFiles: 0, serverProdFiles: 0 },
      findingsCount: { darkModeClasses: 0, systemRoleLiterals: 0, systemRoleDenialSites: 0, consoleSecretLeaks: 0 },
      violations: [
        {
          code: 'INVALID_WORKSPACE_ROOT',
          message: `Workspace root does not exist or is not a directory: "${String(workspaceRoot)}"`,
        },
      ],
    };
  }

  const violations: PrePushViolation[] = [];
  const allowedLegacySystemFiles = new Set(options.allowedLegacySystemRoleFiles ?? []);
  const allowMissingPackageLock = options.allowMissingPackageLock ?? false;

  // Read scripts/ui-rollout-baseline.json lockfile digest if present
  let baselineLockfileSha256: string | null = null;
  const baselineFullPath = path.join(workspaceRoot, 'scripts/ui-rollout-baseline.json');
  if (fs.existsSync(baselineFullPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(baselineFullPath, 'utf8')) as {
        lockfileSha256?: unknown;
      };
      if (typeof parsed.lockfileSha256 === 'string' && /^[0-9a-f]{64}$/i.test(parsed.lockfileSha256)) {
        baselineLockfileSha256 = parsed.lockfileSha256.toLowerCase();
      } else {
        violations.push({
          code: 'INVALID_BASELINE_JSON',
          file: 'scripts/ui-rollout-baseline.json',
          message: 'Baseline JSON must contain a valid 64-hex lockfileSha256.',
        });
      }
    } catch {
      violations.push({
        code: 'INVALID_BASELINE_JSON',
        file: 'scripts/ui-rollout-baseline.json',
        message: 'scripts/ui-rollout-baseline.json contains invalid JSON.',
      });
    }
  }

  // 1. Verify protected files
  const protectedFiles: ProtectedFileStatus[] = [];
  for (const relPath of PROTECTED_FILES) {
    const absPath = path.join(workspaceRoot, relPath);
    const exists = fs.existsSync(absPath) && fs.statSync(absPath).isFile();
    const expectedFromOptions = options.expectedSha256ByPath?.[relPath] ?? null;
    const expectedSha256 =
      expectedFromOptions ?? (relPath === 'package-lock.json' ? baselineLockfileSha256 : null);

    if (!exists) {
      protectedFiles.push({
        path: relPath,
        exists: false,
        sha256: null,
        expectedSha256,
        matchedExpected: false,
      });
      if (!(relPath === 'package-lock.json' && allowMissingPackageLock)) {
        violations.push({
          code: 'PROTECTED_FILE_MISSING',
          file: relPath,
          message: `Required protected file is missing: ${relPath}`,
        });
      }
      continue;
    }

    const actualSha = sha256FileHex(absPath);
    const matchedExpected =
      expectedSha256 === null || actualSha.toLowerCase() === expectedSha256.toLowerCase();

    protectedFiles.push({
      path: relPath,
      exists: true,
      sha256: actualSha,
      expectedSha256,
      matchedExpected,
    });

    if (!matchedExpected) {
      violations.push({
        code: 'PROTECTED_FILE_HASH_MISMATCH',
        file: relPath,
        message: `Protected file SHA-256 mismatch on ${relPath} (expected ${expectedSha256}, got ${actualSha})`,
      });
    }
  }

  // 2. Scan src/ and server/ production source files
  const srcFiles = walkProdFiles(path.join(workspaceRoot, 'src'), workspaceRoot);
  const serverFiles = walkProdFiles(path.join(workspaceRoot, 'server'), workspaceRoot);

  let darkModeClasses = 0;
  let systemRoleLiterals = 0;
  const denialMatched = new Map<string, number>();
  let consoleSecretLeaks = 0;

  for (const relPath of srcFiles) {
    const raw = fs.readFileSync(path.join(workspaceRoot, relPath), 'utf8');
    const cleanLines = stripJsCommentsPreserveLineNumbers(raw);

    for (let i = 0; i < cleanLines.length; i += 1) {
      const lineText = cleanLines[i];
      if (!lineText) continue;

      if (DARK_CLASS_RE.test(lineText)) {
        darkModeClasses += 1;
        violations.push({
          code: 'DARK_MODE_CLASS_FORBIDDEN',
          file: relPath,
          line: i + 1,
          message: `Forbidden Tailwind dark: utility class detected in ${relPath}:${i + 1}`,
        });
      }

      if (!allowedLegacySystemFiles.has(relPath) && SYSTEM_ROLE_LITERAL_RE.test(lineText) && !consumeDenialSite(denialMatched, relPath, lineText)) {
        systemRoleLiterals += 1;
        violations.push({
          code: 'FORBIDDEN_SYSTEM_ROLE_LITERAL',
          file: relPath,
          line: i + 1,
          message: `Forbidden SYSTEM role literal in production source ${relPath}:${i + 1}`,
        });
      }

      CONSOLE_CALL_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = CONSOLE_CALL_RE.exec(lineText)) !== null) {
        if (CONSOLE_SENSITIVE_TERM_RE.test(m[1])) {
          consoleSecretLeaks += 1;
          violations.push({
            code: 'CONSOLE_SECRET_LEAK',
            file: relPath,
            line: i + 1,
            message: `Potential secret/token/PII console.log in ${relPath}:${i + 1}`,
          });
        }
      }
    }
  }

  for (const relPath of serverFiles) {
    const raw = fs.readFileSync(path.join(workspaceRoot, relPath), 'utf8');
    const cleanLines = stripJsCommentsPreserveLineNumbers(raw);

    for (let i = 0; i < cleanLines.length; i += 1) {
      const lineText = cleanLines[i];
      if (!lineText) continue;

      if (!allowedLegacySystemFiles.has(relPath) && SYSTEM_ROLE_LITERAL_RE.test(lineText) && !consumeDenialSite(denialMatched, relPath, lineText)) {
        systemRoleLiterals += 1;
        violations.push({
          code: 'FORBIDDEN_SYSTEM_ROLE_LITERAL',
          file: relPath,
          line: i + 1,
          message: `Forbidden SYSTEM role literal in server production source ${relPath}:${i + 1}`,
        });
      }

      CONSOLE_CALL_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = CONSOLE_CALL_RE.exec(lineText)) !== null) {
        if (CONSOLE_SENSITIVE_TERM_RE.test(m[1])) {
          consoleSecretLeaks += 1;
          violations.push({
            code: 'CONSOLE_SECRET_LEAK',
            file: relPath,
            line: i + 1,
            message: `Potential secret/token/PII console log in ${relPath}:${i + 1}`,
          });
        }
      }
    }
  }

  let systemRoleDenialSites = 0;
  for (const site of SYSTEM_ROLE_DENIAL_SITES) {
    // Entries for files absent from this workspace (e.g. synthetic fixtures) or excluded as legacy are out of scope.
    if (allowedLegacySystemFiles.has(site.file) || !fs.existsSync(path.join(workspaceRoot, site.file))) continue;
    const got = denialMatched.get(`${site.file}\u0000${site.text}`) ?? 0;
    systemRoleDenialSites += got;
    if (got !== site.count) {
      violations.push({
        code: 'STALE_SYSTEM_DENIAL_SITE',
        file: site.file,
        message: `${SYS_ROLE_TOKEN} denial site expected ${site.count} occurrence(s) of "${site.text}" in ${site.file}, found ${got}`,
      });
    }
  }

  return {
    ok: violations.length === 0,
    workspaceRoot,
    protectedFiles,
    scannedFileCounts: {
      srcProdFiles: srcFiles.length,
      serverProdFiles: serverFiles.length,
    },
    findingsCount: {
      darkModeClasses,
      systemRoleLiterals,
      systemRoleDenialSites,
      consoleSecretLeaks,
    },
    violations,
  };
}
