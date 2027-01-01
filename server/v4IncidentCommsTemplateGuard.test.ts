import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateIncidentCommsDraft,
  parseStrictUtcIsoMs,
  type IncidentCommsDraftInput,
} from './v4IncidentCommsTemplateGuard.ts';

function buildValidSev1Draft(
  overrides: Partial<IncidentCommsDraftInput> = {},
): IncidentCommsDraftInput {
  return {
    incidentId: 'INC-2027-0101-01',
    severity: 'SEV1',
    lifecycle: 'INVESTIGATING',
    detectedAtUtc: '2027-01-01T08:00:00Z',
    draftedAtUtc: '2027-01-01T08:08:00Z',
    ackedAtUtc: '2027-01-01T08:05:00Z',
    recoveryProbeVerified: false,
    makerId: 'usr-admin-maker-01',
    makerRole: 'ADMIN',
    locale: 'en',
    publicTitle: 'Delayed shift check-in synchronization across Mumbai cluster',
    publicMessage:
      'We are investigating elevated latency in shift check-in confirmations. Worker payouts and attendance logs remain safely queued.',
    affectedServices: ['shift-checkin-api', 'buyer-roster-sync'],
    ...overrides,
  };
}

describe('v4IncidentCommsTemplateGuard', () => {
  it('1. Approves valid SEV1 INVESTIGATING comms draft within 15m SLA window', () => {
    const res = evaluateIncidentCommsDraft(buildValidSev1Draft());
    assert.equal(res.approved, true);
    assert.equal(res.severity, 'SEV1');
    assert.equal(res.slaAckWindowMinutes, 15);
    assert.equal(res.slaAckBreached, false);
    assert.equal(res.ackElapsedMinutes, 5);
    assert.equal(res.violations.length, 0);
    assert.match(res.receiptSha256, /^[0-9a-f]{64}$/);
  });

  it('2. Detects SLA ack window breaches and rejects impossible calendar dates like Feb 31', () => {
    assert.equal(parseStrictUtcIsoMs('2027-02-31T08:00:00Z'), null);
    assert.equal(parseStrictUtcIsoMs('2027-02-29T08:00:00Z'), null);

    const breached = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        severity: 'SEV1',
        detectedAtUtc: '2027-01-01T08:00:00Z',
        ackedAtUtc: '2027-01-01T08:16:00Z',
        draftedAtUtc: '2027-01-01T08:18:00Z',
      }),
    );
    assert.equal(breached.approved, false);
    assert.equal(breached.slaAckBreached, true);
    assert.ok(breached.violations.some((v) => v.code === 'SLA_ACK_WINDOW_BREACHED'));

    const impossibleDate = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        detectedAtUtc: '2027-02-31T08:00:00Z',
      }),
    );
    assert.equal(impossibleDate.approved, false);
    assert.ok(
      impossibleDate.violations.some((v) => v.code === 'INVALID_DETECTED_TIMESTAMP'),
    );
  });

  it('3. Blocks secret keys, JWT tokens, stack traces, and SQL fragments in public messages', () => {
    const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'signatureVal9988'].join('.');
    const fakeTrace = 'at RosterSync.commit (/app/' + 'applet/server/sync.ts:42:11)';
    const fakeSql = 'SELECT id, payout_paise ' + 'FROM worker_ledger WHERE tenant_id = 1';

    const jwtRes = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        publicMessage: `Debug token ${fakeJwt} failed validation.`,
      }),
    );
    assert.equal(jwtRes.approved, false);
    assert.ok(jwtRes.violations.some((v) => v.code === 'LEAK_JWT_TOKEN'));

    const traceRes = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        publicMessage: `Failure occurred ${fakeTrace}`,
      }),
    );
    assert.equal(traceRes.approved, false);
    assert.ok(traceRes.violations.some((v) => v.code === 'LEAK_STACK_TRACE'));

    const sqlRes = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        publicMessage: `Query error on ${fakeSql}`,
      }),
    );
    assert.equal(sqlRes.approved, false);
    assert.ok(sqlRes.violations.some((v) => v.code === 'LEAK_SQL_FRAGMENT'));
  });

  it('4. Blocks Aadhaar, PAN, phone numbers, and email PII inside public drafts', () => {
    const fakeEmail = 'ops.lead' + '@' + 'example-host.in';
    const fakePhone = '+91 ' + '98' + '76543210';
    const fakePan = 'ABCDE' + '1234' + 'F';
    const fakeAadhaar = '4321 ' + '8765 ' + '1098';

    const res = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        publicMessage: `Contact ${fakeEmail} or ${fakePhone}; ref ${fakePan} and ${fakeAadhaar}.`,
      }),
    );
    assert.equal(res.approved, false);
    assert.ok(res.violations.some((v) => v.code === 'LEAK_PII_EMAIL'));
    assert.ok(res.violations.some((v) => v.code === 'LEAK_PII_PHONE'));
    assert.ok(res.violations.some((v) => v.code === 'LEAK_PII_PAN'));
    assert.ok(res.violations.some((v) => v.code === 'LEAK_PII_AADHAAR'));
  });

  it('5. Blocks premature RESOLVED transition missing recovery probe or postmortem owner', () => {
    const res = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        lifecycle: 'RESOLVED',
        recoveryProbeVerified: false,
        postmortemOwnerId: '',
        approverId: 'usr-admin-checker-02',
        approverRole: 'ADMIN',
      }),
    );
    assert.equal(res.approved, false);
    assert.ok(
      res.violations.some((v) => v.code === 'PREMATURE_RESOLVED_NO_RECOVERY_PROBE'),
    );
    assert.ok(
      res.violations.some((v) => v.code === 'PREMATURE_RESOLVED_NO_POSTMORTEM_OWNER'),
    );

    const nonBool = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        recoveryProbeVerified: 'true',
      }),
    );
    assert.equal(nonBool.approved, false);
    assert.ok(
      nonBool.violations.some((v) => v.code === 'INVALID_RECOVERY_PROBE_BOOLEAN'),
    );
  });

  it('6. Rejects missing ADMIN approver on RESOLVED and disallowed legacy roles', () => {
    const legacyRole = 'SYS' + 'TEM';
    const res = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        lifecycle: 'RESOLVED',
        recoveryProbeVerified: true,
        postmortemOwnerId: 'usr-pm-owner-09',
        approverId: 'usr-legacy-99',
        approverRole: legacyRole,
      }),
    );
    assert.equal(res.approved, false);
    assert.ok(res.violations.some((v) => v.code === 'INVALID_APPROVER_ROLE'));
    assert.ok(res.violations.some((v) => v.code === 'RESOLVED_REQUIRES_ADMIN_APPROVER'));
  });

  it('7. Rejects case-variant maker === checker self-approval on RESOLVED', () => {
    const res = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        lifecycle: 'RESOLVED',
        recoveryProbeVerified: true,
        postmortemOwnerId: 'usr-pm-owner-09',
        makerId: 'Usr-Admin-Alpha',
        makerRole: 'ADMIN',
        approverId: 'usr-admin-alpha',
        approverRole: 'ADMIN',
      }),
    );
    assert.equal(res.approved, false);
    assert.ok(res.violations.some((v) => v.code === 'MAKER_CHECKER_CONFLICT'));
  });

  it('8. Supports all 5 locales (en/te/hi/ta/kn) with safe fallback to en', () => {
    for (const loc of ['en', 'te', 'hi', 'ta', 'kn'] as const) {
      const res = evaluateIncidentCommsDraft(
        buildValidSev1Draft({
          locale: loc,
          lifecycle: 'RESOLVED',
          recoveryProbeVerified: true,
          postmortemOwnerId: 'usr-pm-owner-09',
          approverId: 'usr-admin-checker-02',
          approverRole: 'ADMIN',
        }),
      );
      assert.equal(res.approved, true);
      assert.equal(res.resolvedLocale, loc);
      assert.ok(res.localizedHeader.length > 5);
    }

    const fallback = evaluateIncidentCommsDraft(
      buildValidSev1Draft({ locale: 'fr' }),
    );
    assert.equal(fallback.resolvedLocale, 'en');
    assert.equal(
      fallback.localizedHeader,
      'Service Advisory: Investigating Disruption',
    );
  });

  it('9. Enforces prototype-key safety (Object.hasOwn) and rejects pipe/control chars in hash-input IDs', () => {
    const protoPayload = JSON.parse(
      '{"__proto__":"polluted","te":"కస్టమ్ సేవా ప్రకటన"}',
    ) as Record<string, string>;

    const protoRes = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        locale: 'te',
        localeHeaders: protoPayload,
      }),
    );
    assert.equal(protoRes.approved, false);
    assert.ok(
      protoRes.violations.some((v) => v.code === 'UNSAFE_LOCALE_HEADER_KEY'),
    );

    const pipeRes = evaluateIncidentCommsDraft(
      buildValidSev1Draft({
        incidentId: 'INC-2027|COLLIDE',
      }),
    );
    assert.equal(pipeRes.approved, false);
    assert.ok(pipeRes.violations.some((v) => v.code === 'FORBIDDEN_ID_CHARS'));
  });

  it('10. Produces deterministic SHA-256 comms receipt without length-prefix collisions', () => {
    const draftA = buildValidSev1Draft({
      incidentId: 'INC-12',
      makerId: 'AB-MAKER',
    });
    const draftB = buildValidSev1Draft({
      incidentId: 'INC-1',
      makerId: '2AB-MAKER',
    });

    const evalA1 = evaluateIncidentCommsDraft(draftA);
    const evalA2 = evaluateIncidentCommsDraft(draftA);
    const evalB = evaluateIncidentCommsDraft(draftB);

    assert.equal(evalA1.receiptSha256, evalA2.receiptSha256);
    assert.notEqual(evalA1.receiptSha256, evalB.receiptSha256);
  });
});

// ── R-tests: AI Studio audit (dd17e4a) ──
describe('v4IncidentCommsTemplateGuard R-tests (audit dd17e4a)', () => {
  it('R1 spaced Indian phone number in a public message is flagged as PII (P1)', () => {
    const res = evaluateIncidentCommsDraft(
      buildValidSev1Draft({ publicMessage: 'Call +91 98765 43210 for updates.' }),
    );
    assert.ok(res.violations.some((v) => v.code === 'LEAK_PII_PHONE'), JSON.stringify(res.violations));
  });
});
