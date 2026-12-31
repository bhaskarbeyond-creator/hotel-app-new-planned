import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  NotificationContractError,
  createNotificationGuardState,
  dispatchNotificationWithContract,
  renderNotificationTemplate,
  stripNotificationPayloadPii,
  validateNotificationDispatchGuard,
} from './v4NotificationContract.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_FILE = path.join(__dirname, 'v4NotificationContract.ts');

test('[PACK-W46-01] Renders EN/TE/HI templates with strict param allowlist and strips raw PII & GPS', () => {
  const enRendered = renderNotificationTemplate({
    templateId: 'SHIFT_CALLOUT',
    locale: 'en-IN',
    values: {
      workerName: 'Ravi',
      venueZone: 'Banjara Hills',
      shiftDateIst: '2026-12-31',
      roleLabel: 'Banquet Steward',
    },
  });
  assert.equal(enRendered.locale, 'en');
  assert.match(enRendered.renderedBody, /Banjara Hills/);

  const teRendered = renderNotificationTemplate({
    templateId: 'PAYOUT_INITIATED',
    locale: 'te',
    values: {
      workerName: 'Lakshmi',
      amountInr: '₹2,400.00',
      payoutRef: 'PAY-2026-101',
    },
  });
  assert.equal(teRendered.locale, 'te');
  assert.match(teRendered.renderedBody, /రూ\. 0/);

  const hiRendered = renderNotificationTemplate({
    templateId: 'SOS_ALERT_ACK',
    locale: 'hi-IN',
    values: {
      incidentRef: 'SOS-0042',
      venueZone: 'Gajuwaka Gate 4',
      ackTimeIst: '18:05 IST',
    },
  });
  assert.equal(hiRendered.locale, 'hi');
  assert.match(hiRendered.renderedBody, /Gajuwaka Gate 4/);

  // Unsupported locale & non-allowlisted parameter fail closed
  assert.throws(
    () =>
      renderNotificationTemplate({
        templateId: 'SHIFT_CALLOUT',
        locale: 'fr',
        values: {
          workerName: 'Ravi',
          venueZone: 'Gate 2',
          shiftDateIst: '2026-12-31',
          roleLabel: 'Steward',
        },
      }),
    (err: unknown) =>
      err instanceof NotificationContractError && err.status === 400 && err.code === 'UNSUPPORTED_LOCALE'
  );

  assert.throws(
    () =>
      renderNotificationTemplate({
        templateId: 'SHIFT_CALLOUT',
        locale: 'en',
        values: {
          workerName: 'Ravi',
          venueZone: 'Gate 2',
          shiftDateIst: '2026-12-31',
          roleLabel: 'Steward',
          extraSecretParam: 'inject',
        },
      }),
    (err: unknown) =>
      err instanceof NotificationContractError &&
      err.status === 400 &&
      err.code === 'DISALLOWED_TEMPLATE_PARAM'
  );

  // Raw Aadhaar, PAN, bank token, mobile, and exact GPS stripped across text & structured payload
  const dirtyText = renderNotificationTemplate({
    templateId: 'SOS_ALERT_ACK',
    locale: 'en',
    values: {
      incidentRef: 'SOS-99',
      venueZone: 'Near 17.6868, 83.2185 Aadhaar 4123 5678 9012 PAN ABCDE1234F tok bank_tok_abc123',
      ackTimeIst: '18:10 IST',
    },
  });
  assert.equal(dirtyText.renderedBody.includes('17.6868'), false);
  assert.equal(dirtyText.renderedBody.includes('4123 5678 9012'), false);
  assert.equal(dirtyText.renderedBody.includes('ABCDE1234F'), false);
  assert.equal(dirtyText.renderedBody.includes('bank_tok_abc123'), false);

  const cleanedMeta = stripNotificationPayloadPii({
    zone: 'Gajuwaka Gate 4',
    aadhaar: '412356789012',
    panNumber: 'ABCDE1234F',
    bankToken: 'bank_tok_999',
    lat: 17.6868,
    lng: 83.2185,
    note: 'Call +91 9876543210 or geo:17.6868,83.2185',
  });
  assert.equal(cleanedMeta.zone, 'Gajuwaka Gate 4');
  assert.equal('aadhaar' in cleanedMeta, false);
  assert.equal('panNumber' in cleanedMeta, false);
  assert.equal('bankToken' in cleanedMeta, false);
  assert.equal('lat' in cleanedMeta, false);
  assert.equal('lng' in cleanedMeta, false);
  assert.equal(String(cleanedMeta.note).includes('9876543210'), false);
  assert.equal(String(cleanedMeta.note).includes('17.6868'), false);
});

test('[PACK-W46-02] Validates dedup key format/uniqueness and enforces per-target rate limiting', () => {
  const state = createNotificationGuardState();

  assert.throws(
    () =>
      validateNotificationDispatchGuard({
        state,
        tenantId: 'tnt_a',
        channel: 'WHATSAPP',
        recipientRef: 'usr_wrk_1',
        dedupKey: 'bad key!',
      }),
    (err: unknown) =>
      err instanceof NotificationContractError && err.status === 400 && err.code === 'INVALID_DEDUP_KEY'
  );

  const first = validateNotificationDispatchGuard({
    state,
    tenantId: 'tnt_a',
    channel: 'WHATSAPP',
    recipientRef: 'usr_wrk_1',
    dedupKey: 'callout_20261231_001',
    nowMs: 1_000_000,
    maxPerWindow: 2,
  });
  assert.equal(first.remainingQuota, 1);

  // Replay of same dedupKey rejected with 409
  assert.throws(
    () =>
      validateNotificationDispatchGuard({
        state,
        tenantId: 'tnt_a',
        channel: 'WHATSAPP',
        recipientRef: 'usr_wrk_1',
        dedupKey: 'callout_20261231_001',
        nowMs: 1_005_000,
        maxPerWindow: 2,
      }),
    (err: unknown) =>
      err instanceof NotificationContractError && err.status === 409 && err.code === 'DUPLICATE_DEDUP_KEY'
  );

  // Second unique key consumes quota; third in same window triggers 429
  validateNotificationDispatchGuard({
    state,
    tenantId: 'tnt_a',
    channel: 'WHATSAPP',
    recipientRef: 'usr_wrk_1',
    dedupKey: 'callout_20261231_002',
    nowMs: 1_010_000,
    maxPerWindow: 2,
  });

  assert.throws(
    () =>
      validateNotificationDispatchGuard({
        state,
        tenantId: 'tnt_a',
        channel: 'WHATSAPP',
        recipientRef: 'usr_wrk_1',
        dedupKey: 'callout_20261231_003',
        nowMs: 1_015_000,
        maxPerWindow: 2,
      }),
    (err: unknown) =>
      err instanceof NotificationContractError &&
      err.status === 429 &&
      err.code === 'NOTIFICATION_RATE_LIMITED'
  );
});

test('[PACK-W46-03] Fails closed with 503 PROVIDER_NOT_CONFIGURED when messaging keys absent and has zero SYSTEM refs', async () => {
  for (const channel of ['SMS', 'WHATSAPP', 'FCM'] as const) {
    const res = await dispatchNotificationWithContract({
      tenantId: 'tnt_a',
      channel,
      recipientRef: 'usr_wrk_1',
      templateId: 'STANDBY_OFFER',
      locale: 'te',
      values: {
        workerName: 'Suresh',
        venueZone: 'Madhurawada Zone',
        shiftDateIst: '2026-12-31',
        timeoutMinutes: '15',
      },
      dedupKey: `standby_${channel}_0001`,
      env: {
        SMS_PROVIDER_API_KEY: 'placeholder',
        WHATSAPP_ACCESS_TOKEN: '',
        FCM_PRIVATE_KEY: 'changeme',
      },
    });

    assert.equal(res.status, 503);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error, 'PROVIDER_NOT_CONFIGURED');
    assert.equal(res.body.live, false);
  }

  // Configured channel with live executor succeeds without echoing secrets or GPS
  const fcmSecret = 'fcm_private_key_secret_987654';
  const liveRes = await dispatchNotificationWithContract({
    tenantId: 'tnt_a',
    channel: 'FCM',
    recipientRef: 'usr_wrk_2',
    templateId: 'SHIFT_CALLOUT',
    locale: 'en',
    values: {
      workerName: 'Anitha',
      venueZone: 'Banjara Hills',
      shiftDateIst: '2026-12-31',
      roleLabel: 'Hostess',
    },
    dedupKey: 'callout_live_0001',
    env: {
      FCM_PROJECT_ID: 'atithi-ops-prod',
      FCM_CLIENT_EMAIL: 'push@atithi.example',
      FCM_PRIVATE_KEY: fcmSecret,
    },
    liveExecutor: () => ({ messageId: 'fcm_msg_001' }),
  });
  assert.equal(liveRes.status, 200);
  assert.equal(liveRes.body.ok, true);
  assert.equal(liveRes.body.live, true);
  assert.equal(JSON.stringify(liveRes).includes(fcmSecret), false);

  const src = fs.readFileSync(CONTRACT_FILE, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`).test(src), false);
  assert.equal(new RegExp(['vizag', 'pilot'].join('\\s+'), 'i').test(src), false);
});
