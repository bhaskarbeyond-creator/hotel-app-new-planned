import { readFileSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXTERNAL_ADAPTER_KEYS,
  EXTERNAL_ADAPTER_SPECS,
  createExternalAdapterRegistry,
  isExternalAdapterConfigured,
  type ExternalAdapterKey,
} from './v4ExternalAdapters';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W9-01] Every external/legal-gated adapter fails closed with 503 PROVIDER_NOT_CONFIGURED when env keys are absent', async () => {
  assert.equal(EXTERNAL_ADAPTER_KEYS.length, 9);

  const emptyEnv: Record<string, string | undefined> = {};
  const registry = createExternalAdapterRegistry(emptyEnv);

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const key = reqUrl.searchParams.get('key') as ExternalAdapterKey;
    await registry.handleHttpRequest(req, res, key, {
      aadhaar: '2345 6789 0123',
      pan: 'ABCDE1234F',
      otp: '918273',
      bankToken: 'btok_live_supersecret',
      secret: 'should_never_echo',
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  try {
    for (const key of EXTERNAL_ADAPTER_KEYS) {
      assert.equal(isExternalAdapterConfigured(key, emptyEnv), false);
      assert.equal(registry.isConfigured(key), false);

      const res = await fetch(`http://127.0.0.1:${port}/adapter?key=${encodeURIComponent(key)}`);
      assert.equal(res.status, 503, `Adapter ${key} must return 503 when unconfigured`);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

      const rawText = await res.text();
      const body = JSON.parse(rawText) as {
        ok: boolean;
        error: string;
        provider: string;
        adapterKey: string;
        live: boolean;
        requiresEnv: string[];
      };

      assert.equal(body.ok, false);
      assert.equal(body.error, 'PROVIDER_NOT_CONFIGURED');
      assert.equal(body.provider, EXTERNAL_ADAPTER_SPECS[key].provider);
      assert.equal(body.adapterKey, key);
      assert.equal(body.live, false);
      assert.deepEqual(body.requiresEnv, EXTERNAL_ADAPTER_SPECS[key].requiresEnv);

      // Zero raw PII or secret leakage
      assert.equal(rawText.includes('2345 6789 0123'), false);
      assert.equal(rawText.includes('ABCDE1234F'), false);
      assert.equal(rawText.includes('918273'), false);
      assert.equal(rawText.includes('btok_live_supersecret'), false);
      assert.equal(rawText.includes('should_never_echo'), false);
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('[PACK-W9-02] isExternalAdapterConfigured rejects blank/whitespace/placeholder values and never leaks env secrets or raw PII', async () => {
  const placeholderVariants = [
    '',
    '   ',
    'changeme',
    'CHANGE_ME',
    'placeholder',
    'YOUR_KEY_HERE',
    '<RAZORPAYX_KEY_SECRET>',
    '${SMTP_PASS}',
    '{{WHATSAPP_ACCESS_TOKEN}}',
    'dummy_secret_value',
    'mock_api_key',
    'TODO',
    'xxx',
  ];

  for (const key of EXTERNAL_ADAPTER_KEYS) {
    const spec = EXTERNAL_ADAPTER_SPECS[key];
    for (const placeholder of placeholderVariants) {
      const env: Record<string, string> = {};
      for (const envName of spec.requiresEnv) {
        env[envName] = placeholder;
      }
      assert.equal(
        isExternalAdapterConfigured(key, env),
        false,
        `Adapter ${key} must treat placeholder "${placeholder}" as unconfigured`
      );

      const reg = createExternalAdapterRegistry(env);
      const result = await reg.invoke(key, {
        aadhaarNumber: '4567 8912 3456',
        panNumber: 'PQRSX9876Z',
        otpCode: '654321',
        bankToken: 'bank_tok_999',
      });
      assert.equal(result.status, 503);
      assert.equal(result.body.error, 'PROVIDER_NOT_CONFIGURED');
      const serialized = JSON.stringify(result.body);
      if (placeholder.trim().length > 0) {
        assert.equal(
          serialized.includes(placeholder.trim()),
          false,
          `503 payload must never echo placeholder/secret env value "${placeholder}"`
        );
      }
    }
  }

  // Even when real env keys ARE provided, response redaction strips secrets & raw PII fields
  const configuredEnv: Record<string, string> = {};
  for (const envName of EXTERNAL_ADAPTER_SPECS.AADHAAR_EKYC.requiresEnv) {
    configuredEnv[envName] = `live_val_${envName.toLowerCase()}_9f8e7d`;
  }
  assert.equal(isExternalAdapterConfigured('AADHAAR_EKYC', configuredEnv), true);

  const liveRegistry = createExternalAdapterRegistry(configuredEnv);
  // Without a live transport callback, even configured env refuses mock 200 and fails closed at 503
  const noExecutorResult = await liveRegistry.invoke('AADHAAR_EKYC');
  assert.equal(noExecutorResult.status, 503);
  assert.equal(noExecutorResult.body.error, 'PROVIDER_NOT_CONFIGURED');

  // With a live transport callback, secrets and raw Aadhaar/PAN/OTP/bank tokens are stripped from response
  const scrubbedResult = await liveRegistry.invoke('AADHAAR_EKYC', {}, async () => ({
    status: 200,
    body: {
      ok: true,
      verificationStatus: 'MATCHED',
      aadhaar: '2345 6789 0123',
      pan: 'ABCDE1234F',
      otp: '482910',
      bankToken: 'btok_raw_123',
      debugEcho: `used ${configuredEnv.EKYC_PROVIDER_SECRET} for 2345-6789-0123 ABCDE1234F`,
    },
  }));
  assert.equal(scrubbedResult.status, 200);
  const scrubbedJson = JSON.stringify(scrubbedResult.body);
  assert.equal('aadhaar' in scrubbedResult.body, false);
  assert.equal('pan' in scrubbedResult.body, false);
  assert.equal('otp' in scrubbedResult.body, false);
  assert.equal('bankToken' in scrubbedResult.body, false);
  assert.equal(scrubbedJson.includes(configuredEnv.EKYC_PROVIDER_SECRET), false);
  assert.equal(scrubbedJson.includes('2345-6789-0123'), false);
  assert.equal(scrubbedJson.includes('ABCDE1234F'), false);
});

test('[PACK-W9-03] server/v4ExternalAdapters.ts contains ZERO SYSTEM role references and ZERO Vizag Pilot copy', () => {
  const srcPath = path.join(WORKSPACE_ROOT, 'server', 'v4ExternalAdapters.ts');
  const src = readFileSync(srcPath, 'utf8');

  const systemMatches = src.match(/\bSYSTEM\b/g) ?? [];
  assert.equal(systemMatches.length, 0);

  assert.equal(/vizag\s+pilot/i.test(src), false);
});
