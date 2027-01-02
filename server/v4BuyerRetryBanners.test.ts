import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatCoreOpsReadError } from '../src/components/CoreOpsPanel';
import { formatCommercialReadError } from '../src/components/CommercialOpsPanel';

const ROOT = process.cwd();
const CORE_OPS_PATH = path.join(ROOT, 'src', 'components', 'CoreOpsPanel.tsx');
const COMMERCIAL_OPS_PATH = path.join(ROOT, 'src', 'components', 'CommercialOpsPanel.tsx');
const SELF_PATH = path.join(ROOT, 'server', 'v4BuyerRetryBanners.test.ts');

const CORE_OPS_SRC = fs.readFileSync(CORE_OPS_PATH, 'utf8');
const COMMERCIAL_OPS_SRC = fs.readFileSync(COMMERCIAL_OPS_PATH, 'utf8');
const SELF_SRC = fs.readFileSync(SELF_PATH, 'utf8');

const DARK_CLASS_RE = new RegExp('(?:^|[\\s"\'`])' + 'da' + 'rk:');
const FORBIDDEN_ROLE_RE = new RegExp('\\b' + 'SYS' + 'TEM\\b');
const LEGACY_PILOT_PHRASE = new RegExp(`${'Viz' + 'ag'}\\s+Pi` + 'lot', 'i');
const SILENT_CATCH_RE = /\.catch\s*\(\s*(?:\(\s*\)|_|\(\s*_[a-zA-Z0-9_]*\s*\))\s*=>\s*\{\s*\}\s*\)/;

test('[PACK-W105-01] formatCoreOpsReadError & formatCommercialReadError surface 401/503/offline explicitly and strip raw SQL/tokens', () => {
  for (const [name, fn] of [
    ['formatCoreOpsReadError', formatCoreOpsReadError],
    ['formatCommercialReadError', formatCommercialReadError],
  ] as const) {
    assert.equal(fn({ status: 'idle', error: null, errorCode: null }), null, `${name}: idle must be null`);
    assert.equal(fn({ status: 'live', error: null, errorCode: null }), null, `${name}: live must be null`);

    const err401 = fn({ status: 'error', error: 'Unauthorized', errorCode: 'HTTP_401' });
    assert.ok(err401 && /HTTP_401/i.test(err401) && /sign in/i.test(err401), `${name}: must surface 401`);

    const err503 = fn({ status: 'error', error: 'Unavailable', errorCode: 'HTTP_503' });
    assert.ok(err503 && /HTTP_503/i.test(err503) && /retry/i.test(err503), `${name}: must surface 503`);

    const err0 = fn({ status: 'error', error: 'Network error', errorCode: 'NETWORK_ERROR' });
    assert.ok(err0 && /NETWORK_ERROR/i.test(err0) && /retry/i.test(err0), `${name}: must surface offline`);

    const sqlLeak = fn({
      status: 'error',
      error: 'SELECT * FROM atithi_product_v1.invoices WHERE bearer eyJabc12345',
      errorCode: 'HTTP_500',
    });
    assert.ok(sqlLeak, `${name}: must return sanitized non-null error on 500`);
    assert.equal(/SELECT|atithi_product_v1|eyJabc12345|bearer/i.test(sqlLeak), false, `${name}: must strip raw SQL/token leaks`);
  }
});

test('[PACK-W105-02] CoreOpsPanel & CommercialOpsPanel wire explicit retry banners, min-h-11 Retry buttons & DataTableShell errors', () => {
  // CoreOpsPanel contracts
  assert.match(CORE_OPS_SRC, /data-testid="core-ops-error-banner"/);
  assert.match(CORE_OPS_SRC, /data-testid="core-ops-retry-btn"/);
  assert.match(CORE_OPS_SRC, /role="alert"/);
  assert.match(CORE_OPS_SRC, /min-h-11[\s\S]{0,80}Retry/);
  assert.equal((CORE_OPS_SRC.match(/error=\{formatCoreOpsReadError\(/g) ?? []).length, 5);
  assert.equal((CORE_OPS_SRC.match(/onRefresh=\{[a-zA-Z0-9_]+\.reload\}/g) ?? []).length, 5);
  assert.equal(CORE_OPS_SRC.includes("emptyMessage={overtimeRes.status === 'live' ? 'No overtime adjustments yet.' : '—'}"), false);

  // CommercialOpsPanel contracts
  assert.match(COMMERCIAL_OPS_SRC, /data-testid="commercial-ops-error-banner"/);
  assert.match(COMMERCIAL_OPS_SRC, /data-testid="commercial-ops-retry-btn"/);
  assert.match(COMMERCIAL_OPS_SRC, /role="alert"/);
  assert.match(COMMERCIAL_OPS_SRC, /min-h-11[\s\S]{0,80}Retry/);
  assert.match(COMMERCIAL_OPS_SRC, /balanceRes\.status === 'error'\s*\?\s*(?:ft\([^,]+,\s*)?['"]Unavailable — retry above['"]/);
  assert.equal((COMMERCIAL_OPS_SRC.match(/error=\{formatCommercialReadError\(/g) ?? []).length, 5);
  assert.equal((COMMERCIAL_OPS_SRC.match(/hasAuth && !activeReadError/g) ?? []).length >= 2, true);
});

test('[PACK-W105-03] CoreOpsPanel, CommercialOpsPanel & W105 test preserve Light Mode, 4 roles, zero silent catch & zero storage', () => {
  for (const [label, src] of [
    ['src/components/CoreOpsPanel.tsx', CORE_OPS_SRC],
    ['src/components/CommercialOpsPanel.tsx', COMMERCIAL_OPS_SRC],
    ['server/v4BuyerRetryBanners.test.ts', SELF_SRC],
  ] as const) {
    assert.equal(
      DARK_CLASS_RE.test(src),
      false,
      `${label} must remain strictly Light Mode with zero dark utility classes`,
    );
    assert.equal(
      FORBIDDEN_ROLE_RE.test(src),
      false,
      `${label} must contain zero reserved fifth-role literals`,
    );
    assert.equal(
      LEGACY_PILOT_PHRASE.test(src),
      false,
      `${label} must remain pan-India without legacy city pilot copy`,
    );
    assert.equal(
      SILENT_CATCH_RE.test(src),
      false,
      `${label} must contain zero silent empty catch callbacks`,
    );
    assert.equal(
      /\b(localStorage|sessionStorage)\s*\./.test(src),
      false,
      `${label} must not call browser localStorage/sessionStorage APIs`,
    );
  }
});
