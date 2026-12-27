/**
 * AtithiOps V14.64 — Wave M Read-Only Readiness Views Panel
 * (`O-01`, `A-01`, `C4`, `E-10`, `M1`, `M4`).
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge, zero synthetic rows.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ShieldCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import { formatInrPaise } from '../domain/waveLClient';
import {
  READINESS_VIEWS_LIVE_BADGE,
  READINESS_VIEWS_OFFLINE_BADGE,
  complianceVaultResponseSchema,
  ecoComplianceResponseSchema,
  fetchComplianceVault,
  fetchEcoCompliance,
  fetchMarketplaceGates,
  fetchMonthlyClose,
  fetchStandbyBench,
  fetchTenantSummary,
  marketplaceGatesResponseSchema,
  monthlyCloseResponseSchema,
  standbyBenchResponseSchema,
  tenantSummaryResponseSchema,
  type ComplianceVaultItem,
  type ComplianceVaultResponse,
  type EcoComplianceResponse,
  type MarketplaceGatesResponse,
  type MonthlyCloseResponse,
  type StandbyBenchItem,
  type StandbyBenchResponse,
  type TenantSummaryResponse,
} from '../domain/waveMClient';

export interface ReadinessViewsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type ReadinessViewTab =
  | 'tenant-summary'
  | 'compliance-vault'
  | 'standby-bench'
  | 'monthly-close'
  | 'marketplace-gates'
  | 'eco-compliance';

const TABS: Array<{ id: ReadinessViewTab; label: string }> = [
  { id: 'tenant-summary', label: 'Tenant Summary (O-01)' },
  { id: 'compliance-vault', label: 'Compliance Vault (A-01)' },
  { id: 'standby-bench', label: 'Standby Bench (C4)' },
  { id: 'monthly-close', label: 'Monthly Close (E-10)' },
  { id: 'marketplace-gates', label: 'Marketplace Gates (M1)' },
  { id: 'eco-compliance', label: 'ECO Gate (M4)' },
];

function shortTs(ts: string): string {
  return ts.slice(0, 16).replace('T', ' ');
}

function istBadgeClass(state: ComplianceVaultItem['istStatus']): string {
  if (state === 'EXPIRED') return 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FCA5A5]';
  if (state === 'EXPIRING_SOON') return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
  return 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]';
}

export function ReadinessViewsPanel({ authToken, authUser }: ReadinessViewsPanelProps) {
  const visibleTabs = useMemo(
    () =>
      authUser?.role === 'AGENCY'
        ? TABS.filter((t) => t.id === 'compliance-vault' || t.id === 'standby-bench')
        : TABS,
    [authUser?.role]
  );

  const initialTab: ReadinessViewTab =
    authUser?.role === 'AGENCY' ? 'compliance-vault' : 'tenant-summary';
  const [activeTab, setActiveTab] = useState<ReadinessViewTab>(initialTab);
  const [cursor, setCursor] = useState<string | null>(null);

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab(visibleTabs[0].id);
      setCursor(null);
    }
  }, [visibleTabs, activeTab]);

  const isTabAllowed = visibleTabs.some((t) => t.id === activeTab);

  const handleTabChange = (next: ReadinessViewTab) => {
    if (!visibleTabs.some((t) => t.id === next)) return;
    setActiveTab(next);
    setCursor(null);
  };

  const tenantRes = usePilotOpsResource<TenantSummaryResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'tenant-summary'),
    resourceKey: 'wm-o01',
    loader: (t) => fetchTenantSummary(t),
    schema: tenantSummaryResponseSchema,
    previewData: null,
  });

  const vaultRes = usePilotOpsResource<ComplianceVaultResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'compliance-vault'),
    resourceKey: `wm-a01|${cursor ?? ''}`,
    loader: (t) => fetchComplianceVault(t, { limit: 20, cursor }),
    schema: complianceVaultResponseSchema,
    previewData: null,
  });

  const benchRes = usePilotOpsResource<StandbyBenchResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'standby-bench'),
    resourceKey: `wm-c4|${cursor ?? ''}`,
    loader: (t) => fetchStandbyBench(t, { limit: 20, cursor }),
    schema: standbyBenchResponseSchema,
    previewData: null,
  });

  const closeRes = usePilotOpsResource<MonthlyCloseResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'monthly-close'),
    resourceKey: 'wm-e10',
    loader: (t) => fetchMonthlyClose(t),
    schema: monthlyCloseResponseSchema,
    previewData: null,
  });

  const gatesRes = usePilotOpsResource<MarketplaceGatesResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'marketplace-gates'),
    resourceKey: 'wm-m1',
    loader: (t) => fetchMarketplaceGates(t),
    schema: marketplaceGatesResponseSchema,
    previewData: null,
  });

  const ecoRes = usePilotOpsResource<EcoComplianceResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'eco-compliance'),
    resourceKey: 'wm-m4',
    loader: (t) => fetchEcoCompliance(t),
    schema: ecoComplianceResponseSchema,
    previewData: null,
  });

  const activeStatus =
    activeTab === 'tenant-summary'
      ? tenantRes.status
      : activeTab === 'compliance-vault'
        ? vaultRes.status
        : activeTab === 'standby-bench'
          ? benchRes.status
          : activeTab === 'monthly-close'
            ? closeRes.status
            : activeTab === 'marketplace-gates'
              ? gatesRes.status
              : ecoRes.status;

  const isLive = activeStatus === 'live';

  const vaultCols = useMemo<ColumnDef<ComplianceVaultItem, unknown>[]>(
    () => [
      { id: 'docType', header: 'Document Type', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs font-medium text-[#0F172A]">{row.original.docType}</span> },
      { id: 'ref', header: 'Masked Ref', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.refMasked}</span> },
      { id: 'expiry', header: 'Expiry (IST)', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.expiryDate}</span> },
      {
        id: 'istStatus',
        header: 'IST Status',
        enableSorting: false,
        cell: ({ row }) => (
          <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-mono rounded border ${istBadgeClass(row.original.istStatus)}`}>
            {row.original.istStatus}
          </span>
        ),
      },
      { id: 'verif', header: 'Verification', enableSorting: false, cell: ({ row }) => <span className="font-mono text-[11px]">{row.original.verificationStatus}</span> },
      { id: 'created', header: 'Created', enableSorting: false, cell: ({ row }) => <span className="font-mono text-[11px] text-[#475569]">{shortTs(row.original.createdAt)}</span> },
    ],
    []
  );

  const benchCols = useMemo<ColumnDef<StandbyBenchItem, unknown>[]>(
    () => [
      { id: 'label', header: 'Masked Worker Label', enableSorting: false, cell: ({ row }) => <span className="text-xs font-medium text-[#0F172A]">{row.original.workerLabelMasked}</span> },
      { id: 'role', header: 'Role', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.roleName}</span> },
      { id: 'priority', header: 'Priority', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs">{row.original.priorityRank}</span> },
      { id: 'avail', header: 'Availability', enableSorting: false, cell: ({ row }) => <span className="font-mono text-[11px]">{row.original.availabilityStatus}</span> },
      { id: 'claim', header: 'Active Claim', enableSorting: false, cell: ({ row }) => <span className="font-mono text-[11px]">{row.original.activeClaimStatus ?? '—'}</span> },
      { id: 'updated', header: 'Updated', enableSorting: false, cell: ({ row }) => <span className="font-mono text-[11px] text-[#475569]">{shortTs(row.original.updatedAt)}</span> },
    ],
    []
  );

  return (
    <section
      data-testid="readiness-views-panel"
      aria-label="Read-Only Tenant, Compliance Vault, Standby Bench, Monthly Close & Marketplace Gates"
      className="space-y-5"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#0F172A]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#0F172A]">
                Tenant, Vault, Bench &amp; Marketplace Readiness (Read-Only PG16)
              </h2>
            </div>
            <p className="text-xs text-[#475569]">
              Live PostgreSQL read-views over tenant totals, masked agency compliance expiry, standby
              bench claims, monthly close rollups, and marketplace/ECO gates. Zero raw PII or synthetic rows.
            </p>
          </div>
          <span
            data-testid="readiness-views-source-badge"
            className={`inline-flex items-center px-2.5 py-1 text-[11px] font-mono rounded border w-fit ${
              isLive
                ? 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]'
                : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
            }`}
          >
            {isLive ? READINESS_VIEWS_LIVE_BADGE : READINESS_VIEWS_OFFLINE_BADGE}
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Readiness read-view tabs"
          className="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3"
        >
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={activeTab === t.id}
              onClick={() => handleTabChange(t.id)}
              className={`min-h-[44px] px-3 text-xs font-medium rounded-md border ${
                activeTab === t.id
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {!authToken && (
          <div
            role="status"
            className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md p-3 text-xs"
          >
            Sign in with a verified product session to load live PG16 readiness views. Zero synthetic
            rows are substituted offline.
          </div>
        )}
      </div>

      {activeTab === 'tenant-summary' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          <div className="bg-[#EFF6FF] border border-[#BFDBFE] text-[#1E3A8A] rounded-md p-3 text-xs">
            Read-only tenant aggregate summary. New tenant provisioning stays gated pending multi-tenant ops approval.
          </div>
          {tenantRes.status === 'error' && (
            <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-md p-3 text-xs">
              {tenantRes.errorCode}: {tenantRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard label="Buyers" value={tenantRes.status === 'live' && tenantRes.data ? String(tenantRes.data.usersByRole.buyer) : '—'} />
            <MetricCard label="Agencies" value={tenantRes.status === 'live' && tenantRes.data ? String(tenantRes.data.usersByRole.agency) : '—'} />
            <MetricCard label="Workers" value={tenantRes.status === 'live' && tenantRes.data ? String(tenantRes.data.usersByRole.worker) : '—'} />
            <MetricCard label="Admins" value={tenantRes.status === 'live' && tenantRes.data ? String(tenantRes.data.usersByRole.admin) : '—'} />
            <MetricCard label="Bookings" value={tenantRes.status === 'live' && tenantRes.data ? String(tenantRes.data.bookingsCount) : '—'} />
            <MetricCard label="Active Launch Cities" value={tenantRes.status === 'live' && tenantRes.data ? String(tenantRes.data.activeCitiesCount) : '—'} />
            <MetricCard label="Total City Configs" value={tenantRes.status === 'live' && tenantRes.data ? String(tenantRes.data.cityLaunchCount) : '—'} />
          </div>
        </div>
      )}

      {activeTab === 'compliance-vault' && (
        <div className="space-y-3">
          <div className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md p-3 text-xs">
            {vaultRes.status === 'live' && vaultRes.data
              ? vaultRes.data.note
              : 'PAN/binary document verification pending external KYC'}
          </div>
          <DataTableShell
            ariaLabel="Agency compliance vault documents"
            testId="readiness-compliance-vault-table"
            data={vaultRes.status === 'live' && vaultRes.data ? vaultRes.data.items : []}
            columns={vaultCols}
            loading={vaultRes.status === 'loading'}
            error={vaultRes.status === 'error' ? `${vaultRes.errorCode}: ${vaultRes.error}` : null}
            emptyMessage="No masked agency compliance documents recorded in this scope."
            nextCursor={vaultRes.data?.nextCursor ?? null}
            onNextPage={() => vaultRes.data?.nextCursor && setCursor(vaultRes.data.nextCursor)}
            onRefresh={() => {
              setCursor(null);
              vaultRes.reload();
            }}
          />
        </div>
      )}

      {activeTab === 'standby-bench' && (
        <div className="space-y-3">
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard label="Ready" value={benchRes.status === 'live' && benchRes.data ? String(benchRes.data.counts.ready) : '—'} accent="green" />
              <MetricCard label="Assigned" value={benchRes.status === 'live' && benchRes.data ? String(benchRes.data.counts.assigned) : '—'} />
              <MetricCard label="Unavailable" value={benchRes.status === 'live' && benchRes.data ? String(benchRes.data.counts.unavailable) : '—'} />
              <MetricCard label="Active Claims" value={benchRes.status === 'live' && benchRes.data ? String(benchRes.data.counts.activeClaimed) : '—'} />
            </div>
          </div>
          <DataTableShell
            ariaLabel="Agency standby bench and active claims"
            testId="readiness-standby-bench-table"
            data={benchRes.status === 'live' && benchRes.data ? benchRes.data.items : []}
            columns={benchCols}
            loading={benchRes.status === 'loading'}
            error={benchRes.status === 'error' ? `${benchRes.errorCode}: ${benchRes.error}` : null}
            emptyMessage="No standby bench entries found for this scope."
            nextCursor={benchRes.data?.nextCursor ?? null}
            onNextPage={() => benchRes.data?.nextCursor && setCursor(benchRes.data.nextCursor)}
            onRefresh={() => {
              setCursor(null);
              benchRes.reload();
            }}
          />
        </div>
      )}

      {activeTab === 'monthly-close' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          <div className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md p-3 text-xs">
            {closeRes.status === 'live' && closeRes.data
              ? closeRes.data.note
              : 'CA export pack sign-off pending external review'}
          </div>
          {closeRes.status === 'error' && (
            <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-md p-3 text-xs">
              {closeRes.errorCode}: {closeRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricCard
              label="GST Invoices (FY Range)"
              value={
                closeRes.status === 'live' && closeRes.data
                  ? `${closeRes.data.gstInvoices.count} (${closeRes.data.gstInvoices.minFy ?? '—'}–${closeRes.data.gstInvoices.maxFy ?? '—'})`
                  : '—'
              }
            />
            <MetricCard
              label="GST Taxable Total"
              value={closeRes.status === 'live' && closeRes.data ? formatInrPaise(closeRes.data.gstInvoices.taxablePaise) : '—'}
            />
            <MetricCard
              label="GST Tax Total"
              value={closeRes.status === 'live' && closeRes.data ? formatInrPaise(closeRes.data.gstInvoices.gstPaise) : '—'}
            />
            <MetricCard
              label="GST Invoice Grand Total"
              value={closeRes.status === 'live' && closeRes.data ? formatInrPaise(closeRes.data.gstInvoices.totalPaise) : '—'}
            />
            <MetricCard
              label="Adjustment Notes (CN / DN)"
              value={
                closeRes.status === 'live' && closeRes.data
                  ? `${closeRes.data.gstAdjustmentNotes.creditNotes} / ${closeRes.data.gstAdjustmentNotes.debitNotes}`
                  : '—'
              }
            />
            <MetricCard
              label="Shift Closes (Sub/Appr/Disp)"
              value={
                closeRes.status === 'live' && closeRes.data
                  ? `${closeRes.data.financeShiftCloses.submitted} / ${closeRes.data.financeShiftCloses.financeApproved} / ${closeRes.data.financeShiftCloses.disputed}`
                  : '—'
              }
            />
            <MetricCard
              label="Policy Approvals (Appr/Rej)"
              value={
                closeRes.status === 'live' && closeRes.data
                  ? `${closeRes.data.policyApprovals.approved} / ${closeRes.data.policyApprovals.rejected}`
                  : '—'
              }
            />
          </div>
        </div>
      )}

      {activeTab === 'marketplace-gates' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          {gatesRes.status === 'error' && (
            <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-md p-3 text-xs">
              {gatesRes.errorCode}: {gatesRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <MetricCard label="Verified Agency Docs (IST)" value={gatesRes.status === 'live' && gatesRes.data ? String(gatesRes.data.verifiedAgencyDocsCount) : '—'} accent="green" />
            <MetricCard label="Expired Agency Docs (IST)" value={gatesRes.status === 'live' && gatesRes.data ? String(gatesRes.data.expiredAgencyDocsCount) : '—'} />
            <MetricCard label="Active Shift Assignments" value={gatesRes.status === 'live' && gatesRes.data ? String(gatesRes.data.activeAssignmentsCount) : '—'} />
            <MetricCard label="Approved Policies" value={gatesRes.status === 'live' && gatesRes.data ? String(gatesRes.data.approvedPoliciesCount) : '—'} />
            <MetricCard label="Pilot-Enabled Cities" value={gatesRes.status === 'live' && gatesRes.data ? String(gatesRes.data.pilotEnabledCitiesCount) : '—'} />
          </div>
        </div>
      )}

      {activeTab === 'eco-compliance' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          <div className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md p-3 text-xs">
            ECO Principal-vs-Agent determination: <strong>PENDING_EXTERNAL</strong> — external CA legal opinion required before marketplace expansion.
          </div>
          {ecoRes.status === 'error' && (
            <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-md p-3 text-xs">
              {ecoRes.errorCode}: {ecoRes.error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <MetricCard label="Worker Fee Invariant" value={ecoRes.status === 'live' && ecoRes.data ? ecoRes.data.workerFeeInvariant : '—'} accent="green" />
            <MetricCard label="No Self-Referral Check" value={ecoRes.status === 'live' && ecoRes.data ? ecoRes.data.noSelfReferralCheck : '—'} accent="green" />
            <MetricCard
              label="Closed-System Credits Only"
              value={ecoRes.status === 'live' && ecoRes.data ? (ecoRes.data.closedSystemCreditsOnly ? 'YES' : 'NO') : '—'}
              accent="green"
            />
            <MetricCard label="CA Legal Opinion Status" value={ecoRes.status === 'live' && ecoRes.data ? ecoRes.data.caLegalOpinionStatus : '—'} />
            <MetricCard label="Dispute Cases" value={ecoRes.status === 'live' && ecoRes.data ? String(ecoRes.data.disputeCount) : '—'} />
            <MetricCard label="GST Invoices" value={ecoRes.status === 'live' && ecoRes.data ? String(ecoRes.data.invoiceCount) : '—'} />
          </div>
        </div>
      )}
    </section>
  );
}

function MetricCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: 'green';
}) {
  return (
    <div
      className={`border rounded-md p-3 ${
        accent === 'green'
          ? 'border-[#BBF7D0] bg-[#F0FDF4]'
          : 'border-[#E2E8F0] bg-[#F8FAFC]'
      }`}
    >
      <p className="text-[11px] font-mono text-[#64748B] uppercase">{label}</p>
      <p
        className={`text-sm font-semibold mt-1 font-mono break-all ${
          accent === 'green' ? 'text-[#14532D]' : 'text-[#0F172A]'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default ReadinessViewsPanel;
