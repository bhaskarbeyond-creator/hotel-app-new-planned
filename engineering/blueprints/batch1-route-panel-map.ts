/**
 * Extracts declared (destination -> panel, API endpoint) bindings from the isolated navigation
 * binding modules. Input to engineering/blueprints/regen-batch1-candidates.ts. Read-only.
 */
import fs from 'node:fs';
import * as EXT038 from '../../src/navigation/remaining038Bindings';
import * as BATCH1 from '../../src/navigation/v4FinalBatch1';
import * as BATCH2 from '../../src/navigation/v4FinalBatch2';
import * as FIN09A from '../../src/navigation/v4Finance09aBindings';
import * as BATCH3 from '../../src/navigation/v4FinalBatch3';
import * as CHUNKC from '../../src/navigation/v4WiredChunkC';
import * as GOV034 from '../../src/navigation/v4Governance034MountedBindings';
import * as H2 from '../../src/navigation/v4StandbyH2MountedBindings';

export interface DeclaredBinding {
  readonly destinationId: string;
  readonly source: string;
  readonly panel: string | null;
  readonly endpoint: string | null;
  readonly modulePath: string | null;
}

export function collectDeclaredBindings(): DeclaredBinding[] {
  const out = new Map<string, DeclaredBinding>();
  const put = (b: DeclaredBinding) => {
    const prev = out.get(b.destinationId);
    out.set(b.destinationId, {
      destinationId: b.destinationId,
      source: prev ? `${prev.source}+${b.source}` : b.source,
      panel: prev?.panel ?? b.panel,
      endpoint: prev?.endpoint ?? b.endpoint,
      modulePath: prev?.modulePath ?? b.modulePath,
    });
  };
  const fromFlat = (source: string, rows: ReadonlyArray<any>) => {
    for (const x of rows) {
      const id = (x.destination ?? x).id ?? x.destinationId;
      put({
        destinationId: id,
        source,
        panel: x.panelKey ?? x.panelComponent ?? x.panelName ?? x.panelId ?? x.panel ?? null,
        endpoint: x.apiEndpoint ?? x.resource ?? null,
        modulePath: x.modulePath ?? null,
      });
    }
  };
  fromFlat('ext038', EXT038.EXT038_BINDINGS as ReadonlyArray<any>);
  fromFlat('batch1', BATCH1.V4_FINAL_BATCH1_DESTINATIONS as ReadonlyArray<any>);
  fromFlat('batch2', BATCH2.V4_FINAL_BATCH2_AGENCY_DESTINATIONS as ReadonlyArray<any>);
  fromFlat('fin09a', FIN09A.V4_FINANCE_09A_DESTINATIONS as ReadonlyArray<any>);
  fromFlat('batch3', BATCH3.V4_FINAL_BATCH3_BINDINGS as ReadonlyArray<any>);
  fromFlat('chunkC', CHUNKC.V4_WIRED_CHUNK_C_ENTRIES as any[]);
  fromFlat('gov034', GOV034.GOVERNANCE034_BINDINGS as ReadonlyArray<any>);
  fromFlat('h2', H2.H2_MOUNTED_BINDINGS as ReadonlyArray<any>);
  return [...out.values()].sort((a, b) => a.destinationId.localeCompare(b.destinationId));
}

if (process.argv[1] && process.argv[1].endsWith('batch1-route-panel-map.ts')) {
  const rows = collectDeclaredBindings();
  fs.writeFileSync('/tmp/declared-bindings.json', JSON.stringify(rows, null, 1));
  console.log(`declared=${rows.length} withEndpoint=${rows.filter((r) => r.endpoint).length} withPanel=${rows.filter((r) => r.panel).length}`);
}
