#!/usr/bin/env node
/**
 * 288-Destination Cross-Slice Reconciliation Verifier (Zero External Dependencies)
 *
 * Compares `src/navigation/manifest.ts` (288 canonical IDs across 5 surfaces) against ALL
 * present nav bindings across the slice matrix:
 *   Base + H.2 + 034_ + 035_ + 036_ + 037_batch1 + 037_batch2 + 037_batch3 + 038_
 *
 * Reports:
 *   - Exact per-slice presence status, raw count, slice-unique count, and effectiveUniqueCount
 *   - Resolved Hub Wiring overlap winners (Base/H.2=4, 036_=11 reporting overlaps, 038_=9)
 *   - Unresolved duplicate ID collisions (within a slice or across slices outside the winner table)
 *   - Unknown IDs missing from `src/navigation/manifest.ts`
 *   - Uncovered manifest IDs
 *
 * Exit codes:
 *   - 1 on missing manifest (`src/navigation/manifest.ts` absent or invalid)
 *   - 1 on unresolved duplicate destination ID collisions
 *   - 1 on slice IDs missing from `src/navigation/manifest.ts`
 *   - 1 when `--strict` is passed and uncovered > 0 OR unresolved collisions > 0 OR missing_from_manifest > 0 OR missing_slices > 0
 *   - 0 when present slices reconcile cleanly with 0 unresolved collisions, 0 unauthorized winner overrides, and 0 missing manifest entries
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { require as requireTs } from 'tsx/cjs/api';

const DEST_ID_RE = /^[a-z]+\.[a-z0-9-]+\.[a-z0-9-]+$/;

/**
 * Canonical Hub Wiring overlap winner table (exact 34 overlap rules):
 *   - Base/H.2 win 4 overlaps
 *   - Base/034_ win 2 overlaps (Batch 4 governance mounts: manifest row is the owner of record)
 *   - Base/035_ win 4 overlaps (Batch 4 finance/settlement mounts: manifest row is the owner of record)
 *   - 036_ wins 11 reporting overlaps
 *   - 038_ wins 9 overlaps
 *   - Batch 14 (CPO #015) wins 4 Base-side overlaps: 035_ x3, 038_ x1
 */
export const HUB_OVERLAP_WINNER_RULES = Object.freeze([
  // Base / H.2 (4 overlaps)
  { id: 'buyer.leads.preferred', preferredOwners: ['Base', 'H.2'], group: 'Base/H.2' },
  { id: 'buyer.leads.feedback', preferredOwners: ['Base', 'H.2'], group: 'Base/H.2' },
  { id: 'buyer.agencies.directory', preferredOwners: ['Base', 'H.2'], group: 'Base/H.2' },
  { id: 'agency.standby.pool', preferredOwners: ['Base', 'H.2'], group: 'Base/H.2' },

  // Base / 034_ (2 overlaps, Batch 4 governance). Exact IDs, not a wildcard.
  { id: 'admin.governance.change-log', preferredOwners: ['Base'], group: 'Base/034_' },
  { id: 'admin.governance.board-evidence', preferredOwners: ['Base'], group: 'Base/034_' },

  // Base / 035_ (4 overlaps, Batch 4 finance & settlements). Exact IDs, not a wildcard.
  { id: 'admin.finance.tds-register', preferredOwners: ['Base'], group: 'Base/035_' },
  { id: 'admin.finance.month-close', preferredOwners: ['Base'], group: 'Base/035_' },
  { id: 'agency.settlements.tds', preferredOwners: ['Base'], group: 'Base/035_' },
  { id: 'agency.settlements.exports', preferredOwners: ['Base'], group: 'Base/035_' },

  // CPO Ruling #015 bulk +6 cohort (E1-E6). Promoting these manifest rows makes the master
  // manifest declare ids that migration slices 035_/038_ also claim; the manifest row is the
  // owner of record, exactly as the Batch 4 finance/settlement rules above already do.
  { id: 'agency.settlements.summary', preferredOwners: ['Base'], group: 'Batch14/038_' },
  { id: 'agency.settlements.holds', preferredOwners: ['Base'], group: 'Batch14/035_' },
  { id: 'worker.earnings.overtime', preferredOwners: ['Base'], group: 'Batch14/035_' },
  { id: 'worker.earnings.history', preferredOwners: ['Base'], group: 'Batch14/035_' },

  // 036_ Reports & Exports (11 reporting overlaps)
  { id: 'admin.reports.fill-rate', preferredOwners: ['036_'], group: '036_' },
  { id: 'admin.reports.attendance-sla', preferredOwners: ['036_'], group: '036_' },
  { id: 'admin.reports.dispute-ratios', preferredOwners: ['036_'], group: '036_' },
  { id: 'admin.reports.scheduled-exports', preferredOwners: ['036_'], group: '036_' },
  { id: 'admin.reports.board-pack', preferredOwners: ['036_'], group: '036_' },
  { id: 'buyer.analytics.spend', preferredOwners: ['036_'], group: '036_' },
  { id: 'buyer.analytics.role-mix', preferredOwners: ['036_'], group: '036_' },
  { id: 'buyer.analytics.overtime', preferredOwners: ['036_'], group: '036_' },
  { id: 'buyer.analytics.fill-speed', preferredOwners: ['036_'], group: '036_' },
  { id: 'buyer.analytics.exports', preferredOwners: ['036_'], group: '036_' },
  { id: 'buyer.disputes.patterns', preferredOwners: ['036_'], group: '036_' },

  // 038_ DPDP & Compliance Governance (9 overlaps)
  { id: 'admin.compliance.retention', preferredOwners: ['038_'], group: '038_' },
  { id: 'admin.compliance.vendor-docs', preferredOwners: ['038_'], group: '038_' },
  { id: 'admin.compliance.grievance-log', preferredOwners: ['038_'], group: '038_' },
  { id: 'buyer.leads.briefing-notes', preferredOwners: ['038_'], group: '038_' },
  { id: 'buyer.agencies.preferences', preferredOwners: ['038_'], group: '038_' },
  { id: 'buyer.agencies.agreements', preferredOwners: ['038_'], group: '038_' },
  { id: 'buyer.agencies.restrictions', preferredOwners: ['038_'], group: '038_' },
  { id: 'worker.appeals.rights', preferredOwners: ['038_'], group: '038_' },
  { id: 'worker.trust.conduct', preferredOwners: ['038_'], group: '038_' },

  // Batch 6 (PG16-proven scan & compliance, 6 rows). Owner of record is the batch slice that declares the panel
  // binding: buyer compliance -> 037_batch1, worker scan -> 037_batch3. The generic Base contender (every WIRED
  // manifest row) loses, exactly as Batches 1-3 exclude their cohort from Base.
  { id: 'buyer.compliance.records', preferredOwners: ['037_batch1'], group: 'Batch6/037_' },
  { id: 'buyer.compliance.muster-archive', preferredOwners: ['037_batch1'], group: 'Batch6/037_' },
  { id: 'worker.scan.offline-queue', preferredOwners: ['037_batch3'], group: 'Batch6/037_' },
  { id: 'worker.scan.receipts', preferredOwners: ['037_batch3'], group: 'Batch6/037_' },
  { id: 'worker.scan.history', preferredOwners: ['037_batch3'], group: 'Batch6/037_' },
  { id: 'worker.scan.fallback', preferredOwners: ['037_batch3'], group: 'Batch6/037_' },
  // Batch 7: reports panels (agency reliability) -> 036_ reporting slice; worker shift summary + schedule reminders -> 037_batch3.
  { id: 'agency.reliability.metrics', preferredOwners: ['036_'], group: 'Batch7/036_' },
  { id: 'agency.reliability.variance', preferredOwners: ['036_'], group: 'Batch7/036_' },
  { id: 'worker.shift.summary', preferredOwners: ['037_batch3'], group: 'Batch7/037_' },
  { id: 'worker.schedule.reminders', preferredOwners: ['037_batch3'], group: 'Batch7/037_' },
  // Batch 8: worker shift captain/checklist/break-timer, schedule availability/cancellation and trust badges -> 037_batch3 worker slice.
  { id: 'worker.shift.captain', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  { id: 'worker.shift.checklist', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  { id: 'worker.shift.break-timer', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  { id: 'worker.schedule.availability', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  { id: 'worker.schedule.cancellation', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  { id: 'worker.trust.badges', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  // Batch 8 (cont.): worker account language/profile/notifications -> 037_batch3 (the chunk C worker-account binding owner).
  { id: 'worker.account.language', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  { id: 'worker.account.profile', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  { id: 'worker.account.notifications', preferredOwners: ['037_batch3'], group: 'Batch8/037_' },
  // Batch 10: worker past-shifts history -> 037_batch3 worker slice (v4FinalWorkerOpsApi past-shifts reader).
  { id: 'worker.schedule.past', preferredOwners: ['037_batch3'], group: 'Batch10/037_' },
  // Batch 12: buyer ERP references -> Base manifest row (Wave C booking-link binding, proven in v4Batch12Proof).
  // The 037_batch1 V4BuyerSettingsOpsPanel claim for this id is superseded by the wired Base row.
  { id: 'buyer.settings.integrations', preferredOwners: ['Base'], group: 'Batch12/037_batch1' },
  // Batch 13: canonical OWNED_BY_038 (v4WiredChunkC V4_CHUNK_C_038_WINNER_OVERRIDES). 038_ is the real winner.
  { id: 'worker.trust.conduct', preferredOwners: ['038_'], group: 'Batch13/038_' },
  { id: 'worker.appeals.rights', preferredOwners: ['038_'], group: 'Batch13/038_' },
]);

// Owner ruling: the dedicated PG reporting slice owns the scorecard aggregate, not the general partner panel.
export const WAVE_C_OVERLAP_WINNER_RULE = Object.freeze({ id: 'buyer.agencies.scorecards', preferredOwners: ['036_'], group: 'WaveC-owner' });
const HUB_OVERLAP_WINNER_BY_ID = new Map(
  [...HUB_OVERLAP_WINNER_RULES, WAVE_C_OVERLAP_WINNER_RULE].map((rule) => [rule.id, rule])
);

function evalTsExports(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  let js = stripTypeScriptTypes(raw, { mode: 'strip' });

  // Strip import lines cleanly so isolated modules evaluate without bundler resolution
  js = js
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+['"][^'"]+['"]\s*;?/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?/gm, '')
    .replace(/^\s*export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/gm, 'const $1 = exports.$1 =')
    .replace(/^\s*export\s+function\s+([A-Za-z0-9_$]+)\s*\(/gm, 'const $1 = exports.$1 = function $1(')
    .replace(/^\s*export\s+default\s+/gm, 'exports.default = ')
    .replace(/^\s*export\s+\{[^}]*\}\s*;?/gm, '');

  const exports = {};
  const context = vm.createContext({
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

function extractBalancedArrayExport(filePath, exportConstName) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const startRe = new RegExp(`export\\s+const\\s+${exportConstName}\\b[^=]*=\\s*\\[`);
  const match = startRe.exec(raw);
  if (!match) return [];

  const bracketStart = match.index + match[0].length - 1;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escapeNext = false;

  for (let i = bracketStart; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === '\\') {
      escapeNext = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === '`') inTemplate = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        const arraySrc = raw.slice(bracketStart, i + 1);
        const js = stripTypeScriptTypes(`const items = ${arraySrc};`, { mode: 'strip' });
        const exports = {};
        const context = vm.createContext({ exports, items: [], Object, Array });
        vm.runInContext(`${js} exports.items = items;`, context, {
          filename: path.basename(filePath),
        });
        return Array.isArray(exports.items) ? exports.items : [];
      }
    }
  }
  return [];
}

const DERIVED_EXPORT_NAME_RE =
  /(?:_BY_ID|_BY_[A-Z0-9_]+|_MAP|_LOOKUP|_INDEX|_SUMMARY|_COUNT|_TOTALS|_SET)$/i;
const PRIMARY_EXPORT_NAME_RE = /(?:_BINDINGS|_DESTINATIONS|_ENTRIES|_CATALOG|_ITEMS|_ROUTES|_PANELS)$/i;
const WINNER_OVERRIDE_EXPORT_NAME_RE = /(?:OVERLAP_WINNER|WINNER_OVERRIDE|HUB_OVERLAP_WINNER|OWNER_OVERRIDE)/i;

function extractDirectDestIdFromRecord(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  if (typeof val.id === 'string' && DEST_ID_RE.test(val.id)) return val.id;
  if (typeof val.reportKey === 'string' && DEST_ID_RE.test(val.reportKey)) return val.reportKey;
  if (typeof val.destinationId === 'string' && DEST_ID_RE.test(val.destinationId)) return val.destinationId;
  if (
    val.destination &&
    typeof val.destination === 'object' &&
    typeof val.destination.id === 'string' &&
    DEST_ID_RE.test(val.destination.id)
  ) {
    return val.destination.id;
  }
  return null;
}

function collectIdsFromSingleValue(rootVal) {
  const ids = [];
  const seenRefs = new Set();

  function visit(val) {
    if (!val || typeof val !== 'object') return;
    if (seenRefs.has(val)) return;
    seenRefs.add(val);

    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && DEST_ID_RE.test(item)) {
          ids.push(item);
        } else {
          visit(item);
        }
      }
      return;
    }

    const directId = extractDirectDestIdFromRecord(val);
    if (directId) {
      ids.push(directId);
      return;
    }

    for (const child of Object.values(val)) {
      if (Array.isArray(child) || (child && typeof child === 'object')) {
        visit(child);
      }
    }
  }

  visit(rootVal);
  return ids;
}

function collectIdsFromUnknownExports(exportsObj) {
  const entries = Object.entries(exportsObj)
    .filter(([key, val]) => {
      if (!val || typeof val !== 'object') return false;
      if (DERIVED_EXPORT_NAME_RE.test(key)) return false;
      if (WINNER_OVERRIDE_EXPORT_NAME_RE.test(key)) return false;
      return true;
    })
    .sort(([a], [b]) => {
      const aPrimary = PRIMARY_EXPORT_NAME_RE.test(a) ? 0 : 1;
      const bPrimary = PRIMARY_EXPORT_NAME_RE.test(b) ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return a.localeCompare(b);
    });

  const ids = [];
  const seenIdsAcrossExports = new Set();

  for (const [, val] of entries) {
    const exportIds = collectIdsFromSingleValue(val);
    if (exportIds.length === 0) continue;

    const countsInExport = new Map();
    for (const id of exportIds) {
      countsInExport.set(id, (countsInExport.get(id) ?? 0) + 1);
    }

    for (const id of exportIds) {
      const isIntraExportDup = (countsInExport.get(id) ?? 0) > 1;
      if (!seenIdsAcrossExports.has(id) || isIntraExportDup) {
        ids.push(id);
      }
    }

    for (const id of exportIds) {
      seenIdsAcrossExports.add(id);
    }
  }

  return ids;
}

function collectWinnerDeclarationsFromExports(exportsObj, sliceId, sourceLabel) {
  const declarations = [];
  const seenRefs = new Set();
  const WINNER_FIELD_NAMES = [
    'winner',
    'winnerSlice',
    'winningSlice',
    'overlapWinner',
    'ownedBySlice',
    'ownerOverride',
  ];

  function visit(val, insideWinnerExport) {
    if (!val || typeof val !== 'object') return;
    if (seenRefs.has(val)) return;
    seenRefs.add(val);

    if (Array.isArray(val)) {
      for (const item of val) visit(item, insideWinnerExport);
      return;
    }

    const directId = extractDirectDestIdFromRecord(val);
    if (directId) {
      for (const field of WINNER_FIELD_NAMES) {
        const claimed = val[field];
        if (typeof claimed === 'string' && claimed.trim() !== '') {
          declarations.push({
            id: directId,
            declaredWinner: claimed.trim(),
            sliceId,
            source: sourceLabel,
            field,
          });
        }
      }
      if (insideWinnerExport && Array.isArray(val.preferredOwners)) {
        for (const candidate of val.preferredOwners) {
          if (typeof candidate === 'string' && candidate.trim() !== '') {
            declarations.push({
              id: directId,
              declaredWinner: candidate.trim(),
              sliceId,
              source: sourceLabel,
              field: 'preferredOwners',
            });
          }
        }
      }
    }

    for (const [k, child] of Object.entries(val)) {
      if (
        insideWinnerExport &&
        DEST_ID_RE.test(k) &&
        typeof child === 'string' &&
        child.trim() !== ''
      ) {
        declarations.push({
          id: k,
          declaredWinner: child.trim(),
          sliceId,
          source: sourceLabel,
          field: 'winnerMapEntry',
        });
      } else if (child && typeof child === 'object') {
        visit(child, insideWinnerExport);
      }
    }
  }

  for (const [key, val] of Object.entries(exportsObj)) {
    if (!val || typeof val !== 'object') continue;
    visit(val, WINNER_OVERRIDE_EXPORT_NAME_RE.test(key));
  }
  return declarations;
}

function findMatchingNavFiles(rootDir, predicate, claimedFiles = null) {
  const navDir = path.join(rootDir, 'src', 'navigation');
  if (!fs.existsSync(navDir)) return [];
  const matched = fs
    .readdirSync(navDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.tsx?$/.test(entry.name) &&
        !/\.(test|spec)\.tsx?$/.test(entry.name) &&
        !/^v4WiredChunk/i.test(entry.name) &&
        !['manifest.ts', 'types.ts', 'selectors.ts', 'legacyBindings.ts', 'pendingPublicCopy.ts'].includes(
          entry.name
        ) &&
        (!claimedFiles || !claimedFiles.has(entry.name)) &&
        predicate(entry.name)
    )
    .map((entry) => {
      if (claimedFiles) claimedFiles.add(entry.name);
      return path.join(navDir, entry.name);
    })
    .sort();
  return matched;
}

function findMatchingComponentFiles(rootDir, predicate) {
  const compDir = path.join(rootDir, 'src', 'components');
  if (!fs.existsSync(compDir)) return [];
  return fs
    .readdirSync(compDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        /\.tsx?$/.test(entry.name) &&
        !/\.(test|spec)\.tsx?$/.test(entry.name) &&
        predicate(entry.name)
    )
    .map((entry) => path.join(compDir, entry.name))
    .sort();
}

const SURFACE_DEST_ID_RE = /^(?:admin|buyer|agency|worker|public)\.[a-z0-9-]+\.[a-z0-9-]+$/;

function extractDestIdsFromComponentFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const ids = new Set();
  const re = /['"`]([a-z]+\.[a-z0-9-]+\.[a-z0-9-]+)['"`]/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    if (SURFACE_DEST_ID_RE.test(m[1])) {
      ids.add(m[1]);
    }
  }
  return [...ids];
}

export function reconcileAllSlices({
  rootDir = process.cwd(),
  manifestRelPath = 'src/navigation/manifest.ts',
  strict = false,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const manifestPath = path.resolve(resolvedRoot, manifestRelPath);

  if (!fs.existsSync(manifestPath)) {
    return {
      ok: false,
      exitCode: 1,
      error: `MISSING_MANIFEST: ${manifestRelPath} not found under ${resolvedRoot}`,
      manifestTotal: 0,
      sliceReports: [],
      rawUniqueSum: 0,
      coveredUniqueCount: 0,
      effectiveUniqueCount: 0,
      uncoveredCount: 0,
      uncoveredIds: [],
      resolvedOverlaps: [],
      resolvedOverlapCount: 0,
      duplicateCollisions: [],
      unresolvedCollisions: [],
      unexpectedWinnerDeclarations: [],
      unknownIds: [],
      missingSlices: [],
    };
  }

  let manifestExports;
  try {
    manifestExports = requireTs(manifestPath, import.meta.url);
  } catch (err) {
    return {
      ok: false,
      exitCode: 1,
      error: `INVALID_MANIFEST: failed to evaluate ${manifestRelPath}: ${
        err instanceof Error ? err.message : String(err)
      }`,
      manifestTotal: 0,
      sliceReports: [],
      rawUniqueSum: 0,
      coveredUniqueCount: 0,
      effectiveUniqueCount: 0,
      uncoveredCount: 0,
      uncoveredIds: [],
      resolvedOverlaps: [],
      resolvedOverlapCount: 0,
      duplicateCollisions: [],
      unresolvedCollisions: [],
      unexpectedWinnerDeclarations: [],
      unknownIds: [],
      missingSlices: [],
    };
  }

  if (!Array.isArray(manifestExports.NAVIGATION_MANIFEST)) {
    return {
      ok: false,
      exitCode: 1,
      error: `INVALID_MANIFEST: NAVIGATION_MANIFEST export missing in ${manifestRelPath}`,
      manifestTotal: 0,
      sliceReports: [],
      rawUniqueSum: 0,
      coveredUniqueCount: 0,
      effectiveUniqueCount: 0,
      uncoveredCount: 0,
      uncoveredIds: [],
      resolvedOverlaps: [],
      resolvedOverlapCount: 0,
      duplicateCollisions: [],
      unresolvedCollisions: [],
      unexpectedWinnerDeclarations: [],
      unknownIds: [],
      missingSlices: [],
    };
  }

  const allDestinations = manifestExports.NAVIGATION_MANIFEST.flatMap((mod) =>
    Array.isArray(mod?.destinations) ? mod.destinations : []
  );
  const manifestIdSet = new Set();
  const manifestDuplicates = [];
  for (const dest of allDestinations) {
    if (!dest?.id) continue;
    if (manifestIdSet.has(dest.id)) {
      manifestDuplicates.push(dest.id);
    }
    manifestIdSet.add(dest.id);
  }

  // Claim each nav binding file for at most ONE true owning slice (never match `Batch2` as `h2`!)
  const claimedNavFiles = new Set();

  function loadNavModules(files, sliceId) {
    const ids = [];
    const winnerDeclarations = [];
    const sources = [];
    for (const f of files) {
      const rel = path.relative(resolvedRoot, f);
      const mod = evalTsExports(f);
      sources.push(rel);
      ids.push(...collectIdsFromUnknownExports(mod));
      winnerDeclarations.push(...collectWinnerDeclarationsFromExports(mod, sliceId, rel));
    }
    return { sources, ids, winnerDeclarations };
  }

  // Validate the explicit real-repository declarations against the mounted handlers, migrations and UI sources.
  // Synthetic test fixtures keep the original discovery behavior.
  const loadMountedDeclaration = (rel, exportName, migration, handler, prefix, symbol, requireLegacy) => {
    const file=path.join(resolvedRoot,rel);
    if(!fs.existsSync(file)) return null;
    const rows=evalTsExports(file)[exportName];
    if(!Array.isArray(rows)||rows.length===0) throw new Error('Invalid mounted declaration '+rel);
    const mountFile='server/index.ts';
    const shellFile='src/views/ProductShellView.tsx';
    const sources=[rel,migration,handler,mountFile];
    if(requireLegacy) sources.push(shellFile);
    for(const source of sources) if(!fs.existsSync(path.join(resolvedRoot,source))) throw new Error('Missing mounted slice source '+source);
    const index=fs.readFileSync(path.join(resolvedRoot,mountFile),'utf8');
    const handlerText=fs.readFileSync(path.join(resolvedRoot,handler),'utf8');
    if(!index.includes(prefix)||!index.includes(symbol)||!handlerText.includes(symbol)) throw new Error('Missing mounted router '+prefix);
    const shell=requireLegacy?fs.readFileSync(path.join(resolvedRoot,shellFile),'utf8'):'';
    for(const row of rows){
      const dest=allDestinations.find(d=>d.id===row.destinationId);
      if(!dest||dest.surface!==row.surface||!row.resource.startsWith(prefix)) throw new Error('Invalid slice destination '+row.destinationId);
      const panel='src/components/'+row.panel+'.tsx';
      if(!fs.existsSync(path.join(resolvedRoot,panel))) throw new Error('Missing panel '+panel);
      const panelText=fs.readFileSync(path.join(resolvedRoot,panel),'utf8');
      if(!panelText.includes(row.resource)) throw new Error('Missing real panel route '+row.resource);
      if(requireLegacy&&(dest.legacyTabId!==row.legacyTabId||dest.deliveryStatus!=='WIRED'||!shell.includes(row.legacyTabId)||!shell.includes(row.panel)))throw new Error('Invalid H.2 mounted tab '+row.destinationId);
      if(!sources.includes(panel))sources.push(panel);
    }
    return {present:true,sources,ids:rows.map(r=>r.destinationId),winnerDeclarations:[]};
  };
  const h2Mounted=loadMountedDeclaration('src/navigation/v4StandbyH2MountedBindings.ts','H2_MOUNTED_BINDINGS','db/migrations/032_v4_08h2_standby_callouts.sql','server/standbyCalloutsApi.ts','/api/v1/standby-callouts/','handleStandbyCalloutsRequest',true);
  const govMounted=loadMountedDeclaration('src/navigation/v4Governance034MountedBindings.ts','GOVERNANCE034_BINDINGS','db/migrations/034_v4_08h3_settings_governance.sql','server/governanceSettingsApi.ts','/api/v1/governance-settings/','handleGovernanceSettingsRequest',false);
  const h2Owned=new Set(h2Mounted?.ids??[]);
  // Batches 1–3 change delivery, not slice ownership. Exclude only the exact audited
  // cohort from Base after checking its manifest and explicit shell mount.
  // All original slice declarations and overlap rules remain in force.
  const promotedOwners = new Map();
  const seenCandidateIds = new Set();
  for (const [batch, expectedCount] of [[1, 32], [2, 14], [3, 35]]) {
    const candidateFile = path.join(resolvedRoot, `engineering/blueprints/batch${batch}-candidates.json`);
    if (!fs.existsSync(candidateFile)) continue;
    const { candidates } = JSON.parse(fs.readFileSync(candidateFile, 'utf8'));
    if (!Array.isArray(candidates) || candidates.length !== expectedCount ||
        new Set(candidates.map((row) => row.destinationId)).size !== expectedCount) {
      throw new Error(`Invalid Batch ${batch} candidate cohort`);
    }
    for (const row of candidates) {
      if (seenCandidateIds.has(row.destinationId)) throw new Error('Overlapping promoted candidate ' + row.destinationId);
      seenCandidateIds.add(row.destinationId);
    }
    const active = candidates.filter((row) => allDestinations.some((d) =>
      d.id === row.destinationId && d.deliveryStatus === 'WIRED'));
    if (active.length !== 0) {
      if (active.length !== expectedCount) throw new Error(`Partial Batch ${batch} shell promotion`);
      const shell = fs.readFileSync(path.join(resolvedRoot, 'src/views/ProductShellView.tsx'), 'utf8');
      const mountBlock = shell.split(`const BATCH${batch}_MOUNTS = `)[1]?.split(']);')[0];
      if (!mountBlock) throw new Error(`Missing Batch ${batch} mount map`);
      const declaredOwners = {
        batch1: ['037_batch1'],
        batch2: ['037_batch2'],
        ext038: ['038_'],
        'ext038+batch1': ['038_', '037_batch1'],
      };
      for (const row of active) {
        const dest = allDestinations.find((d) => d.id === row.destinationId);
        const owners = declaredOwners[row.declaredIn];
        const mountLine = mountBlock.split('\n').find((line) =>
          line.includes(`['${row.destinationId}', { role: '${row.surface}', render:`) &&
          line.includes(`<Lazy${row.panel} `));
        if (!owners || !dest || dest.surface !== row.surface ||
            dest.capabilityStatus !== 'API_READY' || dest.legacyTabId !== dest.id ||
            dest.verificationStatus !== 'UNVERIFIED' || !mountLine ||
            !shell.includes(`lazy(() => import('../components/${row.panel}'))`) ||
            !fs.existsSync(path.join(resolvedRoot, row.panelFile))) {
          throw new Error(`Invalid Batch ${batch} mounted destination ` + row.destinationId);
        }
        promotedOwners.set(row.destinationId, owners);
      }
    }
  }

  // Define expected slice loaders cleanly across Base + H.2 + 034_ + 035_ + 036_ + 037_batch1/2/3 + 038_
  const sliceLoaders = [
    {
      sliceId: 'Base',
      load: () => {
        const wiredIds = allDestinations
          .filter((d) => d.deliveryStatus === 'WIRED' && !h2Owned.has(d.id) && !promotedOwners.has(d.id))
          .map((d) => d.id);
        return {
          present: true,
          sources: [manifestRelPath],
          ids: wiredIds,
          winnerDeclarations: [],
        };
      },
    },
    {
      sliceId: 'H.2',
      load: () => {
        if(h2Mounted) return h2Mounted;
        // Note: `v4FinalBatch2.ts` contains substring `ch2` (`Batch2`), so reject `batch` / numbered slices
        // and require delimiter/camelCase H2 or `standby`!
        const files = findMatchingNavFiles(
          resolvedRoot,
          (n) =>
            !/batch\d*|03[4-8]/i.test(n) &&
            (/(?:standby|H2)/i.test(n)
              ? /standby/i.test(n) || /(?<![a-z])h2(?![a-z0-9])/i.test(n) || /(?:^|[^a-z])H2/.test(n)
              : false),
          claimedNavFiles
        );
        if (files.length === 0) return { present: false, sources: [], ids: [], winnerDeclarations: [] };
        const modData = loadNavModules(files, 'H.2');
        return {
          present: true,
          ...modData,
        };
      },
    },
    {
      sliceId: '034_',
      load: () => {
        if(govMounted) return govMounted;
        const navFiles = findMatchingNavFiles(
          resolvedRoot,
          (n) =>
            !/(038|dpdp)/i.test(n) &&
            /(034|payout|gov(?:ernance)?034|v4Governance|governanceBindings)/i.test(n),
          claimedNavFiles
        );
        const modData = loadNavModules(navFiles, '034_');
        const seenIds = new Set(modData.ids);
        const sources = [...modData.sources];
        const ids = [...modData.ids];

        const panelFiles = findMatchingComponentFiles(
          resolvedRoot,
          (n) => !/(038|dpdp)/i.test(n) && /(034|payout|governance)/i.test(n)
        );
        for (const pf of panelFiles) {
          const panelIds = extractDestIdsFromComponentFile(pf);
          if (panelIds.length === 0) continue;
          sources.push(path.relative(resolvedRoot, pf));
          for (const id of panelIds) {
            if (!seenIds.has(id)) {
              seenIds.add(id);
              ids.push(id);
            }
          }
        }

        if (sources.length === 0) return { present: false, sources: [], ids: [], winnerDeclarations: [] };
        return {
          present: true,
          sources,
          ids,
          winnerDeclarations: modData.winnerDeclarations,
        };
      },
    },
    {
      sliceId: '035_',
      load: () => {
        const files = findMatchingNavFiles(
          resolvedRoot,
          (n) =>
            /(035|finance09a|v4Finance09a|financeControl|disputesSafety)/i.test(n) ||
            n === 'v4Finance09aBindings.ts',
          claimedNavFiles
        );
        if (files.length === 0) return { present: false, sources: [], ids: [], winnerDeclarations: [] };
        return {
          present: true,
          ...loadNavModules(files, '035_'),
        };
      },
    },
    {
      sliceId: '036_',
      load: () => {
        const sources = [];
        const ids = [];
        const winnerDeclarations = [];

        const publicCopyPath = path.join(resolvedRoot, 'src', 'i18n', 'v4PublicCopy.ts');
        if (fs.existsSync(publicCopyPath)) {
          sources.push('src/i18n/v4PublicCopy.ts');
          const pubExports = evalTsExports(publicCopyPath);
          if (Array.isArray(pubExports.V4_PUBLIC_DESTINATIONS)) {
            for (const item of pubExports.V4_PUBLIC_DESTINATIONS) {
              if (typeof item?.id === 'string') ids.push(item.id);
            }
          }
          winnerDeclarations.push(
            ...collectWinnerDeclarationsFromExports(pubExports, '036_', 'src/i18n/v4PublicCopy.ts')
          );
        }

        const reportsApiPath = path.join(resolvedRoot, 'server', 'v4ReportsExportsApi.ts');
        if (fs.existsSync(reportsApiPath)) {
          sources.push('server/v4ReportsExportsApi.ts');
          const catalog = extractBalancedArrayExport(reportsApiPath, 'V4_REPORTS_CATALOG');
          for (const item of catalog) {
            if (typeof item?.reportKey === 'string') ids.push(item.reportKey);
          }
        }

        const extraNavFiles = findMatchingNavFiles(
          resolvedRoot,
          (n) => /(036|reportsExports)/i.test(n),
          claimedNavFiles
        );
        if (extraNavFiles.length > 0) {
          const extraData = loadNavModules(extraNavFiles, '036_');
          sources.push(...extraData.sources);
          ids.push(...extraData.ids);
          winnerDeclarations.push(...extraData.winnerDeclarations);
        }

        return {
          present: sources.length > 0,
          sources,
          ids,
          winnerDeclarations,
        };
      },
    },
    {
      sliceId: '037_batch1',
      load: () => {
        const files = findMatchingNavFiles(resolvedRoot, (n) => /batch1/i.test(n), claimedNavFiles);
        if (files.length === 0) return { present: false, sources: [], ids: [], winnerDeclarations: [] };
        return {
          present: true,
          ...loadNavModules(files, '037_batch1'),
        };
      },
    },
    {
      sliceId: '037_batch2',
      load: () => {
        const files = findMatchingNavFiles(resolvedRoot, (n) => /batch2/i.test(n), claimedNavFiles);
        if (files.length === 0) return { present: false, sources: [], ids: [], winnerDeclarations: [] };
        return {
          present: true,
          ...loadNavModules(files, '037_batch2'),
        };
      },
    },
    {
      sliceId: '037_batch3',
      load: () => {
        const batch3Path = path.join(resolvedRoot, 'src', 'navigation', 'v4FinalBatch3.ts');
        if (!fs.existsSync(batch3Path)) return { present: false, sources: [], ids: [], winnerDeclarations: [] };
        claimedNavFiles.add('v4FinalBatch3.ts');
        const mod = evalTsExports(batch3Path);
        const ids = Array.isArray(mod.V4_FINAL_BATCH3_DESTINATION_IDS)
          ? mod.V4_FINAL_BATCH3_DESTINATION_IDS.filter((x) => typeof x === 'string')
          : collectIdsFromUnknownExports(mod);
        const winnerDeclarations = collectWinnerDeclarationsFromExports(
          mod,
          '037_batch3',
          'src/navigation/v4FinalBatch3.ts'
        );
        return {
          present: true,
          sources: ['src/navigation/v4FinalBatch3.ts'],
          ids,
          winnerDeclarations,
        };
      },
    },
    {
      sliceId: '038_',
      load: () => {
        const files = findMatchingNavFiles(
          resolvedRoot,
          (n) => /(038|dpdpGovernance|batch4)/i.test(n),
          claimedNavFiles
        );
        if (files.length === 0) return { present: false, sources: [], ids: [], winnerDeclarations: [] };
        return {
          present: true,
          ...loadNavModules(files, '038_'),
        };
      },
    },
  ];

  const sliceReports = [];
  const declaringSlicesById = new Map();
  const duplicateCollisions = manifestDuplicates.map((id) => ({
    id,
    slices: ['manifest.ts (duplicate inside master manifest)'],
  }));
  const unexpectedWinnerDeclarations = [];
  const unknownIds = [];
  const missingSlices = [];

  for (const loader of sliceLoaders) {
    const loaded = loader.load();
    if (!loaded.present) {
      missingSlices.push(loader.sliceId);
      sliceReports.push({
        sliceId: loader.sliceId,
        present: false,
        count: 0,
        uniqueCount: 0,
        effectiveUniqueCount: 0,
        overlapsWon: 0,
        overlapsLost: 0,
        sources: [],
      });
      continue;
    }

    for (const decl of loaded.winnerDeclarations ?? []) {
      const rule = HUB_OVERLAP_WINNER_BY_ID.get(decl.id);
      const isAuthorized = rule
        ? rule.preferredOwners.includes(decl.declaredWinner)
        : decl.declaredWinner === loader.sliceId;
      if (!isAuthorized) {
        unexpectedWinnerDeclarations.push({
          ...decl,
          expectedOwners: rule ? rule.preferredOwners : [loader.sliceId],
        });
      }
    }

    const seenInSlice = new Set();
    for (const id of loaded.ids) {
      if (!manifestIdSet.has(id)) {
        unknownIds.push({ id, sliceId: loader.sliceId });
      }
      if (seenInSlice.has(id)) {
        duplicateCollisions.push({
          id,
          slices: [loader.sliceId, `${loader.sliceId} (intra-slice duplicate)`],
        });
      }
      seenInSlice.add(id);
    }

    for (const id of seenInSlice) {
      let list = declaringSlicesById.get(id);
      if (!list) {
        list = [];
        declaringSlicesById.set(id, list);
      }
      list.push(loader.sliceId);
    }

    sliceReports.push({
      sliceId: loader.sliceId,
      present: true,
      count: loaded.ids.length,
      uniqueCount: seenInSlice.size,
      effectiveUniqueCount: seenInSlice.size,
      overlapsWon: 0,
      overlapsLost: 0,
      sources: loaded.sources,
    });
  }

  // A mounted candidate must still be declared by its original slice(s). Do
  // not allow supplemental catalogs to hide missing original slice ownership.
  for (const [id, owners] of promotedOwners) {
    const actual = declaringSlicesById.get(id) ?? [];
    if (owners.some((owner) => !actual.includes(owner))) {
      throw new Error('Missing original promoted slice ownership for ' + id);
    }
  }

  // A canonical catalog declaration closes inventory coverage only, never runtime WIRED or VERIFIED.
  // Existing slice declarations win, so these supplemental sources assign exactly the otherwise uncovered IDs.
  const supplemental = [
    ['GM25-catalog', 'src/navigation/gm25Catalog.ts', 'GM25_CATALOG'],
    ['WaveC-catalog', 'src/navigation/waveC/registry.ts', 'WAVE_C_REGISTRY'],
  ];
  for (const [sliceId, file, exportName] of supplemental) {
    const full = path.join(resolvedRoot, file);
    if (!fs.existsSync(full)) continue;
    const entries = requireTs(full, import.meta.url)[exportName];
    if (!Array.isArray(entries)) throw new Error('Invalid catalog: '+file);
    const own = new Set();
    const seen = new Set();
    for (const d of entries) {
      const id = d.id;
      if (!manifestIdSet.has(id)) unknownIds.push({id,sliceId});
      if (seen.has(id)) duplicateCollisions.push({id,slices:[sliceId,sliceId+' (intra-slice duplicate)']});
      seen.add(id);
      if (!declaringSlicesById.has(id)) {
        declaringSlicesById.set(id,[sliceId]); own.add(id);
      }
    }
    sliceReports.push({sliceId,present:true,count:own.size,uniqueCount:own.size,effectiveUniqueCount:own.size,overlapsWon:0,overlapsLost:0,sources:[file]});
  }

  const ownerById = new Map();
  const resolvedOverlaps = [];
  const effectiveCountBySlice = new Map();
  const wonCountBySlice = new Map();
  const lostCountBySlice = new Map();

  for (const [id, contenders] of declaringSlicesById.entries()) {
    if (contenders.length === 1) {
      const onlyOwner = contenders[0];
      ownerById.set(id, onlyOwner);
      effectiveCountBySlice.set(onlyOwner, (effectiveCountBySlice.get(onlyOwner) ?? 0) + 1);
      continue;
    }

    const rule = HUB_OVERLAP_WINNER_BY_ID.get(id);
    const winningSlice = rule
      ? rule.preferredOwners.find((candidate) => contenders.includes(candidate))
      : undefined;

    if (winningSlice) {
      const losers = contenders.filter((s) => s !== winningSlice);
      ownerById.set(id, winningSlice);
      effectiveCountBySlice.set(winningSlice, (effectiveCountBySlice.get(winningSlice) ?? 0) + 1);
      wonCountBySlice.set(winningSlice, (wonCountBySlice.get(winningSlice) ?? 0) + 1);
      for (const loser of losers) {
        lostCountBySlice.set(loser, (lostCountBySlice.get(loser) ?? 0) + 1);
      }
      resolvedOverlaps.push({
        id,
        winner: winningSlice,
        group: rule.group,
        contenders,
        losers,
      });
    } else {
      duplicateCollisions.push({
        id,
        slices: contenders,
      });
      // Attribute deterministically to first declaring slice for diagnostic accounting,
      // while marking collision unresolved (ok=false, exitCode=1).
      const firstSlice = contenders[0];
      ownerById.set(id, firstSlice);
      effectiveCountBySlice.set(firstSlice, (effectiveCountBySlice.get(firstSlice) ?? 0) + 1);
    }
  }

  for (const s of sliceReports) {
    if (!s.present) continue;
    s.effectiveUniqueCount = effectiveCountBySlice.get(s.sliceId) ?? 0;
    s.overlapsWon = wonCountBySlice.get(s.sliceId) ?? 0;
    s.overlapsLost = lostCountBySlice.get(s.sliceId) ?? 0;
  }

  const rawUniqueSum = sliceReports.reduce((acc, s) => acc + s.uniqueCount, 0);
  const uncoveredIds = [...manifestIdSet].filter((id) => !ownerById.has(id));
  const hasCollisions = duplicateCollisions.length > 0;
  const hasUnexpectedWinners = unexpectedWinnerDeclarations.length > 0;
  const hasUnknown = unknownIds.length > 0;
  const hasMissingSlices = missingSlices.length > 0;
  const strictFailure =
    strict && (uncoveredIds.length > 0 || hasCollisions || hasUnknown || hasUnexpectedWinners || hasMissingSlices);
  const ok = !hasCollisions && !hasUnknown && !hasUnexpectedWinners && !strictFailure;

  return {
    ok,
    exitCode: ok ? 0 : 1,
    error: null,
    manifestTotal: manifestIdSet.size,
    sliceReports,
    rawUniqueSum,
    coveredUniqueCount: ownerById.size,
    effectiveUniqueCount: ownerById.size,
    uncoveredCount: uncoveredIds.length,
    uncoveredIds,
    resolvedOverlaps,
    resolvedOverlapCount: resolvedOverlaps.length,
    duplicateCollisions,
    unresolvedCollisions: duplicateCollisions,
    unexpectedWinnerDeclarations,
    unknownIds,
    missingSlices,
  };
}

function parseArgs(argv) {
  let rootDir = process.cwd();
  let manifestRelPath = 'src/navigation/manifest.ts';
  let strict = false;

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
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { rootDir, manifestRelPath, strict };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`RECONCILIATION CLI ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const report = reconcileAllSlices(args);

  if (report.error) {
    console.error(`RECONCILIATION FAILED: ${report.error}`);
    process.exit(1);
  }

  console.log(`=== 288-DESTINATION CROSS-SLICE RECONCILIATION (manifest=${report.manifestTotal}) ===`);
  for (const s of report.sliceReports) {
    const state = s.present ? 'PRESENT' : 'MISSING_SLICE_BINDINGS';
    const srcText = s.sources.length > 0 ? s.sources.join(', ') : 'none';
    console.log(
      `  - ${s.sliceId.padEnd(11)} [${state}] raw=${s.count} unique=${s.uniqueCount} effectiveUniqueCount=${s.effectiveUniqueCount} (won=${s.overlapsWon}, lost=${s.overlapsLost}) sources=(${srcText})`
    );
  }
  console.log(`Raw Slice Unique Sum:   ${report.rawUniqueSum}`);
  console.log(`effectiveUniqueCount:   ${report.effectiveUniqueCount} / ${report.manifestTotal}`);
  console.log(`Covered Unique IDs:     ${report.coveredUniqueCount} / ${report.manifestTotal}`);
  console.log(`Uncovered IDs:          ${report.uncoveredCount}`);
  console.log(
    `Resolved Overlaps:      ${report.resolvedOverlapCount} (Hub winner rules: ${HUB_OVERLAP_WINNER_RULES.length}; Base/H.2=4, Base/034_=2, Base/035_=4, 036_=11, 038_=9, Batch14=4)`
  );
  console.log(`Unresolved Collisions:  ${report.duplicateCollisions.length}`);
  console.log(`Unexpected Winners:     ${report.unexpectedWinnerDeclarations.length}`);
  console.log(`Missing From Manifest:  ${report.unknownIds.length}`);
  console.log(
    `Missing Slices:         ${report.missingSlices.length > 0 ? report.missingSlices.join(', ') : 'none'}`
  );

  if (report.resolvedOverlaps.length > 0) {
    console.log('DUPLICATE RESOLUTION WINNERS:');
    for (const res of report.resolvedOverlaps) {
      console.log(
        `  - ${res.id} -> winner=${res.winner} (rule=${res.group}, superseded=${res.losers.join(', ')})`
      );
    }
  }

  if (report.unexpectedWinnerDeclarations.length > 0) {
    console.error('UNEXPECTED 3RD-PARTY WINNER DECLARATIONS:');
    for (const uw of report.unexpectedWinnerDeclarations) {
      console.error(
        `  - ${uw.id} declared winner='${uw.declaredWinner}' (${uw.field}) in ${uw.sliceId} (${uw.source}); expected=${uw.expectedOwners.join('/')}`
      );
    }
  }

  if (report.duplicateCollisions.length > 0) {
    console.error('DUPLICATE COLLISIONS:');
    for (const col of report.duplicateCollisions) {
      console.error(`  - ${col.id} (${col.slices.join(' <-> ')})`);
    }
  }
  if (report.unknownIds.length > 0) {
    console.error('IDS MISSING FROM MANIFEST:');
    for (const unk of report.unknownIds) {
      console.error(`  - ${unk.id} (declared in ${unk.sliceId})`);
    }
  }
  if (report.uncoveredIds.length > 0) {
    console.log(`UNCOVERED MANIFEST IDS (total=${report.uncoveredIds.length}):`);
    for (const id of report.uncoveredIds) {
      console.log(`  - ${id}`);
    }
  }

  if (!report.ok) {
    if (args.strict && report.missingSlices.length > 0) {
      console.error(`STRICT MODE FAILURE: missing slices (${report.missingSlices.join(', ')})`);
    }
    process.exit(report.exitCode);
  }
}
