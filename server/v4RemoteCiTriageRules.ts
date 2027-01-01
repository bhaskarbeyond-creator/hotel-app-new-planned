/**
 * AtithiOps V4 — Deterministic GitHub Actions Remote CI Failure Classifier & Triage Engine
 *
 * Covers the 3-job CI matrix (`verify`, `postgres16`, `e2e`):
 *   - Classifies raw failure logs into exact actionable buckets:
 *     `TSC_ERROR`, `PG16_MIGRATION_ORDER`, `PG16_RLS_POLICY`, `PLAYWRIGHT_TIMEOUT`,
 *     `PLAYWRIGHT_A11Y_VIOLATION`, `OPENAPI_DRIFT`, `SECRET_SCAN_HIT`, `WINDOWS_ESM_PATH`,
 *     `ENV_MISSING_KEY`, `NODE_HEAP_OOM`, `UNKNOWN`
 *   - Scrubs Bearer tokens, DSNs, passwords, and API key patterns from all returned excerpts
 *   - Deterministic `P0 > P1 > P2` severity ranking + bounded oversized-log truncation
 *   - `Map`/`Set`/`Object.hasOwn` ONLY (zero `key in obj` operator usage)
 *   - Emits deterministic SHA-256 triage digest
 *
 * Uses Node built-ins only (`node:crypto`). Zero third-party dependencies.
 */

import crypto from 'node:crypto';

export type CiJobName = 'verify' | 'postgres16' | 'e2e';
export type CiSeverity = 'P0' | 'P1' | 'P2';
export type CiBucketCode =
  | 'TSC_ERROR'
  | 'PG16_MIGRATION_ORDER'
  | 'PG16_RLS_POLICY'
  | 'PLAYWRIGHT_TIMEOUT'
  | 'PLAYWRIGHT_A11Y_VIOLATION'
  | 'OPENAPI_DRIFT'
  | 'SECRET_SCAN_HIT'
  | 'WINDOWS_ESM_PATH'
  | 'ENV_MISSING_KEY'
  | 'NODE_HEAP_OOM'
  | 'UNKNOWN';

export const ALLOWED_CI_JOBS: Readonly<Record<string, CiJobName>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, CiJobName>, {
    verify: 'verify',
    postgres16: 'postgres16',
    e2e: 'e2e',
  })
);

export const DEFAULT_MAX_LOG_CHARS = 256_000;
export const MAX_EXCERPT_CHARS = 220;

interface RuleSpec {
  readonly code: Exclude<CiBucketCode, 'UNKNOWN'>;
  readonly severity: CiSeverity;
  readonly regex: RegExp;
  readonly applicableJobs: ReadonlySet<CiJobName>;
  readonly remediationFile: string;
  readonly reproCommand: string;
  readonly summary: string;
}

const ALL_JOBS = new Set<CiJobName>(['verify', 'postgres16', 'e2e']);
const VERIFY_ONLY = new Set<CiJobName>(['verify']);
const PG16_ONLY = new Set<CiJobName>(['postgres16']);
const E2E_ONLY = new Set<CiJobName>(['e2e']);
const VERIFY_OR_E2E = new Set<CiJobName>(['verify', 'e2e']);

const SEVERITY_RANK_MAP = new Map<CiSeverity, number>([
  ['P0', 0],
  ['P1', 1],
  ['P2', 2],
]);

const CI_TRIAGE_RULES: readonly RuleSpec[] = [
  {
    code: 'SECRET_SCAN_HIT',
    severity: 'P0',
    regex: /\b(?:SECRETS\s*&\s*SINKS\s*GATE:\s*FAIL|hardcoded\s+secret|secret\s+leak\s+detected|check-secrets\.mjs.*failed)\b/i,
    applicableJobs: ALL_JOBS,
    remediationFile: 'scripts/check-secrets.mjs',
    reproCommand: 'node scripts/check-secrets.mjs',
    summary: 'Secret/sink scanner flagged a credential literal or unsafe sink.',
  },
  {
    code: 'PG16_RLS_POLICY',
    severity: 'P0',
    regex: /(?:violates\s+row-level\s+security\s+policy|unrecognized\s+configuration\s+parameter\s+"app\.|SQLSTATE\s*42501|FORCE\s+ROW\s+LEVEL\s+SECURITY)/i,
    applicableJobs: PG16_ONLY,
    remediationFile: 'server/v4DbConnectionPoolPolicy.ts',
    reproCommand: 'node --import tsx --test server/v4DbConnectionPoolPolicy.test.ts',
    summary: 'PostgreSQL 16 FORCE RLS or transaction-scoped app.* tenant GUC enforcement failed.',
  },
  {
    code: 'PG16_MIGRATION_ORDER',
    severity: 'P0',
    regex: /(?:relation\s+"[^"]+"\s+does\s+not\s+exist|migration\s+.*\s+out\s+of\s+order|SQLSTATE\s*42P01|schema_migrations.*duplicate\s+key)/i,
    applicableJobs: PG16_ONLY,
    remediationFile: 'db/migrations',
    reproCommand: 'npm run db:migrate:verify',
    summary: 'PostgreSQL 16 migration sequence or dependency ordering failed.',
  },
  {
    code: 'ENV_MISSING_KEY',
    severity: 'P0',
    regex: /(?:Missing\s+required\s+env\b|ENV_MISSING_KEY|fail-closed\s+env\s+validation|PAYMENT_PROVIDER\s+must\s+be\s+set)/i,
    applicableJobs: ALL_JOBS,
    remediationFile: 'server/v4EnvAndSecretLeakVerifier.ts',
    reproCommand: 'node --import tsx --test server/v4EnvAndSecretLeakVerifier.test.ts',
    summary: 'Required environment variable or production fail-closed config guard failed.',
  },
  {
    code: 'NODE_HEAP_OOM',
    severity: 'P0',
    regex: /(?:JavaScript\s+heap\s+out\s+of\s+memory|Allocation\s+failed\s+-\s+JavaScript\s+heap|ERR_WORKER_OUT_OF_MEMORY)/i,
    applicableJobs: ALL_JOBS,
    remediationFile: '.github/workflows/ci.yml',
    reproCommand: 'NODE_OPTIONS=--max-old-space-size=4096 npm run build',
    summary: 'Node.js process exhausted V8 heap memory during build or test execution.',
  },
  {
    code: 'TSC_ERROR',
    severity: 'P1',
    regex: /(?:error\s+TS\d{4}:|Found\s+\d+\s+errors?\s+in\s+\d+\s+files?|tsc\s+--noEmit.*exit\s+code\s+[1-9])/i,
    applicableJobs: VERIFY_ONLY,
    remediationFile: 'tsconfig.json',
    reproCommand: 'npx tsc --noEmit',
    summary: 'TypeScript typechecking failed.',
  },
  {
    code: 'OPENAPI_DRIFT',
    severity: 'P1',
    regex: /(?:OPENAPI_DRIFT|OpenAPI\s+spec\s+.*\s+out\s+of\s+sync|contract\s+parity\s+mismatch|route\s+matrix\s+drift)/i,
    applicableJobs: VERIFY_ONLY,
    remediationFile: 'docs/OPENAPI_SPEC.yaml',
    reproCommand: 'npm run verify:openapi-parity',
    summary: 'Live mounted routes diverged from documented OpenAPI contract.',
  },
  {
    code: 'WINDOWS_ESM_PATH',
    severity: 'P1',
    regex: /(?:ERR_UNSUPPORTED_ESM_URL_SCHEME|Only\s+URLs\s+with\s+a\s+scheme\s+in:\s+file,\s+data,\s+and\s+node|Received\s+protocol\s+'[a-z]:')/i,
    applicableJobs: VERIFY_OR_E2E,
    remediationFile: 'scripts/run-tests.mjs',
    reproCommand: 'node --import tsx --test server/*.test.ts',
    summary: 'Windows filesystem path passed to Node ESM loader without pathToFileURL().',
  },
  {
    code: 'PLAYWRIGHT_A11Y_VIOLATION',
    severity: 'P1',
    regex: /(?:axe-core\s+violation|WCAG\s+2\.1\s+AA\s+violation|accessibility\s+violations?\s+found|expected\s+no\s+a11y\s+violations)/i,
    applicableJobs: E2E_ONLY,
    remediationFile: 'server/v4WcagStaticSourceAudit.ts',
    reproCommand: 'node --import tsx --test server/v4WcagStaticSourceAudit.test.ts',
    summary: 'Playwright automated WCAG 2.1 AA accessibility check reported violations.',
  },
  {
    code: 'PLAYWRIGHT_TIMEOUT',
    severity: 'P1',
    regex: /(?:Timeout\s+\d+ms\s+exceeded|waiting\s+for\s+locator\(|page\.goto:\s*Timeout|Test\s+timeout\s+of\s+\d+ms\s+exceeded)/i,
    applicableJobs: E2E_ONLY,
    remediationFile: 'playwright.config.ts',
    reproCommand: 'npx playwright test --reporter=list',
    summary: 'Playwright E2E test timed out waiting for UI route or locator readiness.',
  },
];

const UNCLASSIFIED_FAILURE_RE =
  /(?:^|\n)\s*(?:Error:|FATAL:|FAIL\b|AssertionError\b|Process\s+completed\s+with\s+exit\s+code\s+[1-9]|npm\s+ERR!|not\s+ok\s+\d+\b)/i;

export interface CiTriageFinding {
  readonly code: CiBucketCode;
  readonly severity: CiSeverity;
  readonly job: CiJobName;
  readonly lineNumber: number;
  readonly excerptRedacted: string;
  readonly remediationFile: string;
  readonly reproCommand: string;
  readonly summary: string;
}

export interface CiTriageInput {
  jobName: string;
  rawLog: string;
  maxLogChars?: number;
}

export interface CiTriageReport {
  readonly validJob: boolean;
  readonly jobName: CiJobName | 'INVALID';
  readonly status: 'CLEAN' | 'FAILED' | 'INVALID_JOB';
  readonly overallSeverity: CiSeverity | 'NONE';
  readonly truncated: boolean;
  readonly scannedChars: number;
  readonly findings: readonly CiTriageFinding[];
  readonly triageDigestSha256: string;
}

/**
 * Scrubs Bearer tokens, DSNs, credentials, query secrets, and common vendor API key formats from CI log excerpts.
 */
export function redactCiLogSecrets(raw: string): string {
  return String(raw ?? '')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, '$1[REDACTED]:[REDACTED]@')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{4,}/gi, '$1[REDACTED]')
    .replace(/\b(password|passwd|pwd|secret|token|api_key|apikey|authorization)\s*[:=]\s*[^\s,;'"`]+/gi, '$1=[REDACTED]')
    .replace(/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/g, '[REDACTED_KEY]')
    .replace(/\brzp_(?:live|test)_[A-Za-z0-9]{8,}/g, '[REDACTED_KEY]')
    .replace(/\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{12,}/g, '[REDACTED_GH_TOKEN]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{12,}/g, '[REDACTED_GH_TOKEN]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED_SLACK_TOKEN]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ')
    .trim();
}

function boundExcerpt(rawLine: string): string {
  const redacted = redactCiLogSecrets(rawLine);
  if (redacted.length <= MAX_EXCERPT_CHARS) {
    return redacted;
  }
  return `${redacted.slice(0, MAX_EXCERPT_CHARS - 3)}...`;
}

function boundLogPayload(rawLog: string, maxChars: number): { text: string; truncated: boolean } {
  if (rawLog.length <= maxChars) {
    return { text: rawLog, truncated: false };
  }
  const headLen = Math.floor(maxChars * 0.35);
  const tailLen = maxChars - headLen;
  const bounded = `${rawLog.slice(0, headLen)}\n... [TRUNCATED] ...\n${rawLog.slice(rawLog.length - tailLen)}`;
  return { text: bounded, truncated: true };
}

function buildTriageDigest(params: {
  jobName: string;
  status: string;
  overallSeverity: string;
  truncated: boolean;
  findings: readonly CiTriageFinding[];
}): string {
  const canonical = [
    params.jobName,
    params.status,
    params.overallSeverity,
    params.truncated ? 'TRUNC' : 'FULL',
    params.findings.map((f) => `${f.severity}:${f.code}:${f.lineNumber}`).join(','),
  ].join('|');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Classifies a GitHub Actions job log deterministically into ranked remediation buckets.
 */
export function classifyRemoteCiFailure(input: CiTriageInput): CiTriageReport {
  const normalizedJob = typeof input.jobName === 'string' ? input.jobName.trim() : '';
  if (!Object.hasOwn(ALLOWED_CI_JOBS, normalizedJob)) {
    const digest = buildTriageDigest({
      jobName: 'INVALID',
      status: 'INVALID_JOB',
      overallSeverity: 'P0',
      truncated: false,
      findings: [],
    });
    return Object.freeze({
      validJob: false,
      jobName: 'INVALID',
      status: 'INVALID_JOB',
      overallSeverity: 'P0',
      truncated: false,
      scannedChars: 0,
      findings: Object.freeze([]),
      triageDigestSha256: digest,
    });
  }

  const job = ALLOWED_CI_JOBS[normalizedJob];
  const maxChars =
    typeof input.maxLogChars === 'number' && Number.isInteger(input.maxLogChars) && input.maxLogChars >= 256
      ? input.maxLogChars
      : DEFAULT_MAX_LOG_CHARS;

  const rawText = typeof input.rawLog === 'string' ? input.rawLog : '';
  const { text, truncated } = boundLogPayload(rawText, maxChars);
  const lines = text.split(/\r?\n/);

  const matchedByCode = new Map<CiBucketCode, CiTriageFinding>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.trim().length === 0) continue;

    for (const rule of CI_TRIAGE_RULES) {
      if (!rule.applicableJobs.has(job)) continue;
      if (matchedByCode.has(rule.code)) continue;
      if (rule.regex.test(line)) {
        matchedByCode.set(
          rule.code,
          Object.freeze({
            code: rule.code,
            severity: rule.severity,
            job,
            lineNumber: i + 1,
            excerptRedacted: boundExcerpt(line),
            remediationFile: rule.remediationFile,
            reproCommand: rule.reproCommand,
            summary: rule.summary,
          })
        );
      }
    }
  }

  // Fail-closed UNKNOWN fallback when unrecognized error/failure markers exist
  if (matchedByCode.size === 0 && UNCLASSIFIED_FAILURE_RE.test(text)) {
    let firstFailureLine = 1;
    let firstExcerpt = 'Unclassified CI job failure detected';
    for (let i = 0; i < lines.length; i++) {
      if (UNCLASSIFIED_FAILURE_RE.test(lines[i])) {
        firstFailureLine = i + 1;
        firstExcerpt = boundExcerpt(lines[i]);
        break;
      }
    }
    matchedByCode.set(
      'UNKNOWN',
      Object.freeze({
        code: 'UNKNOWN',
        severity: 'P1',
        job,
        lineNumber: firstFailureLine,
        excerptRedacted: firstExcerpt,
        remediationFile: '.github/workflows/ci.yml',
        reproCommand: `gh run view --job=${job} --log-failed`,
        summary: 'Unrecognized CI failure signature; manual inspection required (fail-closed).',
      })
    );
  }

  const findings = Array.from(matchedByCode.values()).sort((a, b) => {
    const rankA = SEVERITY_RANK_MAP.get(a.severity) ?? 99;
    const rankB = SEVERITY_RANK_MAP.get(b.severity) ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return a.code.localeCompare(b.code);
  });

  const status = findings.length === 0 ? 'CLEAN' : 'FAILED';
  const overallSeverity: CiSeverity | 'NONE' = findings.length === 0 ? 'NONE' : findings[0].severity;

  const triageDigestSha256 = buildTriageDigest({
    jobName: job,
    status,
    overallSeverity,
    truncated,
    findings,
  });

  return Object.freeze({
    validJob: true,
    jobName: job,
    status,
    overallSeverity,
    truncated,
    scannedChars: text.length,
    findings: Object.freeze(findings),
    triageDigestSha256,
  });
}
