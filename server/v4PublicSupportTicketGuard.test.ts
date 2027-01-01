import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ALLOWED_SUPPORT_LOCALES,
  DEFAULT_SUPPORT_THROTTLE_LIMITS,
  buildSafeSupportSummary,
  buildSupportThrottleKeys,
  detectRawPiiKinds,
  evaluatePublicSupportTicket,
  evaluateSupportBurstThrottle,
  maskEmailForLog,
  maskPhoneForLog,
  normalizeClientIp,
  scrubSupportPiiForLog,
  type SupportBurstState,
} from './v4PublicSupportTicketGuard';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const MODULE_PATH = path.join(REPO_ROOT, 'server', 'v4PublicSupportTicketGuard.ts');

const VALID_BASE_PAYLOAD = {
  locale: 'te',
  category: 'CHECK_IN_QR',
  cityCode: 'HYD',
  roleHint: 'WORKER',
  requesterName: 'Lakshmi Narayana',
  contactEmail: 'Lakshmi.Staff@GrandBanquet.in',
  contactPhone: '+91 98480 12345',
  bookingRefId: '550e8400-e29b-41d4-a716-446655440000',
  subject: 'QR scanner timeout near basement service gate',
  message: 'Morning shift check-in showed offline fallback mode at gate two. Please advise supervisor sync.',
};

test('[V4-SUP-01] Guard module has strictly zero external runtime dependencies (zero import/require)', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  assert.equal(/^\s*(?:import|export\s+\*\s+from)\b/m.test(src), false, 'Unexpected import in guard module');
  assert.equal(/\brequire\s*\(/.test(src), false, 'Unexpected require() in guard module');
});

test('[V4-SUP-02] Accepts valid Pan-India intake across all 5 locales and emits masked safeLogRecord', () => {
  for (const locale of ALLOWED_SUPPORT_LOCALES) {
    const res = evaluatePublicSupportTicket({
      ...VALID_BASE_PAYLOAD,
      locale,
      cityCode: locale === 'kn' ? 'BLR' : locale === 'ta' ? 'MAA' : 'IN-PAN',
    });
    assert.equal(res.status, 'ACCEPTED', `Expected locale ${locale} to be accepted`);
    if (res.status === 'ACCEPTED') {
      assert.equal(res.httpStatus, 201);
      assert.equal(res.ticket.contactEmail, 'lakshmi.staff@grandbanquet.in');
      assert.equal(res.ticket.contactPhone, '+919848012345');
      assert.equal(res.ticket.safeLogRecord.maskedEmail, 'l***@grandbanquet.in');
      assert.equal(res.ticket.safeLogRecord.maskedPhone, '+91******2345');
      assert.equal(res.ticket.safeLogRecord.maskedEmail.includes('lakshmi.staff'), false);
    }
  }
});

test('[V4-SUP-03] Fails closed on unknown fields, invalid locale/cityCode, malformed contact info, and forbidden roles', () => {
  const badRole = evaluatePublicSupportTicket({
    ...VALID_BASE_PAYLOAD,
    roleHint: 'SYSTEM',
  });
  assert.equal(badRole.status, 'REJECTED');
  if (badRole.status === 'REJECTED') {
    assert.equal(badRole.httpStatus, 403);
    assert.ok(badRole.issues.some((i) => i.code === 'FORBIDDEN_ROLE'));
  }

  const badOperator = evaluatePublicSupportTicket({
    ...VALID_BASE_PAYLOAD,
    roleHint: 'operator',
  });
  assert.equal(badOperator.status, 'REJECTED');
  if (badOperator.status === 'REJECTED') {
    assert.equal(badOperator.httpStatus, 403);
  }

  const invalidFields = evaluatePublicSupportTicket({
    ...VALID_BASE_PAYLOAD,
    locale: 'fr',
    cityCode: 'HYDERABAD_ONLY',
    contactEmail: 'not-an-email',
    contactPhone: '+14155552671',
    bookingRefId: 'not-a-uuid',
    extraSneakyField: 'drop',
  });
  assert.equal(invalidFields.status, 'REJECTED');
  if (invalidFields.status === 'REJECTED') {
    assert.equal(invalidFields.httpStatus, 400);
    const codes = new Set(invalidFields.issues.map((i) => i.code));
    assert.equal(codes.has('UNKNOWN_FIELD'), true);
    assert.equal(codes.has('INVALID_ENUM'), true);
    assert.equal(codes.has('INVALID_CITY_CODE'), true);
    assert.equal(codes.has('INVALID_EMAIL'), true);
    assert.equal(codes.has('INVALID_PHONE'), true);
    assert.equal(codes.has('INVALID_UUID_V4'), true);
  }
});

test('[V4-SUP-04] Silent honeypot bot trap drops populated trap fields cleanly with 202 synthetic response', () => {
  for (const hpField of ['website', 'companyUrl', 'honeypot', 'hp_field']) {
    const trapped = evaluatePublicSupportTicket({
      ...VALID_BASE_PAYLOAD,
      [hpField]: 'https://spam-seo-bot.example/promo',
    });
    assert.equal(trapped.status, 'HONEYPOT_TRAPPED', `Expected ${hpField} to trigger silent trap`);
    if (trapped.status === 'HONEYPOT_TRAPPED') {
      assert.equal(trapped.httpStatus, 202);
      assert.equal(trapped.silentResponse.ok, true);
      assert.equal(trapped.silentResponse.queued, true);
      assert.match(trapped.silentResponse.ticketRef, /^SUP-DROP-[0-9A-F]{8}$/);
      assert.equal(trapped.safeLogRecord.honeypotTriggered, true);
      assert.equal(trapped.safeLogRecord.redactedSubject, '[HONEYPOT_DROPPED]');
    }
  }

  // Empty whitespace honeypot field from legitimate autofill-safe user must still pass
  const legitEmptyHp = evaluatePublicSupportTicket({
    ...VALID_BASE_PAYLOAD,
    website: '   ',
  });
  assert.equal(legitEmptyHp.status, 'ACCEPTED');
});

test('[V4-SUP-05] Rejects raw Aadhaar, PAN, OTP, Bank/IFSC, UPI VPA, and Luhn payment cards while scrubbing logs safely', () => {
  const piiSamples: Array<{ label: string; text: string; expectedKind: string; redactedTag: string }> = [
    {
      label: 'Aadhaar 12-digit',
      text: 'My Aadhaar number 2345 6789 0123 failed verification today.',
      expectedKind: 'AADHAAR',
      redactedTag: '[REDACTED_AADHAAR]',
    },
    {
      label: 'Indic numeral Aadhaar',
      text: 'आधार संख्या २३४५ ६७८९ ०१२३ कृपया जांचें।',
      expectedKind: 'AADHAAR',
      redactedTag: '[REDACTED_AADHAAR]',
    },
    {
      label: 'PAN card',
      text: 'Updating vendor PAN ABCDE1234F on support desk ticket.',
      expectedKind: 'PAN',
      redactedTag: '[REDACTED_PAN]',
    },
    {
      label: 'OTP code',
      text: 'Here is my login OTP: 482910 for emergency assistance.',
      expectedKind: 'OTP',
      redactedTag: '[REDACTED_OTP]',
    },
    {
      label: 'Bank + IFSC',
      text: 'Transfer payout to acct 987654321012 IFSC HDFC0001234 immediately.',
      expectedKind: 'BANK_ACCOUNT',
      redactedTag: '[REDACTED_BANK]',
    },
    {
      label: 'UPI handle',
      text: 'Please send direct payout to ramesh.staff@oksbi instead of bank.',
      expectedKind: 'UPI',
      redactedTag: '[REDACTED_UPI]',
    },
    {
      label: 'Luhn Payment Card (test vector 4111...1111)',
      text: 'Charged wrong card 4111 1111 1111 1111 on property invoice.',
      expectedKind: 'PAYMENT_CARD',
      redactedTag: '[REDACTED_CARD]',
    },
  ];

  for (const sample of piiSamples) {
    assert.ok(
      detectRawPiiKinds(sample.text).includes(sample.expectedKind),
      `Expected ${sample.label} to detect ${sample.expectedKind}`
    );
    const rejected = evaluatePublicSupportTicket({
      ...VALID_BASE_PAYLOAD,
      message: sample.text,
    });
    assert.equal(rejected.status, 'REJECTED', `Expected ${sample.label} to be rejected`);
    if (rejected.status === 'REJECTED') {
      assert.equal(rejected.httpStatus, 400);
      assert.ok(rejected.issues.some((i) => i.code === 'UNSAFE_PII_DETECTED'));
      assert.equal(
        rejected.safeLogRecord.redactedSummary.includes(sample.redactedTag),
        true,
        `Expected redacted log to contain ${sample.redactedTag}, got: ${rejected.safeLogRecord.redactedSummary}`
      );
    }
  }

  // Ensure valid work domain emails inside normal text are NOT misclassified as UPI VPAs
  assert.deepEqual(detectRawPiiKinds('Contact ops-desk@grandbanquet.co.in during shift hours.'), []);
  assert.equal(maskEmailForLog('Asha.Rao@TajHotels.in'), 'a***@tajhotels.in');
  assert.equal(maskPhoneForLog('+919876543210'), '+91******3210');
});

test('[V4-SUP-06] Rejects HTML/XSS & SQLi payloads and builds safe HTML/SQL-free bounded summaries', () => {
  const xssRes = evaluatePublicSupportTicket({
    ...VALID_BASE_PAYLOAD,
    subject: '<script>alert(1)</script> shift problem',
  });
  assert.equal(xssRes.status, 'REJECTED');
  if (xssRes.status === 'REJECTED') {
    assert.ok(xssRes.issues.some((i) => i.code === 'UNSAFE_MARKUP_OR_SQLI'));
  }

  const sqliRes = evaluatePublicSupportTicket({
    ...VALID_BASE_PAYLOAD,
    message: "Gate check fail'; DROP TABLE bookings; -- assistance needed",
  });
  assert.equal(sqliRes.status, 'REJECTED');
  if (sqliRes.status === 'REJECTED') {
    assert.ok(sqliRes.issues.some((i) => i.code === 'UNSAFE_MARKUP_OR_SQLI'));
  }

  const summary = buildSafeSupportSummary(
    '<b>Shift</b> delay OTP 918273',
    "Worker +919876543210 PAN ABCDE1234F waiting at gate 'OR 1=1';",
    95
  );
  assert.equal(summary.includes('<'), false);
  assert.equal(summary.includes(';'), false);
  assert.equal(summary.includes('918273'), false);
  assert.equal(summary.includes('ABCDE1234F'), false);
  assert.ok(summary.length <= 95);
});

test('[V4-SUP-07] Generates deterministic anonymized burst throttle keys across normalized IPs and time windows', () => {
  assert.equal(normalizeClientIp('::ffff:203.0.113.5:51234'), '203.0.113.5');

  const k1 = buildSupportThrottleKeys({
    contactEmail: '  Worker.One@Example.IN ',
    clientIp: '::ffff:203.0.113.5',
    cityCode: 'hyd',
    nowMs: 1_767_225_600_000,
    windowMs: 900_000,
  });
  const k2 = buildSupportThrottleKeys({
    contactEmail: 'worker.one@example.in',
    clientIp: '203.0.113.5:443',
    cityCode: 'HYD',
    nowMs: 1_767_225_605_000,
    windowMs: 900_000,
  });
  const kNextWindow = buildSupportThrottleKeys({
    contactEmail: 'worker.one@example.in',
    clientIp: '203.0.113.5',
    cityCode: 'HYD',
    nowMs: 1_767_225_600_000 + 900_000,
    windowMs: 900_000,
  });

  assert.equal(k1.emailKey, k2.emailKey);
  assert.equal(k1.ipKey, k2.ipKey);
  assert.equal(k1.compositeKey, k2.compositeKey);
  assert.equal(k1.cityKey, `sup:rl:city:${k1.windowBucket}:HYD`);
  assert.notEqual(k1.emailKey, kNextWindow.emailKey);
  // Zero plaintext email or IP leaks in key strings
  assert.equal(k1.emailKey.includes('worker.one'), false);
  assert.equal(k1.ipKey.includes('203.0.113.5'), false);
});

test('[V4-SUP-08] Burst throttle evaluator enforces email and IP rate limits fail-closed with retryAfterSeconds', () => {
  const state: SupportBurstState = { emailCounts: {}, ipCounts: {}, compositeCounts: {} };
  const t0 = 1_767_225_600_000;

  for (let i = 0; i < DEFAULT_SUPPORT_THROTTLE_LIMITS.maxPerEmailPerWindow; i += 1) {
    const decision = evaluateSupportBurstThrottle(state, {
      contactEmail: 'burst@hotel.in',
      clientIp: '198.51.100.10',
      nowMs: t0 + i * 1000,
    });
    assert.equal(decision.allowed, true);
  }

  const blocked = evaluateSupportBurstThrottle(state, {
    contactEmail: 'burst@hotel.in',
    clientIp: '198.51.100.10',
    nowMs: t0 + 5000,
  });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.equal(blocked.httpStatus, 429);
    assert.equal(blocked.code, 'RATE_LIMITED');
    assert.ok(blocked.retryAfterSeconds >= 1 && blocked.retryAfterSeconds <= 900);
  }

  // Distinct emails sharing one NAT IP still hit per-IP burst ceiling
  const sharedIp = '198.51.100.77';
  for (let i = 0; i < DEFAULT_SUPPORT_THROTTLE_LIMITS.maxPerIpPerWindow; i += 1) {
    const ok = evaluateSupportBurstThrottle(state, {
      contactEmail: `guest${i}@hotel.in`,
      clientIp: sharedIp,
      nowMs: t0 + 100,
    });
    assert.equal(ok.allowed, true);
  }
  const ipBlocked = evaluateSupportBurstThrottle(state, {
    contactEmail: 'guest99@hotel.in',
    clientIp: sharedIp,
    nowMs: t0 + 200,
  });
  assert.equal(ipBlocked.allowed, false);
  if (!ipBlocked.allowed) {
    assert.equal(ipBlocked.limitedBy, 'IP_BURST');
  }
});

test('[V4-SUP-09] Rejects non-object bodies and invalid throttle parameters cleanly', () => {
  for (const badBody of [null, [], 'raw-string', 42]) {
    const res = evaluatePublicSupportTicket(badBody);
    assert.equal(res.status, 'REJECTED');
    if (res.status === 'REJECTED') {
      assert.equal(res.httpStatus, 400);
      assert.equal(res.issues[0].code, 'INVALID_OBJECT');
    }
  }

  assert.throws(
    () =>
      buildSupportThrottleKeys({
        contactEmail: 'a@b.in',
        clientIp: '1.2.3.4',
        nowMs: -1,
      }),
    RangeError
  );
  assert.throws(
    () =>
      buildSupportThrottleKeys({
        contactEmail: 'a@b.in',
        clientIp: '1.2.3.4',
        nowMs: 1000,
        windowMs: 0,
      }),
    RangeError
  );
});

test('[V4-SUP-10] Aligns public.access.support destination and PII scrubbing invariants with live repository navigation manifest', () => {
  const manifest = fs.readFileSync(path.join(REPO_ROOT, 'src', 'navigation', 'manifest.ts'), 'utf8');
  const publicCopy = fs.readFileSync(path.join(REPO_ROOT, 'src', 'i18n', 'v4PublicCopy.ts'), 'utf8');
  assert.match(manifest, /'public\.access\.support'/);
  assert.match(publicCopy, /'public\.access\.support'/);

  // Confirm scrubSupportPiiForLog strips secret-shaped tokens without mutating legitimate support descriptions
  const cleaned = scrubSupportPiiForLog('Support requested for Bearer eyJhbGciOi.abc12345.sig token leak');
  assert.equal(cleaned.includes('eyJhbGciOi'), false);
  assert.match(cleaned, /\[REDACTED_SECRET\]/);
});
