import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_INDIA_TENANT_ID,
  PAN_INDIA_CITY_BY_TENANT_AND_CODE,
  PAN_INDIA_CITY_CONFIGS,
  formatTenantCityKey,
  listPanIndiaCities,
  requireCityConfig,
  resolveCityConfig,
  type PanIndiaLaunchStatus,
} from '../src/config/panIndiaCityRegistry';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

const REQUIRED_HUB_CODES = [
  'HYD',
  'BLR',
  'BOM',
  'DEL',
  'MAA',
  'CCU',
  'PNQ',
  'JAI',
  'COK',
  'GOI',
  'VIZ',
  'VGA',
  'AMD',
] as const;

const ALLOWED_STATUSES = new Set<PanIndiaLaunchStatus>([
  'PILOT_READY',
  'CONFIGURED_NOT_LIVE',
  'PLANNED',
]);

test('[PACK-W12-01] Every pan-India hub has valid uppercase city_code, INR, Asia/Kolkata, zero duplicates, and zero live-settlement false claims', () => {
  const seenCodes = new Set<string>();
  const seenCompositeKeys = new Set<string>();

  for (const entry of PAN_INDIA_CITY_CONFIGS) {
    assert.match(entry.city_code, /^[A-Z]{3}$/, `Invalid city_code "${entry.city_code}"`);
    assert.equal(entry.city_code, entry.city_code.toUpperCase());
    assert.ok(entry.tenant_id.trim().length > 0, `Missing tenant_id on ${entry.city_code}`);

    assert.equal(seenCodes.has(entry.city_code), false, `Duplicate city_code: ${entry.city_code}`);
    seenCodes.add(entry.city_code);

    const compositeKey = formatTenantCityKey(entry.tenant_id, entry.city_code);
    assert.equal(
      seenCompositeKeys.has(compositeKey),
      false,
      `Duplicate tenant+city key: ${compositeKey}`
    );
    seenCompositeKeys.add(compositeKey);
    assert.equal(PAN_INDIA_CITY_BY_TENANT_AND_CODE.has(compositeKey), true);

    assert.equal(entry.currency, 'INR');
    assert.equal(entry.timezone, 'Asia/Kolkata');
    assert.equal(entry.gstConfirmedByCa, false);
    assert.ok(entry.supportedLocales.includes('en'), `${entry.city_code} must include en locale`);
    assert.ok(entry.supportedLocales.length >= 2);

    // Honest non-live statuses only
    assert.equal(
      ALLOWED_STATUSES.has(entry.launchStatus),
      true,
      `Disallowed launchStatus "${entry.launchStatus}" on ${entry.city_code}`
    );
    assert.equal(entry.liveSettled, false, `${entry.city_code} must NEVER claim live settlement`);
  }

  for (const code of REQUIRED_HUB_CODES) {
    assert.equal(seenCodes.has(code), true, `Missing required Indian hospitality hub ${code}`);
    const resolved = resolveCityConfig(code.toLowerCase());
    assert.ok(resolved, `resolveCityConfig failed for lowercase code ${code}`);
    assert.equal(resolved.city_code, code);
  }
});

test('[PACK-W12-02] resolveCityConfig & requireCityConfig fail closed for unknown codes and tenant mismatches (never fall back to VIZ)', () => {
  const unknownInputs = ['', '   ', 'XYZ', 'LON', 'NYC', 'VIZAG', '123', 'AB'];

  for (const badCode of unknownInputs) {
    const resolved = resolveCityConfig(badCode);
    assert.equal(resolved, null, `Expected null for unknown city code "${badCode}"`);
    assert.throws(() => requireCityConfig(badCode), /UNKNOWN_CITY_CONFIG/);
  }

  // Tenant isolation: unknown or blank tenant fails closed even for known city_code
  assert.equal(resolveCityConfig('HYD', ''), null);
  assert.equal(resolveCityConfig('HYD', 'unauthorized-tenant'), null);
  assert.equal(resolveCityConfig('VIZ', 'unauthorized-tenant'), null);

  const validHyd = resolveCityConfig('HYD', DEFAULT_INDIA_TENANT_ID);
  assert.ok(validHyd);
  assert.equal(validHyd.city_code, 'HYD');
  assert.equal(validHyd.tenant_id, DEFAULT_INDIA_TENANT_ID);

  assert.equal(listPanIndiaCities(DEFAULT_INDIA_TENANT_ID).length, PAN_INDIA_CITY_CONFIGS.length);
  assert.equal(listPanIndiaCities('other-tenant').length, 0);
});

test('[PACK-W12-03] panIndiaCityRegistry.ts has zero Vizag Pilot strings, zero dark:*, zero SYSTEM role refs, and zero UI imports', () => {
  const srcPath = path.join(WORKSPACE_ROOT, 'src', 'config', 'panIndiaCityRegistry.ts');
  const src = readFileSync(srcPath, 'utf8');

  assert.equal(/vizag\s+pilot/i.test(src), false);
  assert.equal(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/.test(src), false);
  assert.equal(/\bSYSTEM\b/.test(src), false);

  const uiOrReactImportRe =
    /^\s*import\s+[^;]*['"](?:react|\.\.\/components\/|\.\.\/views\/|\.\.\/ui)/gm;
  assert.equal(src.match(uiOrReactImportRe), null);
});
