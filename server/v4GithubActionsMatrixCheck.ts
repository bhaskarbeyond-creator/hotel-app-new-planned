/**
 * AtithiOps V4 — Zero-Dependency GitHub Actions CI Matrix & Security Verifier
 *
 * Parses `.github/workflows/ci.yml` without external YAML parsers and verifies:
 *   1. Required jobs (`verify`, `postgres16`, `e2e`) exist cleanly without duplicates.
 *   2. Node.js runtime and PostgreSQL `16` service versions are explicitly pinned
 *      (never `latest` or unpinned).
 *   3. `postgres16` enforces migration idempotency (double-apply), `rollback`, and
 *      clean `re-migrate` (supports both `npm run db:migrate` and direct `psql -f db/migrations/...`).
 *   4. Static gates include `tsc --noEmit`, `npm run build`, and `v4StaticSecurityAudit.test.ts`.
 *   5. Zero hardcoded production secrets and zero failure masking (`continue-on-error: true`
 *      or `|| true` on build/test/migration commands).
 */

import fs from 'node:fs';
import path from 'node:path';

export const REQUIRED_JOBS = ['verify', 'postgres16', 'e2e'] as const;
export type RequiredJobName = (typeof REQUIRED_JOBS)[number];

export interface MatrixViolation {
  readonly code:
    | 'INVALID_YAML_INPUT'
    | 'YAML_SYNTAX_ERROR'
    | 'MISSING_REQUIRED_JOB'
    | 'DUPLICATE_JOB'
    | 'UNPINNED_NODE_VERSION'
    | 'INVALID_POSTGRES_VERSION'
    | 'MISSING_DB_MIGRATE_SCRIPT'
    | 'MISSING_MIGRATION_STEP'
    | 'MISSING_DOUBLE_APPLY'
    | 'MISSING_ROLLBACK'
    | 'MISSING_REMIGRATE'
    | 'MISSING_TSC_CHECK'
    | 'MISSING_BUILD_STEP'
    | 'MISSING_STATIC_SECURITY_TEST'
    | 'FAILURE_SUPPRESSION_DETECTED'
    | 'SECRET_LITERAL_DETECTED';
  readonly message: string;
  readonly line?: number;
}

export interface MatrixCheckOptions {
  /** Require literal `db:migrate` script invocation (if false, direct `psql -f db/migrations/` also satisfies migration step). */
  readonly requireDbMigrateCommand?: boolean;
  /** Require `v4StaticSecurityAudit.test.ts` step (default: true). */
  readonly requireStaticSecurityAuditTest?: boolean;
  /** Minimum pinned Node major version (default: 20). */
  readonly minNodeMajor?: number;
}

export interface MatrixCheckReport {
  readonly ok: boolean;
  readonly jobsFound: readonly string[];
  readonly missingJobs: readonly string[];
  readonly nodeVersions: readonly string[];
  readonly postgresImages: readonly string[];
  readonly migrationProfile: {
    readonly usesDbMigrateScript: boolean;
    readonly usesPsqlMigrations: boolean;
    readonly hasForwardMigrate: boolean;
    readonly hasDoubleApply: boolean;
    readonly hasRollback: boolean;
    readonly hasRemigrateAfterRollback: boolean;
  };
  readonly gates: {
    readonly hasTscNoEmit: boolean;
    readonly hasNpmRunBuild: boolean;
    readonly hasStaticSecurityAuditTest: boolean;
    readonly hasContinueOnErrorTrue: boolean;
    readonly suppressedCommands: readonly { readonly line: number; readonly text: string }[];
    readonly secretFindings: readonly { readonly line: number; readonly label: string }[];
  };
  readonly violations: readonly MatrixViolation[];
}

const SAFE_TEST_DUMMY_PASSWORD_VALUES = new Set([
  'ci_test_password',
  'ci_runtime_password',
  'postgres',
  'test_password',
  'dummy_ci_password',
]);

interface SecretRule {
  readonly label: string;
  readonly regex: RegExp;
}

const SECRET_RULES: readonly SecretRule[] = [
  { label: 'GitHub PAT', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{12,}\b/ },
  { label: 'GitHub fine-grained PAT', regex: /\bgithub_pat_[A-Za-z0-9_]{16,}\b/ },
  { label: 'Stripe live key', regex: /\bsk_live_[A-Za-z0-9]{12,}\b/ },
  { label: 'Razorpay live key', regex: /\brzp_live_[A-Za-z0-9]{10,}\b/ },
  { label: 'AWS access key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'PEM private key header', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

const KEY_VALUE_SECRET_RE =
  /^\s*(?:POSTGRES_PASSWORD|PGPASSWORD|DATABASE_URL|SESSION_SECRET|RAZORPAY_KEY_SECRET|AWS_SECRET_ACCESS_KEY|JWT_SECRET)\s*:\s*(.+?)\s*$/;

interface ParsedJobsSection {
  readonly jobBlocks: ReadonlyMap<string, { readonly startLine: number; readonly lines: readonly string[] }>;
  readonly duplicateJobs: readonly { readonly name: string; readonly line: number }[];
  readonly syntaxErrors: readonly { readonly line: number; readonly message: string }[];
}

function parseTopLevelJobs(rawYaml: string): ParsedJobsSection {
  const lines = rawYaml.split(/\r?\n/);
  const jobBlocks = new Map<string, { startLine: number; lines: string[] }>();
  const duplicateJobs: Array<{ name: string; line: number }> = [];
  const syntaxErrors: Array<{ line: number; message: string }> = [];

  let inJobs = false;
  let currentJob: string | null = null;
  let inBlockScalar = false;
  let blockScalarMinIndent = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const line = lines[i];

    if (line.includes('\t')) {
      syntaxErrors.push({ line: lineNo, message: 'Tab character forbidden in YAML indentation' });
    }

    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;

    if (inBlockScalar) {
      if (trimmed.length === 0 || indent > blockScalarMinIndent) {
        if (inJobs && currentJob) {
          jobBlocks.get(currentJob)?.lines.push(line);
        }
        continue;
      }
      inBlockScalar = false;
    }

    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      if (inJobs && currentJob) {
        jobBlocks.get(currentJob)?.lines.push(line);
      }
      continue;
    }

    if (indent === 0) {
      if (/^jobs\s*:\s*(?:#.*)?$/.test(trimmed)) {
        inJobs = true;
        currentJob = null;
      } else {
        inJobs = false;
        currentJob = null;
      }
    } else if (inJobs && indent === 2) {
      const m = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*(?:#.*)?$/);
      if (m) {
        const jobName = m[1];
        if (jobBlocks.has(jobName)) {
          duplicateJobs.push({ name: jobName, line: lineNo });
          currentJob = null;
        } else {
          currentJob = jobName;
          jobBlocks.set(jobName, { startLine: lineNo, lines: [line] });
        }
      }
    } else if (inJobs && currentJob && indent > 2) {
      jobBlocks.get(currentJob)?.lines.push(line);
    }

    // Track YAML literal/folded block scalars (`run: |`, `>-`, etc.)
    if (/(?:^|\s)[|>-][+-]?\s*(?:#.*)?$/.test(line) && !trimmed.startsWith('#')) {
      inBlockScalar = true;
      blockScalarMinIndent = indent;
    }
  }

  return { jobBlocks, duplicateJobs, syntaxErrors };
}

function unquoteYamlScalar(raw: string): string {
  const s = raw.replace(/\s+#.*$/, '').trim();
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function isPinnedNodeVersion(raw: string, minMajor: number): boolean {
  if (/^\$\{\{\s*matrix\./.test(raw)) return false;
  const cleaned = raw.replace(/^v/i, '');
  const m = cleaned.match(/^(\d+)(?:\.\d+)?(?:\.\d+)?$/);
  if (!m) return false;
  const major = Number(m[1]);
  return Number.isSafeInteger(major) && major >= minMajor;
}

function isPostgres16Image(rawImage: string): boolean {
  return /^postgres:16(?:[.\-_A-Za-z0-9]*)?$/i.test(rawImage);
}

function isHarmlessTeardownLine(line: string): boolean {
  // Allow cleanup trap `DROP DATABASE IF EXISTS ... >/dev/null 2>&1 || true`
  return /\bDROP\s+DATABASE\s+IF\s+EXISTS\b/i.test(line) && />\s*\/dev\/null\b/.test(line);
}

export function inspectGithubActionsMatrix(
  yamlContent: string,
  options: MatrixCheckOptions = {},
): MatrixCheckReport {
  const requireDbMigrateCommand = options.requireDbMigrateCommand ?? false;
  const requireStaticSecurityAuditTest = options.requireStaticSecurityAuditTest ?? true;
  const minNodeMajor = options.minNodeMajor ?? 20;

  if (typeof yamlContent !== 'string' || yamlContent.trim().length === 0) {
    return {
      ok: false,
      jobsFound: [],
      missingJobs: [...REQUIRED_JOBS],
      nodeVersions: [],
      postgresImages: [],
      migrationProfile: {
        usesDbMigrateScript: false,
        usesPsqlMigrations: false,
        hasForwardMigrate: false,
        hasDoubleApply: false,
        hasRollback: false,
        hasRemigrateAfterRollback: false,
      },
      gates: {
        hasTscNoEmit: false,
        hasNpmRunBuild: false,
        hasStaticSecurityAuditTest: false,
        hasContinueOnErrorTrue: false,
        suppressedCommands: [],
        secretFindings: [],
      },
      violations: [
        {
          code: 'INVALID_YAML_INPUT',
          message: 'CI workflow YAML content must be a non-empty string.',
        },
      ],
    };
  }

  const violations: MatrixViolation[] = [];
  const { jobBlocks, duplicateJobs, syntaxErrors } = parseTopLevelJobs(yamlContent);

  for (const err of syntaxErrors) {
    violations.push({ code: 'YAML_SYNTAX_ERROR', message: err.message, line: err.line });
  }
  for (const dup of duplicateJobs) {
    violations.push({
      code: 'DUPLICATE_JOB',
      message: `Duplicate CI job definition "${dup.name}"`,
      line: dup.line,
    });
  }

  const jobsFound = Array.from(jobBlocks.keys());
  const missingJobs = REQUIRED_JOBS.filter((j) => !jobBlocks.has(j));
  for (const missing of missingJobs) {
    violations.push({
      code: 'MISSING_REQUIRED_JOB',
      message: `Missing required CI job "${missing}"`,
    });
  }

  // Node version pins across required jobs
  const nodeVersions: string[] = [];
  for (const reqJob of REQUIRED_JOBS) {
    const block = jobBlocks.get(reqJob);
    if (!block) continue;
    const jobText = block.lines.join('\n');
    const nodeMatches = Array.from(jobText.matchAll(/^\s*node-version\s*:\s*(.+)$/gm));
    if (nodeMatches.length === 0) {
      violations.push({
        code: 'UNPINNED_NODE_VERSION',
        message: `Job "${reqJob}" is missing an explicit Node.js node-version pin.`,
      });
      continue;
    }
    for (const m of nodeMatches) {
      const val = unquoteYamlScalar(m[1]);
      nodeVersions.push(val);
      if (!isPinnedNodeVersion(val, minNodeMajor)) {
        violations.push({
          code: 'UNPINNED_NODE_VERSION',
          message: `Job "${reqJob}" uses invalid or unpinned Node.js version "${val}" (expected >= ${minNodeMajor}).`,
        });
      }
    }
  }

  // PostgreSQL 16 service pin in postgres16 job
  const postgresImages: string[] = [];
  const pgBlock = jobBlocks.get('postgres16');
  if (pgBlock) {
    const pgText = pgBlock.lines.join('\n');
    const imageMatches = Array.from(pgText.matchAll(/^\s*image\s*:\s*(.+)$/gm));
    for (const m of imageMatches) {
      postgresImages.push(unquoteYamlScalar(m[1]));
    }
    if (!postgresImages.some((img) => isPostgres16Image(img))) {
      violations.push({
        code: 'INVALID_POSTGRES_VERSION',
        message: `Job "postgres16" must pin service image postgres:16 (found: ${postgresImages.join(', ') || 'none'}).`,
      });
    }
  }

  // Migration profile in postgres16 job
  const pgLines = pgBlock?.lines ?? [];
  const pgText = pgLines.join('\n');

  let rollbackLineIdx = -1;
  for (let i = 0; i < pgLines.length; i += 1) {
    const l = pgLines[i];
    if (/\bdb\/rollback\.sql\b/.test(l) || /\bnpm\s+run\s+db:rollback\b/.test(l)) {
      rollbackLineIdx = i;
      break;
    }
  }
  const hasRollback = rollbackLineIdx >= 0;
  const preRollbackLines = hasRollback ? pgLines.slice(0, rollbackLineIdx) : pgLines;
  const preRollbackText = preRollbackLines.join('\n');

  const usesDbMigrateScript = /\b(?:npm\s+run\s+db:migrate|tsx\s+[^\n]*db:migrate)\b/.test(preRollbackText);
  const psqlMigMatches = preRollbackLines.filter((l) =>
    /\bpsql\b[^\n]*-f\s+db\/migrations\/[^\s]+\.sql\b/.test(l),
  );
  const usesPsqlMigrations = psqlMigMatches.length > 0;

  if (requireDbMigrateCommand && !usesDbMigrateScript) {
    violations.push({
      code: 'MISSING_DB_MIGRATE_SCRIPT',
      message: 'postgres16 job must run db:migrate.',
    });
  }

  const hasForwardMigrate = usesDbMigrateScript || usesPsqlMigrations;
  if (!hasForwardMigrate && pgBlock) {
    violations.push({
      code: 'MISSING_MIGRATION_STEP',
      message: 'postgres16 job must apply database migrations.',
    });
  }

  // Double-apply detection strictly pre-rollback: >= 2 `db:migrate` invocations or any migration SQL applied >= 2 times
  let hasDoubleApply = false;
  if (usesDbMigrateScript) {
    const migrateCalls = preRollbackText.match(/\bnpm\s+run\s+db:migrate\b/g) ?? [];
    hasDoubleApply = migrateCalls.length >= 2;
  } else if (usesPsqlMigrations) {
    const counts = new Map<string, number>();
    for (const l of psqlMigMatches) {
      const m = l.match(/(db\/migrations\/[^\s]+\.sql)/);
      if (m) {
        counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
      }
    }
    hasDoubleApply = Array.from(counts.values()).some((c) => c >= 2);
  }
  if (!hasDoubleApply && pgBlock) {
    violations.push({
      code: 'MISSING_DOUBLE_APPLY',
      message: 'postgres16 job must execute idempotent double-apply verification on migrations.',
    });
  }

  if (!hasRollback && pgBlock) {
    violations.push({
      code: 'MISSING_ROLLBACK',
      message: 'postgres16 job must execute rollback (db/rollback.sql or db:rollback).',
    });
  }

  let hasRemigrateAfterRollback = false;
  if (hasRollback) {
    for (let i = rollbackLineIdx + 1; i < pgLines.length; i += 1) {
      const l = pgLines[i];
      if (
        /\bnpm\s+run\s+db:migrate\b/.test(l) ||
        /\bpsql\b[^\n]*-f\s+db\/migrations\/[^\s]+\.sql\b/.test(l)
      ) {
        hasRemigrateAfterRollback = true;
        break;
      }
    }
  }
  if (hasRollback && !hasRemigrateAfterRollback) {
    violations.push({
      code: 'MISSING_REMIGRATE',
      message: 'postgres16 job must verify clean re-migration immediately after rollback.',
    });
  }

  // Verify static build & test gates across YAML
  const hasTscNoEmit = /\b(?:npx\s+)?tsc\b[^\n]*--noEmit\b/.test(yamlContent);
  const hasNpmRunBuild = /\bnpm\s+run\s+build\b/.test(yamlContent);
  const hasStaticSecurityAuditTest = /\bv4StaticSecurityAudit\.test\.ts\b/.test(yamlContent);

  if (!hasTscNoEmit) {
    violations.push({
      code: 'MISSING_TSC_CHECK',
      message: 'Workflow must run TypeScript check (tsc --noEmit).',
    });
  }
  if (!hasNpmRunBuild) {
    violations.push({
      code: 'MISSING_BUILD_STEP',
      message: 'Workflow must run production bundle build (npm run build).',
    });
  }
  if (requireStaticSecurityAuditTest && !hasStaticSecurityAuditTest) {
    violations.push({
      code: 'MISSING_STATIC_SECURITY_TEST',
      message: 'Workflow must execute server/v4StaticSecurityAudit.test.ts.',
    });
  }

  // Failure suppression & secret literal checks line-by-line
  const allLines = yamlContent.split(/\r?\n/);
  let hasContinueOnErrorTrue = false;
  const suppressedCommands: Array<{ line: number; text: string }> = [];
  const secretFindings: Array<{ line: number; label: string }> = [];

  for (let i = 0; i < allLines.length; i += 1) {
    const lineNo = i + 1;
    const rawLine = allLines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (/continue-on-error\s*:\s*true\b/i.test(rawLine)) {
      hasContinueOnErrorTrue = true;
      violations.push({
        code: 'FAILURE_SUPPRESSION_DETECTED',
        message: 'Forbidden continue-on-error: true masks CI step failures.',
        line: lineNo,
      });
    }

    if (/(?:\|\|\s*true\b|;\s*true\b)/.test(rawLine) && !isHarmlessTeardownLine(rawLine)) {
      suppressedCommands.push({ line: lineNo, text: trimmed });
      violations.push({
        code: 'FAILURE_SUPPRESSION_DETECTED',
        message: 'Forbidden failure suppression (`|| true` / `; true`) in CI command.',
        line: lineNo,
      });
    }

    // Secret scans (skip Actions expressions)
    if (!/\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\}/.test(rawLine)) {
      for (const rule of SECRET_RULES) {
        if (rule.regex.test(rawLine)) {
          secretFindings.push({ line: lineNo, label: rule.label });
          violations.push({
            code: 'SECRET_LITERAL_DETECTED',
            message: `Hardcoded secret literal detected (${rule.label}).`,
            line: lineNo,
          });
        }
      }

      const kvMatch = rawLine.match(KEY_VALUE_SECRET_RE);
      if (kvMatch) {
        const val = unquoteYamlScalar(kvMatch[1]);
        // PostgreSQL URLs embed the password inline; extract it before the
        // dummy-value allow-list so CI test passwords inside a connection
        // URL are still recognised as safe.
        const urlUserinfo = val.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^:\/@]*):([^@\/]*)@/i);
        const urlPassword = urlUserinfo?.[1];
        const isAllowedDummy =
          (urlPassword !== undefined
            ? SAFE_TEST_DUMMY_PASSWORD_VALUES.has(urlPassword) ||
              /^\$\{\{\s*(?:env|secrets)\.[A-Za-z0-9_]+\s*\}\}$/.test(urlPassword)
            : SAFE_TEST_DUMMY_PASSWORD_VALUES.has(val)) ||
          /^\$\{\{/.test(val) ||
          val.length === 0;
        if (!isAllowedDummy) {
          secretFindings.push({ line: lineNo, label: 'Hardcoded password/secret env value' });
          violations.push({
            code: 'SECRET_LITERAL_DETECTED',
            message: 'Hardcoded secret/password env value in CI YAML.',
            line: lineNo,
          });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    jobsFound,
    missingJobs,
    nodeVersions,
    postgresImages,
    migrationProfile: {
      usesDbMigrateScript,
      usesPsqlMigrations,
      hasForwardMigrate,
      hasDoubleApply,
      hasRollback,
      hasRemigrateAfterRollback,
    },
    gates: {
      hasTscNoEmit,
      hasNpmRunBuild,
      hasStaticSecurityAuditTest,
      hasContinueOnErrorTrue,
      suppressedCommands,
      secretFindings,
    },
    violations,
  };
}

export function inspectCiWorkflowFile(
  repoRoot: string = process.cwd(),
  options: MatrixCheckOptions = {},
): MatrixCheckReport {
  const workflowPath = path.join(repoRoot, '.github', 'workflows', 'ci.yml');
  const content = fs.readFileSync(workflowPath, 'utf8');
  return inspectGithubActionsMatrix(content, options);
}
