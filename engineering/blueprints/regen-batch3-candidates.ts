/**
 * Generates engineering/blueprints/batch3-candidates.json (Batch 3 = same gates as Batch 2, minus Batch 1 and Batch 2): destinations NOT in batch1-candidates.json that are
 * INTEGRATION_PENDING or NOT_AVAILABLE and satisfy:
 *   (a) every bound table exists in the live PostgreSQL catalog with FORCE ROW LEVEL SECURITY,
 *   (b) the declared API endpoint is dispatched by server/index.ts (url.startsWith / url ===),
 *   (c) the declared panel resolves to a real .tsx file with no stub markers and exports the panel symbol.
 * Recorded, not required: whether the panel file names the destination id (needs a shell mount if not).
 * Excluded: external-credential dependencies (keyword screen over the blueprint, EXCEPT securityTaint, which
 * lists prohibitions such as "zero raw Aadhaar echoes" and is not a dependency; plus a manual list).
 *
 * Batch 3: excludes batch1 (32) and batch2 (14). Usage: PG16_DSN=postgres://postgres@127.0.0.1:5432/atithi_ci npx tsx engineering/blueprints/regen-batch2-candidates.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildPg16BindingsFromBlueprints, loadManifestDestinationsFromFile } from '../../server/v4ManifestPromotionDryRun';
import { collectDeclaredBindings } from './batch1-route-panel-map';
import { BATCH2_DESTINATION_IDS } from '../../server/v4FinalAgencyOpsApi';
import { BUYER_HOME_DESTINATION_IDS, BUYER_BOOKING_DESTINATION_IDS } from '../../server/v4FinalBuyerOpsApi';
import { EXT038_DESTINATION_MAP } from '../../server/remainingOps038Api';

/**
 * Gate (f): a REAL write route must accept this destination, and the candidate's read endpoint must be that
 * route's own family. Otherwise the marker cannot be seeded through HTTP and read back on the candidate endpoint.
 */
function seedRouteFor(destinationId: string, endpoint: string): string | null {
  if (EXT038_DESTINATION_MAP[destinationId]) return '/api/v1/ext-038/records';
  if (endpoint.startsWith('/api/v1/final-ops/agency/') && (BATCH2_DESTINATION_IDS as readonly string[]).includes(destinationId)) return '/api/v1/final-ops/agency/events';
  if (endpoint === '/api/v1/final-ops/buyer/home' && (BUYER_HOME_DESTINATION_IDS as readonly string[]).includes(destinationId)) return '/api/v1/final-ops/buyer/access-events';
  if (endpoint === '/api/v1/final-ops/buyer/bookings' && (BUYER_BOOKING_DESTINATION_IDS as readonly string[]).includes(destinationId)) return '/api/v1/final-ops/buyer/commercial-terms';
  return null;
}
import { PENDING_BLUEPRINTS } from './pendingBlueprints';

const require = createRequire(path.join(process.cwd(), 'package.json'));
const { Client } = require('pg') as typeof import('pg');
const ROOT = process.cwd();
const OUT = 'engineering/blueprints/batch3-candidates.json';
const EXCLUDED_FILES = ['engineering/blueprints/batch1-candidates.json', 'engineering/blueprints/batch2-candidates.json'];
const EVIDENCE = 'engineering/blueprints/pg16-not-available-binding-evidence.json';
const DSN = process.env.PG16_DSN ?? 'postgres://postgres@127.0.0.1:5432/atithi_ci';

const EXTERNAL_RE = /credential|api[ -_]?key|gateway|razorpay|payout rail|sms|whatsapp|twilio|msg91|dlt|aadhaar|digilocker|external (provider|adapter|rail)|bank (feed|api)/i;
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
  const batch1 = new Set<string>(
    EXCLUDED_FILES.flatMap((f) =>
      (JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')) as { candidates: Array<{ destinationId: string }> }).candidates.map((c) => c.destinationId),
    ),
  );
  const evidence = new Map<string, boolean>(
    (JSON.parse(fs.readFileSync(path.join(ROOT, EVIDENCE), 'utf8')) as { destinations: Array<{ destinationId: string; provenLive: boolean }> })
      .destinations.map((d) => [d.destinationId, d.provenLive === true]),
  );
  const manifest = loadManifestDestinationsFromFile(ROOT);
  const candidates = manifest.filter((e) => (e.deliveryStatus === 'INTEGRATION_PENDING' || e.deliveryStatus === 'NOT_AVAILABLE') && !batch1.has(e.id));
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
    // securityTaint lists prohibitions ("zero raw Aadhaar echoes"), not dependencies. Screen everything else.
    const bpText = JSON.stringify(bp ?? {}, (k, v) => (k === 'securityTaint' ? undefined : v));

    if (tables.length === 0) reasons.push('NO_BOUND_TABLES');
    for (const t of tables) if (live.get(t) !== true) reasons.push(`NOT_LIVE_FORCE_RLS:${t}`);

    if (!d?.endpoint) reasons.push('NO_DECLARED_ENDPOINT');
    else {
      const mounted = prefixes.some((p) => d.endpoint!.startsWith(p)) || exacts.includes(d.endpoint);
      if (!mounted) reasons.push(`ENDPOINT_NOT_MOUNTED:${d.endpoint}`);
    }

    let panelFile: string | null = null;
    let panelNamesDestination = false;
    if (!d?.panel) reasons.push('NO_DECLARED_PANEL');
    else {
      panelFile = resolvePanel(d.panel, d.modulePath, files);
      if (!panelFile) reasons.push(`PANEL_UNRESOLVED:${d.panel}`);
      else {
        const text = fs.readFileSync(path.join(ROOT, panelFile), 'utf8');
        if (STUB_RE.test(text)) reasons.push(`PANEL_STUB_MARKER:${panelFile}`);
        if (!new RegExp(`export\\s+(default\\s+)?(function|const|class)\\s+${d.panel}\\b|export\\s*\\{[^}]*\\b${d.panel}\\b`).test(text)) {
          reasons.push(`PANEL_EXPORT_MISSING:${d.panel}`);
        }
        panelNamesDestination = text.includes(e.id);
      }
    }

    const extHit = (bpText.match(EXTERNAL_RE) ?? e.id.match(EXTERNAL_RE) ?? [])[0];
    if (extHit) reasons.push(`EXTERNAL_CREDENTIAL_DEPENDENCY:${extHit.toLowerCase()}`);
    if (MANUAL_EXTERNAL_EXCLUSIONS.has(e.id)) reasons.push('EXTERNAL_CREDENTIAL_DEPENDENCY:manual-third-party-integration-settings');

    if (evidence.has(e.id) && evidence.get(e.id) !== true) reasons.push('EVIDENCE_NOT_PROVEN_LIVE');
    const endpointForSeed = d?.endpoint ?? '';
    const seedRoute = seedRouteFor(e.id, endpointForSeed);
    if (!seedRoute) reasons.push(`NO_REAL_SEED_WRITE_ROUTE:${endpointForSeed || 'no-endpoint'}`);
    if (reasons.length) { rejected.push({ destinationId: e.id, reasons }); continue; }
    accepted.push({
      destinationId: e.id,
      evidenceProvenLive: evidence.get(e.id) === true,
      seedRoute,
      evidenceSource: evidence.has(e.id) ? 'pg16-not-available-binding-evidence.json' : 'not-in-evidence (INTEGRATION_PENDING)',
      surface: e.surface,
      moduleId: e.moduleId,
      label: e.label,
      currentDeliveryStatus: e.deliveryStatus,
      blueprintPriority: bp?.priority ?? null,
      pg16Tables: tables,
      apiEndpoint: d!.endpoint,
      panel: d!.panel,
      panelFile,
      panelNamesDestination,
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
    schema: 'ATITHIOPS_V4_BATCH3_CANDIDATES_V1',
    generatedBy: 'engineering/blueprints/regen-batch3-candidates.ts',
    criteria: {
      a: 'every bound table exists in the live PostgreSQL catalog with FORCE ROW LEVEL SECURITY',
      b: 'declared endpoint dispatched by a url.startsWith / url === route in server/index.ts',
      c: 'declared panel resolves to a non-stub .tsx that exports the panel symbol (panelNamesDestination recorded, not required)',
      d: 'no external-credential dependency; disjoint from batch1-candidates.json and batch2-candidates.json',
      f: 'a real write route accepts the destination and the read endpoint is that route family (seedRouteFor)',
      e: 'recorded: evidenceProvenLive from pg16-not-available-binding-evidence.json (cross-check of the live catalog)',
    },
    counts: {
      considered: candidates.length,
      accepted: accepted.length,
      acceptedPanelNamesDestination: accepted.filter((a) => a.panelNamesDestination).length,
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
