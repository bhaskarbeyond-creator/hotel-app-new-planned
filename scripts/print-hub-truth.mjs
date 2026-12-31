#!/usr/bin/env node
/**
 * Read-only CLI reporting exact live V4 Hub manifest, lazy-registry, and slice router truth.
 * Uses the existing locked tsx loader for manifest evaluation.
 * Usage: node scripts/print-hub-truth.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifestDestinations, validateVerificationEvidence } from './check-verification-evidence.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SURFACES = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'];

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function splitTopLevelArgs(argsSrc) {
  const args = [];
  let current = '';
  let quote = null;
  let escaped = false;
  let paren = 0;
  let brace = 0;
  let bracket = 0;

  for (let i = 0; i < argsSrc.length; i += 1) {
    const ch = argsSrc[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') paren += 1;
    else if (ch === ')') paren -= 1;
    else if (ch === '{') brace += 1;
    else if (ch === '}') brace -= 1;
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket -= 1;

    if (ch === ',' && paren === 0 && brace === 0 && bracket === 0) {
      args.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) args.push(current.trim());
  return args;
}

function unquote(expr) {
  const m = expr.match(/^(['"`])([\s\S]*)\1$/);
  return m ? m[2] : expr;
}

function hasPassingEvidenceObject(optionsSrc) {
  if (!optionsSrc) return false;
  const hasPass = /status\s*:\s*['"]PASS['"]/.test(optionsSrc);
  const refMatch = optionsSrc.match(/\b(?:ref|testRef|runRef)\s*:\s*(['"])([^'"]+)\1/);
  return hasPass && Boolean(refMatch && refMatch[2].trim().length > 0);
}

function parseUnifiedRegistryIds() {
  const regSrc = readText('src/navigation/v4HubUnifiedRegistry.ts');

  const extractArrayStrings = (exportName) => {
    const re = new RegExp(`export const ${exportName}\\s*=\\s*\\[([\\s\\S]*?)\\]`);
    const m = regSrc.match(re);
    if (!m) return [];
    return [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((hit) => hit[1].trim());
  };

  const excludedSet = new Set(extractArrayStrings('EXCLUDED_INACTIVE_CHUNK_C_IDS'));
  const overlappingSet = new Set(extractArrayStrings('OVERLAPPING_CHUNK_A_038_IDS'));

  const chunks = [
    'remaining038Bindings',
    'v4Finance09aBindings',
    'v4WiredChunkA',
    'v4WiredChunkC',
  ];

  const unifiedIds = new Set();
  for (const chunkName of chunks) {
    const blockRe = new RegExp(`export const ${chunkName}[^=]*=\\s*\\[([\\s\\S]*?)\\n\\];`);
    const blockMatch = regSrc.match(blockRe);
    if (!blockMatch) continue;
    for (const idHit of blockMatch[1].matchAll(/destinationId\s*:\s*['"]([^'"]+)['"]/g)) {
      const id = idHit[1].trim();
      if (!id || excludedSet.has(id)) continue;
      if (overlappingSet.has(id) && chunkName === 'v4WiredChunkA') continue;
      unifiedIds.add(id);
    }
  }
  return unifiedIds;
}

async function parseManifestDestinations() {
  const actual = await loadManifestDestinations(path.join(ROOT, 'src/navigation/manifest.ts'));
  const validation = validateVerificationEvidence(actual);
  if (validation.failures.length > 0) throw new Error(validation.failures.join('; '));
  const seen = new Set();
  return actual.map((dest) => {
    if (!SURFACES.includes(dest.surface) || typeof dest.id !== 'string' || seen.has(dest.id)) {
      throw new Error('Manifest contains a duplicate or invalid destination');
    }
    seen.add(dest.id);
    return { id: dest.id, surface: dest.surface,
      isWired: dest.deliveryStatus === 'WIRED',
      isVerified: dest.verificationStatus === 'VERIFIED',
      isExternalGated: dest.capabilityStatus === 'DEFERRED',
      staticLocal: dest.deliveryStatus === 'STATIC_LOCAL', notAvailable: dest.deliveryStatus === 'NOT_AVAILABLE',
      integrationPending: dest.deliveryStatus === 'INTEGRATION_PENDING' };
  });
}

function inspectRouterStatus() {
  const serverIndexPath = path.join(ROOT, 'server', 'index.ts');
  const serverIndexSrc = fs.existsSync(serverIndexPath) ? fs.readFileSync(serverIndexPath, 'utf8') : '';
  const aliasHelperPresent = fs.existsSync(path.join(ROOT, 'server', 'v4HubWaveXAlias.ts'));

  const sliceDefs = [
    { key: 'financeControlsApi', file: 'server/financeControlsApi.ts', v1Pattern: /\/api\/v1\/finance-controls/, legacyPattern: null },
    { key: 'v4ReportsExportsApi', file: 'server/v4ReportsExportsApi.ts', v1Pattern: /\/api\/v1\/reports-exports\//, legacyPattern: null },
    { key: 'remainingOps038Api', file: 'server/remainingOps038Api.ts', v1Pattern: /\/api\/v1\/ext-038\//, legacyPattern: null },
    { key: 'waveBApi', file: 'server/waveBApi.ts', v1Pattern: /\/api\/v1\/pilot-ops\//, legacyPattern: null },
    { key: 'waveXApi', file: 'server/waveXApi.ts', v1Pattern: /\/api\/v1\/wave-x\//, legacyPattern: /\/api\/wave-x\// },
    { key: 'waveEApi', file: 'server/waveEApi.ts', v1Pattern: /\/api\/v1\/commercial\//, legacyPattern: null },
    { key: 'waveQApi', file: 'server/waveQApi.ts', v1Pattern: /\/api\/v1\/day-one\//, legacyPattern: null },
    { key: 'attendanceCoverageApi', file: 'server/attendanceCoverageApi.ts', v1Pattern: /\/api\/v1\/venues\/coverage/, legacyPattern: null },
    { key: 'safetySosApi', file: 'server/safetySosApi.ts', v1Pattern: /\/api\/v1\/safety\//, legacyPattern: null },
  ];

  const slices = {};
  let mountedV1 = 0;
  let legacyMountedOnly = 0;
  let missingFromServer = 0;

  for (const def of sliceDefs) {
    const filePresent = fs.existsSync(path.join(ROOT, def.file));
    const hasV1 = def.v1Pattern.test(serverIndexSrc);
    const hasLegacy = def.legacyPattern ? def.legacyPattern.test(serverIndexSrc) : false;

    let status = 'UNMOUNTED';
    if (!filePresent) {
      status = 'MISSING_IN_SNAPSHOT';
      missingFromServer += 1;
    } else if (hasV1) {
      status = 'MOUNTED_V1';
      mountedV1 += 1;
    } else if (hasLegacy) {
      status = 'LEGACY_PREFIX_ONLY';
      legacyMountedOnly += 1;
    } else {
      missingFromServer += 1;
    }

    slices[def.key] = {
      filePresent,
      mountedV1: hasV1,
      legacyPrefixMounted: hasLegacy,
      ...(def.key === 'waveXApi' ? { v1AliasHelperPresent: aliasHelperPresent } : {}),
      status,
    };
  }

  return {
    totalSlices: sliceDefs.length,
    mountedV1,
    legacyMountedOnly,
    missingFromServer,
    slices,
  };
}

async function buildTruthSnapshot() {
  const unifiedIds = parseUnifiedRegistryIds();
  const destinations = await parseManifestDestinations();

  const byRole = {};
  for (const surface of SURFACES) {
    byRole[surface] = {
      total: 0,
      wired: 0,
      verified: 0,
      stub: 0,
      externalGated: 0,
      unifiedLazyBound: 0,
      integrationPending: 0,
      staticLocal: 0,
      notAvailable: 0,
    };
  }

  let total = 0;
  let wired = 0;
  let verified = 0;
  let stub = 0;
  let externalGated = 0;
  let unifiedLazyBound = 0;
  let integrationPending = 0;
  let staticLocal = 0; let notAvailable = 0;

  for (const dest of destinations) {
    const roleBucket = byRole[dest.surface];
    total += 1;
    roleBucket.total += 1;

    if (dest.isWired) {
      wired += 1;
      roleBucket.wired += 1;
    } else if (dest.isExternalGated) {
      externalGated += 1;
      roleBucket.externalGated += 1;
    } else {
      stub += 1;
      roleBucket.stub += 1;
    }

    if (dest.staticLocal) { staticLocal++; roleBucket.staticLocal++; }
    if (dest.notAvailable) { notAvailable++; roleBucket.notAvailable++; }
    if (dest.integrationPending) { integrationPending += 1; roleBucket.integrationPending += 1; }

    if (dest.isVerified) {
      verified += 1;
      roleBucket.verified += 1;
    }

    if (unifiedIds.has(dest.id)) {
      unifiedLazyBound += 1;
      roleBucket.unifiedLazyBound += 1;
    }
  }

  return {
    total,
    wired,
    verified,
    stub,
    externalGated,
    unifiedLazyBound,
    integrationPending, staticLocal, notAvailable,
    byRole,
    routerStatus: inspectRouterStatus(),
  };
}

process.stdout.write(`${JSON.stringify(await buildTruthSnapshot(), null, 2)}\n`);
