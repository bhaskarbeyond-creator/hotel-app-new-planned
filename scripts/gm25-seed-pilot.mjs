#!/usr/bin/env node
/**
 * AtithiOps V4 — GM25 Idempotent Hotel Banquet Pilot Seed CLI
 * (Dry-Run By Default · Production Refusal Guard · Parameterized $1..$n SQL · Zero PII · ₹0 Worker Fee)
 *
 * Usage:
 *   node scripts/gm25-seed-pilot.mjs                 # Dry-run plan + SHA-256 planDigest (0 DB writes)
 *   node scripts/gm25-seed-pilot.mjs --apply         # Execute idempotent SQL via DATABASE_URL
 *   NODE_ENV=production node scripts/gm25-seed-pilot.mjs --apply --allow-prod
 */

import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_PILOT_SEED = 'gm25-acceptance-v4-seed-2026';
export const DEFAULT_PILOT_BASE_EPOCH_MS = 1_798_718_400_000;
export const PILOT_TENANT_COUNT = 2;
export const PILOT_ROLE_COUNT = 4;
export const PILOT_ASSIGNED_WORKERS = 50;
export const PILOT_STANDBY_WORKERS = 6;
export const PILOT_NO_SHOW_TRIGGERS = 5;
export const PILOT_WORKER_FEE_PAISE = '0';

export const GM25_PILOT_ROLES = Object.freeze(['BUYER', 'AGENCY', 'WORKER', 'ADMIN']);

// Static parameterized SQL constants ($1..$n ONLY — ZERO string interpolation!)
export const SQL_INSERT_TENANT = `
INSERT INTO gm25_tenants (
  tenant_id, tenant_code, display_name, city_code, state_code, masked_gstin_token, coarse_venue_zone
) VALUES ($1, $2, $3, $4, $5, $6, $7)
ON CONFLICT (tenant_id) DO NOTHING;
`.trim();

export const SQL_INSERT_ROLE_ACTOR = `
INSERT INTO gm25_role_actors (
  actor_id, tenant_id, role_code, display_label, masked_email, masked_phone
) VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (actor_id) DO NOTHING;
`.trim();

export const SQL_INSERT_BOOKING_SHIFT = `
INSERT INTO gm25_banquet_shifts (
  booking_id, shift_id, tenant_id, agency_id, scheduled_headcount, standby_pool_count
) VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (booking_id) DO NOTHING;
`.trim();

export const SQL_INSERT_WORKER_ROSTER = `
INSERT INTO gm25_shift_roster_workers (
  worker_id, tenant_id, booking_id, shift_id, agency_id, pool_type, seat_id,
  assigned_zone_code, masked_uan_token, masked_phone, scheduled_wage_paise, worker_fee_paise
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
ON CONFLICT (worker_id) DO NOTHING;
`.trim();

export const SQL_INSERT_NO_SHOW_TRIGGER = `
INSERT INTO gm25_no_show_triggers (
  trigger_id, tenant_id, booking_id, shift_id, assigned_worker_id,
  seat_id, coarse_zone_code, standby_replacement_worker_id, triggered_at_iso
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
ON CONFLICT (trigger_id) DO NOTHING;
`.trim();

export class Gm25SeedCliError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [exitCode]
   */
  constructor(code, message, exitCode = 1) {
    super(message);
    this.name = 'Gm25SeedCliError';
    this.code = code;
    this.exitCode = exitCode;
  }
}

/**
 * @param {string} seed
 */
function hashSeed(seed) {
  const digestHex = crypto.createHash('sha256').update(seed, 'utf8').digest('hex');
  const u32 = Number.parseInt(digestHex.slice(0, 8), 16) >>> 0;
  return { digestHex, u32 };
}

/**
 * @param {number} seedU32
 */
function createMulberry32(seedU32) {
  let state = seedU32 >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {() => number} rng
 * @param {number} [len]
 */
function deterministicSuffix(rng, len = 6) {
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(rng() * chars.length)];
  }
  return out;
}

/**
 * @param {number} n
 * @param {number} size
 */
function pad(n, size) {
  return String(n).padStart(size, '0');
}

/**
 * Parses CLI flags cleanly and fails closed on unknown flags.
 * @param {readonly string[]} argv
 */
export function parseSeedCliArgs(argv = []) {
  let apply = false;
  let allowProd = false;
  let seed = DEFAULT_PILOT_SEED;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--dry-run') {
      apply = false;
    } else if (arg === '--allow-prod') {
      allowProd = true;
    } else if (arg === '--seed') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Gm25SeedCliError('INVALID_CLI_ARGS', 'Missing value for --seed flag.', 2);
      }
      seed = next;
      i += 1;
    } else if (arg.startsWith('--seed=')) {
      const val = arg.slice('--seed='.length).trim();
      if (!val) {
        throw new Gm25SeedCliError('INVALID_CLI_ARGS', 'Empty value for --seed flag.', 2);
      }
      seed = val;
    } else {
      throw new Gm25SeedCliError('INVALID_CLI_ARGS', `Unsupported CLI argument: ${arg}`, 2);
    }
  }

  return { apply, allowProd, seed };
}

/**
 * Builds the deterministic zero-PII 2-tenant / 4-role / 50-assigned + 6-standby / 5-no-show
 * seed dataset and strictly parameterized `$1..$n` SQL query list.
 *
 * @param {{ seed?: string; baseEpochMs?: number }} [options]
 */
export function buildGm25PilotSeedPlan(options = {}) {
  const seed = String(options.seed ?? DEFAULT_PILOT_SEED);
  const baseEpochMs = options.baseEpochMs ?? DEFAULT_PILOT_BASE_EPOCH_MS;
  const { u32 } = hashSeed(seed);
  const rng = createMulberry32(u32);
  const runTag = deterministicSuffix(rng, 6);

  const tenants = [
    {
      tenantId: `ten_alpha_${runTag}`,
      tenantCode: 'ALPHA_HOTEL_MUM',
      displayName: 'Grand Bay Convention Resort (Synthetic)',
      cityCode: 'MUMBAI',
      stateCode: '27',
      maskedGstinToken: `27-GST-MUM-${runTag.toUpperCase()}`,
      coarseVenueZone: 'ZONE_BALLROOM_WEST',
    },
    {
      tenantId: `ten_beta_${runTag}`,
      tenantCode: 'BETA_PAVILION_BLR',
      displayName: 'Garden City Heritage Venue (Synthetic)',
      cityCode: 'BENGALURU',
      stateCode: '29',
      maskedGstinToken: `29-GST-BLR-${runTag.toUpperCase()}`,
      coarseVenueZone: 'ZONE_ATR_SOUTH',
    },
  ];

  const roleActors = [];
  tenants.forEach((tenant, idx) => {
    const tag = idx === 0 ? 'alpha' : 'beta';
    GM25_PILOT_ROLES.forEach((role, rIdx) => {
      roleActors.push({
        actorId: `act_${role.toLowerCase()}_${tag}_${runTag}`,
        tenantId: tenant.tenantId,
        roleCode: role,
        displayLabel: `${tenant.tenantCode} ${role} Role`,
        maskedEmail: `${role[0].toLowerCase()}***@${tag}.example.invalid`,
        maskedPhone: `******110${rIdx + 1}`,
      });
    });
  });

  const primaryTenant = tenants[0];
  const bookingShift = {
    bookingId: `bk_gm25_a_${runTag}`,
    shiftId: `shf_gm25_a_${runTag}`,
    tenantId: primaryTenant.tenantId,
    agencyId: `agc_gm25_a_${runTag}`,
    scheduledHeadcount: PILOT_ASSIGNED_WORKERS,
    standbyPoolCount: PILOT_STANDBY_WORKERS,
  };

  const coarseZones = [
    'ZONE_BALLROOM_A1',
    'ZONE_BANQUET_A2',
    'ZONE_CULINARY_B1',
    'ZONE_BASEMENT_DOCK_B2',
    'ZONE_PREFUNCTION_C1',
  ];

  const workers = [];
  for (let i = 1; i <= PILOT_ASSIGNED_WORKERS; i += 1) {
    const num = pad(i, 2);
    const tail = pad(2000 + ((Math.floor(rng() * 7000) + i * 17) % 7999), 4);
    workers.push({
      workerId: `wrk_a_asgn_${num}_${runTag}`,
      tenantId: primaryTenant.tenantId,
      bookingId: bookingShift.bookingId,
      shiftId: bookingShift.shiftId,
      agencyId: bookingShift.agencyId,
      poolType: 'ASSIGNED',
      seatId: `seat_a_${num}`,
      assignedZoneCode: coarseZones[(i - 1) % coarseZones.length],
      maskedUanToken: `UAN-TOK-A${pad(i, 3)}-${runTag.slice(0, 4).toUpperCase()}`,
      maskedPhone: `******${tail}`,
      scheduledWagePaise: '120000',
      workerFeePaise: PILOT_WORKER_FEE_PAISE,
    });
  }

  for (let j = 1; j <= PILOT_STANDBY_WORKERS; j += 1) {
    const num = pad(j, 2);
    const tail = pad(3000 + ((Math.floor(rng() * 6000) + j * 29) % 6999), 4);
    workers.push({
      workerId: `wrk_a_stby_${num}_${runTag}`,
      tenantId: primaryTenant.tenantId,
      bookingId: bookingShift.bookingId,
      shiftId: bookingShift.shiftId,
      agencyId: bookingShift.agencyId,
      poolType: 'ELIGIBLE_STANDBY',
      seatId: null,
      assignedZoneCode: 'ZONE_STANDBY_LOUNGE',
      maskedUanToken: `UAN-TOK-S${pad(j, 3)}-${runTag.slice(0, 4).toUpperCase()}`,
      maskedPhone: `******${tail}`,
      scheduledWagePaise: '120000',
      workerFeePaise: PILOT_WORKER_FEE_PAISE,
    });
  }

  const noShowTriggers = [];
  for (let k = 0; k < PILOT_NO_SHOW_TRIGGERS; k += 1) {
    const assigned = workers[k];
    const standby = workers[PILOT_ASSIGNED_WORKERS + k];
    noShowTriggers.push({
      triggerId: `noshow_${pad(k + 1, 2)}_${runTag}`,
      tenantId: primaryTenant.tenantId,
      bookingId: bookingShift.bookingId,
      shiftId: bookingShift.shiftId,
      assignedWorkerId: assigned.workerId,
      seatId: assigned.seatId,
      coarseZoneCode: assigned.assignedZoneCode,
      standbyReplacementWorkerId: standby.workerId,
      triggeredAtIso: new Date(baseEpochMs + (15 + k) * 60 * 1000).toISOString(),
    });
  }

  // Enforce ₹0 worker fee invariant on every seeded worker line
  for (const w of workers) {
    if (w.workerFeePaise !== PILOT_WORKER_FEE_PAISE) {
      throw new Gm25SeedCliError(
        'WORKER_FEE_INVARIANT_VIOLATION',
        'Worker fee must remain strictly 0 paise forever.'
      );
    }
  }

  /** @type {Array<{ text: string; values: readonly unknown[] }>} */
  const queries = [];

  for (const t of tenants) {
    queries.push({
      text: SQL_INSERT_TENANT,
      values: [
        t.tenantId,
        t.tenantCode,
        t.displayName,
        t.cityCode,
        t.stateCode,
        t.maskedGstinToken,
        t.coarseVenueZone,
      ],
    });
  }

  for (const a of roleActors) {
    queries.push({
      text: SQL_INSERT_ROLE_ACTOR,
      values: [
        a.actorId,
        a.tenantId,
        a.roleCode,
        a.displayLabel,
        a.maskedEmail,
        a.maskedPhone,
      ],
    });
  }

  queries.push({
    text: SQL_INSERT_BOOKING_SHIFT,
    values: [
      bookingShift.bookingId,
      bookingShift.shiftId,
      bookingShift.tenantId,
      bookingShift.agencyId,
      bookingShift.scheduledHeadcount,
      bookingShift.standbyPoolCount,
    ],
  });

  for (const w of workers) {
    queries.push({
      text: SQL_INSERT_WORKER_ROSTER,
      values: [
        w.workerId,
        w.tenantId,
        w.bookingId,
        w.shiftId,
        w.agencyId,
        w.poolType,
        w.seatId,
        w.assignedZoneCode,
        w.maskedUanToken,
        w.maskedPhone,
        w.scheduledWagePaise,
        w.workerFeePaise,
      ],
    });
  }

  for (const n of noShowTriggers) {
    queries.push({
      text: SQL_INSERT_NO_SHOW_TRIGGER,
      values: [
        n.triggerId,
        n.tenantId,
        n.bookingId,
        n.shiftId,
        n.assignedWorkerId,
        n.seatId,
        n.coarseZoneCode,
        n.standbyReplacementWorkerId,
        n.triggeredAtIso,
      ],
    });
  }

  const canonicalDigestSource = JSON.stringify({
    seed,
    baseEpochMs,
    tenants,
    roleActors,
    bookingShift,
    workers,
    noShowTriggers,
    queries,
  });
  const planDigest = crypto
    .createHash('sha256')
    .update(canonicalDigestSource, 'utf8')
    .digest('hex');

  return Object.freeze({
    seed,
    baseEpochMs,
    planDigest,
    tenants: Object.freeze(tenants),
    roleActors: Object.freeze(roleActors),
    bookingShift: Object.freeze(bookingShift),
    workers: Object.freeze(workers),
    noShowTriggers: Object.freeze(noShowTriggers),
    queries: Object.freeze(queries),
  });
}

/**
 * Runs the GM25 pilot seed CLI logic in dry-run (default) or apply mode.
 * Safe for programmatic testing via injectable `client` and `env`.
 *
 * @param {{
 *   argv?: readonly string[];
 *   apply?: boolean;
 *   allowProd?: boolean;
 *   seed?: string;
 *   baseEpochMs?: number;
 *   env?: Record<string, string | undefined>;
 *   client?: { query: (sql: string, values?: readonly unknown[]) => Promise<{ rowCount?: number | null }> } | null;
 * }} [options]
 */
export async function runGm25SeedPilot(options = {}) {
  const parsed = parseSeedCliArgs(options.argv ?? []);
  const apply = options.apply !== undefined ? Boolean(options.apply) : parsed.apply;
  const allowProd = options.allowProd !== undefined ? Boolean(options.allowProd) : parsed.allowProd;
  const seed = options.seed ?? parsed.seed;
  const env = options.env ?? process.env;
  const mode = apply ? 'apply' : 'dry-run';

  const isProd = String(env?.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  if (apply && isProd && !allowProd) {
    throw new Gm25SeedCliError(
      'PROD_APPLY_REFUSED',
      'Refusing to execute --apply when NODE_ENV=production without explicit --allow-prod confirmation.',
      1
    );
  }

  const plan = buildGm25PilotSeedPlan({
    seed,
    baseEpochMs: options.baseEpochMs,
  });

  if (!apply) {
    return Object.freeze({
      seed: plan.seed,
      mode: 'dry-run',
      dryRun: true,
      allowProd,
      planDigest: plan.planDigest,
      tenantCount: PILOT_TENANT_COUNT,
      roleCount: PILOT_ROLE_COUNT,
      roleActorCount: plan.roleActors.length,
      assignedWorkers: PILOT_ASSIGNED_WORKERS,
      standbyWorkers: PILOT_STANDBY_WORKERS,
      totalWorkers: PILOT_ASSIGNED_WORKERS + PILOT_STANDBY_WORKERS,
      noShowTriggers: PILOT_NO_SHOW_TRIGGERS,
      workerFeePaise: PILOT_WORKER_FEE_PAISE,
      zeroPiiPolicy: 'SYNTHETIC_MASKED_ZERO_PII',
      parameterizedQueryCount: plan.queries.length,
      executedQueryCount: 0,
      rowsInserted: 0,
    });
  }

  // --apply path: require injected client OR process.env.DATABASE_URL (zero hardcoded credentials)
  let queryClient = options.client ?? null;
  let ownedPool = null;

  if (!queryClient) {
    const dbUrl = typeof env?.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : '';
    if (!dbUrl) {
      throw new Gm25SeedCliError(
        'DATABASE_URL_UNCONFIGURED',
        'DATABASE_URL environment variable is required when running with --apply.',
        1
      );
    }
    const { Pool } = await import('pg');
    ownedPool = new Pool({ connectionString: dbUrl });
    queryClient = await ownedPool.connect();
  }

  let executedQueryCount = 0;
  let rowsInserted = 0;
  let inTx = false;

  try {
    await queryClient.query('BEGIN');
    inTx = true;
    for (const q of plan.queries) {
      const res = await queryClient.query(q.text, q.values);
      executedQueryCount += 1;
      rowsInserted += Number(res?.rowCount ?? 0);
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
    seed: plan.seed,
    mode,
    dryRun: false,
    allowProd,
    planDigest: plan.planDigest,
    tenantCount: PILOT_TENANT_COUNT,
    roleCount: PILOT_ROLE_COUNT,
    roleActorCount: plan.roleActors.length,
    assignedWorkers: PILOT_ASSIGNED_WORKERS,
    standbyWorkers: PILOT_STANDBY_WORKERS,
    totalWorkers: PILOT_ASSIGNED_WORKERS + PILOT_STANDBY_WORKERS,
    noShowTriggers: PILOT_NO_SHOW_TRIGGERS,
    workerFeePaise: PILOT_WORKER_FEE_PAISE,
    zeroPiiPolicy: 'SYNTHETIC_MASKED_ZERO_PII',
    parameterizedQueryCount: plan.queries.length,
    executedQueryCount,
    rowsInserted,
  });
}

async function main() {
  try {
    const summary = await runGm25SeedPilot({ argv: process.argv.slice(2) });
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (err) {
    const code = err instanceof Gm25SeedCliError ? err.code : 'SEED_CLI_FAILED';
    const message = err instanceof Error ? err.message : 'Seed CLI execution failed.';
    const exitCode = err instanceof Gm25SeedCliError ? err.exitCode : 1;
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
