import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ApiResponseSchemaError,
  assertValidApiResponseEnvelope,
  isSensitiveFieldKey,
  splitKeySegments,
  validateApiResponseEnvelope,
} from './v4ApiResponseSchemaGuard.js';

describe('AtithiOps V4 — API Response Envelope & PII Egress Schema Guard', () => {
  it('1. accepts valid ok:true and ok:false envelopes with 4 allowed roles, BigInt/integer-string paise, and safe lookalike keys', () => {
    const successPayload = {
      ok: true,
      requestId: 'req_v4_01JABC9876543210',
      data: {
        actorRole: 'WORKER',
        allowedRoles: ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'],
        roleCode: 'AGENCY',
        role_code: 'BUYER',
        companyName: 'Sunrise Hospitality Pvt Ltd',
        panelId: 'panel-kyc-summary',
        adoptionStatus: 'VERIFIED',
        secretariatNote: 'No raw sensitive data emitted',
        maskedRef: 'XXXX-XXXX-4321',
        upiVerified: true,
        earnings: {
          grossPaise: '10050',
          workerFeePaise: '0',
          bonus_paise: 0n,
          totalSettlementPaise: 9007199254740993n,
        },
        shifts: [
          {
            shiftId: 'sh-101',
            role: 'WORKER',
            payout_paise: '50000',
          },
        ],
      },
    };

    const okRes = validateApiResponseEnvelope(successPayload);
    assert.equal(okRes.ok, true);
    assert.deepEqual(okRes.violations, []);
    assert.equal(assertValidApiResponseEnvelope(successPayload), successPayload);

    const errorPayload = {
      ok: false,
      requestId: 'req-err-42',
      error: {
        code: 'SHIFT_CONFLICT',
        message: 'Shift already closed by buyer.',
        actorRole: 'BUYER',
        penalty_paise: '0',
      },
    };

    const errRes = validateApiResponseEnvelope(errorPayload);
    assert.equal(errRes.ok, true);
    assert.deepEqual(errRes.violations, []);
  });

  it('2. rejects all 12 mandatory PII & secret field keys at top-level data, nested objects, arrays, and error payloads', () => {
    const mandatoryLeakKeys = [
      'passwordHash',
      'password_hash',
      'aadhaar',
      'aadhar',
      'pan',
      'pan_number',
      'otp',
      'secret',
      'tokenHash',
      'apiKey',
      'upi_id',
      'bank_account_no',
    ];

    for (const leakKey of mandatoryLeakKeys) {
      const nestedPayload = {
        ok: true,
        requestId: `req-leak-${leakKey}`,
        data: {
          worker: {
            profile: {
              [leakKey]: 'redacted-test-fixture',
            },
          },
        },
      };

      const res = validateApiResponseEnvelope(nestedPayload);
      assert.equal(res.ok, false, `Expected ${leakKey} in nested object to be rejected`);
      assert.ok(
        res.violations.some(
          (v) =>
            v.code === 'PII_OR_SECRET_KEY_LEAK' &&
            v.path === `$.data.worker.profile.${leakKey}`
        ),
        `Missing expected violation path for ${leakKey}: ${JSON.stringify(res.violations)}`
      );

      const errorLeakPayload = {
        ok: false,
        requestId: `req-err-leak-${leakKey}`,
        error: {
          code: 'VALIDATION_FAILED',
          details: [
            {
              [leakKey]: 'leaked-in-error-array',
            },
          ],
        },
      };

      const errRes = validateApiResponseEnvelope(errorLeakPayload);
      assert.equal(errRes.ok, false, `Expected ${leakKey} in error array to be rejected`);
      assert.ok(
        errRes.violations.some(
          (v) =>
            v.code === 'PII_OR_SECRET_KEY_LEAK' &&
            v.path === `$.error.details[0].${leakKey}`
        )
      );
    }
  });

  it('3. enforces case-insensitive, segment-aware compound key checks without false positives on innocent words', () => {
    assert.deepEqual(splitKeySegments('workerAadhaarNo'), ['worker', 'aadhaar', 'no']);
    assert.deepEqual(splitKeySegments('USER_OTP_CODE'), ['user', 'otp', 'code']);

    const truePositives = [
      'workerAadhaarNo',
      'AADHAR_LAST_DIGITS',
      'USER_OTP_CODE',
      'otpCode',
      'razorpayApiKey',
      'payment_api_key',
      'session_token_hash',
      'AgencyPanNumber',
      'panNo',
      'clientSecret',
      'webhook_secret',
      'beneficiaryBankAccountNo',
      'bankAccountNumber',
      'workerUpiId',
      'userPassword',
      'PASSWORD_HASH',
    ];

    for (const key of truePositives) {
      assert.equal(isSensitiveFieldKey(key), true, `Expected sensitive key detection for "${key}"`);
      const res = validateApiResponseEnvelope({
        ok: true,
        requestId: 'req-compound',
        data: { [key]: 'test-val' },
      });
      assert.equal(res.ok, false);
      assert.equal(res.violations[0]?.code, 'PII_OR_SECRET_KEY_LEAK');
    }

    const falsePositiveGuards = [
      'companyName',
      'panelTitle',
      'adoptionRate',
      'secretariatNote',
      'panoramicView',
      'spanDurationMs',
      'maskedRef',
      'beneficiaryMask',
      'last4',
    ];

    for (const safeKey of falsePositiveGuards) {
      assert.equal(
        isSensitiveFieldKey(safeKey),
        false,
        `Unexpected false positive on safe key "${safeKey}"`
      );
    }
  });

  it('4. enforces strict 4-role allowlist (ADMIN, BUYER, AGENCY, WORKER) and hard fails on SYSTEM, OPERATOR, or lowercase roles', () => {
    const forbiddenCases: Array<{ field: string; value: unknown; expectedPath: string }> = [
      { field: 'role', value: 'SYSTEM', expectedPath: '$.data.role' },
      { field: 'actorRole', value: 'OPERATOR', expectedPath: '$.data.actorRole' },
      { field: 'roleCode', value: 'admin', expectedPath: '$.data.roleCode' },
      { field: 'role_code', value: '', expectedPath: '$.data.role_code' },
      { field: 'roles', value: ['BUYER', 'SYSTEM'], expectedPath: '$.data.roles[1]' },
      { field: 'roles', value: ['WORKER', 'OPERATOR'], expectedPath: '$.data.roles[1]' },
      { field: 'roles', value: 'WORKER', expectedPath: '$.data.roles' },
      { field: 'role', value: null, expectedPath: '$.data.role' },
    ];

    for (const c of forbiddenCases) {
      const res = validateApiResponseEnvelope({
        ok: true,
        requestId: 'req-role-check',
        data: {
          [c.field]: c.value,
        },
      });
      assert.equal(res.ok, false, `Expected failure for ${c.field}=${JSON.stringify(c.value)}`);
      assert.ok(
        res.violations.some((v) => v.code === 'FORBIDDEN_ROLE' && v.path === c.expectedPath),
        `Expected FORBIDDEN_ROLE at ${c.expectedPath}, got ${JSON.stringify(res.violations)}`
      );
    }
  });

  it('5. rejects floating-point numbers, raw JS numbers, negative bigints, malformed strings, and nulls on *_paise / *Paise fields', () => {
    const invalidPaiseInputs: Array<{ key: string; val: unknown }> = [
      { key: 'amount_paise', val: 100.5 },
      { key: 'amountPaise', val: 100 },
      { key: 'fee_paise', val: 0 },
      { key: 'netPayoutPaise', val: -1n },
      { key: 'gross_paise', val: '-50' },
      { key: 'taxPaise', val: '007' },
      { key: 'bonus_paise', val: '10.50' },
      { key: 'tipPaise', val: '1e5' },
      { key: 'discount_paise', val: NaN },
      { key: 'totalPaise', val: null },
      { key: 'adjustment_paise', val: true },
      { key: 'paise', val: 42 },
    ];

    for (const item of invalidPaiseInputs) {
      const res = validateApiResponseEnvelope({
        ok: true,
        requestId: 'req-paise-bad',
        data: {
          ledger: [{ [item.key]: item.val }],
        },
      });
      assert.equal(res.ok, false, `Expected UNSAFE_PAISE_VALUE for ${item.key}`);
      assert.ok(
        res.violations.some(
          (v) => v.code === 'UNSAFE_PAISE_VALUE' && v.path === `$.data.ledger[0].${item.key}`
        ),
        `Got violations: ${JSON.stringify(res.violations)}`
      );
    }

    const validPaiseRes = validateApiResponseEnvelope({
      ok: true,
      requestId: 'req-paise-ok',
      data: {
        zero_paise: '0',
        zeroBig_paise: 0n,
        highPrecisionPaise: '9007199254740993',
        highPrecisionBigIntPaise: 9007199254740995n,
      },
    });
    assert.equal(validPaiseRes.ok, true);
  });

  it('6. enforces strict JSON envelope shape ({ ok, requestId, data | error }) and fails closed on malformed envelopes', () => {
    const malformedPayloads: Array<{ payload: unknown; expectedPath: string }> = [
      { payload: null, expectedPath: '$' },
      { payload: ['not-an-object'], expectedPath: '$' },
      { payload: { ok: 'true', requestId: 'r1', data: {} }, expectedPath: '$.ok' },
      { payload: { ok: true, requestId: '   ', data: {} }, expectedPath: '$.requestId' },
      { payload: { ok: true, requestId: 'req with space', data: {} }, expectedPath: '$.requestId' },
      { payload: { ok: true, requestId: 'r1' }, expectedPath: '$.data' },
      { payload: { ok: true, requestId: 'r1', data: {}, error: 'oops' }, expectedPath: '$.error' },
      { payload: { ok: false, requestId: 'r1' }, expectedPath: '$.error' },
      { payload: { ok: false, requestId: 'r1', error: null }, expectedPath: '$.error' },
      { payload: { ok: false, requestId: 'r1', error: '   ' }, expectedPath: '$.error' },
      { payload: { ok: false, requestId: 'r1', error: { code: '' } }, expectedPath: '$.error.code' },
      { payload: { ok: false, requestId: 'r1', error: 'FAIL', data: { ok: 1 } }, expectedPath: '$.data' },
      { payload: { ok: true, requestId: 'r1', data: {}, extraField: 123 }, expectedPath: '$.extraField' },
    ];

    for (const testCase of malformedPayloads) {
      const res = validateApiResponseEnvelope(testCase.payload);
      assert.equal(res.ok, false, `Expected INVALID_ENVELOPE for ${JSON.stringify(testCase.payload)}`);
      assert.ok(
        res.violations.some(
          (v) => v.code === 'INVALID_ENVELOPE' && v.path === testCase.expectedPath
        ),
        `Expected path ${testCase.expectedPath}, got ${JSON.stringify(res.violations)}`
      );
    }
  });

  it('7. fails closed on circular references, excessive nesting (>32), and throws structured ApiResponseSchemaError', () => {
    const circular: Record<string, unknown> = { label: 'node' };
    circular.self = circular;

    const circularRes = validateApiResponseEnvelope({
      ok: true,
      requestId: 'req-circular',
      data: circular,
    });
    assert.equal(circularRes.ok, false);
    assert.ok(circularRes.violations.some((v) => v.code === 'CIRCULAR_REFERENCE'));

    let deep: Record<string, unknown> = { leaf: 'ok' };
    for (let i = 0; i < 35; i += 1) {
      deep = { next: deep };
    }
    const depthRes = validateApiResponseEnvelope({
      ok: true,
      requestId: 'req-deep',
      data: deep,
    });
    assert.equal(depthRes.ok, false);
    assert.ok(depthRes.violations.some((v) => v.code === 'MAX_DEPTH_EXCEEDED'));

    assert.throws(
      () =>
        assertValidApiResponseEnvelope({
          ok: true,
          requestId: 'req-assert',
          data: {
            role: 'SYSTEM',
            payout_paise: 12.34,
            aadhaar: 'masked',
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof ApiResponseSchemaError);
        assert.equal(err.code, 'API_RESPONSE_SCHEMA_VIOLATION');
        const codes = new Set(err.violations.map((v) => v.code));
        assert.ok(codes.has('FORBIDDEN_ROLE'));
        assert.ok(codes.has('UNSAFE_PAISE_VALUE'));
        assert.ok(codes.has('PII_OR_SECRET_KEY_LEAK'));
        return true;
      }
    );
  });

  it('8. guarantees zero external dependencies inside server/v4ApiResponseSchemaGuard.ts', () => {
    const guardSource = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4ApiResponseSchemaGuard.ts'),
      'utf8'
    );
    assert.equal(/\bimport\s+/.test(guardSource), false);
    assert.equal(/\brequire\s*\(/.test(guardSource), false);
  });
});
