import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  REDACT_PATHS,
  createLogger,
  createRequestLoggerMiddleware,
  resolveRequestId,
} from './logger';
import { parseIndianMobile } from './phoneValidation';
import {
  DRAFT_TAX_BANNER,
  computeInvoiceTotalsPaise,
  generateInvoicePdfBytes,
} from './invoicePdf';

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
    // @cantoo/pdf-lib writes text operators as hex strings <4452414654...>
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

test('[T-PILOT-01] Pino logger redacts authorization, token, secret, phone, pan (top-level & nested)', () => {
  for (const requiredPath of [
    'req.headers.authorization',
    'req.headers.cookie',
    '*.token',
    '*.secret',
    '*.password',
    '*.keySecret',
    '*.accessToken',
    '*.phone',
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
      req: { headers: { authorization: 'Bearer SYNTH_SECRET_JWT', cookie: 'sid=SYNTH_COOKIE' } },
      token: 'TOP_TOKEN_LEAK',
      secret: 'TOP_SECRET_LEAK',
      phone: '9848012345',
      pan: 'ABCDE1234F',
      payload: {
        token: 'NESTED_TOKEN_LEAK',
        secret: 'NESTED_SECRET_LEAK',
        phone: '+919848012345',
        pan: 'FGHIJ5678K',
        bankAccount: '123456789012',
        aadhaar: '123412341234',
        otp: '654321',
      },
    },
    'sensitive-check'
  );

  const entries = sink.getEntries();
  assert.equal(entries.length, 1);
  const serialized = JSON.stringify(entries[0]);

  for (const leaked of [
    'SYNTH_SECRET_JWT',
    'SYNTH_COOKIE',
    'TOP_TOKEN_LEAK',
    'TOP_SECRET_LEAK',
    'NESTED_TOKEN_LEAK',
    'NESTED_SECRET_LEAK',
    '9848012345',
    'ABCDE1234F',
    'FGHIJ5678K',
    '123456789012',
    '123412341234',
    '654321',
  ]) {
    assert.ok(!serialized.includes(leaked), `Expected secret/PII to be redacted: ${leaked}`);
  }
  assert.ok(serialized.includes('[REDACTED]'));
});

test('[T-PILOT-02] Logger middleware preserves safe x-request-id and replaces unsafe values with UUID', () => {
  assert.equal(resolveRequestId('req_2026.12-ok'), 'req_2026.12-ok');
  const unsafe = resolveRequestId('bad id with spaces\r\n<script>');
  assert.match(unsafe, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

  const sink = createMemoryLogSink();
  const middleware = createRequestLoggerMiddleware({ level: 'info', destination: sink.stream });

  const responseHeaders = new Map<string, string>();
  const makeReq = (reqId?: string) =>
    ({
      method: 'GET',
      url: '/api/health',
      headers: reqId
        ? { 'x-request-id': reqId, authorization: 'Bearer SUPER_SECRET_AUTH' }
        : { authorization: 'Bearer SUPER_SECRET_AUTH' },
      socket: { remoteAddress: '127.0.0.1' },
    }) as unknown as IncomingMessage;

  const makeRes = () => {
    const emitter = new EventEmitter();
    return Object.assign(emitter, {
      statusCode: 200,
      setHeader(k: string, v: string) {
        responseHeaders.set(k.toLowerCase(), v);
      },
      getHeader(k: string) {
        return responseHeaders.get(k.toLowerCase());
      },
      getHeaders() {
        return Object.fromEntries(responseHeaders.entries());
      },
    }) as unknown as ServerResponse & EventEmitter;
  };

  // Safe inbound x-request-id preserved
  const req1 = makeReq('atithi-req-001.ok');
  const res1 = makeRes();
  middleware(req1, res1, () => {
    res1.emit('finish');
  });
  assert.equal(responseHeaders.get('x-request-id'), 'atithi-req-001.ok');
  assert.equal((req1 as unknown as { id: string }).id, 'atithi-req-001.ok');

  // Unsafe inbound x-request-id replaced with UUID
  const req2 = makeReq('invalid/header value!');
  const res2 = makeRes();
  middleware(req2, res2, () => {
    res2.emit('finish');
  });
  const sanitizedId = responseHeaders.get('x-request-id') ?? '';
  assert.match(sanitizedId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

  const logsText = JSON.stringify(sink.getEntries());
  assert.ok(!logsText.includes('SUPER_SECRET_AUTH'));
});

test('[T-PILOT-03] parseIndianMobile validates Indian mobiles and rejects short, landline, letters, and NBSP', () => {
  const valid = parseIndianMobile('+91 98480 12345');
  assert.deepEqual(valid, {
    ok: true,
    e164: '+919848012345',
    digits: '919848012345',
    national: '9848012345',
  });

  const validNational = parseIndianMobile('9848012345');
  assert.equal(validNational.ok, true);
  if (validNational.ok) {
    assert.equal(validNational.e164, '+919848012345');
  }

  for (const [bad, expectedReason] of [
    ['12345', 'INVALID_NUMBER'],
    ['+91 40 2345 6789', 'NOT_MOBILE'], // Hyderabad landline
    ['0891 255 1234', 'NOT_MOBILE'], // Visakhapatnam landline
    ['+91 98480 1234a', 'UNSUPPORTED_CHARACTERS'],
    ['\u00A0+91 98480 12345', 'PROHIBITED_WHITESPACE_OR_CONTROL'],
    ['+91\u00A098480 12345', 'PROHIBITED_WHITESPACE_OR_CONTROL'],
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

test('[T-PILOT-04] generateInvoicePdfBytes outputs valid %PDF-, exact paise math, draft banner, and rejects bad items', async () => {
  const totals = computeInvoiceTotalsPaise({
    lineItems: [
      { description: 'Banquet Service Crew (6h)', quantity: 3, unitPricePaise: 75000 },
      { description: 'Floor Supervisor', quantity: 1, unitPricePaise: 120005 },
    ],
    gstRateBps: 1800,
    isInterState: false,
    caApproved: false,
  });
  // 3 * 75000 + 120005 = 345005 paise; 18% = 62100.9 -> half-up 62101 paise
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
      { description: 'Banquet Service Crew (6h)', quantity: 3, unitPricePaise: 75000 },
      { description: 'Floor Supervisor', quantity: 1, unitPricePaise: 120005 },
    ],
  });

  assert.ok(draftPdf instanceof Uint8Array);
  assert.ok(draftPdf.byteLength > 500);
  assert.equal(Buffer.from(draftPdf.slice(0, 5)).toString('ascii'), '%PDF-');

  const extracted = extractPdfStrings(draftPdf);
  assert.ok(
    extracted.includes('DRAFT') && extracted.includes('PENDING CA TAX SIGN-OFF'),
    `Draft banner missing from PDF content (expected "${DRAFT_TAX_BANNER}")`
  );

  // Reject negative, float, and zero/invalid quantities
  await assert.rejects(() =>
    generateInvoicePdfBytes({
      invoiceNumber: 'INV-BAD-1',
      issuedAtDate: '2026-12-26',
      supplierName: 'S',
      customerName: 'C',
      lineItems: [{ description: 'Bad', quantity: 1, unitPricePaise: -100 }],
    })
  );
  await assert.rejects(() =>
    generateInvoicePdfBytes({
      invoiceNumber: 'INV-BAD-2',
      issuedAtDate: '2026-12-26',
      supplierName: 'S',
      customerName: 'C',
      lineItems: [{ description: 'Bad', quantity: 1, unitPricePaise: 100.5 }],
    })
  );
  await assert.rejects(() =>
    generateInvoicePdfBytes({
      invoiceNumber: 'INV-BAD-3',
      issuedAtDate: '2026-12-26',
      supplierName: 'S',
      customerName: 'C',
      lineItems: [{ description: 'Bad', quantity: 1.5, unitPricePaise: 100 }],
    })
  );
});

test('[T-PILOT-05] Frontend src/ never imports server-only pilot modules (@cantoo/pdf-lib, pino, libphonenumber-js)', () => {
  const srcDir = path.resolve(process.cwd(), 'src');
  const forbidden = /(@cantoo\/pdf-lib|pino-http|from ['"]pino['"]|libphonenumber-js|server\/logger|server\/phoneValidation|server\/invoicePdf)/;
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
