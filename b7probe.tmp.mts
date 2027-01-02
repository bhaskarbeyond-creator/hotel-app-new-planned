import { NAVIGATION_MODULES_BY_SURFACE } from './src/navigation/manifest.ts';
import { getVisibleRailModules, getMobileDockItems } from './src/navigation/selectors.ts';

type Row = { id: string; label: string; legacyTabId?: string; deliveryStatus: string; verificationStatus: string; backendStatus?: string };
const rows: Row[] = [];
const bySurface = NAVIGATION_MODULES_BY_SURFACE as unknown as Record<string, Array<{ group: string; destinations: Row[] }>>;
for (const surface of Object.keys(bySurface)) {
  for (const mod of bySurface[surface]) {
    for (const d of mod.destinations) rows.push({ ...d, label: d.label, legacyTabId: d.legacyTabId });
  }
}
const seen = new Map<string, Row>();
for (const r of rows) if (!seen.has(r.id)) seen.set(r.id, r);
const uniq = [...seen.values()];
console.log('TOTAL rows', rows.length, 'unique', uniq.length);

const census = new Map<string, number>();
for (const r of uniq) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
console.log('CENSUS', JSON.stringify(Object.fromEntries(census)));
console.log('VERIFIED', uniq.filter((r) => r.verificationStatus === 'VERIFIED').length);

const B7 = ['buyer.disputes.patterns', 'agency.reliability.metrics', 'agency.reliability.variance', 'worker.shift.summary', 'worker.schedule.reminders'];
for (const id of B7) {
  const r = uniq.find((x) => x.id === id);
  console.log('B7', id, r ? `${r.deliveryStatus}/${r.verificationStatus}/${r.backendStatus} legacyTabId=${r.legacyTabId} label=${JSON.stringify(r.label)}` : 'MISSING');
}
console.log('PROMOTED (legacyTabId===id)', uniq.filter((r) => r.legacyTabId === r.id).length);

const roles = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER', 'PUBLIC'] as const;
let sum = 0;
for (const role of roles) {
  const mods = getVisibleRailModules(role as never) as unknown as Array<{ group: string; destinations: Row[] }>;
  const ids = mods.flatMap((m) => m.destinations.map((d) => d.id));
  const promoted = mods.flatMap((m) => m.destinations.filter((d) => d.legacyTabId === d.id).map((d) => `${m.group}|${d.id}|${d.label}`));
  const b7 = promoted.filter((p) => B7.some((x) => p.endsWith(x)));
  sum += ids.length;
  console.log(`RAIL ${role} total=${ids.length} promoted=${promoted.length} batch7=${b7.length}`);
  for (const p of b7) console.log('     B7>', p);
  const dock = getMobileDockItems(role as never) as unknown as Array<{ id: string; isMore?: boolean; label?: string }>;
  console.log(`     DOCK ${role}: ${dock.map((d) => `${d.id}${d.isMore ? '(More)' : ''}`).join(', ')}`);
  const inDock = new Set(dock.filter((d) => !d.isMore).map((d) => d.id));
  const unreachable = promoted.filter((p) => !inDock.has(p.split('|')[1]));
  const drawer = dock.some((d) => d.isMore);
  console.log(`     drawer=${drawer} unreachableIfNoDrawer=${drawer ? 0 : unreachable.length}`);
  if (!drawer && unreachable.length) for (const u of unreachable) console.log('       UNREACH>', u);
}
console.log('SUM rail totals across roles', sum);
