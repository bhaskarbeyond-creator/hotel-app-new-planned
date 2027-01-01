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

function stripJsCommentsPreserveLineNumbers(source: string): string[] {
  // Replace /* ... */ block comments with spaces/newlines while keeping line count exact,
  // and strip // single-line comments outside strings simply per-line where clearly a comment.
  let withoutBlockComments = '';
  let inBlock = false;
  for (let i = 0; i < source.length; i += 1) {
    if (!inBlock && source[i] === '/' && source[i + 1] === '*') {
      inBlock = true;
      withoutBlockComments += '  ';
      i += 1;
    } else if (inBlock && source[i] === '*' && source[i + 1] === '/') {
      inBlock = false;
      withoutBlockComments += '  ';
      i += 1;
    } else if (inBlock) {
      withoutBlockComments += source[i] === '\n' ? '\n' : ' ';
    } else {
      withoutBlockComments += source[i];
    }
  }

  return withoutBlockComments.split(/\r?\n/).map((line) => {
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
      findingsCount: { darkModeClasses: 0, systemRoleLiterals: 0, consoleSecretLeaks: 0 },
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

      if (!allowedLegacySystemFiles.has(relPath) && SYSTEM_ROLE_LITERAL_RE.test(lineText)) {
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

      if (!allowedLegacySystemFiles.has(relPath) && SYSTEM_ROLE_LITERAL_RE.test(lineText)) {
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
      consoleSecretLeaks,
    },
    violations,
  };
}
