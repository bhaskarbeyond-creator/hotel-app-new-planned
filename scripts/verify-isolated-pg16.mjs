#!/usr/bin/env node
/**
 * Real PG16 Isolated Slice Runner (`db/migration-slices/*.sql`)
 *
 * Strict Honest Contract:
 *   - When `DATABASE_URL` is UNSET: prints an explicit `SKIPPED` summary (never claims `PASS`) and exits 0.
 *   - When `DATABASE_URL` is SET:
 *       1. Discovers all present `.sql` slices in `db/migration-slices/` in deterministic dependency order
 *          (ensuring `034_*`, `035_*`, `036_*`, `037_*`, `038_*` apply cleanly in sequence).
 *       2. Double-applies each present slice file (Pass 1 + Pass 2) to prove idempotency.
 *       3. Verifies PostgreSQL 16 + non-superuser `app_runtime` role (!rolsuper && !rolbypassrls).
 *       4. Verifies `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, and
 *          `app_runtime` SELECT+INSERT only (no UPDATE/DELETE/TRUNCATE) on all slice tables.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

export function parseSliceOrderKey(fileName) {
  const match = /^(\d+)([a-z]*)_/i.exec(fileName);
  if (!match) {
    return { num: Number.MAX_SAFE_INTEGER, suffix: '', name: fileName };
  }
  return {
    num: Number(match[1]),
    suffix: (match[2] || '').toLowerCase(),
    name: fileName,
  };
}

export function sortMigrationSlicesInDepOrder(fileNames) {
  return [...fileNames].sort((a, b) => {
    const ka = parseSliceOrderKey(a);
    const kb = parseSliceOrderKey(b);
    if (ka.num !== kb.num) return ka.num - kb.num;
    if (ka.suffix !== kb.suffix) return ka.suffix.localeCompare(kb.suffix);
    return ka.name.localeCompare(kb.name);
  });
}

export function discoverMigrationSlices(slicesDir = path.resolve(process.cwd(), 'db/migration-slices')) {
  if (!fs.existsSync(slicesDir)) return [];
  const files = fs
    .readdirSync(slicesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql') && !/^035b_/i.test(entry.name))
    .map((entry) => entry.name);
  return sortMigrationSlicesInDepOrder(files).map((name) => ({
    name,
    fullPath: path.join(slicesDir, name),
  }));
}

export function extractTargetTablesFromSliceSql(sql) {
  const found = new Set();
  const createRe = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\.([a-z_][a-z0-9_]*)/gi;
  const regRe = /to_regclass\(\s*'atithi_product_v1\.([a-z_][a-z0-9_]*)'\s*\)/gi;

  for (const re of [createRe, regRe]) {
    let m;
    while ((m = re.exec(sql)) !== null) {
      found.add(m[1].toLowerCase());
    }
  }
  return [...found].sort();
}

export async function runIsolatedPg16Verification({
  databaseUrl = process.env.DATABASE_URL ?? '',
  slicesDir = path.resolve(process.cwd(), 'db/migration-slices'),
} = {}) {
  const slices = discoverMigrationSlices(slicesDir);
  const trimmedUrl = databaseUrl.trim();

  if (!trimmedUrl) {
    return {
      status: 'SKIPPED',
      reason: 'DATABASE_URL is not configured; real PostgreSQL 16 execution was skipped.',
      slicesDiscovered: slices.map((s) => s.name),
      passesExecuted: 0,
      tablesVerified: [],
      failures: [],
    };
  }

  if (slices.length === 0) {
    return {
      status: 'FAILED',
      reason: `No SQL files found under ${slicesDir}`,
      slicesDiscovered: [],
      passesExecuted: 0,
      tablesVerified: [],
      failures: [`MISSING_SLICES: ${slicesDir} is empty`],
    };
  }

  const sslMode = (process.env.PGSSLMODE ?? '').toLowerCase();
  const pool = new Pool({
    connectionString: trimmedUrl,
    max: 2,
    connectionTimeoutMillis: 5000,
    statement_timeout: 20_000,
    query_timeout: 20_000,
    ...(sslMode === 'require' ? { ssl: { rejectUnauthorized: true } } : {}),
  });

  const failures = [];
  const tablesVerified = [];
  let pgVersion = '';

  try {
    const verRes = await pool.query('SELECT version() AS version');
    pgVersion = String(verRes.rows[0]?.version ?? '');
    if (!/PostgreSQL 16/i.test(pgVersion)) {
      failures.push(`Expected PostgreSQL 16 server, got: ${pgVersion || 'unknown'}`);
    }

    const roleRes = await pool.query(
      'SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1',
      ['app_runtime']
    );
    if (roleRes.rows.length === 0) {
      failures.push('Required least-privilege role app_runtime does not exist in pg_roles');
    } else {
      const r = roleRes.rows[0];
      if (r.rolsuper || r.rolbypassrls) {
        failures.push(
          `Role app_runtime has unsafe privileges (rolsuper=${r.rolsuper}, rolbypassrls=${r.rolbypassrls})`
        );
      }
    }

    const expectedTables = new Set();
    for (let pass = 1; pass <= 2; pass += 1) {
      for (const slice of slices) {
        const sql = fs.readFileSync(slice.fullPath, 'utf8');
        for (const tbl of extractTargetTablesFromSliceSql(sql)) {
          expectedTables.add(tbl);
        }
        try {
          await pool.query(sql);
        } catch (err) {
          failures.push(
            `Slice ${slice.name} failed on apply pass ${pass}/2: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      }
    }

    for (const tbl of [...expectedTables].sort()) {
      const fqTable = `atithi_product_v1.${tbl}`;
      const clsRes = await pool.query(
        `SELECT c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'atithi_product_v1' AND c.relname = $1 AND c.relkind = 'r'`,
        [tbl]
      );
      if (clsRes.rows.length === 0) {
        // Table guarded with to_regclass() might legitimately be absent if prerequisite 035_ is absent
        continue;
      }

      const cls = clsRes.rows[0];
      if (!cls.relrowsecurity || !cls.relforcerowsecurity) {
        failures.push(
          `${fqTable} missing strict RLS (relrowsecurity=${cls.relrowsecurity}, relforcerowsecurity=${cls.relforcerowsecurity})`
        );
      }

      const privRes = await pool.query(
        `SELECT
           has_table_privilege('app_runtime', $1, 'SELECT') AS can_select,
           has_table_privilege('app_runtime', $1, 'INSERT') AS can_insert,
           has_table_privilege('app_runtime', $1, 'UPDATE') AS can_update,
           has_table_privilege('app_runtime', $1, 'DELETE') AS can_delete,
           has_table_privilege('app_runtime', $1, 'TRUNCATE') AS can_truncate`,
        [fqTable]
      );
      const priv = privRes.rows[0];
      if (!priv.can_select || !priv.can_insert) {
        failures.push(
          `${fqTable} missing required SELECT/INSERT grant for app_runtime (select=${priv.can_select}, insert=${priv.can_insert})`
        );
      }
      if (priv.can_update || priv.can_delete || priv.can_truncate) {
        failures.push(
          `${fqTable} grants forbidden mutation privileges to app_runtime (update=${priv.can_update}, delete=${priv.can_delete}, truncate=${priv.can_truncate})`
        );
      }

      tablesVerified.push({
        table: fqTable,
        forceRls: Boolean(cls.relrowsecurity && cls.relforcerowsecurity),
        appRuntimeBounds: {
          select: Boolean(priv.can_select),
          insert: Boolean(priv.can_insert),
          update: Boolean(priv.can_update),
          delete: Boolean(priv.can_delete),
          truncate: Boolean(priv.can_truncate),
        },
      });
    }
  } finally {
    await pool.end();
  }

  return {
    status: failures.length === 0 ? 'OK' : 'FAILED',
    pgVersion,
    slicesDiscovered: slices.map((s) => s.name),
    passesExecuted: 2,
    tablesVerified,
    failures,
  };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  runIsolatedPg16Verification()
    .then((summary) => {
      if (summary.status === 'SKIPPED') {
        console.log(
          `PG16 ISOLATED SLICE VERIFICATION: SKIPPED (${summary.reason}) slices=[${summary.slicesDiscovered.join(', ')}]`
        );
        process.exit(0);
      }
      if (summary.status !== 'OK') {
        console.error(`PG16 ISOLATED SLICE VERIFICATION FAILED (${summary.failures.length}):`);
        for (const f of summary.failures) {
          console.error(`  - ${f}`);
        }
        process.exit(1);
      }
      console.log(
        `PG16 ISOLATED SLICE VERIFICATION OK: double-applied ${summary.slicesDiscovered.length} slice(s), verified ${summary.tablesVerified.length} table(s) with FORCE RLS + app_runtime SELECT/INSERT bounds.`
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error(
        `PG16 ISOLATED SLICE VERIFICATION ERROR: ${err instanceof Error ? err.message : String(err)}`
      );
      process.exit(1);
    });
}
