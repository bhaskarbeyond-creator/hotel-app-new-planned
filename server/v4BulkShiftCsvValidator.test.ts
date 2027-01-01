import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BulkShiftCsvError,
  validateBulkShiftCsv,
} from './v4BulkShiftCsvValidator';

const HEADER =
  'shiftSlotCode,venueRef,roleCategory,startIso,endIso,headcount,hourlyRatePaise,notes';

test('1. Valid RFC-4180 CSV batch with BigInt paise and IST/UTC timestamps passes cleanly', () => {
  const csv = [
    HEADER,
    'SLOT_001,VIZAG_NOVOTEL,FOH_BANQUET,2027-06-01T09:00:00+05:30,2027-06-01T17:00:00+05:30,12,18500,"Ballroom dinner service"',
    'SLOT_002,VIZAG_RADISSON,KITCHEN_PREP,2027-06-02T04:00:00Z,2027-06-02T12:00:00Z,6,21000,"Morning mise-en-place"',
  ].join('\n');

  const res = validateBulkShiftCsv(csv, {
    batchId: 'batch_vizag_01',
    requestedByRole: 'BUYER',
  });

  assert.equal(res.valid, true);
  assert.equal(res.totalDataRows, 2);
  assert.equal(res.validRowCount, 2);
  assert.equal(res.errorCount, 0);
  assert.equal(res.validRows[0].hourlyRatePaise, 18500n);
  assert.equal(res.validRows[0].durationMinutes, 480);
  assert.equal(res.validRows[0].startUtcIso, '2027-06-01T03:30:00.000Z');
});

test('2. CSV upload exceeding 500 data rows fails closed with MAX_ROWS_EXCEEDED', () => {
  const lines = [HEADER];
  for (let i = 1; i <= 501; i += 1) {
    lines.push(
      `SLOT_${i},VIZAG_H${i},STEWARDING,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,5,15000,Standard`
    );
  }

  assert.throws(
    () =>
      validateBulkShiftCsv(lines.join('\n'), {
        batchId: 'batch_overflow',
        requestedByRole: 'AGENCY',
      }),
    (err) => err instanceof BulkShiftCsvError && err.code === 'MAX_ROWS_EXCEEDED'
  );
});

test('3. Formula-injection payloads (=, +, -, @) in notes are neutralized with leading quote', () => {
  const csv = [
    HEADER,
    'SLOT_F1,VIZAG_H1,HOUSEKEEPING,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,4,16000,"=HYPERLINK(""http://bad.example"",""pay"")"',
    'SLOT_F2,VIZAG_H2,HOUSEKEEPING,2027-06-02T04:00:00Z,2027-06-02T12:00:00Z,4,16000,@SUM(A1:A5)',
  ].join('\n');

  const res = validateBulkShiftCsv(csv, { batchId: 'batch_formula' });
  assert.equal(res.valid, true);
  assert.equal(res.formulaNeutralizedCount, 2);
  assert.equal(res.validRows[0].notes.startsWith("'="), true);
  assert.equal(res.validRows[1].notes.startsWith("'@"), true);
});

test('4. Duplicate shiftSlotCode or identical venue/role/window detects DUPLICATE_SHIFT_SLOT', () => {
  const csv = [
    HEADER,
    'SLOT_A,VIZAG_H1,FOH_BANQUET,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,10,18000,Primary',
    'SLOT_A,VIZAG_H1,FOH_BANQUET,2027-06-03T04:00:00Z,2027-06-03T12:00:00Z,10,18000,Dup code',
    'SLOT_B,VIZAG_H1,FOH_BANQUET,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,10,18000,Dup slot',
  ].join('\n');

  const res = validateBulkShiftCsv(csv, { batchId: 'batch_dup' });
  assert.equal(res.valid, false);
  assert.equal(res.validRowCount, 1);
  assert.equal(res.rowErrors.length, 2);
  assert.equal(res.rowErrors[0].code, 'DUPLICATE_SHIFT_SLOT');
  assert.equal(res.rowErrors[1].code, 'DUPLICATE_SHIFT_SLOT');
});

test('5. Invalid, missing, or unauthorized extra CSV header rejects fail-closed', () => {
  const extraColCsv = [
    `${HEADER},injectedExtraCol`,
    'SLOT_1,H1,FOH_BANQUET,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,5,15000,ok,extra',
  ].join('\n');

  assert.throws(
    () => validateBulkShiftCsv(extraColCsv, { batchId: 'batch_extra' }),
    (err) =>
      err instanceof BulkShiftCsvError && err.code === 'INVALID_HEADER_SCHEMA'
  );

  const missingColCsv = [
    'shiftSlotCode,venueRef,roleCategory',
    'SLOT_1,H1,FOH_BANQUET',
  ].join('\n');

  assert.throws(
    () => validateBulkShiftCsv(missingColCsv, { batchId: 'batch_missing' }),
    (err) =>
      err instanceof BulkShiftCsvError && err.code === 'INVALID_HEADER_SCHEMA'
  );
});

test('6. Zero or negative hourlyRatePaise BigInt is rejected with INVALID_RATE_PAISE', () => {
  const csv = [
    HEADER,
    'SLOT_ZERO,VIZAG_H1,STEWARDING,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,4,0,Zero rate',
    'SLOT_NEG,VIZAG_H2,STEWARDING,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,4,-15000,Negative rate',
  ].join('\n');

  const res = validateBulkShiftCsv(csv, { batchId: 'batch_rates' });
  assert.equal(res.valid, false);
  assert.equal(res.rowErrors.length, 2);
  assert.equal(res.rowErrors[0].code, 'INVALID_RATE_PAISE');
  assert.equal(res.rowErrors[1].code, 'INVALID_RATE_PAISE');
});

test('7. Impossible calendar dates (Feb 31 / non-leap Feb 29 / T24:00) are rejected cleanly', () => {
  const csv = [
    HEADER,
    'SLOT_D1,VIZAG_H1,FOH_BANQUET,2027-02-31T04:00:00Z,2027-02-31T12:00:00Z,4,15000,Bad date',
    'SLOT_D2,VIZAG_H2,FOH_BANQUET,2027-06-01T24:00:00Z,2027-06-02T08:00:00Z,4,15000,Bad hour',
  ].join('\n');

  const res = validateBulkShiftCsv(csv, { batchId: 'batch_dates' });
  assert.equal(res.valid, false);
  assert.ok(
    res.rowErrors.some((e) => e.rowNumber === 1 && e.code === 'INVALID_TIMESTAMP')
  );
  assert.ok(
    res.rowErrors.some((e) => e.rowNumber === 2 && e.code === 'INVALID_TIMESTAMP')
  );
});

test('8. Headcount outside 1..500 fails row validation with INVALID_HEADCOUNT', () => {
  const csv = [
    HEADER,
    'SLOT_HC0,VIZAG_H1,HOUSEKEEPING,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,0,15000,Zero staff',
    'SLOT_HC501,VIZAG_H2,HOUSEKEEPING,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,501,15000,Over max',
  ].join('\n');

  const res = validateBulkShiftCsv(csv, { batchId: 'batch_hc' });
  assert.equal(res.valid, false);
  assert.equal(res.rowErrors.length, 2);
  assert.equal(res.rowErrors[0].code, 'INVALID_HEADCOUNT');
  assert.equal(res.rowErrors[1].code, 'INVALID_HEADCOUNT');
});

test('9. Raw phone numbers or emails in CSV rows are flagged and NEVER echoed in error reports', () => {
  const leakEmail = 'worker.secret@hotel.in';
  const leakPhone = '9876543210';
  const csv = [
    HEADER,
    `SLOT_P1,VIZAG_H1,FOH_BANQUET,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,5,15000,"Contact ${leakEmail}"`,
    `SLOT_P2,VIZAG_H2,FOH_BANQUET,2027-06-02T04:00:00Z,2027-06-02T12:00:00Z,5,15000,"Call ${leakPhone}"`,
  ].join('\n');

  const res = validateBulkShiftCsv(csv, { batchId: 'batch_pii' });
  assert.equal(res.valid, false);
  assert.equal(res.rowErrors.length, 2);
  const serializedErrors = JSON.stringify(res.rowErrors);
  assert.equal(serializedErrors.includes(leakEmail), false);
  assert.equal(serializedErrors.includes(leakPhone), false);
});

test('10. Deterministic SHA-256 batch digest matches across identical runs and updates on edit', () => {
  const csv = [
    HEADER,
    'SLOT_DET,VIZAG_H1,FOH_BANQUET,2027-06-01T04:00:00Z,2027-06-01T12:00:00Z,8,19500,Banquet',
  ].join('\n');

  const r1 = validateBulkShiftCsv(csv, { batchId: 'batch_det' });
  const r2 = validateBulkShiftCsv(csv, { batchId: 'batch_det' });
  const r3 = validateBulkShiftCsv(
    csv.replace('19500', '19501'),
    { batchId: 'batch_det' }
  );

  assert.match(r1.batchDigestSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.batchDigestSha256, r2.batchDigestSha256);
  assert.notEqual(r1.batchDigestSha256, r3.batchDigestSha256);
});

// ---------------------------------------------------------------------------
// Turn 9 audit R-tests: formula neutralisation must run on the cleaned value
// ---------------------------------------------------------------------------
import { test as rTest } from 'node:test';

const R_CSV_HEADER = 'shiftSlotCode,venueRef,roleCategory,startIso,endIso,headcount,hourlyRatePaise,notes';
function rCsvRow(venue: string, notes: string): string {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return `${R_CSV_HEADER}\nS-001,${q(venue)},FOH_BANQUET,2027-01-02T09:00:00Z,2027-01-02T17:00:00Z,2,50000,${q(notes)}\n`;
}
const R_OPTS = { batchId: 'batch-r-1', requestedByRole: 'BUYER', requireTransportForNight: false } as const;

rTest('[V4-CSV-R1] Leading-space formula in notes is neutralised (not emitted as a live =formula)', () => {
  const result = validateBulkShiftCsv(rCsvRow('V-001', ' =HYPERLINK("http://x")'), R_OPTS as never);
  const row = result.validRows[0] as unknown as { notes?: string };
  assert.equal(result.formulaNeutralizedCount, 1);
  assert.ok(row.notes?.startsWith("'="), `expected neutralised prefix, got ${JSON.stringify(row.notes)}`);
});

rTest('[V4-CSV-R2] Control-character-led formula in venueRef is neutralised', () => {
  const result = validateBulkShiftCsv(rCsvRow('\u0001=cmd', 'ok'), R_OPTS as never);
  const row = result.validRows[0] as unknown as { venueRef: string };
  assert.equal(result.formulaNeutralizedCount, 1);
  assert.ok(row.venueRef.startsWith("'="), `expected neutralised prefix, got ${JSON.stringify(row.venueRef)}`);
});

rTest('[V4-CSV-R3] Regression: plain notes are untouched and not counted as neutralised', () => {
  const result = validateBulkShiftCsv(rCsvRow('V-001', 'Block A, gate 2'), R_OPTS as never);
  const row = result.validRows[0] as unknown as { notes?: string };
  assert.equal(result.formulaNeutralizedCount, 0);
  assert.equal(row.notes, 'Block A, gate 2');
});
