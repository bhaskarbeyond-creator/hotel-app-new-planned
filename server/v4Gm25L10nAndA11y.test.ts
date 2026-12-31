import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { NAVIGATION_MANIFEST } from '../src/navigation/manifest';
import {
  ALL_PAN_INDIA_DESTINATION_IDS,
  GM25_DESTINATION_IDS,
  GM25_PAN_INDIA_L10N_DICTIONARY,
  GM25_SHARED_ACTION_KEYS,
  PUBLIC_DESTINATION_IDS,
  SUPPORTED_GM25_LOCALES,
  getLocalizedDestinationCopy,
  validateGm25L10nParity,
  type PanIndiaDestinationDictionary,
} from '../src/domain/gm25/gm25L10nKeys';
import {
  WCAG_AA_LARGE_OR_UI_RATIO,
  WCAG_AA_NORMAL_TEXT_RATIO,
  WCAG_MIN_TOUCH_TARGET_PX,
  computeRelativeLuminance,
  computeWcagContrastRatio,
  parseHexRgb,
  validateFocusTrapDescriptor,
  validateLandmarkUniqueness,
  validateLightModeContrast,
  validateTouchTarget,
  validateTouchTargetBatch,
} from '../src/domain/gm25/gm25A11yContracts';

const ROOT = path.resolve(import.meta.dirname, '..');
const L10N_PATH = path.join(ROOT, 'src', 'domain', 'gm25', 'gm25L10nKeys.ts');
const A11Y_PATH = path.join(ROOT, 'src', 'domain', 'gm25', 'gm25A11yContracts.ts');

// ── L10N TESTS (1–9) ──

test('[PACK-W133-01] Covers exact 25 GM25 destinations + 10 Public destinations verified against canonical manifest', () => {
  assert.equal(GM25_DESTINATION_IDS.length, 25);
  assert.equal(PUBLIC_DESTINATION_IDS.length, 10);
  assert.equal(ALL_PAN_INDIA_DESTINATION_IDS.length, 35);
  assert.equal(new Set(ALL_PAN_INDIA_DESTINATION_IDS).size, 35);

  const manifestDestIds = new Set(
    NAVIGATION_MANIFEST.flatMap((mod) => mod.destinations.map((d) => d.id))
  );
  for (const id of ALL_PAN_INDIA_DESTINATION_IDS) {
    assert.equal(manifestDestIds.has(id), true, `Destination "${id}" must exist in NAVIGATION_MANIFEST`);
  }
});

test('[PACK-W133-02] Enforces complete 5-locale (en, te, hi, ta, kn) key parity with zero empty strings', () => {
  assert.deepEqual(SUPPORTED_GM25_LOCALES, ['en', 'te', 'hi', 'ta', 'kn']);
  const report = validateGm25L10nParity();
  assert.equal(report.ok, true, `Parity errors: ${report.errors.join('; ')}`);
  assert.equal(report.gm25Count, 25);
  assert.equal(report.publicCount, 10);
  assert.equal(report.errors.length, 0);

  for (const locale of SUPPORTED_GM25_LOCALES) {
    assert.equal(Object.keys(GM25_PAN_INDIA_L10N_DICTIONARY[locale]).length, 35);
    const sample = getLocalizedDestinationCopy(locale, 'buyer.home.today-shifts');
    assert.ok(sample.title.trim().length > 0);
    assert.ok(sample.summary.trim().length > 0);
    assert.ok(sample.ctaLabel.trim().length > 0);
    assert.ok(sample.landmarkAriaLabel.trim().length > 0);
  }
});

test('[PACK-W133-03] Verifies authentic native script rendering in te, hi, ta, and kn entries + shared keys', () => {
  const scriptChecks = [
    { locale: 'te' as const, regex: /[\u0C00-\u0C7F]/, label: 'Telugu' },
    { locale: 'hi' as const, regex: /[\u0900-\u097F]/, label: 'Devanagari/Hindi' },
    { locale: 'ta' as const, regex: /[\u0B80-\u0BFF]/, label: 'Tamil' },
    { locale: 'kn' as const, regex: /[\u0C80-\u0CFF]/, label: 'Kannada' },
  ];

  for (const { locale, regex, label } of scriptChecks) {
    for (const id of ALL_PAN_INDIA_DESTINATION_IDS) {
      const entry = getLocalizedDestinationCopy(locale, id);
      assert.match(entry.title, regex, `${locale}.${id}.title must use ${label} script`);
      assert.match(entry.summary, regex, `${locale}.${id}.summary must use ${label} script`);
      assert.match(entry.ctaLabel, regex, `${locale}.${id}.ctaLabel must use ${label} script`);
    }
    for (const sharedVal of Object.values(GM25_SHARED_ACTION_KEYS[locale])) {
      assert.match(sharedVal, regex, `${locale} shared action copy must use ${label} script`);
    }
  }
});

test('[PACK-W133-04] Enforces zero single-city lock across pan-India dictionary and rejects injected lock phrases', () => {
  const baseReport = validateGm25L10nParity();
  assert.equal(baseReport.ok, true);

  const mutated = {
    ...GM25_PAN_INDIA_L10N_DICTIONARY,
    en: {
      ...GM25_PAN_INDIA_L10N_DICTIONARY.en,
      'public.overview.cities': {
        ...GM25_PAN_INDIA_L10N_DICTIONARY.en['public.overview.cities'],
        summary: 'Available in Hyderabad only right now.',
      },
    },
  } as PanIndiaDestinationDictionary;

  const failReport = validateGm25L10nParity(mutated);
  assert.equal(failReport.ok, false);
  assert.ok(failReport.errors.some((e) => e.includes('Single-city lock')));
});

test('[PACK-W133-05] Enforces zero hardcoded rupee float amounts and detects injected ₹12.50 floats', () => {
  const floatRegex = /(?:₹|Rs\.?|INR)\s*\d+\.\d+/i;
  for (const locale of SUPPORTED_GM25_LOCALES) {
    for (const id of ALL_PAN_INDIA_DESTINATION_IDS) {
      const e = getLocalizedDestinationCopy(locale, id);
      assert.equal(floatRegex.test(`${e.title} ${e.summary} ${e.ctaLabel}`), false);
    }
  }

  const withFloat = {
    ...GM25_PAN_INDIA_L10N_DICTIONARY,
    en: {
      ...GM25_PAN_INDIA_L10N_DICTIONARY.en,
      'public.pricing.overview': {
        ...GM25_PAN_INDIA_L10N_DICTIONARY.en['public.pricing.overview'],
        summary: 'Platform fee ₹149.50 per shift.',
      },
    },
  } as PanIndiaDestinationDictionary;

  const res = validateGm25L10nParity(withFloat);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('Hardcoded float rupee')));
});

test('[PACK-W133-06] Enforces zero raw PII across dictionary values and detects injected PII tokens', () => {
  const withPii = {
    ...GM25_PAN_INDIA_L10N_DICTIONARY,
    en: {
      ...GM25_PAN_INDIA_L10N_DICTIONARY.en,
      'worker.appeals.submit': {
        ...GM25_PAN_INDIA_L10N_DICTIONARY.en['worker.appeals.submit'],
        summary: 'Call +91 9876543210 or email ops@example.com for support.',
      },
    },
  } as PanIndiaDestinationDictionary;

  const res = validateGm25L10nParity(withPii);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('Raw PII')));
});

test('[PACK-W133-07] Rejects missing destination key parity across locales fail-closed', () => {
  const partialEn = { ...GM25_PAN_INDIA_L10N_DICTIONARY.en } as Record<string, unknown>;
  delete partialEn['worker.appeals.submit'];

  const incompleteDict = {
    ...GM25_PAN_INDIA_L10N_DICTIONARY,
    en: partialEn,
  } as unknown as PanIndiaDestinationDictionary;

  const res = validateGm25L10nParity(incompleteDict);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('Missing destination key "worker.appeals.submit"')));
});

test('[PACK-W133-08] Ensures every destination landmarkAriaLabel is strictly unique within each locale', () => {
  for (const locale of SUPPORTED_GM25_LOCALES) {
    const landmarks = ALL_PAN_INDIA_DESTINATION_IDS.map((id) => ({
      id,
      role: 'region' as const,
      ariaLabel: getLocalizedDestinationCopy(locale, id).landmarkAriaLabel,
    }));
    const audit = validateLandmarkUniqueness(landmarks);
    assert.equal(audit.ok, true, `Locale ${locale} landmarks must all be unique`);
  }
});

// ── WCAG 2.1 AA LANDMARKS, TOUCH TARGETS, FOCUS TRAP & CONTRAST TESTS (9–18) ──

test('[PACK-W133-09] validateLandmarkUniqueness accepts valid unique landmarks and single <main>', () => {
  const res = validateLandmarkUniqueness([
    { id: 'hdr', role: 'banner', ariaLabel: 'AtithiOps Workspace Header' },
    { id: 'nav', role: 'navigation', ariaLabel: 'GM25 Primary Navigation' },
    { id: 'main', role: 'main', ariaLabel: 'Buyer Today Shifts Workspace' },
    { id: 'aside', role: 'complementary', ariaLabelledBy: 'shift-alerts-heading' },
  ]);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.landmarkCount, 4);
    assert.equal(res.value.mainLandmarkCount, 1);
  }
});

test('[PACK-W133-10] validateLandmarkUniqueness rejects duplicate aria-labels, missing labels, and multiple <main> landmarks', () => {
  const dupLabel = validateLandmarkUniqueness([
    { id: 'r1', role: 'region', ariaLabel: 'Shift Queue' },
    { id: 'r2', role: 'region', ariaLabel: '  shift queue ' },
  ]);
  assert.equal(dupLabel.ok, false);
  if (!dupLabel.ok) assert.equal(dupLabel.code, 'DUPLICATE_LANDMARK_LABEL');

  const missingLabel = validateLandmarkUniqueness([
    { id: 'nav-1', role: 'navigation' },
  ]);
  assert.equal(missingLabel.ok, false);
  if (!missingLabel.ok) assert.equal(missingLabel.code, 'MISSING_LANDMARK_LABEL');

  const multiMain = validateLandmarkUniqueness([
    { id: 'm1', role: 'main', ariaLabel: 'Primary Workspace' },
    { id: 'm2', role: 'main', ariaLabel: 'Secondary Workspace' },
  ]);
  assert.equal(multiMain.ok, false);
  if (!multiMain.ok) assert.equal(multiMain.code, 'MULTIPLE_MAIN_LANDMARKS');
});

test('[PACK-W133-11] Touch-target validator passes exact 44x44px boundary and >=44px controls', () => {
  assert.equal(WCAG_MIN_TOUCH_TARGET_PX, 44);
  const exact = validateTouchTarget({ controlId: 'retry-btn', widthPx: 44, heightPx: 44 });
  assert.equal(exact.ok, true);

  const batch = validateTouchTargetBatch([
    { controlId: 'btn-accept', widthPx: 120, heightPx: 48 },
    { controlId: 'btn-close', widthPx: 44, heightPx: 44 },
  ]);
  assert.equal(batch.ok, true);
  if (batch.ok) assert.equal(batch.value.length, 2);
});

test('[PACK-W133-12] Touch-target validator rejects <44px width or height and non-finite dimensions', () => {
  for (const bad of [
    { controlId: 'tiny-w', widthPx: 43, heightPx: 44 },
    { controlId: 'tiny-h', widthPx: 44, heightPx: 43.5 },
    { controlId: 'tiny-zero', widthPx: 0, heightPx: 44 },
    { controlId: 'tiny-nan', widthPx: Number.NaN, heightPx: 44 },
  ]) {
    const res = validateTouchTarget(bad);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'TOUCH_TARGET_TOO_SMALL');
  }
});

test('[PACK-W133-13] Focus-trap validator accepts complete modal dialog focus-trap configuration', () => {
  const res = validateFocusTrapDescriptor({
    trapId: 'supervisor-recovery-dialog',
    active: true,
    containerRole: 'dialog',
    ariaModal: true,
    tabIndex: -1,
    escapeHandlerBound: true,
    wrapsForwardAndBackward: true,
    initialFocusElementId: 'supervisor-pin-input',
    restoreFocusElementId: 'open-recovery-modal-btn',
    focusableElementIds: ['supervisor-pin-input', 'confirm-recovery-btn', 'cancel-recovery-btn'],
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(Object.isFrozen(res.value), true);
    assert.equal(res.value.tabIndex, -1);
  }
});

test('[PACK-W133-14] Focus-trap validator rejects missing Escape handler, missing ariaModal, bad tabIndex, and invalid focus refs', () => {
  const valid = {
    trapId: 'appeal-drawer',
    active: true,
    containerRole: 'drawer' as const,
    ariaModal: true,
    tabIndex: -1,
    escapeHandlerBound: true,
    wrapsForwardAndBackward: true,
    initialFocusElementId: 'appeal-note',
    restoreFocusElementId: 'trigger-appeal-btn',
    focusableElementIds: ['appeal-note', 'submit-appeal-btn'],
  };

  for (const broken of [
    { ...valid, ariaModal: false },
    { ...valid, escapeHandlerBound: false },
    { ...valid, wrapsForwardAndBackward: false },
    { ...valid, tabIndex: 2 },
    { ...valid, initialFocusElementId: 'non-existent-el' },
    { ...valid, restoreFocusElementId: 'submit-appeal-btn' },
  ]) {
    const res = validateFocusTrapDescriptor(broken);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'INVALID_FOCUS_TRAP');
  }
});

test('[PACK-W133-15] Exact W3C relative luminance & contrast ratio math matches canonical black/white benchmarks', () => {
  assert.deepEqual(parseHexRgb('#fff'), { r: 255, g: 255, b: 255 });
  assert.deepEqual(parseHexRgb('#0F172A'), { r: 15, g: 23, b: 42 });
  assert.equal(computeRelativeLuminance('#000000'), 0);
  assert.equal(computeRelativeLuminance('#FFFFFF'), 1);
  assert.equal(computeWcagContrastRatio('#000000', '#FFFFFF'), 21);

  // Mid-gray sRGB linearization benchmark (#808080 => 128/255 ≈ 0.502 => L ≈ 0.21586)
  const midLum = computeRelativeLuminance('#808080');
  assert.ok(Math.abs(midLum - 0.21586) < 0.0002);
});

test('[PACK-W133-16] Light-Mode contrast validator enforces exact 4.5:1 boundary for normal text', () => {
  assert.equal(WCAG_AA_NORMAL_TEXT_RATIO, 4.5);

  // #767676 on #FFFFFF => ~4.54:1 (exact WCAG AA lightest neutral gray pass)
  const passBoundary = validateLightModeContrast({
    foregroundHex: '#767676',
    backgroundHex: '#FFFFFF',
    textKind: 'NORMAL_TEXT',
  });
  assert.equal(passBoundary.ok, true);
  if (passBoundary.ok) {
    assert.ok(passBoundary.value.contrastRatio >= 4.5 && passBoundary.value.contrastRatio < 4.6);
    assert.equal(passBoundary.value.lightModeSurfaceVerified, true);
  }

  // #777777 on #FFFFFF => ~4.48:1 (strictly fails 4.5:1 AA boundary)
  const failBoundary = validateLightModeContrast({
    foregroundHex: '#777777',
    backgroundHex: '#FFFFFF',
    textKind: 'NORMAL_TEXT',
  });
  assert.equal(failBoundary.ok, false);
  if (!failBoundary.ok) assert.equal(failBoundary.code, 'CONTRAST_RATIO_BELOW_AA');

  // Warm paper Light Mode tokens (#1E293B ink on #FAF9F7 warm paper)
  const warmPaper = validateLightModeContrast({
    foregroundHex: '#1E293B',
    backgroundHex: '#FAF9F7',
    textKind: 'NORMAL_TEXT',
  });
  assert.equal(warmPaper.ok, true);
});

test('[PACK-W133-17] Light-Mode contrast validator enforces exact 3.0:1 boundary for large text & UI components', () => {
  assert.equal(WCAG_AA_LARGE_OR_UI_RATIO, 3.0);

  // #949494 on #FFFFFF => ~3.03:1 (passes >= 3.0:1 UI/Large Text)
  const passUi = validateLightModeContrast({
    foregroundHex: '#949494',
    backgroundHex: '#FFFFFF',
    textKind: 'UI_COMPONENT',
  });
  assert.equal(passUi.ok, true);

  // #959595 on #FFFFFF => ~2.99:1 (strictly fails 3.0:1 boundary)
  const failLarge = validateLightModeContrast({
    foregroundHex: '#959595',
    backgroundHex: '#FFFFFF',
    textKind: 'LARGE_TEXT',
  });
  assert.equal(failLarge.ok, false);
  if (!failLarge.ok) assert.equal(failLarge.code, 'CONTRAST_RATIO_BELOW_AA');
});

test('[PACK-W133-18] Contrast validator rejects dark-mode backgrounds and invalid hex codes fail-closed', () => {
  for (const darkBg of ['#0F172A', '#1E293B', '#111827', '#000000']) {
    const res = validateLightModeContrast({
      foregroundHex: '#FFFFFF',
      backgroundHex: darkBg,
      textKind: 'NORMAL_TEXT',
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'DARK_MODE_FORBIDDEN');
  }

  const badHex = validateLightModeContrast({
    foregroundHex: 'rgb(0,0,0)',
    backgroundHex: '#FFFFFF',
    textKind: 'NORMAL_TEXT',
  });
  assert.equal(badHex.ok, false);
  if (!badHex.ok) assert.equal(badHex.code, 'INVALID_HEX_COLOR');
});

test('[PACK-W133-19] Static check: zero CSS, zero Math.random, zero Date.now, and zero node:* imports in L10n & A11y modules', () => {
  for (const filePath of [L10N_PATH, A11Y_PATH]) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(src.includes('Math.random'), false, `${filePath} must not contain Math.random`);
    assert.equal(src.includes('Date.now'), false, `${filePath} must not contain Date.now`);
    assert.equal(
      /from\s+['"]node:|require\(['"]node:/.test(src),
      false,
      `${filePath} must contain zero node:* imports`
    );
    assert.equal(/\bdark:|bg-white|className\b/.test(src), false, `${filePath} must have zero CSS impact`);
  }
});
