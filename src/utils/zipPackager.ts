/**
 * Client-side Handover Documentation Pack packager for AtithiOps V14.1.
 * HONEST SCOPE NOTE: Browser JavaScript cannot read arbitrary filesystem source trees.
 * This download packages runnable SQL, OpenAPI 3.1 contract, config template, runbook,
 * manifest, pre-prod gate register, financial tracks, deferred revenue schedules, and SWOT.
 * The executable React/TypeScript application source lives in the Git repository root.
 */
import JSZip from 'jszip';
import {
  BASELINE_TRACEABILITY,
  COMPLIANCE_REGISTER,
  DEFECT_REGISTER,
  FMEA_MATRIX,
  SCOPE_FREEZE_LIST,
  SPRINT_BACKLOG,
} from '../data/v122Specs';
import {
  APP_RUNTIME_WALLET_REVOKE_SQL,
  OPENAPI_YAML_SPEC,
  POSTGRES_MIGRATION_SQL,
  POSTGRES_ROLLBACK_SQL,
  POSTGRES_SEED_SQL,
} from '../data/sqlSchema';
import {
  CANONICAL_P0_REGISTER,
  EXTERNAL_PREPROD_GATES,
  ITERATION_SCORECARD,
  LEAN_GTM_PHASES,
  THREE_AUDITOR_V13_REVIEWS,
  UNANIMOUS_COMPETITOR_SWOT,
  V13_COST_PLAN,
  V14_2_DEFECT_REGISTER,
} from '../data/v13AuditData';
import { v14CashFlowStressScenarios, v14CashFlowValley, v14FourPricingTracks } from '../domain/v13Engine';

async function sha256Hex(content: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(content);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return 'web-crypto-unavailable';
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeCsvCell(raw: unknown): string {
  const s = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function toCsv<T extends Record<string, unknown>>(rows: T[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  return [
    headers.map((h) => safeCsvCell(h)).join(','),
    ...rows.map((r) => headers.map((h) => safeCsvCell(r[h])).join(',')),
  ].join('\n');
}

export interface ZipBuildSummary {
  filename: string;
  fileCount: number;
  sizeBytes: number;
  manifestSha256: string;
}

export function buildHandoverRunbookMd(): string {
  return `# AtithiOps V14.23.2 — Pre-Production Handover Runbook

> **Scope Note**: This archive is a **Documentation & Schema Handover Pack**. It does **NOT** include the full executable React/TypeScript source tree (which lives in the Git repository root). Do **NOT** treat this pack as a production release approval.

## 1. Local Source Setup (from Git Repository Root)
\`\`\`bash
npm install          # Clean resolve — unused express/@google/genai removed; esbuild ^0.28.0 aligned with vite ^8.3.0
npm run lint         # tsc --noEmit
npx tsx --test src/domain/domain.test.ts
npm run build        # Production Vite bundle
\`\`\`

## 2. Database & Runtime Role Setup (LIVE PostgreSQL 16.4+ Required — Pending External Gate)
Run migration as the schema owner, then configure the non-superuser runtime role (**D-02**; \`CREATE ROLE\` / \`ALTER ROLE\` requires cluster admin/superuser, NOT the migration owner role):
\`\`\`sql
CREATE ROLE app_runtime LOGIN PASSWORD '<secret-from-vault>' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;
GRANT USAGE ON SCHEMA atithi_v14 TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA atithi_v14 TO app_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON atithi_v14.commands, atithi_v14.attendance_events,
  atithi_v14.journal_entries, atithi_v14.journal_lines FROM app_runtime;
-- [V14.23.2 L-25] Explicit wallet & SECURITY DEFINER trigger function revokes after broad GRANT:
${APP_RUNTIME_WALLET_REVOKE_SQL}
\`\`\`
\`\`\`bash
psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -f 11-DATABASE-DESIGN/001_initial_schema.sql
psql "$DATABASE_MIGRATION_URL" -v ON_ERROR_STOP=1 -f 11-DATABASE-DESIGN/seed_synthetic.sql
\`\`\`
Verify as \`app_runtime\` (under default session \`search_path\`):
- Balanced ₹1 debit + ₹1 credit journal commit succeeds (canonical \`event_type\` enum).
- Single-line or unbalanced journal commit is rejected at COMMIT.
- Querying ANY of the 18 tenant tables (including \`tenants\`) without \`SET LOCAL app.tenant_id\` raises SQLSTATE 42501.
- Direct \`INSERT\` / \`UPDATE\` / \`DELETE\` / \`TRUNCATE\` on \`atithi_v14.sponsor_budget_wallets\` raises SQLSTATE 42501 (**L-18 / L-25**).
- Tenant A cannot enumerate Tenant B inside \`atithi_v14.tenants\` (**D-03**).
- Inserting more active assignments than \`bookings.seats\` raises SQLSTATE 23514 on default \`search_path\` (**D-01**).
- Inserting a pre-\`ACCEPTED\` banquet report raises an exception.

## 3. Webhook Configuration (Pending External Gate)
- Copy \`.env.example\` to your backend runtime secret store.
- Set \`RAZORPAY_WEBHOOK_SECRET\` only on the server side; never expose in browser code.
- \`verifyRazorpayWebhookSignature()\` fails closed when secret/header/body is missing or HMAC-SHA256 mismatches.
- \`MOCK_SANDBOX\` is simulated only and makes zero live payment calls.

## 4. Pending External Gates (Must All Pass Before Live Billing)
${EXTERNAL_PREPROD_GATES.map((g) => `- **${g.id} — ${g.gate}** [${g.status}]: ${g.requiredEvidenceToPass}`).join('\n')}
`;
}

export async function generateAndDownloadV122Zip(): Promise<ZipBuildSummary> {
  const zip = new JSZip();
  const root = zip.folder('AtithiOps-V14.2-Handover-Documentation-Pack')!;
  const tracks = v14FourPricingTracks();
  const cf = v14CashFlowValley();
  const stress = v14CashFlowStressScenarios();

  const manifestJson = JSON.stringify(
    {
      packageName: 'AtithiOps-V14.2-Handover-Documentation-Pack',
      packageType: 'DOCUMENTATION_AND_SCHEMA_HANDOVER_PACK',
      includesExecutableAppSource: false,
      sourceLocationNote:
        'Executable React/TypeScript frontend & pure-domain test suite reside in the Git repository root (browser JS cannot bundle arbitrary local source trees).',
      generatedAtIso: new Date().toISOString(),
      status: 'PRE_PROD_HOLD_EXTERNAL_GATES_PENDING',
      independentAuditHistory: [
        { version: 'V14.0', compositeScore: 2.67, verdict: 'NO-GO' },
        { version: 'V14.1.1', compositeScore: 6.2, verdict: 'CONDITIONAL (60/65 PG16.4)' },
      ],
      pendingExternalGatesCount: EXTERNAL_PREPROD_GATES.length,
    },
    null,
    2
  );

  const runbookMd = buildHandoverRunbookMd();

  const files: Array<{ path: string; content: string }> = [
    { path: 'HANDOVER-MANIFEST.json', content: manifestJson },
    { path: 'RUNBOOK.md', content: runbookMd },
    {
      path: '00-START-HERE/START-HERE.html',
      content: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"/><title>AtithiOps V14.2 — Handover Documentation Pack</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:960px;margin:40px auto;padding:0 24px;color:#0f172a;line-height:1.55}h1{border-bottom:2px solid #e2e8f0;padding-bottom:12px}table{width:100%;border-collapse:collapse;margin:20px 0;font-size:13px}th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left}th{background:#f1f5f9}.warn{background:#fffbeb;border:1px solid #fcd34d;padding:12px;border-radius:6px;margin:16px 0}</style>
</head>
<body>
<h1>AtithiOps V14.2 — Handover Documentation &amp; Schema Pack</h1>
<p>Generated: ${escapeHtml(new Date().toISOString())} · Exact integer paise · Zero live payment calls.</p>
<div class="warn"><strong>HONEST SCOPE &amp; STATUS — PRE-PROD HOLD (NOT A PRODUCTION RELEASE):</strong><br/>This browser-generated ZIP is a <strong>Documentation &amp; Schema Handover Pack</strong>. Executable app source code lives in the Git repository root. Independent audits: V14.0 <strong>2.67/10 NO-GO</strong> · V14.1.1 <strong>6.2/10 CONDITIONAL (60/65 PG16.4)</strong>. V14.2 closes all repo defects D-01..D-18 and leaves <strong>${EXTERNAL_PREPROD_GATES.length} external runtime/business gates PENDING</strong>.</div>
<h2>Canonical P0 Register (P0-01..P0-10)</h2>
<table><thead><tr><th>ID</th><th>Item</th><th>Status</th><th>Notes</th></tr></thead><tbody>
${CANONICAL_P0_REGISTER.map((r) => `<tr><td>${escapeHtml(r.id)}</td><td>${escapeHtml(r.p0Item)}</td><td><strong>${escapeHtml(r.status)}</strong></td><td>${escapeHtml(r.notes)}</td></tr>`).join('\n')}
</tbody></table>
<h2>Pending External Gates</h2>
<table><thead><tr><th>Gate</th><th>Area</th><th>Status</th><th>Required Evidence</th></tr></thead><tbody>
${EXTERNAL_PREPROD_GATES.map((g) => `<tr><td>${escapeHtml(g.gate)}</td><td>${escapeHtml(g.area)}</td><td>${escapeHtml(g.status)}</td><td>${escapeHtml(g.requiredEvidenceToPass)}</td></tr>`).join('\n')}
</tbody></table>
</body></html>`,
    },
    {
      path: '01-PREPROD-STATUS/canonical-p0-register.csv',
      content: toCsv(CANONICAL_P0_REGISTER as unknown as Record<string, unknown>[]),
    },
    {
      path: '01-PREPROD-STATUS/v14.2-defects-d01-d18.csv',
      content: toCsv(V14_2_DEFECT_REGISTER as unknown as Record<string, unknown>[]),
    },
    {
      path: '01-PREPROD-STATUS/external-gates.csv',
      content: toCsv(EXTERNAL_PREPROD_GATES as unknown as Record<string, unknown>[]),
    },
    {
      path: '02-BASELINE-INVENTORY/traceability.csv',
      content: toCsv(BASELINE_TRACEABILITY as unknown as Record<string, unknown>[]),
    },
    {
      path: '06-AUDITOR-NOTES/scorecard-and-notes.json',
      content: JSON.stringify(
        {
          version: '14.2.0',
          selfScored: false,
          scorecard: ITERATION_SCORECARD,
          auditorNotes: THREE_AUDITOR_V13_REVIEWS,
          pendingExternalGates: EXTERNAL_PREPROD_GATES,
        },
        null,
        2
      ),
    },
    {
      path: '07-COMPETITOR-SWOT/swot-12-competitors.csv',
      content: toCsv(UNANIMOUS_COMPETITOR_SWOT as unknown as Record<string, unknown>[]),
    },
    {
      path: '07-DEFECT-REGISTER/legacy-v122-defects.csv',
      content: toCsv(DEFECT_REGISTER as unknown as Record<string, unknown>[]),
    },
    {
      path: '08-REQUIREMENTS-TRACEABILITY/scope-freeze.csv',
      content: toCsv(SCOPE_FREEZE_LIST as unknown as Record<string, unknown>[]),
    },
    { path: '11-DATABASE-DESIGN/001_initial_schema.sql', content: POSTGRES_MIGRATION_SQL },
    { path: '11-DATABASE-DESIGN/001_initial_schema.down.sql', content: POSTGRES_ROLLBACK_SQL },
    { path: '11-DATABASE-DESIGN/seed_synthetic.sql', content: POSTGRES_SEED_SQL },
    { path: '12-API-SPECIFICATIONS/openapi.yaml', content: OPENAPI_YAML_SPEC },
    {
      path: '14-CONFIG/.env.example',
      content: `# Runtime role contract (D-02): ALTER ROLE app_runtime SET search_path = atithi_v14, pg_temp;\nDATABASE_URL=postgresql://app_runtime:CHANGE_ME@localhost:5432/atithiops_dev\nSESSION_SECRET=CHANGE_ME_MIN_32_CHARS\nPAYMENT_PROVIDER=MOCK_SANDBOX\nRAZORPAY_KEY_ID=\nRAZORPAY_WEBHOOK_SECRET=\nAPP_TIMEZONE=Asia/Kolkata\nNODE_ENV=development\n`,
    },
    {
      path: '16-SECURITY-AND-PRIVACY/fmea.csv',
      content: toCsv(FMEA_MATRIX as unknown as Record<string, unknown>[]),
    },
    {
      path: '18-FINANCIAL-MODELS/pricing-tracks-4.csv',
      content: toCsv(
        tracks.tracks.map((t) => ({
          track: t.label,
          billingBasis: t.billingBasis,
          bepProps: t.breakEvenProps ?? 'N/A',
          props30Pct: t.target30Props ?? 'N/A',
          props35Pct: t.target35Props ?? 'N/A',
          profitAt35INR: (t.at35ProfitPaise / 100).toFixed(2),
          marginAt35Pct: t.at35MarginPct.toFixed(2),
          note: t.note,
        }))
      ),
    },
    {
      path: '18-FINANCIAL-MODELS/deferred-revenue-12mo.csv',
      content: toCsv(
        cf.rows.map((r) => ({
          month: r.month,
          activeHotels: r.activeHotels,
          newHotels: r.newHotels,
          monthlyCumBankCashINR: (r.monthlyBillingCumCashPaise / 100).toFixed(2),
          annualCumBankCashINR: (r.annualPrepayCumCashPaise / 100).toFixed(2),
          earnedSubRevenueINR: (r.earnedSubRevenuePaise / 100).toFixed(2),
          remainingServiceMonths: r.remainingServiceMonths,
          deferredRevenueLiabilityINR: (r.deferredRevenueLiabilityPaise / 100).toFixed(2),
          gstCollectedLiabilityINR: (r.gstCollectedLiabilityPaise / 100).toFixed(2),
          refundReserveINR: (r.refundReservePaise / 100).toFixed(2),
          unrestrictedOperatingCashINR: (r.unrestrictedOperatingCashPaise / 100).toFixed(2),
        }))
      ),
    },
    {
      path: '18-FINANCIAL-MODELS/cash-delay-stress.csv',
      content: toCsv(
        stress.map((s) => ({
          scenario: s.scenario,
          troughINR: (s.troughPaise / 100).toFixed(2),
          month12BankCashINR: (s.month12BankCashPaise / 100).toFixed(2),
          deferredRevenueLiabilityINR: (s.deferredRevPaise / 100).toFixed(2),
          unrestrictedCashINR: (s.unrestrictedCashPaise / 100).toFixed(2),
        }))
      ),
    },
    {
      path: '19-TEST-SUITE/README.md',
      content: `# Pure-Domain Test Suite (Git Repository Root)\nRun \`npx tsx --test src/domain/domain.test.ts\` inside the Git repository checkout.\nNOTE: Passing pure-domain tests do NOT replace live PostgreSQL 16.14, auth runtime, or payment webhook tests.\n`,
    },
    {
      path: '21-COMPLIANCE-REGISTER/compliance.csv',
      content: toCsv(COMPLIANCE_REGISTER as unknown as Record<string, unknown>[]),
    },
    {
      path: '22-DEVELOPER-BACKLOG/sprint-backlog.csv',
      content: toCsv(SPRINT_BACKLOG as unknown as Record<string, unknown>[]),
    },
    {
      path: '22-GTM-AND-COSTS/lean-gtm-phases.csv',
      content: toCsv(LEAN_GTM_PHASES as unknown as Record<string, unknown>[]),
    },
    {
      path: '22-GTM-AND-COSTS/pricing-track-summary.csv',
      content: toCsv(V13_COST_PLAN as unknown as Record<string, unknown>[]),
    },
  ];

  const checksumLines: string[] = [];
  for (const f of files) {
    root.file(f.path, f.content);
    const hash = await sha256Hex(f.content);
    checksumLines.push(`${hash}  ${f.path}`);
  }

  const checksumContent = checksumLines.join('\n') + '\n';
  root.file('02-BASELINE-INVENTORY/SHA256SUMS-v14.2.txt', checksumContent);
  const manifestSha256 = await sha256Hex(checksumContent);

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const filename = 'AtithiOps-V14.2-Handover-Documentation-Pack.zip';

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);

  return {
    filename,
    fileCount: files.length + 1,
    sizeBytes: blob.size,
    manifestSha256,
  };
}
