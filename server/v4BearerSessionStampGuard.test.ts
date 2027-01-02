/**
 * [V4-CI-FLAKE] Guards the bearer-session creation stamp and the immutability of its security window.
 *
 * Background (postgres16 run #575)
 * -------------------------------
 * `server/waveQ.test.ts:388` intermittently failed with
 *   `42501 BEARER_SESSION_CREATED_AT_OUT_OF_WINDOW`
 * raised by `atithi_product_v1.guard_bearer_session_insert`
 * (`db/migrations/033c_v4_08s5_s6_hardening.sql:202-206`), which requires
 *   created_at BETWEEN clock_timestamp() - INTERVAL '1 second' AND clock_timestamp() + INTERVAL '1 second'
 * The trigger measures against the DATABASE clock at INSERT execution, so the entire budget available to the
 * caller is (1000ms - time between stamping created_at and the INSERT running).
 *
 * 20 test helpers computed that stamp as `Math.floor(Date.now() / 1000)`, then reused it for `createdAt`.
 * Second-truncation alone consumes 0-999ms of the budget before any I/O happens. Measured on a quiet
 * sandbox, the natural `repo.createSession` latency is p50=1.7ms / max=11.5ms, which puts the worst case at
 * 999+11 = 1010ms — already 10ms OVER the limit; a loaded CI runner (cold pool checkout, parallel suites,
 * GC pauses) turns that marginal overshoot into a flake. Reproduced directly against the trigger, and the
 * stale-stamp rejection was re-confirmed after the fix, so the window itself is untouched.
 *
 * The fix is precision, not permission: JWT `iat`/`exp` keep integer seconds (RFC 7519 NumericDate) while
 * `createdAt` is stamped at full millisecond precision, matching the product login path
 * (`server/productApi.ts`, which passes `new Date(nowMs)` for the same insert).
 *
 * These tests are static (no database) and fail closed, so neither the truncation nor a quietly widened
 * window can come back unnoticed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SERVER_DIR = path.join(ROOT, 'server');
const MIGRATION = 'db/migrations/033c_v4_08s5_s6_hardening.sql';

/** Second-truncated stamps that are then handed to the sessions table. */
const TRUNCATED_STAMP_RES = [
  /createdAt:\s*new Date\(now \* 1000\)/,
  /createdAt:\s*new Date\(Math\.floor\(Date\.now\(\) \/ 1000\)\s*\*\s*1000\)/,
];

function serverTestFiles(): string[] {
  return fs
    .readdirSync(SERVER_DIR)
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => path.join('server', f));
}

/** Files whose session rows really do pass through the DB trigger. */
function dbBackedSessionWriters(): string[] {
  return serverTestFiles().filter((rel) => {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    return /createPgProductRepository|pgPool:/.test(src) && /\.createSession\(/.test(src);
  });
}

test('[V4-STAMP-01] no DB-backed test helper stamps created_at from a second-truncated value', () => {
  const writers = dbBackedSessionWriters();
  assert.ok(
    writers.length >= 20,
    `expected the ~20 DB-backed session helpers, discovered ${writers.length} — the detector broke, ` +
      'and a guard that inspects nothing is worse than no guard'
  );
  const offenders: string[] = [];
  for (const rel of writers) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    if (TRUNCATED_STAMP_RES.some((re) => re.test(src))) offenders.push(rel);
  }
  assert.deepEqual(
    offenders,
    [],
    `these helpers re-introduce the #575 flake by spending up to 999ms of the 1000ms insert window: ${offenders.join(', ')}`
  );
});

test('[V4-STAMP-02] every helper that truncates for JWT claims still stamps created_at in milliseconds', () => {
  const problems: string[] = [];
  for (const rel of dbBackedSessionWriters()) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    if (!/const now = Math\.floor\(/.test(src)) continue; // claims may not be hand-rolled here at all
    if (!/const nowMs = Date\.now\(\)/.test(src)) {
      problems.push(`${rel}: derives integer-seconds ` + '`now` but has no ms-precision sibling');
      continue;
    }
    if (!/const now = Math\.floor\(nowMs \/ 1000\)/.test(src)) {
      problems.push(`${rel}: \`now\` is not floored from the same nowMs the row is stamped with`);
    }
    if (!/createdAt: new Date\(nowMs\)\.toISOString\(\)/.test(src)) {
      problems.push(`${rel}: created_at is not stamped from nowMs`);
    }
  }
  assert.deepEqual(problems, [], `stamp/claim precision drift:\n${problems.join('\n')}`);
});

test('[V4-STAMP-03] the security window itself is unchanged: +/-1s, 8h absolute cap, 15/30min idle caps', () => {
  const sql = fs.readFileSync(path.join(ROOT, MIGRATION), 'utf8');
  const fnStart = sql.indexOf('CREATE OR REPLACE FUNCTION atithi_product_v1.guard_bearer_session_insert()');
  assert.notEqual(fnStart, -1, 'the bearer-session guard function must still exist in the migration');
  const fnBody = sql.slice(fnStart, sql.indexOf('$$;', fnStart) + 3);

  // The whole point of the fix was to NOT reach for these numbers. Pin them so a future "fix" that widens the
  // window fails this test instead of passing CI.
  assert.match(
    fnBody,
    /NEW\.created_at < clock_timestamp\(\) - INTERVAL '1 second'/,
    'the created_at lower bound must stay at exactly 1 second'
  );
  assert.match(
    fnBody,
    /NEW\.created_at > clock_timestamp\(\) \+ INTERVAL '1 second'/,
    'the created_at upper bound must stay at exactly 1 second'
  );
  assert.match(fnBody, /BEARER_SESSION_CREATED_AT_OUT_OF_WINDOW/, 'the window must still raise a named error');
  assert.match(fnBody, /ERRCODE = '42501'/, 'the violation must stay an insufficient_privilege (42501)');
  assert.match(fnBody, /INTERVAL '8 hours'/, 'the bearer absolute session cap must stay 8 hours');
  assert.match(fnBody, /INTERVAL '15 minutes'/, 'the ADMIN idle cap must stay 15 minutes');
  assert.match(fnBody, /INTERVAL '30 minutes'/, 'the non-ADMIN idle cap must stay 30 minutes');
  assert.match(fnBody, /BEARER_SESSION_FUTURE_LAST_SEEN_FORBIDDEN/, 'the future-last_seen rule must remain');
  assert.match(fnBody, /BEARER_SESSION_IDLE_CAP_EXCEEDED/, 'the idle-cap rule must remain');
  assert.match(
    sql,
    /CREATE TRIGGER trg_sessions_guard_insert\s*\n\s*BEFORE INSERT ON atithi_product_v1\.sessions/,
    'the guard must remain a BEFORE INSERT trigger on sessions'
  );
  // Nothing anywhere may have widened the tolerance. Three sub-second windows exist in this function:
  // created_at lower bound, created_at upper bound, and the last_seen_at future bound (`:224`). The invariant
  // is "no clock tolerance other than 1 second exists", so assert on the SET of values rather than a count —
  // a 4th legitimate window would still be caught if anyone tried to loosen it to 2s+.
  const seconds = [...fnBody.matchAll(/INTERVAL '(\d+) second'/g)].map((m) => Number(m[1]));
  assert.ok(seconds.length >= 2, `expected multiple 1-second window literals, found ${seconds.length}`);
  assert.deepEqual(
    [...new Set(seconds)].sort(),
    [1],
    `a clock tolerance other than 1 second was introduced in the bearer-session guard: ${seconds.join('/')}s`
  );
});

test('[V4-STAMP-04] the product login path remains the ms-precision reference the helpers align to', () => {
  const api = fs.readFileSync(path.join(ROOT, 'server/productApi.ts'), 'utf8');
  assert.match(api, /createdAt: new Date\(nowMs\)\.toISOString\(\)/, 'login must stamp createdAt at ms precision');
  assert.match(api, /iat = Math\.floor\(nowMs \/ 1000\)/, 'JWT iat must remain integer seconds');
  const repo = fs.readFileSync(path.join(ROOT, 'server/productPgRepository.ts'), 'utf8');
  assert.match(
    repo,
    /INSERT INTO atithi_product_v1\.sessions/,
    'the repository insert the trigger guards must still exist'
  );
});
