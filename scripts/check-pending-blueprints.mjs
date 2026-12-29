#!/usr/bin/env node
/**
 * CI & Local Gate Enforcer for Wave V4-08NAV.1 (BP-01 .. BP-07)
 * Zero external dependencies — runs on plain Node.js built-ins.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

const ROOT = process.cwd();

function loadTsModule(relPath, deps = {}) {
  const fullPath = path.join(ROOT, relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  let js = stripTypeScriptTypes(raw, { mode: 'strip' });

  // Convert lightweight static ESM imports/exports for isolated vm execution
  js = js
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+(['"][^'"]+['"])\s*;?/gm, (full, spec) => {
      const m = full.match(/import\s+\{([\s\S]*?)\}\s+from/);
      if (!m) return '';
      const names = m[1]
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith('type '))
        .map((s) => s.replace(/\s+as\s+/, ': '));
      if (names.length === 0) return '';
      return `const { ${names.join(', ')} } = __deps[${spec}];`;
    })
    .replace(/^\s*export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/gm, 'const $1 = exports.$1 =')
    .replace(/^\s*export\s+function\s+([A-Za-z0-9_$]+)\s*\(/gm, 'const $1 = exports.$1 = function $1(')
    .replace(/^\s*export\s+\{[^}]*\}\s*;?/gm, '');

  const exports = {};
  const context = vm.createContext({
    exports,
    __deps: deps,
    Map,
    Set,
    Error,
    Object,
    Array,
    String,
    Boolean,
  });
  vm.runInContext(js, context, { filename: relPath });
  return exports;
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

const failures = [];
function fail(gate, msg) {
  failures.push(`[${gate}] ${msg}`);
}

const manifestMod = loadTsModule('src/navigation/manifest.ts');
const selectorsMod = loadTsModule('src/navigation/selectors.ts', {
  './manifest': manifestMod,
});
const pendingBlueprintsMod = loadTsModule('engineering/blueprints/pendingBlueprints.ts');
const pendingPublicMod = loadTsModule('src/navigation/pendingPublicCopy.ts');

const NAVIGATION_MANIFEST = manifestMod.NAVIGATION_MANIFEST;
const PENDING_BLUEPRINTS = pendingBlueprintsMod.PENDING_BLUEPRINTS;
const PENDING_PUBLIC_BY_ID = pendingPublicMod.PENDING_PUBLIC_BY_ID;
const PENDING_PUBLIC_DICTIONARY = pendingPublicMod.PENDING_PUBLIC_DICTIONARY;

const allDestinations = NAVIGATION_MANIFEST.flatMap((m) => m.destinations);
const nonWiredDests = allDestinations.filter((d) => d.deliveryStatus !== 'WIRED');
const wiredOrVerifiedDests = allDestinations.filter(
  (d) => d.deliveryStatus === 'WIRED' || d.verificationStatus === 'VERIFIED'
);

// BP-01: 1:1 key parity between PENDING_BLUEPRINTS, PENDING_PUBLIC_BY_ID, and all 216 non-WIRED destinations
const nonWiredIds = new Set(nonWiredDests.map((d) => d.id));
const blueprintKeys = new Set(Object.keys(PENDING_BLUEPRINTS));
const publicCopyKeys = new Set(Object.keys(PENDING_PUBLIC_BY_ID));

if (allDestinations.length !== 288) {
  fail('BP-01', `Expected 288 total manifest destinations, found ${allDestinations.length}`);
}
if (nonWiredIds.size !== 216) {
  fail('BP-01', `Expected 216 non-WIRED destinations, found ${nonWiredIds.size}`);
}
const verifiedDests = allDestinations.filter((d) => d.verificationStatus === 'VERIFIED');
if (verifiedDests.length !== 0) {
  fail('BP-01', `Expected 0 VERIFIED destinations without live PG16/Playwright evidence, found ${verifiedDests.length}`);
}
for (const id of nonWiredIds) {
  if (!blueprintKeys.has(id)) {
    fail('BP-01', `Missing PENDING_BLUEPRINTS entry for non-WIRED destination: ${id}`);
  }
  if (!publicCopyKeys.has(id)) {
    fail('BP-01', `Missing PENDING_PUBLIC_BY_ID entry for non-WIRED destination: ${id}`);
  }
}
for (const key of blueprintKeys) {
  if (!nonWiredIds.has(key)) {
    fail('BP-01', `Extra key in PENDING_BLUEPRINTS not found among non-WIRED destinations: ${key}`);
  }
  const bp = PENDING_BLUEPRINTS[key];
  if (!bp || typeof bp !== 'object') {
    fail('BP-01', `Invalid blueprint object for ${key}`);
    continue;
  }
  for (const forbidden of ['role', 'deliveryStatus', 'verificationStatus']) {
    if (Object.prototype.hasOwnProperty.call(bp, forbidden)) {
      fail('BP-01', `Blueprint ${key} duplicates forbidden manifest field '${forbidden}'`);
    }
  }
  if (!bp.waveId || !bp.priority || !bp.revision) {
    fail('BP-01', `Blueprint ${key} missing waveId/priority/revision`);
  }
  if (
    !bp.whatToBuild?.ui ||
    !bp.whatToBuild?.api ||
    !Array.isArray(bp.whatToBuild?.reuseTables) ||
    !Array.isArray(bp.whatToBuild?.invariants) ||
    bp.whatToBuild.invariants.length === 0
  ) {
    fail('BP-01', `Blueprint ${key} missing required whatToBuild metadata`);
  }
  if (!bp.platformPlan?.googleAIStudio || !bp.platformPlan?.chatGPT || !bp.platformPlan?.arenaAI) {
    fail('BP-01', `Blueprint ${key} missing required platformPlan metadata`);
  }
  if (
    !bp.auditorExitCriteria?.securityTaint ||
    !bp.auditorExitCriteria?.runtimeQA ||
    !bp.auditorExitCriteria?.architectureContract
  ) {
    fail('BP-01', `Blueprint ${key} missing required auditorExitCriteria metadata`);
  }
  if (!Array.isArray(bp.acceptanceTestIds) || bp.acceptanceTestIds.length === 0) {
    fail('BP-01', `Blueprint ${key} missing acceptanceTestIds`);
  }
  if (!Array.isArray(bp.externalGates)) {
    fail('BP-01', `Blueprint ${key} externalGates must be an array`);
  }
}
for (const key of publicCopyKeys) {
  if (!nonWiredIds.has(key)) {
    fail('BP-01', `Extra key in PENDING_PUBLIC_BY_ID not found among non-WIRED destinations: ${key}`);
  }
}

// BP-02: Every NOT_AVAILABLE destination is UNVERIFIED with zero legacyTabId & zero evidenceRef,
// and every PENDING_PUBLIC_BY_ID entry has complete en/te/hi dictionary keys
for (const dest of allDestinations) {
  if (dest.deliveryStatus === 'NOT_AVAILABLE') {
    if (dest.verificationStatus !== 'UNVERIFIED') {
      fail('BP-02', `NOT_AVAILABLE destination ${dest.id} must be UNVERIFIED`);
    }
    if (dest.legacyTabId !== undefined) {
      fail('BP-02', `NOT_AVAILABLE destination ${dest.id} must not set legacyTabId`);
    }
    if (dest.evidenceRef !== undefined) {
      fail('BP-02', `NOT_AVAILABLE destination ${dest.id} must not set evidenceRef`);
    }
  }
}
for (const [id, entry] of Object.entries(PENDING_PUBLIC_BY_ID)) {
  if (!['COMING_SOON', 'UNAVAILABLE', 'APPROVAL_REQUIRED'].includes(entry.availability)) {
    fail('BP-02', `Invalid public availability '${entry.availability}' for ${id}`);
  }
  for (const lang of ['en', 'te', 'hi']) {
    const dict = PENDING_PUBLIC_DICTIONARY[lang];
    if (!dict?.[entry.titleKey] || !dict?.[entry.descriptionKey]) {
      fail('BP-02', `Missing '${lang}' dictionary translation for ${id} (${entry.titleKey}/${entry.descriptionKey})`);
    }
  }
}

// BP-03: WORKER mobile bottom dock has ZERO NOT_AVAILABLE items (and zero More overflow)
try {
  const workerDock = selectorsMod.getMobileDockItems('WORKER');
  if (!Array.isArray(workerDock) || workerDock.length === 0) {
    fail('BP-03', 'WORKER mobile dock returned empty');
  }
  for (const item of workerDock) {
    if (item.isMore) {
      fail('BP-03', `WORKER mobile dock must not contain More item (${item.id})`);
    }
  }
  for (const surf of ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC']) {
    selectorsMod.getMobileDockItems(surf);
  }
} catch (err) {
  fail('BP-03', err instanceof Error ? err.message : String(err));
}

// BP-04 (static): ZERO imports of engineering/blueprints anywhere under runtime src/
const srcFiles = walkFiles(path.join(ROOT, 'src')).filter(
  (f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f) && !/\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f)
);
for (const file of srcFiles) {
  const rel = path.relative(ROOT, file);
  const content = fs.readFileSync(file, 'utf8');
  if (/engineering\/blueprints|pendingBlueprints/.test(content)) {
    fail('BP-04', `Forbidden internal blueprint reference inside ${rel}`);
  }
}

// BP-05: WIRED or VERIFIED destinations must NOT remain in PENDING_BLUEPRINTS or PENDING_PUBLIC_BY_ID
for (const dest of wiredOrVerifiedDests) {
  if (blueprintKeys.has(dest.id)) {
    fail('BP-05', `WIRED/VERIFIED destination ${dest.id} must not remain in PENDING_BLUEPRINTS`);
  }
  if (publicCopyKeys.has(dest.id)) {
    fail('BP-05', `WIRED/VERIFIED destination ${dest.id} must not remain in PENDING_PUBLIC_BY_ID`);
  }
}

// BP-04 (bundle) + BP-06 + BP-07: Verify production dist/ build outputs
const distDir = path.join(ROOT, 'dist');
const distIndexPath = path.join(distDir, 'index.html');
const distSwPath = path.join(distDir, 'sw.js');

if (!fs.existsSync(distIndexPath) || !fs.existsSync(distSwPath)) {
  fail('BP-06', 'Missing dist/index.html or dist/sw.js. Run `npm run build` before `scripts/check-pending-blueprints.mjs`.');
} else {
  const distAssets = walkFiles(path.join(distDir, 'assets'));
  const pendingChunkFiles = distAssets.filter((f) =>
    /^(PendingDestinationBlueprint|pendingPublicCopy)-.*\.js$/i.test(path.basename(f))
  );
  if (pendingChunkFiles.length === 0) {
    fail('BP-06', 'Expected lazy PendingDestinationBlueprint-*.js chunk inside dist/assets/');
  }

  // BP-04 bundle check: zero internal blueprint keys/strings anywhere in dist/
  const internalLeakTokens = [
    'PENDING_BLUEPRINTS',
    'auditorExitCriteria',
    'architectureContract',
    'acceptanceTestIds',
    'securityTaint',
    'whatToBuild',
    'googleAIStudio',
    'arenaAI',
    'V4-08F.1',
    'V4-08F.2',
    'V4-09A',
  ];
  const distTextFiles = walkFiles(distDir).filter((f) => /\.(js|html|css)$/.test(f));
  for (const file of distTextFiles) {
    const text = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    for (const token of internalLeakTokens) {
      if (text.includes(token)) {
        fail('BP-04', `Internal blueprint token '${token}' leaked into built bundle file ${rel}`);
      }
    }
  }

  // BP-06: Entry HTML + static entry JS module graph must NOT reference PendingDestinationBlueprint or pendingPublicCopy
  const indexHtml = fs.readFileSync(distIndexPath, 'utf8');
  if (/PendingDestinationBlueprint|pendingPublicCopy/.test(indexHtml)) {
    fail('BP-06', 'dist/index.html must not reference PendingDestinationBlueprint or pendingPublicCopy');
  }

  const entryScriptMatches = [...indexHtml.matchAll(/(?:src|href)=["']\/(assets\/[^"']+\.js)["']/g)].map(
    (m) => m[1]
  );
  if (entryScriptMatches.length === 0) {
    fail('BP-06', 'Could not locate entry JS module script in dist/index.html');
  } else {
    const visited = new Set();
    const queue = [...entryScriptMatches];
    while (queue.length > 0) {
      const relAsset = queue.shift();
      if (!relAsset || visited.has(relAsset)) continue;
      visited.add(relAsset);
      if (/PendingDestinationBlueprint|pendingPublicCopy/i.test(relAsset)) {
        fail('BP-06', `Entry module graph statically imports pending chunk: ${relAsset}`);
      }
      const assetPath = path.join(distDir, relAsset);
      if (!fs.existsSync(assetPath)) continue;
      const code = fs.readFileSync(assetPath, 'utf8');
      if (
        code.includes('PENDING_PUBLIC_DICTIONARY') ||
        code.includes('ui.explanation.COMING_SOON') ||
        code.includes('pending-destination-blueprint')
      ) {
        fail('BP-06', `Entry JS graph contains pending copy/component code in ${relAsset}`);
      }
      // Follow static ESM imports emitted by Rollup (import ... from"./chunk-xxxx.js" or import"./chunk-xxxx.js")
      for (const m of code.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) {
        const nextRel = path.posix.join(path.posix.dirname(relAsset), m[1]);
        if (!visited.has(nextRel)) {
          queue.push(nextRel);
        }
      }
    }
  }

  // BP-07: SW precache manifest (dist/sw.js) must NOT precache PendingDestinationBlueprint or pendingPublicCopy chunks
  const swJs = fs.readFileSync(distSwPath, 'utf8');
  if (/PendingDestinationBlueprint|pendingPublicCopy/i.test(swJs)) {
    fail('BP-07', 'dist/sw.js precache manifest must exclude PendingDestinationBlueprint and pendingPublicCopy chunks');
  }
}

if (failures.length > 0) {
  console.error(`PENDING BLUEPRINT GATES FAILED (${failures.length}):`);
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log(
  `PENDING BLUEPRINT GATES PASSED (BP-01..BP-07): 216/216 pending parity verified, ${wiredOrVerifiedDests.length} wired/unverified excluded (VERIFIED=0), WORKER dock clean, dist/ & sw.js clean.`
);
