import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseAndSanitizeJsonBody,
  sanitizeJsonValue,
  sanitizeRequestHeaders,
  validateSafeIdentifier,
  validateSafeString,
} from './v4RequestSafetyGuard';

test('[REQ-GUARD-01] Module is pure zero-dependency TypeScript with no external imports or Number() on paise', () => {
  const src = fs.readFileSync(
    path.join(path.resolve(import.meta.dirname, '..'), 'server', 'v4RequestSafetyGuard.ts'),
    'utf8'
  );
  assert.equal(/^\s*import\s/m.test(src), false);
  assert.equal(/\brequire\s*\(/.test(src), false);
  assert.equal(/\bNumber\s*\([^)]*paise/i.test(src), false);
});

test('[REQ-GUARD-02] Prototype pollution payloads (__proto__, constructor, prototype) are rejected by default and cleanly stripped in strip mode', () => {
  const payloadWithProto = '{"name":"Grand Ballroom","__proto__":{"isAdmin":true}}';
  const rejected = parseAndSanitizeJsonBody(payloadWithProto);
  assert.equal(rejected.ok, false);
  if (!rejected.ok) {
    assert.equal(rejected.httpStatus, 400);
    assert.equal(rejected.code, 'PROTOTYPE_POLLUTION_REJECTED');
  }

  const constructorPayload = '{"nested":{"constructor":{"prototype":{"polluted":true}}}}';
  const rejectedConstructor = parseAndSanitizeJsonBody(constructorPayload);
  assert.equal(rejectedConstructor.ok, false);
  if (!rejectedConstructor.ok) {
    assert.equal(rejectedConstructor.httpStatus, 400);
    assert.equal(rejectedConstructor.code, 'PROTOTYPE_POLLUTION_REJECTED');
  }

  // Strip mode omits forbidden keys and returns null-prototype safe object
  const stripped = parseAndSanitizeJsonBody<Record<string, unknown>>(
    '{"safeKey":"ok","__proto__":{"evil":1},"constructor":"bad","prototype":{}}',
    { prototypePolicy: 'strip' }
  );
  assert.equal(stripped.ok, true);
  if (stripped.ok) {
    assert.equal(stripped.value.safeKey, 'ok');
    assert.equal(Object.prototype.hasOwnProperty.call(stripped.value, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(stripped.value, 'constructor'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(stripped.value, 'prototype'), false);
    assert.equal(({} as Record<string, unknown>).evil, undefined);
  }
});

test('[REQ-GUARD-03] Deeply nested JSON DoS and node-count explosions fail closed cleanly', () => {
  // Build 25-level nested JSON object (exceeds default maxDepth=16)
  let deepJson = '"leaf"';
  for (let i = 0; i < 25; i += 1) {
    deepJson = `{"a":${deepJson}}`;
  }
  const deepRes = parseAndSanitizeJsonBody(deepJson);
  assert.equal(deepRes.ok, false);
  if (!deepRes.ok) {
    assert.equal(deepRes.httpStatus, 400);
    assert.equal(deepRes.code, 'EXCESSIVE_JSON_DEPTH');
  }

  // Deeply nested arrays exceeding maxDepth
  const deepArr = '['.repeat(20) + '1' + ']'.repeat(20);
  const deepArrRes = parseAndSanitizeJsonBody(deepArr);
  assert.equal(deepArrRes.ok, false);
  if (!deepArrRes.ok) {
    assert.equal(deepArrRes.httpStatus, 400);
    assert.equal(deepArrRes.code, 'EXCESSIVE_JSON_DEPTH');
  }

  // Wide array exceeding maxArrayLength -> 413 PAYLOAD_TOO_LARGE
  const wideRes = sanitizeJsonValue(new Array(50).fill('ok'), { maxArrayLength: 10 });
  assert.equal(wideRes.ok, false);
  if (!wideRes.ok) {
    assert.equal(wideRes.httpStatus, 413);
    assert.equal(wideRes.code, 'PAYLOAD_TOO_LARGE');
  }
});

test('[REQ-GUARD-04] Rejects oversized payloads and excessive/oversized headers with 413', () => {
  const bigRaw = JSON.stringify({ note: 'A'.repeat(2_000) });
  const oversized = parseAndSanitizeJsonBody(bigRaw, { maxBodyBytes: 512 });
  assert.equal(oversized.ok, false);
  if (!oversized.ok) {
    assert.equal(oversized.httpStatus, 413);
    assert.equal(oversized.code, 'PAYLOAD_TOO_LARGE');
  }

  const tooManyHeaders: Record<string, string> = {};
  for (let i = 0; i < 20; i += 1) {
    tooManyHeaders[`x-custom-${i}`] = 'ok';
  }
  const headerCountFail = sanitizeRequestHeaders(tooManyHeaders, { maxHeaderCount: 10 });
  assert.equal(headerCountFail.ok, false);
  if (!headerCountFail.ok) {
    assert.equal(headerCountFail.httpStatus, 413);
    assert.equal(headerCountFail.code, 'HEADER_LIMIT_EXCEEDED');
  }

  const bigHeaderVal = sanitizeRequestHeaders(
    { 'x-audit-note': 'B'.repeat(500) },
    { maxHeaderValueBytes: 128 }
  );
  assert.equal(bigHeaderVal.ok, false);
  if (!bigHeaderVal.ok) {
    assert.equal(bigHeaderVal.httpStatus, 413);
    assert.equal(bigHeaderVal.code, 'HEADER_LIMIT_EXCEEDED');
  }
});

test('[REQ-GUARD-05] Null bytes (\\0), BiDi overrides, control chars, and identifier homographs are rejected with 400', () => {
  const nullByte = parseAndSanitizeJsonBody('{"id":"shift-01\\u0000.csv"}');
  assert.equal(nullByte.ok, false);
  if (!nullByte.ok) {
    assert.equal(nullByte.httpStatus, 400);
    assert.equal(nullByte.code, 'NULL_BYTE_INJECTION');
  }

  // BiDi Right-to-Left Override (\u202E) Trojan Source attack
  const bidiAttack = parseAndSanitizeJsonBody('{"note":"Approved \\u202Egnp.exe"}');
  assert.equal(bidiAttack.ok, false);
  if (!bidiAttack.ok) {
    assert.equal(bidiAttack.httpStatus, 400);
    assert.equal(bidiAttack.code, 'CONTROL_OR_HOMOGRAPH_CHAR');
  }

  // C0 control character (\u0007 BELL)
  const ctrlRes = validateSafeString('Gate B\u0007 Alert');
  assert.equal(ctrlRes.ok, false);
  if (!ctrlRes.ok) {
    assert.equal(ctrlRes.httpStatus, 400);
    assert.equal(ctrlRes.code, 'CONTROL_OR_HOMOGRAPH_CHAR');
  }

  // Mixed Cyrillic homograph 'а' (\u0430) in identifier
  const cyrillicSpoof = validateSafeIdentifier('b\u0430nquet-hall-01');
  assert.equal(cyrillicSpoof.ok, false);
  if (!cyrillicSpoof.ok) {
    assert.equal(cyrillicSpoof.httpStatus, 400);
    assert.equal(cyrillicSpoof.code, 'CONTROL_OR_HOMOGRAPH_CHAR');
  }

  // [REGRESSION] Mixed Greek homograph 'Α' (\u0391, looks like Latin 'A') in identifier
  const greekSpoof = validateSafeIdentifier('\u0391venue-hall-01');
  assert.equal(greekSpoof.ok, false);
  if (!greekSpoof.ok) {
    assert.equal(greekSpoof.httpStatus, 400);
    assert.equal(greekSpoof.code, 'CONTROL_OR_HOMOGRAPH_CHAR');
  }

  // Null byte in header value
  const headerNull = sanitizeRequestHeaders({ 'x-request-id': 'abc\u0000def' });
  assert.equal(headerNull.ok, false);
  if (!headerNull.ok) {
    assert.equal(headerNull.httpStatus, 400);
    assert.equal(headerNull.code, 'NULL_BYTE_INJECTION');
  }
});

test('[REQ-GUARD-06] Safe Telugu, Hindi, Tamil, and Kannada UTF-8 strings and Indic joiners pass through unchanged', () => {
  const telugu = 'హైదరాబాద్ గ్రాండ్ బాల్‌రూమ్ షిఫ్ట్ గమనిక — ₹0 కార్మిక రుసుము';
  const hindi = 'नई दिल्ली बैंक्वेट हॉल शिफ्ट टिप्पणी — ₹0 श्रमिक शुल्क';
  const tamil = 'சென்னை விருந்தோம்பல் ஷிப்ட் குறிப்பு — ₹0 பணியாளர் கட்டணம்';
  const kannada = 'ಬೆಂಗಳೂರು ಬ್ಯಾಂಕ್ವೆಟ್ ಹಾಲ್ ಶಿಫ್ಟ್ ಟಿಪ್ಪಣಿ — ₹0 ಶುಲ್ಕ';

  const rawPayload = JSON.stringify({
    notesByLocale: {
      te: telugu,
      hi: hindi,
      ta: tamil,
      kn: kannada,
    },
    multilineNote: 'Line 1\nLine 2\tIndented',
    bookingRef: 'HYD-GALA-2026-01',
  });

  const result = parseAndSanitizeJsonBody<{
    notesByLocale: { te: string; hi: string; ta: string; kn: string };
    multilineNote: string;
    bookingRef: string;
  }>(rawPayload);

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.notesByLocale.te, telugu);
    assert.equal(result.value.notesByLocale.hi, hindi);
    assert.equal(result.value.notesByLocale.ta, tamil);
    assert.equal(result.value.notesByLocale.kn, kannada);
    assert.equal(result.value.multilineNote, 'Line 1\nLine 2\tIndented');
    assert.equal(result.value.bookingRef, 'HYD-GALA-2026-01');
  }
});
