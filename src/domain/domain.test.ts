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
