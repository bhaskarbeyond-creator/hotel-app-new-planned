#!/usr/bin/env node
/**
 * CI & Local Gate Enforcer for Verification Evidence Integrity
 * Zero external dependencies — runs on plain Node.js built-ins.
 *
 * Validates that every destination in src/navigation/manifest.ts follows
 * strict evidence rules:
 *   - EVIDENCE_RE = /^ci:[0-9]+:[1-9][0-9]*:[0-9a-f]{40}:[0-9a-f]{64}:[a-z][a-z0-9.-]*$/
 *   - Every VERIFIED destination must be WIRED + API_READY with evidenceRef
 *     matching EVIDENCE_RE AND evidenceRef.endsWith(':' + dest.id)
 *   - Every non-VERIFIED or NOT_AVAILABLE destination must omit evidenceRef
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

export const EVIDENCE_RE =
  /^ci:[0-9]+:[1-9][0-9]*:[0-9a-f]{40}:[0-9a-f]{64}:[a-z][a-z0-9.-]*$/;

function loadManifestDestinations(manifestRelPath = 'src/navigation/manifest.ts') {
  const fullPath = path.resolve(process.cwd(), manifestRelPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  let js = stripTypeScriptTypes(raw, { mode: 'strip' });

  js = js
    .replace(/^\s*import\s+[\s\S]*?\s+from\s+(['"][^'"]+['"])\s*;?/gm, '')
    .replace(/^\s*export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/gm, 'const $1 = exports.$1 =')
    .replace(/^\s*export\s+function\s+([A-Za-z0-9_$]+)\s*\(/gm, 'const $1 = exports.$1 = function $1(')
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
  });
  vm.runInContext(js, context, { filename: manifestRelPath });

  if (!Array.isArray(exports.NAVIGATION_MANIFEST)) {
    throw new Error(`Expected NAVIGATION_MANIFEST array in ${manifestRelPath}`);
  }
  return exports.NAVIGATION_MANIFEST.flatMap((moduleDef) =>
    Array.isArray(moduleDef?.destinations) ? moduleDef.destinations : []
  );
}

export function validateVerificationEvidence(destinations) {
  const failures = [];
  let verifiedCount = 0;

  for (const dest of destinations) {
    const id = typeof dest?.id === 'string' ? dest.id : '<unknown>';
    const verificationStatus = dest?.verificationStatus;
    const deliveryStatus = dest?.deliveryStatus;
    const capabilityStatus = dest?.capabilityStatus;
    const evidenceRef = dest?.evidenceRef;

    if (verificationStatus === 'VERIFIED') {
      verifiedCount += 1;
      if (deliveryStatus !== 'WIRED') {
        failures.push(
          `[EV-01] VERIFIED destination ${id} must have deliveryStatus === 'WIRED' (found ${String(deliveryStatus)})`
        );
      }
      if (capabilityStatus !== 'API_READY') {
        failures.push(
          `[EV-01] VERIFIED destination ${id} must have capabilityStatus === 'API_READY' (found ${String(capabilityStatus)})`
        );
      }
      if (typeof evidenceRef !== 'string' || !EVIDENCE_RE.test(evidenceRef)) {
        failures.push(
          `[EV-02] VERIFIED destination ${id} has invalid or missing evidenceRef (${String(evidenceRef)}) — must match ${EVIDENCE_RE.source}`
        );
      } else if (!evidenceRef.endsWith(`:${id}`)) {
        failures.push(
          `[EV-03] VERIFIED destination ${id} evidenceRef '${evidenceRef}' must end with ':${id}'`
        );
      }
    } else {
      if (evidenceRef !== undefined) {
        failures.push(
          `[EV-04] Non-VERIFIED destination ${id} (${String(verificationStatus)}) must not define evidenceRef ('${String(evidenceRef)}')`
        );
      }
      if (deliveryStatus === 'NOT_AVAILABLE' && verificationStatus !== 'UNVERIFIED') {
        failures.push(
          `[EV-05] NOT_AVAILABLE destination ${id} must be UNVERIFIED (found ${String(verificationStatus)})`
        );
      }
    }
  }

  return {
    totalDestinations: destinations.length,
    verifiedCount,
    failures,
  };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectEntry) {
  const destinations = loadManifestDestinations('src/navigation/manifest.ts');
  const result = validateVerificationEvidence(destinations);

  if (result.failures.length > 0) {
    console.error(`VERIFICATION EVIDENCE CHECK FAILED (${result.failures.length}):`);
    for (const msg of result.failures) {
      console.error(`  - ${msg}`);
    }
    process.exit(1);
  }

  console.log(
    `VERIFICATION EVIDENCE CHECK PASSED: ${result.totalDestinations} destinations checked, ${result.verifiedCount} VERIFIED with strict CI evidenceRef parity.`
  );
}
