import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PDFDocument } from '@cantoo/pdf-lib';
import {
  REDACT_PATHS,
  createLogger,
  createRequestLoggerMiddleware,
  redactDeep,
  resolveRequestId,
} from './logger';
import { parseIndianMobile } from './phoneValidation';
import {
  DRAFT_TAX_BANNER,
  InvoicePdfError,
  computeInvoiceTotalsPaise,
  generateInvoicePdfBytes,
} from './invoicePdf';

const BEARER_PREFIX = 'Bear' + 'er ';
const SYNTH_RZP_KEY = ['rzp', 'live', 'SynthKey99'].join('_');

function createMemoryLogSink() {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk));
      callback();
    },
  });
  return {
    stream,
    getEntries: () =>
      chunks
        .join('')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

function extractPdfStrings(pdfBytes: Uint8Array): string {
  const buf = Buffer.from(pdfBytes);
  const parts: string[] = [buf.toString('latin1')];
  const streamMarker = Buffer.from('stream\n');
  const endMarker = Buffer.from('endstream');

  let pos = 0;
  while (pos < buf.length) {
    const start = buf.indexOf(streamMarker, pos);
    if (start === -1) break;
    const dataStart = start + streamMarker.length;
    const end = buf.indexOf(endMarker, dataStart);
    if (end === -1) break;
    const slice = buf.subarray(dataStart, end);
    const trimmed =
      slice.length > 0 && slice[slice.length - 1] === 0x0a
        ? slice.subarray(0, slice.length - 1)
        : slice;
    let decodedStream: string;
    try {
      decodedStream = zlib.inflateSync(trimmed).toString('latin1');
    } catch {
      decodedStream = trimmed.toString('latin1');
    }
    parts.push(decodedStream);
    for (const hexMatch of decodedStream.matchAll(/<([0-9A-Fa-f]{4,})>/g)) {
      const hex = hexMatch[1];
      if (hex.length % 2 === 0) {
        parts.push(Buffer.from(hex, 'hex').toString('latin1'));
      }
    }
    pos = end + endMarker.length;
  }
  return parts.join('\n');
}

test('[T-PILOT-01] Pino logger recursively redacts deeply nested secrets/PII inside arrays without false-positives', () => {
  for (const requiredPath of [
    'req.headers.authorization',
    'req.headers.cookie',
    '*.token',
    '*.secret',
    '*.password',
    '*.keySecret',
    '*.accessToken',
    '*.phone',
    '*.mobile',
    '*.bankAccount',
    '*.pan',
    '*.aadhaar',
    '*.otp',
  ]) {
    assert.ok(REDACT_PATHS.includes(requiredPath), `Missing redaction path: ${requiredPath}`);
  }

  const sink = createMemoryLogSink();
  const logger = createLogger({ level: 'info', destination: sink.stream });

  logger.info(
    {
      company: 'AtithiOps Hospitality Pvt Ltd',
      req: { headers: { authorization: `${BEARER_PREFIX}SYNTH_SECRET_JWT`, cookie: 'sid=SYNTH_COOKIE' } },
      level1: {
        items: [
          {
            nested: {
              deep: {
                secret: 'DEEP_ARRAY_SECRET',
                phone: '+919848012345',
                workerPan: 'ABCDE1234F',
                pan: 'FGHIJ5678K',
                bankAccount: '123456789012',
                aadhaar: '123412341234',
                otp: '654321',
                accessToken: 'DEEP_ACCESS_TOKEN',
              },
            },
          },
        ],
      },
    },
    'deep-sensitive-check'
  );

  const entries = sink.getEntries();
  assert.equal(entries.length, 1);
  const serialized = JSON.stringify(entries[0]);

  for (const leaked of [
    'SYNTH_SECRET_JWT',
    'SYNTH_COOKIE',
    'DEEP_ARRAY_SECRET',
    '+919848012345',
    'ABCDE1234F',
    'FGHIJ5678K',
    '123456789012',
    '123412341234',
    '654321',
    'DEEP_ACCESS_TOKEN',
  ]) {
    assert.ok(!serialized.includes(leaked), `Expected secret/PII to be redacted: ${leaked}`);
  }
  assert.ok(serialized.includes('[REDACTED]'));
  // Ensure benign key "company" is NOT falsely redacted because it contains "pan"
  assert.equal(entries[0].company, 'AtithiOps Hospitality Pvt Ltd');

  // Circular reference safety
  const circular: Record<string, unknown> = { secret: 'TOP_CIRC', ok: 'yes' };
  circular.self = circular;
  const cleaned = redactDeep(circular);
  assert.equal(cleaned.secret, '[REDACTED]');
  assert.equal(cleaned.ok, 'yes');
  assert.equal(cleaned.self, '[Circular]');
});

test('[T-PILOT-02] Logger middleware always enforces x-request-id response header even for upstream-provided IDs', () => {
  assert.equal(resolveRequestId('req_2026.12-ok'), 'req_2026.12-ok');
  const unsafe = resolveRequestId('bad id with spaces\r\n<script>');
  assert.match(unsafe, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

  const sink = createMemoryLogSink();
  const middleware = createRequestLoggerMiddleware({ level: 'info', destination: sink.stream });

  const makeReq = (reqId?: string, preSetId?: string) =>
    ({
      id: preSetId,
      method: 'GET',
      url: '/api/health',
      headers: reqId
        ? { 'x-request-id': reqId, authorization: `${BEARER_PREFIX}SUPER_SECRET_AUTH` }
        : { authorization: `${BEARER_PREFIX}SUPER_SECRET_AUTH` },
      socket: { remoteAddress: '127.0.0.1' },
    }) as unknown as IncomingMessage;

  const makeRes = () => {
    const headers = new Map<string, string>();
    const emitter = new EventEmitter();
    return {
      emitter,
      headers,
      res: Object.assign(emitter, {
        statusCode: 200,
        setHeader(k: string, v: string) {
          headers.set(k.toLowerCase(), v);
        },
        getHeader(k: string) {
          return headers.get(k.toLowerCase());
        },
        getHeaders() {
          return Object.fromEntries(headers.entries());
        },
      }) as unknown as ServerResponse & EventEmitter,
    };
  };

  // Safe inbound x-request-id preserved on response header
  const r1 = makeRes();
  const req1 = makeReq('atithi-req-001.ok');
  middleware(req1, r1.res, () => {
    r1.emitter.emit('finish');
  });
  assert.equal(r1.headers.get('x-request-id'), 'atithi-req-001.ok');

  // Pre-populated upstream req.id still sets x-request-id response header (P2-03)
  const r2 = makeRes();
  const req2 = makeReq(undefined, 'upstream-trace-999');
  middleware(req2, r2.res, () => {
    r2.emitter.emit('finish');
  });
  assert.equal(r2.headers.get('x-request-id'), 'upstream-trace-999');

  // Unsafe inbound x-request-id replaced with UUID
  const r3 = makeRes();
  const req3 = makeReq('invalid/header value!');
  middleware(req3, r3.res, () => {
    r3.emitter.emit('finish');
  });
  const sanitizedId = r3.headers.get('x-request-id') ?? '';
  assert.match(sanitizedId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

  const logsText = JSON.stringify(sink.getEntries());
  assert.ok(!logsText.includes('SUPER_SECRET_AUTH'));
});

test('[T-PILOT-03] parseIndianMobile supports Telugu/Devanagari digits and rejects unbalanced parens, trailing garbage, landlines, and NBSP', () => {
  assert.deepEqual(parseIndianMobile('+91 98480 12345'), {
    ok: true,
    e164: '+919848012345',
    digits: '919848012345',
    national: '9848012345',
  });

  // Telugu & Devanagari mobile digits
  assert.deepEqual(parseIndianMobile('+91 ౯౮౪౮౦ ౧౨౩౪౫'), {
    ok: true,
    e164: '+919848012345',
    digits: '919848012345',
    national: '9848012345',
  });
  assert.deepEqual(parseIndianMobile('९८४८० १२३४५'), {
    ok: true,
    e164: '+919848012345',
    digits: '919848012345',
    national: '9848012345',
  });

  for (const [bad, expectedReason] of [
    ['(98480 12345', 'UNBALANCED_PARENTHESES'],
    ['98480) 12345', 'UNBALANCED_PARENTHESES'],
    ['+91 98480 12345 ext 9', 'UNSUPPORTED_CHARACTERS'],
    ['12345', 'INVALID_NUMBER'],
    ['+91 40 2345 6789', 'NOT_MOBILE'],
    ['0891 255 1234', 'NOT_MOBILE'],
    ['+91 98480 1234a', 'UNSUPPORTED_CHARACTERS'],
    ['\u00A0+91 98480 12345', 'PROHIBITED_WHITESPACE_OR_CONTROL'],
    ['+91\u00A0౯౮౪౮౦ ౧౨౩౪౫', 'PROHIBITED_WHITESPACE_OR_CONTROL'],
    ['+91 98480 12345\n', 'PROHIBITED_WHITESPACE_OR_CONTROL'],
    ['+1 415 555 2671', 'NOT_INDIAN_NUMBER'],
  ] as const) {
    const res = parseIndianMobile(bad);
    assert.equal(res.ok, false, `Expected failure for "${bad}"`);
    if (!res.ok) {
      assert.equal(res.reason, expectedReason, `Unexpected reason for "${bad}": ${res.reason}`);
    }
  }
});

test('[T-PILOT-04] generateInvoicePdfBytes outputs valid draft %PDF-, exact paise math, and wraps 44+ char descriptions', async () => {
  const longDesc =
    'Banquet Hospitality Service Crew Extended Night Shift Deployment With Floor Supervision And Cleanup';
  const totals = computeInvoiceTotalsPaise({
    lineItems: [
      { description: longDesc, quantity: 3, unitPricePaise: 75000 },
      { description: 'Floor Supervisor', quantity: 1, unitPricePaise: 120005 },
    ],
    gstRateBps: 1800,
    isInterState: false,
    caApproved: false,
  });
  assert.equal(totals.subtotalPaise, 345005);
  assert.equal(totals.taxPaise, 62101);
  assert.equal(totals.cgstPaise + totals.sgstPaise, 62101);
  assert.equal(totals.totalPaise, 407106);
  assert.equal(totals.lines[0].sacCode, 'PENDING_CA');

  const draftPdf = await generateInvoicePdfBytes({
    invoiceNumber: 'INV-DRAFT-2026-001',
    issuedAtDate: '2026-12-26',
    supplierName: 'AtithiOps Hospitality Pvt Ltd',
    customerName: 'Vizag Grand Hall',
    placeOfSupply: 'Andhra Pradesh',
    gstRateBps: 1800,
    caApproved: false,
    lineItems: [
      { description: longDesc, quantity: 3, unitPricePaise: 75000 },
      { description: 'Floor Supervisor', quantity: 1, unitPricePaise: 120005 },
    ],
  });

  assert.equal(Buffer.from(draftPdf.slice(0, 5)).toString('ascii'), '%PDF-');
  const extracted = extractPdfStrings(draftPdf);
  assert.ok(
    extracted.includes('DRAFT') && extracted.includes('PENDING CA TAX SIGN-OFF'),
    `Draft banner missing from PDF content (expected "${DRAFT_TAX_BANNER}")`
  );
  // Ensure wrapped long description keeps its tail words without truncation
  assert.ok(extracted.includes('Cleanup'), 'Wrapped description dropped tail word');
  assert.ok(extracted.includes('Page 1 of 1'), 'Expected Page X of Y footer');

  // Reject negative, float, invalid quantity, non-string SAC, non-boolean isInterState, invalid date
  for (const [label, fn] of [
    [
      'negative price',
      () =>
        generateInvoicePdfBytes({
          invoiceNumber: 'INV-BAD-1',
          issuedAtDate: '2026-12-26',
          supplierName: 'S',
          customerName: 'C',
          lineItems: [{ description: 'Bad', quantity: 1, unitPricePaise: -100 }],
        }),
    ],
    [
      'float price',
      () =>
        generateInvoicePdfBytes({
          invoiceNumber: 'INV-BAD-2',
          issuedAtDate: '2026-12-26',
          supplierName: 'S',
          customerName: 'C',
          lineItems: [{ description: 'Bad', quantity: 1, unitPricePaise: 100.5 }],
        }),
    ],
    [
      'float qty',
      () =>
        generateInvoicePdfBytes({
          invoiceNumber: 'INV-BAD-3',
          issuedAtDate: '2026-12-26',
          supplierName: 'S',
          customerName: 'C',
          lineItems: [{ description: 'Bad', quantity: 1.5, unitPricePaise: 100 }],
        }),
    ],
    [
      'non-string sacCode',
      () =>
        generateInvoicePdfBytes({
          invoiceNumber: 'INV-BAD-4',
          issuedAtDate: '2026-12-26',
          supplierName: 'S',
          customerName: 'C',
          lineItems: [{ description: 'Bad', quantity: 1, unitPricePaise: 100, sacCode: 998519 as unknown as string }],
        }),
    ],
    [
      'non-boolean isInterState',
      () =>
        generateInvoicePdfBytes({
          invoiceNumber: 'INV-BAD-5',
          issuedAtDate: '2026-12-26',
          supplierName: 'S',
          customerName: 'C',
          isInterState: 'true' as unknown as boolean,
          lineItems: [{ description: 'Bad', quantity: 1, unitPricePaise: 100 }],
        }),
    ],
    [
      'impossible calendar date',
      () =>
        generateInvoicePdfBytes({
          invoiceNumber: 'INV-BAD-6',
          issuedAtDate: '2027-02-30',
          supplierName: 'S',
          customerName: 'C',
          lineItems: [{ description: 'Bad', quantity: 1, unitPricePaise: 100 }],
        }),
    ],
  ] as const) {
    await assert.rejects(fn, (err: unknown) => err instanceof InvoicePdfError, `Expected InvoicePdfError for ${label}`);
  }
});

test('[T-PILOT-06] V14.45.1 P1-01: 40-item invoice paginates across multiple A4 pages without dropping any item', async () => {
  const items = Array.from({ length: 40 }, (_, i) => ({
    description: `Shift Line Item ${String(i + 1).padStart(2, '0')} - Banquet Crew`,
    quantity: 1,
    unitPricePaise: 10000,
    sacCode: '998519',
  }));

  const pdfBytes = await generateInvoicePdfBytes({
    invoiceNumber: 'INV-MULTI-040',
    issuedAtDate: '2026-12-26',
    supplierName: 'AtithiOps Hospitality Pvt Ltd',
    supplierGstin: '37AABCU9603R1ZM',
    supplierAddress: 'Beach Road, Visakhapatnam 530002, Andhra Pradesh',
    customerName: 'Grand Bay Convention Center',
    placeOfSupply: 'Andhra Pradesh',
    gstRateBps: 1800,
    caApproved: true,
    lineItems: items,
  });

  const loaded = await PDFDocument.load(pdfBytes);
  const pageCount = loaded.getPageCount();
  assert.ok(pageCount >= 2, `Expected >= 2 pages for 40-item invoice, got ${pageCount}`);

  const text = extractPdfStrings(pdfBytes);
  for (let i = 1; i <= 40; i += 1) {
    const marker = `Shift Line Item ${String(i).padStart(2, '0')}`;
    assert.ok(text.includes(marker), `Missing line item from multi-page PDF: ${marker}`);
  }
  assert.ok(text.includes(`Page 1 of ${pageCount}`), 'Missing Page 1 footer');
  assert.ok(text.includes(`Page ${pageCount} of ${pageCount}`), 'Missing last page footer');
});

test('[T-PILOT-07] V14.45.1 P1-02: Non-Latin Telugu/Hindi text throws explicit UNSUPPORTED_FONT_GLYPHS error', async () => {
  await assert.rejects(
    () =>
      generateInvoicePdfBytes({
        invoiceNumber: 'INV-TE-001',
        issuedAtDate: '2026-12-26',
        supplierName: 'అతిథి హాస్పిటాలిటీ',
        customerName: 'Vizag Grand Hall',
        lineItems: [{ description: 'Crew', quantity: 1, unitPricePaise: 50000 }],
      }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'UNSUPPORTED_FONT_GLYPHS'
  );

  await assert.rejects(
    () =>
      generateInvoicePdfBytes({
        invoiceNumber: 'INV-HI-001',
        issuedAtDate: '2026-12-26',
        supplierName: 'AtithiOps',
        customerName: 'अतिथि भवन',
        lineItems: [{ description: 'Crew', quantity: 1, unitPricePaise: 50000 }],
      }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'UNSUPPORTED_FONT_GLYPHS'
  );
});

test('[T-PILOT-08] V14.45.1 P1-03: caApproved:true enforces GSTIN, supplierAddress, 6-digit SAC, and tax rate/exemptReason', async () => {
  const validBase = {
    invoiceNumber: 'INV-CA-OK',
    issuedAtDate: '2026-12-26',
    supplierName: 'AtithiOps Hospitality Pvt Ltd',
    supplierGstin: '37AABCU9603R1ZM',
    supplierAddress: 'Beach Road, Visakhapatnam 530002',
    customerName: 'Vizag Grand Hall',
    gstRateBps: 1800,
    caApproved: true,
    lineItems: [{ description: 'Crew', quantity: 1, unitPricePaise: 50000, sacCode: '998519' }],
  };

  // Valid CA-approved invoice succeeds
  const okBytes = await generateInvoicePdfBytes(validBase);
  assert.equal(Buffer.from(okBytes.slice(0, 5)).toString('ascii'), '%PDF-');

  // Missing GSTIN
  await assert.rejects(
    () => generateInvoicePdfBytes({ ...validBase, supplierGstin: undefined }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'INVALID_SUPPLIER_GSTIN'
  );

  // Missing supplierAddress
  await assert.rejects(
    () => generateInvoicePdfBytes({ ...validBase, supplierAddress: undefined }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'MISSING_SUPPLIER_ADDRESS'
  );

  // Missing 6-digit SAC
  await assert.rejects(
    () =>
      generateInvoicePdfBytes({
        ...validBase,
        lineItems: [{ description: 'Crew', quantity: 1, unitPricePaise: 50000 }],
      }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'MISSING_SAC_CODE'
  );

  // Zero GST rate without exemptReason
  await assert.rejects(
    () => generateInvoicePdfBytes({ ...validBase, gstRateBps: 0 }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'MISSING_TAX_OR_EXEMPT_REASON'
  );

  // Zero GST rate WITH explicit exemptReason succeeds
  const exemptBytes = await generateInvoicePdfBytes({
    ...validBase,
    gstRateBps: 0,
    exemptReason: 'Exempt under notification reference CA-2026-01',
  });
  assert.equal(Buffer.from(exemptBytes.slice(0, 5)).toString('ascii'), '%PDF-');
});

test('[T-PILOT-05] Frontend src/ never imports server-only pilot modules (@cantoo/pdf-lib, pino, libphonenumber-js)', () => {
  const srcDir = path.resolve(process.cwd(), 'src');
  const forbidden =
    /(@cantoo\/pdf-lib|pino-http|from ['"]pino['"]|libphonenumber-js|server\/logger|server\/phoneValidation|server\/invoicePdf)/;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        assert.ok(!forbidden.test(content), `Forbidden server-only import found in ${full}`);
      }
    }
  };
  walk(srcDir);
});

test('[T-PILOT-09] V14.45.2/V14.46.1 P1-01/P1-03/P2-02/A-08: Oversized single-row PDF preserves start, middle, and end across pages; rejects bad recipient GSTIN, tax+exempt, non-string notes, and control-only name', async () => {
  const oversizedDesc =
    'START_MARKER_001 ' +
    Array.from({ length: 60 }, (_, i) => `Detailed shift staffing service segment ${i + 1}`).join(' ') +
    ' MIDDLE_MARKER_060 ' +
    Array.from({ length: 60 }, (_, i) => `Detailed shift staffing service segment ${i + 61}`).join(' ') +
    ' FINAL_TAIL_TOKEN_END';

  const multiPageSingleRow = await generateInvoicePdfBytes({
    invoiceNumber: 'INV-OVERSIZED-001',
    issuedAtDate: '2026-12-26',
    supplierName: 'AtithiOps Hospitality Pvt Ltd',
    supplierGstin: '37AABCU9603R1ZM',
    supplierAddress: 'Beach Road, Visakhapatnam 530002',
    customerName: 'Vizag Grand Hall',
    gstRateBps: 1800,
    caApproved: true,
    lineItems: [
      {
        description: oversizedDesc,
        quantity: 1,
        unitPricePaise: 100000,
        sacCode: '998519',
      },
    ],
  });

  const loaded = await PDFDocument.load(multiPageSingleRow);
  assert.ok(loaded.getPageCount() >= 2, `Expected >= 2 pages for oversized single row, got ${loaded.getPageCount()}`);
  const text = extractPdfStrings(multiPageSingleRow);
  assert.ok(text.includes('START_MARKER_001'), 'Missing start of oversized line item');
  assert.ok(text.includes('MIDDLE_MARKER_060'), 'Missing middle of oversized line item');
  assert.ok(text.includes('FINAL_TAIL_TOKEN_END'), 'Missing trailing text of oversized line item');

  const validBase = {
    invoiceNumber: 'INV-CA-STRICT',
    issuedAtDate: '2026-12-26',
    supplierName: 'AtithiOps Hospitality Pvt Ltd',
    supplierGstin: '37AABCU9603R1ZM',
    supplierAddress: 'Beach Road, Visakhapatnam 530002',
    customerName: 'Vizag Grand Hall',
    gstRateBps: 1800,
    caApproved: true,
    lineItems: [{ description: 'Crew', quantity: 1, unitPricePaise: 50000, sacCode: '998519' }],
  };

  // Malformed recipient GSTIN rejected
  await assert.rejects(
    () => generateInvoicePdfBytes({ ...validBase, customerGstin: 'BAD_GSTIN_123' }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'INVALID_CUSTOMER_GSTIN'
  );

  // Nonzero tax + exemptReason rejected
  await assert.rejects(
    () =>
      generateInvoicePdfBytes({
        ...validBase,
        gstRateBps: 1800,
        exemptReason: 'Conflicting exemption',
      }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'CONTRADICTORY_TAX_AND_EXEMPT_REASON'
  );

  // Non-string optional fields rejected (not silently coerced)
  await assert.rejects(
    () => generateInvoicePdfBytes({ ...validBase, notes: 12345 as unknown as string }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'INVALID_INPUT'
  );
  await assert.rejects(
    () => generateInvoicePdfBytes({ ...validBase, placeOfSupply: {} as unknown as string }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'INVALID_INPUT'
  );
  await assert.rejects(
    () => generateInvoicePdfBytes({ ...validBase, exemptReason: [] as unknown as string }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'INVALID_INPUT'
  );

  // Control-only supplier name rejected after normalization
  await assert.rejects(
    () => generateInvoicePdfBytes({ ...validBase, supplierName: '\u0000\n\t' }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'INVALID_INPUT'
  );
});

test('[T-PILOT-10] V14.45.2 P2-04: Phone validator rejects trailing/leading/consecutive hyphens and empty parentheses', () => {
  for (const bad of [
    '+91 98480 12345-',
    '-98480 12345',
    '98480--12345',
    '()9848012345',
    '( ) 98480 12345',
    '+91-(98480)-12345',
  ]) {
    const res = parseIndianMobile(bad);
    assert.equal(res.ok, false, `Expected failure for "${bad}"`);
    if (!res.ok) {
      assert.equal(res.reason, 'INVALID_FORMAT', `Unexpected reason for "${bad}": ${res.reason}`);
    }
  }
});

test('[T-PILOT-11] V14.45.2 P1-04: Injected bare pino logger passed to createRequestLoggerMiddleware still redacts nested secrets/phones', async () => {
  const { default: pino } = await import('pino');
  const sink = createMemoryLogSink();
  // Bare logger with NO formatters or redact paths configured!
  const bareLogger = pino({ level: 'info' }, sink.stream);
  const middleware = createRequestLoggerMiddleware({ logger: bareLogger });

  middleware.logger.info(
    {
      nested: [
        {
          deep: {
            secret: 'INJECTED_SECRET_MUST_REDACT',
            phone: '+919848099999',
            pan: 'ABCDE9999Z',
          },
        },
      ],
    },
    'injected-check'
  );

  const output = JSON.stringify(sink.getEntries());
  assert.ok(!output.includes('INJECTED_SECRET_MUST_REDACT'));
  assert.ok(!output.includes('+919848099999'));
  assert.ok(!output.includes('ABCDE9999Z'));
  assert.ok(output.includes('[REDACTED]'));
});

test('[T-PILOT-12] V14.46.1 A-02/A-03/A-08: Long header paginates cleanly, huge numeric value throws COLUMN_WIDTH_OVERFLOW, and internal whitespace/newline preserved', async () => {
  const longAddress =
    'ADDR_START ' +
    Array.from({ length: 180 }, (_, i) => `TowerBlock-${i + 1} Hospitality Park`).join(' ') +
    ' ADDR_END';

  const headerPdf = await generateInvoicePdfBytes({
    invoiceNumber: 'INV-LONG-HDR-2026',
    issuedAtDate: '2026-12-26',
    supplierName: 'AtithiOps Hospitality Pvt Ltd',
    supplierGstin: '37AABCU9603R1ZM',
    supplierAddress: longAddress,
    customerName: 'Vizag Grand Hall',
    gstRateBps: 1800,
    caApproved: true,
    lineItems: [
      {
        description: 'Shift A  DoubleSpace\nLineTwoMarker',
        quantity: 1,
        unitPricePaise: 50000,
        sacCode: '998519',
      },
    ],
  });
  const loadedHeaderPdf = await PDFDocument.load(headerPdf);
  assert.ok(loadedHeaderPdf.getPageCount() >= 2, 'Expected long header address to paginate cleanly');
  const extractedHeader = extractPdfStrings(headerPdf);
  assert.ok(extractedHeader.includes('ADDR_START'), 'Missing header address start');
  assert.ok(extractedHeader.includes('ADDR_END'), 'Missing header address end');
  assert.ok(extractedHeader.includes('Shift A  DoubleSpace'), 'Expected internal double space preserved');
  assert.ok(extractedHeader.includes('LineTwoMarker'), 'Expected newline-separated second line preserved');

  // Unreasonably huge quantity exceeds the 36pt Qty column width even at 5.5pt -> explicit error
  await assert.rejects(
    () =>
      generateInvoicePdfBytes({
        invoiceNumber: 'INV-OVERFLOW-NUM',
        issuedAtDate: '2026-12-26',
        supplierName: 'AtithiOps',
        customerName: 'Client',
        gstRateBps: 0,
        caApproved: false,
        lineItems: [
          {
            description: 'Overflow quantity test',
            quantity: Number.MAX_SAFE_INTEGER,
            unitPricePaise: 1,
          },
        ],
      }),
    (err: unknown) => err instanceof InvoicePdfError && err.code === 'COLUMN_WIDTH_OVERFLOW'
  );
});

test('[T-PILOT-13] V14.46.1 A-04: Logger redacts uppercase/snake_case keys, Error message/stack, and string log messages/args', () => {
  const sink = createMemoryLogSink();
  const logger = createLogger({ level: 'info', destination: sink.stream });

  const err = new Error(`Auth failed for ${BEARER_PREFIX}ERR_SECRET_TOKEN phone +91 98480 77777 PAN ABCDE1234F`);
  logger.error(
    {
      PAN: 'UPPER_PAN_SECRET',
      workerPAN: 'WORKER_PAN_SECRET',
      KeySecret: 'KEY_SECRET_VAL',
      AccessToken: 'ACCESS_TOK_VAL',
      BankAccount: 'BANK_ACC_VAL',
      Mobile: 'MOBILE_VAL',
      OTP: '998877',
      Aadhaar: '123456789012',
      err,
    },
    `Request failed with ${BEARER_PREFIX}MSG_BEARER_JWT ${SYNTH_RZP_KEY} and +919848066666`
  );
  logger.info('Interpolation arg secret: %s', 'token=ARG_INLINE_SECRET PAN=PQRSX5678Z');

  const out = JSON.stringify(sink.getEntries());
  for (const leaked of [
    'UPPER_PAN_SECRET',
    'WORKER_PAN_SECRET',
    'KEY_SECRET_VAL',
    'ACCESS_TOK_VAL',
    'BANK_ACC_VAL',
    'MOBILE_VAL',
    '998877',
    '123456789012',
    'ERR_SECRET_TOKEN',
    '98480 77777',
    'ABCDE1234F',
    'MSG_BEARER_JWT',
    SYNTH_RZP_KEY,
    '9848066666',
    'ARG_INLINE_SECRET',
    'PQRSX5678Z',
  ]) {
    assert.ok(!out.includes(leaked), `Logger leaked sensitive value: ${leaked}`);
  }
});

test('[T-PILOT-14] V14.46.1 A-09: Whole-input allowlist phone grammar rejects nested parens, multiple paren groups, and malformed punctuation', () => {
  for (const bad of [
    '((98480)) 12345',
    '(984) (801) 2345',
    '(98480)(12345)',
    '+(91) 98480 12345',
    '+ 91 98480 12345',
    '98480 - 12345',
    '(98480 -) 12345',
    '+91 (98480-) 12345',
  ]) {
    const res = parseIndianMobile(bad);
    assert.equal(res.ok, false, `Expected failure for "${bad}"`);
    if (!res.ok) {
      assert.equal(res.reason, 'INVALID_FORMAT', `Unexpected reason for "${bad}": ${res.reason}`);
    }
  }

  // Valid single-level paren and hyphenated formats still succeed
  for (const good of ['+91-98480-12345', '+91 (98480) 12345', '(98480) 12345']) {
    const res = parseIndianMobile(good);
    assert.equal(res.ok, true, `Expected valid Indian mobile for "${good}", got ${JSON.stringify(res)}`);
  }
});

test('[T-PILOT-15] V14.46.2 A-02/A-08: Compact continuation header never collides with footer (all text y >= 58pt except footer at y=34pt)', async () => {
  const longInv = `INV-${'LONGSEG-'.repeat(25)}END`;
  const oversizedDesc = Array.from({ length: 140 }, (_, i) => `RowChunk_${i + 1} staffing shift`).join(' ');

  const pdfBytes = await generateInvoicePdfBytes({
    invoiceNumber: longInv,
    issuedAtDate: '2026-12-26',
    supplierName: 'AtithiOps Hospitality Pvt Ltd',
    supplierGstin: '37AABCU9603R1ZM',
    supplierAddress: 'Beach Road, Visakhapatnam 530002',
    customerName: 'Grand Bay Convention Center',
    gstRateBps: 1800,
    caApproved: true,
    lineItems: [
      {
        description: oversizedDesc,
        quantity: 1,
        unitPricePaise: 125000,
        sacCode: '998519',
      },
    ],
  });

  const loaded = await PDFDocument.load(pdfBytes);
  assert.ok(loaded.getPageCount() >= 2, 'Expected multi-page PDF');

  const extracted = extractPdfStrings(pdfBytes);
  assert.ok(extracted.includes('(cont.)'), 'Expected compact single-line (cont.) continuation header');

  // Inspect content stream text baseline Y coordinates (Tm matrix: 1 0 0 1 x y Tm)
  const buf = Buffer.from(pdfBytes);
  const streamMarker = Buffer.from('stream\n');
  const endMarker = Buffer.from('endstream');
  let pos = 0;
  let bodyBaselineCount = 0;
  while (pos < buf.length) {
    const start = buf.indexOf(streamMarker, pos);
    if (start === -1) break;
    const dataStart = start + streamMarker.length;
    const end = buf.indexOf(endMarker, dataStart);
    if (end === -1) break;
    const slice = buf.subarray(dataStart, end);
    const trimmed = slice.length > 0 && slice[slice.length - 1] === 0x0a ? slice.subarray(0, slice.length - 1) : slice;
    let decoded = '';
    try {
      const zlibMod = await import('node:zlib');
      decoded = zlibMod.inflateSync(trimmed).toString('latin1');
    } catch {
      decoded = trimmed.toString('latin1');
    }
    for (const m of decoded.matchAll(/1 0 0 1 [\d.]+ ([\d.]+) Tm/g)) {
      const yCoord = Number(m[1]);
      // Footer is drawn strictly at y = 34pt; every body/header/continuation line must sit at y >= 58pt
      if (Math.abs(yCoord - 34) > 0.5) {
        bodyBaselineCount += 1;
        assert.ok(yCoord >= 58, `PDF text collided below bottom margin 58pt (found y=${yCoord})`);
      }
    }
    pos = end + endMarker.length;
  }
  assert.ok(bodyBaselineCount > 10, 'Expected to inspect PDF body text baselines');
});

test('[T-PILOT-16] V14.46.2 A-04: Logger redacts apiKey, privateKey, JSON-encoded password, lowercase PAN, and full multi-value Cookie header', () => {
  const sink = createMemoryLogSink();
  const logger = createLogger({ level: 'info', destination: sink.stream });

  logger.error(
    {
      apiKey: 'OBJ_API_KEY_SECRET',
      privateKey: 'OBJ_PRIVATE_KEY_SECRET',
      err: new Error(
        'Upstream failed: {"password":"JSON_PWD_SECRET","token":"JSON_TOK_SECRET"} Cookie: a=1; session=COOKIE_SESSION_SECRET pan=abcde1234f'
      ),
    },
    'Inline payload {"apiKey":"INLINE_API_KEY","privateKey":"INLINE_PRIV_KEY"} Cookie: sid=MULTI_COOKIE_1; csrf=MULTI_COOKIE_2'
  );

  const out = JSON.stringify(sink.getEntries());
  for (const leaked of [
    'OBJ_API_KEY_SECRET',
    'OBJ_PRIVATE_KEY_SECRET',
    'JSON_PWD_SECRET',
    'JSON_TOK_SECRET',
    'COOKIE_SESSION_SECRET',
    'abcde1234f',
    'INLINE_API_KEY',
    'INLINE_PRIV_KEY',
    'MULTI_COOKIE_1',
    'MULTI_COOKIE_2',
  ]) {
    assert.ok(!out.includes(leaked), `Logger leaked sensitive value: ${leaked}`);
  }
});

test('[T-PILOT-17] V14.46.3 A-04/A-06/A-07/B-03: Serialized/escaped JSON secret redaction, Compose DO $$$$ escaping, and restore-drill f.fqn + post-cleanup PASSED', () => {
  const sink = createMemoryLogSink();
  const logger = createLogger({ level: 'info', destination: sink.stream });

  const serializedPayload = JSON.stringify({
    user: {
      password: 'NESTED_JSON_PASSWORD',
      apiKey: 'NESTED_JSON_APIKEY',
      pan: 'abcde1234f',
      profile: { note: 'benign' },
    },
  });
  const unicodeEscapedJson = '{"\\u0070assword":"UNICODE_KEY_SECRET","nested":"ok"}';
  const wrappedInMessage = `Gateway echoed ${JSON.stringify({ inner: serializedPayload })}`;

  logger.info({ payload: serializedPayload, unicodeEscapedJson }, wrappedInMessage);
  logger.info(serializedPayload);

  const out = JSON.stringify(sink.getEntries());
  for (const leaked of [
    'NESTED_JSON_PASSWORD',
    'NESTED_JSON_APIKEY',
    'abcde1234f',
    'UNICODE_KEY_SECRET',
  ]) {
    assert.ok(!out.includes(leaked), `Logger leaked JSON secret: ${leaked}`);
  }
  assert.ok(out.includes('benign'), 'Expected non-secret sibling field to remain intact');

  // Verify docker-compose.staging.yml escapes DO $$ properly as DO $$$$
  const composeText = fs.readFileSync(
    path.resolve(process.cwd(), 'deploy/staging/docker-compose.staging.yml'),
    'utf8'
  );
  assert.ok(composeText.includes('DO $$$$'), 'Expected DO $$$$ escaping in docker-compose.staging.yml');
  assert.ok(!/DO \$\$(?!\$\$)/.test(composeText), 'Found unescaped bare DO $$ in docker-compose.staging.yml');
  assert.ok(composeText.includes('END $$$$;'), 'Expected END $$$$; escaping in docker-compose.staging.yml');

  // Verify restore-drill.sh uses f.fqn (not req.fqn), exact COUNT(*), and prints PASSED only inside cleanup after dropdb
  const drillText = fs.readFileSync(
    path.resolve(process.cwd(), 'deploy/staging/restore-drill.sh'),
    'utf8'
  );
  assert.ok(!drillText.includes('req.fqn'), 'Found stale req.fqn alias typo in restore-drill.sh');
  assert.ok(drillText.includes('f.fqn'), 'Expected f.fqn alias in restore-drill.sh');
  assert.ok(drillText.includes('exact_rows'), 'Expected exact COUNT(*) row verification in restore-drill.sh');
  const dropIdx = drillText.indexOf('dropdb --if-exists');
  const passedIdx = drillText.indexOf('[restore-drill] PASSED:');
  assert.ok(dropIdx > -1 && passedIdx > dropIdx, 'Expected PASSED message strictly after dropdb cleanup');
});

test('[T-PILOT-18] V14.46.4 A-04/A-06: Max-depth JSON fails closed with [REDACTED_ENCODED_PAYLOAD], double-encoded numeric OTP/PIN redacted, and Compose verifies live current_user', () => {
  const sink = createMemoryLogSink();
  const logger = createLogger({ level: 'info', destination: sink.stream });

  // Build >4 levels of nested JSON-serialized strings hiding a secret at the core
  let deepJson = JSON.stringify({ secret: 'DEEP_HIDDEN_SECRET' });
  for (let i = 0; i < 5; i += 1) {
    deepJson = JSON.stringify({ wrap: deepJson });
  }

  // Double-encoded numeric OTP & malformed/escaped numeric OTP/PIN payloads
  const doubleEncodedOtp = JSON.stringify(JSON.stringify({ otp: 482913 }));
  const malformedNumeric = 'partial {"otp":918273, "pin":7391, broken';
  const escapedNumeric = 'escaped {\\"otp\\":554433}';

  logger.warn({ deepJson, doubleEncodedOtp, malformedNumeric, escapedNumeric }, 'v14464-check');

  const out = JSON.stringify(sink.getEntries());
  assert.ok(out.includes('[REDACTED_ENCODED_PAYLOAD]'), 'Expected [REDACTED_ENCODED_PAYLOAD] fail-closed placeholder');
  for (const leaked of ['DEEP_HIDDEN_SECRET', '482913', '918273', '7391', '554433']) {
    assert.ok(!out.includes(leaked), `Logger leaked secret/OTP/PIN: ${leaked}`);
  }

  // Verify docker-compose.staging.yml checks live current_user via psql and rejects ?user= overrides
  const composeText = fs.readFileSync(
    path.resolve(process.cwd(), 'deploy/staging/docker-compose.staging.yml'),
    'utf8'
  );
  assert.ok(
    composeText.includes(
      'SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;'
    ),
    'Expected live current_user identity query via psql in docker-compose.staging.yml'
  );
  assert.ok(
    composeText.includes('app_runtime|f|f'),
    'Expected strict app_runtime|f|f check in docker-compose.staging.yml'
  );
  assert.ok(
    composeText.includes('[uU][sS][eE][rR]='),
    'Expected query-parameter user= override rejection in docker-compose.staging.yml'
  );
});

test('[T-PILOT-19] V14.46.5 A-04: Embedded triple-encoded and Unicode-escaped JSON payloads fail closed with [REDACTED_ENCODED_PAYLOAD]; plain logs pass through unchanged', () => {
  const sink = createMemoryLogSink();
  const logger = createLogger({ level: 'info', destination: sink.stream });

  const embeddedTriplePayload = 'err=' + JSON.stringify(JSON.stringify(JSON.stringify({ otp: 482913 })));
  const embeddedDoubleUnicodePayload =
    'msg=' + JSON.stringify(JSON.stringify({ '\\u0070assword': 'topsecret' }));
  const literalUnicodeJsonPayload = 'raw={"\\u0070assword":"topsecret"}';
  const plainMsg = 'Server started on port 4000';

  logger.info(
    { embeddedTriplePayload, embeddedDoubleUnicodePayload, literalUnicodeJsonPayload },
    plainMsg
  );

  const entries = sink.getEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].embeddedTriplePayload, '[REDACTED_ENCODED_PAYLOAD]');
  assert.equal(entries[0].embeddedDoubleUnicodePayload, '[REDACTED_ENCODED_PAYLOAD]');
  assert.equal(entries[0].literalUnicodeJsonPayload, '[REDACTED_ENCODED_PAYLOAD]');
  assert.equal(entries[0].msg, plainMsg);

  const serialized = JSON.stringify(entries[0]);
  assert.ok(!serialized.includes('482913'), 'Logger leaked triple-encoded OTP');
  assert.ok(!serialized.includes('topsecret'), 'Logger leaked Unicode-escaped password');
});





