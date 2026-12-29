#!/usr/bin/env node
/**
 * CI Silent-Skip & TODO Guard (Zero External Dependencies)
 *
 * Parses TAP / `node:test` output from `--file <path>` or stdin and FAILS (exit 1)
 * on any `# skipped [1-9]...` or `# todo [1-9]...` unless explicitly allowlisted
 * via `--allow <pattern>` (with printed reason).
 *
 * Usage:
 *   node --test foo.test.ts | node scripts/check-silent-skips.mjs
 *   node scripts/check-silent-skips.mjs --file tap-output.txt --allow "DATABASE_URL not set" --reason "Requires PG16 job"
 *   node scripts/check-silent-skips.mjs --self-test
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SUMMARY_SKIP_RE = /^\s*#\s*(skipped|todo)\s+([1-9]\d*)\s*$/i;
const ZERO_SUMMARY_RE = /^\s*#\s*(skipped|todo)\s+0\s*$/i;
const TEST_DIRECTIVE_RE = /^\s*(?:ok|not ok)\s+\d+\b.*(?<!\\)#\s*(SKIP|TODO)(?:\s|$)(.*)$/i;

export function parseAllowArg(rawValue, cliReason) {
  const sepIdx = rawValue.indexOf('::');
  if (sepIdx !== -1) {
    const pattern = rawValue.slice(0, sepIdx).trim();
    const reason = rawValue.slice(sepIdx + 2).trim();
    return {
      pattern,
      reason: reason || cliReason || `explicitly allowlisted via --allow "${pattern}"`,
    };
  }
  const pattern = rawValue.trim();
  return {
    pattern,
    reason: cliReason?.trim() || `explicitly allowlisted via --allow "${pattern}"`,
  };
}

export function matchesAllowEntry(entry, text) {
  if (!entry || !entry.pattern) return false;
  if (entry.pattern.startsWith('/') && entry.pattern.lastIndexOf('/') > 0) {
    const lastSlash = entry.pattern.lastIndexOf('/');
    const body = entry.pattern.slice(1, lastSlash);
    const flags = entry.pattern.slice(lastSlash + 1);
    try {
      return new RegExp(body, flags).test(text);
    } catch {
      return text.toLowerCase().includes(entry.pattern.toLowerCase());
    }
  }
  return text.toLowerCase().includes(entry.pattern.toLowerCase());
}

/**
 * Analyzes raw TAP output for silent skips or TODOs.
 * Returns structured result with exact counts and printed allowlist matches.
 */
export function analyzeTapForSilentSkips(tapText, allowEntries = []) {
  const normalized = String(tapText ?? '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  const summarySkips = [];
  const summaryTodos = [];
  const directiveSkips = [];
  const directiveTodos = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;

    const sumMatch = SUMMARY_SKIP_RE.exec(line);
    if (sumMatch) {
      const kind = sumMatch[1].toLowerCase();
      const count = Number(sumMatch[2]);
      if (kind === 'skipped') {
        summarySkips.push({ lineNo, count, raw: line.trim() });
      } else {
        summaryTodos.push({ lineNo, count, raw: line.trim() });
      }
      continue;
    }

    const dirMatch = TEST_DIRECTIVE_RE.exec(line);
    if (dirMatch) {
      const kind = dirMatch[1].toUpperCase();
      const detail = dirMatch[2].trim();
      const item = { lineNo, kind, raw: line.trim(), detail };
      if (kind === 'SKIP') directiveSkips.push(item);
      else directiveTodos.push(item);
    }
  }

  const maxSummarySkipped = summarySkips.reduce((acc, s) => Math.max(acc, s.count), 0);
  const maxSummaryTodo = summaryTodos.reduce((acc, s) => Math.max(acc, s.count), 0);

  const allowlistedMatches = [];
  const unallowlisted = [];

  // Check individual directive lines first when present
  for (const dir of [...directiveSkips, ...directiveTodos]) {
    const matched = allowEntries.find((entry) => matchesAllowEntry(entry, dir.raw));
    if (matched) {
      allowlistedMatches.push({
        lineNo: dir.lineNo,
        kind: dir.kind,
        pattern: matched.pattern,
        reason: matched.reason,
        raw: dir.raw,
      });
    } else {
      unallowlisted.push({
        lineNo: dir.lineNo,
        kind: dir.kind,
        reason: `Unallowlisted # ${dir.kind} directive at line ${dir.lineNo}`,
        raw: dir.raw,
      });
    }
  }

  // Check `# skipped N` summaries: if directive lines exist, verify matched count covers summary total;
  // otherwise require an allow pattern matching the summary line itself or global context.
  for (const sum of summarySkips) {
    if (directiveSkips.length > 0) {
      const allowedDirectiveSkipCount = directiveSkips.filter((d) =>
        allowEntries.some((entry) => matchesAllowEntry(entry, d.raw))
      ).length;
      if (allowedDirectiveSkipCount < sum.count) {
        unallowlisted.push({
          lineNo: sum.lineNo,
          kind: 'SKIPPED_SUMMARY',
          reason: `Summary reports # skipped ${sum.count}, only ${allowedDirectiveSkipCount} directive(s) matched allowlist`,
          raw: sum.raw,
        });
      }
    } else {
      const matched = allowEntries.find((entry) => matchesAllowEntry(entry, sum.raw));
      if (matched) {
        allowlistedMatches.push({
          lineNo: sum.lineNo,
          kind: 'SKIPPED_SUMMARY',
          pattern: matched.pattern,
          reason: matched.reason,
          raw: sum.raw,
        });
      } else {
        unallowlisted.push({
          lineNo: sum.lineNo,
          kind: 'SKIPPED_SUMMARY',
          reason: `Unallowlisted summary '${sum.raw}' at line ${sum.lineNo}`,
          raw: sum.raw,
        });
      }
    }
  }

  for (const sum of summaryTodos) {
    if (directiveTodos.length > 0) {
      const allowedDirectiveTodoCount = directiveTodos.filter((d) =>
        allowEntries.some((entry) => matchesAllowEntry(entry, d.raw))
      ).length;
      if (allowedDirectiveTodoCount < sum.count) {
        unallowlisted.push({
          lineNo: sum.lineNo,
          kind: 'TODO_SUMMARY',
          reason: `Summary reports # todo ${sum.count}, only ${allowedDirectiveTodoCount} directive(s) matched allowlist`,
          raw: sum.raw,
        });
      }
    } else {
      const matched = allowEntries.find((entry) => matchesAllowEntry(entry, sum.raw));
      if (matched) {
        allowlistedMatches.push({
          lineNo: sum.lineNo,
          kind: 'TODO_SUMMARY',
          pattern: matched.pattern,
          reason: matched.reason,
          raw: sum.raw,
        });
      } else {
        unallowlisted.push({
          lineNo: sum.lineNo,
          kind: 'TODO_SUMMARY',
          reason: `Unallowlisted summary '${sum.raw}' at line ${sum.lineNo}`,
          raw: sum.raw,
        });
      }
    }
  }

  const zeroMarkerSeen = lines.some((l) => ZERO_SUMMARY_RE.test(l));

  return {
    ok: unallowlisted.length === 0,
    skippedCount: Math.max(maxSummarySkipped, directiveSkips.length),
    todoCount: Math.max(maxSummaryTodo, directiveTodos.length),
    allowlistedMatches,
    unallowlisted,
    zeroMarkerSeen,
  };
}

export function runSelfTest() {
  // 1. Clean TAP stream passes
  const cleanTap = [
    'TAP version 13',
    'ok 1 - auth gate enforces 401',
    '1..1',
    '# tests 1',
    '# pass 1',
    '# fail 0',
    '# skipped 0',
    '# todo 0',
  ].join('\n');
  const r1 = analyzeTapForSilentSkips(cleanTap);
  assert.equal(r1.ok, true, 'Clean TAP stream must pass');
  assert.equal(r1.skippedCount, 0);
  assert.equal(r1.todoCount, 0);

  // 2. Unallowlisted `# skipped 1` fails
  const silentSkipTap = [
    'TAP version 13',
    'ok 1 - live db smoke # SKIP DATABASE_URL not set',
    '1..1',
    '# tests 1',
    '# pass 0',
    '# fail 0',
    '# skipped 1',
    '# todo 0',
  ].join('\n');
  const r2 = analyzeTapForSilentSkips(silentSkipTap);
  assert.equal(r2.ok, false, '# skipped 1 without --allow must fail');
  assert.equal(r2.skippedCount, 1);

  // 3. Unallowlisted `# todo 2` fails
  const silentTodoTap = [
    'TAP version 13',
    'ok 1 - first # TODO wire later',
    'ok 2 - second # TODO wire later',
    '# skipped 0',
    '# todo 2',
  ].join('\n');
  const r3 = analyzeTapForSilentSkips(silentTodoTap);
  assert.equal(r3.ok, false, '# todo 2 without --allow must fail');
  assert.equal(r3.todoCount, 2);

  // 4. Allowlisted skip passes and captures printed reason
  const r4 = analyzeTapForSilentSkips(silentSkipTap, [
    parseAllowArg('DATABASE_URL not set::PG16 unavailable in offline unit lane'),
  ]);
  assert.equal(r4.ok, true, 'Explicitly allowlisted skip must pass');
  assert.equal(r4.allowlistedMatches.length, 1);
  assert.equal(r4.allowlistedMatches[0].reason, 'PG16 unavailable in offline unit lane');

  // 5. Partial allowlist fails when a second skip does NOT match --allow
  const mixedSkipTap = [
    'TAP version 13',
    'ok 1 - pg test # SKIP DATABASE_URL not set',
    'ok 2 - broken route # SKIP lazily disabled',
    '# skipped 2',
    '# todo 0',
  ].join('\n');
  const r5 = analyzeTapForSilentSkips(mixedSkipTap, [
    parseAllowArg('DATABASE_URL not set', 'Expected in unit-only job'),
  ]);
  assert.equal(r5.ok, false, 'Mixed allowlisted + unallowlisted skips must fail');
  assert.ok(r5.unallowlisted.length >= 1);

  // 6. Summary-only `# skipped 3` without directive lines fails cleanly
  const summaryOnlyTap = 'TAP version 13\n# tests 5\n# pass 2\n# skipped 3\n# todo 0\n';
  const r6 = analyzeTapForSilentSkips(summaryOnlyTap);
  assert.equal(r6.ok, false);
  assert.equal(r6.skippedCount, 3);

  // 7. Escaped `\#` inside node:test test titles does not trigger false # SKIP / # TODO directives
  const escapedTitleTap = [
    'TAP version 13',
    'ok 1 - handles \\# skipped 1 and \\# todo 1 in test name',
    '1..1',
    '# tests 1',
    '# pass 1',
    '# fail 0',
    '# skipped 0',
    '# todo 0',
  ].join('\n');
  const r7 = analyzeTapForSilentSkips(escapedTitleTap);
  assert.equal(r7.ok, true, 'Escaped \\# in test title must not be treated as a TAP SKIP/TODO directive');
  assert.equal(r7.skippedCount, 0);
  assert.equal(r7.todoCount, 0);

  return { passed: 7, failed: 0 };
}

function parseCliArgs(argv) {
  let filePath = null;
  let selfTest = false;
  let globalReason = null;
  const rawAllows = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--self-test') {
      selfTest = true;
    } else if (arg === '--file') {
      filePath = argv[++i] ?? null;
      if (!filePath) throw new Error('--file requires a path argument');
    } else if (arg.startsWith('--file=')) {
      filePath = arg.slice('--file='.length);
    } else if (arg === '--allow') {
      const val = argv[++i];
      if (!val || !val.trim()) throw new Error('--allow requires a non-empty pattern');
      rawAllows.push(val);
    } else if (arg.startsWith('--allow=')) {
      const val = arg.slice('--allow='.length);
      if (!val.trim()) throw new Error('--allow requires a non-empty pattern');
      rawAllows.push(val);
    } else if (arg === '--reason') {
      globalReason = argv[++i] ?? null;
    } else if (arg.startsWith('--reason=')) {
      globalReason = arg.slice('--reason='.length);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    filePath,
    selfTest,
    allowEntries: rawAllows.map((raw) => parseAllowArg(raw, globalReason)),
  };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  let parsed;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`SILENT-SKIP GUARD CLI ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  if (parsed.selfTest) {
    const res = runSelfTest();
    console.log(
      `SILENT-SKIP GUARD SELF-TEST PASS: ${res.passed} assertions passed, ${res.failed} failed.`
    );
    process.exit(0);
  }

  const input = parsed.filePath
    ? fs.readFileSync(path.resolve(process.cwd(), parsed.filePath), 'utf8')
    : fs.readFileSync(0, 'utf8');

  const result = analyzeTapForSilentSkips(input, parsed.allowEntries);

  for (const allowed of result.allowlistedMatches) {
    console.log(
      `ALLOWLISTED [${allowed.kind}] pattern=${JSON.stringify(allowed.pattern)} reason=${JSON.stringify(allowed.reason)} line=${allowed.lineNo}`
    );
  }

  if (!result.ok) {
    console.error(
      `SILENT-SKIP GUARD FAILED: detected skipped=${result.skippedCount}, todo=${result.todoCount}, unallowlisted=${result.unallowlisted.length}`
    );
    for (const item of result.unallowlisted) {
      console.error(`  - line ${item.lineNo} [${item.kind}]: ${item.reason} | ${item.raw}`);
    }
    process.exit(1);
  }

  console.log(
    `SILENT-SKIP GUARD PASS: skipped=${result.skippedCount} (allowlisted=${result.allowlistedMatches.length}), todo=${result.todoCount}.`
  );
}
