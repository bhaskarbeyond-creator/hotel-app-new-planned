import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NAVIGATION_MANIFEST } from '../src/navigation/manifest';
import * as Gm25Compliance from '../src/components/gm25/compliance';
import {
  GM25_COMPLIANCE_DESTINATIONS,
  buyerComplianceDocPageSchema,
  detectRawCompliancePii,
  formatComplianceResourceError,
  sanitizeComplianceDisplayRef,
} from '../src/components/gm25/compliance';

const ROOT = process.cwd();
const COMPLIANCE_DIR = path.join(ROOT, 'src', 'components', 'gm25', 'compliance');
const SELF_PATH = path.join(ROOT, 'server', 'v4Gm25Compliance.test.ts');

const COMPLIANCE_FILES = [
  'src/components/gm25/compliance/index.ts',
  'src/components/gm25/compliance/complianceShared.tsx',
  'src/components/gm25/compliance/AdminComplianceVendorDocsPanel.tsx',
  'src/components/gm25/compliance/BuyerComplianceRecordsPanel.tsx',
  'src/components/gm25/compliance/AgencyVaultLicencesPanel.tsx',
  'src/components/gm25/compliance/AgencyVaultPfEsicPanel.tsx',
  'src/components/gm25/compliance/AgencyVaultInsurancePanel.tsx',
] as const;

const PANEL_FILES = COMPLIANCE_FILES.slice(2);

const DARK_CLASS_RE = new RegExp('(?:^|[\\s"\'`])' + 'da' + 'rk:');
const FORBIDDEN_ROLE_RE = new RegExp('\\b' + 'SYS' + 'TEM\\b');
const LEGACY_PILOT_PHRASE = new RegExp(`${'Viz' + 'ag'}\\s+Pi` + 'lot', 'i');
const WEAK_PRNG_RE = new RegExp('Math\\.' + 'random');
const SILENT_CATCH_RE = new RegExp('\\.cat' + 'ch\\(\\s*\\(\\)\\s*=>\\s*\\{\\s*\\}\\s*\\)');
const STORAGE_RE = new RegExp('\\b(local' + 'Storage|session' + 'Storage)\\s*\\.');
const WINDOW_OPEN_RE = new RegExp('\\bwindow\\.' + 'open\\b');

test('[PACK-W113-01] GM25 compliance barrel exports all 5 typed panels matching manifest destinations', () => {
  const expectedDestinationIds = [
    'admin.compliance.vendor-docs',
    'buyer.compliance.records',
    'agency.vault.licences',
    'agency.vault.pf-esic',
    'agency.vault.insurance',
  ] as const;

  const manifestDestIds = new Set(
    NAVIGATION_MANIFEST.flatMap((mod) => mod.destinations.map((dest) => dest.id))
  );

  for (const destId of expectedDestinationIds) {
    assert.ok(manifestDestIds.has(destId), `Manifest must contain destination ${destId}`);
    const exportName = GM25_COMPLIANCE_DESTINATIONS[destId];
    assert.ok(exportName, `GM25_COMPLIANCE_DESTINATIONS must map ${destId}`);
    assert.equal(
      typeof (Gm25Compliance as Record<string, unknown>)[exportName],
      'function',
      `Barrel must export function component ${exportName}`
    );
  }
});

test('[PACK-W113-02] Fail-closed PII guard blocks Aadhaar/PAN/UAN/ESIC/phone and redacts display refs', () => {
  for (const rawSecret of [
    '2345 6789 0123',
    'ABCDE1234F',
    '100912345678',
    '31001234560001001',
    '9876543210',
  ]) {
    assert.notEqual(
      detectRawCompliancePii(rawSecret),
      null,
      `Expected raw statutory/PII value to be blocked`
    );
    const redacted = sanitizeComplianceDisplayRef(rawSecret);
    assert.match(redacted, /^••••\s+.{4}$/);
    assert.equal(redacted.includes(rawSecret.replace(/\s+/g, '')), false);
  }

  for (const cleanMasked of ['FSS-1A2B3C', 'UAN-1A2B', 'INS-4B8E9A']) {
    assert.equal(detectRawCompliancePii(cleanMasked), null);
    assert.equal(sanitizeComplianceDisplayRef(cleanMasked), cleanMasked);
  }

  // Matches BUYER privacy projection from server/waveCApi.ts (omits tenantId/agencyUserId/refMasked)
  const buyerSafeParse = buyerComplianceDocPageSchema.safeParse({
    items: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        docType: 'LABOUR_LICENSE',
        expiryDate: '2027-03-31',
        status: 'PENDING',
        effectiveStatus: 'PENDING',
      },
    ],
    nextCursor: null,
  });
  assert.equal(buyerSafeParse.success, true);
});

test('[PACK-W113-03] 401/503/network failures produce sanitized user-visible retry errors without secret leaks', () => {
  const err401 = formatComplianceResourceError({
    status: 'error',
    errorCode: 'HTTP_401',
    error: '',
  });
  assert.match(err401 ?? '', /HTTP_401:.*sign in/i);

  const err503 = formatComplianceResourceError({
    status: 'error',
    errorCode: 'HTTP_503',
    error: '',
  });
  assert.match(err503 ?? '', /HTTP_503:.*unavailable/i);

  const errNet = formatComplianceResourceError({
    status: 'error',
    errorCode: 'NETWORK_ERROR',
    error: '',
  });
  assert.match(errNet ?? '', /NETWORK_ERROR:/i);

  const leakedSqlErr = formatComplianceResourceError({
    status: 'error',
    errorCode: 'HTTP_500',
    error: 'SELECT * FROM users WHERE bearer eyJhbGciOiJIUzI1NiJ9',
  });
  assert.ok(leakedSqlErr);
  assert.equal(/select\s+\*|eyJhbGci/i.test(leakedSqlErr), false);
});

test('[PACK-W113-04] All 5 panels enforce live-only queries, retry banners (>=44px), WCAG landmarks & honest pending states', () => {
  for (const relPath of PANEL_FILES) {
    const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    assert.match(src, /previewData:\s*null/, `${relPath} must pass previewData: null`);
    assert.match(src, /ComplianceErrorBanner/, `${relPath} must render explicit retry error banner`);
    assert.match(src, /SignInRequiredNotice/, `${relPath} must disclose unauthenticated state`);
    assert.match(src, /RoleRestrictionBanner/, `${relPath} must enforce explicit role guard`);
    assert.match(src, /<section[\s\S]*?aria-labelledby=/, `${relPath} must expose WCAG section landmark`);
    assert.match(src, /min-h-11/, `${relPath} must preserve >=44px touch targets`);
    assert.equal(/\b(?:MOCK|SAMPLE|FAKE)_[A-Z0-9_]+\b/.test(src), false, `${relPath} must have zero mock arrays`);
  }

  const pfEsicSrc = fs.readFileSync(
    path.join(COMPLIANCE_DIR, 'AgencyVaultPfEsicPanel.tsx'),
    'utf8'
  );
  assert.match(pfEsicSrc, /PENDING BACKEND INTEGRATION/);
});

test('[PACK-W113-05] Light Mode purity, zero weak PRNG, zero browser storage & zero silent catches across GM25 compliance', () => {
  const allPaths = [...COMPLIANCE_FILES.map((p) => path.join(ROOT, p)), SELF_PATH];
  for (const absPath of allPaths) {
    const rel = path.relative(ROOT, absPath);
    const src = fs.readFileSync(absPath, 'utf8');
    assert.equal(DARK_CLASS_RE.test(src), false, `${rel} must contain 0 dark utility classes`);
    assert.equal(FORBIDDEN_ROLE_RE.test(src), false, `${rel} must contain 0 reserved 5th-role tokens`);
    assert.equal(LEGACY_PILOT_PHRASE.test(src), false, `${rel} must contain 0 legacy pilot-city phrases`);
    assert.equal(WEAK_PRNG_RE.test(src), false, `${rel} must contain 0 weak PRNG calls`);
    assert.equal(SILENT_CATCH_RE.test(src), false, `${rel} must contain 0 silent catch callbacks`);
    assert.equal(
      STORAGE_RE.test(src),
      false,
      `${rel} must not use browser storage APIs`
    );
    assert.equal(WINDOW_OPEN_RE.test(src), false, `${rel} must not invoke external popup navigation`);
  }
});

// [PF-ESIC-UI-CONTAINMENT] The SQL fix in server/v4PendingAgencyApi.ts is only half the leak: the
// three agency vault panels were reading the GENERIC, unfiltered readiness-views endpoints and
// filtering doc types CLIENT-SIDE, after server-side pagination. That both (a) let PF/ESIC chrome
// render LABOUR_LICENSE / GST_REG rows and (b) made "no documents" a pagination artifact rather
// than a fact. These panels must therefore bind to their own destination route, whose doc_type
// allowlist is a BOUND SQL predicate server-side.
test('[PACK-W113-06] Agency vault panels bind to destination-scoped /api/v1/pending/agency/vault/* routes, with honest empty states', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  const bindings: Array<[string, string, string]> = [
    ['src/components/gm25/compliance/AgencyVaultPfEsicPanel.tsx', 'pf-esic', 'agency.vault.pf-esic'],
    ['src/components/gm25/compliance/AgencyVaultLicencesPanel.tsx', 'licences', 'agency.vault.licences'],
    ['src/components/gm25/compliance/AgencyVaultInsurancePanel.tsx', 'insurance', 'agency.vault.insurance'],
  ];

  for (const [rel, bucket] of bindings) {
    const src = read(rel);
    assert.match(
      src,
      new RegExp(`fetchPendingAgencyVault\\(tok, '${bucket}'`),
      `${rel} must fetch its own destination route bucket '${bucket}'`
    );
    // The generic unfiltered vault readers must be gone from these three panels entirely.
    assert.equal(/fetchComplianceVault\s*\(/.test(src), false, `${rel} still calls the generic fetchComplianceVault`);
    assert.equal(/fetchComplianceDocs\s*\(/.test(src), false, `${rel} still calls the generic fetchComplianceDocs`);
    // And no client-side doc_type filter may remain to re-introduce post-pagination truncation.
    // Only docType-based client-side filtering is the leak signature; istStatus/effectiveStatus
    // summary counters over the destination-scoped page are legitimate and must stay allowed.
    assert.equal(
      /\.filter\(\s*\w+\s*=>[^)]*\.docType\s*(?:!==|===)/.test(src.replace(/\s+/g, ' ')),
      false,
      `${rel} still filters doc types client-side`
    );
    assert.match(src, /pendingAgencyVaultPageSchema/, `${rel} must validate the destination-scoped page schema`);
  }

  // PF/ESIC empty state is honest: pending, never "compliant"/"verified" proof.
  const pf = read('src/components/gm25/compliance/AgencyVaultPfEsicPanel.tsx');
  assert.match(pf, /data-testid="agency-pf-esic-empty-state"/);
  assert.match(pf, /PF\/ESIC verification pending — no live EPFO\/ESIC feed connected/);
  assert.equal(/isCurrentlyValid && \(?>?\s*['"]?(COMPLIANT|VERIFIED)/i.test(pf), false, 'a compliant/verified badge was minted from vault rows');

  // The client refuses unknown buckets instead of degrading into an unfiltered read.
  const client = read('src/domain/waveMClient.ts');
  assert.match(client, /PENDING_AGENCY_VAULT_BUCKETS = \['pf-esic', 'licences', 'insurance'\]/);
  assert.match(client, /`\/api\/v1\/pending\/agency\/vault\/\$\{bucket\}\$\{qs\}`/);
  assert.match(client, /UNKNOWN_VAULT_BUCKET/);
  assert.match(client, /d\.doc_type allowlist is a BOUND SQL predicate|BOUND SQL predicate/);
});
