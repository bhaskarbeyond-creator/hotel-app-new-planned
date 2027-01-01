import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  PAN_INDIA_CITY_LIST,
  PUBLIC_CATALOG_SLUGS,
  WORKER_ZERO_FEE_GUARANTEE,
  handlePendingPublicRequest,
} from './v4PendingPublicApi';

async function withPublicServer(fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = http.createServer((req, res) => {
    const handled = handlePendingPublicRequest(req, res);
    if (!handled) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'UNHANDLED_BY_PUBLIC_CATALOG' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

test('[PP-01] GET /api/v1/public/catalog returns all 9 destinations, Pan-India cities, ₹0 worker pledge, and security headers', async () => {
  await withPublicServer(async (base) => {
    const res = await fetch(`${base}/api/v1/public/catalog`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(res.headers.get('cache-control') ?? '', /^public,\s*max-age=300/);

    const json = (await res.json()) as {
      ok: boolean;
      data: {
        totalDestinations: number;
        panIndiaCoverage: boolean;
        singleCityLocked: boolean;
        workerFeeGuarantee: { amountInr: number; amountPaise: string; permanentGuarantee: boolean };
        panIndiaCities: Array<{ code: string; corridor: string }>;
        slugs: string[];
        destinations: Array<{ slug: string }>;
      };
    };

    assert.equal(json.ok, true);
    assert.equal(json.data.totalDestinations, 9);
    assert.deepEqual(json.data.slugs, [...PUBLIC_CATALOG_SLUGS]);
    assert.equal(json.data.destinations.length, 9);
    assert.equal(json.data.panIndiaCoverage, true);
    assert.equal(json.data.singleCityLocked, false);
    assert.equal(json.data.workerFeeGuarantee.amountInr, 0);
    assert.equal(json.data.workerFeeGuarantee.amountPaise, '0');
    assert.equal(json.data.workerFeeGuarantee.permanentGuarantee, true);
    assert.equal(json.data.panIndiaCities.length, PAN_INDIA_CITY_LIST.length);
  });
});

test('[PP-02] All 9 allowlisted /api/v1/public/catalog/:slug routes return 200 OK with security headers', async () => {
  await withPublicServer(async (base) => {
    for (const slug of PUBLIC_CATALOG_SLUGS) {
      const res = await fetch(`${base}/api/v1/public/catalog/${slug}`);
      assert.equal(res.status, 200, `Expected 200 for slug=${slug}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.match(res.headers.get('cache-control') ?? '', /^public,\s*max-age=/);

      const body = (await res.json()) as {
        ok: boolean;
        data: {
          slug: string;
          title: string;
          highlights: string[];
          workerFeeGuarantee: { amountInr: number; amountPaise: string };
        };
      };
      assert.equal(body.ok, true);
      assert.equal(body.data.slug, slug);
      assert.ok(body.data.title.length > 5);
      assert.ok(body.data.highlights.length >= 3);
      assert.equal(body.data.workerFeeGuarantee.amountInr, 0);
      assert.equal(body.data.workerFeeGuarantee.amountPaise, '0');
    }
  });
});

test('[PP-03] Unknown slugs, prototype keys, traversal segments, and malformed encodings fail closed with 404', async () => {
  await withPublicServer(async (base) => {
    const badPaths = [
      '/api/v1/public/catalog/unknown.slug',
      '/api/v1/public/catalog/__proto__',
      '/api/v1/public/catalog/constructor',
      '/api/v1/public/catalog/toString',
      '/api/v1/public/catalog/%2e%2e%2fsecret',
      '/api/v1/public/catalog/public.overview.home/extra',
      '/api/v1/public/catalog/%ZZinvalid',
      '/api/v1/public/catalog/public.overview.home%00',
    ];

    for (const p of badPaths) {
      const res = await fetch(`${base}${p}`);
      assert.equal(res.status, 404, `Expected 404 for ${p}`);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const json = (await res.json()) as { ok: boolean; code: string };
      assert.equal(json.ok, false);
      assert.equal(json.code, 'CATALOG_SLUG_NOT_FOUND');
    }
  });
});

test('[PP-04] Non-GET methods fail closed with 405 METHOD_NOT_ALLOWED and Allow: GET', async () => {
  await withPublicServer(async (base) => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      for (const path of ['/api/v1/public/catalog', '/api/v1/public/catalog/public.overview.home']) {
        const res = await fetch(`${base}${path}`, { method });
        assert.equal(res.status, 405, `Expected 405 for ${method} ${path}`);
        assert.equal(res.headers.get('allow'), 'GET');
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const json = (await res.json()) as { ok: boolean; code: string };
        assert.equal(json.ok, false);
        assert.equal(json.code, 'METHOD_NOT_ALLOWED');
      }
    }
  });
});

test('[PP-05] Pan-India coverage spans NORTH, WEST, SOUTH, EAST, and MULTI_REGION with zero single-city lock', async () => {
  await withPublicServer(async (base) => {
    const res = await fetch(`${base}/api/v1/public/catalog/public.overview.cities`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      ok: boolean;
      data: {
        panIndiaCoverage: boolean;
        singleCityLocked: boolean;
        metadata: {
          cities: Array<{ code: string; corridor: string; stateCode: string }>;
          corridors: string[];
        };
      };
    };

    assert.equal(json.data.panIndiaCoverage, true);
    assert.equal(json.data.singleCityLocked, false);
    const corridors = new Set(json.data.metadata.cities.map((c) => c.corridor));
    for (const expectedCorridor of ['NORTH', 'WEST', 'SOUTH', 'EAST', 'MULTI_REGION']) {
      assert.ok(corridors.has(expectedCorridor), `Missing corridor ${expectedCorridor}`);
    }
    const cityCodes = new Set(json.data.metadata.cities.map((c) => c.code));
    for (const majorCity of ['DELHI_NCR', 'MUMBAI', 'BENGALURU', 'HYDERABAD', 'KOLKATA', 'VISAKHAPATNAM']) {
      assert.ok(cityCodes.has(majorCity), `Missing Pan-India city ${majorCity}`);
    }
  });
});

test('[PP-06] Pricing and zero-fee endpoints enforce ₹0 worker fee and exact stringified integer paise', async () => {
  await withPublicServer(async (base) => {
    const pricingRes = await fetch(`${base}/api/v1/public/catalog/public.pricing.overview`);
    assert.equal(pricingRes.status, 200);
    const pricingJson = (await pricingRes.json()) as {
      ok: boolean;
      data: {
        workerFeeGuarantee: typeof WORKER_ZERO_FEE_GUARANTEE;
        metadata: {
          currency: string;
          gstSacCode: string;
          workerFeePaise: string;
          payPerEventExGstPaise: string;
          tiers: Array<{
            code: string;
            annualPriceExGstPaise: string;
            setupFeeExGstPaise: string;
            overagePerEventPaise: string;
          }>;
        };
      };
    };

    assert.equal(pricingJson.data.workerFeeGuarantee.amountInr, 0);
    assert.equal(pricingJson.data.workerFeeGuarantee.amountPaise, '0');
    assert.equal(pricingJson.data.metadata.workerFeePaise, '0');
    assert.equal(pricingJson.data.metadata.currency, 'INR');
    assert.equal(pricingJson.data.metadata.gstSacCode, '998519');
    assert.equal(pricingJson.data.metadata.tiers.length, 3);
    for (const tier of pricingJson.data.metadata.tiers) {
      assert.match(tier.annualPriceExGstPaise, /^\d+$/);
      assert.match(tier.setupFeeExGstPaise, /^\d+$/);
      assert.match(tier.overagePerEventPaise, /^\d+$/);
    }

    const zeroFeeRes = await fetch(`${base}/api/v1/public/catalog/public.overview.zero-fee`);
    assert.equal(zeroFeeRes.status, 200);
    const zeroFeeJson = (await zeroFeeRes.json()) as {
      data: { metadata: { workerFeeInr: number; workerFeePaise: string; workerWalletDisabled: boolean } };
    };
    assert.equal(zeroFeeJson.data.metadata.workerFeeInr, 0);
    assert.equal(zeroFeeJson.data.metadata.workerFeePaise, '0');
    assert.equal(zeroFeeJson.data.metadata.workerWalletDisabled, true);
  });
});

test('[PP-07] Zero PII or secrets leak anywhere in catalog index or destination responses', async () => {
  await withPublicServer(async (base) => {
    const payloads: string[] = [];
    payloads.push(await (await fetch(`${base}/api/v1/public/catalog`)).text());
    for (const slug of PUBLIC_CATALOG_SLUGS) {
      payloads.push(await (await fetch(`${base}/api/v1/public/catalog/${slug}`)).text());
    }

    const secretOrPiiPatterns = [
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, // email
      /(?:\+91|91)?[6-9]\d{9}\b/, // Indian 10-digit mobile
      /\b[A-Z]{5}\d{4}[A-Z]\b/, // PAN
      /\b\d{12}\b/, // Aadhaar 12-digit
      /\b(?:sk_live_|rzp_live_|ghp_|postgres:\/\/)/i,
    ];

    for (const text of payloads) {
      for (const rx of secretOrPiiPatterns) {
        assert.equal(rx.test(text), false, `Forbidden PII/secret pattern ${rx} matched public catalog output`);
      }
    }
  });
});

test('[PP-08] Non-catalog paths return false cleanly without mutating response', async () => {
  await withPublicServer(async (base) => {
    const res = await fetch(`${base}/api/v1/pending/buyer/today-shifts`);
    assert.equal(res.status, 404);
    const json = (await res.json()) as { code: string };
    assert.equal(json.code, 'UNHANDLED_BY_PUBLIC_CATALOG');
  });
});

test('[PP-09] [REGRESSION] Malformed request URL fails closed with 400 instead of throwing', () => {
  // A malformed absolute URL makes `new URL()` throw; the handler must catch it
  // and respond 400 BAD_REQUEST rather than propagating an unhandled exception
  // from an unauthenticated public endpoint.
  const captured: { status?: number; body?: string; headers?: Record<string, string> } = {};
  const mockRes = {
    headersSent: false,
    writeHead(status: number, headers: Record<string, string>) {
      captured.status = status;
      captured.headers = headers;
    },
    end(body?: string) {
      captured.body = body ?? '';
    },
  } as unknown as import('node:http').ServerResponse;

  const handled = handlePendingPublicRequest(
    { url: 'http://[::1' } as unknown as import('node:http').IncomingMessage,
    mockRes
  );

  assert.equal(handled, true);
  assert.equal(captured.status, 400);
  const json = JSON.parse(captured.body ?? '{}') as { ok: boolean; code: string };
  assert.equal(json.ok, false);
  assert.equal(json.code, 'BAD_REQUEST');
  assert.equal(captured.headers?.['X-Content-Type-Options'], 'nosniff');
  assert.equal(captured.headers?.['Cache-Control'], 'no-store');
});
