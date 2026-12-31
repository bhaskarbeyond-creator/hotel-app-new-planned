import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PublicHomeLandingPanel,
  PublicHotelsDemoPanel,
  PublicHotelsSolutionsPanel,
  PublicAgenciesOverviewPanel,
  PublicWorkersZeroFeePanel,
  PublicTrustCompliancePanel,
  PublicTrustSecurityPanel,
  PublicCitiesCoveragePanel,
  PublicContactSupportPanel,
  PublicPricingOverviewPanel,
} from '../src/components/gm25/public/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'src', 'components', 'gm25', 'public');

const PANELS = [
  {
    exportName: 'PublicHomeLandingPanel',
    fn: PublicHomeLandingPanel,
    file: 'PublicHomeLandingPanel.tsx',
    destination: 'public.overview.home',
    testId: 'public-home-landing-panel',
  },
  {
    exportName: 'PublicHotelsDemoPanel',
    fn: PublicHotelsDemoPanel,
    file: 'PublicHotelsDemoPanel.tsx',
    destination: 'public.hotels.demo',
    testId: 'public-hotels-demo-panel',
  },
  {
    exportName: 'PublicHotelsSolutionsPanel',
    fn: PublicHotelsSolutionsPanel,
    file: 'PublicHotelsSolutionsPanel.tsx',
    destination: 'public.hotels.overview',
    testId: 'public-hotels-solutions-panel',
  },
  {
    exportName: 'PublicAgenciesOverviewPanel',
    fn: PublicAgenciesOverviewPanel,
    file: 'PublicAgenciesOverviewPanel.tsx',
    destination: 'public.agencies.overview',
    testId: 'public-agencies-overview-panel',
  },
  {
    exportName: 'PublicWorkersZeroFeePanel',
    fn: PublicWorkersZeroFeePanel,
    file: 'PublicWorkersZeroFeePanel.tsx',
    destination: 'public.overview.zero-fee',
    testId: 'public-workers-zero-fee-panel',
  },
  {
    exportName: 'PublicTrustCompliancePanel',
    fn: PublicTrustCompliancePanel,
    file: 'PublicTrustCompliancePanel.tsx',
    destination: 'public.security.audit',
    testId: 'public-trust-compliance-panel',
  },
  {
    exportName: 'PublicTrustSecurityPanel',
    fn: PublicTrustSecurityPanel,
    file: 'PublicTrustSecurityPanel.tsx',
    destination: 'public.security.architecture',
    testId: 'public-trust-security-panel',
  },
  {
    exportName: 'PublicCitiesCoveragePanel',
    fn: PublicCitiesCoveragePanel,
    file: 'PublicCitiesCoveragePanel.tsx',
    destination: 'public.overview.cities',
    testId: 'public-cities-coverage-panel',
  },
  {
    exportName: 'PublicContactSupportPanel',
    fn: PublicContactSupportPanel,
    file: 'PublicContactSupportPanel.tsx',
    destination: 'public.access.support',
    testId: 'public-contact-support-panel',
  },
  {
    exportName: 'PublicPricingOverviewPanel',
    fn: PublicPricingOverviewPanel,
    file: 'PublicPricingOverviewPanel.tsx',
    destination: 'public.pricing.overview',
    testId: 'public-pricing-overview-panel',
  },
] as const;

test('PACK-W125: barrel index.ts exports all 10 GM25 public destination components', () => {
  assert.equal(PANELS.length, 10);
  for (const spec of PANELS) {
    assert.equal(typeof spec.fn, 'function', `${spec.exportName} must export a component function`);
    const filePath = path.join(PUBLIC_DIR, spec.file);
    assert.equal(fs.existsSync(filePath), true, `Missing component file: ${spec.file}`);
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      src.includes(`data-destination="${spec.destination}"`),
      true,
      `${spec.file} must bind data-destination="${spec.destination}"`
    );
    assert.equal(
      src.includes(`data-testid="${spec.testId}"`),
      true,
      `${spec.file} must bind data-testid="${spec.testId}"`
    );
  }
});

test('PACK-W125: Light Mode ONLY (0 dark:*), zero arbitrary Tailwind [#...]/[px] classes, zero CSS bloat', () => {
  const allFiles = [...PANELS.map((p) => p.file), 'index.ts'];
  const bannedSinks = [
    `${'dangerously'}${'SetInnerHTML'}`,
    `${'inner'}${'HTML'}`,
    `${'outer'}${'HTML'}`,
    `${'insert'}${'AdjacentHTML'}`,
    `${'document'}.${'write'}`,
  ];
  const bannedBlueprints = [
    `${'engineering'}/${'blueprints'}`,
    `${'pending'}${'Blueprints'}`,
    `${'PENDING_'}${'BLUEPRINTS'}`,
  ];

  for (const file of allFiles) {
    const src = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');

    assert.equal(/\bdark:/.test(src), false, `${file} must have ZERO dark:* classes`);
    assert.equal(/#[0-9A-Fa-f]{6}\b/.test(src), false, `${file} must have ZERO raw 6-digit hex colors`);
    assert.equal(
      /\b(?:bg|text|border|rounded|min-h|min-w|max-w|p|px|py|m|mx|my|gap|w|h)-\[(?!var\(--ao-[a-z0-9-]+\)\])[^\]]+\]/.test(src),
      false,
      `${file} must reuse existing --ao-* / Tailwind utility classes with ZERO arbitrary literal [...] classes`
    );
    assert.equal(
      /\b(?:bg-white|text-white|text-slate-\d+|text-gray-\d+|bg-slate-\d+|bg-gray-\d+)\b/.test(src),
      false,
      `${file} must use theme tokens rather than legacy white/slate/gray utilities`
    );
    assert.equal(
      /\b(?:localStorage|sessionStorage)\b/.test(src),
      false,
      `${file} must not access browser storage directly`
    );
    assert.equal(
      /window\.(?:alert|confirm|open)\b/.test(src),
      false,
      `${file} must not use window.alert/confirm/open`
    );
    for (const sink of bannedSinks) {
      assert.equal(src.includes(sink), false, `${file} contains forbidden DOM sink ${sink}`);
    }
    for (const token of bannedBlueprints) {
      assert.equal(src.includes(token), false, `${file} leaks internal blueprint token ${token}`);
    }
  }
});

test('PACK-W125: Pan-India copy (no single-city lock) and zero fake metrics/SLAs/prices/testimonials', () => {
  for (const spec of PANELS) {
    const src = fs.readFileSync(path.join(PUBLIC_DIR, spec.file), 'utf8');

    // No single-city Visakhapatnam/Vizag pilot lock inside public copy
    assert.equal(
      /\b(?:Vizag|Visakhapatnam)\b/i.test(src),
      false,
      `${spec.file} must stay pan-India without single-city lock`
    );
    assert.equal(
      /\b(?:Pan-India|India)\b/i.test(src),
      true,
      `${spec.file} must explicitly reflect pan-India scope`
    );

    // Zero hardcoded fake marketing SLAs, uptime, or mock array constants
    assert.equal(
      /99\.9\d?%/.test(src),
      false,
      `${spec.file} must not fabricate uptime SLA metrics`
    );
    assert.equal(
      /\b(?:MOCK|SAMPLE|FAKE|DUMMY)_[A-Z0-9_]+\b/.test(src),
      false,
      `${spec.file} must contain zero hardcoded mock arrays`
    );
    assert.equal(
      /₹\s*[1-9]\d{1,5}\b/.test(src),
      false,
      `${spec.file} must not hardcode fake rupee pricing tiers (only ₹0 worker fee invariant permitted)`
    );
  }

  // Cities coverage includes all 4 Indian regional corridors (North, West, South, East)
  const citiesSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'PublicCitiesCoveragePanel.tsx'), 'utf8');
  for (const corridor of ['NORTH', 'WEST', 'SOUTH', 'EAST']) {
    assert.equal(citiesSrc.includes(corridor), true, `PublicCitiesCoveragePanel must cover ${corridor}`);
  }
});

test('PACK-W125: WCAG 2.1 AA landmarks, ARIA attributes, and honest offline/error states across all 10 panels', () => {
  for (const spec of PANELS) {
    const src = fs.readFileSync(path.join(PUBLIC_DIR, spec.file), 'utf8');

    assert.equal(src.includes('<section'), true, `${spec.file} must use <section> landmark`);
    assert.equal(
      src.includes('aria-labelledby={titleId}'),
      true,
      `${spec.file} must bind aria-labelledby={titleId}`
    );
    assert.equal(src.includes('<header'), true, `${spec.file} must include semantic <header>`);
    assert.equal(src.includes('<h1 id={titleId}'), true, `${spec.file} must render <h1> tied to titleId`);
    assert.equal(src.includes('role="alert"'), true, `${spec.file} must provide role="alert" for offline/errors`);
    assert.equal(
      src.includes("networkStatus === 'OFFLINE'"),
      true,
      `${spec.file} must render explicit honest offline state`
    );
  }

  // Landing panel includes skip link & <nav aria-label>
  const landingSrc = fs.readFileSync(path.join(PUBLIC_DIR, 'PublicHomeLandingPanel.tsx'), 'utf8');
  assert.equal(landingSrc.includes('sr-only focus:not-sr-only'), true);
  assert.equal(landingSrc.includes('<nav aria-label='), true);

  // Forms bind explicit htmlFor labels and aria-describedby
  for (const formPanel of ['PublicHotelsDemoPanel.tsx', 'PublicContactSupportPanel.tsx']) {
    const src = fs.readFileSync(path.join(PUBLIC_DIR, formPanel), 'utf8');
    assert.equal(src.includes('htmlFor={'), true, `${formPanel} must bind <label htmlFor=...>`);
    assert.equal(src.includes('aria-describedby={'), true, `${formPanel} must bind aria-describedby`);
  }
});
