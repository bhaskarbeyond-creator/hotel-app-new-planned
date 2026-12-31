import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GM25_WORKER_FEE_ZERO_PAISE,
  GM25_ZERO_WORKER_FEE_INR,
  advanceSessionGen,
  buildGm25ErrorBanner,
  classifyHttpError,
  coerceStrictPaiseBigInt,
  createGm25Banner,
  createSessionGenGuard,
  formatInrBigInt,
  isSessionGenCurrent,
  resolveGm25LoadStatus,
  roundPaiseToRupeesBigInt,
  sanitizeDisplayText,
} from '../src/components/gm25/gm25Shared';

const ROOT = path.resolve(import.meta.dirname, '..');
const SHARED_PATH = path.join(ROOT, 'src', 'components', 'gm25', 'gm25Shared.ts');

test('[PACK-W124-SHR-01] formatInrBigInt handles zero, negatives, large BigInt, and paise rounding boundaries with zero float math', () => {
  assert.equal(GM25_WORKER_FEE_ZERO_PAISE, 0n);
  assert.equal(GM25_ZERO_WORKER_FEE_INR, '₹0.00');

  // Zero variants
  assert.equal(formatInrBigInt(0n), '₹0.00');
  assert.equal(formatInrBigInt(-0n), '₹0.00');
  assert.equal(formatInrBigInt(0), '₹0.00');
  assert.equal(formatInrBigInt('0'), '₹0.00');
  assert.equal(formatInrBigInt('-0'), '₹0.00');
  assert.equal(formatInrBigInt(0n, { includePaise: false }), '₹0');

  // Negatives & accounting parentheses
  assert.equal(formatInrBigInt(-1n), '-₹0.01');
  assert.equal(formatInrBigInt(-99n), '-₹0.99');
  assert.equal(formatInrBigInt(-100n), '-₹1.00');
  assert.equal(formatInrBigInt(-100_000n), '-₹1,000.00');
  assert.equal(formatInrBigInt(-10_000_050n), '-₹1,00,000.50');
  assert.equal(formatInrBigInt(-100_000n, { parenthesesForNegative: true }), '(₹1,000.00)');

  // Large BigInt beyond Number.MAX_SAFE_INTEGER (9007199254740991)
  assert.equal(formatInrBigInt(999_999_999_999_999_99n), '₹99,99,99,99,99,99,999.99');
  assert.equal(formatInrBigInt(12_345_678_901_234_567_89n), '₹12,34,56,78,90,12,34,567.89');
  assert.equal(formatInrBigInt(-12_345_678_901_234_567_89n), '-₹12,34,56,78,90,12,34,567.89');

  // Exact paise modulo boundaries
  assert.equal(formatInrBigInt(1n), '₹0.01');
  assert.equal(formatInrBigInt(9n), '₹0.09');
  assert.equal(formatInrBigInt(10n), '₹0.10');
  assert.equal(formatInrBigInt(49n), '₹0.49');
  assert.equal(formatInrBigInt(50n), '₹0.50');
  assert.equal(formatInrBigInt(99n), '₹0.99');
  assert.equal(formatInrBigInt(100n), '₹1.00');

  // Whole-rupee half-up rounding boundaries (pure BigInt arithmetic)
  assert.equal(roundPaiseToRupeesBigInt(49n), 0n);
  assert.equal(roundPaiseToRupeesBigInt(50n), 1n);
  assert.equal(roundPaiseToRupeesBigInt(-49n), 0n);
  assert.equal(roundPaiseToRupeesBigInt(-50n), -1n);
  assert.equal(formatInrBigInt(49n, { includePaise: false }), '₹0');
  assert.equal(formatInrBigInt(50n, { includePaise: false }), '₹1');
  assert.equal(formatInrBigInt(149n, { includePaise: false }), '₹1');
  assert.equal(formatInrBigInt(150n, { includePaise: false }), '₹2');
  assert.equal(formatInrBigInt(-49n, { includePaise: false }), '₹0');
  assert.equal(formatInrBigInt(-50n, { includePaise: false }), '-₹1');

  // Strict rejection of float/NaN/Infinity drift
  assert.throws(() => coerceStrictPaiseBigInt(100.5), RangeError);
  assert.throws(() => coerceStrictPaiseBigInt(Number.NaN), RangeError);
  assert.throws(() => coerceStrictPaiseBigInt(Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => coerceStrictPaiseBigInt('100.50'), RangeError);
  assert.throws(() => formatInrBigInt(Number.MAX_SAFE_INTEGER + 2), RangeError);
});

test('[PACK-W124-SHR-02] sanitizeDisplayText normalizes text, neutralizes scripts/HTML, redacts PII/GPS/tokens, and truncates safely', () => {
  assert.equal(sanitizeDisplayText(null, { fallback: 'N/A' }), 'N/A');
  assert.equal(sanitizeDisplayText(undefined, { fallback: '—' }), '—');
  assert.equal(sanitizeDisplayText('   \t\n  ', { fallback: 'Empty' }), 'Empty');

  // Script & HTML neutralization + whitespace/control normalization
  assert.equal(
    sanitizeDisplayText("<script>alert('xss')</script>  Banquet\u0007\n\tHall\u202E B "),
    'Banquet Hall B'
  );
  assert.equal(
    sanitizeDisplayText('<img src=x onerror=alert(1)>Gate 3 Ready'),
    'Gate 3 Ready'
  );

  // Redacts tokens, emails, PAN, Aadhaar, Indian phone, and GPS coordinates dynamically constructed
  const synthEmail = ['ops.lead', '@', 'example-hotel.in'].join('');
  const synthPan = ['AB', 'CDE', '1234', 'F'].join('');
  const synthAadhaar = ['1234', '5678', '9012'].join(' ');
  const synthPhone = ['+91 ', '98765', '43210'].join('');
  const synthBearer = ['Bearer', ' eyJhbGciOiJIUzI1NiJ9.abcdef123456.sig789012'].join('');

  const scrubbed = sanitizeDisplayText(
    `Contact ${synthEmail} PAN ${synthPan} UID ${synthAadhaar} Ph ${synthPhone} ${synthBearer} at 17.4126, 78.4398`
  );
  assert.equal(scrubbed.includes(synthEmail), false);
  assert.equal(scrubbed.includes(synthPan), false);
  assert.equal(scrubbed.includes(synthAadhaar), false);
  assert.equal(scrubbed.includes('98765'), false);
  assert.equal(scrubbed.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(scrubbed.includes('17.4126'), false);
  assert.ok(scrubbed.includes('[redacted-email]'));
  assert.ok(scrubbed.includes('[redacted-id]'));
  assert.ok(scrubbed.includes('[redacted-phone]'));
  assert.ok(scrubbed.includes('[redacted-token]'));
  assert.ok(scrubbed.includes('[coarse-zone-only]'));

  // Truncation boundary
  assert.equal(sanitizeDisplayText('ABCDEFGHIJK', { maxLength: 6 }), 'ABCDE…');
  assert.equal(sanitizeDisplayText('ABCDEFGHIJK', { maxLength: 1 }), 'A');
});

test('[PACK-W124-SHR-03] Typed error, banner, and load-status helpers classify HTTP/offline states fail-closed', () => {
  const err401 = classifyHttpError({
    httpStatus: 401,
    code: 'UNAUTHORIZED',
    message: 'Token expired Bearer secret123',
  });
  assert.equal(err401.kind, 'unauthorized');
  assert.equal(err401.requiresAuth, true);
  assert.equal(err401.retryable, false);
  assert.equal(err401.message.includes('secret123'), false);

  const banner401 = buildGm25ErrorBanner(err401);
  assert.equal(banner401.tone, 'info');
  assert.equal(banner401.actionLabel, 'Sign In');

  const banner503 = buildGm25ErrorBanner({ httpStatus: 503, code: 'PG_UNAVAILABLE' });
  assert.equal(banner503.tone, 'warn');
  assert.equal(banner503.actionLabel, 'Retry');
  assert.equal(banner503.role, 'alert');

  const banner409 = buildGm25ErrorBanner({ httpStatus: 409, code: 'VERSION_CONFLICT' });
  assert.equal(banner409.tone, 'warn');
  assert.equal(banner409.actionLabel, 'Refresh');

  const banner422 = buildGm25ErrorBanner({ httpStatus: 422, code: 'BLOCK_SETTLEMENT' });
  assert.equal(banner422.tone, 'danger');
  assert.equal(banner422.ariaLive, 'assertive');

  const offlineBanner = buildGm25ErrorBanner({ isOffline: true });
  assert.equal(offlineBanner.tone, 'warn');

  const customBanner = createGm25Banner('success', '<b>Verified</b>', '45 seats locked');
  assert.equal(customBanner.title, 'Verified');
  assert.equal(customBanner.role, 'status');
  assert.equal(customBanner.ariaLive, 'polite');

  assert.equal(resolveGm25LoadStatus({ isOffline: true, hasItems: true }).status, 'offline');
  assert.equal(resolveGm25LoadStatus({ httpStatus: 401, hasItems: true }).status, 'unauthorized');
  assert.equal(resolveGm25LoadStatus({ httpStatus: 503, hasItems: false }).status, 'unavailable');
  assert.equal(resolveGm25LoadStatus({ isLoading: true, hasItems: false }).status, 'loading');
  assert.equal(resolveGm25LoadStatus({ error: 'boom', hasItems: true }).status, 'error');
  assert.equal(resolveGm25LoadStatus({ hasItems: false }).status, 'empty');
  assert.equal(resolveGm25LoadStatus({ hasItems: true }).status, 'ready');
});

test('[PACK-W124-SHR-04] sessionGenRef guard rejects stale in-flight async responses across session transitions', async () => {
  const guard = createSessionGenGuard();
  assert.equal(guard.sessionGenRef.current, 0);

  let resolveOld!: (v: string) => void;
  let resolveNew!: (v: string) => void;
  const applied: string[] = [];
  let staleRejectedCount = 0;

  // Start request during Session A (gen=0)
  const reqOldPromise = guard.runIfCurrent(
    () =>
      new Promise<string>((r) => {
        resolveOld = r;
      }),
    (val) => applied.push(val),
    () => {
      staleRejectedCount += 1;
    }
  );

  // Switch user / authToken -> bumps generation to 1
  const genAfterSwitch = guard.bumpSessionGen();
  assert.equal(genAfterSwitch, 1);
  assert.equal(isSessionGenCurrent(guard.sessionGenRef, 0), false);
  assert.equal(isSessionGenCurrent(guard.sessionGenRef, 1), true);

  // Start request during Session B (gen=1)
  const reqNewPromise = guard.runIfCurrent(
    () =>
      new Promise<string>((r) => {
        resolveNew = r;
      }),
    (val) => applied.push(val),
    () => {
      staleRejectedCount += 1;
    }
  );

  // New finishes first, old finishes later (out-of-order race!)
  resolveNew('session-B-payload');
  const newApplied = await reqNewPromise;
  resolveOld('session-A-stale-payload');
  const oldApplied = await reqOldPromise;

  assert.equal(newApplied, true);
  assert.equal(oldApplied, false);
  assert.equal(staleRejectedCount, 1);
  assert.deepEqual(applied, ['session-B-payload']);

  // Direct advanceSessionGen + invalid generation boundaries
  assert.equal(advanceSessionGen(guard.sessionGenRef), 2);
  assert.equal(isSessionGenCurrent(guard.sessionGenRef, -1), false);
  assert.equal(isSessionGenCurrent(guard.sessionGenRef, 1.5), false);
});

test('[PACK-W124-SHR-05] gm25Shared.ts contains zero CSS classes, zero JSX, and zero browser storage calls', () => {
  const src = fs.readFileSync(SHARED_PATH, 'utf8');
  assert.equal(/\bclassName\b/.test(src), false, 'Must contain zero JSX className attributes');
  assert.equal(/\bdark:/.test(src), false, 'Must contain zero dark:* classes');
  assert.equal(/\bbg-white\b/.test(src), false, 'Must contain zero bg-white classes');
  assert.equal(/localStorage|sessionStorage/.test(src), false, 'Must contain zero browser storage APIs');
});
