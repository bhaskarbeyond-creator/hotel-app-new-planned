import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { en } from '../src/i18n/en';
import { te } from '../src/i18n/te';
import { hi } from '../src/i18n/hi';

const ROOT = process.cwd();
const EN_PATH = path.join(ROOT, 'src', 'i18n', 'en.ts');
const TE_PATH = path.join(ROOT, 'src', 'i18n', 'te.ts');
const HI_PATH = path.join(ROOT, 'src', 'i18n', 'hi.ts');
const SELF_PATH = path.join(ROOT, 'server', 'v4I18nAuthCsvPanIndia.test.ts');

const EN_SRC = fs.readFileSync(EN_PATH, 'utf8');
const TE_SRC = fs.readFileSync(TE_PATH, 'utf8');
const HI_SRC = fs.readFileSync(HI_PATH, 'utf8');
const SELF_SRC = fs.readFileSync(SELF_PATH, 'utf8');

const LEGACY_CITY_TOKEN = 'Viz' + 'ag';
const LEGACY_VIZAG_PILOT_RE = new RegExp(`${LEGACY_CITY_TOKEN}\\s+Pi` + 'lot', 'i');
const LEGACY_VIZ_PILOT_RE = new RegExp('VI' + 'Z\\s*\\)?\\s*(?:Pi' + 'lot|పైలట్|पायलट)|VI' + 'Z\\s+Pi' + 'lot', 'i');
const LEGACY_PILOT_WORDING_RE = /\b(?:pilot accounts|pilot activation)\b|పైలట్|पायलट/i;
const FAKE_LIVE_CLAIMS = /\b(live nationwide|available across India|active across all cities|pan-india live|now live pan-india|bulk server import active)\b/i;
const DARK_CLASS_RE = new RegExp('(?:^|[\\s"\'`])' + 'da' + 'rk:');
const FORBIDDEN_ROLE_RE = new RegExp('\\b' + 'SYS' + 'TEM\\b');

function extractPlaceholders(value: string): string[] {
  return [...new Set(value.match(/\{[a-zA-Z0-9_]+\}/g) ?? [])].sort();
}

test('[PACK-W104-01] EN/TE/HI auth.subtitle & csv.honestNote use honest pan-India copy with 0 pilot lock-in or fake live claims', () => {
  for (const [label, src] of [
    ['src/i18n/en.ts', EN_SRC],
    ['src/i18n/te.ts', TE_SRC],
    ['src/i18n/hi.ts', HI_SRC],
  ] as const) {
    assert.equal(LEGACY_VIZAG_PILOT_RE.test(src), false, `${label} must have 0 legacy city pilot strings`);
    assert.equal(LEGACY_VIZ_PILOT_RE.test(src), false, `${label} must have 0 VIZ pilot lock-in strings`);
    assert.equal(LEGACY_PILOT_WORDING_RE.test(src), false, `${label} must have 0 pilot-only account/CSV wording`);
    assert.equal(FAKE_LIVE_CLAIMS.test(src), false, `${label} must make 0 fake nationwide-live claims`);
  }

  assert.match(en['auth.subtitle'], /pan-India/i);
  assert.match(en['csv.honestNote'], /pending pan-India rollout verification/i);

  assert.match(te['auth.subtitle'], /పాన్-ఇండియా/);
  assert.match(te['csv.honestNote'], /పాన్-ఇండియా/);
  assert.equal(te['csv.honestNote'].includes('Preview & normalize locally'), false);

  assert.match(hi['auth.subtitle'], /पैन-इंडिया/);
  assert.match(hi['csv.honestNote'], /पैन-इंडिया/);
  assert.equal(hi['csv.honestNote'].includes('Preview & normalize locally'), false);
});

test('[PACK-W104-02] EN / TE / HI dictionaries maintain 100% key and placeholder parity and 0 Vizag/VIZ Pilot strings', () => {
  const enKeys = Object.keys(en).sort();
  const teKeys = Object.keys(te).sort();
  const hiKeys = Object.keys(hi).sort();

  assert.ok(enKeys.length > 0);
  assert.deepEqual(teKeys, enKeys, 'te.ts keys must match en.ts keys 100%');
  assert.deepEqual(hiKeys, enKeys, 'hi.ts keys must match en.ts keys 100%');

  for (const key of enKeys) {
    const enVal = (en as Record<string, string>)[key];
    const teVal = (te as Record<string, string>)[key];
    const hiVal = (hi as Record<string, string>)[key];

    assert.ok(enVal.trim().length > 0, `Empty EN translation for ${key}`);
    assert.ok(teVal.trim().length > 0, `Empty TE translation for ${key}`);
    assert.ok(hiVal.trim().length > 0, `Empty HI translation for ${key}`);

    assert.deepEqual(extractPlaceholders(teVal), extractPlaceholders(enVal), `TE placeholder mismatch for ${key}`);
    assert.deepEqual(extractPlaceholders(hiVal), extractPlaceholders(enVal), `HI placeholder mismatch for ${key}`);

    for (const [localeName, val] of [
      ['en', enVal],
      ['te', teVal],
      ['hi', hiVal],
    ] as const) {
      assert.equal(
        new RegExp(LEGACY_CITY_TOKEN, 'i').test(val),
        false,
        `Unexpected legacy city name found in ${localeName}[${key}]: ${val}`,
      );
    }
  }
});

test('[PACK-W104-03] W104 i18n dictionaries & test preserve Light Mode purity, 4-role discipline, and zero browser storage APIs', () => {
  for (const [label, src] of [
    ['src/i18n/en.ts', EN_SRC],
    ['src/i18n/te.ts', TE_SRC],
    ['src/i18n/hi.ts', HI_SRC],
    ['server/v4I18nAuthCsvPanIndia.test.ts', SELF_SRC],
  ] as const) {
    assert.equal(
      DARK_CLASS_RE.test(src),
      false,
      `${label} must preserve strictly Light Mode (0 dark utility classes)`,
    );
    assert.equal(
      FORBIDDEN_ROLE_RE.test(src),
      false,
      `${label} must contain 0 reserved fifth-role literals`,
    );
    assert.equal(
      /\b(localStorage|sessionStorage)\s*\./.test(src),
      false,
      `${label} must not call browser localStorage/sessionStorage APIs`,
    );
  }
});
