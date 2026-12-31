import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ATOMIC_FINANCE_DECISION_ORDER,
  DEFAULT_MFA_STEP_UP_MAX_TTL_MS,
  assertAtomicFinanceDecisionOrder,
  assertMakerCheckerSeparation,
  assertStepUpGrantValid,
  type StepUpGrantRecord,
} from './v4MakerCheckerContract';

const TENANT_A = '00000000-0000-4000-8000-000000000010';
const TENANT_B = '00000000-0000-4000-8000-000000000020';
const MAKER_ID = '00000000-0000-4000-8000-000000000101';
const CHECKER_ID = '00000000-0000-4000-8000-000000000202';
const BASE_NOW_MS = 1_700_000_000_000;

function makeValidGrant(overrides: Partial<StepUpGrantRecord> = {}): StepUpGrantRecord {
  return {
    id: 'grant-001',
    tenantId: TENANT_A,
    userId: CHECKER_ID,
    action: 'FINANCE_TDS_POSTING_APPROVE',
    issuedAt: BASE_NOW_MS - 30_000,
    expiresAt: BASE_NOW_MS + 270_000, // exactly 300,000 ms (5m) total TTL
    consumedAt: null,
    ...overrides,
  };
}

test('[PACK-W19-01] Maker-checker ignores spoofed bodyMakerUserId, requires persisted maker, and blocks self-approval', () => {
  // 1. Spoofed bodyMakerUserId cannot disguise self-approval when persistedMakerUserId === checkerUserId
  const selfWithSpoofedBody = assertMakerCheckerSeparation({
    persistedMakerUserId: MAKER_ID,
    checkerUserId: MAKER_ID.toUpperCase(), // casing bypass attempt
    bodyMakerUserId: CHECKER_ID, // attacker tries to spoof distinct maker in request body
  });
  assert.equal(selfWithSpoofedBody.ok, false);
  if (!selfWithSpoofedBody.ok) {
    assert.equal(selfWithSpoofedBody.status, 400);
    assert.equal(selfWithSpoofedBody.error, 'SELF_APPROVAL_FORBIDDEN');
    assert.equal(selfWithSpoofedBody.bodyMakerIgnored, true);
  }

  // 2. Spoofed bodyMakerUserId cannot rescue a missing persisted maker
  for (const missingMaker of [null, undefined, '', '   ']) {
    const missingResult = assertMakerCheckerSeparation({
      persistedMakerUserId: missingMaker,
      checkerUserId: CHECKER_ID,
      bodyMakerUserId: MAKER_ID,
    });
    assert.equal(missingResult.ok, false);
    if (!missingResult.ok) {
      assert.equal(missingResult.status, 409);
      assert.equal(missingResult.error, 'PROPOSAL_MAKER_MISSING');
      assert.equal(missingResult.bodyMakerIgnored, true);
    }
  }

  // 3. Valid distinct checker passes even if untrusted bodyMakerUserId tries to spoof checker's own ID
  const validWithNoiseBody = assertMakerCheckerSeparation({
    persistedMakerUserId: MAKER_ID,
    checkerUserId: CHECKER_ID,
    bodyMakerUserId: CHECKER_ID,
  });
  assert.equal(validWithNoiseBody.ok, true);
  if (validWithNoiseBody.ok) {
    assert.equal(validWithNoiseBody.status, 200);
    assert.equal(validWithNoiseBody.makerUserId, MAKER_ID);
    assert.equal(validWithNoiseBody.checkerUserId, CHECKER_ID);
    assert.equal(validWithNoiseBody.bodyMakerIgnored, true);
  }
});

test('[PACK-W19-02] Step-up grant rejects consumed/reused, expired, >5m TTL, cross-tenant, and wrong-action grants', () => {
  // Valid grant at exact 5m (300,000 ms) TTL passes
  const validRes = assertStepUpGrantValid({
    grant: makeValidGrant(),
    nowMs: BASE_NOW_MS,
    maxTtlMs: DEFAULT_MFA_STEP_UP_MAX_TTL_MS,
    requiredAction: 'FINANCE_TDS_POSTING_APPROVE',
    tenantId: TENANT_A,
    expectedUserId: CHECKER_ID,
  });
  assert.equal(validRes.ok, true);
  if (validRes.ok) {
    assert.equal(validRes.status, 200);
    assert.equal(validRes.ttlMs, 300_000);
  }

  // 1. Already-consumed grant -> 409 MFA_GRANT_REUSED (camelCase & snake_case & boolean)
  for (const reusedVariant of [
    { consumedAt: new Date(BASE_NOW_MS - 1_000).toISOString() },
    { consumed_at: BASE_NOW_MS - 500 },
    { used: true },
  ]) {
    const res = assertStepUpGrantValid({
      grant: makeValidGrant(reusedVariant),
      nowMs: BASE_NOW_MS,
      maxTtlMs: 300_000,
      requiredAction: 'FINANCE_TDS_POSTING_APPROVE',
      tenantId: TENANT_A,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 409);
      assert.equal(res.error, 'MFA_GRANT_REUSED');
    }
  }

  // 2. Expired grant (at exact boundary and past boundary) -> 401 STEP_UP_GRANT_EXPIRED
  for (const nowAtOrPastExpiry of [BASE_NOW_MS + 270_000, BASE_NOW_MS + 270_001]) {
    const expiredRes = assertStepUpGrantValid({
      grant: makeValidGrant(),
      nowMs: nowAtOrPastExpiry,
      maxTtlMs: 300_000,
      requiredAction: 'FINANCE_TDS_POSTING_APPROVE',
      tenantId: TENANT_A,
    });
    assert.equal(expiredRes.ok, false);
    if (!expiredRes.ok) {
      assert.equal(expiredRes.status, 401);
      assert.equal(expiredRes.error, 'STEP_UP_GRANT_EXPIRED');
    }
  }

  // 3. TTL > 5 min (300,001 ms) -> 400 MFA_GRANT_TTL_EXCEEDED
  const oversizedTtlRes = assertStepUpGrantValid({
    grant: makeValidGrant({
      issuedAt: BASE_NOW_MS,
      expiresAt: BASE_NOW_MS + 300_001,
    }),
    nowMs: BASE_NOW_MS + 1_000,
    maxTtlMs: 300_000,
    requiredAction: 'FINANCE_TDS_POSTING_APPROVE',
    tenantId: TENANT_A,
  });
  assert.equal(oversizedTtlRes.ok, false);
  if (!oversizedTtlRes.ok) {
    assert.equal(oversizedTtlRes.status, 400);
    assert.equal(oversizedTtlRes.error, 'MFA_GRANT_TTL_EXCEEDED');
  }

  // 4. Cross-tenant grant -> 403 FORBIDDEN
  const crossTenantRes = assertStepUpGrantValid({
    grant: makeValidGrant({ tenantId: TENANT_B }),
    nowMs: BASE_NOW_MS,
    maxTtlMs: 300_000,
    requiredAction: 'FINANCE_TDS_POSTING_APPROVE',
    tenantId: TENANT_A,
  });
  assert.equal(crossTenantRes.ok, false);
  if (!crossTenantRes.ok) {
    assert.equal(crossTenantRes.status, 403);
    assert.equal(crossTenantRes.error, 'FORBIDDEN');
  }

  // 5. Wrong action -> 403 FORBIDDEN
  const wrongActionRes = assertStepUpGrantValid({
    grant: makeValidGrant({ action: 'EXPORT_REPORTS' }),
    nowMs: BASE_NOW_MS,
    maxTtlMs: 300_000,
    requiredAction: 'FINANCE_TDS_POSTING_APPROVE',
    tenantId: TENANT_A,
  });
  assert.equal(wrongActionRes.ok, false);
  if (!wrongActionRes.ok) {
    assert.equal(wrongActionRes.status, 403);
    assert.equal(wrongActionRes.error, 'FORBIDDEN');
  }
});

test('[PACK-W19-03] Atomic finance decision tx order enforces exact 7-step sequence and rejects any reordering or omission', () => {
  const exactRes = assertAtomicFinanceDecisionOrder([...ATOMIC_FINANCE_DECISION_ORDER]);
  assert.equal(exactRes.ok, true);
  if (exactRes.ok) {
    assert.equal(exactRes.status, 200);
    assert.deepEqual(exactRes.steps, [
      'maker_checker',
      'advisory_lock',
      'terminal_check',
      'consume_mfa',
      'insert_decision',
      'insert_posting',
      'commit',
    ]);
  }

  // Bad permutations: MFA consumed before lock/terminal_check, posting before decision, missing steps, extra steps
  const badOrders: string[][] = [
    [
      'maker_checker',
      'consume_mfa',
      'advisory_lock',
      'terminal_check',
      'insert_decision',
      'insert_posting',
      'commit',
    ],
    [
      'maker_checker',
      'advisory_lock',
      'terminal_check',
      'consume_mfa',
      'insert_posting',
      'insert_decision',
      'commit',
    ],
    [
      'advisory_lock',
      'maker_checker',
      'terminal_check',
      'consume_mfa',
      'insert_decision',
      'insert_posting',
      'commit',
    ],
    [
      'maker_checker',
      'advisory_lock',
      'terminal_check',
      'insert_decision',
      'insert_posting',
      'commit',
    ],
    [
      'maker_checker',
      'advisory_lock',
      'terminal_check',
      'consume_mfa',
      'insert_decision',
      'insert_posting',
    ],
    [
      'maker_checker',
      'advisory_lock',
      'terminal_check',
      'consume_mfa',
      'insert_decision',
      'insert_posting',
      'commit',
      'extra_step',
    ],
  ];

  for (const steps of badOrders) {
    const res = assertAtomicFinanceDecisionOrder(steps);
    assert.equal(res.ok, false, `Expected tx order ${JSON.stringify(steps)} to fail`);
    if (!res.ok) {
      assert.equal(res.status, 409);
      assert.equal(res.error, 'INVALID_ATOMIC_TX_ORDER');
    }
  }
});

test('[PACK-W19-04] Standalone contract contains zero reserved service-role tokens', () => {
  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4MakerCheckerContract.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4MakerCheckerContract.test.ts'),
    'utf8'
  );
  const banned = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(banned), false);
  assert.equal(testSrc.includes(banned), false);
});
