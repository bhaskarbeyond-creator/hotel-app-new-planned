import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  complianceDocBuyerProjectionSchema,
  complianceDocFullRecordSchema,
  complianceDocPageSchema,
  complianceDocRecordSchema,
  fetchComplianceDocs,
  isFullComplianceDocRecord,
} from '../src/domain/waveCClient';

const ROOT = process.cwd();

const VALID_BUYER_PROJECTION = {
  id: '11111111-1111-4111-8111-111111111111',
  docType: 'LABOUR_LICENSE' as const,
  expiryDate: '2027-12-31',
  status: 'VERIFIED' as const,
  effectiveStatus: 'VERIFIED' as const,
};

const VALID_ADMIN_AGENCY_RECORD = {
  id: '22222222-2222-4222-8222-222222222222',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  agencyUserId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  submittedByUserId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  docType: 'FSSAI' as const,
  refMasked: 'FSS-1A2B3C',
  expiryDate: '2028-06-30',
  status: 'PENDING' as const,
  latestReviewDecision: 'VERIFIED' as const,
  effectiveStatus: 'VERIFIED' as const,
  createdAt: '2026-12-30T10:15:00.000Z',
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('[PACK-W118-01] BUYER privacy projection validates cleanly via complianceDocRecordSchema, page schema, and fetchComplianceDocs', async () => {
  const recParse = complianceDocRecordSchema.safeParse(VALID_BUYER_PROJECTION);
  assert.equal(recParse.success, true);
  if (recParse.success) {
    assert.equal(isFullComplianceDocRecord(recParse.data), false);
    assert.equal('tenantId' in recParse.data, false);
    assert.equal('agencyUserId' in recParse.data, false);
    assert.equal('refMasked' in recParse.data, false);
    assert.equal('createdAt' in recParse.data, false);
  }

  assert.equal(complianceDocBuyerProjectionSchema.safeParse(VALID_BUYER_PROJECTION).success, true);
  assert.equal(complianceDocFullRecordSchema.safeParse(VALID_BUYER_PROJECTION).success, false);

  const pageParse = complianceDocPageSchema.safeParse({
    items: [
      VALID_BUYER_PROJECTION,
      {
        id: '33333333-3333-4333-8333-333333333333',
        docType: 'INSURANCE',
        expiryDate: '2027-02-15',
        status: 'PENDING',
        effectiveStatus: 'EXPIRING_SOON',
      },
    ],
    nextCursor: 'cur-buyer-1',
  });
  assert.equal(pageParse.success, true);

  const fetched = await fetchComplianceDocs(
    'cookie-session-token',
    { limit: 25, dir: 'desc' },
    async () =>
      makeJsonResponse({
        ok: true,
        data: { items: [VALID_BUYER_PROJECTION], nextCursor: null },
      })
  );
  assert.equal(fetched.ok, true);
  if (fetched.ok) {
    assert.equal(fetched.mode, 'LIVE');
    assert.equal(fetched.data.items.length, 1);
    assert.equal(fetched.data.items[0].docType, 'LABOUR_LICENSE');
    assert.equal(isFullComplianceDocRecord(fetched.data.items[0]), false);
  }
});

test('[PACK-W118-02] ADMIN and AGENCY full records remain strictly validated with zero weakening', async () => {
  const fullWithOptional = complianceDocRecordSchema.safeParse(VALID_ADMIN_AGENCY_RECORD);
  assert.equal(fullWithOptional.success, true);
  if (fullWithOptional.success) {
    assert.equal(isFullComplianceDocRecord(fullWithOptional.data), true);
    assert.equal(fullWithOptional.data.refMasked, 'FSS-1A2B3C');
    assert.equal(fullWithOptional.data.latestReviewDecision, 'VERIFIED');
  }

  const baselineFull = {
    id: VALID_ADMIN_AGENCY_RECORD.id,
    tenantId: VALID_ADMIN_AGENCY_RECORD.tenantId,
    agencyUserId: VALID_ADMIN_AGENCY_RECORD.agencyUserId,
    docType: VALID_ADMIN_AGENCY_RECORD.docType,
    refMasked: VALID_ADMIN_AGENCY_RECORD.refMasked,
    expiryDate: VALID_ADMIN_AGENCY_RECORD.expiryDate,
    status: VALID_ADMIN_AGENCY_RECORD.status,
    effectiveStatus: VALID_ADMIN_AGENCY_RECORD.effectiveStatus,
    createdAt: VALID_ADMIN_AGENCY_RECORD.createdAt,
  };
  assert.equal(complianceDocRecordSchema.safeParse(baselineFull).success, true);
  assert.equal(complianceDocFullRecordSchema.safeParse(baselineFull).success, true);
  assert.equal(complianceDocBuyerProjectionSchema.safeParse(baselineFull).success, false);

  const fetched = await fetchComplianceDocs(
    'cookie-session-token',
    { limit: 25 },
    async () =>
      makeJsonResponse({
        ok: true,
        data: { items: [VALID_ADMIN_AGENCY_RECORD], nextCursor: null },
      })
  );
  assert.equal(fetched.ok, true);
  if (fetched.ok) {
    assert.equal(isFullComplianceDocRecord(fetched.data.items[0]), true);
  }
});

test('[PACK-W118-03] Negative guards: rejects partial ADMIN/AGENCY payloads, unmasked PII, null fields & BUYER leaks', () => {
  // 1. Unmasked Aadhaar / PAN / arbitrary refMasked must fail closed
  for (const badRef of ['123456789012', 'ABCDE1234F', 'FSS-123', '']) {
    const res = complianceDocRecordSchema.safeParse({
      ...VALID_ADMIN_AGENCY_RECORD,
      refMasked: badRef,
    });
    assert.equal(res.success, false, `Expected unmasked/invalid refMasked '${badRef}' to fail`);
  }

  // 2. Partial ADMIN/AGENCY records omitting ANY required privileged field must fail closed
  const privilegedKeys = ['tenantId', 'agencyUserId', 'refMasked', 'createdAt'] as const;
  for (const omittedKey of privilegedKeys) {
    const partial = { ...VALID_ADMIN_AGENCY_RECORD } as Record<string, unknown>;
    delete partial[omittedKey];
    assert.equal(
      complianceDocRecordSchema.safeParse(partial).success,
      false,
      `Partial record missing '${omittedKey}' must fail closed`
    );
    assert.equal(
      complianceDocFullRecordSchema.safeParse(partial).success,
      false,
      `Full schema missing '${omittedKey}' must fail closed`
    );
  }

  // 3. Explicit null on omitted BUYER fields must fail closed
  for (const nullKey of privilegedKeys) {
    assert.equal(
      complianceDocRecordSchema.safeParse({
        ...VALID_BUYER_PROJECTION,
        [nullKey]: null,
      }).success,
      false,
      `Null '${nullKey}' must fail closed`
    );
  }

  // 4. BUYER-shaped payload must fail if audit/review fields leak in without full record shape
  assert.equal(
    complianceDocRecordSchema.safeParse({
      ...VALID_BUYER_PROJECTION,
      submittedByUserId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    }).success,
    false
  );
  assert.equal(
    complianceDocRecordSchema.safeParse({
      ...VALID_BUYER_PROJECTION,
      latestReviewDecision: 'VERIFIED',
    }).success,
    false
  );

  // 5. Strict BUYER projection rejects any leaked privileged or unexpected key
  assert.equal(
    complianceDocBuyerProjectionSchema.safeParse({
      ...VALID_BUYER_PROJECTION,
      refMasked: 'FSS-1A2B3C',
    }).success,
    false
  );
  assert.equal(
    complianceDocBuyerProjectionSchema.safeParse({
      ...VALID_BUYER_PROJECTION,
      unexpectedField: 'leak',
    }).success,
    false
  );

  // 6. Malformed shared base fields fail closed
  assert.equal(
    complianceDocRecordSchema.safeParse({ ...VALID_BUYER_PROJECTION, id: '' }).success,
    false
  );
  assert.equal(
    complianceDocRecordSchema.safeParse({ ...VALID_BUYER_PROJECTION, expiryDate: '31-12-2027' })
      .success,
    false
  );
  assert.equal(
    complianceDocRecordSchema.safeParse({ ...VALID_BUYER_PROJECTION, docType: 'AADHAAR' }).success,
    false
  );
});

test('[PACK-W118-04] fetchComplianceDocs fails closed on malformed partial response and matches waveCApi BUYER contract', async () => {
  const malformed = await fetchComplianceDocs(
    'cookie-session-token',
    {},
    async () =>
      makeJsonResponse({
        ok: true,
        data: {
          items: [
            {
              ...VALID_BUYER_PROJECTION,
              refMasked: 'FSS-1A2B3C',
            },
          ],
          nextCursor: null,
        },
      })
  );
  assert.equal(malformed.ok, false);
  if (!malformed.ok) {
    assert.equal(malformed.code, 'INVALID_RESPONSE_SCHEMA');
  }

  const waveCApiSrc = fs.readFileSync(path.join(ROOT, 'server/waveCApi.ts'), 'utf8');
  assert.match(
    waveCApiSrc,
    /if \(role === 'BUYER'\) \{[\s\S]*?id:[\s\S]*?docType:[\s\S]*?expiryDate\b[\s\S]*?status:[\s\S]*?effectiveStatus\b[\s\S]*?\}/
  );
});
