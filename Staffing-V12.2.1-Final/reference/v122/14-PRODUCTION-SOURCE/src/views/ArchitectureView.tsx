import React, { useState } from 'react';
import {
  OPENAPI_YAML_SPEC,
  POSTGRES_MIGRATION_SQL,
  POSTGRES_ROLLBACK_SQL,
  POSTGRES_SEED_SQL,
} from '../data/sqlSchema';
import { FMEA_MATRIX } from '../data/v122Specs';
import { ROLE_PERMISSIONS, type Permission, type UserRole } from '../domain/rbac';
import { NoticeCallout, SectionHeader, SubNavTabs } from '../components/ui';

type ArchTab = 'stack' | 'database' | 'api' | 'security';

const ARCH_TABS: Array<{ id: ArchTab; label: string }> = [
  { id: 'stack', label: 'Modular Monolith & FMEA' },
  { id: 'database', label: 'PostgreSQL 16 Schema' },
  { id: 'api', label: 'OpenAPI 3.1 Contract' },
  { id: 'security', label: 'RBAC & Security' },
];

export function ArchitectureView() {
  const [tab, setTab] = useState<ArchTab>('stack');
  const [sqlMode, setSqlMode] = useState<'up' | 'down' | 'seed'>('up');
  const [copiedMsg, setCopiedMsg] = useState<string>('');

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(`${label} copied to clipboard.`);
      setTimeout(() => setCopiedMsg(''), 2500);
    } catch {
      setCopiedMsg(`Clipboard unavailable — select text manually.`);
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
    'ledger:read',
    'ledger:post',
    'recovery:verify',
    'dispute:resolve',
    'org:suspend',
  ];

  const activeSql =
    sqlMode === 'up' ? POSTGRES_MIGRATION_SQL : sqlMode === 'down' ? POSTGRES_ROLLBACK_SQL : POSTGRES_SEED_SQL;

  return (
    <div>
      <SubNavTabs tabs={ARCH_TABS} active={tab} onChange={setTab} ariaLabel="Architecture sections" />

      {tab === 'stack' && (
        <div className="space-y-8">
          <SectionHeader
            title="Final Production Architecture — Modular Monolith (No Kubernetes)"
            description="Engineered for lowest maintenance, lowest fixed INR cost (₹8k–₹16k/mo early), ACID double-entry ledger correctness, and easy single-team ownership in Mumbai (asia-south1)."
          />

          <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 overflow-x-auto">
            <svg
              viewBox="0 0 880 280"
              className="w-full min-w-[680px] h-auto"
              role="img"
              aria-label="AtithiOps modular monolith system architecture diagram"
            >
              <rect x="16" y="30" width="170" height="220" rx="8" fill="#F8FAFC" stroke="#CBD5E1" />
              <text x="101" y="54" textAnchor="middle" fontSize="12" fontWeight="600" fill="#0F172A">Client Portals (PWA)</text>
              <rect x="30" y="72" width="142" height="30" rx="4" fill="#FFFFFF" stroke="#94A3B8" />
              <text x="101" y="91" textAnchor="middle" fontSize="11" fill="#334155">Hotel Portal</text>
              <rect x="30" y="110" width="142" height="30" rx="4" fill="#FFFFFF" stroke="#94A3B8" />
              <text x="101" y="129" textAnchor="middle" fontSize="11" fill="#334155">Operator &amp; Agency</text>
              <rect x="30" y="148" width="142" height="30" rx="4" fill="#FFFFFF" stroke="#94A3B8" />
              <text x="101" y="167" textAnchor="middle" fontSize="11" fill="#334155">Worker Mobile PWA</text>
              <rect x="30" y="186" width="142" height="30" rx="4" fill="#FFFFFF" stroke="#94A3B8" />
              <text x="101" y="205" textAnchor="middle" fontSize="11" fill="#334155">Admin &amp; Finance Ops</text>

              <line x1="186" y1="140" x2="236" y2="140" stroke="#1D4ED8" strokeWidth="2" />
              <polygon points="236,135 246,140 236,145" fill="#1D4ED8" />

              <rect x="246" y="30" width="350" height="220" rx="8" fill="#EFF6FF" stroke="#93C5FD" />
              <text x="421" y="54" textAnchor="middle" fontSize="12" fontWeight="600" fill="#1E3A8A">Modular Monolith API (Node 22 + Express/Fastify)</text>
              <rect x="262" y="72" width="150" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="337" y="92" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Auth &amp; RBAC</text>
              <text x="337" y="106" textAnchor="middle" fontSize="10" fill="#475569">Argon2id + HttpOnly</text>

              <rect x="430" y="72" width="150" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="505" y="92" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Shifts &amp; Attendance</text>
              <text x="505" y="106" textAnchor="middle" fontSize="10" fill="#475569">row_version FSM</text>

              <rect x="262" y="128" width="150" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="337" y="148" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Commercial Engine</text>
              <text x="337" y="162" textAnchor="middle" fontSize="10" fill="#475569">Integer Paise Math</text>

              <rect x="430" y="128" width="150" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="505" y="148" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Double-Entry Ledger</text>
              <text x="505" y="162" textAnchor="middle" fontSize="10" fill="#475569">Append-Only + Idemp</text>

              <rect x="262" y="186" width="318" height="44" rx="4" fill="#FFFFFF" stroke="#60A5FA" />
              <text x="421" y="206" textAnchor="middle" fontSize="11" fontWeight="600" fill="#0F172A">Payment Adapter &amp; pg-boss Queue</text>
              <text x="421" y="220" textAnchor="middle" fontSize="10" fill="#475569">Direct B2B (Stage A/B) · Route/EasySplit (Gated)</text>

              <line x1="596" y1="115" x2="646" y2="115" stroke="#1D4ED8" strokeWidth="2" />
              <polygon points="646,110 656,115 646,120" fill="#1D4ED8" />
              <line x1="596" y1="205" x2="646" y2="205" stroke="#475569" strokeWidth="1.5" strokeDasharray="4 3" />

              <rect x="656" y="30" width="208" height="145" rx="8" fill="#F0FDF4" stroke="#86EFAC" />
              <text x="760" y="54" textAnchor="middle" fontSize="12" fontWeight="600" fill="#14532D">PostgreSQL 16 (Mumbai)</text>
              <text x="760" y="80" textAnchor="middle" fontSize="11" fill="#166534">RLS Tenant Isolation</text>
              <text x="760" y="102" textAnchor="middle" fontSize="11" fill="#166534">Deferred Balance Trigger</text>
              <text x="760" y="124" textAnchor="middle" fontSize="11" fill="#166534">PITR + Daily Encrypted Dump</text>
              <text x="760" y="146" textAnchor="middle" fontSize="11" fill="#166534">RPO ≤ 15m · RTO ≤ 2h</text>

              <rect x="656" y="186" width="208" height="64" rx="8" fill="#F8FAFC" stroke="#CBD5E1" />
              <text x="760" y="214" textAnchor="middle" fontSize="12" fontWeight="600" fill="#0F172A">Object Storage (S3/GCS)</text>
              <text x="760" y="232" textAnchor="middle" fontSize="10" fill="#475569">Invoices, KYC, Evidence Hash</text>
            </svg>
          </div>

          <section>
            <SectionHeader
              title="Failure Mode & Effects Analysis (FMEA)"
              description="Explicit recovery handling for race conditions, webhook replays, basement hall offline connectivity, and regional outages."
            />
            <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                    <th className="py-3 px-4">Failure Mode</th>
                    <th className="py-3 px-4">Severity</th>
                    <th className="py-3 px-4">Detection</th>
                    <th className="py-3 px-4">Engineering Mitigation</th>
                    <th className="py-3 px-4">Target</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {FMEA_MATRIX.map((f) => (
                    <tr key={f.failureMode} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4 font-medium text-[#0F172A] min-w-[200px]">{f.failureMode}</td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-[#B91C1C] whitespace-nowrap">
                        {f.severity.toUpperCase()}
                      </td>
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
            title="PostgreSQL 16 Executable Schema, Rollback & Synthetic Seed"
            description="Complete relational schema enforcing BIGINT integer paise, zero-fee worker lock, unique idempotency keys, deferred balance trigger, and RLS tenant isolation."
            action={
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-md">
                  {(['up', 'down', 'seed'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSqlMode(m)}
                      className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                        sqlMode === m ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]'
                      }`}
                    >
                      {m === 'up' ? '001_up.sql' : m === 'down' ? '001_down.sql' : 'seed.sql'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => copyText(activeSql, `${sqlMode}.sql`)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] whitespace-nowrap"
                >
                  Copy SQL
                </button>
              </div>
            }
          />
          {copiedMsg ? <NoticeCallout tone="green" title="Copied">{copiedMsg}</NoticeCallout> : null}
          <NoticeCallout tone="amber" title="Execution Disclosure">
            PostgreSQL is not running inside this static browser preview container. Execute these scripts against a
            real PostgreSQL 16 instance in Sprint 0 before marking migration tests passed.
          </NoticeCallout>
          <pre className="p-5 bg-[#0F172A] text-[#E2E8F0] rounded-lg overflow-x-auto text-xs font-mono leading-relaxed max-h-[540px]">
            <code>{activeSql}</code>
          </pre>
        </div>
      )}

      {tab === 'api' && (
        <div className="space-y-4">
          <SectionHeader
            title="OpenAPI 3.1 Machine-Readable Contract"
            description="Versioned REST endpoints covering auth, events, advances, row-versioned shift assignments, clock-in/out, HMAC webhook ingestion, recovery verification, refunds, trial balance, disputes, and DPDP Rule 14 exports."
            action={
              <button
                type="button"
                onClick={() => copyText(OPENAPI_YAML_SPEC, 'openapi.yaml')}
                className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] whitespace-nowrap"
              >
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
            title="Least-Privilege RBAC & Tenant Isolation Matrix"
            description="Every permission enforced at both Express/Fastify middleware and PostgreSQL Row-Level Security (RLS). Workers can never incur software charges or trigger financial ledger postings."
          />
          <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-lg">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#475569]">
                  <th className="py-3 px-4">Permission</th>
                  {roles.map((r) => (
                    <th key={r} className="py-3 px-3 text-center whitespace-nowrap">
                      {r.replace(/_/g, ' ')}
                    </th>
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
                        <td
                          key={role}
                          className={`py-2.5 px-3 text-center font-mono font-semibold ${
                            allowed ? 'text-[#15803D]' : 'text-[#CBD5E1]'
                          }`}
                        >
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
