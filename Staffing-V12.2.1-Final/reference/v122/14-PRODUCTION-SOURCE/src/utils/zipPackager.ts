/**
 * Real client-side ZIP packager for Staffing-v12.2-Engineering-Ready.zip
 * Uses JSZip + Web Crypto SHA-256 to compute authentic checksums for every included file.
 */
import JSZip from 'jszip';
import {
  AUDITOR_REVIEWS,
  BASELINE_TRACEABILITY,
  COMPLIANCE_REGISTER,
  COSTED_ENGINEERING_PLAN,
  DEFECT_REGISTER,
  FMEA_MATRIX,
  READINESS_DECISIONS,
  SCOPE_FREEZE_LIST,
  SEVEN_FOUNDER_ANSWERS,
  SPRINT_BACKLOG,
} from '../data/v122Specs';
import {
  OPENAPI_YAML_SPEC,
  POSTGRES_MIGRATION_SQL,
  POSTGRES_ROLLBACK_SQL,
  POSTGRES_SEED_SQL,
} from '../data/sqlSchema';
import { SUPPLEMENTARY_SERVICES_CATALOG } from '../domain/commercial';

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

function toCsv<T extends Record<string, unknown>>(rows: T[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
}

export interface ZipBuildSummary {
  filename: string;
  fileCount: number;
  sizeBytes: number;
  manifestSha256: string;
}

export async function generateAndDownloadV122Zip(): Promise<ZipBuildSummary> {
  const zip = new JSZip();
  const root = zip.folder('Staffing-v12.2-Engineering-Ready')!;

  const files: Array<{ path: string; content: string }> = [
    {
      path: '00-START-HERE/START-HERE.html',
      content: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"/><title>Staffing V12.2 — Engineering-Ready Package</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:920px;margin:40px auto;padding:0 24px;color:#0f172a;line-height:1.55}h1{border-bottom:2px solid #e2e8f0;padding-bottom:12px}table{width:100%;border-collapse:collapse;margin:20px 0;font-size:14px}th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left}th{background:#f1f5f9}.note{background:#fef3c7;border:1px solid #f59e0b;padding:12px;border-radius:6px;margin:16px 0}</style>
</head>
<body>
<h1>AtithiOps — Staffing V12.2 Engineering-Ready Deliverable</h1>
<p>Generated: ${new Date().toISOString()} · All monetary models use integer paise. Zero real credentials or live payment calls are included.</p>
<div class="note"><strong>Honesty Disclosure:</strong> Original baseline <code>Staffing-v12.1-Phase1-Verified.zip</code> inside Google Drive was not accessible to the build environment. All V12.1 archive-specific counts and checksums are explicitly marked <code>EXTERNAL_EVIDENCE_REQUIRED</code>. Single-agent multi-lens review was used rather than three separate autonomous agents.</div>
<h2>Package Contents</h2>
<ul>
  <li><a href="../01-EXECUTIVE-SUMMARY/summary.md">01-EXECUTIVE-SUMMARY</a> — Plain-English decisions &amp; 7 founder answers</li>
  <li><a href="../02-BASELINE-INVENTORY/traceability.csv">02-BASELINE-INVENTORY</a> — Traceability matrix</li>
  <li><a href="../06-AUDITOR-VERDICTS/verdicts.json">06-AUDITOR-VERDICTS</a> — Three specialist review lenses</li>
  <li><a href="../07-DEFECT-REGISTER/defects.csv">07-DEFECT-REGISTER</a> — Root causes, fixes &amp; test refs</li>
  <li><a href="../11-DATABASE-DESIGN/001_initial_schema.sql">11-DATABASE-DESIGN</a> — Executable PostgreSQL 16 migration, rollback &amp; seed SQL</li>
  <li><a href="../12-API-SPECIFICATIONS/openapi.yaml">12-API-SPECIFICATIONS</a> — OpenAPI 3.1 contract</li>
  <li><a href="../21-COMPLIANCE-REGISTER/compliance.csv">21-COMPLIANCE-REGISTER</a> — Indian GST/TCS/TDS, RBI PA &amp; DPDP Rules 2025</li>
  <li><a href="../22-DEVELOPER-BACKLOG/sprint-backlog.csv">22-DEVELOPER-BACKLOG</a> — Sprints 0–9</li>
  <li><a href="../24-COST-AND-INVESTMENT-MODEL/cost-plan-inr.csv">24-COST-AND-INVESTMENT-MODEL</a> — INR engineering TCO matrix</li>
</ul>
<h2>Final Go / No-Go Summary</h2>
<table><thead><tr><th>Dimension</th><th>Decision</th><th>Remaining Blocker</th></tr></thead><tbody>
${READINESS_DECISIONS.map((d) => `<tr><td>${d.domain}</td><td><strong>${d.decision}</strong></td><td>${d.remainingBlocker}</td></tr>`).join('\n')}
</tbody></table>
</body></html>`,
    },
    {
      path: '01-EXECUTIVE-SUMMARY/summary.md',
      content:
        `# AtithiOps V12.2 Executive Summary\n\n` +
        SEVEN_FOUNDER_ANSWERS.map((x) => `## ${x.q}\n${x.a}\n`).join('\n'),
    },
    {
      path: '02-BASELINE-INVENTORY/traceability.csv',
      content: toCsv(BASELINE_TRACEABILITY as unknown as Record<string, unknown>[]),
    },
    {
      path: '03-TECHNICAL-AUDIT/technical-audit.json',
      content: JSON.stringify(AUDITOR_REVIEWS[0], null, 2),
    },
    {
      path: '04-COMMERCIAL-AUDIT/commercial-audit.json',
      content: JSON.stringify(AUDITOR_REVIEWS[1], null, 2),
    },
    {
      path: '05-OPERATIONAL-AUDIT/operational-audit.json',
      content: JSON.stringify(AUDITOR_REVIEWS[2], null, 2),
    },
    {
      path: '06-AUDITOR-VERDICTS/verdicts.json',
      content: JSON.stringify({ singleAgentDisclosure: true, decisions: READINESS_DECISIONS, auditors: AUDITOR_REVIEWS }, null, 2),
    },
    {
      path: '07-DEFECT-REGISTER/defects.csv',
      content: toCsv(DEFECT_REGISTER as unknown as Record<string, unknown>[]),
    },
    {
      path: '08-REQUIREMENTS-TRACEABILITY/scope-freeze.csv',
      content: toCsv(SCOPE_FREEZE_LIST as unknown as Record<string, unknown>[]),
    },
    {
      path: '09-PRODUCT-REQUIREMENTS/portals.md',
      content: `# 5-Portal Product Scope\n\n1. Hotel Portal (create events, shifts, approve attendance, booking advance ledger)\n2. Operator & Agency Portal (accept shifts, assign replacements, eligibility gate)\n3. Worker Portal (mobile-first invitations, clock-in/out, ₹0 software fee protection)\n4. Platform Administration (KYC status, org suspension, disputes, RBAC audit logs)\n5. Finance & Operations (trial balance, reserve snapshot, recovery verification gate)\n`,
    },
    {
      path: '10-SYSTEM-ARCHITECTURE/adr-001-modular-monolith.md',
      content: `# ADR-001: Modular Monolith over Microservices\n\n**Decision:** React + Vite + TypeScript + Express/Fastify + PostgreSQL 16 + pg-boss + S3-compatible storage on Cloud Run Mumbai (asia-south1).\n**Why:** Lowest fixed cost (₹8k–₹16k/mo early), ACID transactions for double-entry ledger, row-level tenant security (RLS), no Kubernetes overhead.\n`,
    },
    { path: '11-DATABASE-DESIGN/001_initial_schema.sql', content: POSTGRES_MIGRATION_SQL },
    { path: '11-DATABASE-DESIGN/001_initial_schema.down.sql', content: POSTGRES_ROLLBACK_SQL },
    { path: '11-DATABASE-DESIGN/seed_synthetic.sql', content: POSTGRES_SEED_SQL },
    { path: '12-API-SPECIFICATIONS/openapi.yaml', content: OPENAPI_YAML_SPEC },
    {
      path: '13-UI-UX-PROTOTYPE/README.md',
      content: `# Interactive 5-Portal Prototype\nRun \`npm install && npm run dev\` in the AtithiOps workspace and open the **Prototype** tab.\nAll data is synthetic Indian hospitality data persisted locally in browser localStorage.\n`,
    },
    {
      path: '14-PRODUCTION-SOURCE/.env.example',
      content: `DATABASE_URL=postgresql://app_user:CHANGE_ME@localhost:5432/atithiops_dev\nSESSION_SECRET=CHANGE_ME_MIN_32_CHARS\nPAYMENT_PROVIDER=MOCK_SANDBOX\nRAZORPAY_KEY_ID=\nRAZORPAY_WEBHOOK_SECRET=\nAPP_TIMEZONE=Asia/Kolkata\nNODE_ENV=development\n`,
    },
    {
      path: '15-PAYMENT-ARCHITECTURE/payment-rules.md',
      content: `# Protected Hybrid Payment Architecture (Stage A/B)\n\n- Default Stage A/B: Direct B2B bank transfer (NEFT/RTGS/UPI) referencing invoice ID. Zero wallet/escrow custody.\n- Razorpay Route blocker: Requires > ₹40L domestic turnover (GSTR-3B) or > ₹5L export FIRCs.\n- Cashfree Easy Split note: 45-day split window, ~0.2% add-on per split + 18% GST.\n- Cancellation refunds: >=48h 100%, 24–47h 75%, <24h 50%, shift started 0%.\n`,
    },
    {
      path: '16-SECURITY-AND-PRIVACY/fmea.csv',
      content: toCsv(FMEA_MATRIX as unknown as Record<string, unknown>[]),
    },
    {
      path: '17-INFRASTRUCTURE-PLAN/deploy-notes.md',
      content: `# Infrastructure Plan (Stage B)\n- Region: Asia-South1 (Mumbai) for low latency & Indian data residency.\n- Compute: Managed container (Cloud Run / Render / Fly.io) scaling to 1 warm instance during banquet peak hours.\n- Database: Managed PostgreSQL 16 with automated PITR + encrypted daily pg_dump to secondary region.\n- Targets: RPO <= 15 minutes, RTO <= 2 hours.\n`,
    },
    {
      path: '18-FINANCIAL-CALCULATORS/supplementary-services.csv',
      content: toCsv(
        SUPPLEMENTARY_SERVICES_CATALOG.map((s) => ({
          code: s.code,
          name: s.name,
          selectedInMinimalBundle: s.selectedInMinimalBundle,
          monthlyPriceINR: s.monthlyPricePaise / 100,
          directCostINR: s.directCostPaise / 100,
          supportCostINR: s.supportCostPaise / 100,
          infraCostINR: s.infraCostPaise / 100,
          cacAmortINR: s.amortizedCacPaise / 100,
          refundReservePct: s.refundReserveRatePct,
          defaultAdoptionPct: s.defaultAdoptionPct,
          cannibalizationRisk: s.cannibalizationRisk,
          doubleChargeRisk: s.doubleChargeRisk,
          rationale: s.rationale,
        }))
      ),
    },
    {
      path: '19-TEST-SUITE/README.md',
      content: `# Executable Pure Domain Test Suite\nRun \`npx --yes tsx --test src/domain/domain.test.ts\` in the repository root.\nCovers 18 deterministic unit tests across Commercial, Ledger, Payments, Attendance, and RBAC.\n`,
    },
    {
      path: '20-TEST-EXECUTION-EVIDENCE/disclosure.md',
      content: `# Test Execution Evidence\nLive execution counts are displayed in the AtithiOps app under Audit → Live Tests.\nPostgreSQL migration execution is NOT claimed as passed until run against a live PG 16 server in Sprint 0.\n`,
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
      path: '23-IMPLEMENTATION-SCHEDULE/roadmap.md',
      content: `# Implementation Schedule\n- Weeks 1–2: Sprints 0–1 (Repo, PG 16, Auth, RBAC/RLS)\n- Weeks 3–5: Sprints 2–4 (Events, Dispatch, Offline-tolerant Attendance)\n- Weeks 6–7: Sprint 5 (Transactional Double-Entry Ledger & Commercial Engine)\n- Weeks 8–9: Sprints 6–7 (Direct B2B Invoicing, Admin & Finance Consoles)\n- Weeks 10–12: Sprints 8–9 (VAPT, Backup Restore Drill, 12-Event UAT)\n`,
    },
    {
      path: '24-COST-AND-INVESTMENT-MODEL/cost-plan-inr.csv',
      content: toCsv(COSTED_ENGINEERING_PLAN as unknown as Record<string, unknown>[]),
    },
    {
      path: '25-PILOT-READINESS/checklist.md',
      content: `# Stage A Offline Pilot Checklist\n- [ ] 1 Hotel signed MOU (12 events)\n- [ ] 1 Operator + authorized staffing supplier verified\n- [ ] Direct B2B bank transfer instructions disclosed\n- [ ] Worker ₹0 software fee clause signed\n- [ ] CA approved sample GST invoice (SAC 9985)\n`,
    },
    {
      path: '26-PRODUCTION-READINESS/decisions.csv',
      content: toCsv(READINESS_DECISIONS as unknown as Record<string, unknown>[]),
    },
    {
      path: '27-RELEASE-NOTES/CHANGELOG-v12.2.md',
      content: `# Release Notes — V12.2 Engineering-Ready\n- Fixed zero-recovery commercial fragility via minimal A+B+J bundle optimizer.\n- Hard-gated Razorpay Route behind ₹40L GSTR-3B turnover rule.\n- Implemented immutable 10-account double-entry ledger in strict integer paise.\n- Updated Indian statutory tax rates (0.5% Sec 52 TCS, 0.1% Sec 194-O TDS) & DPDP Rules 2025 milestones (May 13, 2027).\n- Delivered executable PG 16 schema, OpenAPI 3.1 YAML, Sprint 0–9 backlog, and 5-portal prototype.\n`,
    },
    {
      path: '28-V13-HANDOVER/start-v13.md',
      content: `# Starting V13 Production Engineering\n1. Create a fresh git repository with the contents of 11-DATABASE-DESIGN, 12-API-SPECIFICATIONS, and src/domain/.\n2. Run \`npm install\` and execute \`npx --yes tsx --test src/domain/domain.test.ts\`.\n3. Boot PostgreSQL 16 via Docker Compose and execute \`001_initial_schema.sql\`.\n4. Begin Sprint 1 (Argon2id auth + RLS session context).\n`,
    },
  ];

  const checksumLines: string[] = [];
  for (const f of files) {
    root.file(f.path, f.content);
    const hash = await sha256Hex(f.content);
    checksumLines.push(`${hash}  ${f.path}`);
  }

  const checksumContent = checksumLines.join('\n') + '\n';
  root.file('02-BASELINE-INVENTORY/SHA256SUMS-v12.2.txt', checksumContent);
  const manifestSha256 = await sha256Hex(checksumContent);

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const filename = 'Staffing-v12.2.zip';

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
