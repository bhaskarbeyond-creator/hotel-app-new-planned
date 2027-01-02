/**
 * [V4-PENDING-PAGINATION] Guards the unified limit contract across the three pending routers.
 *
 * The divergence this file exists to prevent re-appearing (measured, not remembered):
 *
 *   BUYER  clamp to 100, `INVALID_LIMIT`
 *   AGENCY clamp to 100, `INVALID_LIMIT`
 *   WORKER reject  >100, `INVALID_PAGINATION`      <-- the outlier
 *
 * Three private copies of the same parser drifted because nothing forced them to agree. They now share
 * `server/v4PendingPagination.ts`, and the interesting risk is not the code today — it is a future edit that
 * re-inlines a local policy in one router. That is what these guards fail on.
 *
 * Two things are deliberately NOT unified, and test 06 pins that decision so nobody "helpfully" merges them:
 *   - cursor validation (each surface encodes a different payload: `{t,id}`, `{t,id,d,tn}`, `{ts,id}`);
 *   - the body-schema validator `validatePaginationParams` in server/v4WiredRequestSchemas.ts, which serves a
 *     JSON request body (strict, machine-authored, rejects above max) rather than a query string.
 *
 * Pure static analysis plus a direct unit exercise of the parser: no database, no server, no browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PENDING_DEFAULT_LIMIT,
  PENDING_MAX_LIMIT,
  PENDING_LIMIT_ERROR_MESSAGES,
  parsePendingLimit,
} from './v4PendingPagination';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/**
 * Strip comments before pattern-scanning a file.
 *
 * Without this the very comments that document the old divergence (`WORKER answered 400 INVALID_PAGINATION`)
 * make the divergence guards fire. A guard that cannot tell prose from code would have to be deleted the first
 * time someone explained why the code changed, which is precisely when it is needed most.
 */
const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** The three routers that must share one limit policy. */
const PENDING_ROUTERS = [
  'server/v4PendingBuyerApi.ts',
  'server/v4PendingAgencyApi.ts',
  'server/v4PendingWorkerApi.ts',
] as const;

test('01. the shared parser is the documented contract (unit, no I/O)', () => {
  // Ceiling and default are the values the API has always published (default 25, max 100).
  assert.equal(PENDING_DEFAULT_LIMIT, 25);
  assert.equal(PENDING_MAX_LIMIT, 100);

  // Absent / empty -> the default page size.
  assert.deepEqual(parsePendingLimit(null), { ok: true, limit: 25 });
  assert.deepEqual(parsePendingLimit(undefined), { ok: true, limit: 25 });
  assert.deepEqual(parsePendingLimit('   '), { ok: true, limit: 25 });

  // In-range values pass through untouched.
  assert.deepEqual(parsePendingLimit('1'), { ok: true, limit: 1 });
  assert.deepEqual(parsePendingLimit('100'), { ok: true, limit: 100 });

  // Above the ceiling is CLAMPED, never rejected, and never honoured.
  assert.deepEqual(parsePendingLimit('101'), { ok: true, limit: 100 });
  assert.deepEqual(parsePendingLimit('100000'), { ok: true, limit: 100 });
  // A digit-string too large to be a safe integer fails closed instead of silently becoming a full page —
  // matching server/keyset.ts, and with the truthful message (not "at least 1").
  assert.deepEqual(parsePendingLimit('99999999999999999999'), {
    ok: false,
    code: 'INVALID_LIMIT',
    error: PENDING_LIMIT_ERROR_MESSAGES.nonNumeric,
  });

  // Zero is not a page size.
  assert.deepEqual(parsePendingLimit('0'), {
    ok: false,
    code: 'INVALID_LIMIT',
    error: PENDING_LIMIT_ERROR_MESSAGES.belowMin,
  });

  // Only ASCII digits survive: signs, decimals, exponents, hex, and non-ASCII digit glyphs all fail closed.
  for (const bad of ['-5', '5.0', '2.5', '1e3', '+5', '0x5', 'abc', 'NaN', '٣', '５']) {
    const res = parsePendingLimit(bad);
    assert.equal(res.ok, false, `limit=${JSON.stringify(bad)} must be rejected, got ${JSON.stringify(res)}`);
    if (!res.ok) {
      assert.equal(res.code, 'INVALID_LIMIT', `limit=${JSON.stringify(bad)} code`);
    }
  }

  // The message vocabulary is exported, so tests assert against it instead of re-typing literals.
  assert.deepEqual(PENDING_LIMIT_ERROR_MESSAGES, {
    nonNumeric: 'limit must be a positive integer',
    belowMin: 'limit must be at least 1',
  });
});

test('02. all three pending routers delegate to the shared parser', () => {
  for (const router of PENDING_ROUTERS) {
    const src = read(router);
    assert.ok(
      /import\s*\{\s*parsePendingLimit\s*\}\s*from\s*'\.\/v4PendingPagination'/.test(src),
      `${router} must import parsePendingLimit from the shared module`
    );
    assert.ok(
      src.includes('parsePendingLimit('),
      `${router} must actually call parsePendingLimit, not just import it`
    );
  }
});

/**
 * The exact failure mode this prevents: a router keeps the import (so a grep for `parsePendingLimit` still
 * finds it) but re-adds its own limit validation in front of or instead of the call, and the two diverge
 * again. Text-level checks only would pass; these assert the divergent artefacts are absent.
 */
test('03. no router carries a private limit policy any more', () => {
  const offenders: string[] = [];
  for (const router of PENDING_ROUTERS) {
    const src = stripComments(read(router));
    // (a) `INVALID_PAGINATION` was WORKER's private code name for a bad limit.
    if (src.includes('INVALID_PAGINATION')) {
      offenders.push(`${router}: still mentions INVALID_PAGINATION`);
    }
    // (b) A local clamp means the router is bounding the limit itself instead of trusting the parser.
    const localClamp = /Math\.min\(\s*(?:parsed|n|parsedLimit|raw)\w*\s*,\s*(?:MAX|PENDING_WORKER_MAX)\w*\s*\)/.test(src);
    if (localClamp) {
      offenders.push(`${router}: clamps the limit locally instead of via parsePendingLimit`);
    }
    // (c) A local digit regex applied to the limit query param is a second definition of validity.
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const window = lines.slice(i, i + 3).join('\n');
      if (/get\('limit'\)/.test(window) && /POSITIVE_DIGITS_RE|\/\^\\d\+\$\/\.test\(/.test(window)) {
        offenders.push(`${router}:${i + 1}: validates the limit locally`);
      }
    }
  }
  assert.deepEqual(offenders, [], `pagination policy re-diverged:\n${offenders.join('\n')}`);
});

/**
 * Unifying the *policy* must not silently unify or move the *ceiling*. Each router still owns its constants
 * (so a per-surface change stays visible in review), and all three must remain at the published 25/100.
 */
test('04. every router keeps its own 25/100 ceiling and passes it explicitly', () => {
  const constPairs: Record<string, [string, string]> = {
    'server/v4PendingBuyerApi.ts': ['DEFAULT_LIMIT', 'MAX_LIMIT'],
    'server/v4PendingAgencyApi.ts': ['DEFAULT_PAGE_LIMIT', 'MAX_PAGE_LIMIT'],
    'server/v4PendingWorkerApi.ts': ['PENDING_WORKER_DEFAULT_LIMIT', 'PENDING_WORKER_MAX_LIMIT'],
  };
  for (const [router, [defaultName, maxName]] of Object.entries(constPairs)) {
    const src = read(router);
    const defaultVal = new RegExp(`const ${defaultName}\\s*=\\s*(\\d+)`).exec(src)?.[1];
    const maxVal = new RegExp(`const ${maxName}\\s*=\\s*(\\d+)`).exec(src)?.[1];
    assert.equal(defaultVal, '25', `${router}: ${defaultName} must stay 25`);
    assert.equal(maxVal, '100', `${router}: ${maxName} must stay 100 (raising it widens every read page)`);
    // Explicit bounds at the call site, so the shared default can never silently become the ceiling.
    assert.ok(
      src.includes(`defaultLimit: ${defaultName}`) && src.includes(`maxLimit: ${maxName}`),
      `${router} must pass defaultLimit/${defaultName} and maxLimit/${maxName} to parsePendingLimit`
    );
  }
});

/**
 * The e2e spec used to accept EITHER code and EITHER status, which was honest while the product genuinely
 * differed. Once the product agrees, a spec that still tolerates both is worse than useless: it would keep
 * passing if one router regressed. This guard pins the spec to the single contract.
 */
test('05. the live pagination spec asserts one code and one policy, with a non-vacuity check', () => {
  const spec = stripComments(read('e2e/v4PendingAuthFailClosed.spec.ts'));
  assert.ok(
    !spec.includes('NAMED_PAGINATION_ERROR_CODES'),
    'the two-code tolerance must not come back: it would hide a regressing router'
  );
  assert.ok(
    !/\[200, 400\]/.test(spec),
    'the clamp-or-reject tolerance must not come back: over-max limits now have exactly one contract'
  );
  assert.match(spec, /json!\.code[\s\S]{0,120}\)\.toBe\('INVALID_LIMIT'\)/, 'spec must assert INVALID_LIMIT exactly');
  assert.match(
    spec,
    /data!\.limit[\s\S]{0,160}\)\.toBe\(MAX_PAGE_LIMIT\)/,
    'spec must assert the clamped page size exactly, not merely <= the ceiling'
  );
  // And it must prove the clamp assertion actually observed an echoed limit at least once.
  assert.match(spec, /clampProofCount/, 'spec must count clamp observations');
  assert.match(
    spec,
    /expect\(\s*clampProofCount,[\s\S]{0,200}\)\.toBeGreaterThan\(0\)/,
    'clamp assertions must be proven non-vacuous'
  );
});

test('06. what is deliberately NOT shared, pinned so it stays that way', () => {
  const shared = stripComments(read('server/v4PendingPagination.ts'));
  // Cursors differ per surface; a shared cursor codec would be a false abstraction that hides tenant/
  // destination binding (AGENCY binds `d`/`tn`, WORKER binds `ts`/`id`).
  assert.ok(!/cursor/i.test(shared), 'the shared module must not grow cursor logic');

  // The JSON-body validator is a different contract surface (strict, rejects above max) and must keep its own
  // code name rather than being swept into the query-string unification.
  const schemas = read('server/v4WiredRequestSchemas.ts');
  assert.match(schemas, /export function validatePaginationParams/, 'body pagination validator must still exist');
  assert.match(schemas, /code: 'INVALID_PAGINATION'/, 'body validator keeps INVALID_PAGINATION by design');
  assert.match(schemas, /rawBody\.limit/, 'body validator reads from the request body, not the query string');

  // The canonical shared helpers remain the reference behaviour this module mirrors.
  assert.match(read('server/keyset.ts'), /limit = Math\.min\(n, MAX_KEYSET_LIMIT\)/, 'keyset.ts must still clamp');
  assert.match(read('server/keyset.ts'), /code: 'INVALID_LIMIT'/, 'keyset.ts must still report INVALID_LIMIT');
});
