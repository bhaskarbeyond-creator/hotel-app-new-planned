/**
 * AtithiOps V4 — Zero-Dependency Manifest Promotion Dry-Run Gate
 *
 * Security & Release Governance Invariants:
 *   1. Zero external dependencies (Node built-ins `node:crypto`, `node:fs`,
 *      `node:module`, `node:path`, `node:vm` only).
 *   2. Reads `src/navigation/manifest.ts` (or a caller-supplied destination list)
 *      in read-only dry-run mode — never mutates files on disk.
 *   3. Strictly verifies all 43 `NOT_AVAILABLE` entries have verified local PG16
 *      table bindings (`rlsVerified: true`) and ZERO fake `WIRED` or `VERIFIED`
 *      promotions in source metadata or target transitions.
 *   4. Fail-Closed Promotion Gate: emits a deterministic JSON diff preview for
 *      `NOT_AVAILABLE -> INTEGRATION_PENDING` (keeping `UNVERIFIED`) ONLY when:
 *        - `remoteCi3of3 === true`
 *        - `staticP0 === 0`
 *        - `staticP1 === 0`
 *        - `pg16Suites54 === true`
 *        - all 43 `NOT_AVAILABLE` entries have verified local PG16 bindings
 *        - zero fake `WIRED` / `VERIFIED` promotions detected
 *      Otherwise forces `verdict: 'HOLD'` with empty `transitions: []`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

export const PROMOTION_DRYRUN_SCHEMA_VERSION = '1' as const;
export const PROMOTION_DRYRUN_DOMAIN_TAG = 'ATITHIOPS_V4_MANIFEST_PROMO_DRYRUN_V1' as const;
export const TARGET_NOT_AVAILABLE_COHORT = 43 as const; // 46 before Batch 12; 43 after its three promotions

export type AppSurface = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER' | 'PUBLIC';
export type CapabilityStatus = 'API_READY' | 'PLANNED_BACKEND' | 'DEFERRED';
// Mirrors src/navigation/types.ts DeliveryStatus. STATIC_LOCAL is preserved: never promoted or transitioned.
export type DeliveryStatus = 'WIRED' | 'INTEGRATION_PENDING' | 'NOT_AVAILABLE' | 'STATIC_LOCAL';
export type VerificationStatus = 'VERIFIED' | 'UNVERIFIED';
export type PromotionVerdict = 'READY_TO_PROMOTE' | 'HOLD';

export interface ManifestEntryInput {
  readonly id: string;
  readonly surface: AppSurface;
  readonly moduleId: string;
  readonly label: string;
  readonly capabilityStatus: CapabilityStatus;
  readonly deliveryStatus: DeliveryStatus;
  readonly verificationStatus: VerificationStatus;
  readonly legacyTabId?: string;
  readonly evidenceRef?: string;
}

export interface Pg16BindingRecord {
  readonly destinationId: string;
  readonly tables: readonly string[];
  readonly migrationId?: string;
  readonly rlsVerified: boolean;
  readonly runtimeTargetStatus?: string;
}

/**
 * One row of a live PostgreSQL catalog snapshot (pg_class + pg_namespace).
 * `qualifiedName` is `schema.table`. `forceRls` mirrors relforcerowsecurity.
 */
export interface LiveCatalogTable {
  readonly qualifiedName: string;
  readonly forceRls: boolean;
}

export interface PromotionGateSignals {
  readonly remoteCi3of3: boolean;
  readonly staticP0: number;
  readonly staticP1: number;
  readonly pg16Suites54: boolean;
}

export interface PromotionDryRunInput {
  readonly workspaceRoot?: string;
  readonly manifestRelPath?: string;
  readonly entries?: readonly ManifestEntryInput[];
  readonly pg16Bindings: readonly Pg16BindingRecord[] | Readonly<Record<string, Pg16BindingRecord>>;
  /**
   * Live catalog snapshot. REQUIRED for any binding with `rlsVerified: true`: an attestation is
   * accepted only when every bound table is present here with `forceRls: true`. Omitted -> every
   * attestation fails closed (UNVERIFIED_PG16_RLS_BINDING).
   */
  readonly liveCatalog?: readonly LiveCatalogTable[];
  readonly gates: PromotionGateSignals;
  readonly targetDeliveryStatus?: string;
  readonly targetVerificationStatus?: string;
  readonly expectedNotAvailableCount?: number;
  readonly generatedAtIso?: string;
}

export interface PromotionBlocker {
  readonly code:
    | 'INVALID_GATE_SIGNAL'
    | 'REMOTE_CI_NOT_GREEN'
    | 'STATIC_P0_BLOCKER'
    | 'STATIC_P1_BLOCKER'
    | 'PG16_SUITES_NOT_GREEN'
    | 'INVALID_MANIFEST_ENTRY'
    | 'DUPLICATE_DESTINATION_ID'
    | 'FAKE_WIRED_PROMOTION'
    | 'FAKE_VERIFIED_PROMOTION'
    | 'INVALID_TARGET_COHORT_SIZE'
    | 'NOT_AVAILABLE_COUNT_MISMATCH'
    | 'MISSING_PG16_BINDING'
    | 'INVALID_PG16_BINDING'
    | 'UNVERIFIED_PG16_RLS_BINDING'
    | 'MISSING_LIVE_TABLE'
    | 'NON_FORCED_RLS_TABLE'
    | 'FAKE_PROMOTION_TARGET';
  readonly target: string;
  readonly message: string;
}

export interface PromotionDiffTransition {
  readonly id: string;
  readonly surface: AppSurface;
  readonly moduleId: string;
  readonly fromDeliveryStatus: 'NOT_AVAILABLE';
  readonly toDeliveryStatus: 'INTEGRATION_PENDING';
  readonly verificationStatus: 'UNVERIFIED';
  readonly pg16Tables: readonly string[];
  readonly migrationId: string | null;
  readonly rlsVerified: true;
}

export interface PromotionDryRunReport {
  readonly schemaVersion: typeof PROMOTION_DRYRUN_SCHEMA_VERSION;
  readonly domainTag: typeof PROMOTION_DRYRUN_DOMAIN_TAG;
  readonly generatedAtIso: string;
  readonly source: 'DISK_MANIFEST' | 'PROVIDED_ENTRIES';
  readonly verdict: PromotionVerdict;
  readonly eligible: boolean;
  readonly gates: PromotionGateSignals;
  readonly counts: {
    readonly totalEntries: number;
    readonly wiredCount: number;
    readonly integrationPendingCount: number;
    readonly notAvailableCount: number;
    readonly expectedNotAvailableCohort: number;
    readonly boundNotAvailableCount: number;
    readonly rlsVerifiedBindingCount: number;
  };
  readonly blockers: readonly PromotionBlocker[];
  readonly diffPreview: {
    readonly status: PromotionVerdict;
    readonly totalTransitions: number;
    readonly suppressedCount: number;
    readonly summaryBySurface: Readonly<Record<AppSurface, number>>;
    readonly transitions: readonly PromotionDiffTransition[];
    readonly diffDigestSha256: string | null;
  };
  readonly reportDigestSha256: string;
}

const VALID_SURFACES = new Set<AppSurface>(['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC']);
// STATIC_LOCAL is a preserved manifest status (local static content). It is valid, but it is never promoted,
// never counted in the NOT_AVAILABLE cohort, and never emitted as a transition.
const VALID_DELIVERY = new Set<DeliveryStatus>(['WIRED', 'INTEGRATION_PENDING', 'NOT_AVAILABLE', 'STATIC_LOCAL']);
const VALID_VERIFICATION = new Set<VerificationStatus>(['VERIFIED', 'UNVERIFIED']);
// PG16 table: unqualified `table` or schema-qualified `schema.table`. Each part is lowercase, starts with a letter,
// uses only [a-z0-9_], and is at most 63 chars (PostgreSQL NAMEDATALEN). No whitespace, quoting, uppercase, or extra dots.
const PG_IDENT_RE = /^[a-z][a-z0-9_]{0,62}(\.[a-z][a-z0-9_]{0,62})?$/;
const SAFE_ID_RE = /^[a-z0-9._-]{3,120}$/;
// Repo-relative migration path only: db/migrations/NNN[a-z]?_name.sql (lowercase name, no traversal, no other dirs).
const SAFE_MIGRATION_RE = /^db\/migrations\/[0-9]{3}[a-z]?_[a-z0-9_]{1,80}\.sql$/;
const CONTROL_CHARS_RE = /[\r\n\0\x00-\x1f\x7f]/;

export class ManifestPromotionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ManifestPromotionError';
    this.code = code;
  }
}

function canonicalSort(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalSort(item));
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      out[key] = canonicalSort(val);
    }
  }
  return out;
}

function sha256Canonical(domainTag: string, payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalSort(payload));
  return crypto
    .createHash('sha256')
    .update(domainTag, 'utf8')
    .update('\0', 'utf8')
    .update(canonicalJson, 'utf8')
    .digest('hex');
}

function resolveSafeWorkspaceFile(workspaceRoot: string, relPath: string): string {
  if (CONTROL_CHARS_RE.test(workspaceRoot) || CONTROL_CHARS_RE.test(relPath)) {
    throw new ManifestPromotionError('INVALID_PATH', 'Path contains forbidden control characters.');
  }
  const rootAbs = path.resolve(workspaceRoot);
  const targetAbs = path.resolve(rootAbs, relPath);
  const relative = path.relative(rootAbs, targetAbs);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new ManifestPromotionError('PATH_TRAVERSAL', `Path escapes workspace root: ${relPath}`);
  }
  if (!fs.existsSync(targetAbs) || !fs.statSync(targetAbs).isFile()) {
    throw new ManifestPromotionError('FILE_NOT_FOUND', `Required file not found: ${relPath}`);
  }
  return targetAbs;
}

// Relative named VALUE imports (e.g. `import { resolveGm25Entry } from './x'`) are resolved inside the workspace
// root only, then evaluated in the same read-only vm sandbox and bound into the importing module. Type-only imports
// are skipped. Every candidate is re-checked against the workspace root, so traversal still throws PATH_TRAVERSAL.
// Unresolvable relative imports or missing exports throw (reported, never hidden). Mirrors
// scripts/check-not-available-promotion-ready.mjs evalTsExports, with the workspace confinement added.
const RELATIVE_NAMED_IMPORT_RE = /^\s*import\s+(type\s+)?\{([^}]*)\}\s+from\s+['"](\.[^'"]+)['"]\s*;?/gm;

function resolveSandboxImport(rootAbs: string, fromRelPath: string, spec: string): string {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRelPath), spec));
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  for (const candidate of candidates) {
    if (CONTROL_CHARS_RE.test(candidate)) {
      throw new ManifestPromotionError('INVALID_PATH', `Invalid characters in import: ${spec}`);
    }
    const targetAbs = path.resolve(rootAbs, candidate);
    const rel = path.relative(rootAbs, targetAbs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new ManifestPromotionError('PATH_TRAVERSAL', `Import escapes workspace root: ${spec}`);
    }
    if (fs.existsSync(targetAbs) && fs.statSync(targetAbs).isFile()) return candidate;
  }
  throw new ManifestPromotionError('UNRESOLVED_IMPORT', `Unresolvable relative import ${spec} from ${fromRelPath}`);
}

function evalTypeScriptModuleInSandbox(
  workspaceRoot: string,
  relPath: string,
  sourceText: string,
  cache: Map<string, Record<string, unknown>> = new Map(),
): Record<string, unknown> {
  const rootAbs = path.resolve(workspaceRoot);
  const cacheKey = path.posix.normalize(relPath);
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const stripped = stripTypeScriptTypes(sourceText, { mode: 'strip' });
  const bindings: Record<string, unknown> = {};
  RELATIVE_NAMED_IMPORT_RE.lastIndex = 0;
  let im: RegExpExecArray | null;
  while ((im = RELATIVE_NAMED_IMPORT_RE.exec(stripped)) !== null) {
    if (im[1]) continue; // `import type { ... }` carries no runtime value
    const targetRel = resolveSandboxImport(rootAbs, relPath, im[3]);
    const modExports = evalTypeScriptModuleInSandbox(
      rootAbs,
      targetRel,
      fs.readFileSync(path.resolve(rootAbs, targetRel), 'utf8'),
      cache,
    );
    for (const raw of im[2].split(',')) {
      const part = raw.trim();
      if (!part || /^type\s/.test(part)) continue;
      const [importedName, localName = importedName] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (!(importedName in modExports)) {
        throw new ManifestPromotionError('MISSING_EXPORT', `Missing export ${importedName} in ${im[3]} (imported by ${relPath})`);
      }
      bindings[localName] = modExports[importedName];
    }
  }

  const transformed = stripped
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;?/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?/gm, '')
    .replace(/^\s*export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/gm, 'const $1 = exports.$1 =')
    .replace(/^\s*export\s+function\s+([A-Za-z0-9_$]+)\s*\(/gm, 'const $1 = exports.$1 = function $1(')
    .replace(/^\s*export\s+\{[^}]*\}\s*;?/gm, '');

  const exportsObj: Record<string, unknown> = {};
  cache.set(cacheKey, exportsObj); // set before evaluation so cycles terminate (same as the reference script)
  const context = vm.createContext({
    ...bindings,
    exports: exportsObj,
    Object,
    Array,
    String,
    Boolean,
    Number,
    Map,
    Set,
    Error,
  });
  vm.runInContext(transformed, context, { filename: relPath, timeout: 1500 });
  return exportsObj;
}

/**
 * Reads `src/navigation/manifest.ts` from disk in strict read-only sandbox mode
 * and returns a flat deterministic list of manifest destination entries.
 */
export function loadManifestDestinationsFromFile(
  workspaceRoot = process.cwd(),
  manifestRelPath = 'src/navigation/manifest.ts',
): readonly ManifestEntryInput[] {
  const fullPath = resolveSafeWorkspaceFile(workspaceRoot, manifestRelPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const mod = evalTypeScriptModuleInSandbox(workspaceRoot, manifestRelPath, raw);
  const modules = mod.NAVIGATION_MANIFEST;
  if (!Array.isArray(modules)) {
    throw new ManifestPromotionError(
      'INVALID_MANIFEST_MODULE',
      'NAVIGATION_MANIFEST array export missing from manifest file.',
    );
  }
  const flat: ManifestEntryInput[] = [];
  for (const group of modules) {
    if (!group || typeof group !== 'object' || !Array.isArray((group as { destinations?: unknown }).destinations)) {
      continue;
    }
    for (const dest of (group as { destinations: ManifestEntryInput[] }).destinations) {
      flat.push(dest);
    }
  }
  return flat;
}

/**
 * Reads `engineering/blueprints/pendingBlueprints.ts` reuseTables metadata in
 * read-only mode to build candidate PG16 binding records (caller supplies rlsVerified state).
 */
export function buildPg16BindingsFromBlueprints(
  workspaceRoot = process.cwd(),
  blueprintsRelPath = 'engineering/blueprints/pendingBlueprints.ts',
  // Fail closed: FORCE RLS is NOT attested unless the caller supplies evidence (default false -> HOLD).
  rlsVerified = false,
): Readonly<Record<string, Pg16BindingRecord>> {
  const fullPath = resolveSafeWorkspaceFile(workspaceRoot, blueprintsRelPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const mod = evalTypeScriptModuleInSandbox(workspaceRoot, blueprintsRelPath, raw);
  const blueprints = mod.PENDING_BLUEPRINTS as Record<
    string,
    { whatToBuild?: { reuseTables?: readonly string[]; additiveMigration?: string } }
  >;
  if (!blueprints || typeof blueprints !== 'object') {
    throw new ManifestPromotionError(
      'INVALID_BLUEPRINTS_MODULE',
      'PENDING_BLUEPRINTS object export missing from blueprints file.',
    );
  }
  const out: Record<string, Pg16BindingRecord> = {};
  for (const id of Object.keys(blueprints).sort()) {
    const bp = blueprints[id];
    const tables = Array.isArray(bp?.whatToBuild?.reuseTables)
      ? bp.whatToBuild.reuseTables.map((t) => String(t).trim()).filter(Boolean)
      : [];
    out[id] = {
      destinationId: id,
      tables,
      ...(bp?.whatToBuild?.additiveMigration ? { migrationId: String(bp.whatToBuild.additiveMigration) } : {}),
      rlsVerified,
    };
  }
  return out;
}

export const PG16_EVIDENCE_REL_PATH = 'engineering/blueprints/pg16-not-available-binding-evidence.json';

/**
 * Builds a catalog snapshot from the committed PG16 evidence file (generated from a live
 * pg_class query by engineering/blueprints/regen-pg16-evidence.ts). Returns [] if absent.
 */
export function loadLiveCatalogFromEvidence(
  workspaceRoot = process.cwd(),
  relPath = PG16_EVIDENCE_REL_PATH,
): LiveCatalogTable[] {
  let raw: string;
  try {
    raw = fs.readFileSync(resolveSafeWorkspaceFile(workspaceRoot, relPath), 'utf8');
  } catch {
    return [];
  }
  const doc = JSON.parse(raw) as { destinations?: Array<{ tables?: Array<{ table: string; liveExists: boolean; liveForcedRls: boolean }> }> };
  const seen = new Map<string, LiveCatalogTable>();
  for (const d of doc.destinations ?? []) {
    for (const t of d.tables ?? []) {
      if (!t.liveExists) continue;
      const prev = seen.get(t.table);
      const forceRls = t.liveForcedRls === true || prev?.forceRls === true;
      seen.set(t.table, { qualifiedName: t.table, forceRls });
    }
  }
  return [...seen.values()].sort((a, b) => a.qualifiedName.localeCompare(b.qualifiedName));
}

function migrationFileExists(workspaceRoot: string, migrationRelPath: string): boolean {
  try {
    const abs = resolveSafeWorkspaceFile(workspaceRoot, migrationRelPath);
    return fs.existsSync(abs) && fs.statSync(abs).isFile();
  } catch {
    return false;
  }
}

function normalizeBindingMap(
  input: readonly Pg16BindingRecord[] | Readonly<Record<string, Pg16BindingRecord>>,
): {
  bindingsById: Map<string, Pg16BindingRecord>;
  duplicateBindingIds: string[];
} {
  const bindingsById = new Map<string, Pg16BindingRecord>();
  const duplicateBindingIds: string[] = [];

  if (Array.isArray(input)) {
    for (const rec of input) {
      if (!rec || typeof rec.destinationId !== 'string') continue;
      if (bindingsById.has(rec.destinationId)) {
        duplicateBindingIds.push(rec.destinationId);
      } else {
        bindingsById.set(rec.destinationId, rec);
      }
    }
  } else if (input && typeof input === 'object') {
    for (const [key, rec] of Object.entries(input)) {
      if (!rec || typeof rec !== 'object') continue;
      const effectiveId = typeof rec.destinationId === 'string' && rec.destinationId ? rec.destinationId : key;
      bindingsById.set(effectiveId, { ...rec, destinationId: effectiveId });
    }
  }
  return { bindingsById, duplicateBindingIds };
}

function emptySurfaceCounts(): Record<AppSurface, number> {
  return {
    ADMIN: 0,
    BUYER: 0,
    AGENCY: 0,
    WORKER: 0,
    PUBLIC: 0,
  };
}

/**
 * Evaluates all release/security gates, 43-entry cohort invariant, PG16 binding
 * coverage, and zero-fake-promotion invariants. Emits a deterministic JSON diff
 * preview ONLY when every gate passes; otherwise returns fail-closed `HOLD`.
 */
export function runManifestPromotionDryRun(input: PromotionDryRunInput): PromotionDryRunReport {
  const blockers: PromotionBlocker[] = [];

  const usingProvidedEntries = Array.isArray(input.entries);
  const rawEntries = usingProvidedEntries
    ? input.entries!
    : loadManifestDestinationsFromFile(input.workspaceRoot ?? process.cwd(), input.manifestRelPath);

  const generatedAtIso = input.generatedAtIso ?? new Date().toISOString();
  if (CONTROL_CHARS_RE.test(generatedAtIso) || !Number.isFinite(Date.parse(generatedAtIso))) {
    blockers.push({
      code: 'INVALID_GATE_SIGNAL',
      target: 'generatedAtIso',
      message: 'generatedAtIso must be a valid ISO-8601 timestamp.',
    });
  }

  // 1. Validate caller did not request a fake WIRED or VERIFIED target state
  if (input.targetDeliveryStatus !== undefined && input.targetDeliveryStatus !== 'INTEGRATION_PENDING') {
    blockers.push({
      code: 'FAKE_WIRED_PROMOTION',
      target: 'targetDeliveryStatus',
      message: `Promotion target must be strictly 'INTEGRATION_PENDING' (received '${input.targetDeliveryStatus}').`,
    });
  }
  if (input.targetVerificationStatus !== undefined && input.targetVerificationStatus !== 'UNVERIFIED') {
    blockers.push({
      code: 'FAKE_VERIFIED_PROMOTION',
      target: 'targetVerificationStatus',
      message: `Dry-run promotion must keep verificationStatus 'UNVERIFIED' (received '${input.targetVerificationStatus}').`,
    });
  }

  // 2. Validate mandatory CI, static security, and PG16 suite gates
  const gates = input.gates;
  if (!gates || typeof gates !== 'object') {
    blockers.push({
      code: 'INVALID_GATE_SIGNAL',
      target: 'gates',
      message: 'Gate signal payload is missing or malformed.',
    });
  } else {
    if (gates.remoteCi3of3 !== true) {
      blockers.push({
        code: 'REMOTE_CI_NOT_GREEN',
        target: 'gates.remoteCi3of3',
        message: 'Remote GitHub Actions 3/3 (verify, postgres16, e2e) must be strictly true.',
      });
    }
    if (!Number.isSafeInteger(gates.staticP0) || gates.staticP0 < 0) {
      blockers.push({
        code: 'INVALID_GATE_SIGNAL',
        target: 'gates.staticP0',
        message: 'gates.staticP0 must be a non-negative integer.',
      });
    } else if (gates.staticP0 !== 0) {
      blockers.push({
        code: 'STATIC_P0_BLOCKER',
        target: 'gates.staticP0',
        message: `Static security P0 findings must be 0 (found ${gates.staticP0}).`,
      });
    }
    if (!Number.isSafeInteger(gates.staticP1) || gates.staticP1 < 0) {
      blockers.push({
        code: 'INVALID_GATE_SIGNAL',
        target: 'gates.staticP1',
        message: 'gates.staticP1 must be a non-negative integer.',
      });
    } else if (gates.staticP1 !== 0) {
      blockers.push({
        code: 'STATIC_P1_BLOCKER',
        target: 'gates.staticP1',
        message: `Static security P1 findings must be 0 (found ${gates.staticP1}).`,
      });
    }
    if (gates.pg16Suites54 !== true) {
      blockers.push({
        code: 'PG16_SUITES_NOT_GREEN',
        target: 'gates.pg16Suites54',
        message: 'Local/CI PG16 54-suite run (pg16Suites54) must be strictly true.',
      });
    }
  }

  // 3. Validate cohort count expectation stays locked at 43
  const expectedCohort = input.expectedNotAvailableCount ?? TARGET_NOT_AVAILABLE_COHORT;
  if (!Number.isSafeInteger(expectedCohort) || expectedCohort !== TARGET_NOT_AVAILABLE_COHORT) {
    blockers.push({
      code: 'INVALID_TARGET_COHORT_SIZE',
      target: 'expectedNotAvailableCount',
      message: `Expected NOT_AVAILABLE cohort size must remain locked to ${TARGET_NOT_AVAILABLE_COHORT}.`,
    });
  }

  // 4. Validate entries & detect any fake WIRED / VERIFIED state anywhere in manifest
  const seenIds = new Set<string>();
  const notAvailableEntries: ManifestEntryInput[] = [];
  let wiredCount = 0;
  let integrationPendingCount = 0;

  for (const entry of rawEntries) {
    if (
      !entry ||
      typeof entry.id !== 'string' ||
      !SAFE_ID_RE.test(entry.id) ||
      !VALID_SURFACES.has(entry.surface) ||
      !VALID_DELIVERY.has(entry.deliveryStatus) ||
      !VALID_VERIFICATION.has(entry.verificationStatus)
    ) {
      blockers.push({
        code: 'INVALID_MANIFEST_ENTRY',
        target: String((entry as { id?: unknown })?.id ?? 'unknown'),
        message: 'Manifest entry contains malformed id, surface, deliveryStatus, or verificationStatus.',
      });
      continue;
    }

    if (seenIds.has(entry.id)) {
      blockers.push({
        code: 'DUPLICATE_DESTINATION_ID',
        target: entry.id,
        message: `Duplicate manifest destination id '${entry.id}'.`,
      });
      continue;
    }
    seenIds.add(entry.id);

    if (entry.verificationStatus === 'VERIFIED') {
      if (entry.deliveryStatus !== 'WIRED' || !entry.evidenceRef || entry.evidenceRef.trim().length === 0) {
        blockers.push({
          code: 'FAKE_VERIFIED_PROMOTION',
          target: entry.id,
          message: `Destination '${entry.id}' claims VERIFIED without WIRED status and non-empty evidenceRef.`,
        });
      }
    }

    if (entry.deliveryStatus === 'WIRED') {
      wiredCount += 1;
      if (entry.capabilityStatus !== 'API_READY' || !entry.legacyTabId) {
        blockers.push({
          code: 'FAKE_WIRED_PROMOTION',
          target: entry.id,
          message: `Destination '${entry.id}' claims WIRED without API_READY capability and legacyTabId binding.`,
        });
      }
    } else if (entry.deliveryStatus === 'INTEGRATION_PENDING') {
      integrationPendingCount += 1;
      if (entry.verificationStatus === 'VERIFIED' || entry.evidenceRef !== undefined) {
        blockers.push({
          code: 'FAKE_VERIFIED_PROMOTION',
          target: entry.id,
          message: `INTEGRATION_PENDING destination '${entry.id}' must stay UNVERIFIED without evidenceRef.`,
        });
      }
    } else if (entry.deliveryStatus === 'STATIC_LOCAL') {
      // Preserved: never promoted, never in the NOT_AVAILABLE cohort, never emitted as a transition.
      // Any VERIFIED claim or evidence on a STATIC_LOCAL entry is a fake promotion and blocks.
      if (entry.verificationStatus === 'VERIFIED' || entry.evidenceRef !== undefined) {
        blockers.push({
          code: 'FAKE_VERIFIED_PROMOTION',
          target: entry.id,
          message: `STATIC_LOCAL destination '${entry.id}' must stay UNVERIFIED without evidenceRef.`,
        });
      }
    } else {
      notAvailableEntries.push(entry);
      if (entry.verificationStatus !== 'UNVERIFIED' || entry.legacyTabId !== undefined || entry.evidenceRef !== undefined) {
        blockers.push({
          code: 'FAKE_VERIFIED_PROMOTION',
          target: entry.id,
          message: `NOT_AVAILABLE destination '${entry.id}' must be UNVERIFIED without legacyTabId or evidenceRef.`,
        });
      }
    }
  }

  notAvailableEntries.sort((a, b) => a.id.localeCompare(b.id));

  if (notAvailableEntries.length !== TARGET_NOT_AVAILABLE_COHORT) {
    blockers.push({
      code: 'NOT_AVAILABLE_COUNT_MISMATCH',
      target: 'manifest.notAvailableCount',
      message: `Expected exactly ${TARGET_NOT_AVAILABLE_COHORT} NOT_AVAILABLE entries for Wave C batch flip; found ${notAvailableEntries.length}.`,
    });
  }

  // 5. Verify 100% PG16 binding coverage & RLS attestation for every NOT_AVAILABLE entry
  const { bindingsById, duplicateBindingIds } = normalizeBindingMap(input.pg16Bindings);
  for (const dupId of duplicateBindingIds) {
    blockers.push({
      code: 'INVALID_PG16_BINDING',
      target: dupId,
      message: `Duplicate PG16 binding record for '${dupId}'.`,
    });
  }

  let boundNotAvailableCount = 0;
  let rlsVerifiedBindingCount = 0;
  const candidateTransitions: PromotionDiffTransition[] = [];

  for (const entry of notAvailableEntries) {
    const binding = bindingsById.get(entry.id);
    if (!binding) {
      blockers.push({
        code: 'MISSING_PG16_BINDING',
        target: entry.id,
        message: `NOT_AVAILABLE entry '${entry.id}' lacks a local PG16 table binding.`,
      });
      continue;
    }

    boundNotAvailableCount += 1;

    if (
      binding.runtimeTargetStatus !== undefined &&
      binding.runtimeTargetStatus !== 'INTEGRATION_PENDING'
    ) {
      blockers.push({
        code: 'FAKE_PROMOTION_TARGET',
        target: entry.id,
        message: `Binding '${entry.id}' attempts disallowed target status '${binding.runtimeTargetStatus}'.`,
      });
      continue;
    }

    if (!Array.isArray(binding.tables) || binding.tables.length === 0) {
      blockers.push({
        code: 'INVALID_PG16_BINDING',
        target: entry.id,
        message: `Binding '${entry.id}' must specify at least one valid PG16 table.`,
      });
      continue;
    }

    // Validate RAW values: must be strings, no trimming, so whitespace/non-strings are rejected rather than coerced.
    const badIdx = binding.tables.findIndex((t) => typeof t !== 'string' || !PG_IDENT_RE.test(t));
    if (badIdx !== -1) {
      const bad = String(binding.tables[badIdx]);
      blockers.push({
        code: 'INVALID_PG16_BINDING',
        target: entry.id,
        message: `Binding '${entry.id}' has invalid PG16 table identifier '${bad}'.`,
      });
      continue;
    }
    const cleanTables = [...new Set(binding.tables as string[])].sort();

    if (binding.migrationId !== undefined) {
      if (!SAFE_MIGRATION_RE.test(binding.migrationId)) {
        blockers.push({
          code: 'INVALID_PG16_BINDING',
          target: entry.id,
          message: `Binding '${entry.id}' has invalid migrationId '${binding.migrationId}'.`,
        });
        continue;
      }
      // A binding may not cite a migration that is not actually present in the workspace (no fabricated evidence).
      if (!migrationFileExists(input.workspaceRoot ?? process.cwd(), binding.migrationId)) {
        blockers.push({
          code: 'INVALID_PG16_BINDING',
          target: entry.id,
          message: `Binding '${entry.id}' cites migrationId '${binding.migrationId}' which does not exist in the workspace.`,
        });
        continue;
      }
    }

    if (binding.rlsVerified !== true) {
      blockers.push({
        code: 'UNVERIFIED_PG16_RLS_BINDING',
        target: entry.id,
        message: `Binding '${entry.id}' does not confirm FORCE RLS verification (rlsVerified !== true).`,
      });
      continue;
    }

    // Fail closed: an attestation is honoured only against a live catalog that proves each table
    // exists and has FORCE RLS. A caller boolean alone is never sufficient.
    if (input.liveCatalog === undefined) {
      blockers.push({
        code: 'UNVERIFIED_PG16_RLS_BINDING',
        target: entry.id,
        message: `Binding '${entry.id}' attests rlsVerified but no live catalog was supplied; attestation refused.`,
      });
      continue;
    }
    const catalogByName = new Map(input.liveCatalog.map((c) => [c.qualifiedName, c] as const));
    let catalogOk = true;
    for (const t of cleanTables) {
      // Unqualified names are ambiguous under search_path and can never prove a specific catalog row.
      if (!t.includes('.')) {
        blockers.push({
          code: 'MISSING_LIVE_TABLE',
          target: entry.id,
          message: `Binding '${entry.id}' attests RLS on unqualified table '${t}'; a schema-qualified name is required.`,
        });
        catalogOk = false;
        break;
      }
      const rec = catalogByName.get(t);
      if (!rec) {
        blockers.push({
          code: 'MISSING_LIVE_TABLE',
          target: entry.id,
          message: `Binding '${entry.id}' attests RLS on '${t}', which is not present in the live catalog.`,
        });
        catalogOk = false;
        break;
      }
      if (rec.forceRls !== true) {
        blockers.push({
          code: 'NON_FORCED_RLS_TABLE',
          target: entry.id,
          message: `Binding '${entry.id}' table '${t}' exists but does not have FORCE ROW LEVEL SECURITY.`,
        });
        catalogOk = false;
        break;
      }
    }
    if (!catalogOk) continue;

    rlsVerifiedBindingCount += 1;
    candidateTransitions.push({
      id: entry.id,
      surface: entry.surface,
      moduleId: entry.moduleId,
      fromDeliveryStatus: 'NOT_AVAILABLE',
      toDeliveryStatus: 'INTEGRATION_PENDING',
      verificationStatus: 'UNVERIFIED',
      pg16Tables: cleanTables,
      migrationId: binding.migrationId ?? null,
      rlsVerified: true,
    });
  }

  // 6. Fail-closed diff emission: ONLY emit transitions when blockers.length === 0
  const eligible = blockers.length === 0;
  const verdict: PromotionVerdict = eligible ? 'READY_TO_PROMOTE' : 'HOLD';

  const summaryBySurface = emptySurfaceCounts();
  const emittedTransitions = eligible ? candidateTransitions : [];
  for (const t of emittedTransitions) {
    summaryBySurface[t.surface] += 1;
  }

  const diffDigestSha256 = eligible
    ? sha256Canonical(`${PROMOTION_DRYRUN_DOMAIN_TAG}:DIFF`, emittedTransitions)
    : null;

  const normalizedGates: PromotionGateSignals = {
    remoteCi3of3: gates?.remoteCi3of3 === true,
    staticP0: Number.isSafeInteger(gates?.staticP0) ? gates.staticP0 : -1,
    staticP1: Number.isSafeInteger(gates?.staticP1) ? gates.staticP1 : -1,
    pg16Suites54: gates?.pg16Suites54 === true,
  };

  const reportBody = {
    schemaVersion: PROMOTION_DRYRUN_SCHEMA_VERSION,
    domainTag: PROMOTION_DRYRUN_DOMAIN_TAG,
    generatedAtIso,
    source: (usingProvidedEntries ? 'PROVIDED_ENTRIES' : 'DISK_MANIFEST') as
      | 'DISK_MANIFEST'
      | 'PROVIDED_ENTRIES',
    verdict,
    eligible,
    gates: normalizedGates,
    counts: {
      totalEntries: rawEntries.length,
      wiredCount,
      integrationPendingCount,
      notAvailableCount: notAvailableEntries.length,
      expectedNotAvailableCohort: TARGET_NOT_AVAILABLE_COHORT,
      boundNotAvailableCount,
      rlsVerifiedBindingCount,
    },
    blockers,
    diffPreview: {
      status: verdict,
      totalTransitions: emittedTransitions.length,
      suppressedCount: eligible ? 0 : notAvailableEntries.length,
      summaryBySurface,
      transitions: emittedTransitions,
      diffDigestSha256,
    },
  };

  const reportDigestSha256 = sha256Canonical(PROMOTION_DRYRUN_DOMAIN_TAG, reportBody);

  return {
    ...reportBody,
    reportDigestSha256,
  };
}

/**
 * Verifies the SHA-256 tamper-evident digest and verdict/diff consistency of a
 * previously generated `PromotionDryRunReport`.
 */
export function verifyPromotionDryRunReport(report: PromotionDryRunReport): boolean {
  if (!report || report.schemaVersion !== PROMOTION_DRYRUN_SCHEMA_VERSION) {
    return false;
  }
  if (report.verdict === 'HOLD' && (report.eligible || report.diffPreview.transitions.length > 0)) {
    return false;
  }
  if (report.verdict === 'READY_TO_PROMOTE' && (!report.eligible || report.blockers.length > 0)) {
    return false;
  }
  const { reportDigestSha256, ...body } = report;
  const expected = sha256Canonical(PROMOTION_DRYRUN_DOMAIN_TAG, body);
  if (expected.length !== reportDigestSha256.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(reportDigestSha256, 'utf8'));
}

/**
 * Serializes the diff preview portion deterministically for CLI inspection / PR review.
 */
export function renderPromotionDiffJson(report: PromotionDryRunReport): string {
  return JSON.stringify(
    canonicalSort({
      verdict: report.verdict,
      eligible: report.eligible,
      counts: report.counts,
      blockers: report.blockers,
      diffPreview: report.diffPreview,
      reportDigestSha256: report.reportDigestSha256,
    }),
    null,
    2,
  );
}
