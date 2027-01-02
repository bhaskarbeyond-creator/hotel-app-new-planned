/**
 * Generates engineering/blueprints/batch1-candidates.json: INTEGRATION_PENDING and live-proven
 * NOT_AVAILABLE destinations that already have all three of:
 *   (a) live PostgreSQL FORCE RLS on every bound table (queried over PG16_DSN, pg_class),
 *   (b) a mounted /api/v1/* route (prefix dispatched by server/index.ts url.startsWith / url ===),
 *   (c) a real UI panel: resolved file, no stub markers, and the destination id referenced in it.
 * Destinations with external-credential dependencies are excluded and listed with the reason.
 *
 * Usage: PG16_DSN=postgres://postgres@127.0.0.1:5432/atithi_ci npx tsx engineering/blueprints/regen-batch1-candidates.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  buildPg16BindingsFromBlueprints,
  loadManifestDestinationsFromFile,
} from '../../server/v4ManifestPromotionDryRun';
import { collectDeclaredBindings } from './batch1-route-panel-map';
import { PENDING_BLUEPRINTS } from './pendingBlueprints';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const { Client } = require('pg') as typeof import('pg');
const ROOT = process.cwd();
const OUT = 'engineering/blueprints/batch1-candidates.json';
const DSN = process.env.PG16_DSN ?? 'postgres://postgres@127.0.0.1:5432/atithi_ci';

const EXTERNAL_RE = /credential|api[ -_]?key|gateway|razorpay|payout rail|sms|whatsapp|twilio|msg91|dlt|aadhaar|digilocker|external (provider|adapter|rail)|bank (feed|api)/i;
/** Destinations configuring third-party connections; added by review, not by keyword. */
const MANUAL_EXTERNAL_EXCLUSIONS = new Set<string>(['buyer.settings.integrations']);
const STUB_RE = /coming soon|\bTODO\b|not implemented|\bstub\b/i;

function walk(dir: string, out: string[]): string[] {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(f.name) && !/\.test\./.test(f.name)) out.push(p);
  }
  return out;
}

function resolvePanel(name: string, modulePath: string | null, files: string[]): string | null {
  if (modulePath) {
    const p = path.normalize(path.join('src/navigation', modulePath));
    for (const c of [`${p}.tsx`, p, path.join(p, 'index.tsx')]) {
      if (fs.existsSync(path.join(ROOT, c)) && fs.statSync(path.join(ROOT, c)).isFile()) return c;
    }
  }
  const hits = files.filter((f) => path.basename(f, '.tsx') === name);
  return hits.length === 1 ? hits[0] : null;
}

async function main(): Promise<void> {
  const manifest = loadManifestDestinationsFromFile(ROOT);
  const candidates = manifest.filter((e) => e.deliveryStatus === 'INTEGRATION_PENDING' || e.deliveryStatus === 'NOT_AVAILABLE');
  const bindings = buildPg16BindingsFromBlueprints(ROOT);
  const declared = new Map(collectDeclaredBindings().map((d) => [d.destinationId, d]));
  const files = walk(path.join(ROOT, 'src/components'), []).concat(walk(path.join(ROOT, 'src/views'), []), walk(path.join(ROOT, 'src/ui'), []))
    .map((f) => path.relative(ROOT, f));
  const serverIndex = fs.readFileSync(path.join(ROOT, 'server/index.ts'), 'utf8');
  const prefixes = [...serverIndex.matchAll(/url\.startsWith\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
  const exacts = [...serverIndex.matchAll(/url\s*===?\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);

  const client = new Client({ connectionString: DSN });
  await client.connect();
  const live = new Map<string, boolean>();
  const rows = await client.query(
    `select n.nspname || '.' || c.relname as q, c.relforcerowsecurity as frls
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema')`,
  );
  for (const r of rows.rows) live.set(String(r.q), r.frls === true);
  await client.end();

  const rejected: Array<{ destinationId: string; reasons: string[] }> = [];
  const accepted: any[] = [];
  for (const e of candidates) {
    const reasons: string[] = [];
    const d = declared.get(e.id);
    const tables = bindings[e.id]?.tables ?? [];
    const bp = (PENDING_BLUEPRINTS as Record<string, any>)[e.id];
    const bpText = JSON.stringify(bp ?? {});

    // (a) live FORCE RLS
    if (tables.length === 0) reasons.push('NO_BOUND_TABLES');
    for (const t of tables) if (live.get(t) !== true) reasons.push(`NOT_LIVE_FORCE_RLS:${t}`);

    // (b) mounted /api/v1 route
    if (!d?.endpoint) reasons.push('NO_DECLARED_ENDPOINT');
    else {
      const mounted = prefixes.some((p) => d.endpoint!.startsWith(p)) || exacts.includes(d.endpoint);
      if (!mounted) reasons.push(`ENDPOINT_NOT_MOUNTED:${d.endpoint}`);
    }

    // (c) real non-stub panel that names the destination
    let panelFile: string | null = null;
    if (!d?.panel) reasons.push('NO_DECLARED_PANEL');
    else {
      panelFile = resolvePanel(d.panel, d.modulePath, files);
      if (!panelFile) reasons.push(`PANEL_UNRESOLVED:${d.panel}`);
      else {
        const text = fs.readFileSync(path.join(ROOT, panelFile), 'utf8');
        if (STUB_RE.test(text)) reasons.push(`PANEL_STUB_MARKER:${panelFile}`);
        if (!text.includes(e.id)) reasons.push(`PANEL_DOES_NOT_NAME_DESTINATION:${panelFile}`);
      }
    }

    // external-credential dependency
    const extHit = (bpText.match(EXTERNAL_RE) ?? e.id.match(EXTERNAL_RE) ?? [])[0];
    if (extHit) reasons.push(`EXTERNAL_CREDENTIAL_DEPENDENCY:${extHit.toLowerCase()}`);
    // Manual exclusion (keyword screen cannot see it): settings whose purpose is configuring third-party connections.
    if (MANUAL_EXTERNAL_EXCLUSIONS.has(e.id)) reasons.push('EXTERNAL_CREDENTIAL_DEPENDENCY:manual-third-party-integration-settings');

    if (reasons.length) { rejected.push({ destinationId: e.id, reasons }); continue; }
    accepted.push({
      destinationId: e.id,
      surface: e.surface,
      moduleId: e.moduleId,
      label: e.label,
      currentDeliveryStatus: e.deliveryStatus,
      blueprintPriority: bp?.priority ?? null,
      pg16Tables: tables,
      apiEndpoint: d!.endpoint,
      panel: d!.panel,
      panelFile,
      declaredIn: d!.source,
    });
  }

  const statusRank = (s: string) => (s === 'INTEGRATION_PENDING' ? 0 : 1);
  const prioRank = (p: string | null) => ({ P0: 0, P1: 1, P2: 2, P3: 3 } as Record<string, number>)[p ?? ''] ?? 9;
  accepted.sort((a, b) =>
    statusRank(a.currentDeliveryStatus) - statusRank(b.currentDeliveryStatus) ||
    prioRank(a.blueprintPriority) - prioRank(b.blueprintPriority) ||
    a.pg16Tables.length - b.pg16Tables.length ||
    a.destinationId.localeCompare(b.destinationId));
  accepted.forEach((a, i) => { a.rank = i + 1; });

  const reasonCounts: Record<string, number> = {};
  for (const r of rejected) for (const x of r.reasons) { const k = x.split(':')[0]; reasonCounts[k] = (reasonCounts[k] ?? 0) + 1; }
  const doc = {
    schema: 'ATITHIOPS_V4_BATCH1_STUB_TO_WIRED_CANDIDATES_V1',
    generatedBy: 'engineering/blueprints/regen-batch1-candidates.ts',
    criteria: {
      a: 'every bound table exists in the live PostgreSQL catalog with FORCE ROW LEVEL SECURITY',
      b: 'endpoint dispatched by a url.startsWith / url === route in server/index.ts',
      c: 'panel file resolved, no stub markers (coming soon / TODO / not implemented / stub), destination id named in the file',
      d: 'no external-credential dependency (keyword screen of blueprint entry and id)',
    },
    counts: {
      considered: candidates.length,
      integrationPending: candidates.filter((c) => c.deliveryStatus === 'INTEGRATION_PENDING').length,
      notAvailable: candidates.filter((c) => c.deliveryStatus === 'NOT_AVAILABLE').length,
      accepted: accepted.length,
      rejected: rejected.length,
      rejectedByReason: reasonCounts,
    },
    candidates: accepted,
    rejected,
  };
  fs.writeFileSync(path.join(ROOT, OUT), JSON.stringify(doc, null, 1) + '\n');
  console.log(JSON.stringify(doc.counts));
}

main().catch((err) => { console.error(err); process.exit(1); });
