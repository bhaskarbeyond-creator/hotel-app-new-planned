/**
 * AgencyVault privacy & session-scope regression suite (CPO #008 P0).
 *
 * Run with: npx tsx --test src/components/gm25/compliance/agencyVaultPrivacy.test.ts
 *
 * The suite is deliberately split in two halves:
 *
 *   - UNIT: pure behaviour of the shared guards (`evaluateMaskedRefInput`,
 *     `agencyVaultSessionScope`, `agencyVaultResourceKey`,
 *     `agencyVaultSessionResetSignature`).
 *   - COMPONENT/CONTRACT: source-level contracts of the three AgencyVault panels
 *     (`AgencyVaultPfEsicPanel`, `AgencyVaultLicencesPanel`,
 *     `AgencyVaultInsurancePanel`), so a regression that reintroduces any of the
 *     three P0s fails the build even when the panel logic is moved around.
 *
 * Every assertion here is deterministic and falsifying: reverting any one of the
 * three P0 protections makes at least one assertion fail.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ClientSessionUser } from '../../../domain/productApiClient';
import {
  ANON_AGENCY_VAULT_SCOPE,
  agencyVaultResourceKey,
  agencyVaultSessionResetSignature,
  agencyVaultSessionScope,
  evaluateMaskedRefInput,
} from './agencyVaultPrivacy';
import { detectRawCompliancePii } from './complianceShared';

const HERE = dirname(fileURLToPath(import.meta.url));

const PF_ESIC_PANEL = join(HERE, 'AgencyVaultPfEsicPanel.tsx');
const LICENCES_PANEL = join(HERE, 'AgencyVaultLicencesPanel.tsx');
const INSURANCE_PANEL = join(HERE, 'AgencyVaultInsurancePanel.tsx');

/** Masked-reference format used by the licences + insurance panels. */
const MASKED_DOC_REF_RE = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;
/** Masked-reference format used by the PF/ESIC panel. */
const MASKED_PF_ESIC_TAIL_RE = /^(?:UAN|ESI|EPF)-[0-9A-F]{4}$/;

function sessionUser(overrides: Partial<ClientSessionUser> = {}): ClientSessionUser {
  return {
    sub: 'user-a',
    tenantId: 'tenant-1',
    role: 'AGENCY',
    displayName: 'Agency A',
    propertyId: null,
    ...overrides,
  } as ClientSessionUser;
}

/** Raw statutory identifiers that must never reach a controlled input value. */
const RAW_PII_SAMPLES = [
  '987654321012', // 12-digit UAN / Aadhaar
  '9876 5432 1012', // spaced Aadhaar
  '9876-5432-1012', // hyphenated Aadhaar
  'ABCDE1234F', // PAN
  '9876543210', // 10-digit statutory id / phone
  '+919876543210', // phone with country code
  '98765 43210', // spaced phone
] as const;

const PANELS = [
  {
    label: 'AgencyVaultPfEsicPanel',
    file: PF_ESIC_PANEL,
    resourceKeyArg: "'gm25-agency-pf-esic'",
    handler: 'handleCheckMaskedReference',
    guardArg: 'raw',
    inputSetter: 'setMaskedTagInput',
    resets: ['setCursor(null)', "setMaskedTagInput('')", 'setGuardMessage(null)', 'setGuardValid(false)'],
  },
  {
    label: 'AgencyVaultLicencesPanel',
    file: LICENCES_PANEL,
    resourceKeyArg: "'gm25-agency-vault-lic'",
    handler: 'handleRefChange',
    guardArg: 'nextRaw',
    inputSetter: 'setRefMasked',
    resets: [
      'setCursor(null)',
      "setRefMasked('')",
      "setExpiryDate('')",
      'setFormError(null)',
      'setFormNotice(null)',
    ],
  },
  {
    label: 'AgencyVaultInsurancePanel',
    file: INSURANCE_PANEL,
    resourceKeyArg: "'gm25-agency-insurance'",
    handler: 'handleRefChange',
    guardArg: 'nextRaw',
    inputSetter: 'setPolicyRefMasked',
    resets: [
      'setCursor(null)',
      "setPolicyRefMasked('')",
      "setExpiryDate('')",
      'setFormError(null)',
      'setFormNotice(null)',
    ],
  },
] as const;

/**
 * Extracts a `const <name> = (…) => { … };` block (component-scope, 2-space indent).
 */
function extractHandler(source: string, name: string): string {
  const marker = `const ${name} = (`;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `handler ${name} not found`);
  const end = source.indexOf('\n  };', start);
  assert.ok(end > start, `handler ${name} terminator not found`);
  return source.slice(start, end);
}

/**
 * Extracts the session-reset `useEffect` block (the one keyed on the session
 * identity) from a panel source.
 */
function extractSessionResetEffect(source: string): string {
  const marker = 'useEffect(() => {';
  const start = source.indexOf(marker);
  assert.ok(start >= 0, 'session reset useEffect not found');
  const end = source.indexOf('});', start);
  assert.ok(end > start, 'session reset useEffect terminator not found');
  return source.slice(start, end + 3);
}

// ---------------------------------------------------------------------------
// UNIT — PII flash guard
// ---------------------------------------------------------------------------

test('[AGENCY-VAULT-P0-01] evaluateMaskedRefInput never returns raw UAN/Aadhaar/PAN/phone as the input value', () => {
  for (const raw of RAW_PII_SAMPLES) {
    const guard = evaluateMaskedRefInput(raw, {
      formatPattern: MASKED_DOC_REF_RE,
      formatErrorMessage: 'format error',
    });
    assert.equal(guard.piiBlocked, true, `${raw} must be blocked as raw PII`);
    assert.equal(guard.value, '', `${raw} must never be written into controlled state`);
    assert.equal(guard.valid, false);
    assert.ok(guard.message && guard.message.length > 0, `${raw} must surface a blocking message`);
    // The blocked value must not leak the raw identifier in any form.
    assert.ok(!guard.message.includes(raw), `${raw} must not be echoed back in the message`);
  }
});

test('[AGENCY-VAULT-P0-02] evaluateMaskedRefInput keeps valid masked references and clears on empty input', () => {
  const ok = evaluateMaskedRefInput('ins-4b8e', {
    formatPattern: MASKED_DOC_REF_RE,
    formatErrorMessage: 'format error',
  });
  assert.equal(ok.value, 'INS-4B8E');
  assert.equal(ok.valid, true);
  assert.equal(ok.piiBlocked, false);
  assert.equal(ok.message, null);

  const pfEsic = evaluateMaskedRefInput('uan-1a2b', {
    formatPattern: MASKED_PF_ESIC_TAIL_RE,
    formatErrorMessage: 'format error',
    successMessage: 'verified',
  });
  assert.equal(pfEsic.value, 'UAN-1A2B');
  assert.equal(pfEsic.valid, true);
  assert.equal(pfEsic.message, 'verified');

  const empty = evaluateMaskedRefInput('   ', {
    formatPattern: MASKED_DOC_REF_RE,
    formatErrorMessage: 'format error',
  });
  assert.equal(empty.value, '');
  assert.equal(empty.message, null);
  assert.equal(empty.piiBlocked, false);

  // A non-PII but malformed reference keeps the typed text (so the user can fix
  // it) and reports the format problem without claiming a PII block.
  const malformed = evaluateMaskedRefInput('NOT-A-REF', {
    formatPattern: MASKED_DOC_REF_RE,
    formatErrorMessage: 'format error',
  });
  assert.equal(malformed.value, 'NOT-A-REF');
  assert.equal(malformed.valid, false);
  assert.equal(malformed.piiBlocked, false);
  assert.equal(malformed.message, 'format error');
});

// ---------------------------------------------------------------------------
// UNIT — canonical raw PII guard
// ---------------------------------------------------------------------------

test('[AGENCY-VAULT-P0-01b] the canonical PII guard blocks raw identifiers, including grouped digit runs', () => {
  for (const raw of RAW_PII_SAMPLES) {
    assert.notEqual(
      detectRawCompliancePii(raw),
      null,
      `${raw} must be rejected by the canonical raw compliance PII guard`
    );
  }
  // Masked references stay usable (the guard must not over-block them).
  for (const cleanMasked of ['FSS-1A2B3C', 'UAN-1A2B', 'INS-4B8E9A', 'ESI-9C4D']) {
    assert.equal(
      detectRawCompliancePii(cleanMasked),
      null,
      `${cleanMasked} is a masked reference and must not be blocked`
    );
  }
});

// ---------------------------------------------------------------------------
// UNIT — identity-scoped resource keys
// ---------------------------------------------------------------------------

test('[AGENCY-VAULT-P0-03] agencyVaultResourceKey embeds the authenticated user id AND the role', () => {
  const scope = agencyVaultSessionScope(sessionUser());
  const key = agencyVaultResourceKey(scope, 'gm25-agency-pf-esic', 'cursor-1');

  assert.ok(key.includes('u:user-a'), 'resource key must embed the authenticated user id');
  assert.ok(key.includes('r:AGENCY'), 'resource key must embed the authenticated role');
  assert.ok(key.includes('t:tenant-1'), 'resource key must embed the tenant id');
  assert.ok(key.includes('c:cursor-1'), 'resource key must embed the pagination cursor');
  assert.ok(key.includes('gm25-agency-pf-esic'), 'resource key must keep the resource name');
});

test('[AGENCY-VAULT-P0-04] two identities (or two roles) in one tenant never share a compliance cache key', () => {
  const agencyA = agencyVaultSessionScope(sessionUser({ sub: 'user-a', role: 'AGENCY' }));
  const agencyB = agencyVaultSessionScope(sessionUser({ sub: 'user-b', role: 'AGENCY' }));
  const adminA = agencyVaultSessionScope(sessionUser({ sub: 'user-a', role: 'ADMIN' }));
  const otherTenant = agencyVaultSessionScope(
    sessionUser({ sub: 'user-a', role: 'AGENCY', tenantId: 'tenant-2' })
  );

  const keyA = agencyVaultResourceKey(agencyA, 'gm25-agency-vault-lic', null);
  const keyB = agencyVaultResourceKey(agencyB, 'gm25-agency-vault-lic', null);
  const keyAdmin = agencyVaultResourceKey(adminA, 'gm25-agency-vault-lic', null);
  const keyOtherTenant = agencyVaultResourceKey(otherTenant, 'gm25-agency-vault-lic', null);

  assert.notEqual(keyA, keyB, 'different users in one tenant must not share a cache key');
  assert.notEqual(keyA, keyAdmin, 'the same user under a different role must not share a cache key');
  assert.notEqual(keyA, keyOtherTenant, 'different tenants must not share a cache key');
  assert.equal(
    keyA,
    agencyVaultResourceKey(agencyA, 'gm25-agency-vault-lic', null),
    'the same identity must produce a stable cache key'
  );
});

test('[AGENCY-VAULT-P0-05] an unknown session falls back to the anonymous scope, never to an empty key part', () => {
  const scope = agencyVaultSessionScope(null);
  assert.equal(scope.userId, ANON_AGENCY_VAULT_SCOPE);
  assert.equal(scope.role, ANON_AGENCY_VAULT_SCOPE);
  assert.equal(scope.tenantId, ANON_AGENCY_VAULT_SCOPE);

  const key = agencyVaultResourceKey(scope, 'gm25-agency-insurance', null);
  assert.ok(key.includes(`u:${ANON_AGENCY_VAULT_SCOPE}`));
  assert.ok(key.includes(`r:${ANON_AGENCY_VAULT_SCOPE}`));
  assert.ok(!key.includes('u:undefined') && !key.includes('r:undefined'));
});

// ---------------------------------------------------------------------------
// UNIT — shared-device session reset signature
// ---------------------------------------------------------------------------

test('[AGENCY-VAULT-P0-06] the session reset signature changes on token, user id, tenant id or role change', () => {
  const base = agencyVaultSessionResetSignature('token-1', sessionUser());
  assert.equal(base, agencyVaultSessionResetSignature('token-1', sessionUser()));

  assert.notEqual(
    base,
    agencyVaultSessionResetSignature('token-2', sessionUser()),
    'a new auth token must reset the shared device state'
  );
  assert.notEqual(
    base,
    agencyVaultSessionResetSignature('token-1', sessionUser({ sub: 'user-b' })),
    'a new user id must reset the shared device state'
  );
  assert.notEqual(
    base,
    agencyVaultSessionResetSignature('token-1', sessionUser({ tenantId: 'tenant-2' })),
    'a new tenant id must reset the shared device state'
  );
  assert.notEqual(
    base,
    agencyVaultSessionResetSignature('token-1', sessionUser({ role: 'ADMIN' })),
    'a new role must reset the shared device state'
  );
  assert.notEqual(
    base,
    agencyVaultSessionResetSignature(null, null),
    'signing out must reset the shared device state'
  );
});

// ---------------------------------------------------------------------------
// COMPONENT / CONTRACT — the three panels
// ---------------------------------------------------------------------------

for (const panel of PANELS) {
  test(`[AGENCY-VAULT-P0-07] ${panel.label}: raw PII is blocked BEFORE any controlled-state update`, () => {
    const source = readFileSync(panel.file, 'utf8');
    const handler = extractHandler(source, panel.handler);

    assert.ok(
      handler.includes('evaluateMaskedRefInput('),
      `${panel.label} must route the masked-reference field through the PII guard`
    );

    const guardIdx = handler.indexOf('evaluateMaskedRefInput(');
    const setterIdx = handler.indexOf(`${panel.inputSetter}(guard.value)`);
    assert.ok(
      setterIdx >= 0,
      `${panel.label} must write the controlled input from the guard result`
    );
    assert.ok(
      guardIdx < setterIdx,
      `${panel.label} must run the PII guard BEFORE the controlled-state update`
    );

    // No controlled input may ever be written from the raw event value.
    assert.doesNotMatch(
      handler,
      new RegExp(`${panel.inputSetter}\\(\\s*(${panel.guardArg}|e\\.target\\.value)`),
      `${panel.label} must never write the raw event value into controlled state`
    );

    // The panel must not fall back to a raw PII write on the empty-value path.
    assert.doesNotMatch(
      handler,
      new RegExp(`${panel.inputSetter}\\(\\s*['"\`]${panel.guardArg}`),
      `${panel.label} must not write the raw event value into controlled state`
    );
  });

  test(`[AGENCY-VAULT-P0-08] ${panel.label}: every compliance resource key is identity-scoped`, () => {
    const source = readFileSync(panel.file, 'utf8');

    assert.ok(
      source.includes('agencyVaultSessionScope(authUser)'),
      `${panel.label} must derive its identity scope from the session user`
    );
    assert.ok(
      source.includes(`agencyVaultResourceKey(sessionScope, ${panel.resourceKeyArg}`),
      `${panel.label} must build its resource key from the identity scope`
    );

    // The legacy tenant-only cache key must be gone for good.
    assert.doesNotMatch(
      source,
      /resourceKey:\s*`[^`]*\$\{authUser\?\.tenantId/,
      `${panel.label} must not use a tenant-only compliance resource key`
    );
  });

  test(`[AGENCY-VAULT-P0-09] ${panel.label}: session identity change resets cursor, form, notice and error state`, () => {
    const source = readFileSync(panel.file, 'utf8');
    const effect = extractSessionResetEffect(source);

    assert.ok(
      /\[authToken, authUser\?\.sub, authUser\?\.tenantId, authUser\?\.role\]/.test(effect),
      `${panel.label} must reset state whenever token, user id, tenant id or role changes`
    );
    for (const reset of panel.resets) {
      assert.ok(
        effect.includes(reset),
        `${panel.label} must call ${reset} when the session identity changes`
      );
    }
  });
}

test('[AGENCY-VAULT-P0-10] the licences panel scopes BOTH the vault and the specialist licence resources', () => {
  const source = readFileSync(LICENCES_PANEL, 'utf8');
  assert.ok(
    source.includes("agencyVaultResourceKey(sessionScope, 'gm25-agency-vault-lic'"),
    'the statutory vault resource must be identity-scoped'
  );
  assert.ok(
    source.includes("agencyVaultResourceKey(sessionScope, 'gm25-agency-specialist-lic'"),
    'the specialist licence resource must be identity-scoped'
  );
  const legacy = source.match(/resourceKey:\s*`[^`]*\$\{authUser\?\.tenantId/g);
  assert.equal(legacy, null, 'no tenant-only resource key may survive in the licences panel');
});
