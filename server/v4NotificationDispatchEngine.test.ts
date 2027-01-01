import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  NOTIFICATION_LOCALES,
  NotificationDedupeStore,
  NotificationDispatchError,
  buildNotificationIdempotencyKey,
  isIstQuietHours,
  maskPiiForPreviewLog,
  nextIstMorningIso,
  planNotificationBatch,
  planNotificationDispatch,
} from './v4NotificationDispatchEngine';

const TENANT = 'a2000000-0000-4000-8000-000000000001';
const RECIPIENT = 'b2000000-0000-4000-8000-000000000002';

// Helper: build UTC epoch ms from an IST (+05:30) wall time
function istMs(y: number, m: number, d: number, hh: number, mm: number): number {
  return Date.UTC(y, m - 1, d, hh, mm, 0) - 330 * 60_000;
}

describe('AtithiOps V4 — Pan-India 5-Locale Notification Dispatch Engine', () => {
  it('1. renders all 5 locales (en/te/hi/ta/kn) cleanly with BigInt paise INR formatting and ZERO Number()', () => {
    const dayTime = istMs(2026, 12, 20, 14, 30);
    for (const locale of NOTIFICATION_LOCALES) {
      const plan = planNotificationDispatch({
        tenantId: TENANT,
        recipientId: RECIPIENT,
        recipientRole: 'WORKER',
        recipientContactMasked: '+91 9876543210',
        channel: 'WHATSAPP',
        locale,
        templateCode: 'PAYOUT_DBT_CREDITED',
        eventId: `evt-payout-${locale}`,
        urgency: 'STANDARD',
        nowMs: dayTime,
        params: {
          amountPaise: '9007199254740993', // > MAX_SAFE_INTEGER
          shiftRef: 'SH-1042',
        },
      });
      assert.equal(plan.ok, true);
      assert.equal(plan.decision, 'DISPATCH_NOW');
      assert.equal(plan.locale, locale);
      assert.ok(plan.renderedMessage.includes('₹90071992547409.93'));
      assert.equal(plan.previewLog.recipientContactMasked, '+91******3210');
    }
  });

  it('2. enforces IST quiet hours (22:00..07:00) for non-SOS notifications and wakes at 07:00+05:30', () => {
    assert.equal(isIstQuietHours(istMs(2026, 12, 20, 21, 59)), false);
    assert.equal(isIstQuietHours(istMs(2026, 12, 20, 22, 0)), true);
    assert.equal(isIstQuietHours(istMs(2026, 12, 21, 6, 59)), true);
    assert.equal(isIstQuietHours(istMs(2026, 12, 21, 7, 0)), false);

    const lateNight = planNotificationDispatch({
      tenantId: TENANT,
      recipientId: RECIPIENT,
      recipientRole: 'WORKER',
      channel: 'SMS',
      locale: 'hi',
      templateCode: 'SHIFT_OFFER_ALERT',
      eventId: 'evt-night-1',
      urgency: 'HIGH',
      nowMs: istMs(2026, 12, 20, 22, 15),
      params: {
        roleName: 'Captain',
        venueCode: 'HYD-TAJ-01',
        windowLabel: '18:00-23:00 IST',
        amountPaise: '150000',
      },
    });
    assert.equal(lateNight.decision, 'DEFER_QUIET_HOURS');
    assert.equal(lateNight.quietHoursActive, true);
    assert.equal(lateNight.quietHoursBypassed, false);
    assert.equal(lateNight.scheduledAtIso, '2026-12-21T07:00:00+05:30');

    assert.equal(nextIstMorningIso(istMs(2026, 12, 21, 3, 10)), '2026-12-21T07:00:00+05:30');
  });

  it('3. allows CRITICAL_SOS urgency to bypass IST quiet hours immediately', () => {
    const sos = planNotificationDispatch({
      tenantId: TENANT,
      recipientId: RECIPIENT,
      recipientRole: 'ADMIN',
      channel: 'PUSH',
      locale: 'te',
      templateCode: 'SOS_SAFETY_ESCALATION',
      eventId: 'evt-sos-99',
      urgency: 'CRITICAL_SOS',
      nowMs: istMs(2026, 12, 21, 1, 30),
      params: { venueCode: 'BLR-PALACE', shiftRef: 'SH-8801' },
    });
    assert.equal(sos.decision, 'DISPATCH_NOW');
    assert.equal(sos.quietHoursActive, true);
    assert.equal(sos.quietHoursBypassed, true);
  });

  it('4. rejects raw Aadhaar/PAN/OTP/bank/UPI params and masks any residual PII in previewLog', () => {
    for (const [key, val] of [
      ['aadhaar', '234567890123'],
      ['otp', '482910'],
      ['upi_id', 'ravi@okicici'],
    ] as const) {
      assert.throws(
        () =>
          planNotificationDispatch({
            tenantId: TENANT,
            recipientId: RECIPIENT,
            recipientRole: 'WORKER',
            channel: 'WHATSAPP',
            locale: 'en',
            templateCode: 'PAYOUT_DBT_CREDITED',
            eventId: 'evt-pii-key',
            urgency: 'STANDARD',
            nowMs: istMs(2026, 12, 20, 11, 0),
            params: { amountPaise: '10000', shiftRef: 'SH-1', [key]: val },
          }),
        (err: unknown) => err instanceof NotificationDispatchError && err.code === 'PII_PARAM_FORBIDDEN'
      );
    }

    for (const badText of ['2345 6789 0123', 'ABCDE1234F', 'ravi.k@oksbi', '918273645501']) {
      assert.throws(
        () =>
          planNotificationDispatch({
            tenantId: TENANT,
            recipientId: RECIPIENT,
            recipientRole: 'WORKER',
            channel: 'SMS',
            locale: 'en',
            templateCode: 'PAYOUT_DBT_CREDITED',
            eventId: 'evt-pii-val',
            urgency: 'STANDARD',
            nowMs: istMs(2026, 12, 20, 11, 0),
            params: { amountPaise: '10000', shiftRef: badText },
          }),
        (err: unknown) => err instanceof NotificationDispatchError && err.code === 'RAW_PII_DETECTED'
      );
    }

    const masked = maskPiiForPreviewLog(
      'Check 2345 6789 0123 PAN ABCDE1234F UPI test@okaxis Acct 123456789012 +91 9876543210'
    );
    assert.equal(/2345|ABCDE1234F|test@okaxis|123456789012|987654/.test(masked), false);
  });

  it('5. deduplicates idempotently per (tenantId, recipientId, templateCode, eventId) with bounded eviction', () => {
    const k1 = buildNotificationIdempotencyKey({
      tenantId: TENANT,
      recipientId: RECIPIENT,
      templateCode: 'COMPLIANCE_DOC_EXPIRY',
      eventId: 'doc-101',
    });
    const k2 = buildNotificationIdempotencyKey({
      tenantId: TENANT.toUpperCase(),
      recipientId: RECIPIENT.toUpperCase(),
      templateCode: 'COMPLIANCE_DOC_EXPIRY',
      eventId: 'doc-101',
    });
    assert.equal(k1, k2);

    const store = new NotificationDedupeStore({ maxEntries: 2, ttlMs: 60_000 });
    const now = istMs(2026, 12, 20, 12, 0);
    const req = {
      tenantId: TENANT,
      recipientId: RECIPIENT,
      recipientRole: 'AGENCY',
      channel: 'WHATSAPP' as const,
      locale: 'ta',
      templateCode: 'COMPLIANCE_DOC_EXPIRY' as const,
      eventId: 'doc-101',
      urgency: 'STANDARD' as const,
      nowMs: now,
      params: { agencyCode: 'DECCAN-01', docType: 'EPFO', expiryDate: '2026-12-31' },
    };

    const batch = planNotificationBatch([req, req], store);
    assert.equal(batch[0].decision, 'DISPATCH_NOW');
    assert.equal(batch[1].decision, 'DUPLICATE_SUPPRESSED');

    // Bounded capacity eviction prevents unbounded growth
    store.checkAndRecord('extra-key-2', now);
    store.checkAndRecord('extra-key-3', now);
    assert.equal(store.size(), 2);
  });

  it('6. enforces strict 4-role enum (no SYSTEM) and 5-locale allowlist', () => {
    assert.throws(
      () =>
        planNotificationDispatch({
          tenantId: TENANT,
          recipientId: RECIPIENT,
          recipientRole: 'SYSTEM',
          channel: 'PUSH',
          locale: 'en',
          templateCode: 'SOS_SAFETY_ESCALATION',
          eventId: 'e1',
          urgency: 'CRITICAL_SOS',
          nowMs: istMs(2026, 12, 20, 10, 0),
          params: { venueCode: 'V1', shiftRef: 'S1' },
        }),
      (err: unknown) => err instanceof NotificationDispatchError && err.code === 'INVALID_ROLE'
    );

    assert.throws(
      () =>
        planNotificationDispatch({
          tenantId: TENANT,
          recipientId: RECIPIENT,
          recipientRole: 'BUYER',
          channel: 'PUSH',
          locale: 'fr',
          templateCode: 'COMPLIANCE_DOC_EXPIRY',
          eventId: 'e2',
          urgency: 'STANDARD',
          nowMs: istMs(2026, 12, 20, 10, 0),
          params: { agencyCode: 'A1', docType: 'PSARA', expiryDate: '2026-12-31' },
        }),
      (err: unknown) => err instanceof NotificationDispatchError && err.code === 'INVALID_LOCALE'
    );
  });

  it('7. rejects missing template params, raw JS number money, and uses ZERO external deps or Number() on money', () => {
    assert.throws(
      () =>
        planNotificationDispatch({
          tenantId: TENANT,
          recipientId: RECIPIENT,
          recipientRole: 'WORKER',
          channel: 'SMS',
          locale: 'kn',
          templateCode: 'PAYOUT_DBT_CREDITED',
          eventId: 'e3',
          urgency: 'STANDARD',
          nowMs: istMs(2026, 12, 20, 10, 0),
          params: { amountPaise: 500 as unknown as string, shiftRef: 'S1' },
        }),
      (err: unknown) => err instanceof NotificationDispatchError && err.code === 'INVALID_MONEY'
    );

    const src = fs
      .readFileSync(path.join(process.cwd(), 'server', 'v4NotificationDispatchEngine.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const imports = [...src.matchAll(/import\s+[^'"]+from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.deepEqual(imports, ['node:crypto']);
    assert.equal(/\bNumber\s*\(/.test(src), false);
  });
});
