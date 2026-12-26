import React, { useState } from 'react';
import {
  OPENAPI_YAML_SPEC,
  POSTGRES_MIGRATION_SQL,
  POSTGRES_ROLLBACK_SQL,
  POSTGRES_SEED_SQL,
  POSTGRES_V1221_REFERENCE_SQL,
} from '../data/sqlSchema';
import { FMEA_MATRIX } from '../data/v122Specs';
import { ROLE_PERMISSIONS, type Permission, type UserRole } from '../domain/rbac';
import { NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type ArchTab = 'stack' | 'database' | 'api' | 'security';

const ARCH_TABS: Array<{ id: ArchTab; label: string }> = [
  { id: 'stack', label: 'V14.21 Architecture & FMEA' },
  { id: 'database', label: 'PostgreSQL 16 (18/18 Forced RLS)' },
  { id: 'api', label: 'OpenAPI 3.1 (22 Ops)' },
  { id: 'security', label: 'Fail-Closed RBAC' },
];

export function ArchitectureView() {
  const [tab, setTab] = useState<ArchTab>('stack');
  const [sqlMode, setSqlMode] = useState<'up' | 'diff' | 'down' | 'seed'>('up');
  const [copiedMsg, setCopiedMsg] = useState('');

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(`${label} copied to clipboard.`);
      setTimeout(() => setCopiedMsg(''), 2500);
    } catch {
      setCopiedMsg('Clipboard unavailable — select text manually.');
      setTimeout(() => setCopiedMsg(''), 2500);
    }
  };

  const roles = Object.keys(ROLE_PERMISSIONS) as UserRole[];
  const allPermissions: Permission[] = [
    'event:create',
    'event:read',
    'shift:assign',
    'attendance:clock',
    'attendance:approve',
    'report:submit',
    'report:accept',
    'report:export',
    'ledger:read',
    'ledger:post',
    'dispute:open',
    'dispute:resolve',
    'org:suspend',
  ];

  const activeSql =
    sqlMode === 'up'
      ? POSTGRES_MIGRATION_SQL
      : sqlMode === 'diff'
      ? POSTGRES_V1221_REFERENCE_SQL
      : sqlMode === 'down'
      ? POSTGRES_ROLLBACK_SQL
      : POSTGRES_SEED_SQL;

  return (
    <div>
      <SubNavTabs tabs={ARCH_TABS} active={tab} onChange={setTab} ariaLabel="Architecture sections" />

      {tab === 'stack' && (
        <div className="space-y-8">
          <SectionHeader
            title="V14.21 Pooled Multi-Tenant Modular Monolith (Mumbai asia-south1)"
            description="Pooled PostgreSQL 16 with 18/18 forced RLS tables, fail-closed domain guards, atomic sponsor budget wallets, immutable double-entry ledger, and hardened node:http + node:crypto API routes (zero extra runtime dependencies)."
          />

          <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 overflow-x-auto">
            <svg viewBox="0 0 880 250" className="w-full min-w-[680px] h-auto" role="img" aria-label="AtithiOps V14.21 architecture diagram">
              <rect x="16" y="20" width="180" height="205" rx="8" fill="#F8FAFC" stroke="#CBD5E1" />
              <text x="106" y="44" textAnchor="middle" fontSize="12" fontWeight="600" fill="#0F172A">Zero-Install Portals</text>
              <rect x="30" y="60" width="152" height="32" rx="4" fill="#FFFFFF" stroke="#94A3B8" />
              <text x="106" y="80" textAnchor="middle" fontSize="11" fill="#334155">Hotel CFO &amp; Manager</text>
              <rect x="30" y="100" width="152" height="32" rx="4" fill="#FFFFFF" stroke="#94A3B8" />
              <text x="106" y="120" textAnchor="middle" fontSize="11" fill="#334155">Free Vendor Portal</text>
              <rect x="30" y="140" width="152" height="32" rx="4" fill="#FFFFFF" stroke="#94A3B8" />
              <text x="106" y="160" textAnchor="middle" fontSize="11" fill="#334155">Offline Paper Queue</text>
              <rect x="30" y="180" width="152" height="32" rx="4" fill="#FFFFFF" stroke="#94A3B8" />
              <text x="106" y="200" textAnchor="middle" fontSize="11" fill="#334155">Tally / Zoho CSV Export</text>

              <line x1="196" y1="122" x2="246" y2="122" stroke="#1D4ED8" strokeWidth="2" />
              <polygon points="246,117 256,122 246,127" fill="#1D4ED8" />

              <rect x="256" y="20" width="350" height="205" rx="8" fill="#EFF6FF" stroke="#93C5FD" />
              <text x="431" y="44" textAnchor="middle" fontSize="12" fontWeight="600" fill="#1E3A8A">V14.21 API (Node 22 · node:http + node:crypto)</text>
              <rect x="272" y="60" width="150" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="347" y="80" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Auth + Delegations</text>
              <text x="347" y="94" textAnchor="middle" fontSize="10" fill="#475569">No Global Bypass</text>
              <rect x="440" y="60" width="150" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="515" y="80" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Signed Report Engine</text>
              <text x="515" y="94" textAnchor="middle" fontSize="10" fill="#475569">1 Accepted / Booking</text>
              <rect x="272" y="116" width="150" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="347" y="136" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Idempotency Guard</text>
              <text x="347" y="150" textAnchor="middle" fontSize="10" fill="#475569">SHA-256 → 409 Conflict</text>
              <rect x="440" y="116" width="150" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="515" y="136" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Double-Entry Ledger</text>
              <text x="515" y="150" textAnchor="middle" fontSize="10" fill="#475569">Post-EARN Reversals</text>
              <rect x="272" y="172" width="318" height="36" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="431" y="194" textAnchor="middle" fontSize="10.5" fill="#1E3A8A">Direct B2B NEFT/UPI Billing (Zero Split-PA Custody in Phase 0–2)</text>

              <line x1="606" y1="122" x2="656" y2="122" stroke="#1D4ED8" strokeWidth="2" />
              <polygon points="656,117 666,122 656,127" fill="#1D4ED8" />

              <rect x="666" y="20" width="198" height="205" rx="8" fill="#F0FDF4" stroke="#86EFAC" />
              <text x="765" y="44" textAnchor="middle" fontSize="12" fontWeight="600" fill="#14532D">PostgreSQL 16 (18/18 RLS)</text>
              <text x="765" y="76" textAnchor="middle" fontSize="11" fill="#166534">app.tenant_id Forced RLS</text>
              <text x="765" y="102" textAnchor="middle" fontSize="11" fill="#166534">Sponsor Budget Wallets</text>
              <text x="765" y="128" textAnchor="middle" fontSize="11" fill="#166534">±3h Clock · 48h Verify</text>
              <text x="765" y="154" textAnchor="middle" fontSize="11" fill="#166534">EARN = ACCEPTED + Step 3</text>
              <text x="765" y="180" textAnchor="middle" fontSize="11" fill="#166534">Append-Only Audit Guards</text>
            </svg>
          </div>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-2.5">
              <h3 className="text-sm font-semibold text-[#0F172A]">Active Domain Modules (V14.21)</h3>
              <p className="text-xs text-[#64748B]">Pure deterministic TypeScript modules covered by automated unit &amp; regression tests.</p>
              <div className="flex flex-wrap gap-2 pt-1 font-mono text-xs">
                {[
                  'fraudGuard',
                  'workerPassport',
                  'safetyGuard',
                  'commGuard',
                  'zeroPocketRiskGuard',
                  'promotions',
                  'payoutOutbox',
                  'geoLocation',
                ].map((mod) => (
                  <span key={mod} className="px-2.5 py-1 bg-[#F8FAFC] border border-[#CBD5E1] rounded text-[#0F172A]">
                    {mod}
                  </span>
                ))}
              </div>
            </div>
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-2.5">
              <h3 className="text-sm font-semibold text-[#0F172A]">Active Server API Routes (server/index.ts)</h3>
              <p className="text-xs text-[#64748B]">Authenticated built-in node:http + node:crypto routes verified by server/server.test.ts (zero extra runtime dependencies).</p>
              <div className="flex flex-wrap gap-2 pt-1 font-mono text-xs">
                {[
                  '/api/health',
                  '/api/webhooks/razorpay',
                  '/api/settlements/evaluate',
                  '/api/qr/mint',
                  '/api/qr/verify',
                  '/api/overrides/sign',
                  '/api/chat/sanitize',
                ].map((route) => (
                  <span key={route} className="px-2.5 py-1 bg-[#EFF6FF] border border-[#BFDBFE] rounded text-[#1E3A8A]">
                    {route}
                  </span>
                ))}
              </div>
            </div>
          </section>

          <section>
            <SectionHeader title="Failure Mode & Effects Analysis (FMEA)" description="Explicit recovery paths for concurrency, replay attacks, offline banquet halls, and outages." />
            <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                    <th className="py-3 px-4">Failure Mode</th>
                    <th className="py-3 px-4">Severity</th>
                    <th className="py-3 px-4">Detection</th>
                    <th className="py-3 px-4">Mitigation</th>
                    <th className="py-3 px-4">Target</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {FMEA_MATRIX.map((f) => (
                    <tr key={f.failureMode} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4 font-medium text-[#0F172A] min-w-[200px]">{f.failureMode}</td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-[#B91C1C] whitespace-nowrap">{f.severity.toUpperCase()}</td>
                      <td className="py-3 px-4 text-xs text-[#475569] min-w-[180px]">{f.detection}</td>
                      <td className="py-3 px-4 text-xs text-[#334155] min-w-[240px]">{f.mitigation}</td>
                      <td className="py-3 px-4 font-mono text-xs text-[#0F172A] whitespace-nowrap">{f.recoveryTarget}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'database' && (
        <div className="space-y-4">
          <SectionHeader
            title="PostgreSQL 16 Pooled Multi-Tenant Schema (18/18 Forced RLS)"
            description="Verified on PostgreSQL 16.16 in CI; V14.21/V14.21.1 add sponsor_budget_wallets, sponsor_budget_reservations, webhook_events DELETE guard, and accurate TRUNCATE trigger messages."
            action={
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-md">
                  {(['up', 'diff', 'down', 'seed'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSqlMode(m)}
                      className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                        sqlMode === m ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]'
                      }`}
                    >
                      {m === 'up' ? 'v14_up.sql' : m === 'diff' ? 'v12.2.1_v13_fixes.sql' : m === 'down' ? 'v14_down.sql' : 'seed.sql'}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => copyText(activeSql, `${sqlMode}.sql`)} className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF]">
                  Copy SQL
                </button>
              </div>
            }
          />
          {copiedMsg ? <NoticeCallout tone="green" title="Copied">{copiedMsg}</NoticeCallout> : null}
          <pre className="p-5 bg-[#0F172A] text-[#E2E8F0] rounded-lg overflow-x-auto text-xs font-mono leading-relaxed max-h-[540px]">
            <code>{activeSql}</code>
          </pre>
        </div>
      )}

      {tab === 'api' && (
        <div className="space-y-4">
          <SectionHeader
            title="Complete OpenAPI 3.1 Contract (Reads + Auth + Reports + Reversals)"
            description="Fixes V12.2.1 openapi.json missing GET endpoints, /auth sessions, /reports lifecycle, /export, /disputes, and /ledger/reversals."
            action={
              <button type="button" onClick={() => copyText(OPENAPI_YAML_SPEC, 'openapi-v14.yaml')} className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF]">
                Copy OpenAPI YAML
              </button>
            }
          />
          {copiedMsg ? <NoticeCallout tone="green" title="Copied">{copiedMsg}</NoticeCallout> : null}
          <pre className="p-5 bg-[#0F172A] text-[#E2E8F0] rounded-lg overflow-x-auto text-xs font-mono leading-relaxed max-h-[540px]">
            <code>{OPENAPI_YAML_SPEC}</code>
          </pre>
        </div>
      )}

      {tab === 'security' && (
        <div className="space-y-6">
          <SectionHeader
            title="V14.21 Fail-Closed RBAC Matrix (Least-Privilege + Dual Control)"
            description="Zero global bypass. SUPPORT_AUDITOR is strictly read-only + dispute review (no org:suspend). FINANCE_OPS ledger:post requires a distinct co-approver via canPostLedgerWithDualControl()."
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#475569]">
                  <th className="py-3 px-4">Permission</th>
                  {roles.map((r) => (
                    <th key={r} className="py-3 px-2.5 text-center whitespace-nowrap">{r.replace(/_/g, ' ')}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {allPermissions.map((perm) => (
                  <tr key={perm} className="hover:bg-[#F8FAFC]">
                    <td className="py-2.5 px-4 font-mono text-[#0F172A] whitespace-nowrap">{perm}</td>
                    {roles.map((role) => {
                      const allowed = ROLE_PERMISSIONS[role].includes(perm);
                      return (
                        <td key={role} className={`py-2.5 px-2.5 text-center font-mono font-semibold ${allowed ? 'text-[#15803D]' : 'text-[#CBD5E1]'}`}>
                          {allowed ? 'YES' : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
