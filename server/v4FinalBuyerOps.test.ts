/**
 * AtithiOps V15.05 — Wave V4-09C/D Batch 1: Final Buyer Ops Offline Unit Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { QueryablePool } from './db';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type ProductRole,
} from './productApi';
import {
  clearV4BuyerRestrictedDbRoleCacheForPool,
  handleV4FinalBuyerOpsRequest,
  type V4FinalBuyerOpsApiContext,
} from './v4FinalBuyerOpsApi';

const TEST_PRODUCT_SECRET = 'v4-final-buyer-product-secret-0123456789abcdef';
const TENANT_A = 'e5000000-0000-4000-8000-0000000000a1';
const BUYER_A1 = 'e5000000-0000-4000-8000-000000000001';
const BUYER_UNSCOPED = 'e5000000-0000-4000-8000-000000000002';
const ADMIN_A1 = 'e5000000-0000-4000-8000-000000000003';
const AGENCY_A1 = 'e5000000-0000-4000-8000-000000000004';
const WORKER_A1 = 'e5000000-0000-4000-8000-000000000005';
const PROP_A1 = 'e6000000-0000-4000-8000-000000000001';
const PROP_FOREIGN = 'e6000000-0000-4000-8000-000000000099';

function createMockBuyerPool(options?: { rolsuper?: boolean; rolbypassrls?: boolean }) {
  const roleFlags = {
    rolsuper: options?.rolsuper ?? false,
    rolbypassrls: options?.rolbypassrls ?? false,
  };
  const users = new Map<string, { id: string; tenant_id: string; property_id: string | null; active: boolean }>([
    [BUYER_A1, { id: BUYER_A1, tenant_id: TENANT_A, property_id: PROP_A1, active: true }],
    [BUYER_UNSCOPED, { id: BUYER_UNSCOPED, tenant_id: TENANT_A, property_id: null, active: true }],
    [ADMIN_A1, { id: ADMIN_A1, tenant_id: TENANT_A, property_id: null, active: true }],
  ]);

  const accessEvents: Array<Record<string, unknown>> = [];
  const venueRules: Array<Record<string, unknown>> = [];
  const commercialTerms: Array<Record<string, unknown>> = [];
  let seq = 0;
  const nextIso = () => {
    seq += 1;
    return new Date(Date.UTC(2026, 5, 2, 9, 0, seq)).toISOString();
  };

  const runQuery = async (sql: string, params: unknown[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('BEGIN') || q.startsWith('COMMIT') || q.startsWith('ROLLBACK') || q.startsWith('SET LOCAL ROLE')) {
      return { rows: [], rowCount: 0 };
    }
    if (q.includes("set_config('app.tenant_id'")) {
      return { rows: [{ set_config: params[0] }], rowCount: 1 };
    }
    if (q.includes('SELECT rolsuper, rolbypassrls FROM pg_roles')) {
      return { rows: [{ rolsuper: roleFlags.rolsuper, rolbypassrls: roleFlags.rolbypassrls }], rowCount: 1 };
    }
    if (q.includes('SELECT property_id, active FROM atithi_product_v1.users')) {
      const u = users.get(String(params[1]));
      if (!u || u.tenant_id !== String(params[0])) return { rows: [], rowCount: 0 };
      return { rows: [{ property_id: u.property_id, active: u.active }], rowCount: 1 };
    }
    if (q.includes('AS access_events') && q.includes('AS commercial_terms')) {
      const tId = String(params[0]);
      const pId = params[1] ? String(params[1]) : null;
      return {
        rows: [
          {
            access_events: accessEvents.filter((r) => r.tenant_id === tId && (!pId || r.property_id === pId)).length,
            venue_rules: venueRules.filter((r) => r.tenant_id === tId && (!pId || r.property_id === pId)).length,
            commercial_terms: commercialTerms.filter((r) => r.tenant_id === tId && (!pId || r.property_id === pId)).length,
          },
        ],
        rowCount: 1,
      };
    }
    if (q.includes('SELECT zone_code, COUNT(*)::int AS raw_count')) {
      return { rows: [{ zone_code: 'LAWN_NORTH', raw_count: 3 }], rowCount: 1 };
    }
    if (q.startsWith('INSERT INTO atithi_product_v1.property_access_events')) {
      const rec = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]),
        property_id: String(params[1]),
        destination_id: String(params[2]),
        event_kind: String(params[3]),
        subject_ref: String(params[4]),
        zone_code: params[5] ? String(params[5]) : null,
        actor_user_id: String(params[6]),
        reason: String(params[7]),
        metadata_digest: String(params[8]),
        created_at: nextIso(),
      };
      accessEvents.push(rec);
      return { rows: [rec], rowCount: 1 };
    }
    if (q.startsWith('INSERT INTO atithi_product_v1.venue_rule_versions')) {
      const rec = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]),
        property_id: String(params[1]),
        destination_id: String(params[2]),
        rule_kind: String(params[3]),
        version_no: Number(params[4]),
        actor_user_id: String(params[5]),
        rule_key: String(params[6]),
        rule_summary: String(params[7]),
        payload_sha256: String(params[8]),
        created_at: nextIso(),
      };
      venueRules.push(rec);
      return { rows: [rec], rowCount: 1 };
    }
    if (q.startsWith('INSERT INTO atithi_product_v1.commercial_term_events')) {
      const rec = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]),
        property_id: String(params[1]),
        agency_id: params[2] ? String(params[2]) : null,
        booking_id: params[3] ? String(params[3]) : null,
        destination_id: String(params[4]),
        term_kind: String(params[5]),
        amount_paise: params[6] !== null && params[6] !== undefined ? Number(params[6]) : null,
        zero_worker_fee_locked: true,
        actor_user_id: String(params[7]),
        term_ref: String(params[8]),
        evidence_sha256: String(params[9]),
        reason: String(params[10]),
        created_at: nextIso(),
      };
      commercialTerms.push(rec);
      return { rows: [rec], rowCount: 1 };
    }
    if (q.includes('FROM atithi_product_v1.property_access_events e') || q.includes('FROM atithi_product_v1.venue_rule_versions r') || q.includes('FROM atithi_product_v1.commercial_term_events c')) {
      const tId = String(params[0]);
      const pId = params[1] ? String(params[1]) : null;
      const allowedDestIds = params[2] as string[];
      const limit = Number(params[params.length - 1]);
      const source = q.includes('property_access_events e')
        ? accessEvents
        : q.includes('venue_rule_versions r')
          ? venueRules
          : commercialTerms;
      let filtered = source.filter(
        (r) =>
          r.tenant_id === tId &&
          (!pId || r.property_id === pId) &&
          allowedDestIds.includes(String(r.destination_id))
      );
      if (q.includes('destination_id = $4')) {
        filtered = filtered.filter((r) => r.destination_id === String(params[3]));
      }
      filtered = [...filtered].sort((a, b) =>
        (String(b.created_at) + String(b.id)).localeCompare(String(a.created_at) + String(a.id))
      );
      const hasCursor = q.includes('< ($');
      if (hasCursor) {
        const cursorTs = String(params[params.length - 3]);
        const cursorId = String(params[params.length - 2]);
        filtered = filtered.filter(
          (r) => String(r.created_at) < cursorTs || (String(r.created_at) === cursorTs && String(r.id) < cursorId)
        );
      }
      return {
        rows: filtered.slice(0, limit).map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: Math.min(filtered.length, limit),
      };
    }

    throw new Error(`Unhandled mock buyer SQL: ${q}`);
  };

  const pool: QueryablePool = {
    async query(text: string, values?: unknown[]) {
      return runQuery(text, values) as never;
    },
    async connect() {
      return {
        async query(text: string, values?: unknown[]) {
          return runQuery(text, values);
        },
        release() {},
      } as never;
    },
    async end() {},
  };

  return { pool, accessEvents, venueRules, commercialTerms };
}

async function createBuyerHarness(pool: QueryablePool | null) {
  const nowMs = Date.UTC(2026, 5, 2, 10, 0, 0);
  const pw = await hashPassword('AtithiStrong#2026');
  const repository = createInMemoryProductRepository({
    seedUsers: [
      { id: BUYER_A1, tenantId: TENANT_A, email: 'buyer@atithi.test', role: 'BUYER', displayName: 'Buyer Scoped', propertyId: PROP_A1, passwordHash: pw },
      { id: BUYER_UNSCOPED, tenantId: TENANT_A, email: 'unscoped@atithi.test', role: 'BUYER', displayName: 'Buyer Unscoped', propertyId: null, passwordHash: pw },
      { id: ADMIN_A1, tenantId: TENANT_A, email: 'admin@atithi.test', role: 'ADMIN', displayName: 'Admin One', propertyId: null, passwordHash: pw },
      { id: AGENCY_A1, tenantId: TENANT_A, email: 'agency@atithi.test', role: 'AGENCY', displayName: 'Agency One', propertyId: null, passwordHash: pw },
      { id: WORKER_A1, tenantId: TENANT_A, email: 'worker@atithi.test', role: 'WORKER', displayName: 'Worker One', propertyId: null, passwordHash: pw },
    ],
  });
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository,
    nowMs: () => nowMs,
  });
  const apiCtx: V4FinalBuyerOpsApiContext = { pool, productApiCtx };

  const server = http.createServer((req, res) => {
    void handleV4FinalBuyerOpsRequest(req, res, apiCtx).then((handled) => {
      if (!handled && !res.writableEnded) {
        res.writeHead(404);
        res.end();
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function mintBearer(userId: string, role: ProductRole) {
    const jti = crypto.randomUUID();
    const iat = Math.floor(nowMs / 1000);
    const exp = iat + 3600;
    const token = signProductSessionToken(
      {
        sub: userId,
        tenantId: TENANT_A,
        role,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
        jti,
        iat,
        exp,
      },
      TEST_PRODUCT_SECRET
    );
    await repository.createSession({
      tenantId: TENANT_A,
      jti,
      userId,
      tokenHash: hashToken(token),
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(exp * 1000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowMs).toISOString(),
    });
    return token;
  }

  async function jsonReq(method: string, pathname: string, token?: string, body?: unknown) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json };
  }

  return {
    mintBearer,
    jsonReq,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('v4FinalBuyerOpsApi: 401 unauth, 403 AGENCY/WORKER, 503 DB_UNAVAILABLE & DB_ROLE_UNSAFE', async () => {
  const nullH = await createBuyerHarness(null);
  try {
    assert.equal((await nullH.jsonReq('GET', '/api/v1/final-ops/buyer/summary')).status, 401);

    const agencyTok = await nullH.mintBearer(AGENCY_A1, 'AGENCY');
    const workerTok = await nullH.mintBearer(WORKER_A1, 'WORKER');
    const buyerTok = await nullH.mintBearer(BUYER_A1, 'BUYER');

    assert.equal((await nullH.jsonReq('GET', '/api/v1/final-ops/buyer/summary', agencyTok)).status, 403);
    assert.equal((await nullH.jsonReq('GET', '/api/v1/final-ops/buyer/summary', workerTok)).status, 403);

    const dbDown = await nullH.jsonReq('GET', '/api/v1/final-ops/buyer/summary', buyerTok);
    assert.equal(dbDown.status, 503);
    assert.equal(dbDown.json.code, 'DB_UNAVAILABLE');
  } finally {
    await nullH.close();
  }

  const unsafeMock = createMockBuyerPool({ rolsuper: true });
  clearV4BuyerRestrictedDbRoleCacheForPool(unsafeMock.pool);
  const unsafeH = await createBuyerHarness(unsafeMock.pool);
  try {
    const buyerTok = await unsafeH.mintBearer(BUYER_A1, 'BUYER');
    const res = await unsafeH.jsonReq('GET', '/api/v1/final-ops/buyer/summary', buyerTok);
    assert.equal(res.status, 503);
    assert.equal(res.json.code, 'DB_ROLE_UNSAFE');
  } finally {
    await unsafeH.close();
  }
});

test('v4FinalBuyerOpsApi: strict own-property isolation, keyset 25/100, PII rejection & domain writes', async () => {
  const mock = createMockBuyerPool();
  clearV4BuyerRestrictedDbRoleCacheForPool(mock.pool);
  const h = await createBuyerHarness(mock.pool);

  try {
    const buyerTok = await h.mintBearer(BUYER_A1, 'BUYER');
    const unscopedTok = await h.mintBearer(BUYER_UNSCOPED, 'BUYER');
    const adminTok = await h.mintBearer(ADMIN_A1, 'ADMIN');

    // Foreign property access blocked for BUYER
    const foreignRead = await h.jsonReq(
      'GET',
      `/api/v1/final-ops/buyer/summary?propertyId=${PROP_FOREIGN}`,
      buyerTok
    );
    assert.equal(foreignRead.status, 403);
    assert.equal(foreignRead.json.code, 'FORBIDDEN_PROPERTY_SCOPE');

    // Unscoped BUYER blocked
    const unscopedRead = await h.jsonReq('GET', '/api/v1/final-ops/buyer/summary', unscopedTok);
    assert.equal(unscopedRead.status, 403);
    assert.equal(unscopedRead.json.code, 'FORBIDDEN_PROPERTY_SCOPE');

    // ADMIN can inspect requested property
    const adminForeign = await h.jsonReq(
      'GET',
      `/api/v1/final-ops/buyer/summary?propertyId=${PROP_FOREIGN}`,
      adminTok
    );
    assert.equal(adminForeign.status, 200);

    // Foreign write blocked for BUYER
    const foreignWrite = await h.jsonReq('POST', '/api/v1/final-ops/buyer/access-events', buyerTok, {
      destinationId: 'buyer.venues.assets',
      eventKind: 'BADGE_POLICY_SET',
      propertyId: PROP_FOREIGN,
      subjectRef: 'GATE_B2',
      reason: 'Require QR badge verification at service gate',
    });
    assert.equal(foreignWrite.status, 403);
    assert.equal(foreignWrite.json.code, 'FORBIDDEN_PROPERTY_SCOPE');

    // Exact GPS rejected in rule summary
    const gpsReject = await h.jsonReq('POST', '/api/v1/final-ops/buyer/venue-rules', buyerTok, {
      destinationId: 'buyer.venues.zones',
      ruleKind: 'GEOFENCE_ZONE_RULE',
      ruleKey: 'ZONE_BALLROOM',
      versionNo: 1,
      ruleSummary: 'Check-in gate at 17.385044, 78.486671',
    });
    assert.equal(gpsReject.status, 400);

    // Seed 28 home access events to test keyset default=25 & nextCursor
    for (let i = 1; i <= 28; i += 1) {
      const okWrite = await h.jsonReq('POST', '/api/v1/final-ops/buyer/access-events', buyerTok, {
        destinationId: 'buyer.home.shift-feed',
        eventKind: 'SHIFT_TIMELINE_NOTE',
        subjectRef: `SHIFT_${String(i).padStart(2, '0')}`,
        zoneCode: 'LAWN_NORTH',
        reason: `Steward crew arrival verified batch ${i}`,
      });
      assert.equal(okWrite.status, 201);
    }

    const p1 = await h.jsonReq('GET', '/api/v1/final-ops/buyer/home', buyerTok);
    assert.equal(p1.status, 200);
    assert.equal(p1.json.limit, 25);
    assert.equal((p1.json.items as unknown[]).length, 25);
    assert.ok(typeof p1.json.nextCursor === 'string');

    const p2 = await h.jsonReq(
      'GET',
      `/api/v1/final-ops/buyer/home?cursor=${encodeURIComponent(String(p1.json.nextCursor))}`,
      buyerTok
    );
    assert.equal(p2.status, 200);
    assert.equal((p2.json.items as unknown[]).length, 3);
    assert.equal(p2.json.nextCursor, null);

    // Venue rule & commercial term writes (zeroWorkerFeeLocked invariant)
    const ruleOk = await h.jsonReq('POST', '/api/v1/final-ops/buyer/venue-rules', buyerTok, {
      destinationId: 'buyer.compliance.muster-archive',
      ruleKind: 'MUSTER_ARCHIVE_SNAP',
      ruleKey: 'MUSTER_2026_06',
      versionNo: 1,
      ruleSummary: 'Sealed muster snapshot for Ballroom A banquet shift',
    });
    assert.equal(ruleOk.status, 201);

    const termOk = await h.jsonReq('POST', '/api/v1/final-ops/buyer/commercial-terms', buyerTok, {
      destinationId: 'buyer.bookings.templates',
      termKind: 'BOOKING_TEMPLATE_SAVED',
      termRef: 'TPL_WEDDING_120',
      amountPaise: 95000,
      reason: 'Save standard 15-steward wedding reception template',
    });
    assert.equal(termOk.status, 201);
    assert.equal((termOk.json.item as Record<string, unknown>).zeroWorkerFeeLocked, true);

    const summary = await h.jsonReq('GET', '/api/v1/final-ops/buyer/summary', buyerTok);
    assert.equal(summary.status, 200);
    const sObj = summary.json.summary as Record<string, unknown>;
    assert.equal(sObj.destinationCount, 34);
    assert.equal(sObj.propertyId, PROP_A1);
    assert.equal(sObj.zeroWorkerFeeLocked, true);
    assert.equal(sObj.rawWorkerPiiExposed, false);
    const zones = sObj.zoneBands as Array<{ zoneCode: string; band: string; suppressed: boolean }>;
    assert.equal(zones[0]?.band, '<5');
    assert.equal(zones[0]?.suppressed, true);
  } finally {
    await h.close();
  }
});
