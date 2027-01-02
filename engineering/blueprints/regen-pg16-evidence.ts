/**
 * Regenerates engineering/blueprints/pg16-not-available-binding-evidence.json.
 *
 * Source of truth for each NOT_AVAILABLE destination:
 *   - live PostgreSQL catalog (pg_class.relrowsecurity / relforcerowsecurity), queried over PG16_DSN
 *   - bindings built by the same server code the dry-run uses (buildPg16BindingsFromBlueprints)
 *   - static CREATE TABLE scan of db/migrations and db/migration-slices (where each table is created)
 *
 * Usage (requires a reachable PostgreSQL 16 with the migrations replayed):
 *   PG16_DSN=postgres://postgres@127.0.0.1:5432/atithi_ci npx tsx engineering/blueprints/regen-pg16-evidence.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  buildPg16BindingsFromBlueprints,
  loadManifestDestinationsFromFile,
} from '../../server/v4ManifestPromotionDryRun';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const { Client } = require('pg') as typeof import('pg');

const ROOT = process.cwd();
const OUT = 'engineering/blueprints/pg16-not-available-binding-evidence.json';
const DSN = process.env.PG16_DSN ?? 'postgres://postgres@127.0.0.1:5432/atithi_ci';

function staticCreatedIn(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const re = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(/gi;
  for (const dir of ['db/migrations', 'db/migration-slices']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith('.sql')).sort()) {
      const rel = `${dir}/${f}`;
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const key = `${m[1]}.${m[2]}`.toLowerCase();
        out.set(key, [...(out.get(key) ?? []), rel]);
      }
    }
  }
  return out;
}

async function main(): Promise<void> {
  const manifest = loadManifestDestinationsFromFile(ROOT);
  const notAvailable = manifest.filter((e) => e.deliveryStatus === 'NOT_AVAILABLE');
  const bindings = buildPg16BindingsFromBlueprints(ROOT);
  const created = staticCreatedIn();

  const client = new Client({ connectionString: DSN });
  await client.connect();
  const liveTables = new Map<string, { forceRls: boolean; rls: boolean }>();
  const rows = await client.query(
    `select n.nspname || '.' || c.relname as q, c.relrowsecurity as rls, c.relforcerowsecurity as frls
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema')`,
  );
  for (const r of rows.rows) liveTables.set(String(r.q), { forceRls: r.frls === true, rls: r.rls === true });
  const serverVersion = (await client.query('show server_version')).rows[0].server_version as string;
  await client.end();

  const destinations = notAvailable.map((e) => {
    const b = bindings[e.id];
    const cited = b?.migrationId ?? null;
    const citedOnDisk = cited ? fs.existsSync(path.join(ROOT, cited)) : false;
    const tables = (b?.tables ?? []).map((t) => {
      const live = liveTables.get(t);
      return {
        table: t,
        liveExists: live !== undefined,
        liveForcedRls: live?.forceRls === true,
        createdIn: created.get(t) ?? [],
      };
    });
    const provenLive = tables.length > 0 && tables.every((t) => t.liveExists && t.liveForcedRls);
    return { destinationId: e.id, citedMigration: cited, citedMigrationOnDisk: citedOnDisk, provenLive, tables };
  });

  const doc = {
    schema: 'ATITHIOPS_V4_PG16_NOT_AVAILABLE_BINDING_EVIDENCE_V2',
    generatedBy: 'engineering/blueprints/regen-pg16-evidence.ts',
    liveDatabase: { engine: 'PostgreSQL', version: serverVersion, migrationOrder: 'CI order (.github/workflows/ci.yml) plus 034-038 prefix loop over db/migrations and db/migration-slices' },
    method:
      'Per bound table: schema-qualified pg_class lookup in the live catalog (relforcerowsecurity). createdIn is a static CREATE TABLE scan of the migration files. provenLive requires every bound table to exist with FORCE RLS.',
    summary: {
      notAvailable: destinations.length,
      provenLive: destinations.filter((d) => d.provenLive).length,
      blockedByMissingOrNonForcedTable: destinations.filter((d) => !d.provenLive).length,
    },
    destinations,
  };
  fs.writeFileSync(path.join(ROOT, OUT), JSON.stringify(doc, null, 1) + '\n');
  console.log(JSON.stringify(doc.summary));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
