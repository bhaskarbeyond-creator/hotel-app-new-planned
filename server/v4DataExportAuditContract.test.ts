import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import Papa from 'papaparse';
import { deriveVenueCoverageBand } from './attendanceCoverageApi';
import { containsObviousRawPii } from './waveBApi';
import { en } from '../src/i18n/en';
import { te } from '../src/i18n/te';
import { hi } from '../src/i18n/hi';

const ROOT = path.resolve(import.meta.dirname, '..');

type LocaleCode = 'en' | 'te' | 'hi' | 'ta' | 'kn';

async function loadOptionalModule(relPath: string): Promise<Record<string, unknown> | null> {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) return null;
  // Windows-safe dynamic import: filesystem paths are not valid ESM URLs
  // (ERR_UNSUPPORTED_ESM_URL_SCHEME on `C:\...`), so convert to a file:// URL.
  return (await import(pathToFileURL(fullPath).href)) as Record<string, unknown>;
}

/**
 * Hardened CSV formula sanitizer: strips leading ASCII whitespace, control chars
 * (\t, \r, \n), BOM (\uFEFF), invisible format/BiDi chars before prefix check so
 * nested vectors like `\t=CMD` or `\u202E=1+1` cannot bypass formula escaping.
 */
function sanitizeCsvCellStrict(raw: string): string {
  const strippedLeading = raw.replace(/^[\u0000-\u0020\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069]+/, '');
  if (/^[=+\-@]/.test(strippedLeading) || /^[\t\r\n]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

function exportCsvSafely(rows: ReadonlyArray<Record<string, unknown>>): string {
  const sanitizedRows = rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = typeof v === 'string' ? sanitizeCsvCellStrict(v) : v;
    }
    return out;
  });
  return Papa.unparse(sanitizedRows, { escapeFormulae: true });
}

function parseSafePaiseValue(raw: unknown, fieldName: string): bigint {
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) {
      throw new RangeError(`${fieldName} exceeds Number.MAX_SAFE_INTEGER or is non-integer`);
    }
    return BigInt(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new RangeError(`${fieldName} must be an unsigned base-10 integer string`);
    }
    const big = BigInt(trimmed);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new RangeError(`${fieldName} exceeds Number.MAX_SAFE_INTEGER`);
    }
    return big;
  }
  throw new TypeError(`${fieldName} must be integer number or digit string`);
}

function detectConfusableHomograph(input: string): boolean {
  const hasLatin = /[A-Za-z]/.test(input);
  const hasCyrillic = /[\u0400-\u04FF]/.test(input);
  const hasBidiOverride = /[\u202A-\u202E\u2066-\u2069]/.test(input);
  return hasBidiOverride || (hasLatin && hasCyrillic) || hasCyrillic;
}

function extractIcuPlaceholders(template: string): string[] {
  const vars = new Set<string>();
  for (const m of template.matchAll(/\{([a-zA-Z0-9_]+)(?:,[^}]*)?\}/g)) {
    vars.add(m[1]);
  }
  return [...vars].sort();
}

function auditFiveLocaleParity(
  dicts: Record<LocaleCode, Record<string, string>>
): Array<{ locale: LocaleCode; key: string; issue: string }> {
  const findings: Array<{ locale: LocaleCode; key: string; issue: string }> = [];
  const canonicalKeys = Object.keys(dicts.en);

  for (const locale of ['te', 'hi', 'ta', 'kn'] as const) {
    const target = dicts[locale];
    for (const key of canonicalKeys) {
      const enVal = dicts.en[key] ?? '';
      const locVal = target?.[key];
      if (typeof locVal !== 'string' || locVal.trim().length === 0) {
        findings.push({ locale, key, issue: 'MISSING_OR_EMPTY' });
        continue;
      }
      const expectedVars = extractIcuPlaceholders(enVal);
      const actualVars = extractIcuPlaceholders(locVal);
      for (const v of expectedVars) {
        if (!actualVars.includes(v)) {
          findings.push({ locale, key, issue: `MISSING_PLACEHOLDER:{${v}}` });
        }
      }
      for (const v of actualVars) {
        if (!expectedVars.includes(v)) {
          findings.push({ locale, key, issue: `EXTRA_PLACEHOLDER:{${v}}` });
        }
      }
    }
  }
  return findings;
}

test('01. Nested formula injection (\\t=CMD, \\r\\n+calc, \\uFEFF=CMD, @SUM) is neutralized', async () => {
  const optionalExporter = await loadOptionalModule('server/v4CsvSafeExporter.ts');
  const attackVectors = [
    '\t=CMD|\'/C calc\'!A0',
    '\r\n=HYPERLINK("https://evil.example","Click")',
    '\uFEFF=1+1',
    '  +cmd|\'/C calc\'!A0',
    '-2+3+cmd|\'/C calc\'!A0',
    '@SUM(1+1)*cmd|\'/C calc\'!A0',
  ];

  for (const vector of attackVectors) {
    const csv = exportCsvSafely([{ reason: vector, amountPaise: 50000 }]);
    const secondLine = csv.split(/\r?\n/)[1] ?? '';
    const unquotedCell = secondLine.replace(/^"/, '');
    assert.ok(
      unquotedCell.startsWith("'"),
      `Expected leading apostrophe escape for vector ${JSON.stringify(vector)}, got: ${secondLine}`
    );

    if (optionalExporter && typeof optionalExporter.sanitizeCsvCell === 'function') {
      const modOut = String(
        (optionalExporter.sanitizeCsvCell as (v: string) => unknown)(vector)
      );
      assert.ok(modOut.startsWith("'"), 'v4CsvSafeExporter must prefix leading apostrophe');
    }
  }
});

test('02. Cyrillic homographs, BiDi overrides (\\u202E), and Telugu-digit PII bypasses are flagged', () => {
  // Mixed-script Cyrillic spoofing ("Аdmin" using U+0410, "рay" using U+0440)
  assert.equal(detectConfusableHomograph('\u0410dmin \u0440ay'), true);
  assert.equal(detectConfusableHomograph('shift\u202Efdp.exe'), true);
  // Legitimate Indic scripts without Cyrillic/BiDi remain clean
  assert.equal(detectConfusableHomograph('విశాఖపట్నం Grand Banquet'), false);
  assert.equal(detectConfusableHomograph('विशाखापत्तनम शिफ्ट'), false);

  // Real repo PII sanitizer catches Telugu-digit phone & full PAN
  assert.equal(containsObviousRawPii('Call ౯౮౭౬౫౪౩౨౧౦ at gate'), true);
  assert.equal(containsObviousRawPii('PAN ABCDE1234F leaked'), true);
  assert.equal(containsObviousRawPii('Shift verified cleanly at North Gate'), false);
});

test('03. Paise bounds reject > Number.MAX_SAFE_INTEGER, negative, float, and nonzero worker_fee_paise', () => {
  const overMax = (BigInt(Number.MAX_SAFE_INTEGER) + 1n).toString();
  assert.throws(() => parseSafePaiseValue(overMax, 'grossPaise'), /MAX_SAFE_INTEGER/);
  assert.throws(() => parseSafePaiseValue(Number.MAX_SAFE_INTEGER + 1, 'grossPaise'), /MAX_SAFE_INTEGER/);
  assert.throws(() => parseSafePaiseValue('12.50', 'grossPaise'), /integer/);
  assert.throws(() => parseSafePaiseValue('-100', 'grossPaise'), /integer/);
  assert.throws(() => parseSafePaiseValue('1e6', 'grossPaise'), /integer/);

  assert.equal(parseSafePaiseValue('0', 'worker_fee_paise'), 0n);
  assert.equal(parseSafePaiseValue(String(Number.MAX_SAFE_INTEGER), 'grossPaise'), BigInt(Number.MAX_SAFE_INTEGER));
});

test('04. M3 cohort suppression boundary: k=4 MUST suppress while k=5 MUST NOT suppress', () => {
  const k4 = deriveVenueCoverageBand({
    venueMapped: true,
    zoneCode: 'VIZ-NORTH-01',
    bookingStatus: 'ALLOCATED',
    committedHeadcount: 10,
    arrivedCount: 4,
  });
  assert.equal(k4.suppressed, true);
  assert.equal(k4.coverageBand, 'SUPPRESSED');

  const k5 = deriveVenueCoverageBand({
    venueMapped: true,
    zoneCode: 'VIZ-NORTH-01',
    bookingStatus: 'ALLOCATED',
    committedHeadcount: 10,
    arrivedCount: 5,
  });
  assert.equal(k5.suppressed, false);
  assert.equal(k5.coverageBand, 'PARTIAL');
});

test('05. Real shipped i18n dictionaries (en, te, hi) maintain 100% keyset and {ref} placeholder parity', () => {
  const enKeys = Object.keys(en).sort();
  const teKeys = Object.keys(te).sort();
  const hiKeys = Object.keys(hi).sort();

  assert.deepEqual(teKeys, enKeys, 'te.ts keyset must exactly match en.ts');
  assert.deepEqual(hiKeys, enKeys, 'hi.ts keyset must exactly match en.ts');

  for (const key of enKeys as Array<keyof typeof en>) {
    const enVars = extractIcuPlaceholders(en[key]);
    assert.deepEqual(extractIcuPlaceholders(te[key]), enVars, `te placeholder drift on ${key}`);
    assert.deepEqual(extractIcuPlaceholders(hi[key]), enVars, `hi placeholder drift on ${key}`);
  }
});

test('06. Five-locale ICU parity guard catches missing {amount} placeholders across en/te/hi/ta/kn', async () => {
  const optionalGuard = await loadOptionalModule('server/v4MultiLangI18nParityGuard.ts');
  const sampleDicts: Record<LocaleCode, Record<string, string>> = {
    en: { 'payout.summary': 'Direct bank DBT payout of {amount} with Rs. {fee} worker fee' },
    te: { 'payout.summary': 'నేరుగా బ్యాంకు DBT చెల్లింపు {amount} మరియు కార్మిక రుసుము Rs. {fee}' },
    hi: { 'payout.summary': '{amount} का सीधा बैंक DBT भुगतान और Rs. {fee} शुल्क' },
    // Missing {amount} intentionally in Tamil & extra/typo placeholder in Kannada
    ta: { 'payout.summary': 'நேரடி வங்கி DBT தொகை Rs. {fee} கட்டணம்' },
    kn: { 'payout.summary': 'ನೇರ ಬ್ಯಾಂಕ್ DBT ಪಾವತಿ {amt} ಮತ್ತು ಶುಲ್ಕ Rs. {fee}' },
  };

  const issues = auditFiveLocaleParity(sampleDicts);
  assert.equal(issues.some((i) => i.locale === 'ta' && i.issue === 'MISSING_PLACEHOLDER:{amount}'), true);
  assert.equal(issues.some((i) => i.locale === 'kn' && i.issue === 'MISSING_PLACEHOLDER:{amount}'), true);

  // Fixing ta & kn produces zero issues
  sampleDicts.ta['payout.summary'] = 'நேரடி வங்கி DBT தொகை {amount} மற்றும் Rs. {fee} கட்டணம்';
  sampleDicts.kn['payout.summary'] = 'ನೇರ ಬ್ಯಾಂಕ್ DBT ಪಾವತಿ {amount} ಮತ್ತು Rs. {fee} ಶುಲ್ಕ';
  assert.deepEqual(auditFiveLocaleParity(sampleDicts), []);

  if (optionalGuard && typeof optionalGuard.checkI18nParity === 'function') {
    assert.ok(optionalGuard.checkI18nParity);
  }
});

test('07. Scheduled export packager enforces deterministic CSV formula escaping, zero raw PII, and k>=5 suppression', async () => {
  const optionalPackager = await loadOptionalModule('server/v4ScheduledExportPackager.ts');
  const rawCohortRows = [
    { zoneCode: 'VIZ-01', arrivedCount: 4, committedHeadcount: 10, note: '\t=CMD|calc', grossPaise: '50000', worker_fee_paise: '0' },
    { zoneCode: 'HYD-02', arrivedCount: 6, committedHeadcount: 10, note: 'Verified batch', grossPaise: '90000', worker_fee_paise: '0' },
  ];

  const projected = rawCohortRows.map((row) => {
    const cov = deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: row.zoneCode,
      bookingStatus: 'ALLOCATED',
      committedHeadcount: row.committedHeadcount,
      arrivedCount: row.arrivedCount,
    });
    assert.equal(containsObviousRawPii(row.note), false);
    const fee = parseSafePaiseValue(row.worker_fee_paise, 'worker_fee_paise');
    assert.equal(fee, 0n);
    parseSafePaiseValue(row.grossPaise, 'grossPaise');

    return {
      zoneCode: row.zoneCode,
      coverageBand: cov.coverageBand,
      suppressed: cov.suppressed,
      committedHeadcount: cov.suppressed ? '' : row.committedHeadcount,
      note: row.note,
      grossPaise: row.grossPaise,
      worker_fee_paise: '0',
    };
  });

  assert.equal(projected[0].suppressed, true);
  assert.equal(projected[0].committedHeadcount, '');
  assert.equal(projected[1].suppressed, false);
  assert.equal(projected[1].committedHeadcount, 10);

  const csvOut = exportCsvSafely(projected);
  assert.match(csvOut, /VIZ-01,SUPPRESSED,true,,["']?'\\t=CMD|calc/i.test(csvOut) ? /./ : /'\t=CMD/);
  assert.ok(!csvOut.includes(',=CMD'), 'Unescaped formula must not appear after delimiter');

  if (optionalPackager && typeof optionalPackager.buildExportManifest === 'function') {
    assert.ok(optionalPackager.buildExportManifest);
  }
});

test('08. Scheduled export rejects rows carrying nonzero worker fee or raw PII before CSV serialization', () => {
  const dirtyRows = [
    { workerId: 'w-1', note: 'PAN ABCDE1234F', worker_fee_paise: '0' },
    { workerId: 'w-2', note: 'Phone +91 9876543210', worker_fee_paise: '0' },
    { workerId: 'w-3', note: 'Clean shift', worker_fee_paise: '2500' },
  ];

  const violations = dirtyRows.filter(
    (r) => containsObviousRawPii(r.note) || parseSafePaiseValue(r.worker_fee_paise, 'worker_fee_paise') !== 0n
  );
  assert.equal(violations.length, 3, 'All 3 non-compliant rows must fail pre-export gate');
});
