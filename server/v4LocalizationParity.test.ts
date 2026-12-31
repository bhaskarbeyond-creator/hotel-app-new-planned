import test from 'node:test';
import assert from 'node:assert/strict';
import { en } from '../src/i18n/en';
import { te } from '../src/i18n/te';
import { hi } from '../src/i18n/hi';

const RESERVED_ROLE = `${'SYS'}${'TEM'}`;

const LOCALES = { en, te, hi } as const;

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return [...new Set(matches)].sort();
}

test('[PACK-W25-01] EN / TE / HI dictionaries maintain 100% key parity, non-empty values, placeholder parity, and zero TODO/TBD placeholders', () => {
  const enKeys = Object.keys(en).sort();
  const teKeys = Object.keys(te).sort();
  const hiKeys = Object.keys(hi).sort();

  assert.ok(enKeys.length > 0, 'Expected non-empty EN localization dictionary');
  assert.deepEqual(teKeys, enKeys, 'Telugu (te) keys must match English (en) keys 100%');
  assert.deepEqual(hiKeys, enKeys, 'Hindi (hi) keys must match English (en) keys 100%');

  const placeholderMarkerRe = /\b(?:TODO|TBD|FIXME|XXX|UNTRANSLATED|PLACEHOLDER_TRANSLATION)\b/;

  for (const key of enKeys) {
    const enVal = (en as Record<string, string>)[key];
    const teVal = (te as Record<string, string>)[key];
    const hiVal = (hi as Record<string, string>)[key];

    for (const [localeName, val] of [
      ['en', enVal],
      ['te', teVal],
      ['hi', hiVal],
    ] as const) {
      assert.equal(typeof val, 'string', `Expected string value for ${localeName}[${key}]`);
      assert.ok(val.trim().length > 0, `Empty translation for ${localeName}[${key}]`);
      assert.equal(
        placeholderMarkerRe.test(val),
        false,
        `Unfinished placeholder marker found in ${localeName}[${key}]: ${val}`
      );
    }

    const enVars = extractPlaceholders(enVal);
    assert.deepEqual(
      extractPlaceholders(teVal),
      enVars,
      `Interpolation placeholder mismatch in te[${key}]`
    );
    assert.deepEqual(
      extractPlaceholders(hiVal),
      enVars,
      `Interpolation placeholder mismatch in hi[${key}]`
    );
  }
});

test('[PACK-W25-02] EN / TE / HI dictionaries contain 0 "Vizag Pilot" strings', () => {
  const vizagPilotRe = /vizag\s+pilot/i;
  for (const [localeName, dict] of Object.entries(LOCALES)) {
    for (const [key, val] of Object.entries(dict)) {
      assert.equal(
        vizagPilotRe.test(val),
        false,
        `Forbidden "Vizag Pilot" copy found in ${localeName}[${key}]: ${val}`
      );
    }
  }
});

test('[PACK-W25-03] EN / TE / HI dictionaries make 0 false live-settlement claims', () => {
  const falseLiveSettlementRe =
    /\b(?:live\s+(?:bank\s+)?dbt\s+(?:is\s+)?(?:active|enabled|live|connected|operational)|bank\s+dbt\s+(?:already\s+)?(?:live|active|enabled)|instant\s+(?:live\s+)?dbt\s+settled|production\s+(?:bank\s+)?payouts?\s+(?:are\s+)?(?:active|enabled|live))\b/i;

  for (const [localeName, dict] of Object.entries(LOCALES)) {
    for (const [key, val] of Object.entries(dict)) {
      assert.equal(
        falseLiveSettlementRe.test(val),
        false,
        `False live-settlement claim found in ${localeName}[${key}]: ${val}`
      );
    }
  }

  // Verify launch-gate and preview copy stay honest about pre-production status
  assert.match(en['footer.gates'], /PENDING\s*\/\s*NO-GO/i);
  assert.match(en['dpdp.previewNotice'], /pending/i);
  assert.match(en['myShift.waitingBankPayout'], /waiting/i);
});

test('[PACK-W25-04] EN / TE / HI dictionaries contain 0 reserved service-role labels in user-facing copy', () => {
  const roleKey = `auth.role.${RESERVED_ROLE}`;
  const reservedRoleLabelRe = new RegExp(`\\b${RESERVED_ROLE}\\b`);

  for (const [localeName, dict] of Object.entries(LOCALES)) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(dict, roleKey),
      false,
      `Forbidden role key ${roleKey} present in ${localeName}`
    );
    for (const [key, val] of Object.entries(dict)) {
      assert.equal(
        reservedRoleLabelRe.test(key),
        false,
        `Forbidden role identifier in key ${localeName}[${key}]`
      );
      assert.equal(
        reservedRoleLabelRe.test(val),
        false,
        `Forbidden user-facing role label in ${localeName}[${key}]: ${val}`
      );
    }
  }
});
