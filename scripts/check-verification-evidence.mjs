#!/usr/bin/env node
/**
 * CI & Local Gate Enforcer for Verification Evidence Integrity
 * Uses existing locked tsx loader to evaluate the actual manifest.
 *
 * Validates that every destination in src/navigation/manifest.ts follows
 * strict evidence rules:
 *   - EVIDENCE_RE = /^ci:[1-9][0-9]*:[1-9][0-9]*:[0-9a-f]{40}:[0-9a-f]{64}:[a-z0-9]+(?:[.-][a-z0-9]+)*$/
 *   - Every VERIFIED destination must be WIRED + API_READY with evidenceRef
 *     matching EVIDENCE_RE AND evidenceRef.endsWith(':' + dest.id)
 *   - Every non-VERIFIED or NOT_AVAILABLE destination must omit evidenceRef
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tsImport } from 'tsx/esm/api';

export const EVIDENCE_RE =
  /^ci:[1-9][0-9]*:[1-9][0-9]*:[0-9a-f]{40}:[0-9a-f]{64}:[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

export async function loadManifestDestinations(manifestRelPath = 'src/navigation/manifest.ts') {
  const fullPath = path.resolve(process.cwd(), manifestRelPath);
  const { NAVIGATION_MANIFEST } = await tsImport(pathToFileURL(fullPath).href, import.meta.url);
  if (!Array.isArray(NAVIGATION_MANIFEST)) {
    throw new Error(`Expected NAVIGATION_MANIFEST array in ${manifestRelPath}`);
  }
  return NAVIGATION_MANIFEST.flatMap((moduleDef) =>
    Array.isArray(moduleDef?.destinations) ? moduleDef.destinations : []
  );
}

export function validateVerificationEvidence(destinations) {
  const failures = [];
  let verifiedCount = 0;
  const ids = new Set();

  for (const dest of destinations) {
    const id = typeof dest?.id === 'string' ? dest.id : '<unknown>';
    const verificationStatus = dest?.verificationStatus;
    const deliveryStatus = dest?.deliveryStatus;
    const capabilityStatus = dest?.capabilityStatus;
    const evidenceRef = dest?.evidenceRef;
    if (id === '<unknown>' || ids.has(id)) failures.push(`[EV-07] Invalid or duplicate destination ID: ${id}`);
    ids.add(id);
    if (!['API_READY', 'PLANNED_BACKEND', 'DEFERRED'].includes(capabilityStatus) ||
        !['WIRED', 'INTEGRATION_PENDING', 'NOT_AVAILABLE', 'STATIC_LOCAL'].includes(deliveryStatus) ||
        !['VERIFIED', 'UNVERIFIED'].includes(verificationStatus)) {
      failures.push(`[EV-08] Invalid status union for ${id}`);
    }
    if (deliveryStatus === 'WIRED' && capabilityStatus !== 'API_READY') {
      failures.push(`[EV-09] WIRED destination ${id} must be API_READY`);
    }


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
      const evidence = dest?.evidence;
      const refParts = typeof evidenceRef === 'string' ? evidenceRef.split(':') : [];
      if (!evidence || evidence.status !== 'PASS' || evidence.ref !== evidenceRef ||
          evidence.commitSha !== refParts[3] ||
          typeof evidence.verifiedAt !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(evidence.verifiedAt) ||
          !Number.isFinite(Date.parse(evidence.verifiedAt)) ||
          new Date(evidence.verifiedAt).toISOString().slice(0,19) !== evidence.verifiedAt.slice(0,19)) {
        failures.push(`[EV-06] VERIFIED destination ${id} must contain matching structured PASS evidence, full commit SHA and UTC timestamp`);
      }
    } else {
      if (dest?.evidence !== undefined) failures.push(`[EV-04] Non-VERIFIED destination ${id} must omit evidence`);
      if (evidenceRef !== undefined) {
        failures.push(
          `[EV-04] Non-VERIFIED destination ${id} (${String(verificationStatus)}) must not define evidenceRef ('${String(evidenceRef)}')`
        );
      }
      if ((deliveryStatus === 'NOT_AVAILABLE' || deliveryStatus === 'STATIC_LOCAL') && verificationStatus !== 'UNVERIFIED') {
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
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const destinations = await loadManifestDestinations('src/navigation/manifest.ts');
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
