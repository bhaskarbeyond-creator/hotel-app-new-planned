import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditAgencyWorkerPolish,
  type PolishAuditFileInput,
} from './v4AgencyWorkerPolishRules';

function compliantWorkerCardSnippet(): PolishAuditFileInput {
  return {
    filePath: 'src/worker/ShiftCard.tsx',
    surface: 'WORKER',
    sourceCode: `
      export function ShiftCard({ shiftPay, t }) {
        return (
          <section className="bg-white border border-slate-200 rounded-xl p-4 text-slate-900">
            <div className="bg-emerald-50 text-emerald-900 px-3 py-2 rounded-lg text-sm font-medium">
              ₹0 Worker Fee · Direct Bank DBT · No Wallet
            </div>
            <div className="mt-3 text-lg font-bold tabular-nums">₹{shiftPay}</div>
            <button
              type="button"
              className="mt-4 min-h-[48px] min-w-[48px] w-full bg-indigo-700 text-white rounded-lg px-4 py-3"
              aria-label={t('worker.shift.accept_aria')}
            >
              {t('worker.shift.accept_cta')}
            </button>
          </section>
        );
      }
    `,
  };
}

test('1. Compliant Light-Mode worker shift card passes with zero errors and warnings', () => {
  const report = auditAgencyWorkerPolish([compliantWorkerCardSnippet()]);
  assert.equal(report.status, 'PASS');
  assert.equal(report.passed, true);
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
  assert.deepEqual(report.findings, []);
});

test('2. Sub-44px interactive button target triggers SUB_44PX_TAP_TARGET error', () => {
  const report = auditAgencyWorkerPolish([
    {
      filePath: 'src/worker/TinyButton.tsx',
      surface: 'WORKER',
      sourceCode: `<button type="button" className="h-6 w-6 p-0 text-slate-700">×</button>`,
    },
  ]);

  assert.equal(report.status, 'FAIL');
  assert.equal(report.passed, false);
  assert.ok(
    report.findings.some((f) => f.ruleId === 'SUB_44PX_TAP_TARGET')
  );
});

test('3. Forbidden worker fee / wallet deduction wording triggers WORKER_FEE_OR_WALLET_VIOLATION', () => {
  const report = auditAgencyWorkerPolish([
    {
      filePath: 'src/worker/PayoutBanner.tsx',
      surface: 'WORKER',
      sourceCode: `<p className="text-sm text-slate-700">A 5% platform fee is settled into your worker wallet.</p>`,
    },
  ]);

  assert.equal(report.status, 'FAIL');
  assert.ok(
    report.findings.some(
      (f) => f.ruleId === 'WORKER_FEE_OR_WALLET_VIOLATION'
    )
  );
});

test('4. Explicit ₹0 Worker Fee and No Wallet trust badge passes cleanly', () => {
  const report = auditAgencyWorkerPolish([
    {
      filePath: 'src/worker/TrustBadge.tsx',
      surface: 'WORKER',
      sourceCode: `<div className="bg-emerald-50 text-emerald-900">₹0 Worker Fee · Direct Bank DBT · No Wallet</div>`,
    },
  ]);

  assert.equal(report.status, 'PASS');
  assert.equal(report.errorCount, 0);
});

test('5. Truncated or overflow-hidden pay/shift numeral triggers CRITICAL_NUMERAL_TRUNCATED', () => {
  const report = auditAgencyWorkerPolish([
    {
      filePath: 'src/agency/RosterPayCell.tsx',
      surface: 'AGENCY',
      sourceCode: `<span className="truncate font-semibold text-slate-900">₹{workerPayoutAmount}</span>`,
    },
  ]);

  assert.equal(report.status, 'FAIL');
  assert.ok(
    report.findings.some((f) => f.ruleId === 'CRITICAL_NUMERAL_TRUNCATED')
  );
});

test('6. Any Tailwind dark:* utility class fails closed with DARK_MODE_CLASS_FORBIDDEN', () => {
  const report = auditAgencyWorkerPolish([
    {
      filePath: 'src/agency/HeaderBar.tsx',
      surface: 'AGENCY',
      sourceCode: `<header className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">AtithiOps</header>`,
    },
  ]);

  assert.equal(report.status, 'FAIL');
  assert.ok(
    report.findings.some((f) => f.ruleId === 'DARK_MODE_CLASS_FORBIDDEN')
  );
});

test('7. Hardcoded English-only alert/banner copy without t(...) triggers WARNING', () => {
  const report = auditAgencyWorkerPolish([
    {
      filePath: 'src/worker/OfflineNotice.tsx',
      surface: 'WORKER',
      sourceCode: `<AlertBanner message="Check-in queued offline until network reconnects" />`,
    },
  ]);

  assert.equal(report.status, 'WARN');
  assert.equal(report.passed, true);
  assert.equal(report.warningCount, 1);
  assert.equal(
    report.findings[0].ruleId,
    'HARDCODED_ENGLISH_ALERT_NO_I18N'
  );
});

test('8. Prototype keys (__proto__, constructor) in batch input dictionary never pollute or crash', () => {
  const batchDict = JSON.parse(
    '{"__proto__":{"surface":"WORKER","sourceCode":"<div className=\\"bg-white text-slate-900\\">₹0 Worker Fee · No Wallet</div>"},"constructor":{"surface":"AGENCY","sourceCode":"<div className=\\"bg-white text-slate-900\\">Maker-Checker</div>"}}'
  );

  const report = auditAgencyWorkerPolish(batchDict);
  assert.equal(report.status, 'PASS');
  assert.equal(report.filesAudited, 2);
  assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
});

test('9. Comment-safe scanner ignores forbidden patterns inside // and /* */ comments', () => {
  const report = auditAgencyWorkerPolish([
    {
      filePath: 'src/worker/CleanCommented.tsx',
      surface: 'WORKER',
      sourceCode: `
        // Never use dark:bg-slate-900 or h-6 w-6 p-0 buttons or worker wallet wording
        /*
          <AlertBanner message="Hardcoded comment only" />
          <span className="truncate">₹1200</span>
        */
        export const ok = '<div className="bg-white min-h-[48px]">₹0 Worker Fee · No Wallet</div>';
      `,
    },
  ]);

  assert.equal(report.status, 'PASS');
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
});

test('10. Report SHA-256 digest is deterministic across runs and sensitive to snippet changes', () => {
  const r1 = auditAgencyWorkerPolish([compliantWorkerCardSnippet()]);
  const r2 = auditAgencyWorkerPolish([compliantWorkerCardSnippet()]);
  const modified = compliantWorkerCardSnippet();
  const r3 = auditAgencyWorkerPolish([
    { ...modified, sourceCode: modified.sourceCode + '\n// edited' },
  ]);

  assert.match(r1.reportDigestSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.reportDigestSha256, r2.reportDigestSha256);
  assert.notEqual(r1.reportDigestSha256, r3.reportDigestSha256);
});
