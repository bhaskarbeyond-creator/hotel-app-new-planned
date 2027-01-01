#!/usr/bin/env tsx
/**
 * [V4-SQL-GUARD] Concrete CLI guard for the SQL template safety scanner.
 *
 * `server/v4SqlTemplateSafetyCheck.ts` detects string-interpolated SQL (an injection sink class that
 * `scripts/check-secrets.mjs` does not model) but nothing in the repository executed it outside its own unit
 * tests. This script runs it over the real production tree, holds the lane-owned core files to an absolute
 * zero, ratchets the inherited debt elsewhere, and proves with positive controls that the scanner is not
 * vacuous — a guard that reports zero because it detects nothing is worse than no guard at all.
 *
 * Usage:
 *   npm run verify:v4-sql-template-safety
 *   tsx scripts/verify-v4-sql-template-safety.ts --json
 *
 * Exit code: 0 when every check passes, 1 on the first FAIL (fail-closed by design).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  auditSqlTemplates,
  collectProvenStaticConstantNames,
  type SqlTemplateAuditResult,
} from '../server/v4SqlTemplateSafetyCheck';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Local fail-closed helper; the explicit annotation is required for an TS assertion function. */
const assert: (condition: unknown, message: string) => asserts condition is true = (condition, message) => {
  if (condition !== true) throw new Error(message);
};

interface CheckResult {
  section: string;
  label: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

const results: CheckResult[] = [];

function record(section: string, label: string, run: () => string): void {
  try {
    results.push({ section, label, status: 'PASS', detail: run() });
  } catch (err) {
    results.push({
      section,
      label,
      status: 'FAIL',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Extensions that can carry a live query, and the test-file exclusion this guard documents. */
const SCAN_EXTENSIONS: readonly string[] = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs'];
const isProductionSource = (name: string): boolean =>
  SCAN_EXTENSIONS.includes(path.extname(name)) && !/\.test\.(ts|tsx|mts|cts|js|mjs)$/.test(name);

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, acc);
    else if (isProductionSource(entry.name)) acc.push(abs);
  }
  return acc;
}

function auditTree(dir: 'server' | 'src'): { files: number; unsafe: number; safe: number; report: SqlTemplateAuditResult[] } {
  const report = walk(path.join(ROOT, dir)).map((abs) =>
    auditSqlTemplates(fs.readFileSync(abs, 'utf8'), path.relative(ROOT, abs))
  );
  return {
    files: report.length,
    unsafe: report.reduce((n, r) => n + r.unsafeCount, 0),
    safe: report.reduce((n, r) => n + r.safeCount, 0),
    report,
  };
}

/**
 * Files the core API lane holds to an absolute standard. Every interpolation in these must be provably safe,
 * so no ratchet is involved: a new string-interpolated query here fails the guard immediately.
 */
const ZERO_TOLERANCE_FILES: readonly string[] = [
  'server/index.ts',
  'server/productApi.ts',
  'server/v4StatutoryCompliancePipeline.ts',
  'server/v4GstInvoiceCalculator.ts',
  'server/v4TdsSection194cCalc.ts',
  'server/v4EpfoEsicStatutoryCalc.ts',
  'server/v4ShiftMinimumWageGuard.ts',
  'server/v4MultiCityTaxZoneResolver.ts',
  'server/v4StatutoryReturnFormatter.ts',
];

/**
 * Inherited-debt ratchet, measured on the integrated tree when this guard was introduced (2027-01-01).
 * These counts are NOT an endorsement of the flagged code — they exist so the number can only go down.
 * Raising a value requires the owner who authorises it to change the constant in the same diff.
 */
const SQL_RATCHET: Readonly<Record<'server' | 'src', number>> = { server: 572, src: 28 };

record('sql-template', 'lane-owned core files carry zero unsafe SQL interpolations', () => {
  let safeInterpolations = 0;
  const offenders: string[] = [];
  for (const rel of ZERO_TOLERANCE_FILES) {
    const res = auditSqlTemplates(fs.readFileSync(path.join(ROOT, rel), 'utf8'), rel);
    safeInterpolations += res.safeCount;
    if (!res.ok) {
      for (const f of res.findings) offenders.push(`${f.filePath}:${f.line} ${f.expression}`);
    }
  }
  assert(offenders.length === 0, `unsafe interpolations in the zero-tolerance set: ${offenders.slice(0, 5).join(' | ')}`);
  return `${ZERO_TOLERANCE_FILES.length} files audited, ${safeInterpolations} safe interpolations, 0 P0`;
});

record('sql-template', 'server/ unsafe-interpolation count does not grow past its ratchet', () => {
  const { files, unsafe, safe } = auditTree('server');
  assert(files > 200, `the walk must cover server/, saw ${files} files`);
  assert(unsafe <= SQL_RATCHET.server, `server/ unsafe=${unsafe} exceeds ratchet ${SQL_RATCHET.server}`);
  assert(safe > 200, `the scanner must be recognising safe parameterised patterns, saw ${safe}`);
  return `server/ ${files} files, unsafe=${unsafe} <= ${SQL_RATCHET.server}, safe=${safe}`;
});

record('sql-template', 'src/ unsafe-interpolation count does not grow past its ratchet', () => {
  const { files, unsafe } = auditTree('src');
  assert(files > 200, `the walk must cover src/, saw ${files} files`);
  assert(unsafe <= SQL_RATCHET.src, `src/ unsafe=${unsafe} exceeds ratchet ${SQL_RATCHET.src}`);
  return `src/ ${files} files, unsafe=${unsafe} <= ${SQL_RATCHET.src}`;
});

record('sql-template', 'positive control: a request-controlled interpolation is caught as P0', () => {
  const source = [
    "export function loadRow(req: { query: { id: string } }): string {",
    "  const sql = `SELECT * FROM bookings WHERE id = ${req.query.id}`;",
    "  return sql;",
    "}",
  ].join('\n');
  const res = auditSqlTemplates(source, 'synthetic/unsafe.ts');
  assert(res.ok === false, 'the scanner missed a textbook request-interpolated query');
  assert(res.unsafeCount === 1, `expected exactly 1 finding, got ${res.unsafeCount}`);
  const finding = res.findings[0];
  assert(finding.severity === 'P0', `severity must be P0, got ${finding.severity}`);
  assert(finding.code === 'UNSAFE_INTERPOLATION', `unexpected code ${finding.code}`);
  assert(finding.line === 2, `finding must point at the template line, got ${finding.line}`);
  assert(finding.filePath === 'synthetic/unsafe.ts', 'the finding must carry the file it came from');
  assert(typeof finding.snippet === 'string' && finding.snippet.length > 0, 'a finding needs a snippet for triage');
  return `caught '${finding.expression}' at ${finding.filePath}:${finding.line}`;
});

record('sql-template', 'positive control: the same query with a bind parameter is accepted', () => {
  const safe = auditSqlTemplates(
    "const sql = `SELECT * FROM bookings WHERE id = $1 AND tenant = $2`;\n",
    'synthetic/safe.ts'
  );
  assert(safe.ok === true, `a fully parameterised query was flagged: ${JSON.stringify(safe.findings[0])}`);
  assert(safe.unsafeCount === 0, 'unsafeCount must be zero for a bind-parameter query');
  const nonSql = auditSqlTemplates("const label = `Hello ${name}, welcome to the property`;\n", 'synthetic/prose.ts');
  assert(nonSql.ok === true, 'a non-SQL template must not be treated as a query');
  return `parameterised query + prose template both clean`;
});

record('sql-template', 'a proven static constant is trusted, an unproven one is not', () => {
  const proven = [
    "const ORDER_COL = 'created_at' as const;",
    "const q = `SELECT * FROM bookings ORDER BY ${ORDER_COL}`;",
  ].join('\n');
  const names = [...collectProvenStaticConstantNames(proven)];
  assert(names.includes('ORDER_COL'), `the constant should be proven static, saw [${names.join(',')}]`);
  assert(auditSqlTemplates(proven, 'synthetic/proven.ts').ok === true, 'a proven static identifier must be accepted');

  const tainted = [
    "let ORDER_COL = 'created_at';",
    "ORDER_COL = req.params.sort;",
    "const q = `SELECT * FROM bookings ORDER BY ${ORDER_COL}`;",
  ].join('\n');
  const taintedRes = auditSqlTemplates(tainted, 'synthetic/tainted.ts');
  assert(taintedRes.ok === false, 'an identifier reassigned from request input must not be trusted');
  assert(
    collectProvenStaticConstantNames(tainted).has('ORDER_COL') === false,
    'a reassigned identifier must not be reported as a proven static constant'
  );
  return `proven=[${names.join(',')}], tainted rejected (${taintedRes.findings[0].expression})`;
});

record('sql-template', 'the audit result contract is self-consistent', () => {
  const res = auditSqlTemplates(
    "const a = `SELECT 1 FROM t WHERE x = $1`;\nconst b = `DELETE FROM t WHERE id = ${userInput}`;\n",
    'synthetic/mixed.ts'
  );
  assert(res.safeCount + res.unsafeCount === res.findings.length + res.safeCount, 'counts must line up');
  assert(res.unsafeCount === res.findings.length, 'unsafeCount must equal the finding list length');
  assert(res.ok === (res.unsafeCount === 0), 'ok must be false whenever a finding exists');
  assert(res.filePath === 'synthetic/mixed.ts', 'the result must echo the file it audited');
  const empty = auditSqlTemplates('', 'synthetic/empty.ts');
  assert(empty.ok === true && empty.unsafeCount === 0 && empty.safeCount === 0, 'an empty file must be trivially clean');
  let threw = false;
  try {
    auditSqlTemplates(undefined as unknown as string, 'synthetic/bad.ts');
  } catch (err) {
    threw = err instanceof TypeError;
  }
  assert(threw, 'a non-string source must throw TypeError rather than return a clean result');
  return 'counts consistent, fail-closed on non-string input';
});

record('sql-template', 'test files are excluded from the ratchet but still auditable', () => {
  const testFiles = walk(path.join(ROOT, 'server')).filter((p) => p.endsWith('.test.ts'));
  assert(testFiles.length === 0, 'the production walk must skip test files');
  const res = auditSqlTemplates(
    "const probe = `SELECT * FROM pg_indexes WHERE tablename = ${tableName}`;\n",
    'server/v4Example.test.ts'
  );
  assert(res.unsafeCount === 1, 'the scanner must still report honestly when pointed at a test file directly');
  return 'production walk excludes tests; explicit audits of them still work';
});

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const failed = results.filter((r) => r.status === 'FAIL');
const jsonMode = process.argv.includes('--json');

if (jsonMode) {
  process.stdout.write(
    `${JSON.stringify(
      {
        guard: 'v4-sql-template-safety',
        passed: results.length - failed.length,
        failed: failed.length,
        total: results.length,
        ratchet: SQL_RATCHET,
        results,
      },
      null,
      2
    )}\n`
  );
} else {
  for (const r of results) {
    process.stdout.write(`${r.status.padEnd(4)} [${r.section}] ${r.label} — ${r.detail}\n`);
  }
  process.stdout.write(
    `\nV4 SQL TEMPLATE SAFETY GUARD: ${results.length - failed.length}/${results.length} checks passed ` +
      `(ratchet server<=${SQL_RATCHET.server}, src<=${SQL_RATCHET.src})\n`
  );
}

if (failed.length > 0) process.exitCode = 1;
