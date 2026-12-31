#!/usr/bin/env node
/**
 * AtithiOps V4 — GM25 Dry-Run-By-Default Synthetic Pilot Rollback CLI
 * (Remediates W152 #3 · Pure Node Stdlib Core · Unconditional Prod Refusal
 *  · Strict Pilot Tenant Allowlist · FK-Child-First Parameterized DELETEs · Append-Only Ledger Guard)
 *
 * Usage:
 *   node scripts/gm25-rollback-pilot.mjs
 *   node scripts/gm25-rollback-pilot.mjs --seed gm25-acceptance-v4-seed-2026
 *   node scripts/gm25-rollback-pilot.mjs --tenant pilot-alpha-01 --apply
 *   node scripts/gm25-rollback-pilot.mjs --tenant pilot-alpha-01 --apply --allow-audit-teardown
 */

import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_ROLLBACK_SEED_TAG = 'gm25-acceptance-v4-seed-2026';
export const APPEND_ONLY_LEDGER_TABLE = 'gm25_event_ledger_chain';

// Strict pilot-only tenant ID allowlist:
//   - Explicit `pilot-*` / `pilot_*` synthetic IDs (`^pilot[-_][a-z0-9][a-z0-9_-]*$`)
//   - Or exact synthetic fixture tenant IDs from W143/W152 (`^ten_(?:alpha|beta)_[0-9a-f]{6,}$`)
const STRICT_PILOT_TENANT_RE = /^(?:pilot[-_][a-z0-9][a-z0-9_-]{1,60}|ten_(?:alpha|beta)_[0-9a-f]{6,16})$/;
const STRICT_SEED_TAG_RE = /^[a-z0-9][a-z0-9_-]{2,63}$/i;
const WILDCARD_OR_UNSAFE_RE = /[*%?;'"`\s\\]/;

// Static parameterized DELETE SQL constants in strict FK-child-first order (ZERO string interpolation!)
export const SQL_DELETE_EVENT_LEDGER_CHAIN = `
DELETE FROM gm25_event_ledger_chain
WHERE tenant_id = ANY($1::text[]);
`.trim();

export const SQL_DELETE_NO_SHOW_TRIGGERS = `
DELETE FROM gm25_no_show_triggers
WHERE tenant_id = ANY($1::text[]);
`.trim();

export const SQL_DELETE_WORKER_ROSTER = `
DELETE FROM gm25_shift_roster_workers
WHERE tenant_id = ANY($1::text[]);
`.trim();

export const SQL_DELETE_BANQUET_SHIFTS = `
DELETE FROM gm25_banquet_shifts
WHERE tenant_id = ANY($1::text[]);
`.trim();

export const SQL_DELETE_ROLE_ACTORS = `
DELETE FROM gm25_role_actors
WHERE tenant_id = ANY($1::text[]);
`.trim();

export const SQL_DELETE_TENANTS = `
DELETE FROM gm25_tenants
WHERE tenant_id = ANY($1::text[]);
`.trim();

/** Ordered FK teardown definitions: child tables first, parent `gm25_tenants` last. */
export const FK_CHILD_FIRST_DELETE_DEFS = Object.freeze([
  Object.freeze({
    table: APPEND_ONLY_LEDGER_TABLE,
    appendOnly: true,
    sql: SQL_DELETE_EVENT_LEDGER_CHAIN,
  }),
  Object.freeze({
    table: 'gm25_no_show_triggers',
    appendOnly: false,
    sql: SQL_DELETE_NO_SHOW_TRIGGERS,
  }),
  Object.freeze({
    table: 'gm25_shift_roster_workers',
    appendOnly: false,
    sql: SQL_DELETE_WORKER_ROSTER,
  }),
  Object.freeze({
    table: 'gm25_banquet_shifts',
    appendOnly: false,
    sql: SQL_DELETE_BANQUET_SHIFTS,
  }),
  Object.freeze({
    table: 'gm25_role_actors',
    appendOnly: false,
    sql: SQL_DELETE_ROLE_ACTORS,
  }),
  Object.freeze({
    table: 'gm25_tenants',
    appendOnly: false,
    sql: SQL_DELETE_TENANTS,
  }),
]);

export class Gm25RollbackCliError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [exitCode]
   */
  constructor(code, message, exitCode = 1) {
    super(message);
    this.name = 'Gm25RollbackCliError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

/**
 * Derives deterministic synthetic tenant IDs matching W143/W152 from a seed tag.
 * @param {string} seedTag
 */
export function derivePilotTenantsForSeedTag(seedTag) {
  const cleanSeed = validatePilotSeedTag(seedTag);
  const digestHex = crypto.createHash('sha256').update(cleanSeed, 'utf8').digest('hex');
  let state = Number.parseInt(digestHex.slice(0, 8), 16) >>> 0;
  state = (state + 0x6d2b79f5) >>> 0;
  const rngNext = () => {
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const val = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    state = (state + 0x6d2b79f5) >>> 0;
    return val;
  };
  const chars = '0123456789abcdef';
  let runTag = '';
  for (let i = 0; i < 6; i += 1) {
    runTag += chars[Math.floor(rngNext() * chars.length)];
  }
  return [`ten_alpha_${runTag}`, `ten_beta_${runTag}`];
}

/**
 * Validates seedTag strictly before constructing any SQL plan.
 * @param {unknown} rawSeedTag
 * @returns {string}
 */
export function validatePilotSeedTag(rawSeedTag) {
  if (typeof rawSeedTag !== 'string' || rawSeedTag.length === 0) {
    throw new Gm25RollbackCliError(
      'INVALID_PILOT_SEED_TAG',
      'Pilot seedTag must be a non-empty synthetic tag.'
    );
  }
  if (WILDCARD_OR_UNSAFE_RE.test(rawSeedTag) || !STRICT_SEED_TAG_RE.test(rawSeedTag)) {
    throw new Gm25RollbackCliError(
      'INVALID_PILOT_SEED_TAG',
      'Rejected unsafe or malformed pilot seedTag.'
    );
  }
  return rawSeedTag;
}

/**
 * Validates pilot tenant IDs fail-closed against the strict synthetic pilot allowlist.
 * Rejects empty, wildcard (*, %), UUIDs, production tenant names, and SQL metacharacters.
 * @param {readonly unknown[]} rawTenantIds
 * @returns {readonly string[]}
 */
export function validatePilotTenantIds(rawTenantIds) {
  if (!Array.isArray(rawTenantIds) || rawTenantIds.length === 0) {
    throw new Gm25RollbackCliError(
      'NON_PILOT_TENANT_REFUSED',
      'At least one explicit synthetic pilot tenantId is required.'
    );
  }

  /** @type {string[]} */
  const validated = [];
  const seen = new Set();

  for (const candidate of rawTenantIds) {
    if (typeof candidate !== 'string' || candidate.trim().length === 0) {
      throw new Gm25RollbackCliError(
        'NON_PILOT_TENANT_REFUSED',
        'Empty tenantId is refused fail-closed.'
      );
    }
    if (WILDCARD_OR_UNSAFE_RE.test(candidate) || !STRICT_PILOT_TENANT_RE.test(candidate)) {
      throw new Gm25RollbackCliError(
        'NON_PILOT_TENANT_REFUSED',
        'Tenant ID does not match strict synthetic pilot allowlist (^pilot[-_][a-z0-9-]+$ or ten_alpha/beta_<hex>).'
      );
    }
    if (!seen.has(candidate)) {
      seen.add(candidate);
      validated.push(candidate);
    }
  }

  return Object.freeze(validated);
}

/**
 * Parses CLI flags cleanly and fails closed on unknown flags.
 * Note: even if a caller passes `--allow-prod`, production `--apply` is STILL refused unconditionally.
 * @param {readonly string[]} argv
 */
export function parseRollbackCliArgs(argv = []) {
  let apply = false;
  let allowAuditTeardown = false;
  let seedTag = DEFAULT_ROLLBACK_SEED_TAG;
  /** @type {string[]} */
  const tenantIds = [];
  let tenantFlagProvided = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--dry-run') {
      apply = false;
    } else if (arg === '--allow-audit-teardown') {
      allowAuditTeardown = true;
    } else if (arg === '--seed' || arg === '--seed-tag') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Gm25RollbackCliError('INVALID_CLI_ARGS', `Missing value for ${arg} flag.`, 2);
      }
      seedTag = next;
      i += 1;
    } else if (arg.startsWith('--seed=') || arg.startsWith('--seed-tag=')) {
      const eqIdx = arg.indexOf('=');
      seedTag = arg.slice(eqIdx + 1);
    } else if (arg === '--tenant') {
      const next = argv[i + 1];
      tenantFlagProvided = true;
      if (next === undefined || next.startsWith('--')) {
        throw new Gm25RollbackCliError('NON_PILOT_TENANT_REFUSED', 'Missing value for --tenant.', 2);
      }
      for (const part of next.split(',')) {
        tenantIds.push(part);
      }
      i += 1;
    } else if (arg.startsWith('--tenant=')) {
      tenantFlagProvided = true;
      const val = arg.slice('--tenant='.length);
      for (const part of val.split(',')) {
        tenantIds.push(part);
      }
    } else {
      throw new Gm25RollbackCliError('INVALID_CLI_ARGS', `Unsupported CLI argument: ${arg}`, 2);
    }
  }

  return {
    apply,
    allowAuditTeardown,
    seedTag,
    tenantIds,
    tenantFlagProvided,
  };
}

/**
 * Builds the deterministic FK-child-first parameterized DELETE rollback plan.
 * Fails closed BEFORE building any SQL if seedTag or tenantIds violate pilot allowlists.
 *
 * @param {{
 *   seedTag?: string;
 *   tenantIds?: readonly unknown[];
 *   allowAuditTeardown?: boolean;
 * }} [options]
 */
export function buildGm25RollbackPlan(options = {}) {
  const seedTag = validatePilotSeedTag(options.seedTag ?? DEFAULT_ROLLBACK_SEED_TAG);
  const rawTenants =
    options.tenantIds !== undefined
      ? options.tenantIds
      : derivePilotTenantsForSeedTag(seedTag);
  const tenantIds = validatePilotTenantIds(rawTenants);
  const allowAuditTeardown = Boolean(options.allowAuditTeardown);

  /** @type {string[]} */
  const tablesPlanned = [];
  /** @type {Array<{ table: string; reason: string; skippedAppendOnly: true }>} */
  const skippedTables = [];
  /** @type {Array<{ table: string; text: string; values: readonly [readonly string[]] }>} */
  const queries = [];

  for (const def of FK_CHILD_FIRST_DELETE_DEFS) {
    if (def.appendOnly && !allowAuditTeardown) {
      skippedTables.push(
        Object.freeze({
          table: def.table,
          reason: 'APPEND_ONLY_LEDGER_PROTECTED',
          skippedAppendOnly: true,
        })
      );
      continue;
    }
    tablesPlanned.push(def.table);
    queries.push(
      Object.freeze({
        table: def.table,
        text: def.sql,
        values: Object.freeze([tenantIds]),
      })
    );
  }

  const skippedAppendOnly = skippedTables.some((s) => s.skippedAppendOnly);

  const canonical = JSON.stringify({
    seedTag,
    tenantIds,
    tablesPlanned,
    skippedTables,
    queries,
  });
  const planDigest = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');

  return Object.freeze({
    seedTag,
    tenantIds,
    allowAuditTeardown,
    skippedAppendOnly,
    tablesPlanned: Object.freeze(tablesPlanned),
    skippedTables: Object.freeze(skippedTables),
    queries: Object.freeze(queries),
    planDigest,
  });
}

/**
 * Executes GM25 synthetic pilot rollback in dry-run (default) or transactional apply mode.
 *
 * @param {{
 *   argv?: readonly string[];
 *   apply?: boolean;
 *   allowAuditTeardown?: boolean;
 *   seedTag?: string;
 *   tenantIds?: readonly unknown[];
 *   env?: Record<string, string | undefined>;
 *   client?: { query: (sql: string, values?: readonly unknown[]) => Promise<{ rowCount?: number | null }> } | null;
 * }} [options]
 */
export async function runGm25RollbackPilot(options = {}) {
  const parsed = parseRollbackCliArgs(options.argv ?? []);
  const apply = options.apply !== undefined ? Boolean(options.apply) : parsed.apply;
  const allowAuditTeardown =
    options.allowAuditTeardown !== undefined
      ? Boolean(options.allowAuditTeardown)
      : parsed.allowAuditTeardown;
  const seedTag = options.seedTag ?? parsed.seedTag;
  const rawTenantIds =
    options.tenantIds !== undefined
      ? options.tenantIds
      : parsed.tenantFlagProvided
        ? parsed.tenantIds
        : undefined;
  const env = options.env ?? process.env;

  // 1. Validate synthetic pilot scope BEFORE touching environment/DB (fail-closed!)
  const plan = buildGm25RollbackPlan({
    seedTag,
    tenantIds: rawTenantIds,
    allowAuditTeardown,
  });

  // 2. UNCONDITIONAL production refusal on --apply (NO override!)
  const isProd = String(env?.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  if (apply && isProd) {
    throw new Gm25RollbackCliError(
      'PROD_ROLLBACK_FORBIDDEN',
      'Unconditional refusal: pilot rollback --apply is strictly forbidden when NODE_ENV=production.',
      1
    );
  }

  /** @type {Record<string, number>} */
  const deletedCounts = {};
  for (const table of plan.tablesPlanned) {
    deletedCounts[table] = 0;
  }

  if (!apply) {
    return Object.freeze({
      mode: 'dry-run',
      dryRun: true,
      seedTag: plan.seedTag,
      tenantIds: plan.tenantIds,
      planDigest: plan.planDigest,
      tablesPlanned: plan.tablesPlanned,
      skippedTables: plan.skippedTables,
      skippedAppendOnly: plan.skippedAppendOnly,
      deletedCounts: Object.freeze(deletedCounts),
      plannedQueryCount: plan.queries.length,
      queryCount: 0,
    });
  }

  // 3. --apply mode requires injected client OR DATABASE_URL (zero hardcoded credentials)
  let queryClient = options.client ?? null;
  let ownedPool = null;

  if (!queryClient) {
    const dbUrl = typeof env?.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : '';
    if (!dbUrl) {
      throw new Gm25RollbackCliError(
        'DATABASE_URL_UNCONFIGURED',
        'DATABASE_URL environment variable is required when running rollback with --apply.',
        1
      );
    }
    const { Pool } = await import('pg');
    ownedPool = new Pool({ connectionString: dbUrl });
    queryClient = await ownedPool.connect();
  }

  let queryCount = 0;
  let inTx = false;

  try {
    await queryClient.query('BEGIN');
    inTx = true;
    for (const q of plan.queries) {
      const res = await queryClient.query(q.text, q.values);
      queryCount += 1;
      deletedCounts[q.table] = Number(res?.rowCount ?? 0);
    }
    await queryClient.query('COMMIT');
    inTx = false;
  } catch (err) {
    if (inTx) {
      try {
        await queryClient.query('ROLLBACK');
      } catch {
        // Best-effort rollback on failure
      }
    }
    throw err;
  } finally {
    if (ownedPool) {
      if (typeof /** @type {{ release?: () => void }} */ (queryClient)?.release === 'function') {
        /** @type {{ release: () => void }} */ (queryClient).release();
      }
      await ownedPool.end();
    }
  }

  return Object.freeze({
    mode: 'apply',
    dryRun: false,
    seedTag: plan.seedTag,
    tenantIds: plan.tenantIds,
    planDigest: plan.planDigest,
    tablesPlanned: plan.tablesPlanned,
    skippedTables: plan.skippedTables,
    skippedAppendOnly: plan.skippedAppendOnly,
    deletedCounts: Object.freeze(deletedCounts),
    plannedQueryCount: plan.queries.length,
    queryCount,
  });
}

async function main() {
  try {
    const receipt = await runGm25RollbackPilot({ argv: process.argv.slice(2) });
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  } catch (err) {
    const code = err instanceof Gm25RollbackCliError ? err.code : 'ROLLBACK_CLI_FAILED';
    const message = err instanceof Error ? err.message : 'Rollback CLI execution failed.';
    const exitCode = err instanceof Gm25RollbackCliError ? err.exitCode : 1;
    process.stderr.write(`${JSON.stringify({ ok: false, error: code, message })}\n`);
    process.exitCode = exitCode;
  }
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  await main();
}
