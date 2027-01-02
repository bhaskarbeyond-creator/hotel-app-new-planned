import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { en } from './en';
import { isUiLocale, legacyLocale, loadLocale, loadedDictionary, translate, SUPPORTED_LANGUAGES } from './localeLoader';

test('non-English dictionaries start unloaded; cache only actual loads and preserve the English fallback', async () => {
  assert.deepEqual(SUPPORTED_LANGUAGES.map(entry => entry.code), ['en','te','hi','ta','kn']);
  assert.equal(isUiLocale('de'), false);
  assert.equal(isUiLocale('ta'), true);
  assert.equal(isUiLocale('kn'), true);
  assert.equal(legacyLocale('ta'), 'en');
  assert.equal(legacyLocale('kn'), 'en');
  assert.equal(legacyLocale('te'), 'te');
  for (const locale of ['te','hi','ta','kn'] as const) {
    assert.equal(loadedDictionary(locale), undefined);
    assert.equal(translate(locale, 'nav.executive'), en['nav.executive']);
    const first = loadLocale(locale);
    assert.equal(first, loadLocale(locale), 'concurrent requests share one import');
    const dictionary = await first;
    assert.equal(loadedDictionary(locale), dictionary);
    assert.equal(await loadLocale(locale), dictionary);
    assert.notEqual(translate(locale, 'nav.executive'), en['nav.executive']);
    assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(en).sort());
    for (const key of Object.keys(en) as Array<keyof typeof en>) {
      assert.ok(dictionary[key].trim(), `${locale}:${key} is empty`);
      assert.doesNotMatch(dictionary[key], /\uFFFD|\bRs\./, `${locale}:${key} replacement glyph/currency leak`);
      const tokens = (value: string) => [...value.matchAll(/\{[A-Za-z]+\}/g)].map(m => m[0]).sort();
      assert.deepEqual(tokens(dictionary[key]), tokens(en[key]), `${locale}:${key} placeholder parity`);
    }
  }
  for (const code of ['ta','kn'] as const) {
    const draft = JSON.parse(readFileSync(new URL(`../../docs/i18n-drafts/${code}_merged_draft.json`, import.meta.url), 'utf8'));
    assert.equal(Object.keys(draft).length, 333);
    const dictionary = await loadLocale(code);
    for (const [key, value] of Object.entries(draft)) {
      assert.equal(dictionary[key as keyof typeof en], value, `${code}:${key} source draft drift`);
    }
    const source = readFileSync(new URL(`./${code}.ts`, import.meta.url), 'utf8');
    assert.match(source, /^\/\*\* PENDING_NATIVE_QA/);
  }
});
