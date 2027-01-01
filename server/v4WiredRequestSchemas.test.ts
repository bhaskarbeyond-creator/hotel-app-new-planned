import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_PAGINATION_LIMIT,
  MAX_PAGINATION_LIMIT,
  WIRED_MUTATION_REQUEST_VALIDATORS,
  validateApprovalDecisionRequest,
  validateAttendanceCheckInRequest,
  validateComplianceDocUploadRequest,
  validateCreateBookingRequest,
  validateCreateDisputeRequest,
  validateCreateShiftQuoteRequest,
  validateCreateStandbyCalloutRequest,
  validateFourRole,
  validateIndianE164Phone,
  validateInvoiceExportRequest,
  validateIsoDate,
  validateIsoTimestamp,
  validatePaginationParams,
  validateSafeText,
  validateUnsignedPaiseString,
  validateUuidV4,
  validateWebhookSubscriptionRequest,
  validateWiredEndpointRequest,
  type SchemaIssue,
} from './v4WiredRequestSchemas.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-9222-222222222222';
const UUID_3 = '33333333-3333-4333-A333-333333333333';
const UUID_4 = '44444444-4444-4444-B444-444444444444';
const VALID_SHA256 = 'a'.repeat(64);
const VALID_IDEM = 'idem-v4-key-0123456789abcdef';

describe('AtithiOps V4 — Wired Operational Request Payload Validators', () => {
  it('1. validates valid payloads across all 9 wired mutation endpoints and normalizes defaults', () => {
    const validPayloads = {
      bookings: {
        propertyId: UUID_1,
        buyerUserId: UUID_2,
        actorRole: 'BUYER',
        cityCode: 'HYD',
        roleCategory: 'BANQUET_SERVER',
        headcount: 24,
        shiftDate: '2026-12-31',
        startsAt: '2026-12-31T17:00:00+05:30',
        endsAt: '2026-12-31T23:30:00+05:30',
        offeredRatePaise: '9007199254740993',
        workerFeePaise: '0',
        contactPhone: '+919876543210',
        notes: 'Report at East Banquet Lawn with black formal trousers',
        idempotencyKey: VALID_IDEM,
      },
      'shift-quotes': {
        bookingId: UUID_1,
        agencyUserId: UUID_2,
        actorRole: 'AGENCY',
        quotedRatePaise: '125000',
        workerFeePaise: '0',
        committedHeadcount: 15,
        validUntil: '2026-12-31T16:00:00Z',
        idempotencyKey: VALID_IDEM,
      },
      'attendance-checkin': {
        assignmentId: UUID_1,
        bookingId: UUID_2,
        qrJti: UUID_3,
        actorId: UUID_4,
        actorRole: 'WORKER',
        eventType: 'CHECK_IN',
        recordedAt: '2026-12-31T17:02:11.123Z',
        coarseZone: 'Main Banquet Porch',
        idempotencyKey: VALID_IDEM,
      },
      'standby-callouts': {
        bookingId: UUID_1,
        standbyPoolId: UUID_2,
        requestedByUserId: UUID_3,
        actorRole: 'BUYER',
        headcountNeeded: 4,
        reportingBy: '2026-12-31T18:00:00+05:30',
        contactPhone: '+918123456789',
        reason: 'Last-minute VIP table addition requires extra stewards',
        idempotencyKey: VALID_IDEM,
      },
      'approvals-decision': {
        approvalId: UUID_1,
        decidedByUserId: UUID_2,
        actorRole: 'ADMIN',
        decision: 'APPROVED',
        decidedAt: '2026-12-31T20:00:00Z',
        reason: 'Attendance sheets match captain report headcount',
        mfaStepUpId: UUID_3,
        idempotencyKey: VALID_IDEM,
      },
      'dispute-creation': {
        bookingId: UUID_1,
        raisedByUserId: UUID_2,
        actorRole: 'WORKER',
        category: 'ATTENDANCE_PROOF',
        disputedAmountPaise: '50000',
        incidentDate: '2026-12-31',
        summary: 'Checked out with supervisor after gate scanner battery died',
        contactPhone: '+917654321098',
        idempotencyKey: VALID_IDEM,
      },
      'compliance-doc-upload': {
        agencyUserId: UUID_1,
        uploadedByUserId: UUID_2,
        actorRole: 'AGENCY',
        docType: 'PSARA_LICENCE',
        docSha256: VALID_SHA256,
        issuedDate: '2026-01-15',
        expiresDate: '2028-01-14',
        maskedRef: 'DOC-REF-XXXX-8910',
        idempotencyKey: VALID_IDEM,
      },
      'invoice-export': {
        tenantId: UUID_1,
        requestedByUserId: UUID_2,
        actorRole: 'ADMIN',
        format: 'PDF',
        periodStartDate: '2026-12-01',
        periodEndDate: '2026-12-31',
        includeGstBreakdown: true,
        idempotencyKey: VALID_IDEM,
      },
      'webhook-subscription': {
        tenantId: UUID_1,
        createdByUserId: UUID_2,
        actorRole: 'ADMIN',
        targetUrl: 'https://hooks.partner-hospitality.example.com/v4/events',
        eventTypes: ['payout.settled', 'booking.allocated'],
        signingKeyId: 'wsec_key_ref_2026_01',
        active: true,
        contactPhone: '+916789012345',
        idempotencyKey: VALID_IDEM,
      },
    } as const;

    assert.equal(Object.keys(WIRED_MUTATION_REQUEST_VALIDATORS).length, 9);

    for (const [endpoint, payload] of Object.entries(validPayloads)) {
      const res = validateWiredEndpointRequest(
        endpoint as keyof typeof WIRED_MUTATION_REQUEST_VALIDATORS,
        payload
      );
      assert.equal(res.ok, true, `Expected ${endpoint} valid payload to pass: ${JSON.stringify(res)}`);
    }

    const invRes = validateInvoiceExportRequest(validPayloads['invoice-export']);
    assert.equal(invRes.ok, true);
    if (invRes.ok) {
      assert.equal(invRes.data.limit, DEFAULT_PAGINATION_LIMIT);
    }

    const checkinRes = validateAttendanceCheckInRequest(validPayloads['attendance-checkin']);
    assert.equal(checkinRes.ok, true);
    if (checkinRes.ok) {
      assert.equal(checkinRes.data.qrJti, UUID_3.toLowerCase());
      assert.equal(checkinRes.data.actorId, UUID_4.toLowerCase());
    }
  });

  it('2. enforces strict RFC-4122 UUIDv4 format and rejects v1/v7/malformed UUIDs', () => {
    const validIssues: SchemaIssue[] = [];
    assert.equal(validateUuidV4(UUID_3, 'id', validIssues), UUID_3.toLowerCase());
    assert.equal(validIssues.length, 0);

    const invalidUuids = [
      '11111111-1111-1111-8111-111111111111', // version 1
      '11111111-1111-7111-8111-111111111111', // version 7
      '11111111-1111-4111-c111-111111111111', // invalid variant nibble c
      'not-a-uuid',
      '',
    ];
    for (const bad of invalidUuids) {
      const issues: SchemaIssue[] = [];
      assert.equal(validateUuidV4(bad, 'bookingId', issues), null);
      assert.equal(issues[0]?.code, 'INVALID_UUID_V4');
    }
  });

  it('3. validates calendar-accurate ISO-8601 dates & timestamps and rejects impossible calendar dates and inverted ranges', () => {
    const okIssues: SchemaIssue[] = [];
    assert.equal(validateIsoDate('2024-02-29', 'shiftDate', okIssues), '2024-02-29'); // leap year
    assert.equal(validateIsoTimestamp('2026-12-31T23:59:59.500+05:30', 'startsAt', okIssues), '2026-12-31T23:59:59.500+05:30');
    assert.equal(okIssues.length, 0);

    for (const badDate of ['2026-02-29', '2026-02-30', '2026-13-01', '31-12-2026', '2026/12/31']) {
      const issues: SchemaIssue[] = [];
      assert.equal(validateIsoDate(badDate, 'shiftDate', issues), null);
      assert.equal(issues[0]?.code, 'INVALID_ISO_DATE');
    }

    for (const badTs of ['2026-12-31T10:00:00', '2026-02-30T10:00:00Z', '2026-12-31T25:00:00Z']) {
      const issues: SchemaIssue[] = [];
      assert.equal(validateIsoTimestamp(badTs, 'recordedAt', issues), null);
      assert.equal(issues[0]?.code, 'INVALID_ISO_TIMESTAMP');
    }

    // endsAt <= startsAt fails on booking
    const invertedBooking = validateCreateBookingRequest({
      propertyId: UUID_1,
      buyerUserId: UUID_2,
      actorRole: 'BUYER',
      cityCode: 'BLR',
      roleCategory: 'STEWARD',
      headcount: 10,
      shiftDate: '2026-12-31',
      startsAt: '2026-12-31T18:00:00Z',
      endsAt: '2026-12-31T18:00:00Z',
      offeredRatePaise: '100000',
      workerFeePaise: '0',
      contactPhone: '+919876543210',
      idempotencyKey: VALID_IDEM,
    });
    assert.equal(invertedBooking.ok, false);
    if (!invertedBooking.ok) {
      assert.ok(invertedBooking.issues.some((i) => i.field === 'endsAt' && i.code === 'INVALID_RANGE'));
    }

    // expiresDate <= issuedDate fails on compliance doc
    const badCompliance = validateComplianceDocUploadRequest({
      agencyUserId: UUID_1,
      uploadedByUserId: UUID_2,
      actorRole: 'AGENCY',
      docType: 'GST_CERT',
      docSha256: VALID_SHA256,
      issuedDate: '2026-06-01',
      expiresDate: '2026-06-01',
      maskedRef: 'GST-REF-XXXX-1234',
      idempotencyKey: VALID_IDEM,
    });
    assert.equal(badCompliance.ok, false);
    if (!badCompliance.ok) {
      assert.ok(badCompliance.issues.some((i) => i.field === 'expiresDate' && i.code === 'INVALID_RANGE'));
    }
  });

  it('4. enforces unsigned BigInt paise strings and permanent workerFeePaise === "0" invariant', () => {
    const okIssues: SchemaIssue[] = [];
    assert.equal(validateUnsignedPaiseString('9007199254740993', 'offeredRatePaise', okIssues), '9007199254740993');
    assert.equal(validateUnsignedPaiseString('0', 'workerFeePaise', okIssues, { exactZeroOnly: true }), '0');
    assert.equal(okIssues.length, 0);

    for (const badPaise of [100, 10.5, -1, '007', '-50', '10.00', '1e5', '']) {
      const issues: SchemaIssue[] = [];
      assert.equal(validateUnsignedPaiseString(badPaise, 'amountPaise', issues), null);
      assert.equal(issues[0]?.code, 'INVALID_PAISE_STRING');
    }

    const nonZeroFeeQuote = validateCreateShiftQuoteRequest({
      bookingId: UUID_1,
      agencyUserId: UUID_2,
      actorRole: 'AGENCY',
      quotedRatePaise: '150000',
      workerFeePaise: '500',
      committedHeadcount: 10,
      validUntil: '2026-12-31T15:00:00Z',
      idempotencyKey: VALID_IDEM,
    });
    assert.equal(nonZeroFeeQuote.ok, false);
    if (!nonZeroFeeQuote.ok) {
      assert.ok(nonZeroFeeQuote.issues.some((i) => i.field === 'workerFeePaise' && i.code === 'INVARIANT_VIOLATION'));
    }
  });

  it('5. validates strict Indian E.164 phones and strict 4-role enum (forbidding SYSTEM and OPERATOR)', () => {
    const phoneOkIssues: SchemaIssue[] = [];
    assert.equal(validateIndianE164Phone('+919900112233', 'contactPhone', phoneOkIssues), '+919900112233');
    assert.equal(phoneOkIssues.length, 0);

    for (const badPhone of ['9876543210', '+915876543210', '+91-9876543210', '+14155550100', '+91987654321']) {
      const issues: SchemaIssue[] = [];
      assert.equal(validateIndianE164Phone(badPhone, 'contactPhone', issues), null);
      assert.equal(issues[0]?.code, 'INVALID_INDIAN_PHONE');
    }

    for (const role of ['SYSTEM', 'OPERATOR', 'admin', 'SUPER_ADMIN', '']) {
      const issues: SchemaIssue[] = [];
      assert.equal(validateFourRole(role, 'actorRole', issues), null);
      assert.equal(issues[0]?.code, 'FORBIDDEN_ROLE');
    }

    // Cross-role enforcement: WORKER cannot post approval decision or create booking
    const workerApproval = validateApprovalDecisionRequest({
      approvalId: UUID_1,
      decidedByUserId: UUID_2,
      actorRole: 'WORKER',
      decision: 'APPROVED',
      decidedAt: '2026-12-31T12:00:00Z',
      reason: 'Attempting unauthorized self-approval',
      idempotencyKey: VALID_IDEM,
    });
    assert.equal(workerApproval.ok, false);
    if (!workerApproval.ok) {
      assert.ok(workerApproval.issues.some((i) => i.field === 'actorRole' && i.code === 'FORBIDDEN_ROLE'));
    }
  });

  it('6. rejects raw Aadhaar (ASCII + Indic digits), PAN, OTP, Bearer tokens, and JWT fragments in safe text fields', () => {
    const piiPayloads = [
      'Worker Aadhaar 2345 6789 0123 attached',
      'Devanagari Aadhaar १२३४५६७८९०१२ pasted here',
      'Telugu Aadhaar ౧౨౩౪ ౫౬౭౮ ౯౦౧౨ pasted here',
      'PAN number ABCDE1234F provided',
      'Customer shared OTP 482910 over call',
      'Pin verification code 654321',
      'Authorization Bearer live-session-token-998877',
      `Embedded ${'eyJ'}hbGciOiJIUzI1NiJ9.${'eyJ'}zdWIiOiIxMjMifQ fragment`,
    ];

    for (const unsafeText of piiPayloads) {
      const issues: SchemaIssue[] = [];
      assert.equal(validateSafeText(unsafeText, 'reason', issues, { min: 3, max: 300 }), null);
      assert.equal(issues[0]?.code, 'UNSAFE_PII_OR_TEXT', `Expected PII rejection for: ${unsafeText}`);
    }

    const disputeWithPan = validateCreateDisputeRequest({
      bookingId: UUID_1,
      raisedByUserId: UUID_2,
      actorRole: 'BUYER',
      category: 'PAYOUT_DELAY',
      disputedAmountPaise: '50000',
      incidentDate: '2026-12-31',
      summary: 'Waiter shared PAN ABCDE1234F instead of shift receipt',
      contactPhone: '+919876543210',
      idempotencyKey: VALID_IDEM,
    });
    assert.equal(disputeWithPan.ok, false);
    if (!disputeWithPan.ok) {
      assert.ok(disputeWithPan.issues.some((i) => i.field === 'summary' && i.code === 'UNSAFE_PII_OR_TEXT'));
    }
  });

  it('7. enforces bounded pagination (limit 1..100, default 25) and blocks private/HTTP webhook SSRF URLs', () => {
    assert.equal(DEFAULT_PAGINATION_LIMIT, 25);
    assert.equal(MAX_PAGINATION_LIMIT, 100);

    const pagOk: SchemaIssue[] = [];
    assert.deepEqual(validatePaginationParams(undefined, undefined, pagOk), { limit: 25 });
    assert.deepEqual(validatePaginationParams(100, 'cursor-abc-1', pagOk), { limit: 100, cursor: 'cursor-abc-1' });
    assert.equal(pagOk.length, 0);

    for (const badLimit of [0, -1, 101, 2.5, '25']) {
      const issues: SchemaIssue[] = [];
      validatePaginationParams(badLimit, undefined, issues);
      assert.equal(issues[0]?.code, 'INVALID_PAGINATION');
    }

    const badWebhookUrls = [
      'http://hooks.example.com/events',
      'https://localhost/webhook',
      'https://127.0.0.1/webhook',
      'https://169.254.169.254/latest/meta-data',
      'https://192.168.1.50/internal',
      'https://user:pass@hooks.example.com/events',
    ];
    for (const targetUrl of badWebhookUrls) {
      const res = validateWebhookSubscriptionRequest({
        tenantId: UUID_1,
        createdByUserId: UUID_2,
        actorRole: 'ADMIN',
        targetUrl,
        eventTypes: ['payout.settled'],
        signingKeyId: 'wsec_key_ref_2026_01',
        active: true,
        contactPhone: '+919876543210',
        idempotencyKey: VALID_IDEM,
      });
      assert.equal(res.ok, false, `Expected URL rejection for ${targetUrl}`);
      if (!res.ok) {
        assert.ok(res.issues.some((i) => i.field === 'targetUrl' && i.code === 'INVALID_URL'));
      }
    }
  });

  it('8. rejects unknown fields, prototype-pollution keys, non-object bodies, and guarantees zero external dependencies', () => {
    const unknownKeyRes = validateCreateStandbyCalloutRequest({
      bookingId: UUID_1,
      standbyPoolId: UUID_2,
      requestedByUserId: UUID_3,
      actorRole: 'BUYER',
      headcountNeeded: 2,
      reportingBy: '2026-12-31T18:00:00Z',
      contactPhone: '+919876543210',
      reason: 'Need two more standby servers for main hall',
      idempotencyKey: VALID_IDEM,
      walletBalancePaise: '999999',
    });
    assert.equal(unknownKeyRes.ok, false);
    if (!unknownKeyRes.ok) {
      assert.ok(
        unknownKeyRes.issues.some(
          (i) => i.field === 'walletBalancePaise' && i.code === 'UNKNOWN_FIELD'
        )
      );
    }

    const protoObj = JSON.parse(
      `{"propertyId":"${UUID_1}","buyerUserId":"${UUID_2}","actorRole":"BUYER","cityCode":"HYD","roleCategory":"STEWARD","headcount":5,"shiftDate":"2026-12-31","startsAt":"2026-12-31T17:00:00Z","endsAt":"2026-12-31T21:00:00Z","offeredRatePaise":"100000","workerFeePaise":"0","contactPhone":"+919876543210","idempotencyKey":"${VALID_IDEM}","constructor":{"polluted":true}}`
    );
    const protoRes = validateCreateBookingRequest(protoObj);
    assert.equal(protoRes.ok, false);
    if (!protoRes.ok) {
      assert.ok(protoRes.issues.some((i) => i.field === 'constructor' && i.code === 'UNKNOWN_FIELD'));
    }

    const arrBodyRes = validateCreateBookingRequest([]);
    assert.equal(arrBodyRes.ok, false);
    if (!arrBodyRes.ok) {
      assert.equal(arrBodyRes.issues[0]?.code, 'INVALID_OBJECT');
    }

    const schemaSource = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4WiredRequestSchemas.ts'),
      'utf8'
    );
    assert.equal(/\bimport\s+/.test(schemaSource), false);
    assert.equal(/\brequire\s*\(/.test(schemaSource), false);
  });
});
