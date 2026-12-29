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
 *   - 1 when `--strict` is passed and uncovered > 0 OR unresolved collisions > 0 OR missing_from_manifest > 0
 *   - 0 when present slices reconcile cleanly with 0 unresolved collisions and 0 missing manifest entries
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const DEST_ID_RE = /^[a-z]+\.[a-z0-9-]+\.[a-z0-9-]+$/;

/**
 * Canonical Hub Wiring overlap winner table:
 *   - Base/H.2 win 4 overlaps
 *   - 036_ wins 11 reporting overlaps (across the 14-item V4_REPORTS_CATALOG)
 *   - 038_ wins 9 overlaps
 */
export const HUB_OVERLAP_WINNER_RULES = Object.freeze([
  // Base / H.2 (4 overlaps)
  { id: 'buyer.leads.preferred', preferredOwners: ['Base', 'H.2'], group: 'Base/H.2' },
  { id: 'buyer.leads.feedback', preferredOwners: ['Base', 'H.2'], group: 'Base/H.2' },
  { id: 'buyer.agencies.directory', preferredOwners: ['Base', 'H.2'], group: 'Base/H.2' },
  { id: 'agency.standby.pool', preferredOwners: ['Base', 'H.2'], group: 'Base/H.2' },

  // 036_ Reports & Exports (11 reporting overlaps across the 14 catalog IDs)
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
  { id: 'buyer.agencies.scorecards', preferredOwners: ['036_'], group: '036_' },
  { id: 'agency.reliability.metrics', preferredOwners: ['036_'], group: '036_' },
  { id: 'agency.reliability.variance', preferredOwners: ['036_'], group: '036_' },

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
]);

const HUB_OVERLAP_WINNER_BY_ID = new Map(
  HUB_OVERLAP_WINNER_RULES.map((rule) => [rule.id, rule])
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

function collectIdsFromUnknownExports(exportsObj) {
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

    if (typeof val.id === 'string' && DEST_ID_RE.test(val.id)) {
      ids.push(val.id);
    }
    if (typeof val.reportKey === 'string' && DEST_ID_RE.test(val.reportKey)) {
      ids.push(val.reportKey);
    }
    if (val.destination && typeof val.destination === 'object') {
      visit(val.destination);
    }

    for (const child of Object.values(val)) {
      if (Array.isArray(child) || (child && typeof child === 'object')) {
        visit(child);
      }
    }
  }

  for (const [key, val] of Object.entries(exportsObj)) {
    if (key.endsWith('BY_ID') || key.endsWith('MAP')) continue;
    visit(val);
  }
  return ids;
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
      unknownIds: [],
      missingSlices: [],
    };
  }

  let manifestExports;
  try {
    manifestExports = evalTsExports(manifestPath);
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

  // Define expected slice loaders cleanly across Base + H.2 + 034_ + 035_ + 036_ + 037_batch1/2/3 + 038_
  const sliceLoaders = [
    {
      sliceId: 'Base',
      load: () => {
        const wiredIds = allDestinations
          .filter((d) => d.deliveryStatus === 'WIRED')
          .map((d) => d.id);
        return {
          present: true,
          sources: [manifestRelPath],
          ids: wiredIds,
        };
      },
    },
    {
      sliceId: 'H.2',
      load: () => {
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
        if (files.length === 0) return { present: false, sources: [], ids: [] };
        const ids = files.flatMap((f) => collectIdsFromUnknownExports(evalTsExports(f)));
        return {
          present: true,
          sources: files.map((f) => path.relative(resolvedRoot, f)),
          ids,
        };
      },
    },
    {
      sliceId: '034_',
      load: () => {
        const navFiles = findMatchingNavFiles(
          resolvedRoot,
          (n) =>
            !/(038|dpdp)/i.test(n) &&
            /(034|payout|gov(?:ernance)?034|v4Governance|governanceBindings)/i.test(n),
          claimedNavFiles
        );
        const navIds = navFiles.flatMap((f) => collectIdsFromUnknownExports(evalTsExports(f)));
        const seenIds = new Set(navIds);
        const sources = navFiles.map((f) => path.relative(resolvedRoot, f));
        const ids = [...navIds];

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

        if (sources.length === 0) return { present: false, sources: [], ids: [] };
        return {
          present: true,
          sources,
          ids,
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
        if (files.length === 0) return { present: false, sources: [], ids: [] };
        const ids = files.flatMap((f) => collectIdsFromUnknownExports(evalTsExports(f)));
        return {
          present: true,
          sources: files.map((f) => path.relative(resolvedRoot, f)),
          ids,
        };
      },
    },
    {
      sliceId: '036_',
      load: () => {
        const sources = [];
        const ids = [];

        const publicCopyPath = path.join(resolvedRoot, 'src', 'i18n', 'v4PublicCopy.ts');
        if (fs.existsSync(publicCopyPath)) {
          sources.push('src/i18n/v4PublicCopy.ts');
          const pubExports = evalTsExports(publicCopyPath);
          if (Array.isArray(pubExports.V4_PUBLIC_DESTINATIONS)) {
            for (const item of pubExports.V4_PUBLIC_DESTINATIONS) {
              if (typeof item?.id === 'string') ids.push(item.id);
            }
          }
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
        for (const f of extraNavFiles) {
          sources.push(path.relative(resolvedRoot, f));
          ids.push(...collectIdsFromUnknownExports(evalTsExports(f)));
        }

        return {
          present: sources.length > 0,
          sources,
          ids,
        };
      },
    },
    {
      sliceId: '037_batch1',
      load: () => {
        const files = findMatchingNavFiles(resolvedRoot, (n) => /batch1/i.test(n), claimedNavFiles);
        if (files.length === 0) return { present: false, sources: [], ids: [] };
        const ids = files.flatMap((f) => collectIdsFromUnknownExports(evalTsExports(f)));
        return {
          present: true,
          sources: files.map((f) => path.relative(resolvedRoot, f)),
          ids,
        };
      },
    },
    {
      sliceId: '037_batch2',
      load: () => {
        const files = findMatchingNavFiles(resolvedRoot, (n) => /batch2/i.test(n), claimedNavFiles);
        if (files.length === 0) return { present: false, sources: [], ids: [] };
        const ids = files.flatMap((f) => collectIdsFromUnknownExports(evalTsExports(f)));
        return {
          present: true,
          sources: files.map((f) => path.relative(resolvedRoot, f)),
          ids,
        };
      },
    },
    {
      sliceId: '037_batch3',
      load: () => {
        const batch3Path = path.join(resolvedRoot, 'src', 'navigation', 'v4FinalBatch3.ts');
        if (!fs.existsSync(batch3Path)) return { present: false, sources: [], ids: [] };
        claimedNavFiles.add('v4FinalBatch3.ts');
        const mod = evalTsExports(batch3Path);
        const ids = Array.isArray(mod.V4_FINAL_BATCH3_DESTINATION_IDS)
          ? mod.V4_FINAL_BATCH3_DESTINATION_IDS.filter((x) => typeof x === 'string')
          : collectIdsFromUnknownExports(mod);
        return {
          present: true,
          sources: ['src/navigation/v4FinalBatch3.ts'],
          ids,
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
        if (files.length === 0) return { present: false, sources: [], ids: [] };
        const ids = files.flatMap((f) => collectIdsFromUnknownExports(evalTsExports(f)));
        return {
          present: true,
          sources: files.map((f) => path.relative(resolvedRoot, f)),
          ids,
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
  const hasUnknown = unknownIds.length > 0;
  const strictFailure = strict && (uncoveredIds.length > 0 || hasCollisions || hasUnknown);
  const ok = !hasCollisions && !hasUnknown && !strictFailure;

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
    `Resolved Overlaps:      ${report.resolvedOverlapCount} (Hub winner rules: Base/H.2=4, 036_=11 reporting overlaps [14 catalog rules], 038_=9)`
  );
  console.log(`Unresolved Collisions:  ${report.duplicateCollisions.length}`);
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
    console.log('UNCOVERED MANIFEST IDS (first 25 shown; total=' + report.uncoveredIds.length + '):');
    for (const id of report.uncoveredIds.slice(0, 25)) {
      console.log(`  - ${id}`);
    }
    if (report.uncoveredIds.length > 25) {
      console.log(`  ... (+${report.uncoveredIds.length - 25} more uncovered IDs)`);
    }
  }

  if (!report.ok) {
    process.exit(report.exitCode);
  }
}
