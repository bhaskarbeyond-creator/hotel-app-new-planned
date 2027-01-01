#!/usr/bin/env node
/**
 * AtithiOps V4 — Static Security Findings Triage, Categorizer & Remediation Reporter
 *
 * Dual-mode zero-dependency ESM tool:
 *   1. Ingests `server/v4StaticSecurityAudit.ts` and `docs/STATIC_SECURITY_REMEDIATION_LIST.md`
 *      when present in the repository snapshot (dynamic import / structured parser).
 *   2. Scans non-test `server/` runtime files directly for P0/P1/P2 static security findings
 *      when those upstream audit files are absent (or to supplement/cross-verify them):
 *        - P0: Unparameterized SQL template/string interpolation, dynamic eval/Function,
 *              hardcoded live secrets / fallback signing secrets.
 *        - P1: Unsafe `Number(...paise)` / `parseFloat(...paise)` float truncation in money paths.
 *        - P2: Swallowed `.catch(() => {})` or empty `catch {}` error handlers.
 *   3. Classifies every finding by severity (`P0` | `P1` | `P2`), subsystem `owner`, frozen-file
 *      exclusion status (`waveCCanonicalEffectsA.ts`, `waveCCanonicalEffectsB.ts`,
 *      `stubGapPackA.ts`, `server/index.ts`), and exact actionable `fixCommand`.
 *
 * Purely read-only reporter (never mutates source files); exits 0 with `--json` / report
 * unless `--fail-on-p0` / `--fail-on-findings` is explicitly passed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const AUDIT_MODULE_REL_PATH = 'server/v4StaticSecurityAudit.ts';
export const REMEDIATION_DOC_REL_PATH = 'docs/STATIC_SECURITY_REMEDIATION_LIST.md';

export const FROZEN_BATCH_EXCLUSIONS = Object.freeze([
  'server/waveCCanonicalEffectsA.ts',
  'server/waveCCanonicalEffectsB.ts',
  'server/stubGapPackA.ts',
  'server/index.ts',
]);

const FROZEN_BASENAMES = new Set([
  'waveCCanonicalEffectsA.ts',
  'waveCCanonicalEffectsB.ts',
  'stubGapPackA.ts',
  'index.ts',
]);

const SEVERITY_ORDER = Object.freeze({ P0: 0, P1: 1, P2: 2 });

/**
 * Strips `//` and `/* ... *\/` comments while keeping 1-based line numbers intact.
 * Also handles single/double quotes and regex literals to avoid comment parity drift.
 *
 * @param {string} source
 * @returns {string}
 */
export function stripCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  let quote = null;
  let inLineComment = false;
  let inBlockComment = false;
  let inRegex = false;
  let inRegexClass = false;
  let lastNonWs = '';

  const REGEX_PRECEDERS = new Set([
    '',
    '(',
    '[',
    '{',
    ',',
    ';',
    ':',
    '=',
    '!',
    '?',
    '&',
    '|',
    '+',
    '-',
    '*',
    '%',
    '^',
    '~',
    '<',
    '>',
    '\n',
  ]);

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
        lastNonWs = '\n';
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        out += '  ';
        i += 2;
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }

    if (inRegex) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '[') {
        inRegexClass = true;
      } else if (ch === ']' && inRegexClass) {
        inRegexClass = false;
      } else if (ch === '/' && !inRegexClass) {
        inRegex = false;
        lastNonWs = '/';
      } else if (ch === '\n') {
        inRegex = false;
        inRegexClass = false;
      }
      i += 1;
      continue;
    }

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        lastNonWs = quote;
        quote = null;
      } else if (ch === '\n' && quote !== '`') {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      out += '  ';
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      out += '  ';
      i += 2;
      continue;
    }
    if (ch === '/' && REGEX_PRECEDERS.has(lastNonWs)) {
      inRegex = true;
      inRegexClass = false;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (!/\s/.test(ch)) {
      lastNonWs = ch;
    } else if (ch === '\n') {
      lastNonWs = '\n';
    }
    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Checks whether a repo-relative path belongs to the frozen exclusion set
 * (`waveCCanonicalEffectsA.ts`, `waveCCanonicalEffectsB.ts`, `stubGapPackA.ts`, `server/index.ts`).
 *
 * @param {string} relPath
 * @returns {boolean}
 */
export function isFrozenServerFile(relPath) {
  const norm = relPath.replaceAll('\\', '/');
  if (FROZEN_BATCH_EXCLUSIONS.includes(norm)) return true;
  if (norm === 'server/index.ts') return true;
  const base = path.posix.basename(norm);
  return (
    base === 'waveCCanonicalEffectsA.ts' ||
    base === 'waveCCanonicalEffectsB.ts' ||
    base === 'stubGapPackA.ts' ||
    (norm.startsWith('server/') && norm === 'server/index.ts')
  );
}

/**
 * Maps a `server/` file path deterministically to its code owner group.
 *
 * @param {string} relPath
 * @returns {string}
 */
export function resolveOwnerForFile(relPath) {
  const norm = relPath.replaceAll('\\', '/');
  if (
    /\/(?:webhooks|cookieSession|adminMfa|auth|gm25Webhook|gm25Health|gm25PiiScrubber|gm25PublicIntake|gm25RateLimit|v4CsrfOriginGuard|v4CidrLockoutGuard|v4AuditChainVerifier)/i.test(
      norm
    )
  ) {
    return '@security-auth-owner';
  }
  if (
    /\/(?:pgRepositories|productPgRepository|payoutWorker|razorpayPayments|invoicePdf|gm25Settlement|gm25SignedReceipt|gm25Pg)/i.test(
      norm
    )
  ) {
    return '@payments-ledger-owner';
  }
  if (
    /\/(?:wave[A-Z]Api|standby|safetySos|scheduling|attendanceCoverage|unifiedApprovals|pilotOps|opsEngine|teamReliability|whatsapp)/i.test(
      norm
    )
  ) {
    return '@wave-ops-api-owner';
  }
  return '@platform-core-owner';
}

/**
 * Classifies rule category to severity (`P0` | `P1` | `P2`).
 *
 * @param {string} rule
 * @param {string} [hintSeverity]
 * @returns {'P0' | 'P1' | 'P2'}
 */
export function classifyFindingSeverity(rule, hintSeverity) {
  const upperHint = typeof hintSeverity === 'string' ? hintSeverity.trim().toUpperCase() : '';
  if (upperHint === 'P0' || upperHint === 'CRITICAL') return 'P0';
  if (upperHint === 'P1' || upperHint === 'HIGH') return 'P1';
  if (upperHint === 'P2' || upperHint === 'MEDIUM' || upperHint === 'LOW') return 'P2';

  const r = String(rule).toUpperCase();
  if (
    r.includes('SQL') ||
    r.includes('INJECTION') ||
    r.includes('SECRET') ||
    r.includes('EXEC') ||
    r.includes('EVAL') ||
    r.includes('ORIGIN_WILDCARD') ||
    r.includes('BYPASS')
  ) {
    return 'P0';
  }
  if (r.includes('PAISE') || r.includes('NUMBER') || r.includes('FLOAT') || r.includes('TIMING')) {
    return 'P1';
  }
  return 'P2';
}

/**
 * Resolves the exact regression test target + remediation command for a finding.
 *
 * @param {{ file: string, line: number, rule: string, severity: 'P0' | 'P1' | 'P2' }} finding
 * @param {string} rootDir
 * @returns {{ fixSummary: string, fixCommand: string }}
 */
export function buildRemediationAction(finding, rootDir) {
  const norm = finding.file.replaceAll('\\', '/');
  const base = path.posix.basename(norm, path.posix.extname(norm));

  // Pick closest matching regression test suite present in repo
  const candidates = [];
  const waveMatch = /^(wave[A-Z])Api$/i.exec(base);
  if (waveMatch) {
    candidates.push(`server/${waveMatch[1]}.test.ts`);
  }
  candidates.push(`server/${base}.test.ts`);
  candidates.push(`server/${base.replace(/Api$/i, '')}.test.ts`);
  if (norm.includes('webhooks') || norm.includes('pgRepositories') || norm.includes('db.ts')) {
    candidates.push('server/server.test.ts');
  }
  if (norm.includes('productPgRepository')) {
    candidates.push('server/pilotModules.test.ts');
  }
  if (norm.includes('standbyReplacementApi')) {
    candidates.push('server/standbyReplacementApi.test.ts');
  }

  let verifyTest = 'server/server.test.ts';
  for (const cand of candidates) {
    if (fs.existsSync(path.join(rootDir, cand))) {
      verifyTest = cand;
      break;
    }
  }

  let fixSummary;
  if (finding.rule === 'SWALLOWED_PROMISE_CATCH' || finding.rule === 'EMPTY_CATCH_BLOCK') {
    fixSummary =
      'Replace silent `.catch(() => {})` / empty catch with structured error logging (`logger.warn`/`logger.error`) or rethrow after cleanup.';
  } else if (finding.rule === 'UNSAFE_NUMBER_PAISE') {
    fixSummary =
      'Replace floating/unsafe `Number(*paise)` with strict integer `BigInt` or canonical decimal-string serializer (`parseStrictPaiseBigInt`).';
  } else if (finding.rule === 'UNPARAMETERIZED_SQL_INTERPOLATION') {
    fixSummary =
      'Convert template interpolation in SQL statement to positional `$1..$n` query parameters.';
  } else if (finding.rule === 'HARDCODED_SECRET_OR_FALLBACK') {
    fixSummary =
      'Remove hardcoded/fallback secret literal and require fail-closed env injection (`503 UNCONFIGURED`).';
  } else if (finding.rule === 'DYNAMIC_CODE_EXECUTION') {
    fixSummary = 'Eliminate dynamic code evaluation (`eval`/`new Function`) cleanly.';
  } else {
    fixSummary = `Remediate ${finding.rule} at ${norm}:${finding.line} and verify invariants.`;
  }

  const fixCommand = `npx tsx --test ${verifyTest} && node scripts/fix-report-static-sec.mjs --file ${norm} --json`;
  return { fixSummary, fixCommand };
}

/**
 * Parses `docs/STATIC_SECURITY_REMEDIATION_LIST.md` when present in a workspace.
 * Supports Markdown table rows (`| P1 | rule | path:line | owner | ... |`) and bullets.
 *
 * @param {string} docText
 */
export function parseRemediationDocFindings(docText) {
  const results = [];
  const lines = docText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || /^\|[\s:-]+\|/.test(line)) continue;

    // Match Markdown table rows containing file:line
    if (line.startsWith('|')) {
      const cells = line
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      const locCell = cells.find((c) => /[A-Za-z0-9_./-]+\.[tj]s:\d+/.test(c));
      if (locCell) {
        const m = /([A-Za-z0-9_./-]+\.[tj]s):(\d+)/.exec(locCell);
        if (m) {
          const sevCell = cells.find((c) => /^(?:P[0-2]|CRITICAL|HIGH|MEDIUM|LOW)$/i.test(c));
          const ruleCell =
            cells.find(
              (c) => c !== locCell && c !== sevCell && /^[A-Z0-9_:-]{4,}$/.test(c)
            ) ?? 'DOC_REMEDIATION_ITEM';
          results.push({
            source: REMEDIATION_DOC_REL_PATH,
            file: m[1].replaceAll('\\', '/'),
            line: Number.parseInt(m[2], 10),
            rule: ruleCell,
            severityHint: sevCell,
            snippet: line.slice(0, 140),
          });
          continue;
        }
      }
    }

    // Match bullet items e.g. `- [P1] server/waveEApi.ts:507 ...`
    const bulletLoc = /([A-Za-z0-9_./-]+\.[tj]s):(\d+)/.exec(line);
    if (bulletLoc && /^[-*]/.test(line)) {
      const sevMatch = /\b(P[0-2]|CRITICAL|HIGH|MEDIUM|LOW)\b/i.exec(line);
      const ruleMatch = /\b([A-Z]{2,}(?:_[A-Z0-9]{2,})+)\b/.exec(line);
      results.push({
        source: REMEDIATION_DOC_REL_PATH,
        file: bulletLoc[1].replaceAll('\\', '/'),
        line: Number.parseInt(bulletLoc[2], 10),
        rule: ruleMatch ? ruleMatch[1] : 'DOC_REMEDIATION_ITEM',
        severityHint: sevMatch ? sevMatch[1] : undefined,
        snippet: line.slice(0, 140),
      });
    }
  }

  return results;
}

/**
 * Dynamically loads/parses `server/v4StaticSecurityAudit.ts` if present in `rootDir`.
 *
 * @param {string} rootDir
 */
export async function loadUpstreamStaticSecurityAudit(rootDir) {
  const absPath = path.join(rootDir, AUDIT_MODULE_REL_PATH);
  if (!fs.existsSync(absPath)) {
    return { present: false, findings: [], loadError: null };
  }

  try {
    const modUrl = pathToFileURL(absPath).href;
    const mod = await import(modUrl);
    const fn =
      mod.runStaticSecurityAudit ??
      mod.auditStaticSecurity ??
      mod.scanStaticSecurity ??
      mod.default;

    let rawList = [];
    if (typeof fn === 'function') {
      const out = await fn(rootDir);
      rawList = Array.isArray(out)
        ? out
        : Array.isArray(out?.findings)
          ? out.findings
          : Array.isArray(out?.violations)
            ? out.violations
            : [];
    } else if (Array.isArray(mod.STATIC_SECURITY_FINDINGS)) {
      rawList = mod.STATIC_SECURITY_FINDINGS;
    }

    const normalized = rawList
      .filter((item) => item && typeof item.file === 'string')
      .map((item) => ({
        source: AUDIT_MODULE_REL_PATH,
        file: String(item.file).replaceAll('\\', '/'),
        line: typeof item.line === 'number' && Number.isFinite(item.line) ? item.line : 1,
        rule: String(item.rule ?? item.code ?? item.category ?? 'STATIC_SECURITY_FINDING'),
        severityHint: item.severity ? String(item.severity) : undefined,
        snippet: String(item.snippet ?? item.message ?? '').slice(0, 140),
      }));

    return { present: true, findings: normalized, loadError: null };
  } catch (err) {
    return {
      present: true,
      findings: [],
      loadError: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Scans comment-stripped TS/JS source code of a single `server/` file for
 * P0/P1/P2 static security findings cleanly.
 *
 * @param {string} relPath
 * @param {string} rawSource
 */
export function scanServerSourceText(relPath, rawSource) {
  const clean = stripCommentsPreserveLines(rawSource);
  const findings = [];

  const lineAt = (idx) => clean.slice(0, idx).split('\n').length;
  const snippetAt = (idx) => {
    const lineStart = clean.lastIndexOf('\n', idx) + 1;
    const lineEnd = clean.indexOf('\n', idx);
    return clean.slice(lineStart, lineEnd === -1 ? clean.length : lineEnd).trim().slice(0, 140);
  };

  // P0: Unparameterized SQL template literal with ${...} inside SQL verbs
  const sqlInterpRe =
    /`[^`]*\b(?:SELECT|INSERT\s+INTO|UPDATE\s+[A-Za-z_]|DELETE\s+FROM)\b[^`]*\$\{[^}]+\}[^`]*`/gi;
  let m;
  while ((m = sqlInterpRe.exec(clean)) !== null) {
    findings.push({
      source: 'built-in-static-scanner',
      file: relPath,
      line: lineAt(m.index),
      rule: 'UNPARAMETERIZED_SQL_INTERPOLATION',
      severityHint: 'P0',
      snippet: snippetAt(m.index),
    });
  }

  // P0: Hardcoded live API keys (constructed dynamically)
  const liveKeyRe = new RegExp(`\\b(?:${'sk_'}${'live_'}|${'rzp_'}${'live_'}|${'ghp_'}${''})[A-Za-z0-9]{6,}`, 'g');
  while ((m = liveKeyRe.exec(clean)) !== null) {
    findings.push({
      source: 'built-in-static-scanner',
      file: relPath,
      line: lineAt(m.index),
      rule: 'HARDCODED_SECRET_OR_FALLBACK',
      severityHint: 'P0',
      snippet: '[REDACTED_SECRET_LITERAL]',
    });
  }

  // P0: Dynamic code execution (eval / new Function)
  const dynExecRe = new RegExp(`\\b(?:${'ev'}${'al'}\\s*\\(|new\\s+${'Func'}${'tion'}\\s*\\()`, 'g');
  while ((m = dynExecRe.exec(clean)) !== null) {
    findings.push({
      source: 'built-in-static-scanner',
      file: relPath,
      line: lineAt(m.index),
      rule: 'DYNAMIC_CODE_EXECUTION',
      severityHint: 'P0',
      snippet: snippetAt(m.index),
    });
  }

  // P1: Unsafe JS Number(*paise) / parseFloat(*paise)
  const numCallRe = /\b(?:Number|parseFloat)\s*\(/g;
  while ((m = numCallRe.exec(clean)) !== null) {
    const startIdx = m.index;
    const openIdx = clean.indexOf('(', startIdx);
    if (openIdx === -1) continue;
    let depth = 1;
    let i = openIdx + 1;
    let quote = null;
    while (i < clean.length && depth > 0) {
      const ch = clean[i];
      if (quote) {
        if (ch === '\\' && i + 1 < clean.length) {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === "'" || ch === '"' || ch === '`') {
          quote = ch;
        } else if (ch === '(') {
          depth += 1;
        } else if (ch === ')') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      i += 1;
    }
    const argExpr = clean.slice(openIdx + 1, i);
    if (/paise/i.test(argExpr)) {
      findings.push({
        source: 'built-in-static-scanner',
        file: relPath,
        line: lineAt(startIdx),
        rule: 'UNSAFE_NUMBER_PAISE',
        severityHint: 'P1',
        snippet: snippetAt(startIdx),
      });
    }
  }

  // P2: Swallowed `.catch(() => {})` or empty `catch { }`
  const swallowedCatchRe = /\.catch\s*\(\s*\(\s*(?:_[A-Za-z0-9]*)?\s*\)\s*=>\s*\{\s*\}\s*\)/g;
  while ((m = swallowedCatchRe.exec(clean)) !== null) {
    findings.push({
      source: 'built-in-static-scanner',
      file: relPath,
      line: lineAt(m.index),
      rule: 'SWALLOWED_PROMISE_CATCH',
      severityHint: 'P2',
      snippet: snippetAt(m.index),
    });
  }

  const emptyCatchBlockRe = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
  while ((m = emptyCatchBlockRe.exec(clean)) !== null) {
    findings.push({
      source: 'built-in-static-scanner',
      file: relPath,
      line: lineAt(m.index),
      rule: 'EMPTY_CATCH_BLOCK',
      severityHint: 'P2',
      snippet: snippetAt(m.index),
    });
  }

  return findings;
}

function listRuntimeServerFiles(rootDir, singleFileRel) {
  if (singleFileRel) {
    const abs = path.join(rootDir, singleFileRel);
    return fs.existsSync(abs) ? [singleFileRel.replaceAll('\\', '/')] : [];
  }
  const serverDir = path.join(rootDir, 'server');
  if (!fs.existsSync(serverDir)) return [];

  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.isFile() &&
        /\.[cm]?[jt]s$/i.test(entry.name) &&
        !/\.test\.[cm]?[jt]s$/i.test(entry.name)
      ) {
        const rel = path.relative(rootDir, full).replaceAll(path.sep, '/');
        if (rel !== AUDIT_MODULE_REL_PATH) {
          out.push(rel);
        }
      }
    }
  };
  walk(serverDir);
  return out.sort();
}

/**
 * Generates the complete P0/P1/P2 categorized remediation report across `server/`
 * and any present `v4StaticSecurityAudit.ts` / `STATIC_SECURITY_REMEDIATION_LIST.md`.
 *
 * @param {string} rootDir
 * @param {{ fileFilter?: string, includeFrozen?: boolean }} [options]
 */
export async function generateStaticSecFixReport(rootDir, options = {}) {
  const upstreamAudit = await loadUpstreamStaticSecurityAudit(rootDir);
  const remediationDocPath = path.join(rootDir, REMEDIATION_DOC_REL_PATH);
  const hasRemediationDoc = fs.existsSync(remediationDocPath);
  const docFindings = hasRemediationDoc
    ? parseRemediationDocFindings(fs.readFileSync(remediationDocPath, 'utf8'))
    : [];

  const scannedFiles = listRuntimeServerFiles(rootDir, options.fileFilter);
  const localScanFindings = [];
  const frozenFilesEncountered = [];

  for (const relPath of scannedFiles) {
    const frozen = isFrozenServerFile(relPath);
    if (frozen) {
      frozenFilesEncountered.push(relPath);
      if (!options.includeFrozen) {
        continue;
      }
    }
    const raw = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
    localScanFindings.push(...scanServerSourceText(relPath, raw));
  }

  // Merge + deduplicate by (file, line, rule), preferring explicit upstream findings when present
  const dedupMap = new Map();
  for (const rawFinding of [...upstreamAudit.findings, ...docFindings, ...localScanFindings]) {
    const normFile = rawFinding.file.replaceAll('\\', '/');
    if (options.fileFilter && normFile !== options.fileFilter.replaceAll('\\', '/')) {
      continue;
    }
    const frozen = isFrozenServerFile(normFile) || FROZEN_BASENAMES.has(path.posix.basename(normFile));
    if (frozen && !options.includeFrozen) {
      continue;
    }

    const key = `${normFile}:${rawFinding.line}:${rawFinding.rule}`;
    if (dedupMap.has(key)) continue;

    const severity = classifyFindingSeverity(rawFinding.rule, rawFinding.severityHint);
    const owner = resolveOwnerForFile(normFile);
    const { fixSummary, fixCommand } = buildRemediationAction(
      { file: normFile, line: rawFinding.line, rule: rawFinding.rule, severity },
      rootDir
    );

    dedupMap.set(key, {
      id: `SEC-${String(dedupMap.size + 1).padStart(3, '0')}`,
      severity,
      rule: rawFinding.rule,
      file: normFile,
      line: rawFinding.line,
      owner,
      frozen,
      source: rawFinding.source,
      snippet: rawFinding.snippet,
      fixSummary,
      fixCommand,
    });
  }

  const findings = [...dedupMap.values()].sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const fileDiff = a.file.localeCompare(b.file);
    if (fileDiff !== 0) return fileDiff;
    return a.line - b.line;
  });

  // Re-index deterministic sequential IDs after final sort
  findings.forEach((f, idx) => {
    f.id = `SEC-${String(idx + 1).padStart(3, '0')}`;
  });

  const bySeverity = { P0: 0, P1: 0, P2: 0 };
  const byOwner = {};
  const byRule = {};

  for (const f of findings) {
    bySeverity[f.severity] += 1;
    byOwner[f.owner] = (byOwner[f.owner] ?? 0) + 1;
    byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
  }

  return {
    snapshotStatus: {
      hasV4StaticSecurityAudit: upstreamAudit.present,
      upstreamAuditLoadError: upstreamAudit.loadError,
      hasRemediationDoc,
      mode: upstreamAudit.present ? 'UPSTREAM_AUDIT_PLUS_LOCAL' : 'LOCAL_SERVER_FALLBACK_SCAN',
    },
    frozenExclusions: [...FROZEN_BATCH_EXCLUSIONS],
    frozenFilesSkipped: [...new Set(frozenFilesEncountered)].sort(),
    scannedFileCount: scannedFiles.length,
    totalFindings: findings.length,
    bySeverity,
    byOwner,
    byRule,
    findings,
  };
}

function formatHumanSummary(report) {
  const lines = [];
  lines.push('=== AtithiOps V4 Static Security Triage & Remediation Summary ===');
  lines.push(
    `Snapshot: mode=${report.snapshotStatus.mode}, v4StaticSecurityAudit.ts=${report.snapshotStatus.hasV4StaticSecurityAudit}, STATIC_SECURITY_REMEDIATION_LIST.md=${report.snapshotStatus.hasRemediationDoc}`
  );
  lines.push(
    `Scanned non-test server/ files: ${report.scannedFileCount} (frozen excluded: ${report.frozenFilesSkipped.join(', ') || 'none'})`
  );
  lines.push(
    `Findings (${report.totalFindings}): P0=${report.bySeverity.P0}, P1=${report.bySeverity.P1}, P2=${report.bySeverity.P2}`
  );
  lines.push(
    `Owners: ${Object.entries(report.byOwner)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')}`
  );
  lines.push('--- Categorized Remediation Queue ---');
  for (const f of report.findings) {
    lines.push(`[${f.severity}] ${f.id} | ${f.owner} | ${f.rule} | ${f.file}:${f.line}`);
    lines.push(`   Fix: ${f.fixSummary}`);
    lines.push(`   Cmd: ${f.fixCommand}`);
  }
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const failOnP0 = args.includes('--fail-on-p0');
  const failOnAny = args.includes('--fail-on-findings');
  const includeFrozen = args.includes('--include-frozen');

  const rootIdx = args.indexOf('--root');
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const defaultRoot = path.resolve(__dirname, '..');
  const rootDir =
    rootIdx !== -1 && args[rootIdx + 1] ? path.resolve(args[rootIdx + 1]) : defaultRoot;

  const fileIdx = args.indexOf('--file');
  const fileFilter = fileIdx !== -1 && args[fileIdx + 1] ? args[fileIdx + 1] : undefined;

  const report = await generateStaticSecFixReport(rootDir, {
    ...(fileFilter ? { fileFilter } : {}),
    includeFrozen,
  });

  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatHumanSummary(report)}\n`);
  }

  if ((failOnP0 && report.bySeverity.P0 > 0) || (failOnAny && report.totalFindings > 0)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
