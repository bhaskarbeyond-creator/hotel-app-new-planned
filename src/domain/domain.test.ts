/**
 * Node.js native test runner adapter for AtithiOps V14.2
 * (46 pure-domain assertions + 1 Node repository hygiene test = 47 tests).
 * Run with: npx tsx --test src/domain/domain.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runAllV122Tests } from './testSuite';

const results = runAllV122Tests();
for (const r of results) {
  test(`[${r.id}] ${r.category}: ${r.name}`, () => {
    assert.equal(r.passed, true, r.error ?? 'Assertion failed');
  });
}

test('[T-HYG-01] V14.2 Hygiene: [P0-09/D-02/D-10/D-15/D-18] No fake GO/10-of-10 claims, dead deps removed, no __dirname, BL-12 honest', () => {
  const root = path.resolve(import.meta.dirname, '../..');

  // 1. UI views must not contain hardcoded self-awarded GO / 10.0/10 claims
  const viewsDir = path.join(root, 'src/views');
  for (const file of fs.readdirSync(viewsDir).filter((f) => f.endsWith('.tsx'))) {
    const content = fs.readFileSync(path.join(viewsDir, file), 'utf8');
    assert.equal(/UNANIMOUS GO|GO FOR PRODUCTION|10\.0\/10/.test(content), false, `Forbidden claim found in src/views/${file}`);
  }

  // 2. D-10: Dead deps removed & metadata.json does not claim server-side Gemini API
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(Boolean(pkg.dependencies?.express), false, 'Unused express dependency still present');
  assert.equal(Boolean(pkg.dependencies?.['@google/genai']), false, 'Unused @google/genai dependency still present');
  assert.equal(Boolean(pkg.devDependencies?.['@types/express']), false, 'Unused @types/express devDependency still present');
  const metadata = JSON.parse(fs.readFileSync(path.join(root, 'metadata.json'), 'utf8')) as {
    majorCapabilities?: string[];
  };
  assert.equal(
    (metadata.majorCapabilities ?? []).includes('MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API'),
    false,
    'metadata.json falsely claims MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API'
  );

  // 3. D-15: BL-12 must not claim localStorage persistence
  const specs = fs.readFileSync(path.join(root, 'src/data/v122Specs.ts'), 'utf8');
  const bl12Line = specs.split('\n').find((line) => line.includes("id: 'BL-12'")) ?? '';
  assert.ok(bl12Line.includes('no localStorage persistence'), 'BL-12 must honestly note no localStorage persistence');

  // 4. D-18: vite.config.ts uses import.meta.dirname instead of __dirname
  const viteCfg = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  assert.equal(viteCfg.includes('__dirname'), false, 'vite.config.ts still references __dirname');
  assert.ok(viteCfg.includes('import.meta.dirname'), 'vite.config.ts should use import.meta.dirname');

  // 5. D-02: .env.example includes app_runtime search_path role contract
  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  assert.ok(
    envExample.includes('ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;'),
    '.env.example missing app_runtime search_path contract'
  );
});

test('[T-SQL-03] V14.3 P0 Fix: [D-19] Committed journal entries are sealed via created_xid xid8 and BEFORE INSERT trigger', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const sql = fs.readFileSync(path.join(root, 'src/data/sqlSchema.ts'), 'utf8');
  assert.ok(sql.includes('created_xid     xid8 NOT NULL DEFAULT pg_current_xact_id()'), 'Missing created_xid column');
  assert.ok(sql.includes('CREATE FUNCTION guard_journal_line_same_tx()'), 'Missing guard_journal_line_same_tx()');
  assert.ok(sql.includes('CREATE TRIGGER trg_journal_line_same_tx'), 'Missing trg_journal_line_same_tx trigger');
  assert.ok(sql.includes('already committed and sealed'), 'Missing sealed journal exception message');
});

test('[T-SQL-04] V14.3 P1 Fix: [D-17] Persistent webhook_events table enforces PK replay guard, signature_verified, and RLS', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const sql = fs.readFileSync(path.join(root, 'src/data/sqlSchema.ts'), 'utf8');
  assert.ok(sql.includes('CREATE TABLE atithi_v14.webhook_events'), 'Missing webhook_events table');
  assert.ok(sql.includes('PRIMARY KEY (tenant_id, provider, provider_event_id)'), 'Missing webhook replay PK');
  assert.ok(sql.includes('signature_verified  BOOLEAN NOT NULL CHECK (signature_verified = true)'), 'Missing signature_verified check');
  assert.ok(sql.includes("'webhook_events'"), 'webhook_events missing from RLS array');
});

test('[T-FIN-03] V14.3 P1 Fix: [D-13] GST collected tracks actual cash receipt delay separately from invoiced GST', async () => {
  const { v14CashFlowValley } = await import('./v13Engine');
  const delayed = v14CashFlowValley({ collectionDelayMonths: 1 });
  assert.ok(delayed.rows[0].gstInvoicedLiabilityPaise > 0, 'Month 1 must record invoiced GST');
  assert.equal(delayed.rows[0].gstCollectedLiabilityPaise, 0, 'Month 1 must record 0 collected GST under 1-month delay');
  assert.ok(delayed.rows[1].gstCollectedLiabilityPaise > 0, 'Month 2 must record Month 1 GST as collected');
  assert.ok(delayed.closingGstInvoicedPaise > delayed.closingGstCollectedPaise, 'Closing invoiced GST must exceed collected GST under 1-month delay');
});

test('[T-WF-01] Wireframes: 20→18→20 shortage flow replaces no-shows with linked rows and verifies 20/20', async () => {
  const wf = await import('./wireframes');
  let s = wf.createInitialWireframeState();
  const assign = wf.assignCrewToBooking(s, 'EVT-204', 20);
  assert.equal(assign.ok, true);
  s = assign.state;
  assert.equal(wf.getBookingHeadcountSummary(s, 'EVT-204').activeAssigned, 20);

  // 18 arrive, 2 marked NO_SHOW -> shortage alert = 2
  const arrive = wf.markCrewArrivedAndNoShows(s, 'EVT-204', 2);
  assert.equal(arrive.ok, true);
  s = arrive.state;
  const duringShortage = wf.getBookingHeadcountSummary(s, 'EVT-204');
  assert.equal(duringShortage.arrivedCount, 18);
  assert.equal(duringShortage.noShowCount, 2);
  assert.equal(duringShortage.shortageCount, 2);

  // Replace 2 no-shows -> back to 20/20 active with linked replacesId
  const replaced = wf.replaceNoShows(s, 'EVT-204');
  assert.equal(replaced.ok, true);
  s = replaced.state;
  const afterReplace = wf.getBookingHeadcountSummary(s, 'EVT-204');
  assert.equal(afterReplace.activeAssigned, 20);
  assert.equal(afterReplace.shortageCount, 0);
  assert.equal(afterReplace.replacedCount, 2);
  assert.equal(s.crew.filter((c) => Boolean(c.replacesId)).length, 2);

  const ver = wf.verifyAllActiveAttendance(s, 'EVT-204');
  assert.equal(ver.ok, true);
  assert.equal(wf.getBookingHeadcountSummary(ver.state, 'EVT-204').verifiedCount, 20);
});

test('[T-WF-02] Wireframes: Offline sync blocks offline, skips exact duplicate, flags conflict, and resolves', async () => {
  const wf = await import('./wireframes');
  let s = wf.createInitialWireframeState();

  // Exact duplicate of seed PPR-204-01
  s = wf.queueOfflinePaperRecord(s, {
    bookingId: 'EVT-204',
    paperRef: 'PPR-204-01',
    headcount: 18,
    note: 'Gate register sheet #1 signed at 18:05 IST (synthetic).',
  }).state;

  // Blocked while offline
  const blocked = wf.syncOfflinePaperQueue(s, true);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.message.includes('OFFLINE'));

  // Reconnect sync marks exact replay DUPLICATE_SKIPPED (server ref count stays 1)
  const dupSync = wf.syncOfflinePaperQueue(s, false);
  assert.equal(dupSync.ok, true);
  s = dupSync.state;
  assert.equal(s.offlineQueue[0].syncStatus, 'DUPLICATE_SKIPPED');
  assert.equal(s.serverSyncedRefs.length, 1);

  // Mutated recount with same paperRef triggers CONFLICT
  s = wf.queueOfflinePaperRecord(s, {
    bookingId: 'EVT-204',
    paperRef: 'PPR-204-01',
    headcount: 20,
    note: 'Mutated recount',
  }).state;
  const confSync = wf.syncOfflinePaperQueue(s, false);
  assert.equal(confSync.ok, false);
  s = confSync.state;
  const conflictRec = s.offlineQueue.find((q) => q.syncStatus === 'CONFLICT');
  assert.ok(conflictRec, 'Expected mutated replay to enter CONFLICT');

  const resolved = wf.resolveOfflinePaperConflict(s, conflictRec.id, 'KEEP_PAPER_V2');
  assert.equal(resolved.ok, true);
  assert.equal(resolved.state.serverSyncedRefs[0].headcount, 20);
});

test('[T-WF-03] Wireframes: Pending v2 correction preserves v1 billable count until v2 is approved', async () => {
  const wf = await import('./wireframes');
  const s8 = wf.runShortageE2EUpToStep(8);
  assert.equal(wf.computeWireframeFinanceSummary(s8).billableReportCount, 1);
  assert.equal(s8.reports.find((r) => r.id === 'EVT-204-V1')?.status, 'ACCEPTED');
  assert.equal(s8.reports.find((r) => r.id === 'EVT-204-V2')?.status, 'SUBMITTED');

  const approveV2 = wf.hotelApproveWireframeReport(s8, 'EVT-204-V2');
  assert.equal(approveV2.ok, true);
  assert.equal(wf.computeWireframeFinanceSummary(approveV2.state).billableReportCount, 1);
  assert.equal(approveV2.state.reports.find((r) => r.id === 'EVT-204-V1')?.status, 'SUPERSEDED');
  assert.equal(approveV2.state.reports.find((r) => r.id === 'EVT-204-V2')?.status, 'ACCEPTED');
});

test('[T-WF-04] Wireframes: Strictly enforces ₹0 worker software fee across state, summary, and dispute checks', async () => {
  const wf = await import('./wireframes');
  const s10 = wf.runShortageE2EUpToStep(10);
  assert.equal(s10.workerSoftwareFeePaise, 0);
  assert.ok(s10.crew.length === 22, 'Expected 20 active + 2 replaced rows');
  for (const c of s10.crew) {
    assert.equal(c.workerSoftwareFeePaise, 0, `Non-zero fee on ${c.workerCode}`);
  }
  assert.equal(wf.computeWireframeFinanceSummary(s10).workerSoftwareFeePaise, 0);
});

test('[T-WF-05] Wireframes: Finance tracks invoiced GST separately from collected GST under partial receipt', async () => {
  const wf = await import('./wireframes');
  const s9 = wf.runShortageE2EUpToStep(9);
  const fin = wf.computeWireframeFinanceSummary(s9);
  // 20 * ₹1,250 = ₹25,000 base -> ₹4,500 invoiced GST; ₹15,000 receipt -> ₹2,700 collected GST -> ₹1,800 pending
  assert.equal(fin.netInvoicedBasePaise, 2500000);
  assert.equal(fin.gstInvoicedPaise, 450000);
  assert.equal(fin.gstCollectedPaise, 270000);
  assert.equal(fin.gstPendingCollectionPaise, 180000);
});

test('[T-WF-06] Wireframes: CSV neutralizes spreadsheet formulas and all mapped operationIds exist in OpenAPI spec', async () => {
  const wf = await import('./wireframes');
  const root = path.resolve(import.meta.dirname, '../..');
  const sqlSchema = fs.readFileSync(path.join(root, 'src/data/sqlSchema.ts'), 'utf8');

  assert.equal(wf.neutralizeCsvCell('=SUM(A1:A10)'), `"'=SUM(A1:A10)"`);
  assert.equal(wf.neutralizeCsvCell('+cmd|calc'), `"'+cmd|calc"`);
  assert.equal(wf.neutralizeCsvCell('-100'), `"'-100"`);
  assert.equal(wf.neutralizeCsvCell('@malicious'), `"'@malicious"`);

  let s = wf.runShortageE2EUpToStep(8);
  s = wf.recordFinanceAdjustment(s, {
    reportId: 'EVT-204-V1',
    type: 'CREDIT_NOTE',
    amountPaise: 10000,
    note: '=HYPERLINK("http://evil")',
  }).state;
  const csv = wf.buildTallyZohoCsv(s);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`), 'CSV export must neutralize formula injection');
  assert.ok(csv.includes('"0.00"'), 'CSV export must record 0.00 worker software fee');

  const specOpIds = new Set(
    [...sqlSchema.matchAll(/^\s{6}operationId:\s*([A-Za-z0-9_]+)\s*$/gm)].map((m) => m[1])
  );
  for (const entries of Object.values(wf.WIREFRAME_OPERATION_MAP)) {
    for (const item of entries) {
      assert.ok(specOpIds.has(item.operationId), `Wireframe maps unknown operationId: ${item.operationId}`);
    }
  }
});

