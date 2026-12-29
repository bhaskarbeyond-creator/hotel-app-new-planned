/**
 * AtithiOps V14.64 — Wave M Read-Only Readiness Views Panel
 * (`O-01`, `A-01`, `C4`, `E-10`, `M1`, `M4`).
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge, zero synthetic rows.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ShieldCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import {
  MaskedIdentifierChip,
  StatusPill,
  SurfaceCard,
  type StatusPillTone,
} from '../ui';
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

function istPillTone(state: ComplianceVaultItem['istStatus']): StatusPillTone {
  if (state === 'EXPIRED') return 'danger';
  if (state === 'EXPIRING_SOON') return 'warn';
  return 'success';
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
      {
        id: 'docType',
        header: 'Document Type',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium text-[var(--ao-ink)]">
            {row.original.docType}
          </span>
        ),
      },
      {
        id: 'ref',
        header: 'Masked Ref',
        enableSorting: false,
        cell: ({ row }) => (
          <MaskedIdentifierChip label="Ref" maskedValue={row.original.refMasked} />
        ),
      },
      {
        id: 'expiry',
        header: 'Expiry (IST)',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.expiryDate}
          </span>
        ),
      },
      {
        id: 'istStatus',
        header: 'IST Status',
        enableSorting: false,
        cell: ({ row }) => (
          <StatusPill
            tone={istPillTone(row.original.istStatus)}
            label={row.original.istStatus}
            mono
          />
        ),
      },
      {
        id: 'verif',
        header: 'Verification',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-[var(--ao-ink-soft)]">
            {row.original.verificationStatus}
          </span>
        ),
      },
      {
        id: 'created',
        header: 'Created',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[11px] text-[var(--ao-muted)]">
            {shortTs(row.original.createdAt)}
          </span>
        ),
      },
    ],
    []
  );

  const benchCols = useMemo<ColumnDef<StandbyBenchItem, unknown>[]>(
    () => [
      {
        id: 'label',
        header: 'Masked Worker Label',
        enableSorting: false,
        cell: ({ row }) => (
          <MaskedIdentifierChip label="Worker" maskedValue={row.original.workerLabelMasked} />
        ),
      },
      {
        id: 'role',
        header: 'Role',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--ao-ink)]">{row.original.roleName}</span>
        ),
      },
      {
        id: 'priority',
        header: 'Priority',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.priorityRank}
          </span>
        ),
      },
      {
        id: 'avail',
        header: 'Availability',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-[var(--ao-ink-soft)]">
            {row.original.availabilityStatus}
          </span>
        ),
      },
      {
        id: 'claim',
        header: 'Active Claim',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono text-[11px] text-[var(--ao-ink-soft)]">
            {row.original.activeClaimStatus ?? '—'}
          </span>
        ),
      },
      {
        id: 'updated',
        header: 'Updated',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[11px] text-[var(--ao-muted)]">
            {shortTs(row.original.updatedAt)}
          </span>
        ),
      },
    ],
    []
  );

  return (
    <section
      data-testid="readiness-views-panel"
      aria-label="Read-Only Tenant, Compliance Vault, Standby Bench, Monthly Close & Marketplace Gates"
      className="space-y-5"
    >
      <SurfaceCard padding="md" elevation={1} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--ao-petrol)]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[var(--ao-ink)]">
                Tenant, Vault, Bench &amp; Marketplace Readiness (Read-Only PG16)
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-muted)]">
              Live PostgreSQL read-views over tenant totals, masked agency compliance expiry, standby
              bench claims, monthly close rollups, and marketplace/ECO gates. Zero raw PII or synthetic rows.
            </p>
          </div>
          <span data-testid="readiness-views-source-badge" className="inline-flex w-fit">
            <StatusPill
              tone={isLive ? 'success' : 'warn'}
              label={isLive ? READINESS_VIEWS_LIVE_BADGE : READINESS_VIEWS_OFFLINE_BADGE}
              showDot
              mono
            />
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Readiness read-view tabs"
          className="flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
        >
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={activeTab === t.id}
              onClick={() => handleTabChange(t.id)}
              className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-md)] border transition-colors ${
                activeTab === t.id
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {!authToken && (
          <div
            role="status"
            className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            Sign in with a verified product session to load live PG16 readiness views. Zero synthetic
            rows are substituted offline.
          </div>
        )}
      </SurfaceCard>

      {activeTab === 'tenant-summary' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          <div className="bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] text-[var(--ao-petrol-dark)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            Read-only tenant aggregate summary. New tenant provisioning stays gated pending multi-tenant ops approval.
          </div>
          {tenantRes.status === 'error' && (
            <div
              role="alert"
              className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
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
        </SurfaceCard>
      )}

      {activeTab === 'compliance-vault' && (
        <div className="space-y-3">
          <div
            data-testid="vault-masked-metadata-notice"
            className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
          >
            <p>
              {vaultRes.status === 'live' && vaultRes.data
                ? vaultRes.data.note
                : 'PAN/binary document verification pending external KYC'}
            </p>
            <p className="mt-1">
              Masked licence metadata is stored for record-keeping only and does not constitute independently verified statutory compliance.
            </p>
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
          <SurfaceCard padding="sm" elevation={1}>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <MetricCard label="Ready" value={benchRes.status === 'live' && benchRes.data ? String(benchRes.data.counts.ready) : '—'} accent="green" />
              <MetricCard label="Assigned" value={benchRes.status === 'live' && benchRes.data ? String(benchRes.data.counts.assigned) : '—'} />
              <MetricCard label="Unavailable" value={benchRes.status === 'live' && benchRes.data ? String(benchRes.data.counts.unavailable) : '—'} />
              <MetricCard label="Active Claims" value={benchRes.status === 'live' && benchRes.data ? String(benchRes.data.counts.activeClaimed) : '—'} />
            </div>
          </SurfaceCard>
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
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            {closeRes.status === 'live' && closeRes.data
              ? closeRes.data.note
              : 'CA export pack sign-off pending external review'}
          </div>
          {closeRes.status === 'error' && (
            <div
              role="alert"
              className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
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
        </SurfaceCard>
      )}

      {activeTab === 'marketplace-gates' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          {gatesRes.status === 'error' && (
            <div
              role="alert"
              className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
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
        </SurfaceCard>
      )}

      {activeTab === 'eco-compliance' && (
        <SurfaceCard padding="md" elevation={1} className="space-y-4">
          <div className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs">
            ECO Principal-vs-Agent determination: <strong>PENDING_EXTERNAL</strong> — external CA legal opinion required before marketplace expansion.
          </div>
          {ecoRes.status === 'error' && (
            <div
              role="alert"
              className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] p-3 text-xs"
            >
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
        </SurfaceCard>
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
      className={`border rounded-[var(--ao-radius-md)] p-3 ${
        accent === 'green'
          ? 'border-[var(--ao-success-border)] bg-[var(--ao-success-bg)]'
          : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]'
      }`}
    >
      <p className="text-[11px] font-mono text-[var(--ao-muted)] uppercase">{label}</p>
      <p
        className={`text-sm font-semibold mt-1 font-mono tabular-nums break-all ${
          accent === 'green' ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-ink)]'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default ReadinessViewsPanel;
