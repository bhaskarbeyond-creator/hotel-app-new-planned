#!/usr/bin/env node
/**
 * Not-Available Destination Promotion Readiness Auditor (Zero External Dependencies)
 *
 * Inspects real workspace artifacts without fabricating missing files or statuses:
 *   - src/navigation/manifest.ts (288 canonical destinations)
 *   - src/navigation/waveC/ (if present) + v4WiredChunkC.ts + v4FinalBatch3.ts + src/i18n/v4PublicCopy.ts
 *   - server/waveCE2eApi.ts + server/waveCBatch2Api.ts + server/waveCBatch3Api.ts (if present)
 *     + server/waveCApi.ts + server/v4ReportsExportsApi.ts + server/v4FinalWorkerOpsApi.ts
 *   - db/migrations/033* + db/migrations/*.sql + db/migration-slices/*.sql
 *   - engineering/blueprints/pendingBlueprints.ts + src/navigation/pendingPublicCopy.ts
 *
 * Outputs strict machine-readable JSON readiness across every NOT_AVAILABLE destination using ONLY:
 *   - READY_FOR_INTEGRATION_PENDING
 *   - EXTERNAL_CREDENTIAL_GATED
 *   - STATIC_LOCAL
 *   - MISSING_EVIDENCE
 * Strictly forbids fake WIRED or VERIFIED promotions.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { reconcileAllSlices } from './check-all-slices-reconciliation.mjs';
import { validateVerificationEvidence } from './check-verification-evidence.mjs';

export const READINESS_STATUSES = Object.freeze([
  'READY_FOR_INTEGRATION_PENDING',
  'EXTERNAL_CREDENTIAL_GATED',
  'STATIC_LOCAL',
  'MISSING_EVIDENCE',
]);

const DEST_ID_RE = /^[a-z]+\.[a-z0-9-]+\.[a-z0-9-]+$/;
const EXTERNAL_CREDENTIAL_GATE_RE =
  /(?:RAZORPAY|NPCI|DBT|DLT|GSTN|UIDAI|KYC|PEN_TEST|INCORPORATION|ESCROW|SAC_TDS|DPDP|LEGAL|EXTERNAL)/i;

const TARGET_API_FILES = Object.freeze([
  'server/waveCE2eApi.ts',
  'server/waveCBatch2Api.ts',
  'server/waveCBatch3Api.ts',
  'server/waveCApi.ts',
  'server/v4ReportsExportsApi.ts',
  'server/v4FinalWorkerOpsApi.ts',
]);

function relPosix(rootDir, absPath) {
  return path.relative(rootDir, absPath).replaceAll(path.sep, '/');
}

function resolveRelativeModule(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

// Evaluates a TS module in a vm sandbox. Relative named value imports are resolved
// recursively and bound into the sandbox (type-only imports are skipped). Unresolvable
// relative imports or missing exports throw, so they are reported rather than hidden.
function evalTsExports(filePath, cache = new Map()) {
  const key = path.resolve(filePath);
  if (cache.has(key)) return cache.get(key);
  const raw = fs.readFileSync(filePath, 'utf8');
  let js = stripTypeScriptTypes(raw, { mode: 'strip' });

  const bindings = {};
  const importRe = /^\s*import\s+(type\s+)?\{([^}]*)\}\s+from\s+['"](\.[^'"]+)['"]\s*;?/gm;
  let im;
  while ((im = importRe.exec(js)) !== null) {
    if (im[1]) continue;
    const target = resolveRelativeModule(filePath, im[3]);
    if (!target) {
      throw new Error(`UNRESOLVED_IMPORT: ${im[3]} from ${path.basename(filePath)}`);
    }
    const modExports = evalTsExports(target, cache);
    for (const raw of im[2].split(',')) {
      const part = raw.trim();
      if (!part || /^type\s/.test(part)) continue;
      const [importedName, localName = importedName] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (!(importedName in modExports)) {
        throw new Error(`MISSING_EXPORT: ${importedName} in ${im[3]} (imported by ${path.basename(filePath)})`);
      }
      bindings[localName] = modExports[importedName];
    }
  }

  js = js
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['\"][^'\"]+['\"]\s*;?/gm, '')
    .replace(/^\s*import\s+['\"][^'\"]+['\"]\s*;?/gm, '')
    .replace(/^\s*export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/gm, 'const $1 = exports.$1 =')
    .replace(
      /^\s*export\s+function\s+([A-Za-z0-9_$]+)\s*\(/gm,
      'const $1 = exports.$1 = function $1('
    )
    .replace(/^\s*export\s+default\s+/gm, 'exports.default = ')
    .replace(/^\s*export\s+\{[^}]*\}\s*;?/gm, '');

  const exports = {};
  cache.set(key, exports);
  const context = vm.createContext({
    ...bindings,
    exports,
    Map,
    Set,
    Error,
    Object,
    Array,
    String,
    Boolean,
    Number,
    RegExp,
    JSON,
    Date,
    Math,
  });
  vm.runInContext(js, context, { filename: path.basename(filePath) });
  return exports;
}

function safeEvalTs(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return evalTsExports(filePath);
  } catch {
    return null;
  }
}

function walkFiles(dirPath, predicate) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, predicate));
    } else if (entry.isFile() && predicate(full, entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

function collectDestIdsFromValue(rootVal) {
  const found = [];
  const seenRefs = new Set();
  const stack = [{ val: rootVal }];

  while (stack.length > 0) {
    const { val } = stack.pop();
    if (!val || typeof val !== 'object') continue;
    if (seenRefs.has(val)) continue;
    seenRefs.add(val);

    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && DEST_ID_RE.test(item)) {
          found.push({ id: item, meta: {} });
        } else if (item && typeof item === 'object') {
          stack.push({ val: item });
        }
      }
      continue;
    }

    const id =
      (typeof val.id === 'string' && DEST_ID_RE.test(val.id) && val.id) ||
      (typeof val.destinationId === 'string' && DEST_ID_RE.test(val.destinationId) && val.destinationId) ||
      (typeof val.reportKey === 'string' && DEST_ID_RE.test(val.reportKey) && val.reportKey) ||
      null;

    if (id) {
      found.push({ id, meta: val });
      continue;
    }

    for (const [k, child] of Object.entries(val)) {
      if (DEST_ID_RE.test(k) && child && typeof child === 'object') {
        found.push({ id: k, meta: child });
      }
      if (child && typeof child === 'object') {
        stack.push({ val: child });
      }
    }
  }

  return found;
}

function resolveComponentTarget(rootDir, fromFile, modulePath) {
  if (typeof modulePath !== 'string' || modulePath.trim() === '') return null;
  const base = path.resolve(path.dirname(fromFile), modulePath);
  const candidates = [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    path.join(base, 'index.tsx'),
    path.join(base, 'index.ts'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return relPosix(rootDir, candidate);
    }
  }
  return null;
}

function inspectSqlCorpus(rootDir) {
  const migrationsDir = path.join(rootDir, 'db', 'migrations');
  const slicesDir = path.join(rootDir, 'db', 'migration-slices');

  const migrationFiles = walkFiles(migrationsDir, (_full, name) => name.endsWith('.sql'));
  const sliceFiles = walkFiles(slicesDir, (_full, name) => name.endsWith('.sql'));
  const migrations033 = migrationFiles.filter((f) => path.basename(f).startsWith('033'));

  const definedTables = new Set();
  const definedViews = new Set();
  const migration033Summary = [];

  const tableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_."`]+)/gi;
  const viewRe = /CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+([a-z0-9_."`]+)/gi;
  const constraintRe = /ADD\s+CONSTRAINT\s+([a-z0-9_."`]+)/gi;

  for (const file of [...migrationFiles, ...sliceFiles]) {
    const sql = fs.readFileSync(file, 'utf8');
    const localTables = [];
    const localViews = [];
    const localConstraints = [];

    let m;
    while ((m = tableRe.exec(sql)) !== null) {
      const tbl = m[1].replace(/["`]/g, '').toLowerCase();
      definedTables.add(tbl);
      localTables.push(tbl);
    }
    while ((m = viewRe.exec(sql)) !== null) {
      const vw = m[1].replace(/["`]/g, '').toLowerCase();
      definedViews.add(vw);
      localViews.push(vw);
    }
    while ((m = constraintRe.exec(sql)) !== null) {
      localConstraints.push(m[1].replace(/["`]/g, '').toLowerCase());
    }

    if (migrations033.includes(file)) {
      migration033Summary.push({
        file: relPosix(rootDir, file),
        tablesCreated: localTables,
        viewsCreated: localViews,
        constraintsAdded: localConstraints,
      });
    }
  }

  return {
    migrationFiles: migrationFiles.map((f) => relPosix(rootDir, f)),
    sliceFiles: sliceFiles.map((f) => relPosix(rootDir, f)),
    migrations033Present: migrations033.length > 0,
    migrations033: migration033Summary,
    definedTables,
    definedViews,
  };
}

function inspectServerApiFile(rootDir, relPath, definedTables, definedViews) {
  const absPath = path.join(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    return {
      path: relPath,
      present: false,
      routes: [],
      referencedIds: [],
      referencedTables: [],
      missingTables: [],
      tablesVerified: false,
    };
  }

  const src = fs.readFileSync(absPath, 'utf8');

  const routes = new Set();
  for (const m of src.matchAll(/['"`](\/api\/v1\/[a-z0-9_/*:-]+)['"`]/gi)) {
    routes.add(m[1]);
  }

  const referencedIds = new Set();
  for (const m of src.matchAll(/\b((?:admin|buyer|agency|worker|public)\.[a-z0-9-]+\.[a-z0-9-]+)\b/g)) {
    if (DEST_ID_RE.test(m[1])) {
      referencedIds.add(m[1]);
    }
  }

  const referencedTables = new Set();
  const sqlTableRefRe =
    /\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+(atithi_(?:product_v1|v14)\.[a-z0-9_]+)/gi;
  for (const m of src.matchAll(sqlTableRefRe)) {
    referencedTables.add(m[1].toLowerCase());
  }

  const missingTables = [...referencedTables].filter(
    (t) => !definedTables.has(t) && !definedViews.has(t)
  );

  return {
    path: relPath,
    present: true,
    routes: [...routes].sort(),
    referencedIds: [...referencedIds].sort(),
    referencedTables: [...referencedTables].sort(),
    missingTables: missingTables.sort(),
    tablesVerified: referencedTables.size > 0 && missingTables.length === 0,
  };
}

function inspectServerTests(rootDir) {
  const serverDir = path.join(rootDir, 'server');
  const testFiles = walkFiles(serverDir, (_full, name) => /\.test\.ts$/.test(name));
  const testTexts = testFiles.map((f) => ({
    rel: relPosix(rootDir, f),
    text: fs.readFileSync(f, 'utf8'),
  }));
  return {
    testFiles: testTexts.map((t) => t.rel),
    testTexts,
  };
}

function inspectWaveCDirectory(rootDir) {
  const waveCDir = path.join(rootDir, 'src', 'navigation', 'waveC');
  if (!fs.existsSync(waveCDir) || !fs.statSync(waveCDir).isDirectory()) {
    return {
      path: 'src/navigation/waveC',
      present: false,
      files: [],
      bindingsById: new Map(),
      fakeVerifiedInWaveCDir: [],
      fakeWiredMissingTargets: [],
    };
  }

  const files = walkFiles(
    waveCDir,
    (_full, name) => /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name)
  );

  const bindingsById = new Map();
  const fakeVerifiedInWaveCDir = [];
  const fakeWiredMissingTargets = [];

  for (const file of files) {
    const rel = relPosix(rootDir, file);
    const raw = fs.readFileSync(file, 'utf8');
    if (/['"]VERIFIED['"]/.test(raw)) {
      fakeVerifiedInWaveCDir.push(rel);
    }

    const exports = safeEvalTs(file);
    if (!exports) continue;

    for (const val of Object.values(exports)) {
      if (!val || typeof val !== 'object') continue;
      for (const item of collectDestIdsFromValue(val)) {
        const meta = item.meta ?? {};
        const modulePath =
          typeof meta.modulePath === 'string'
            ? meta.modulePath
            : typeof meta.componentPath === 'string'
              ? meta.componentPath
              : null;
        const resolvedUi = modulePath ? resolveComponentTarget(rootDir, file, modulePath) : null;
        if (meta.verificationStatus === 'VERIFIED') {
          fakeVerifiedInWaveCDir.push(`${rel}:${item.id}`);
        }
        if (meta.deliveryStatus === 'WIRED' && modulePath && !resolvedUi) {
          fakeWiredMissingTargets.push({ id: item.id, source: rel, modulePath });
        }

        bindingsById.set(item.id, {
          id: item.id,
          sourceFile: rel,
          meta,
          resolvedUi,
          staticLocal:
            meta.staticLocal === true ||
            meta.mode === 'STATIC_LOCAL' ||
            meta.readinessStatus === 'STATIC_LOCAL',
          externalGates: Array.isArray(meta.externalGates) ? meta.externalGates : [],
          apiPath: typeof meta.apiPath === 'string' ? meta.apiPath : null,
        });
      }
    }
  }

  return {
    path: 'src/navigation/waveC',
    present: true,
    files: files.map((f) => relPosix(rootDir, f)),
    bindingsById,
    fakeVerifiedInWaveCDir,
    fakeWiredMissingTargets,
  };
}

function resolveApiCoverageForDestination({
  dest,
  blueprint,
  waveCDirBinding,
  chunkCBinding,
  apiReportsByPath,
  testCorpus,
}) {
  const matchedApis = [];
  for (const api of apiReportsByPath.values()) {
    if (!api.present) continue;
    if (api.referencedIds.includes(dest.id)) {
      matchedApis.push(api);
    }
  }

  // Known Wave C / Chunk C domain router coverage verified on disk:
  //   - `server/v4ReportsExportsApi.ts` explicitly enumerates all 14 `036_` report keys in `V4_REPORTS_CATALOG`.
  //   - `server/v4FinalWorkerOpsApi.ts` serves all active `037_batch3` WORKER operations under `/api/v1/final-ops/worker/*`.
  if (matchedApis.length === 0 && chunkCBinding?.sliceId === '037_batch3' && chunkCBinding.activeInChunkC) {
    const workerOpsApi = apiReportsByPath.get('server/v4FinalWorkerOpsApi.ts');
    if (workerOpsApi?.present) {
      matchedApis.push(workerOpsApi);
    }
  }

  // If `src/navigation/waveC/` binding links to an API file or route matched in present Wave C APIs
  if (matchedApis.length === 0 && waveCDirBinding?.apiPath) {
    for (const api of apiReportsByPath.values()) {
      if (!api.present) continue;
      if (
        api.path === waveCDirBinding.apiPath ||
        api.routes.some((r) => waveCDirBinding.apiPath.startsWith(r.replace(/\*$/, '')))
      ) {
        matchedApis.push(api);
      }
    }
  }

  const allMissingTables = [...new Set(matchedApis.flatMap((a) => a.missingTables))];
  const tablesVerified = matchedApis.length > 0 && matchedApis.some((a) => a.tablesVerified) && allMissingTables.length === 0;

  let matchingTestFile = null;
  if (chunkCBinding?.sliceId === '036_' && dest.surface !== 'PUBLIC') {
    if (testCorpus.testFiles.includes('server/v4ReportsExportsApi.test.ts')) {
      matchingTestFile = 'server/v4ReportsExportsApi.test.ts';
    }
  } else if (chunkCBinding?.sliceId === '037_batch3' && chunkCBinding.activeInChunkC) {
    if (testCorpus.testFiles.includes('server/v4FinalWorkerOps.test.ts')) {
      matchingTestFile = 'server/v4FinalWorkerOps.test.ts';
    }
  } else {
    const directTest = testCorpus.testTexts.find((t) => t.text.includes(dest.id));
    if (directTest) matchingTestFile = directTest.rel;
  }

  // Check speculative blueprint metadata hints only as non-authoritative diagnostic note
  const blueprintApiHint = blueprint?.whatToBuild?.api ?? null;

  return {
    matchedApiFiles: matchedApis.map((a) => a.path),
    apiPresent: matchedApis.length > 0,
    tablesVerified,
    missingTables: allMissingTables,
    matchingTestFile,
    blueprintApiHint,
  };
}

export function evaluateNotAvailablePromotionReadiness({
  rootDir = process.cwd(),
  manifestRelPath = 'src/navigation/manifest.ts',
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const manifestPath = path.resolve(resolvedRoot, manifestRelPath);

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`MISSING_MANIFEST: ${manifestRelPath} not found under ${resolvedRoot}`);
  }

  const manifestExports = evalTsExports(manifestPath);
  if (!Array.isArray(manifestExports.NAVIGATION_MANIFEST)) {
    throw new Error(`INVALID_MANIFEST: NAVIGATION_MANIFEST export missing in ${manifestRelPath}`);
  }

  const allDestinations = manifestExports.NAVIGATION_MANIFEST.flatMap((mod) =>
    Array.isArray(mod?.destinations) ? mod.destinations : []
  );

  const wiredDests = allDestinations.filter((d) => d.deliveryStatus === 'WIRED');
  const notAvailableDests = allDestinations.filter((d) => d.deliveryStatus === 'NOT_AVAILABLE');
  const verifiedDests = allDestinations.filter((d) => d.verificationStatus === 'VERIFIED');

  // Reconciliation & verification integrity across ALL 288 destinations
  const sliceRecon = reconcileAllSlices({ rootDir: resolvedRoot, manifestRelPath });
  const evidenceAudit = validateVerificationEvidence(allDestinations);

  // Load legacyBindings to verify WIRED destinations in manifest.ts are actually backed
  const legacyExports = safeEvalTs(path.join(resolvedRoot, 'src', 'navigation', 'legacyBindings.ts'));
  const legacyBoundIds = new Set(
    Array.isArray(legacyExports?.LEGACY_TAB_BINDINGS)
      ? legacyExports.LEGACY_TAB_BINDINGS.map((b) => b?.destinationId).filter(Boolean)
      : []
  );

  // Load blueprints, public copy, Chunk C registry, Wave C dir, SQL corpus, and Server APIs
  const blueprintExports = safeEvalTs(
    path.join(resolvedRoot, 'engineering', 'blueprints', 'pendingBlueprints.ts')
  );
  const blueprintsById = blueprintExports?.PENDING_BLUEPRINTS ?? {};

  const publicCopyExports = safeEvalTs(path.join(resolvedRoot, 'src', 'i18n', 'v4PublicCopy.ts'));
  const publicDestsById = new Map(
    (Array.isArray(publicCopyExports?.V4_PUBLIC_DESTINATIONS)
      ? publicCopyExports.V4_PUBLIC_DESTINATIONS
      : []
    ).map((d) => [d.id, d])
  );

  const chunkCPath = path.join(resolvedRoot, 'src', 'navigation', 'v4WiredChunkC.ts');
  const chunkCExports = safeEvalTs(chunkCPath);
  const chunkCEntries = Array.isArray(chunkCExports?.V4_WIRED_CHUNK_C_ENTRIES)
    ? chunkCExports.V4_WIRED_CHUNK_C_ENTRIES
    : [];
  const chunkCById = new Map(chunkCEntries.map((e) => [e.id, e]));

  const waveCDirReport = inspectWaveCDirectory(resolvedRoot);
  const sqlCorpus = inspectSqlCorpus(resolvedRoot);
  const testCorpus = inspectServerTests(resolvedRoot);

  const apiReportsByPath = new Map();
  for (const apiRel of TARGET_API_FILES) {
    apiReportsByPath.set(
      apiRel,
      inspectServerApiFile(resolvedRoot, apiRel, sqlCorpus.definedTables, sqlCorpus.definedViews)
    );
  }

  // Zero-fake-WIRED audit
  const fakeWiredViolations = [];
  for (const d of wiredDests) {
    if (!d.legacyTabId && !legacyBoundIds.has(d.id) && !chunkCById.has(d.id)) {
      fakeWiredViolations.push({
        id: d.id,
        source: manifestRelPath,
        reason: 'WIRED_WITHOUT_BINDING',
      });
    }
  }
  for (const d of allDestinations) {
    if (d.deliveryStatus === 'NOT_AVAILABLE' && d.evidenceRef !== undefined) {
      fakeWiredViolations.push({
        id: d.id,
        source: manifestRelPath,
        reason: 'NOT_AVAILABLE_WITH_EVIDENCE_REF',
      });
    }
  }
  if (fs.existsSync(chunkCPath)) {
    const chunkCRaw = fs.readFileSync(chunkCPath, 'utf8');
    if (/['"]VERIFIED['"]/.test(chunkCRaw)) {
      fakeWiredViolations.push({
        id: '*',
        source: 'src/navigation/v4WiredChunkC.ts',
        reason: 'FORBIDDEN_VERIFIED_STATUS_LITERAL',
      });
    }
  }
  for (const bad of waveCDirReport.fakeVerifiedInWaveCDir) {
    fakeWiredViolations.push({ id: bad, source: 'src/navigation/waveC', reason: 'FORBIDDEN_VERIFIED_LITERAL' });
  }
  for (const bad of waveCDirReport.fakeWiredMissingTargets) {
    fakeWiredViolations.push({
      id: bad.id,
      source: bad.source,
      reason: `WIRED_WITH_MISSING_COMPONENT:${bad.modulePath}`,
    });
  }

  const evaluations = [];
  const countsByStatus = {
    READY_FOR_INTEGRATION_PENDING: 0,
    EXTERNAL_CREDENTIAL_GATED: 0,
    STATIC_LOCAL: 0,
    MISSING_EVIDENCE: 0,
  };
  const countsBySurface = {};
  const chunkCReadyIds = [];

  for (const dest of notAvailableDests) {
    const bp = blueprintsById[dest.id] ?? null;
    const waveCDirBinding = waveCDirReport.bindingsById.get(dest.id) ?? null;
    const chunkCBinding = chunkCById.get(dest.id) ?? null;
    const publicCopy = publicDestsById.get(dest.id) ?? null;

    const resolvedChunkCUi =
      chunkCBinding?.modulePath && fs.existsSync(chunkCPath)
        ? resolveComponentTarget(resolvedRoot, chunkCPath, chunkCBinding.modulePath)
        : null;
    const uiTargetPath = waveCDirBinding?.resolvedUi ?? resolvedChunkCUi ?? null;
    const uiBindingExists = Boolean(waveCDirBinding || (chunkCBinding && chunkCBinding.activeInChunkC));
    const uiComponentExists = Boolean(uiTargetPath);

    const apiCoverage = resolveApiCoverageForDestination({
      dest,
      blueprint: bp,
      waveCDirBinding,
      chunkCBinding,
      apiReportsByPath,
      testCorpus,
    });

    const blueprintExternalGates = Array.isArray(bp?.externalGates) ? bp.externalGates : [];
    const waveCDirExternalGates = waveCDirBinding?.externalGates ?? [];
    const combinedExternalGates = [...new Set([...blueprintExternalGates, ...waveCDirExternalGates])];

    const isStaticPublicGuide =
      dest.surface === 'PUBLIC' &&
      Boolean(publicCopy) &&
      uiComponentExists &&
      !waveCDirBinding?.apiPath;
    const isExplicitStaticLocal = Boolean(waveCDirBinding?.staticLocal && uiComponentExists);

    const hasBlockingExternalGate =
      !isStaticPublicGuide &&
      !isExplicitStaticLocal &&
      (bp?.waveId === 'EXTERNAL_GATED' ||
        combinedExternalGates.some((g) => EXTERNAL_CREDENTIAL_GATE_RE.test(String(g))) ||
        combinedExternalGates.length > 0);

    const missingReasons = [];
    if (!uiBindingExists) {
      missingReasons.push(
        waveCDirReport.present ? 'MISSING_NAV_BINDING' : 'MISSING_WAVE_C_DIR_OR_NAV_BINDING'
      );
    }
    if (!uiComponentExists) missingReasons.push('MISSING_UI_COMPONENT');
    if (!isStaticPublicGuide && !isExplicitStaticLocal) {
      if (!apiCoverage.apiPresent) {
        missingReasons.push('MISSING_BACKEND_API_ROUTER');
      } else if (!apiCoverage.tablesVerified) {
        missingReasons.push('MISSING_DB_SCHEMA_VERIFICATION');
      }
      if (!apiCoverage.matchingTestFile) {
        missingReasons.push('MISSING_INTEGRATION_TEST_EVIDENCE');
      }
    }

    let readinessStatus;
    if (isStaticPublicGuide || isExplicitStaticLocal) {
      readinessStatus = 'STATIC_LOCAL';
    } else if (hasBlockingExternalGate) {
      readinessStatus = 'EXTERNAL_CREDENTIAL_GATED';
    } else if (
      uiBindingExists &&
      uiComponentExists &&
      apiCoverage.apiPresent &&
      apiCoverage.tablesVerified &&
      Boolean(apiCoverage.matchingTestFile)
    ) {
      readinessStatus = 'READY_FOR_INTEGRATION_PENDING';
    } else {
      readinessStatus = 'MISSING_EVIDENCE';
    }

    countsByStatus[readinessStatus] += 1;
    countsBySurface[dest.surface] ??= {
      totalNotAvailable: 0,
      READY_FOR_INTEGRATION_PENDING: 0,
      EXTERNAL_CREDENTIAL_GATED: 0,
      STATIC_LOCAL: 0,
      MISSING_EVIDENCE: 0,
    };
    countsBySurface[dest.surface].totalNotAvailable += 1;
    countsBySurface[dest.surface][readinessStatus] += 1;

    if (readinessStatus === 'READY_FOR_INTEGRATION_PENDING') {
      chunkCReadyIds.push(dest.id);
    }

    evaluations.push({
      id: dest.id,
      surface: dest.surface,
      moduleId: dest.moduleId,
      manifestDeliveryStatus: dest.deliveryStatus,
      manifestVerificationStatus: dest.verificationStatus,
      blueprintWaveId: bp?.waveId ?? null,
      readinessStatus,
      promotedToWired: false, // Strictly forbidden without live PG16/Playwright CI evidence
      cohorts: {
        inWaveCDir: Boolean(waveCDirBinding),
        inChunkC: Boolean(chunkCBinding),
        activeInChunkC: Boolean(chunkCBinding?.activeInChunkC),
        uncoveredByBaseAndChunkC: !chunkCBinding,
      },
      evidence: {
        uiComponentPath: uiTargetPath,
        matchedApiFiles: apiCoverage.matchedApiFiles,
        dbTablesVerified: apiCoverage.tablesVerified,
        missingDbTables: apiCoverage.missingTables,
        matchingTestFile: apiCoverage.matchingTestFile,
        advisoryExternalGates: combinedExternalGates,
      },
      missingReasons,
    });
  }

  const surfaceTotals = {};
  for (const dest of allDestinations) {
    surfaceTotals[dest.surface] = (surfaceTotals[dest.surface] ?? 0) + 1;
  }

  // Every manifest destination must fall into exactly one known delivery-status bucket.
  // (Previously only WIRED + NOT_AVAILABLE were counted, which silently dropped the
  // INTEGRATION_PENDING and STATIC_LOCAL destinations from the accounting.)
  const KNOWN_DELIVERY_STATUSES = ['WIRED', 'NOT_AVAILABLE', 'INTEGRATION_PENDING', 'STATIC_LOCAL'];
  const unknownStatusDests = allDestinations.filter(
    (d) => !KNOWN_DELIVERY_STATUSES.includes(d.deliveryStatus)
  );
  const accountedCount = KNOWN_DELIVERY_STATUSES.reduce(
    (sum, status) => sum + allDestinations.filter((d) => d.deliveryStatus === status).length,
    0
  );
  const reconciliationClauses = {
    statusAccountingCovers288: allDestinations.length === accountedCount,
    exactNotAvailableCohort: notAvailableDests.length === 39, // 43 before Batch 14 (CPO #015 bulk +6: 4 of them left NOT_AVAILABLE); 46 before Batch 12 (admin.tenants.maintenance, buyer.settings.integrations, agency.crew.csv-import promoted); 47 before Batch 11; // 47 before Batch 11 (admin.approvals.history promoted); 48 before Batch 10 (1 more promoted); 54 before Batch 8 (3 more promoted; 9 total); 60 before Batch 8 (6 promoted); 65 before Batch 7 (5 promoted); 82 before Batch 4 (6), 76 before Batch 5 (11)
    noUnknownDeliveryStatus: unknownStatusDests.length === 0,
    sliceManifestTotalMatches: sliceRecon.manifestTotal === allDestinations.length,
    sliceCoverageSumsToTotal:
      sliceRecon.coveredUniqueCount + sliceRecon.uncoveredCount === sliceRecon.manifestTotal,
    noDuplicateSliceCollisions: sliceRecon.duplicateCollisions.length === 0,
    noUnknownSliceIds: sliceRecon.unknownIds.length === 0,
    noEvidenceFailures: evidenceAudit.failures.length === 0,
    noFakeWired: fakeWiredViolations.length === 0,
  };
  const failedReconciliationClauses = Object.entries(reconciliationClauses)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
  const reconciliationOk = failedReconciliationClauses.length === 0;

  return {
    schemaVersion: '1.0.0',
    policy: {
      zeroFakeWiredEnforced: true,
      allowedReadinessStatuses: READINESS_STATUSES,
      note: 'All NOT_AVAILABLE destinations remain unpromoted in manifest.ts until live PG16 + Playwright CI evidence satisfies check-verification-evidence.mjs.',
    },
    manifestTotals: {
      totalDestinations: allDestinations.length,
      wiredCount: wiredDests.length,
      notAvailableCount: notAvailableDests.length,
      verifiedCount: verifiedDests.length,
      reconciledSum: accountedCount,
      surfaceTotals,
    },
    reconciliation288: {
      ok: reconciliationOk,
      failedClauses: failedReconciliationClauses,
      statusCounts: Object.fromEntries(
        KNOWN_DELIVERY_STATUSES.map((status) => [
          status,
          allDestinations.filter((d) => d.deliveryStatus === status).length,
        ])
      ),
      manifestTotal: sliceRecon.manifestTotal,
      coveredUniqueCount: sliceRecon.coveredUniqueCount,
      uncoveredCount: sliceRecon.uncoveredCount,
      sliceTotals: sliceRecon.sliceReports.map((s) => ({
        sliceId: s.sliceId,
        present: s.present,
        uniqueCount: s.uniqueCount,
        effectiveUniqueCount: s.effectiveUniqueCount,
      })),
      unresolvedCollisions: sliceRecon.duplicateCollisions.length,
      unknownIds: sliceRecon.unknownIds.length,
      evidenceFailures: evidenceAudit.failures,
      fakeWiredViolations,
    },
    artifactsInspected: {
      manifest: manifestRelPath,
      waveCDir: {
        path: waveCDirReport.path,
        present: waveCDirReport.present,
        files: waveCDirReport.files,
        declaredCount: waveCDirReport.bindingsById.size,
      },
      chunkCRegistry: {
        path: 'src/navigation/v4WiredChunkC.ts',
        present: fs.existsSync(chunkCPath),
        totalScopedDestinations: chunkCEntries.length,
        activeOwnedDestinations: chunkCEntries.filter((e) => e.activeInChunkC).length,
      },
      waveCServerApis: [...apiReportsByPath.values()],
      migrations033: {
        present: sqlCorpus.migrations033Present,
        files: sqlCorpus.migrations033,
      },
      sqlCorpusTotals: {
        migrationFileCount: sqlCorpus.migrationFiles.length,
        sliceFileCount: sqlCorpus.sliceFiles.length,
        definedTablesCount: sqlCorpus.definedTables.size,
        definedViewsCount: sqlCorpus.definedViews.size,
      },
      pendingBlueprintsCount: Object.keys(blueprintsById).length,
    },
    waveCScopeSummary: {
      declaredInWaveCDirCount: waveCDirReport.bindingsById.size,
      coveredInChunkCCount: chunkCEntries.length,
      uncoveredNotAvailableCount: notAvailableDests.filter((d) => !chunkCById.has(d.id)).length,
      evaluatedNotAvailableTotal: evaluations.length,
      countsByStatus,
      countsBySurface,
      readyForIntegrationPendingIds: chunkCReadyIds,
    },
    destinations: evaluations,
  };
}

function parseCliArgs(argv) {
  let rootDir = process.cwd();
  let manifestRelPath = 'src/navigation/manifest.ts';
  let strict = false;
  let compact = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') {
      rootDir = argv[++i] ?? rootDir;
    } else if (arg.startsWith('--root=')) {
      rootDir = arg.slice('--root='.length);
    } else if (arg === '--manifest') {
      manifestRelPath = argv[++i] ?? manifestRelPath;
    } else if (arg.startsWith('--manifest=')) {
      manifestRelPath = arg.slice('--manifest='.length);
    } else if (arg === '--strict') {
      strict = true;
    } else if (arg === '--compact') {
      compact = true;
    } else if (arg === '--json') {
      // Output is always strict JSON; accepted as explicit flag for caller ergonomics
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  return { rootDir, manifestRelPath, strict, compact };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    const report = evaluateNotAvailablePromotionReadiness({
      rootDir: args.rootDir,
      manifestRelPath: args.manifestRelPath,
    });
    process.stdout.write(`${JSON.stringify(report, null, args.compact ? 0 : 2)}\n`);
    if (!report.reconciliation288.ok) {
      process.exitCode = 1;
    } else if (
      args.strict &&
      report.waveCScopeSummary.countsByStatus.MISSING_EVIDENCE > 0
    ) {
      process.exitCode = 1;
    }
  } catch (err) {
    process.stderr.write(
      `${JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })}\n`
    );
    process.exit(1);
  }
}
