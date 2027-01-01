import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateNotificationDispatch,
  parseStrictUtcIsoMs,
  updateNotificationPreferences,
  type UpdatePreferencesInput,
} from './v4NotificationPreferenceGuard.ts';

function baseUpdateInput(
  overrides: Partial<UpdatePreferencesInput> = {},
): UpdatePreferencesInput {
  return {
    tenantId: 'TENANT-HOTEL-BLR-01',
    userId: 'USR-WORKER-8821',
    actorId: 'USR-WORKER-8821',
    role: 'WORKER',
    currentVersion: 1,
    expectedVersion: 1,
    updatedAtUtc: '2027-01-01T10:00:00Z',
    locale: 'kn',
    channelPrefs: {
      SMS: {
        enabled: true,
        dpdpExplicitOptIn: true,
        consentTimestampUtc: '2027-01-01T09:50:00Z',
      },
      WHATSAPP: {
        enabled: true,
        dpdpExplicitOptIn: true,
        consentTimestampUtc: '2027-01-01T09:50:00Z',
      },
      PUSH: {
        enabled: true,
        dpdpExplicitOptIn: true,
        consentTimestampUtc: '2027-01-01T09:50:00Z',
      },
      EMAIL: {
        enabled: false,
        dpdpExplicitOptIn: false,
        consentTimestampUtc: null,
      },
    },
    categoryPrefs: {
      SAFETY_SOS: true,
      PAYOUT_CONFIRMED: true,
      SHIFT_MATCH_ALERT: true,
      PROMOTIONAL_DIGEST: false,
    },
    ...overrides,
  };
}

describe('v4NotificationPreferenceGuard', () => {
  it('1. Accepts valid DPDP opt-in preference update and increments CAS version', () => {
    const res = updateNotificationPreferences(baseUpdateInput());
    assert.equal(res.accepted, true);
    assert.equal(res.code, 'UPDATED');
    assert.equal(res.previousVersion, 1);
    assert.equal(res.nextVersion, 2);
    assert.equal(res.violations.length, 0);
    assert.match(res.receiptSha256, /^[0-9a-f]{64}$/);
  });

  it('2. Blocks attempts to mute mandatory SAFETY_SOS or PAYOUT_CONFIRMED alerts', () => {
    const res = updateNotificationPreferences(
      baseUpdateInput({
        categoryPrefs: {
          SAFETY_SOS: false,
          PAYOUT_CONFIRMED: false,
          SHIFT_MATCH_ALERT: true,
        },
      }),
    );
    assert.equal(res.accepted, false);
    assert.equal(
      res.violations.filter(
        (v) => v.code === 'MANDATORY_CATEGORY_MUTE_FORBIDDEN',
      ).length,
      2,
    );
  });

  it('3. Blocks PROMOTIONAL_DIGEST during 21:00-09:00 IST quiet hours while allowing urgent SAFETY_SOS', () => {
    // 16:00:00Z = 21:30 IST (inside 21:00-09:00 IST quiet hours)
    const promoQuiet = evaluateNotificationDispatch({
      tenantId: 'TENANT-HOTEL-BLR-01',
      userId: 'USR-WORKER-8821',
      role: 'WORKER',
      channel: 'WHATSAPP',
      category: 'PROMOTIONAL_DIGEST',
      sentAtUtc: '2027-01-01T16:00:00Z',
      dndRegistered: false,
      channelPref: {
        enabled: true,
        dpdpExplicitOptIn: true,
        consentTimestampUtc: '2027-01-01T09:50:00Z',
      },
    });
    assert.equal(promoQuiet.allowed, false);
    assert.equal(promoQuiet.inQuietHoursIst, true);
    assert.equal(promoQuiet.istHour, 21);
    assert.equal(promoQuiet.istMinute, 30);
    assert.ok(
      promoQuiet.violations.some((v) => v.code === 'TRAI_QUIET_HOURS_BLOCK'),
    );

    const sosQuiet = evaluateNotificationDispatch({
      tenantId: 'TENANT-HOTEL-BLR-01',
      userId: 'USR-WORKER-8821',
      role: 'WORKER',
      channel: 'SMS',
      category: 'SAFETY_SOS',
      sentAtUtc: '2027-01-01T16:00:00Z',
      dndRegistered: true,
      channelPref: {
        enabled: false,
        dpdpExplicitOptIn: false,
      },
      categoryMuted: true,
    });
    assert.equal(sosQuiet.allowed, true);
    assert.equal(sosQuiet.mandatoryOverrideApplied, true);
  });

  it('4. Blocks enabling channels or dispatching non-essential messages without DPDP explicit opt-in', () => {
    const updateMissing = updateNotificationPreferences(
      baseUpdateInput({
        channelPrefs: {
          WHATSAPP: {
            enabled: true,
            dpdpExplicitOptIn: false,
            consentTimestampUtc: null,
          },
        },
      }),
    );
    assert.equal(updateMissing.accepted, false);
    assert.ok(
      updateMissing.violations.some((v) => v.code === 'MISSING_DPDP_CONSENT'),
    );

    // 06:00:00Z = 11:30 IST (daytime)
    const dispatchMissing = evaluateNotificationDispatch({
      tenantId: 'TENANT-HOTEL-BLR-01',
      userId: 'USR-BUYER-300',
      role: 'BUYER',
      channel: 'EMAIL',
      category: 'SHIFT_MATCH_ALERT',
      sentAtUtc: '2027-01-01T06:00:00Z',
      dndRegistered: false,
      channelPref: {
        enabled: true,
        dpdpExplicitOptIn: false,
        consentTimestampUtc: null,
      },
    });
    assert.equal(dispatchMissing.allowed, false);
    assert.ok(
      dispatchMissing.violations.some((v) => v.code === 'MISSING_DPDP_CONSENT'),
    );
  });

  it('5. Rejects optimistic CAS version conflict cleanly without bumping version', () => {
    const res = updateNotificationPreferences(
      baseUpdateInput({
        currentVersion: 4,
        expectedVersion: 2,
      }),
    );
    assert.equal(res.accepted, false);
    assert.equal(res.nextVersion, 4);
    assert.ok(res.violations.some((v) => v.code === 'CAS_VERSION_CONFLICT'));
  });

  it('6. Rejects invalid channel, DND promotional dispatch, and legacy disallowed roles', () => {
    const legacyRole = 'SYS' + 'TEM';
    const badUpdate = updateNotificationPreferences(
      baseUpdateInput({
        role: legacyRole,
        channelPrefs: {
          TELEGRAM: {
            enabled: true,
            dpdpExplicitOptIn: true,
            consentTimestampUtc: '2027-01-01T09:50:00Z',
          },
        },
      }),
    );
    assert.equal(badUpdate.accepted, false);
    assert.ok(badUpdate.violations.some((v) => v.code === 'INVALID_ROLE'));
    assert.ok(badUpdate.violations.some((v) => v.code === 'INVALID_CHANNEL'));

    // 06:00:00Z = 11:30 IST (daytime, but DND registered)
    const dndBlocked = evaluateNotificationDispatch({
      tenantId: 'TENANT-HOTEL-BLR-01',
      userId: 'USR-WORKER-8821',
      role: 'WORKER',
      channel: 'SMS',
      category: 'PROMOTIONAL_DIGEST',
      sentAtUtc: '2027-01-01T06:00:00Z',
      dndRegistered: true,
      channelPref: {
        enabled: true,
        dpdpExplicitOptIn: true,
        consentTimestampUtc: '2027-01-01T09:50:00Z',
      },
    });
    assert.equal(dndBlocked.allowed, false);
    assert.ok(
      dndBlocked.violations.some((v) => v.code === 'TRAI_DND_PROMO_BLOCK'),
    );
  });

  it('7. Enforces prototype-key safety rejecting __proto__ and constructor keys', () => {
    const protoChannels = JSON.parse(
      '{"__proto__":{"enabled":true,"dpdpExplicitOptIn":true},"SMS":{"enabled":true,"dpdpExplicitOptIn":true,"consentTimestampUtc":"2027-01-01T09:50:00Z"}}',
    ) as UpdatePreferencesInput['channelPrefs'];

    const res = updateNotificationPreferences(
      baseUpdateInput({
        channelPrefs: protoChannels,
        metadata: { constructor: 'pollute' },
      }),
    );
    assert.equal(res.accepted, false);
    assert.ok(res.violations.some((v) => v.code === 'UNSAFE_PROTOTYPE_KEY'));
  });

  it('8. Rejects non-boolean flags, impossible ISO-8601 UTC dates, and pipe chars in hash-input IDs', () => {
    assert.equal(parseStrictUtcIsoMs('2027-02-31T10:00:00Z'), null);
    assert.equal(parseStrictUtcIsoMs('2027-01-01T24:00:00Z'), null);

    const res = updateNotificationPreferences(
      baseUpdateInput({
        userId: 'USR|PIPE',
        updatedAtUtc: '2027-01-01T24:00:00Z',
        channelPrefs: {
          PUSH: {
            enabled: 'true',
            dpdpExplicitOptIn: true,
            consentTimestampUtc: '2027-02-31T09:00:00Z',
          },
        },
      }),
    );
    assert.equal(res.accepted, false);
    assert.ok(
      res.violations.some((v) => v.code === 'FORBIDDEN_HASH_INPUT_CHAR'),
    );
    assert.ok(res.violations.some((v) => v.code === 'INVALID_TIMESTAMP'));
    assert.ok(res.violations.some((v) => v.code === 'INVALID_BOOLEAN_FLAG'));
  });

  it('9. Guarantees zero PII echo by masking principal IDs and rejecting PII metadata values', () => {
    const fakePhone = '+91 ' + '98' + '76543210';
    const res = updateNotificationPreferences(
      baseUpdateInput({
        metadata: { contactHint: fakePhone },
      }),
    );
    assert.equal(res.accepted, false);
    assert.ok(
      res.violations.some(
        (v) => v.code === 'PII_IN_PREFERENCE_METADATA_FORBIDDEN',
      ),
    );
    assert.equal(res.userIdMasked, '****8821');
    assert.equal(res.tenantIdMasked, '****R-01');
  });

  it('10. Produces deterministic collision-free SHA-256 receipt digests across identical evaluations', () => {
    const inputA = baseUpdateInput();
    const r1 = updateNotificationPreferences(inputA);
    const r2 = updateNotificationPreferences(inputA);
    assert.equal(r1.receiptSha256, r2.receiptSha256);

    const inputB = baseUpdateInput({
      tenantId: 'TENANT-HOTEL-BLR-0',
      userId: '1USR-WORKER-8821',
    });
    const r3 = updateNotificationPreferences(inputB);
    assert.notEqual(r1.receiptSha256, r3.receiptSha256);
  });
});

// ---------------------------------------------------------------------------
// Turn 9 audit R-tests: PII screen must cover nested values, arrays, keys, and spaced numbers
// ---------------------------------------------------------------------------
import { test as rTest } from 'node:test';

function rPrefInput(metadata: unknown): any {
  return {
    tenantId: 'tenant-A', userId: 'user-r-001', actorId: 'actor-r-001', role: 'WORKER',
    updatedAtUtc: '2027-01-01T09:00:00Z', currentVersion: 0, expectedVersion: 0,
    channelPrefs: { SMS: { enabled: false, dpdpExplicitOptIn: false } },
    metadata,
  };
}
const R_PII_CODE = 'PII_IN_PREFERENCE_METADATA_FORBIDDEN';

rTest('[V4-NPG-R1] Phone number nested inside a metadata object is rejected', () => {
  const r = updateNotificationPreferences(rPrefInput({ contact: { phone: '+919876543210' } }));
  assert.equal(r.accepted, false);
  assert.ok(r.violations.some((v) => v.code === R_PII_CODE));
});

rTest('[V4-NPG-R2] Phone number inside a metadata array is rejected', () => {
  const r = updateNotificationPreferences(rPrefInput({ contacts: ['+919876543210'] }));
  assert.equal(r.accepted, false);
  assert.ok(r.violations.some((v) => v.code === R_PII_CODE));
});

rTest('[V4-NPG-R3] Phone number used as a metadata key is rejected', () => {
  const r = updateNotificationPreferences(rPrefInput({ '+919876543210': 'x' }));
  assert.equal(r.accepted, false);
  assert.ok(r.violations.some((v) => v.code === R_PII_CODE));
});

rTest('[V4-NPG-R4] Phone number with spaces between digit groups is rejected', () => {
  const r = updateNotificationPreferences(rPrefInput({ contact: '+91 98765 43210' }));
  assert.equal(r.accepted, false);
  assert.ok(r.violations.some((v) => v.code === R_PII_CODE));
});

rTest('[V4-NPG-R5] Regression: non-PII metadata with nested benign values is still accepted', () => {
  const r = updateNotificationPreferences(rPrefInput({ settings: { digestHour: '18', tags: ['shift', 'banquet'] } }));
  assert.equal(r.accepted, true);
});
