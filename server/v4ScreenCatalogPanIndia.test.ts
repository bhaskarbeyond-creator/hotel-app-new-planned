import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('[PACK-W102-01] ScreenCatalogWorkbench removes legacy Vizag Pilot display copy in favor of pan-India multi-city wording', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const src = fs.readFileSync(
    path.join(root, 'src/components/ScreenCatalogWorkbench.tsx'),
    'utf8'
  );

  assert.equal(/Vizag\s+Pilot/i.test(src), false, 'Found legacy "Vizag Pilot" display string');
  assert.equal(/Vizag\s*\(VIZ\)/i.test(src), false, 'Found legacy "Vizag (VIZ)" display string');
  assert.equal(/Visakhapatnam/i.test(src), false, 'Found legacy single-city Visakhapatnam display string');

  assert.ok(src.includes("value: 'VIZ_PILOT_001'"), 'Internal enum VIZ_PILOT_001 must remain intact');
  assert.ok(src.includes("value: 'HYD_EXPANSION'"), 'Internal enum HYD_EXPANSION must remain intact');
  assert.ok(
    src.includes('Pan-India Active Launch Wave (Multi-City)'),
    'Expected pan-India multi-city active launch option label'
  );
  assert.ok(
    src.includes('Pan-India Expansion Waves (HYD / BLR / BOM) — Pre-Gate'),
    'Expected pan-India multi-city expansion option label'
  );
});

test('[PACK-W102-02] ScreenCatalogWorkbench enforces Light Mode purity and preserves registry/lazy-panel contracts', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const src = fs.readFileSync(
    path.join(root, 'src/components/ScreenCatalogWorkbench.tsx'),
    'utf8'
  );

  assert.equal(/\bdark:/.test(src), false, 'ScreenCatalogWorkbench.tsx contains forbidden dark:* class');
  assert.equal(/\bbg-white\b/.test(src), false, 'ScreenCatalogWorkbench.tsx contains forbidden bg-white class');
  assert.equal(/\btext-slate-/.test(src), false, 'ScreenCatalogWorkbench.tsx contains forbidden text-slate-* class');
  assert.equal(/\btext-gray-/.test(src), false, 'ScreenCatalogWorkbench.tsx contains forbidden text-gray-* class');

  assert.ok(src.includes('getScreenRegistrySummary'), 'Missing getScreenRegistrySummary contract');
  assert.ok(src.includes('ShellAuthOpsPanel'), 'Missing lazy ShellAuthOpsPanel contract');
  assert.ok(src.includes('FinalSixOpsPanel'), 'Missing lazy FinalSixOpsPanel contract');
});
