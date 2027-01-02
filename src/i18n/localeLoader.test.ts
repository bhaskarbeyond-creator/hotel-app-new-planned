import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { en } from './en';
import { loadedFeatureDictionary } from './featureLocales';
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
    assert.equal(loadedFeatureDictionary(locale), undefined);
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

test('feature packs are complete, lazy, source-keyed and placeholder-safe in all four Indic locales', async () => {
  const { featureEn } = await import('./feature.en');
  const { featureText, loadedFeatureDictionary, featureCopy } = await import('./featureLocales');
  const expected = Object.keys(featureEn).sort();
  const tokens = (value: string) => [...value.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map(m => m[1]).sort();
  assert.equal(loadedFeatureDictionary('en'), undefined, 'English feature reference exists only in tests');
  for (const locale of ['te', 'hi', 'ta', 'kn'] as const) {
    await loadLocale(locale);
    const dict = loadedFeatureDictionary(locale);
    assert.ok(dict);
    assert.deepEqual(Object.keys(dict).sort(), expected);
    for (const key of expected as Array<keyof typeof featureEn>) {
      const original = featureEn[key];
      assert.ok(dict[key]?.trim(), `${locale}:${key} missing`);
      assert.deepEqual(tokens(dict[key]), tokens(original), `${locale}:${key} placeholder drift`);
      assert.doesNotMatch(dict[key], /\uFFFD|\bRs\./, `${locale}:${key} currency or glyph leak`);
      const fields = Object.fromEntries(tokens(original).map(name => [name, 'EXAMPLE']));
      const rendered = featureText(locale, key, original, fields);
      assert.doesNotMatch(rendered, /\{[A-Za-z][A-Za-z0-9_]*\}/, `${locale}:${key} unfilled placeholder`);
      assert.equal(rendered, dict[key].replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, 'EXAMPLE'));
    }
    if (locale === 'ta' || locale === 'kn') {
      assert.match(readFileSync(new URL(`./feature.${locale}.ts`, import.meta.url), 'utf8'), /^\/\*\* PENDING_NATIVE_QA/);
      const approvals = featureCopy(locale, 'approvals', {
        title: 'Unified Approval Queue', kindLabels: { WORKER_SWAP: 'Worker Swap' }, untouched: 'Untranslated fallback',
      });
      assert.equal(approvals.title, dict['approvals.title']);
      assert.equal(approvals.kindLabels.WORKER_SWAP, dict['approvals.kindLabels.WORKER_SWAP']);
      assert.equal(approvals.untouched, 'Untranslated fallback');
      const safety = featureCopy(locale, 'safety', { sosRecordedPendingMsg: 'SOS recorded — responder acknowledgement pending' });
      assert.equal(safety.sosRecordedPendingMsg, dict['safety.sosRecordedPendingMsg']);
      assert.notEqual(safety.sosRecordedPendingMsg, featureEn['safety.sosRecordedPendingMsg']);
    }
  }
  assert.equal(featureText('en', 'missing.key', 'Unknown {value}'), 'Unknown —');
  assert.equal(featureText('en', 'missing.key', 'Data unavailable'), 'Data unavailable');
});
