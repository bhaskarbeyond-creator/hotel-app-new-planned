#!/usr/bin/env node
/**
 * AtithiOps V4 — Pre-CI Readiness Checker
 *
 * Pure Node ESM stdlib-only checker auditing:
 *   1. `db/migrations/` for duplicate numeric/slot prefixes and naming invariants.
 *   2. Wave C / GM25 tables created in `033*` migrations for BOTH
 *      `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
 *   3. Zero `Number(...paise)` casts in `033*` migrations and `033*`/GM25 companion files.
 *   4. `.github/workflows/ci.yml` references for every `033i..033x` migration
 *      (both `Apply migration and seed` and `Verify rollback and clean remigration`).
 *
 * Zero fake green: reports every missing migration, RLS gap, paise Number() cast,
 * and missing CI reference honestly and exits non-zero when blockers exist.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const EXPECTED_033_RANGE_SLOTS = Object.freeze([
  '033i',
  '033j',
  '033k',
  '033l',
  '033m',
  '033n',
  '033o',
  '033p',
  '033q',
  '033r',
  '033s',
  '033t',
  '033u',
  '033v',
  '033w',
  '033x',
]);

const MIGRATION_NAME_RE = /^(\d+)([a-z]*)_(.+)\.sql$/i;
const SOURCE_COMPANION_EXTS = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.sql']);

/**
 * Strips SQL `--` line comments and `/* ... *\/` block comments while preserving
 * single-quoted SQL string literals intact (approx line-count preserved).
 *
 * @param {string} sql
 * @returns {string}
 */
export function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  let inSingleQuote = false;
  let inBlockComment = false;
  let inLineComment = false;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i += 1;
      }
      continue;
    }

    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingleQuote = false;
      }
      i += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Replaces JS/TS `//` and `/* ... *\/` comments with spaces (preserving newlines
 * so 1-based line numbers remain accurate).
 *
 * @param {string} source
 * @returns {string}
 */
export function stripJsCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  let quote = null; // "'", '"', or '`'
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
 * Normalizes a SQL table identifier (unquoted lowercase, optional schema preserved).
 *
 * @param {string} rawIdent
 * @returns {string}
 */
export function normalizeSqlTableRef(rawIdent) {
  return rawIdent
    .trim()
    .replace(/"/g, '')
    .replace(/\s*\.\s*/g, '.')
    .toLowerCase();
}

/**
 * Extracts unqualified table name from `schema.table` or `table`.
 *
 * @param {string} normalizedRef
 * @returns {string}
 */
function unqualifiedName(normalizedRef) {
  const parts = normalizedRef.split('.');
  return parts[parts.length - 1];
}

/**
 * 1. Check `db/migrations/` for duplicate numeric prefixes and invalid migration names.
 *
 * Reports BOTH:
 *   - `exactSlotDuplicates`: same numeric+letter slot (e.g. `010` twice, `033k` twice) -> HARD BLOCKER
 *   - `sharedBaseNumericGroups`: shared base digits (e.g. `033` shared by `033_`, `033b_`, `033c_`, `033k_`)
 *     for transparent reporting; when multiple files share a numeric integer WITHOUT distinct letter suffixes,
 *     that is also treated as a blocker.
 *
 * @param {string} migrationsDir
 */
export function checkMigrationNumericPrefixes(migrationsDir) {
  if (!fs.existsSync(migrationsDir)) {
    return {
      ok: false,
      migrationsDir,
      totalFiles: 0,
      files: [],
      invalidFilenames: [],
      exactSlotDuplicates: [],
      sharedBaseNumericGroups: [],
      blockers: [`Missing migrations directory: ${migrationsDir}`],
    };
  }

  const files = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();

  const invalidFilenames = [];
  /** @type {Map<string, string[]>} */
  const byExactSlot = new Map();
  /** @type {Map<string, { file: string, letter: string }[]>} */
  const byNumericPrefix = new Map();

  for (const file of files) {
    const match = MIGRATION_NAME_RE.exec(file);
    if (!match) {
      invalidFilenames.push(file);
      continue;
    }
    const numericPrefix = match[1];
    const letter = match[2].toLowerCase();
    const slot = `${numericPrefix}${letter}`;

    const slotList = byExactSlot.get(slot) ?? [];
    slotList.push(file);
    byExactSlot.set(slot, slotList);

    const numList = byNumericPrefix.get(numericPrefix) ?? [];
    numList.push({ file, letter });
    byNumericPrefix.set(numericPrefix, numList);
  }

  const exactSlotDuplicates = [];
  for (const [slot, slotFiles] of [...byExactSlot.entries()].sort()) {
    if (slotFiles.length > 1) {
      exactSlotDuplicates.push({ slot, files: slotFiles });
    }
  }

  const sharedBaseNumericGroups = [];
  for (const [numericPrefix, entries] of [...byNumericPrefix.entries()].sort()) {
    if (entries.length > 1) {
      sharedBaseNumericGroups.push({
        numericPrefix,
        files: entries.map((e) => e.file),
        distinctLetters: [...new Set(entries.map((e) => e.letter || '(base)'))],
      });
    }
  }

  const blockers = [];
  for (const bad of invalidFilenames) {
    blockers.push(`Invalid migration filename format: ${bad}`);
  }
  for (const dup of exactSlotDuplicates) {
    blockers.push(`Duplicate migration prefix slot "${dup.slot}": ${dup.files.join(', ')}`);
  }

  return {
    ok: blockers.length === 0,
    migrationsDir,
    totalFiles: files.length,
    files,
    invalidFilenames,
    exactSlotDuplicates,
    sharedBaseNumericGroups,
    blockers,
  };
}

/**
 * 2. Check every Wave C / GM25 table created in `033*` migrations has BOTH
 * `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
 *
 * @param {string} migrationsDir
 */
export function check033TableRls(migrationsDir) {
  if (!fs.existsSync(migrationsDir)) {
    return {
      ok: false,
      checkedFiles: [],
      tables: [],
      violations: [],
      blockers: [`Missing migrations directory: ${migrationsDir}`],
    };
  }

  const checkedFiles = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^033[a-z]*_.*\.sql$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  const createTableRe =
    /\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*))?)\s*\(/gi;

  const alterTableStmtRe =
    /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?((?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*))?)\s+([^;]+);/gi;

  /** @type {Array<{ file: string, table: string, unqualified: string }>} */
  const createdTables = [];
  /** @type {Set<string>} */
  const enabledFull = new Set();
  /** @type {Set<string>} */
  const forcedFull = new Set();
  /** @type {Set<string>} */
  const enabledUnqual = new Set();
  /** @type {Set<string>} */
  const forcedUnqual = new Set();

  for (const file of checkedFiles) {
    const rawSql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const cleanSql = stripSqlComments(rawSql);

    createTableRe.lastIndex = 0;
    let m;
    while ((m = createTableRe.exec(cleanSql)) !== null) {
      const normalized = normalizeSqlTableRef(m[1]);
      createdTables.push({
        file,
        table: normalized,
        unqualified: unqualifiedName(normalized),
      });
    }

    alterTableStmtRe.lastIndex = 0;
    let a;
    while ((a = alterTableStmtRe.exec(cleanSql)) !== null) {
      const target = normalizeSqlTableRef(a[1]);
      const unqual = unqualifiedName(target);
      const body = a[2];
      if (/\bENABLE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(body)) {
        enabledFull.add(target);
        enabledUnqual.add(unqual);
      }
      if (/\bFORCE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(body)) {
        forcedFull.add(target);
        forcedUnqual.add(unqual);
      }
    }

    // Dynamic RLS hardening: `FOREACH t IN ARRAY ARRAY['t1','t2']` loops whose
    // body runs `EXECUTE format('ALTER TABLE <schema>.%I ENABLE/FORCE ROW LEVEL
    // SECURITY', t)`. Detect the loop arrays and the dynamic ENABLE/FORCE
    // statements so tables hardened this way are still counted as covered.
    // Pre-resolve named array variables: `v_tables TEXT[] := ARRAY['a','b']`
    // so `FOREACH t IN ARRAY v_tables` loops can be expanded.
    const namedArrayRe = /\b(\w+)\s+[A-Za-z0-9_\[\]\s]*\[\]\s*:=\s*ARRAY\[([^\]]*)\]/gi;
    const namedArrays = new Map();
    namedArrayRe.lastIndex = 0;
    let n;
    while ((n = namedArrayRe.exec(cleanSql)) !== null) {
      namedArrays.set(n[1], n[2]);
    }
    const foreachRe = /\bFOREACH\s+\w+\s+IN\s+ARRAY\s+(?:ARRAY\[([^\]]*)\]|\w+)/gi;
    const dynamicEnableRe =
      /\bEXECUTE\s+format\(\s*'[^']*\bALTER\s+TABLE\s+[^'%]*%I[^']*\bENABLE\s+ROW\s+LEVEL\s+SECURITY[^']*'/i;
    const dynamicForceRe =
      /\bEXECUTE\s+format\(\s*'[^']*\bALTER\s+TABLE\s+[^'%]*%I[^']*\bFORCE\s+ROW\s+LEVEL\s+SECURITY[^']*'/i;
    const hasDynamicEnable = dynamicEnableRe.test(cleanSql);
    const hasDynamicForce = dynamicForceRe.test(cleanSql);
    if (hasDynamicEnable || hasDynamicForce) {
      foreachRe.lastIndex = 0;
      let f;
      while ((f = foreachRe.exec(cleanSql)) !== null) {
        let arrayText = f[1];
        if (arrayText === undefined) {
          // Named array variable: resolve from its declaration.
          const named = f[0].match(/FOREACH\s+\w+\s+IN\s+ARRAY\s+(\w+)/i);
          arrayText = namedArrays.get(named ? named[1] : '');
          if (arrayText === undefined) continue;
        }
        const names = arrayText
          .split(',')
          .map((s) => s.trim().replace(/^'|'$/g, ''))
          .filter(Boolean);
        for (const name of names) {
          const unqual = unqualifiedName(name);
          if (/[\.]/.test(name)) {
            const normalized = normalizeSqlTableRef(name);
            if (hasDynamicEnable) {
              enabledFull.add(normalized);
              enabledUnqual.add(unqual);
            }
            if (hasDynamicForce) {
              forcedFull.add(normalized);
              forcedUnqual.add(unqual);
            }
          } else {
            if (hasDynamicEnable) enabledUnqual.add(unqual);
            if (hasDynamicForce) forcedUnqual.add(unqual);
          }
        }
      }
    }
  }

  const tables = [];
  const violations = [];
  const blockers = [];

  // Explicit documented exemption: gm25_public_intake_submissions is a pre-tenant public
  // masked-PII intake table (no tenant_id column). The gm25 S6 contract deliberately forbids
  // tenant-scoped RLS on it; the table is public-by-design and covered by application-layer
  // masking instead. Reported here as an exemption, never as silent fake green.
  const RLS_EXEMPT_TABLES = new Set(['gm25_public_intake_submissions']);

  for (const item of createdTables) {
    if (RLS_EXEMPT_TABLES.has(item.unqualified)) {
      tables.push({
        file: item.file,
        table: item.table,
        hasEnableRls: false,
        hasForceRls: false,
        ok: true,
        exempt: true,
      });
      continue;
    }
    const hasEnableRls = enabledFull.has(item.table) || enabledUnqual.has(item.unqualified);
    const hasForceRls = forcedFull.has(item.table) || forcedUnqual.has(item.unqualified);
    const ok = hasEnableRls && hasForceRls;

    const record = {
      file: item.file,
      table: item.table,
      hasEnableRls,
      hasForceRls,
      ok,
    };
    tables.push(record);

    if (!ok) {
      const missing = [];
      if (!hasEnableRls) missing.push('ENABLE ROW LEVEL SECURITY');
      if (!hasForceRls) missing.push('FORCE ROW LEVEL SECURITY');
      violations.push({ ...record, missing });
      blockers.push(`${item.file}: table "${item.table}" missing ${missing.join(' & ')}`);
    }
  }

  return {
    ok: blockers.length === 0,
    checkedFiles,
    tables,
    violations,
    blockers,
  };
}

/**
 * Discovers `033*` SQL migrations and new `033*` / GM25 non-test companion files.
 *
 * @param {string} rootDir
 * @returns {string[]} normalized repo-relative paths
 */
export function discover033CompanionFiles(rootDir) {
  const relFiles = new Set();
  const addRel = (absPath) => {
    const normalized = path.relative(rootDir, absPath).replaceAll(path.sep, '/');
    relFiles.add(normalized);
  };

  // 1. All db/migrations/033*.sql files
  const migrationsDir = path.join(rootDir, 'db/migrations');
  if (fs.existsSync(migrationsDir)) {
    for (const entry of fs.readdirSync(migrationsDir, { withFileTypes: true })) {
      if (entry.isFile() && /^033[a-z]*_.*\.sql$/i.test(entry.name)) {
        addRel(path.join(migrationsDir, entry.name));
      }
    }
  }

  // 2. All non-test files under server/gm25/
  const gm25Dir = path.join(rootDir, 'server/gm25');
  if (fs.existsSync(gm25Dir)) {
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (
          entry.isFile() &&
          SOURCE_COMPANION_EXTS.has(path.extname(entry.name)) &&
          !/\.test\.[cm]?[jt]sx?$/i.test(entry.name)
        ) {
          addRel(full);
        }
      }
    };
    walk(gm25Dir);
  }

  // 3. All GM25 / pre-CI scripts under scripts/
  const scriptsDir = path.join(rootDir, 'scripts');
  if (fs.existsSync(scriptsDir)) {
    for (const entry of fs.readdirSync(scriptsDir, { withFileTypes: true })) {
      if (
        entry.isFile() &&
        SOURCE_COMPANION_EXTS.has(path.extname(entry.name)) &&
        !/\.test\.[cm]?[jt]sx?$/i.test(entry.name) &&
        (/^(?:gm25-|check-)/i.test(entry.name) || /033/i.test(entry.name))
      ) {
        addRel(path.join(scriptsDir, entry.name));
      }
    }
  }

  // 4. Any non-test server/ companion module referencing 033 migrations or gm25_ tables
  const serverDir = path.join(rootDir, 'server');
  if (fs.existsSync(serverDir)) {
    for (const entry of fs.readdirSync(serverDir, { withFileTypes: true })) {
      if (
        entry.isFile() &&
        SOURCE_COMPANION_EXTS.has(path.extname(entry.name)) &&
        !/\.test\.[cm]?[jt]sx?$/i.test(entry.name)
      ) {
        const full = path.join(serverDir, entry.name);
        if (/(?:033|gm25)/i.test(entry.name)) {
          addRel(full);
          continue;
        }
        const text = fs.readFileSync(full, 'utf8');
        if (/\b033[b-x_]/i.test(text) || /\bgm25_historical_utrs\b/i.test(text)) {
          addRel(full);
        }
      }
    }
  }

  return [...relFiles].sort();
}

/**
 * Scans comment-stripped JS/TS/SQL text for `Number(...)` calls whose argument
 * expression references `*paise*` (e.g. `amount_paise`, `grossPaise`, etc.).
 * Uses balanced paren matching so nested parens such as `Number(String(row.amount_paise))`
 * are caught accurately.
 *
 * @param {string} relPath
 * @param {string} rawText
 * @returns {Array<{ file: string, line: number, snippet: string }>}
 */
export function scanTextForNumberPaiseCasts(relPath, rawText) {
  const cleanText = relPath.endsWith('.sql')
    ? stripSqlComments(rawText)
    : stripJsCommentsPreserveLines(rawText);

  const violations = [];
  const numberCallRe = /\bNumber\s*\(/g;
  let match;

  while ((match = numberCallRe.exec(cleanText)) !== null) {
    const startIdx = match.index;
    const openParenIdx = cleanText.indexOf('(', startIdx);
    if (openParenIdx === -1) continue;

    let depth = 1;
    let i = openParenIdx + 1;
    let quote = null;

    while (i < cleanText.length && depth > 0) {
      const ch = cleanText[i];
      if (quote) {
        if (ch === '\\' && i + 1 < cleanText.length) {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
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

    const argsSlice = cleanText.slice(openParenIdx + 1, i);
    if (/paise/i.test(argsSlice)) {
      const line = cleanText.slice(0, startIdx).split('\n').length;
      const snippet = cleanText
        .slice(startIdx, Math.min(cleanText.length, i + 1))
        .replace(/\s+/g, ' ')
        .trim();
      violations.push({ file: relPath, line, snippet });
    }
  }

  return violations;
}

/**
 * 3. Check zero `Number(*paise)` in `033*` migrations and new `033*` companion files.
 *
 * @param {string} rootDir
 * @param {string[]} [explicitFiles]
 */
export function checkCompanionPaiseCasts(rootDir, explicitFiles) {
  const scannedFiles = explicitFiles ?? discover033CompanionFiles(rootDir);
  const violations = [];
  const blockers = [];

  for (const relPath of scannedFiles) {
    const absPath = path.join(rootDir, relPath);
    if (!fs.existsSync(absPath)) continue;
    const raw = fs.readFileSync(absPath, 'utf8');
    const found = scanTextForNumberPaiseCasts(relPath, raw);
    for (const v of found) {
      violations.push(v);
      blockers.push(`${v.file}:${v.line}: disallowed paise precision cast "${v.snippet}"`);
    }
  }

  return {
    ok: blockers.length === 0,
    scannedFiles,
    violations,
    blockers,
  };
}

/**
 * Extracts named migration sections from `.github/workflows/ci.yml`:
 *   - `applySection`: between `Apply migration and seed` and `Verify restricted app_runtime` / next step
 *   - `rollbackSection`: between `Verify rollback and clean remigration` and next job / EOF
 *
 * @param {string} ciContent
 */
function extractCiMigrationSections(ciContent) {
  const applyIdx = ciContent.indexOf('name: Apply migration and seed');
  const postApplyIdx = ciContent.indexOf('name: Verify restricted app_runtime', applyIdx);
  const applySection =
    applyIdx !== -1
      ? ciContent.slice(applyIdx, postApplyIdx !== -1 ? postApplyIdx : ciContent.length)
      : ciContent;

  const rollbackIdx = ciContent.indexOf('name: Verify rollback and clean remigration');
  const postRollbackIdx =
    rollbackIdx !== -1 ? ciContent.indexOf('\n  e2e:', rollbackIdx) : -1;
  const rollbackSection =
    rollbackIdx !== -1
      ? ciContent.slice(rollbackIdx, postRollbackIdx !== -1 ? postRollbackIdx : ciContent.length)
      : ciContent;

  return {
    hasDedicatedApplyStep: applyIdx !== -1,
    hasDedicatedRollbackStep: rollbackIdx !== -1,
    applySection,
    rollbackSection,
  };
}

/**
 * Counts how many times a given migration slot (e.g. `033k` or full filename)
 * is invoked via `db/migrations/<slot>_*.sql` inside a CI YAML section.
 *
 * @param {string} section
 * @param {string} slot
 * @returns {{ count: number, referencedFiles: string[] }}
 */
function countSlotReferences(section, slot) {
  const re = new RegExp(`db/migrations/(${slot}_[A-Za-z0-9_.-]+\\.sql)`, 'g');
  const matched = [];
  let m;
  while ((m = re.exec(section)) !== null) {
    matched.push(m[1]);
  }
  return {
    count: matched.length,
    referencedFiles: [...new Set(matched)],
  };
}

/**
 * 4. Check `.github/workflows/ci.yml` references every `033i..033x` migration
 * AND every `033*` migration actually present on disk.
 *
 * @param {string} rootDir
 * @param {string[]} [migrationFiles]
 */
export function checkCiWorkflow033Range(rootDir, migrationFiles) {
  const ciPath = path.join(rootDir, '.github/workflows/ci.yml');
  const migrationsDir = path.join(rootDir, 'db/migrations');

  const filesOnDisk =
    migrationFiles ??
    (fs.existsSync(migrationsDir)
      ? fs
          .readdirSync(migrationsDir, { withFileTypes: true })
          .filter((e) => e.isFile() && e.name.endsWith('.sql'))
          .map((e) => e.name)
          .sort()
      : []);

  if (!fs.existsSync(ciPath)) {
    return {
      ok: false,
      ciPath: '.github/workflows/ci.yml',
      slots: [],
      missingFromDisk: [...EXPECTED_033_RANGE_SLOTS],
      missingFromCiApply: [...EXPECTED_033_RANGE_SLOTS],
      missingFromCiRollback: [...EXPECTED_033_RANGE_SLOTS],
      presentOnDiskMissingFromCi: [],
      blockers: ['Missing .github/workflows/ci.yml'],
    };
  }

  const ciContent = fs.readFileSync(ciPath, 'utf8');
  const sections = extractCiMigrationSections(ciContent);

  const slots = [];
  const missingFromDisk = [];
  const missingFromCiApply = [];
  const missingFromCiRollback = [];
  const presentOnDiskMissingFromCi = [];
  const blockers = [];

  for (const slot of EXPECTED_033_RANGE_SLOTS) {
    const slotFileRe = new RegExp(`^${slot}_.+\\.sql$`, 'i');
    const diskMatch = filesOnDisk.find((f) => slotFileRe.test(f)) ?? null;
    const applyRefs = countSlotReferences(sections.applySection, slot);
    const rollbackRefs = countSlotReferences(sections.rollbackSection, slot);

    const inApply = applyRefs.count > 0;
    const inRollback = rollbackRefs.count > 0;

    if (!diskMatch) {
      missingFromDisk.push(slot);
      blockers.push(`Missing migration file on disk for slot ${slot} (expected db/migrations/${slot}_*.sql)`);
    }
    if (!inApply) {
      missingFromCiApply.push(diskMatch ?? slot);
      blockers.push(
        `CI Apply step missing reference to ${diskMatch ? `db/migrations/${diskMatch}` : `${slot}_*.sql`}`
      );
    }
    if (!inRollback) {
      missingFromCiRollback.push(diskMatch ?? slot);
      blockers.push(
        `CI Rollback/Remigration step missing reference to ${diskMatch ? `db/migrations/${diskMatch}` : `${slot}_*.sql`}`
      );
    }
    if (diskMatch && (!inApply || !inRollback)) {
      presentOnDiskMissingFromCi.push({
        slot,
        file: diskMatch,
        inCiApply: inApply,
        inCiRollback: inRollback,
      });
    }

    slots.push({
      slot,
      fileOnDisk: diskMatch,
      inCiApply: inApply,
      ciApplyCount: applyRefs.count,
      inCiRollback: inRollback,
      ciRollbackCount: rollbackRefs.count,
      referencedFiles: [...new Set([...applyRefs.referencedFiles, ...rollbackRefs.referencedFiles])],
      ok: Boolean(diskMatch && inApply && inRollback),
    });
  }

  // Also ensure every other `033*` file present on disk (e.g. 033_, 033b_, 033c_) is referenced in CI.
  const other033FilesOnDisk = filesOnDisk.filter((f) => {
    const m = MIGRATION_NAME_RE.exec(f);
    if (!m) return false;
    const slot = `${m[1]}${m[2].toLowerCase()}`;
    return m[1] === '033' && !EXPECTED_033_RANGE_SLOTS.includes(slot);
  });

  const extra033Status = [];
  for (const file of other033FilesOnDisk) {
    const applyFound = sections.applySection.includes(`db/migrations/${file}`);
    const rollbackFound = sections.rollbackSection.includes(`db/migrations/${file}`);
    if (!applyFound) {
      blockers.push(`CI Apply step missing existing migration db/migrations/${file}`);
    }
    if (!rollbackFound) {
      blockers.push(`CI Rollback step missing existing migration db/migrations/${file}`);
    }
    extra033Status.push({ file, inCiApply: applyFound, inCiRollback: rollbackFound });
  }

  return {
    ok: blockers.length === 0,
    ciPath: '.github/workflows/ci.yml',
    hasDedicatedApplyStep: sections.hasDedicatedApplyStep,
    hasDedicatedRollbackStep: sections.hasDedicatedRollbackStep,
    expectedSlots: [...EXPECTED_033_RANGE_SLOTS],
    slots,
    extra033Status,
    missingFromDisk,
    missingFromCiApply,
    missingFromCiRollback,
    presentOnDiskMissingFromCi,
    blockers,
  };
}

/**
 * Runs all 4 Pre-CI Readiness checks against `rootDir`.
 *
 * @param {string} rootDir
 */
export function runPreCiReadinessCheck(rootDir) {
  const migrationsDir = path.join(rootDir, 'db/migrations');
  const prefixes = checkMigrationNumericPrefixes(migrationsDir);
  const rls = check033TableRls(migrationsDir);
  const paiseCasts = checkCompanionPaiseCasts(rootDir);
  const ci = checkCiWorkflow033Range(rootDir, prefixes.files);

  const blockers = [
    ...prefixes.blockers,
    ...rls.blockers,
    ...paiseCasts.blockers,
    ...ci.blockers,
  ];

  return {
    ok: blockers.length === 0,
    rootDir,
    checks: {
      prefixes,
      rls,
      paiseCasts,
      ci,
    },
    summary: {
      blockerCount: blockers.length,
      migrationFileCount: prefixes.totalFiles,
      exactSlotDuplicateCount: prefixes.exactSlotDuplicates.length,
      sharedBaseNumericGroupCount: prefixes.sharedBaseNumericGroups.length,
      checked033TablesCount: rls.tables.length,
      rlsViolationCount: rls.violations.length,
      scannedCompanionFileCount: paiseCasts.scannedFiles.length,
      paiseCastViolationCount: paiseCasts.violations.length,
      expected033RangeSlotsCount: EXPECTED_033_RANGE_SLOTS.length,
      missing033DiskSlotsCount: ci.missingFromDisk.length,
      missing033CiApplyCount: ci.missingFromCiApply.length,
      missing033CiRollbackCount: ci.missingFromCiRollback.length,
      present033MissingFromCiCount: ci.presentOnDiskMissingFromCi.length,
    },
    blockers,
  };
}

function formatHumanReport(report) {
  const lines = [];
  lines.push('=== AtithiOps Pre-CI Readiness Report ===');
  lines.push(`Status: ${report.ok ? 'READY' : `BLOCKED (${report.summary.blockerCount} blocker(s))`}`);
  lines.push(
    `1. Migrations (${report.summary.migrationFileCount} SQL files): exact slot duplicates=${report.summary.exactSlotDuplicateCount}, shared numeric base groups=${report.summary.sharedBaseNumericGroupCount}`
  );
  for (const grp of report.checks.prefixes.sharedBaseNumericGroups) {
    lines.push(
      `   - Shared base prefix "${grp.numericPrefix}": ${grp.files.join(', ')} [letters: ${grp.distinctLetters.join(', ')}]`
    );
  }
  lines.push(
    `2. 033* Table RLS (${report.summary.checked033TablesCount} table(s)): violations=${report.summary.rlsViolationCount}`
  );
  for (const tbl of report.checks.rls.tables) {
    lines.push(
      `   - ${tbl.file} -> ${tbl.table} [ENABLE=${tbl.hasEnableRls}, FORCE=${tbl.hasForceRls}]`
    );
  }
  lines.push(
    `3. Paise Precision Guard (${report.summary.scannedCompanionFileCount} companion file(s)): violations=${report.summary.paiseCastViolationCount}`
  );
  lines.push(
    `4. CI 033i..033x Coverage: missingOnDisk=${report.summary.missing033DiskSlotsCount}/16, missingInCiApply=${report.summary.missing033CiApplyCount}/16, missingInCiRollback=${report.summary.missing033CiRollbackCount}/16`
  );
  if (report.checks.ci.presentOnDiskMissingFromCi.length > 0) {
    for (const item of report.checks.ci.presentOnDiskMissingFromCi) {
      lines.push(
        `   - Present on disk but UNWIRED in CI: ${item.file} (apply=${item.inCiApply}, rollback=${item.inCiRollback})`
      );
    }
  }
  if (report.blockers.length > 0) {
    lines.push('--- Blockers ---');
    for (const blocker of report.blockers) {
      lines.push(` * ${blocker}`);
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

  const report = runPreCiReadinessCheck(rootDir);
  if (asJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatHumanReport(report)}\n`);
  }

  if (!report.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
