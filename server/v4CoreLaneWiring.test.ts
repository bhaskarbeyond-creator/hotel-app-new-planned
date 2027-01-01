/**
 * [V4-WIRE-CORE-T15] Contract tests for the Backend Core API lane wiring.
 *
 * Proves, rather than asserts by faith:
 *   R1 — the three newly wired security libraries are actually *called* from `server/index.ts`
 *        (no unused imports, no dead re-exports);
 *   R2 — the inbound payload digest refactor is byte-identical to the inline expression it replaced,
 *        so webhook replay/dedupe keys cannot drift;
 *   R3 — the 405 rate-bucket enrichment is log-only: the HTTP response keeps exactly its previous keys;
 *   R4 — a rejected signed webhook keeps its status/body while the secret-posture hint is computed;
 *   R5 — the two new guard CLIs are reachable from `package.json` and exit 0 on the real tree;
 *   R6 — the wiring classifier reports the intended class for each of the seven promoted modules.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { computePayloadSha256 } from './v4InboundEventDeduper';
import { classifyRouteBucket, normalizeRouteForRateLimit } from './v4SlidingWindowRateLimiter';
import { DEFAULT_WEBHOOK_MAX_SKEW_SEC, isNonPlaceholderWebhookSecret } from './v4WebhookCryptoGuard';
import { classifyV4Modules } from './wiringStatusClassifier';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_SRC = fs.readFileSync(path.join(ROOT, 'server', 'index.ts'), 'utf8');

interface Probe {
  status: number;
  allow: string | null;
  headers: http.IncomingHttpHeaders;
  body: string;
  json: Record<string, unknown>;
}

function request(port: number, method: string, urlPath: string, body?: string, headers?: Record<string, string>): Promise<Probe> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: urlPath,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed: Record<string, unknown> = {};
          try {
            parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
          } catch {
            parsed = {};
          }
          resolve({
            status: res.statusCode ?? 0,
            allow: typeof res.headers.allow === 'string' ? res.headers.allow : null,
            headers: res.headers,
            body: raw,
            json: parsed,
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** The `import { ... } from './module'` statement for a module, or null when absent. */
function importStatementFor(moduleBasename: string): string | null {
  const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'\\./${moduleBasename}'`);
  const found = INDEX_SRC.match(re);
  return found ? found[0] : null;
}

function importedSymbols(statement: string): string[] {
  const inside = statement.slice(statement.indexOf('{') + 1, statement.lastIndexOf('}'));
  return inside
    .split(',')
    .map((part) => part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()!.trim())
    .filter((part) => part.length > 0);
}

test('[V4-CORE-T15-R1] every newly wired library is imported AND called inside server/index.ts', () => {
  const expectations: ReadonlyArray<{ module: string; symbols: string[] }> = [
    { module: 'v4InboundEventDeduper', symbols: ['computePayloadSha256'] },
    { module: 'v4SlidingWindowRateLimiter', symbols: ['classifyRouteBucket', 'normalizeRouteForRateLimit'] },
    { module: 'v4WebhookCryptoGuard', symbols: ['DEFAULT_WEBHOOK_MAX_SKEW_SEC', 'isNonPlaceholderWebhookSecret'] },
  ];

  for (const { module, symbols } of expectations) {
    const statement = importStatementFor(module);
    assert.ok(statement !== null, `server/index.ts must import ./${module}`);
    const declared = importedSymbols(statement!);
    // The file body is the import statement removed, so a use count can never be the declaration itself.
    const body = INDEX_SRC.split(statement!).join('');
    for (const symbol of symbols) {
      assert.ok(declared.includes(symbol), `${module}: '${symbol}' is not imported by server/index.ts`);
      const uses = body.match(new RegExp(`\\b${symbol}\\b`, 'g')) ?? [];
      assert.ok(
        uses.length >= 1,
        `${module}.${symbol} is imported but never referenced in server/index.ts (unused import or dead re-export)`
      );
      // Functions must be *called*; a bare identifier could still be a dead re-export.
      if (symbol.startsWith('is') || symbol.startsWith('compute') || symbol.startsWith('classify') || symbol.startsWith('normalize')) {
        const calls = body.match(new RegExp(`\\b${symbol}\\s*\\(`, 'g')) ?? [];
        assert.ok(calls.length >= 1, `${module}.${symbol} is referenced but never called`);
      }
    }
  }

  // The digest must be used where webhook identity is derived, not merely somewhere in the file.
  assert.match(INDEX_SRC, /wa:raw:\$\{computePayloadSha256\(rawBuf\)\}/, 'the WhatsApp raw-event dedupe key must use the shared digest');
  assert.match(INDEX_SRC, /fp_\$\{computePayloadSha256\(rawBuf\)\}/, 'the fingerprint key must use the shared digest');
  assert.match(INDEX_SRC, /seedKey: `\$\{requestPath\}:\$\{payloadDigest\}`/, 'the retry hint must be seeded by the shared digest');
  assert.equal(
    (INDEX_SRC.match(/createHash\('sha256'\)\.update\(rawBuf\)/g) ?? []).length,
    0,
    'no inline raw-body sha256 may survive next to the shared helper (two sources of truth for one key)'
  );
});

test('[V4-CORE-T15-R2] the shared payload digest is byte-identical to the inline expression it replaced', () => {
  const payloads = ['', 'a', 'unicode: \u00e9\u015f \u2019 \u0926', JSON.stringify({ entry: 'payload', n: [1, 2, 3] }), 'x'.repeat(1024)];
  for (const text of payloads) {
    const buf = Buffer.from(text, 'utf8');
    assert.equal(
      computePayloadSha256(buf),
      crypto.createHash('sha256').update(buf).digest('hex'),
      'Buffer digest must match the previous inline computation'
    );
    assert.equal(
      computePayloadSha256(text),
      crypto.createHash('sha256').update(text, 'utf8').digest('hex'),
      'string digest must match the previous inline computation'
    );
  }
  // Replay/dedupe key stability is the point: a changed digest would silently reset every provider key.
  assert.equal(
    computePayloadSha256(Buffer.from('{"entry":"wa","id":"wamid.HzY1"}', 'utf8')),
    computePayloadSha256('{"entry":"wa","id":"wamid.HzY1"}'),
    'a Buffer and its utf8 string form must produce the same dedupe key'
  );
  assert.throws(
    () => computePayloadSha256(42 as unknown as string),
    (err: unknown) => (err as { code?: string }).code === 'INVALID_PAYLOAD',
    'non-payload input must fail closed with INVALID_PAYLOAD'
  );
});

test('[V4-CORE-T15-R3] rate-bucket enrichment is log-only and never leaks into the HTTP response', async (t) => {
  const server = createAtithiOpsServer({
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;

  const AuditFieldNames = [
    'abuseTier',
    'abuseWindowSec',
    'abuseMaxRequests',
    'rateBucket',
    'rateLimitKey',
    'clientNetPrefix',
    'allowedMethods',
    'attemptedMethod',
    'secretPosture',
    'skewPolicySec',
    'payloadDigest16',
    'retryDelayMs',
    'retryWindowMs',
    'sloBudgetMs',
  ];

  const wrong = await request(port, 'DELETE', '/api/qr/verify');
  assert.equal(wrong.status, 405, 'DELETE on a POST-only family must be a 405');
  assert.equal(wrong.allow, 'POST', 'the Allow header must stay accurate');
  assert.deepEqual(Object.keys(wrong.json).sort(), ['allow', 'error', 'path'], 'the 405 body must keep exactly its previous keys');
  for (const field of AuditFieldNames) {
    assert.equal(wrong.body.includes(field), false, `audit field ${field} leaked into the response body`);
    assert.equal(Object.keys(wrong.headers).includes(field.toLowerCase()), false, `audit field ${field} leaked into a response header`);
  }

  // The values that do reach the log line must be the limiter's own vocabulary, and privacy-safe.
  assert.equal(classifyRouteBucket('/api/qr/verify', 'DELETE'), 'WRITE');
  assert.equal(classifyRouteBucket('/api/v1/auth/mfa/verify', 'POST'), 'MFA');
  assert.equal(classifyRouteBucket('/api/v1/auth/login', 'POST'), 'AUTH');
  assert.equal(normalizeRouteForRateLimit('/api/v1/bookings/550e8400-e29b-41d4-a716-446655440000?token=secret'), encodeURIComponent('/api/v1/bookings/:id'.toLowerCase()), 'ids are canonicalised and the query string never reaches the log');
  assert.equal(normalizeRouteForRateLimit('/api/qr/verify').includes('secret'), false, 'no request data survives normalisation');
});

test('[V4-CORE-T15-R4] a rejected signed webhook keeps its status and body while the hint is computed', async (t) => {
  const server = createAtithiOpsServer({
    productSessionSecret: crypto.randomBytes(32).toString('hex'),
    qrSigningSecret: crypto.randomBytes(32).toString('hex'),
    razorpayPaymentsWebhookSecret: 'rp-payments-secret-0123456789abcdef',
    whatsappAppSecret: 'meta-app-secret-0123456789abcdef',
    logLevel: 'silent',
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;

  const razorpay = await request(port, 'POST', '/api/integrations/razorpay/payments/webhook', '{"event":"payment.captured"}', {
    'x-razorpay-signature': 'deadbeef',
  });
  assert.equal(razorpay.status, 401, 'a bad Razorpay signature stays a 401');
  assert.equal(razorpay.json.error, 'INVALID_WEBHOOK_SIGNATURE');
  assert.equal(JSON.stringify(razorpay.json).includes('secretPosture'), false, 'secret posture is an operator field, not a client response field');
  assert.equal(razorpay.allow, null, 'no Allow header on a 401');

  const whatsapp = await request(port, 'POST', '/api/integrations/whatsapp/webhook', '{"entry":[]}', {
    'x-hub-signature-256': 'sha256=deadbeef',
  });
  assert.equal(whatsapp.status, 401, 'a bad Meta signature stays a 401');
  assert.equal(whatsapp.json.error, 'INVALID_WEBHOOK_SIGNATURE');

  // The constants the wiring reports must be the library's real policy values.
  assert.equal(DEFAULT_WEBHOOK_MAX_SKEW_SEC, 300, 'the audited webhook skew window must stay 300s');
  assert.equal(isNonPlaceholderWebhookSecret('rp-payments-secret-0123456789abcdef'), true, 'a real secret must read as non-placeholder');
  assert.equal(isNonPlaceholderWebhookSecret(''), false, 'an unset secret must not read as configured');
  assert.equal(isNonPlaceholderWebhookSecret('changeme'), false, 'a placeholder secret must be flagged');
});

test('[V4-CORE-T15-R5] both guard CLIs are wired through package.json and exit 0 on the real tree', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  const entries: ReadonlyArray<readonly [string, string]> = [
    ['verify:v4-money-payout-contracts', 'scripts/verify-v4-money-payout-contracts.ts'],
    ['verify:v4-sql-template-safety', 'scripts/verify-v4-sql-template-safety.ts'],
  ];
  for (const [scriptKey, scriptPath] of entries) {
    assert.ok(pkg.scripts[scriptKey], `package.json must define the ${scriptKey} script`);
    assert.equal(pkg.scripts[scriptKey].includes(scriptPath), true, `${scriptKey} must run ${scriptPath}`);
    assert.equal(fs.existsSync(path.join(ROOT, scriptPath)), true, `${scriptPath} must exist`);
    const source = fs.readFileSync(path.join(ROOT, scriptPath), 'utf8');
    const importRe = /import\s*\{([^}]*)\}\s*from\s*'\.\.\/server\/(v4[A-Za-z0-9_]+)'/g;
    const statements = [...source.matchAll(importRe)];
    assert.ok(statements.length >= 1, `${scriptPath} must import at least one v4 guard module`);
    for (const statement of statements) {
      const symbols = statement[1]
        .split(',')
        .map((part) => part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()!.trim())
        .filter((name) => name.length > 0);
      const body = source.split(statement[0]).join('');
      for (const symbol of symbols) {
        assert.ok(
          new RegExp(`\\b${symbol}\\b`).test(body),
          `${scriptPath}: ${statement[2]}.${symbol} is imported but never used`
        );
      }
    }
    const run = spawnSync(process.execPath, ['--import', 'tsx', scriptPath], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 600_000,
    });
    assert.equal(run.status, 0, `${scriptPath} exited ${String(run.status)}: ${(run.stdout || run.stderr).slice(-400)}`);
    assert.match(run.stdout, /GUARD: \d+\/\d+ checks passed/, `${scriptPath} must print its own tally`);
    assert.equal(run.stdout.includes('FAIL '), false, `${scriptPath} reported a failing check`);
  }
});

test('[V4-CORE-T15-R6] the classifier reports the intended class for all seven promoted modules', () => {
  const entries = classifyV4Modules(ROOT);
  const byModule = new Map(entries.map((entry) => [entry.module.replace(/^server\//, '').replace(/\.ts$/, ''), entry.class]));

  const wired = ['v4InboundEventDeduper', 'v4SlidingWindowRateLimiter', 'v4WebhookCryptoGuard'];
  const cli = [
    'v4MoneyContractGuard',
    'v4BankUpiValidationGuard',
    'v4GstInvoiceNumberingGuard',
    'v4SqlTemplateSafetyCheck',
  ];
  for (const module of wired) {
    assert.equal(byModule.get(module), 'WIRED_CORE_ROUTER', `${module} must be reachable from server/index.ts`);
  }
  for (const module of cli) {
    assert.equal(byModule.get(module), 'GUARD_CLI', `${module} must be referenced by a runnable guard`);
  }
  assert.equal(entries.length, byModule.size, 'the classifier must return each module once');
});
