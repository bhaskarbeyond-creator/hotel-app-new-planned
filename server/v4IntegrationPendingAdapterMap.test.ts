import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_PAN_INDIA_DESTINATION_IDS,
  GM25_DESTINATION_IDS,
  PUBLIC_DESTINATION_IDS,
} from '../src/domain/gm25/gm25L10nKeys';
import {
  ALLOWED_OPERATIONAL_ROLES,
  EXPECTED_BRIDGE_DESTINATION_COUNT,
  INTEGRATION_PENDING_ADAPTER_MAP,
  getAdapterEntriesByGapTag,
  getAdapterEntriesByRole,
  getAdapterEntry,
  summarizeAdapterGapCounts,
  validateIntegrationPendingAdapterMap,
  type IntegrationPendingAdapterEntry,
} from './v4IntegrationPendingAdapterMap';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

test('[BRIDGE-01] Adapter map is zero-dependency pure TypeScript with zero external imports or paise float math', () => {
  const src = fs.readFileSync(
    path.join(REPO_ROOT, 'server', 'v4IntegrationPendingAdapterMap.ts'),
    'utf8'
  );
  assert.equal(/^\s*import\s/m.test(src), false, 'Expected zero runtime imports');
  assert.equal(/\brequire\s*\(/.test(src), false, 'Expected zero require() calls');
  assert.equal(/\bNumber\s*\([^)]*paise/i.test(src), false, 'Expected zero Number() on *_paise');
  assert.equal(/\bSYSTEM\b/.test(src), true); // Only inside validation rejection check, never in allowedRoles
});

test('[BRIDGE-02] Maps exact 35 unique destinations matching ALL_PAN_INDIA_DESTINATION_IDS (25 GM25 + 10 Public)', () => {
  assert.equal(EXPECTED_BRIDGE_DESTINATION_COUNT, 35);
  assert.equal(INTEGRATION_PENDING_ADAPTER_MAP.length, 35);

  const validation = validateIntegrationPendingAdapterMap();
  assert.deepEqual(validation, { ok: true, errors: [] });

  const mappedIds = INTEGRATION_PENDING_ADAPTER_MAP.map((e) => e.destinationId);
  assert.equal(new Set(mappedIds).size, 35);
  assert.deepEqual(mappedIds, [...ALL_PAN_INDIA_DESTINATION_IDS]);

  const gm25Count = INTEGRATION_PENDING_ADAPTER_MAP.filter(
    (e) => e.group === 'GM25_OPERATIONAL'
  ).length;
  const publicCount = INTEGRATION_PENDING_ADAPTER_MAP.filter(
    (e) => e.group === 'PUBLIC_PORTAL'
  ).length;
  assert.equal(gm25Count, GM25_DESTINATION_IDS.length);
  assert.equal(publicCount, PUBLIC_DESTINATION_IDS.length);
});

test('[BRIDGE-03] Enforces strict 4-role RBAC (ADMIN/BUYER/AGENCY/WORKER only) with ZERO SYSTEM role', () => {
  const allowedSet = new Set<string>(ALLOWED_OPERATIONAL_ROLES);
  assert.deepEqual([...allowedSet].sort(), ['ADMIN', 'AGENCY', 'BUYER', 'WORKER']);

  for (const entry of INTEGRATION_PENDING_ADAPTER_MAP) {
    assert.ok(entry.allowedRoles.length > 0, `${entry.destinationId} must allow >= 1 role`);
    for (const role of entry.allowedRoles) {
      assert.notEqual(role as string, 'SYSTEM', `${entry.destinationId} must never allow SYSTEM`);
      assert.ok(allowedSet.has(role), `${entry.destinationId} has invalid role ${role}`);
    }
  }

  assert.equal(getAdapterEntriesByRole('ADMIN').length, 35);
  assert.ok(getAdapterEntriesByRole('BUYER').length >= 10);
  assert.ok(getAdapterEntriesByRole('AGENCY').length >= 10);
  assert.ok(getAdapterEntriesByRole('WORKER').length >= 5);
});

test('[BRIDGE-04] Every mapped serverSourceFile & httpPath segment exists verbatim in server/', () => {
  const fileCache = new Map<string, string>();
  const readServerFile = (relPath: string): string => {
    const cached = fileCache.get(relPath);
    if (cached !== undefined) return cached;
    const absPath = path.join(REPO_ROOT, relPath);
    assert.equal(fs.existsSync(absPath), true, `Missing serverSourceFile: ${relPath}`);
    const content = fs.readFileSync(absPath, 'utf8');
    fileCache.set(relPath, content);
    return content;
  };

  for (const entry of INTEGRATION_PENDING_ADAPTER_MAP) {
    const src = readServerFile(entry.serverSourceFile);
    assert.ok(entry.httpPath.startsWith('/api/'), `${entry.destinationId} invalid path`);

    // Verify either full prefix or final concrete resource segment appears in the router/adapter file
    const segments = entry.httpPath
      .split('/')
      .filter((seg) => seg && !seg.startsWith(':'));
    const tail = segments[segments.length - 1];
    if (entry.serverSourceFile === 'server/gm25/gm25EpfoEsicAdapter.ts') {
      assert.ok(src.includes('PROVIDER_UNCONFIGURED'));
      const vaultSrc = readServerFile('server/waveMApi.ts');
      assert.ok(vaultSrc.includes('compliance-vault'));
    } else if (entry.serverSourceFile === 'server/gm25/gm25AtomicSettlementService.ts') {
      // The settlements resource is implemented via the atomic-settlement
      // savepoint (settlement rows flow through settlement_id columns).
      assert.ok(src.includes('sp_gm25_atomic_settlement'));
      const ledgerSrc = readServerFile('server/waveNApi.ts');
      assert.ok(ledgerSrc.includes('payout-ledger'));
    } else {
      assert.ok(
        src.includes(tail),
        `${entry.destinationId}: expected "${tail}" in ${entry.serverSourceFile}`
      );
    }
  }
});

test('[BRIDGE-05] Every non-null zodSchemaRef resolves to a real exported Zod schema symbol in src/domain/', () => {
  const fileCache = new Map<string, string>();

  for (const entry of INTEGRATION_PENDING_ADAPTER_MAP) {
    if (entry.gapTag === 'MISSING_DTO') {
      assert.equal(entry.zodSchemaRef, null, `${entry.destinationId} MISSING_DTO must have null zodSchemaRef`);
      continue;
    }

    if (entry.zodSchemaRef === null) {
      assert.notEqual(
        entry.gapTag,
        'MOUNTED_MATCHED',
        `${entry.destinationId} MOUNTED_MATCHED cannot have null zodSchemaRef`
      );
      continue;
    }

    const parts = entry.zodSchemaRef.split('#');
    assert.equal(parts.length, 2, `${entry.destinationId} malformed zodSchemaRef: ${entry.zodSchemaRef}`);
    const [relFile, symbolName] = parts;
    assert.ok(relFile.startsWith('src/domain/'), `${entry.destinationId} schema must live in src/domain/`);

    let src = fileCache.get(relFile);
    if (src === undefined) {
      const absPath = path.join(REPO_ROOT, relFile);
      assert.equal(fs.existsSync(absPath), true, `Missing Zod schema file: ${relFile}`);
      src = fs.readFileSync(absPath, 'utf8');
      fileCache.set(relFile, src);
    }

    const exportRegex = new RegExp(`export\\s+const\\s+${symbolName}\\b`);
    assert.equal(
      exportRegex.test(src),
      true,
      `${entry.destinationId}: exported symbol "${symbolName}" not found in ${relFile}`
    );
  }
});

test('[BRIDGE-06] Honest gapTag breakdown covers MOUNTED_MATCHED, PATH_MISMATCH, MISSING_DTO, and EXTERNAL_503', () => {
  const summary = summarizeAdapterGapCounts();
  assert.equal(summary.total, 35);
  assert.equal(
    summary.MOUNTED_MATCHED + summary.PATH_MISMATCH + summary.MISSING_DTO + summary.EXTERNAL_503,
    35
  );
  assert.ok(summary.MOUNTED_MATCHED >= 10);
  assert.ok(summary.PATH_MISMATCH >= 10);
  assert.ok(summary.MISSING_DTO >= 5);
  assert.equal(summary.EXTERNAL_503, 2);

  assert.equal(getAdapterEntry('agency.vault.pf-esic')?.gapTag, 'EXTERNAL_503');
  assert.equal(getAdapterEntry('agency.settlements.summary')?.gapTag, 'EXTERNAL_503');
  assert.equal(getAdapterEntriesByGapTag('EXTERNAL_503').length, 2);
  assert.equal(getAdapterEntry('nonexistent.destination'), null);
});

test('[BRIDGE-07] validateIntegrationPendingAdapterMap rejects SYSTEM role, duplicate IDs, wrong count, and mismatched schema tags', () => {
  const cloned: IntegrationPendingAdapterEntry[] = INTEGRATION_PENDING_ADAPTER_MAP.map((e) => ({ ...e }));
  cloned[0] = {
    ...cloned[0],
    allowedRoles: ['BUYER', 'SYSTEM' as unknown as 'ADMIN'],
  };
  const systemRes = validateIntegrationPendingAdapterMap(cloned);
  assert.equal(systemRes.ok, false);
  assert.ok(systemRes.errors.some((msg) => msg.includes('forbidden or unknown role SYSTEM')));

  const missingDtoBad: IntegrationPendingAdapterEntry[] = INTEGRATION_PENDING_ADAPTER_MAP.map((e) =>
    e.destinationId === 'worker.schedule.offers'
      ? { ...e, zodSchemaRef: 'src/domain/waveKClient.ts#workerShiftsResponseSchema' }
      : e
  );
  const dtoRes = validateIntegrationPendingAdapterMap(missingDtoBad);
  assert.equal(dtoRes.ok, false);
  assert.ok(dtoRes.errors.some((msg) => msg.includes('MISSING_DTO must set zodSchemaRef to null')));

  const shortRes = validateIntegrationPendingAdapterMap(INTEGRATION_PENDING_ADAPTER_MAP.slice(0, 34));
  assert.equal(shortRes.ok, false);
  assert.ok(shortRes.errors.some((msg) => msg.includes('Expected exact 35 destinations')));
});
