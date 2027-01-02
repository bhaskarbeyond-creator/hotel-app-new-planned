#!/usr/bin/env node
/**
 * AtithiOps V4 — GitHub Actions CI Workflow Integrity Validator
 *
 * Pure zero-dependency Node ESM validator checking `.github/workflows/ci.yml` for:
 *   1. Valid YAML indentation and zero tab characters (`\t`).
 *   2. Required CI jobs (`verify`, `postgres16`, `e2e`) present with `runs-on` & `steps`.
 *   3. Every referenced `db/migrations/*.sql` file exists on disk (exact filename match), and disk
 *      migrations that CI applies through a `for prefix in 0NN ...; do files=(db/migrations/${prefix}*.sql)`
 *      glob are counted as wired instead of being reported as unwired. Without that expansion the report
 *      claimed `db/migrations/034_v4_08h3_settings_governance.sql` was never applied, while a fresh database
 *      built from the CI sequence contains both of its tables (verified against postgres:16).
 *   4. Every referenced `server/*.test.ts` file exists on disk (exact filename match).
 *   5. Zero hardcoded secret literals (API keys, PATs, JWTs, PEMs, non-CI credentials).
 *
 * Honest reporting (zero fake green): exits non-zero whenever any broken path,
 * missing job, tab/indentation issue, or secret literal is found.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REQUIRED_CI_JOBS = Object.freeze(['verify', 'postgres16', 'e2e']);

const DEFAULT_CI_REL_PATH = '.github/workflows/ci.yml';
const BLOCK_SCALAR_HEADER_RE = /^[^#]*:\s*(?:[|>][-+]?\d*|\d+[|>][-+]?)\s*(?:#.*)?$/;
const CI_SAFE_TEST_PASSWORDS = new Set(['ci_test_password', 'ci_runtime_password']);

/**
 * Secret literal detectors constructed dynamically so this validator never
 * matches its own source code.
 */
function buildSecretRules() {
  return [
    {
      name: 'Stripe live key',
      re: new RegExp(`\\b${'sk_'}${'live_'}[A-Za-z0-9]{4,}`, 'g'),
    },
    {
      name: 'Razorpay live key',
      re: new RegExp(`\\b${'rzp_'}${'live_'}[A-Za-z0-9]{4,}`, 'g'),
    },
    {
      name: 'GitHub classic PAT',
      re: new RegExp(`\\b${'ghp_'}[A-Za-z0-9]{4,}`, 'g'),
    },
    {
      name: 'GitHub fine-grained PAT',
      re: new RegExp(`\\b${'github_'}${'pat_'}[A-Za-z0-9_]{4,}`, 'g'),
    },
    {
      name: 'AWS access key',
      re: new RegExp(`\\b${'AK'}${'IA'}[0-9A-Z]{16}\\b`, 'g'),
    },
    {
      name: 'Google API key',
      re: new RegExp(`\\b${'AI'}${'za'}[0-9A-Za-z_-]{20,}`, 'g'),
    },
    {
      name: 'Hardcoded 3-segment JWT',
      re: new RegExp(`\\b${'eyJ'}[A-Za-z0-9_-]{8,}\\.${'eyJ'}[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\b`, 'g'),
    },
    {
      name: 'PEM private key block',
      re: new RegExp(`-----${'BEGIN'} (?:[A-Z0-9 ]+ )?${'PRIVATE KEY'}-----`, 'g'),
    },
  ];
}

function getLeadingSpaces(line) {
  let count = 0;
  while (count < line.length && line[count] === ' ') {
    count += 1;
  }
  return count;
}

/**
 * 1. Validates YAML indentation & tab hygiene across the entire workflow file.
 *    - Zero `\t` tab characters allowed anywhere.
 *    - Outside YAML block scalars (`|`, `|-`, `>`, `>-`), non-blank, non-comment
 *      lines must use consistent 2-space indentation (`indent % 2 === 0`) and
 *      must not jump indentation without a mapping/sequence parent.
 *
 * @param {string} yamlText
 */
export function inspectYamlIndentationAndTabs(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const tabLines = [];
  const oddIndentLines = [];
  const indentJumpErrors = [];

  let inBlockScalar = false;
  let blockParentIndent = -1;
  let blockContentIndent = -1;
  let prevStructuralIndent = 0;
  let prevAllowsChild = true;
  let hasJobsSection = false;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const rawLine = lines[i];

    if (rawLine.includes('\t')) {
      tabLines.push({ line: lineNo, snippet: rawLine.trim().slice(0, 80) });
      continue;
    }

    const trimmed = rawLine.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }

    const indent = getLeadingSpaces(rawLine);

    if (inBlockScalar) {
      if (indent > blockParentIndent) {
        if (blockContentIndent === -1) {
          blockContentIndent = indent;
        }
        if (indent >= blockContentIndent) {
          continue;
        }
      }
      // Dropped back out of block scalar
      inBlockScalar = false;
      blockParentIndent = -1;
      blockContentIndent = -1;
    }

    if (indent % 2 !== 0) {
      oddIndentLines.push({ line: lineNo, indent, snippet: trimmed.slice(0, 80) });
    }

    // Top-level check for `jobs:`
    if (indent === 0 && /^jobs\s*:/.test(trimmed)) {
      hasJobsSection = true;
    }

    // Detect unexpected indentation jump outside block scalars
    if (!prevAllowsChild && indent > prevStructuralIndent) {
      indentJumpErrors.push({
        line: lineNo,
        indent,
        prevIndent: prevStructuralIndent,
        snippet: trimmed.slice(0, 80),
      });
    }

    // Determine whether this YAML line opens a child block or multiline flow/scalar
    const stripInlineComment = trimmed.replace(/\s+#.*$/, '');
    const startsBlockScalar = BLOCK_SCALAR_HEADER_RE.test(stripInlineComment);
    if (startsBlockScalar) {
      inBlockScalar = true;
      blockParentIndent = indent;
      blockContentIndent = -1;
    }

    const isSequenceItem = /^-\s+/.test(trimmed) || trimmed === '-';
    const endsWithColon = /:\s*$/.test(stripInlineComment);
    const hasMappingKeyWithEmptyOrCollection =
      /^[^:]+:\s*(?:\[.*|\{.*)?$/.test(stripInlineComment) && !stripInlineComment.endsWith(']');
    const isQuotedContinuation = trimmed.endsWith('\\') || trimmed.endsWith('[');

    prevAllowsChild =
      isSequenceItem || endsWithColon || hasMappingKeyWithEmptyOrCollection || isQuotedContinuation || startsBlockScalar;
    prevStructuralIndent = isSequenceItem ? indent + 2 : indent;
  }

  const blockers = [];
  for (const t of tabLines) {
    blockers.push(`Line ${t.line}: forbidden tab character in YAML ("${t.snippet}")`);
  }
  for (const o of oddIndentLines) {
    blockers.push(`Line ${o.line}: invalid odd YAML indentation (${o.indent} spaces) at "${o.snippet}"`);
  }
  for (const j of indentJumpErrors) {
    blockers.push(
      `Line ${j.line}: unexpected indentation jump from ${j.prevIndent} to ${j.indent} spaces at "${j.snippet}"`
    );
  }
  if (!hasJobsSection) {
    blockers.push('Missing top-level "jobs:" mapping in CI workflow');
  }

  return {
    ok: blockers.length === 0,
    totalLines: lines.length,
    tabLines,
    oddIndentLines,
    indentJumpErrors,
    hasJobsSection,
    blockers,
  };
}

/**
 * 2. Inspects top-level `jobs:` definitions and verifies required jobs (`verify`,
 *    `postgres16`, `e2e`) are present with `runs-on` and `steps` configured.
 *
 * @param {string} yamlText
 * @param {readonly string[]} requiredJobs
 */
export function inspectRequiredJobs(yamlText, requiredJobs = REQUIRED_CI_JOBS) {
  const lines = yamlText.split(/\r?\n/);
  const jobs = new Map();
  let inJobs = false;
  let currentJob = null;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (rawLine.includes('\t')) continue;
    const trimmed = rawLine.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const indent = getLeadingSpaces(rawLine);

    if (indent === 0) {
      inJobs = /^jobs\s*:\s*(?:#.*)?$/.test(trimmed);
      currentJob = null;
      continue;
    }

    if (!inJobs) continue;

    if (indent === 2) {
      const m = /^([A-Za-z0-9_-]+)\s*:\s*(?:#.*)?$/.exec(trimmed);
      if (m) {
        const jobId = m[1];
        const existing = jobs.get(jobId);
        if (existing) {
          existing.duplicateLines.push(i + 1);
          currentJob = existing;
        } else {
          currentJob = {
            id: jobId,
            line: i + 1,
            duplicateLines: [],
            hasRunsOn: false,
            hasSteps: false,
          };
          jobs.set(jobId, currentJob);
        }
      } else {
        currentJob = null;
      }
      continue;
    }

    if (indent === 4 && currentJob) {
      if (/^runs-on\s*:/.test(trimmed)) currentJob.hasRunsOn = true;
      if (/^steps\s*:/.test(trimmed)) currentJob.hasSteps = true;
    }
  }

  const foundJobs = [...jobs.values()];
  const missingJobs = [];
  const blockers = [];

  for (const job of foundJobs) {
    if (job.duplicateLines.length > 0) {
      blockers.push(`Duplicate CI job "${job.id}" defined at lines ${job.line}, ${job.duplicateLines.join(', ')}`);
    }
  }

  for (const reqJob of requiredJobs) {
    const info = jobs.get(reqJob);
    if (!info) {
      missingJobs.push(reqJob);
      blockers.push(`Missing required CI job "${reqJob}" under jobs:`);
    } else {
      if (!info.hasRunsOn) {
        blockers.push(`CI job "${reqJob}" (line ${info.line}) is missing runs-on`);
      }
      if (!info.hasSteps) {
        blockers.push(`CI job "${reqJob}" (line ${info.line}) is missing steps`);
      }
    }
  }

  return {
    ok: blockers.length === 0,
    requiredJobs: [...requiredJobs],
    foundJobs,
    missingJobs,
    blockers,
  };
}

/**
 * Checks if `relPath` exists on disk AND matches exact filename casing
 * (prevents macOS/case-insensitive false passes before Linux Ubuntu CI).
 *
 * @param {string} rootDir
 * @param {string} relPath
 */
function existsWithExactCase(rootDir, relPath) {
  const parts = relPath.split('/').filter(Boolean);
  let cur = rootDir;
  for (const segment of parts) {
    if (!fs.existsSync(cur)) return false;
    const entries = fs.readdirSync(cur);
    if (!entries.includes(segment)) {
      return false;
    }
    cur = path.join(cur, segment);
  }
  return fs.existsSync(cur) && fs.statSync(cur).isFile();
}

/**
 * 3 & 4. Extracts all `db/migrations/*.sql` and `server/*.test.ts` (including nested
 * `server/.../*.test.ts`) references from `ci.yml` and verifies every referenced path exists on disk.
 *
 * @param {string} yamlText
 * @param {string} rootDir
 */
export function inspectReferencedFiles(yamlText, rootDir) {
  const lines = yamlText.split(/\r?\n/);
  const migrationRe = /\bdb\/migrations\/[A-Za-z0-9_.-]+\.sql\b/g;
  const serverTestRe = /\bserver\/[A-Za-z0-9_./-]+\.test\.ts\b/g;

  /** @type {Map<string, number[]>} */
  const migrationRefs = new Map();
  /** @type {Map<string, number[]>} */
  const serverTestRefs = new Map();
  // Migration prefixes applied through a shell glob rather than a literal path, e.g.
  //   for prefix in 034 035 036 037 038; do
  //     files=(db/migrations/${prefix}*.sql db/migration-slices/${prefix}*.sql)
  // Recorded only when the loop actually expands `db/migrations/${prefix}*`, so a comment that merely
  // mentions prefixes cannot mark anything as wired.
  /** @type {Map<string, number[]>} */
  const globPrefixes = new Map();

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const line = lines[i];

    migrationRe.lastIndex = 0;
    let m;
    while ((m = migrationRe.exec(line)) !== null) {
      const ref = m[0];
      const list = migrationRefs.get(ref) ?? [];
      list.push(lineNo);
      migrationRefs.set(ref, list);
    }

    const prefixLoop = /for\s+prefix\s+in\s+([0-9A-Za-z ]+);?\s*do/.exec(line);
    if (prefixLoop) {
      const window = lines.slice(i, Math.min(lines.length, i + 12)).join('\n');
      if (/db\/migrations\/\$\{?prefix\}?\*/.test(window)) {
        for (const prefix of prefixLoop[1].trim().split(/\s+/)) {
          const list = globPrefixes.get(prefix) ?? [];
          list.push(lineNo);
          globPrefixes.set(prefix, list);
        }
      }
    }

    serverTestRe.lastIndex = 0;
    let t;
    while ((t = serverTestRe.exec(line)) !== null) {
      const ref = t[0];
      const list = serverTestRefs.get(ref) ?? [];
      list.push(lineNo);
      serverTestRefs.set(ref, list);
    }
  }

  const missingMigrations = [];
  const presentMigrations = [];
  for (const [ref, refLines] of [...migrationRefs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (existsWithExactCase(rootDir, ref)) {
      presentMigrations.push({ path: ref, lines: refLines });
    } else {
      missingMigrations.push({ path: ref, lines: refLines });
    }
  }

  const missingServerTests = [];
  const presentServerTests = [];
  for (const [ref, refLines] of [...serverTestRefs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (existsWithExactCase(rootDir, ref)) {
      presentServerTests.push({ path: ref, lines: refLines });
    } else {
      missingServerTests.push({ path: ref, lines: refLines });
    }
  }

  const blockers = [];
  for (const missing of missingMigrations) {
    blockers.push(
      `Referenced migration does not exist on disk: ${missing.path} (CI line(s): ${missing.lines.join(', ')})`
    );
  }
  for (const missing of missingServerTests) {
    blockers.push(
      `Referenced server test does not exist on disk: ${missing.path} (CI line(s): ${missing.lines.join(', ')})`
    );
  }

  // Informational coverage: list disk migrations / server tests not yet wired into ci.yml
  const diskMigrationsDir = path.join(rootDir, 'db/migrations');
  const diskMigrations = fs.existsSync(diskMigrationsDir)
    ? fs
        .readdirSync(diskMigrationsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.sql'))
        .map((e) => `db/migrations/${e.name}`)
        .sort()
    : [];
  /** Paths reached only through a prefix glob (they are applied by CI, just not named literally). */
  const globCoveredOnDisk = diskMigrations.filter(
    (p) =>
      !migrationRefs.has(p) &&
      [...globPrefixes.keys()].some((prefix) => p.slice('db/migrations/'.length).startsWith(prefix))
  );
  const globCoveredSet = new Set(globCoveredOnDisk);
  const unreferencedMigrationsOnDisk = diskMigrations.filter(
    (p) => !migrationRefs.has(p) && !globCoveredSet.has(p)
  );

  const diskServerTests = [];
  const walkServerTests = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkServerTests(full);
      } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
        diskServerTests.push(path.relative(rootDir, full).replaceAll(path.sep, '/'));
      }
    }
  };
  walkServerTests(path.join(rootDir, 'server'));
  diskServerTests.sort();
  const unreferencedServerTestsOnDisk = diskServerTests.filter((p) => !serverTestRefs.has(p));

  return {
    migrations: {
      ok: missingMigrations.length === 0,
      referencedCount: migrationRefs.size,
      present: presentMigrations,
      missing: missingMigrations,
      unreferencedOnDisk: unreferencedMigrationsOnDisk,
      globCoveredOnDisk,
      globPrefixes: [...globPrefixes.keys()].sort(),
    },
    serverTests: {
      ok: missingServerTests.length === 0,
      referencedCount: serverTestRefs.size,
      present: presentServerTests,
      missing: missingServerTests,
      unreferencedOnDisk: unreferencedServerTestsOnDisk,
    },
    blockers,
  };
}

/**
 * 5. Scans CI YAML for hardcoded secret literals (live tokens, PATs, AWS/Google keys,
 *    JWTs, PEM private keys, and unexpected hardcoded passwords or DSN credentials
 *    outside explicit ephemeral local-CI container credentials).
 *
 * @param {string} yamlText
 */
export function inspectCiSecretLiterals(yamlText) {
  const rules = buildSecretRules();
  const lines = yamlText.split(/\r?\n/);
  const findings = [];
  const blockers = [];

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const line = lines[i];

    for (const rule of rules) {
      rule.re.lastIndex = 0;
      if (rule.re.test(line)) {
        findings.push({ line: lineNo, rule: rule.name });
        blockers.push(`Secret literal (${rule.name}) detected at CI line ${lineNo}`);
      }
    }

    // Check explicit KEY_OR_PASSWORD literals unless using ${{ secrets.* }} or CI container test dummies
    const envPassMatch = /\b(POSTGRES_PASSWORD|PGPASSWORD|DATABASE_URL|API_SECRET|JWT_SECRET|HMAC_SECRET|WEBHOOK_SECRET)\s*:\s*['"]?([^\s'"#]+)['"]?/.exec(
      line
    );
    if (envPassMatch) {
      const key = envPassMatch[1];
      const val = envPassMatch[2];
      const isSecretsExpr = val.includes('${{') || val.startsWith('$');
      // PostgreSQL URLs embed the password inline; extract it before the
      // ephemeral-CI dummy allow-list so CI test passwords inside a
      // connection URL are still recognised as safe (same precision rule as
      // the pgUrlRe check below).
      const urlEmbedded = /^[a-z][a-z0-9+.-]*:\/\/(?:[^:\/@]*):([^@\/]*)@/i.exec(val);
      const effectiveVal = urlEmbedded ? urlEmbedded[1] : val;
      if (!isSecretsExpr && !CI_SAFE_TEST_PASSWORDS.has(effectiveVal)) {
        findings.push({ line: lineNo, rule: `Hardcoded ${key}` });
        blockers.push(`Hardcoded credential literal for ${key} at CI line ${lineNo}`);
      }
    }

    // Check non-CI postgres:// URL credentials
    const pgUrlRe = /postgres(?:ql)?:\/\/([^:\s'"]+):([^@\s'"]+)@/g;
    let urlMatch;
    while ((urlMatch = pgUrlRe.exec(line)) !== null) {
      const password = urlMatch[2];
      const isSecretsExpr = password.includes('${{') || password.startsWith('$');
      if (!isSecretsExpr && !CI_SAFE_TEST_PASSWORDS.has(password)) {
        findings.push({ line: lineNo, rule: 'Hardcoded Postgres DSN password' });
        blockers.push(`Hardcoded non-CI Postgres DSN credential at CI line ${lineNo}`);
      }
    }
  }

  return {
    ok: blockers.length === 0,
    findings,
    blockers,
  };
}

/**
 * Runs complete CI workflow integrity validation against `rootDir`.
 *
 * @param {string} rootDir
 * @param {{ ciRelPath?: string, requiredJobs?: readonly string[] }} [options]
 */
export function runCiWorkflowIntegrityCheck(rootDir, options = {}) {
  const ciRelPath = options.ciRelPath ?? DEFAULT_CI_REL_PATH;
  const requiredJobs = options.requiredJobs ?? REQUIRED_CI_JOBS;
  const ciFullPath = path.join(rootDir, ciRelPath);

  if (!fs.existsSync(ciFullPath)) {
    const blocker = `Missing CI workflow file: ${ciRelPath}`;
    return {
      ok: false,
      ciPath: ciRelPath,
      checks: {
        yamlStructure: { ok: false, totalLines: 0, tabLines: [], oddIndentLines: [], indentJumpErrors: [], hasJobsSection: false, blockers: [blocker] },
        jobs: { ok: false, requiredJobs: [...requiredJobs], foundJobs: [], missingJobs: [...requiredJobs], blockers: [blocker] },
        migrations: {
        ok: false,
        referencedCount: 0,
        present: [],
        missing: [],
        unreferencedOnDisk: [],
        globCoveredOnDisk: [],
        globPrefixes: [],
      },
        serverTests: { ok: false, referencedCount: 0, present: [], missing: [], unreferencedOnDisk: [] },
        secrets: { ok: true, findings: [], blockers: [] },
      },
      summary: {
        blockerCount: 1,
        totalLines: 0,
        tabLineCount: 0,
        oddIndentCount: 0,
        requiredJobsFound: 0,
        referencedMigrationsCount: 0,
        missingMigrationsCount: 0,
        referencedServerTestsCount: 0,
        missingServerTestsCount: 0,
        secretFindingsCount: 0,
        unreferencedMigrationsOnDiskCount: 0,
        unreferencedServerTestsOnDiskCount: 0,
      },
      blockers: [blocker],
    };
  }

  const yamlText = fs.readFileSync(ciFullPath, 'utf8');
  const yamlStructure = inspectYamlIndentationAndTabs(yamlText);
  const jobs = inspectRequiredJobs(yamlText, requiredJobs);
  const refs = inspectReferencedFiles(yamlText, rootDir);
  const secrets = inspectCiSecretLiterals(yamlText);

  const blockers = [
    ...yamlStructure.blockers,
    ...jobs.blockers,
    ...refs.blockers,
    ...secrets.blockers,
  ];

  return {
    ok: blockers.length === 0,
    ciPath: ciRelPath,
    checks: {
      yamlStructure,
      jobs,
      migrations: refs.migrations,
      serverTests: refs.serverTests,
      secrets,
    },
    summary: {
      blockerCount: blockers.length,
      totalLines: yamlStructure.totalLines,
      tabLineCount: yamlStructure.tabLines.length,
      oddIndentCount: yamlStructure.oddIndentLines.length,
      requiredJobsFound: requiredJobs.length - jobs.missingJobs.length,
      referencedMigrationsCount: refs.migrations.referencedCount,
      missingMigrationsCount: refs.migrations.missing.length,
      referencedServerTestsCount: refs.serverTests.referencedCount,
      missingServerTestsCount: refs.serverTests.missing.length,
      secretFindingsCount: secrets.findings.length,
      unreferencedMigrationsOnDiskCount: refs.migrations.unreferencedOnDisk.length,
      unreferencedServerTestsOnDiskCount: refs.serverTests.unreferencedOnDisk.length,
    },
    blockers,
  };
}

function formatReport(report) {
  const lines = [];
  lines.push('=== AtithiOps CI Workflow Integrity Report ===');
  lines.push(`File: ${report.ciPath} (${report.summary.totalLines} lines)`);
  lines.push(`Status: ${report.ok ? 'PASS' : `FAIL (${report.summary.blockerCount} blocker(s))`}`);
  lines.push(
    `1. YAML Tabs/Indent: tabs=${report.summary.tabLineCount}, oddIndents=${report.summary.oddIndentCount}, ok=${report.checks.yamlStructure.ok}`
  );
  lines.push(
    `2. Required Jobs (${REQUIRED_CI_JOBS.join(', ')}): ${report.summary.requiredJobsFound}/${REQUIRED_CI_JOBS.length} present`
  );
  lines.push(
    `3. Referenced db/migrations/*.sql: ${report.summary.referencedMigrationsCount} referenced, ${report.summary.missingMigrationsCount} missing on disk`
  );
  lines.push(
    `4. Referenced server/*.test.ts: ${report.summary.referencedServerTestsCount} referenced, ${report.summary.missingServerTestsCount} missing on disk`
  );
  lines.push(
    `5. Secret Literals: ${report.summary.secretFindingsCount} finding(s)`
  );
  if (report.checks.migrations.unreferencedOnDisk.length > 0) {
    lines.push(
      `   [info] Disk migrations not yet wired in ci.yml (${report.checks.migrations.unreferencedOnDisk.length}): ${report.checks.migrations.unreferencedOnDisk.join(', ')}`
    );
  }
  // Emitted even when nothing is unwired, so a migration that is applied only through a prefix glob cannot
  // silently disappear from the coverage story: this line is where 034_v4_08h3_settings_governance.sql shows up.
  if ((report.checks.migrations.globCoveredOnDisk ?? []).length > 0) {
    lines.push(
      `   [info] Disk migrations wired via CI prefix glob (${report.checks.migrations.globCoveredOnDisk.length}): ${report.checks.migrations.globCoveredOnDisk.join(', ')} [prefixes: ${report.checks.migrations.globPrefixes.join(', ')}]`
    );
  }
  if (report.blockers.length > 0) {
    lines.push('--- Blockers ---');
    for (const b of report.blockers) {
      lines.push(` * ${b}`);
    }
  }
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const defaultRoot = path.resolve(__dirname, '..');
  const rootArgIdx = args.indexOf('--root');
  const rootDir =
    rootArgIdx !== -1 && args[rootArgIdx + 1]
      ? path.resolve(args[rootArgIdx + 1])
      : defaultRoot;

  const ciArgIdx = args.indexOf('--ci-path');
  const ciRelPath = ciArgIdx !== -1 && args[ciArgIdx + 1] ? args[ciArgIdx + 1] : DEFAULT_CI_REL_PATH;

  const report = runCiWorkflowIntegrityCheck(rootDir, { ciRelPath });
  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatReport(report)}\n`);
  }

  if (!report.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
