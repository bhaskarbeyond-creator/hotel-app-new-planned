import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lintAdminBuyerPolish } from './v4AdminBuyerPolishRules.ts';

const COMPLIANT_ADMIN_SNIPPET = `
export function AdminPayoutSummary() {
  return (
    <main className="bg-[var(--ao-canvas)] min-h-screen px-4">
      <nav aria-label="Admin payout sections" className="flex gap-2">
        <a href="/admin/payouts">Payouts</a>
      </nav>
      <div className="w-full md:w-[480px] rounded-xl bg-white p-4">
        <h1>Agency Settlement</h1>
        <p>Net Payable: ₹1,25,000.00 (₹0 worker fee)</p>
        <button type="button" aria-label="Download receipt" onClick={handleDownload}>
          <DownloadIcon />
        </button>
      </div>
    </main>
  );
}
`;

describe('v4AdminBuyerPolishRules', () => {
  it('1. Passes compliant Light-Mode ADMIN/BUYER TSX snippet with 0 errors and 0 warnings', () => {
    const res = lintAdminBuyerPolish({
      surfaceId: 'admin-payout-summary',
      roleScope: 'ADMIN',
      fileType: 'tsx',
      locale: 'en',
      source: COMPLIANT_ADMIN_SNIPPET,
    });
    assert.equal(res.passed, true);
    assert.equal(res.errorCount, 0);
    assert.equal(res.warningCount, 0);
    assert.equal(res.findings.length, 0);
    assert.match(res.reportSha256, /^[0-9a-f]{64}$/);
  });

  it('2. Rejects dark: utility classes and .dark CSS selectors (Light Mode only)', () => {
    const tsxRes = lintAdminBuyerPolish({
      surfaceId: 'buyer-roster-card',
      roleScope: 'BUYER',
      fileType: 'tsx',
      source: '<div className="bg-white dark:bg-slate-900 text-slate-900">Card</div>',
    });
    assert.equal(tsxRes.passed, false);
    assert.ok(tsxRes.findings.some((f) => f.code === 'NO_DARK_MODE'));

    const cssRes = lintAdminBuyerPolish({
      surfaceId: 'buyer-theme-css',
      roleScope: 'BUYER',
      fileType: 'css',
      source: '.dark .ao-card { background: #111; }',
    });
    assert.equal(cssRes.passed, false);
    assert.ok(cssRes.findings.some((f) => f.code === 'NO_DARK_MODE'));
  });

  it('3. Rejects unlabeled <nav> landmarks and duplicate <nav aria-label>', () => {
    const res = lintAdminBuyerPolish({
      surfaceId: 'admin-shell-nav',
      roleScope: 'ADMIN',
      fileType: 'tsx',
      source: `
        <header>
          <nav><a href="/a">A</a></nav>
          <nav aria-label="Payout tabs"><a href="/b">B</a></nav>
          <nav aria-label="Payout tabs"><a href="/c">C</a></nav>
        </header>
      `,
    });
    assert.equal(res.passed, false);
    assert.ok(res.findings.some((f) => f.code === 'UNLABELED_NAV_LANDMARK'));
    assert.ok(res.findings.some((f) => f.code === 'DUPLICATE_NAV_LABEL'));
  });

  it('4. Rejects icon-only <button> missing aria-label while allowing explicit aria-label', () => {
    const badBtn = lintAdminBuyerPolish({
      surfaceId: 'buyer-toolbar',
      roleScope: 'BUYER',
      fileType: 'tsx',
      source: '<button type="button" onClick={openFilter}><FilterIcon /></button>',
    });
    assert.equal(badBtn.passed, false);
    assert.ok(badBtn.findings.some((f) => f.code === 'ICON_BUTTON_MISSING_LABEL'));

    const goodBtn = lintAdminBuyerPolish({
      surfaceId: 'buyer-toolbar',
      roleScope: 'BUYER',
      fileType: 'tsx',
      source:
        '<button type="button" aria-label="Open filters" onClick={openFilter}><FilterIcon /></button>',
    });
    assert.equal(goodBtn.passed, true);
  });

  it('5. Rejects dead empty onClick={() => {}}, lowercase onclick, and href="#" stubs', () => {
    const res = lintAdminBuyerPolish({
      surfaceId: 'admin-actions',
      roleScope: 'ADMIN',
      fileType: 'tsx',
      source: `
        <div>
          <button type="button" onClick={() => {}}>Approve</button>
          <button type="button" onclick="noop()">Legacy</button>
          <a href="#">Pending</a>
        </div>
      `,
    });
    assert.equal(res.passed, false);
    assert.equal(
      res.findings.filter((f) => f.code === 'DEAD_ONCLICK_STUB').length,
      3,
    );
  });

  it('6. Emits USD_CURRENCY_LITERAL warning for hardcoded $ or USD amounts', () => {
    const res = lintAdminBuyerPolish({
      surfaceId: 'buyer-invoice-card',
      roleScope: 'BUYER',
      fileType: 'tsx',
      source: '<div><span>Total: $240.00 USD</span></div>',
    });
    assert.equal(res.passed, true);
    assert.equal(res.warningCount, 2);
    assert.ok(res.findings.every((f) => f.code === 'USD_CURRENCY_LITERAL'));
  });

  it('7. Flags fixed pixel widths > 375px without responsive fallback while passing responsive caps', () => {
    const overflowRes = lintAdminBuyerPolish({
      surfaceId: 'admin-drawer',
      roleScope: 'ADMIN',
      fileType: 'tsx',
      source: '<aside className="w-[480px] p-4">Wide Panel</aside>',
    });
    assert.equal(overflowRes.passed, false);
    assert.ok(
      overflowRes.findings.some((f) => f.code === 'WIDE_FIXED_WIDTH_OVERFLOW'),
    );

    const responsiveOk = lintAdminBuyerPolish({
      surfaceId: 'admin-drawer',
      roleScope: 'ADMIN',
      fileType: 'tsx',
      source: '<aside className="w-full md:w-[480px] p-4">Responsive Panel</aside>',
    });
    assert.equal(responsiveOk.passed, true);
  });

  it('8. Enforces prototype-key safety (Object.hasOwn / __proto__ rejected cleanly)', () => {
    const polluted = JSON.parse('{"__proto__":"bad","surface":"ok"}') as Record<
      string,
      string
    >;
    const res = lintAdminBuyerPolish({
      surfaceId: 'admin-proto-test',
      roleScope: 'ADMIN',
      fileType: 'tsx',
      source: '<div>Safe</div>',
      metadata: polluted,
    });
    assert.equal(res.passed, false);
    assert.ok(res.findings.some((f) => f.code === 'UNSAFE_METADATA_KEY'));
  });

  it('9. Ignores dark:, dead stubs, wide widths, and $ inside TSX and CSS comments', () => {
    const res = lintAdminBuyerPolish({
      surfaceId: 'buyer-commented',
      roleScope: 'BUYER',
      fileType: 'tsx',
      source: `
        // Legacy note: dark:bg-slate-900 onClick={() => {}} $500
        /* Block comment: w-[900px] dark:text-white */
        export function CleanCard() {
          return (
            <section>
              {/* JSX note: dark:border-zinc-700 onclick="x()" */}
              <p>Amount: ₹4,200.00</p>
            </section>
          );
        }
      `,
    });
    assert.equal(res.passed, true);
    assert.equal(res.errorCount, 0);
    assert.equal(res.warningCount, 0);
  });

  it('10. Produces deterministic SHA-256 report digest sensitive to source & finding changes', () => {
    const input = {
      surfaceId: 'admin-payout-summary',
      roleScope: 'ADMIN' as const,
      fileType: 'tsx' as const,
      locale: 'ta' as const,
      source: COMPLIANT_ADMIN_SNIPPET,
    };
    const r1 = lintAdminBuyerPolish(input);
    const r2 = lintAdminBuyerPolish(input);
    const r3 = lintAdminBuyerPolish({
      ...input,
      source: `${COMPLIANT_ADMIN_SNIPPET}\n<span>Updated</span>`,
    });

    assert.equal(r1.reportSha256, r2.reportSha256);
    assert.notEqual(r1.reportSha256, r3.reportSha256);
  });
});

// ── R-tests: AI Studio audit (dd17e4a) ──
describe('v4AdminBuyerPolishRules R-tests (audit dd17e4a)', () => {
  it('R1 max-w-full on a different element does not suppress a fixed-width overflow (P2)', () => {
    const src = '<div className="max-w-full p-2">a</div>\n<div className="w-[400px]">b</div>';
    const res = lintAdminBuyerPolish({ surfaceId: 'admin.home', roleScope: 'ADMIN', fileType: 'tsx', source: src });
    assert.ok(res.findings.some((f) => f.code === 'WIDE_FIXED_WIDTH_OVERFLOW'), JSON.stringify(res.findings));
  });
});
