/**
 * AtithiOps V14.53 — Wave C Marketplace Ops Panel (Lazy-Loaded, Live-First PG16)
 *
 * Tabs: Quotes, Assignments, Compliance Docs, Standby Claims, Audit Log (ADMIN only).
 * Powered by `usePilotOpsResource` + `DataTableShell` (`@tanstack/react-table@8.21.3`).
 * Zero synthetic numbers labeled live: offline/unauth states display honest empty states.
 */
import React, { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Briefcase, FileCheck, Info, ShieldAlert, Users } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import {
  Button,
  MaskedIdentifierChip,
  StatusPill,
  SurfaceCard,
  type StatusPillTone,
} from '../ui';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  MARKETPLACE_LIVE_BADGE,
  MARKETPLACE_OFFLINE_BADGE,
  acceptShiftQuote,
  complianceDocPageSchema,
  fetchComplianceDocs,
  fetchMarketplaceAuditLog,
  fetchShiftQuotes,
  fetchStandbyClaims,
  fetchWorkerAssignments,
  marketplaceAuditPageSchema,
  releaseStandbyClaim,
  releaseWorkerAssignment,
  shiftQuotePageSchema,
  standbyClaimPageSchema,
  workerAssignmentPageSchema,
  type ComplianceDocRecord,
  type KeysetPage,
  type MarketplaceAuditRecord,
  type ShiftQuoteRecord,
  type StandbyClaimRecord,
  type WorkerAssignmentRecord,
} from '../domain/waveCClient';

type MarketTab = 'quotes' | 'assignments' | 'compliance' | 'claims' | 'audit';

export interface MarketplaceOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const STATUS_TONES: Record<string, StatusPillTone> = {
  SENT: 'petrol',
  DRAFT: 'neutral',
  ACCEPTED: 'success',
  ACTIVE: 'success',
  CONFIRMED: 'success',
  VERIFIED: 'success',
  CLAIMED: 'warn',
  PENDING: 'warn',
  EXPIRING_SOON: 'warn',
  RELEASED: 'neutral',
  DECLINED: 'danger',
  EXPIRED: 'danger',
  REJECTED: 'danger',
  CANCELLED: 'danger',
};

function StatusBadge({ value }: { value: string }) {
  return <StatusPill tone={STATUS_TONES[value] ?? 'neutral'} label={value} mono />;
}

export type ComplianceDocDisplayRecord =
  | ComplianceDocRecord
  | (Omit<ComplianceDocRecord, 'tenantId' | 'agencyUserId' | 'refMasked' | 'createdAt'> & {
      tenantId?: string | null;
      agencyUserId?: string | null;
      refMasked?: string | null;
      createdAt?: string | null;
    });

/**
 * Type guard distinguishing full AGENCY/ADMIN compliance records from BUYER privacy projections
 * (which intentionally omit `tenantId`, `agencyUserId`, `refMasked`, and `createdAt`).
 */
export function isFullComplianceDocRecord(
  record: ComplianceDocDisplayRecord | null | undefined
): record is ComplianceDocRecord {
  if (!record || typeof record !== 'object') return false;
  return (
    typeof record.tenantId === 'string' &&
    record.tenantId.trim().length > 0 &&
    typeof record.agencyUserId === 'string' &&
    record.agencyUserId.trim().length > 0 &&
    typeof record.refMasked === 'string' &&
    record.refMasked.trim().length > 0 &&
    typeof record.createdAt === 'string' &&
    record.createdAt.trim().length > 0
  );
}

export function getComplianceDocMaskedRef(
  record: ComplianceDocDisplayRecord | null | undefined
): string | null {
  if (!isFullComplianceDocRecord(record)) {
    if (!record || typeof record !== 'object' || typeof record.refMasked !== 'string') {
      return null;
    }
    const partialTrimmed = record.refMasked.trim();
    return partialTrimmed.length > 0 ? partialTrimmed : null;
  }
  return record.refMasked.trim();
}

export function formatComplianceDocRecordedDate(
  record: ComplianceDocDisplayRecord | null | undefined
): string {
  if (!isFullComplianceDocRecord(record)) {
    if (!record || typeof record !== 'object' || typeof record.createdAt !== 'string') {
      return '—';
    }
    const partialTrimmed = record.createdAt.trim();
    return partialTrimmed.length >= 10
      ? partialTrimmed.slice(0, 10)
      : partialTrimmed.length > 0
        ? partialTrimmed
        : '—';
  }
  return record.createdAt.trim().slice(0, 10);
}

export function buildComplianceColumns<
  T extends ComplianceDocDisplayRecord = ComplianceDocRecord,
>(): ColumnDef<T, unknown>[] {
  return [
    {
      id: 'docType',
      header: 'Document',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="font-medium text-[var(--ao-ink)]">{row.original?.docType ?? '—'}</span>
      ),
    },
    {
      id: 'refMasked',
      header: 'Masked Ref',
      enableSorting: false,
      cell: ({ row }) => {
        const maskedRef = getComplianceDocMaskedRef(row.original);
        return maskedRef ? (
          <MaskedIdentifierChip label="Ref" maskedValue={maskedRef} />
        ) : (
          <span className="text-[var(--ao-muted)]">—</span>
        );
      },
    },
    {
      id: 'expiryDate',
      header: 'Expiry (IST)',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="font-mono tabular-nums text-[var(--ao-ink)]">
          {row.original?.expiryDate ?? '—'}
        </span>
      ),
    },
    {
      id: 'effectiveStatus',
      header: 'Effective Status',
      enableSorting: false,
      cell: ({ row }) => (
        <StatusBadge value={row.original?.effectiveStatus ?? 'PENDING'} />
      ),
    },
    {
      id: 'createdAt',
      header: 'Recorded',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">
          {formatComplianceDocRecordedDate(row.original)}
        </span>
      ),
    },
  ];
}

export function MarketplaceOpsPanel({ authToken, authUser }: MarketplaceOpsPanelProps) {
  const [activeTab, setActiveTab] = useState<MarketTab>('quotes');
  const [sortKey, setSortKey] = useState<string>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const isAdmin = authUser?.role === 'ADMIN';
  const isWorker = authUser?.role === 'WORKER';
  const hasAuth = Boolean(authToken);

  const switchTab = (next: MarketTab) => {
    setActiveTab(next);
    setSortKey('createdAt');
    setSortDir('desc');
    setStatusFilter('');
    setCursor(null);
    setActionMsg(null);
    setActionErr(null);
  };

  const resourceKey = `${authUser?.tenantId ?? 'anon'}:${activeTab}:${sortKey}:${sortDir}:${statusFilter}:${cursor ?? ''}`;

  const quotesRes = usePilotOpsResource<KeysetPage<ShiftQuoteRecord>>({
    authToken: hasAuth && activeTab === 'quotes' && !isWorker ? authToken : null,
    enabled: hasAuth && activeTab === 'quotes' && !isWorker,
    resourceKey,
    loader: (tok) =>
      fetchShiftQuotes(tok, {
        sort: sortKey,
        dir: sortDir,
        limit: 25,
        cursor,
        status: statusFilter || null,
      }),
    schema: shiftQuotePageSchema,
    previewData: null,
  });

  const assignmentsRes = usePilotOpsResource<KeysetPage<WorkerAssignmentRecord>>({
    authToken: hasAuth && activeTab === 'assignments' ? authToken : null,
    enabled: hasAuth && activeTab === 'assignments',
    resourceKey,
    loader: (tok) =>
      fetchWorkerAssignments(tok, {
        sort: sortKey,
        dir: sortDir,
        limit: 25,
        cursor,
      }),
    schema: workerAssignmentPageSchema,
    previewData: null,
  });

  const complianceRes = usePilotOpsResource<KeysetPage<ComplianceDocRecord>>({
    authToken: hasAuth && activeTab === 'compliance' && !isWorker ? authToken : null,
    enabled: hasAuth && activeTab === 'compliance' && !isWorker,
    resourceKey,
    loader: (tok) =>
      fetchComplianceDocs(tok, {
        sort: sortKey,
        dir: sortDir,
        limit: 25,
        cursor,
      }),
    schema: complianceDocPageSchema,
    previewData: null,
  });

  const claimsRes = usePilotOpsResource<KeysetPage<StandbyClaimRecord>>({
    authToken: hasAuth && activeTab === 'claims' && !isWorker ? authToken : null,
    enabled: hasAuth && activeTab === 'claims' && !isWorker,
    resourceKey,
    loader: (tok) =>
      fetchStandbyClaims(tok, {
        sort: sortKey,
        dir: sortDir,
        limit: 25,
        cursor,
      }),
    schema: standbyClaimPageSchema,
    previewData: null,
  });

  const auditRes = usePilotOpsResource<KeysetPage<MarketplaceAuditRecord>>({
    authToken: hasAuth && activeTab === 'audit' && isAdmin ? authToken : null,
    enabled: hasAuth && activeTab === 'audit' && isAdmin,
    resourceKey,
    loader: (tok) =>
      fetchMarketplaceAuditLog(tok, {
        sort: sortKey,
        dir: sortDir,
        limit: 25,
        cursor,
      }),
    schema: marketplaceAuditPageSchema,
    previewData: null,
  });

  const activeState =
    activeTab === 'quotes'
      ? quotesRes
      : activeTab === 'assignments'
        ? assignmentsRes
        : activeTab === 'compliance'
          ? complianceRes
          : activeTab === 'claims'
            ? claimsRes
            : auditRes;

  const isLive = activeState.status === 'live';

  const handleAcceptQuote = async (quoteId: string) => {
    if (!authToken) return;
    setActionErr(null);
    setActionMsg(null);
    setActionBusyId(quoteId);
    try {
      const res = await acceptShiftQuote(quoteId, authToken);
      if (!res.ok) {
        setActionErr(`${res.error} (${res.code})`);
        return;
      }
      setActionMsg(`Accepted quote ${quoteId.slice(0, 8)}.`);
      quotesRes.reload();
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReleaseAssignment = async (assignmentId: string) => {
    if (!authToken) return;
    setActionErr(null);
    setActionMsg(null);
    setActionBusyId(assignmentId);
    try {
      const res = await releaseWorkerAssignment(assignmentId, authToken);
      if (!res.ok) {
        setActionErr(`${res.error} (${res.code})`);
        return;
      }
      setActionMsg(`Released assignment ${assignmentId.slice(0, 8)}.`);
      assignmentsRes.reload();
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReleaseClaim = async (claimId: string) => {
    if (!authToken) return;
    setActionErr(null);
    setActionMsg(null);
    setActionBusyId(claimId);
    try {
      const res = await releaseStandbyClaim(claimId, authToken);
      if (!res.ok) {
        setActionErr(`${res.error} (${res.code})`);
        return;
      }
      setActionMsg(`Released standby claim ${claimId.slice(0, 8)}.`);
      claimsRes.reload();
    } finally {
      setActionBusyId(null);
    }
  };

  const quoteColumns = useMemo<ColumnDef<ShiftQuoteRecord, unknown>[]>(
    () => [
      { id: 'id', header: 'Quote', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.id.slice(0, 8)}</span> },
      { id: 'bookingId', header: 'Booking', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.bookingId.slice(0, 8)}</span> },
      {
        id: 'quotedRatePaise',
        header: 'Rate (₹)',
        enableSorting: true,
        cell: ({ row }) => (
          <span className="font-mono tabular-nums font-medium text-[var(--ao-ink)]">
            ₹{(row.original.quotedRatePaise / 100).toFixed(2)}
          </span>
        ),
      },
      { id: 'headcount', header: 'Seats', enableSorting: false, cell: ({ row }) => <span className="font-mono tabular-nums text-[var(--ao-ink)]">{row.original.headcount}</span> },
      { id: 'status', header: 'Status', enableSorting: true, cell: ({ row }) => <StatusBadge value={row.original.status} /> },
      {
        id: 'createdAt',
        header: 'Created',
        enableSorting: true,
        cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{row.original.createdAt.slice(0, 10)}</span>,
      },
      {
        id: 'actions',
        header: 'Action',
        enableSorting: false,
        cell: ({ row }) => {
          const canAccept =
            (authUser?.role === 'BUYER' || isAdmin) &&
            (row.original.status === 'SENT' || row.original.status === 'DRAFT');
          if (!canAccept) return <span className="text-[var(--ao-muted)]">—</span>;
          return (
            <Button
              variant="primary"
              disabled={actionBusyId === row.original.id}
              onClick={() => void handleAcceptQuote(row.original.id)}
              className="text-xs"
            >
              Accept
            </Button>
          );
        },
      },
    ],
    [authUser?.role, isAdmin, actionBusyId, authToken]
  );

  const assignmentColumns = useMemo<ColumnDef<WorkerAssignmentRecord, unknown>[]>(
    () => [
      { id: 'id', header: 'Assignment', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.id.slice(0, 8)}</span> },
      { id: 'workerUserId', header: 'Worker', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.workerUserId.slice(0, 8)}</span> },
      {
        id: 'shiftStart',
        header: 'Shift Start',
        enableSorting: true,
        cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{row.original.shiftStart.slice(0, 16).replace('T', ' ')}</span>,
      },
      {
        id: 'shiftEnd',
        header: 'Shift End',
        enableSorting: false,
        cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{row.original.shiftEnd.slice(0, 16).replace('T', ' ')}</span>,
      },
      { id: 'status', header: 'Status', enableSorting: true, cell: ({ row }) => <StatusBadge value={row.original.status} /> },
      {
        id: 'createdAt',
        header: 'Created',
        enableSorting: true,
        cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{row.original.createdAt.slice(0, 10)}</span>,
      },
      {
        id: 'actions',
        header: 'Action',
        enableSorting: false,
        cell: ({ row }) => {
          const canRelease =
            (authUser?.role === 'AGENCY' || isAdmin) &&
            (row.original.status === 'ACTIVE' || row.original.status === 'CONFIRMED');
          if (!canRelease) return <span className="text-[var(--ao-muted)]">—</span>;
          return (
            <Button
              variant="secondary"
              disabled={actionBusyId === row.original.id}
              onClick={() => void handleReleaseAssignment(row.original.id)}
              className="text-xs"
            >
              Release
            </Button>
          );
        },
      },
    ],
    [authUser?.role, isAdmin, actionBusyId, authToken]
  );

  const complianceColumns = useMemo<ColumnDef<ComplianceDocRecord, unknown>[]>(
    () => buildComplianceColumns<ComplianceDocRecord>(),
    []
  );

  const claimColumns = useMemo<ColumnDef<StandbyClaimRecord, unknown>[]>(
    () => [
      { id: 'id', header: 'Claim', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.id.slice(0, 8)}</span> },
      { id: 'standbyPoolId', header: 'Standby Row', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.standbyPoolId.slice(0, 8)}</span> },
      { id: 'bookingId', header: 'Booking', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.bookingId.slice(0, 8)}</span> },
      { id: 'status', header: 'Status', enableSorting: true, cell: ({ row }) => <StatusBadge value={row.original.status} /> },
      { id: 'createdAt', header: 'Created', enableSorting: true, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{row.original.createdAt.slice(0, 10)}</span> },
      {
        id: 'actions',
        header: 'Action',
        enableSorting: false,
        cell: ({ row }) => {
          if (row.original.status !== 'CLAIMED') return <span className="text-[var(--ao-muted)]">—</span>;
          return (
            <Button
              variant="secondary"
              disabled={actionBusyId === row.original.id}
              onClick={() => void handleReleaseClaim(row.original.id)}
              className="text-xs"
            >
              Release
            </Button>
          );
        },
      },
    ],
    [actionBusyId, authToken]
  );

  const auditColumns = useMemo<ColumnDef<MarketplaceAuditRecord, unknown>[]>(
    () => [
      { id: 'createdAt', header: 'Timestamp', enableSorting: true, cell: ({ row }) => <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">{row.original.createdAt.slice(0, 19).replace('T', ' ')}</span> },
      { id: 'entityType', header: 'Entity', enableSorting: true, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink)]">{row.original.entityType}</span> },
      { id: 'action', header: 'Action', enableSorting: true, cell: ({ row }) => <span className="font-medium text-[var(--ao-ink)]">{row.original.action}</span> },
      { id: 'entityId', header: 'Entity ID', enableSorting: false, cell: ({ row }) => <span className="font-mono text-xs text-[var(--ao-ink-soft)]">{row.original.entityId.slice(0, 8)}</span> },
    ],
    []
  );

  const tabs: Array<{ id: MarketTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'quotes', label: 'Quotes', icon: Briefcase },
    { id: 'assignments', label: 'Assignments', icon: Users },
    { id: 'compliance', label: 'Compliance Docs', icon: FileCheck },
    { id: 'claims', label: 'Standby Claims', icon: Users },
    { id: 'audit', label: 'Audit Log', icon: ShieldAlert },
  ];

  const handleSort = (nextKey: string, nextDir: 'asc' | 'desc') => {
    setSortKey(nextKey);
    setSortDir(nextDir);
    setCursor(null);
  };

  return (
    <SurfaceCard
      as="section"
      elevation={1}
      data-testid="marketplace-ops-panel"
      aria-labelledby="marketplace-ops-title"
      className="space-y-4"
    >
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--ao-border)] pb-4">
        <div>
          <h2 id="marketplace-ops-title" className="text-lg font-semibold text-[var(--ao-ink)]">
            Marketplace Ops (Wave C)
          </h2>
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Keyset-paginated PG16 quotes, GiST overlap-guarded assignments, masked compliance docs, standby claims &amp; audit log.
          </p>
        </div>
        <span data-testid="marketplace-mode-badge" className="inline-flex w-fit">
          <StatusPill
            tone={isLive ? 'success' : 'warn'}
            label={isLive ? MARKETPLACE_LIVE_BADGE : MARKETPLACE_OFFLINE_BADGE}
            mono
          />
        </span>
      </header>

      <div
        role="tablist"
        aria-label="Marketplace Operations Tabs"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[var(--ao-border)]"
      >
        {tabs.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`market-tab-${id}`}
              onClick={() => switchTab(id)}
              className={`ao-focus min-h-11 px-3 py-2 inline-flex items-center gap-1.5 text-xs font-medium rounded-t-[var(--ao-radius-md)] border-b-2 whitespace-nowrap shrink-0 ${
                active
                  ? 'border-[var(--ao-petrol)] text-[var(--ao-petrol)] bg-[var(--ao-petrol-tint)]'
                  : 'border-transparent text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {!hasAuth && (
        <div
          role="note"
          className="flex items-start gap-2.5 px-3 py-3 bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink)]"
        >
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
          <span>{MARKETPLACE_OFFLINE_BADGE}. No live records are fabricated while signed out.</span>
        </div>
      )}

      {hasAuth && activeTab === 'audit' && !isAdmin && (
        <div
          role="note"
          className="px-3 py-3 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
        >
          Audit log requires an ADMIN session.
        </div>
      )}

      {actionMsg && (
        <div role="status" className="px-3 py-2 bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-success-fg)]">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div role="alert" className="px-3 py-2 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]">
          {actionErr}
        </div>
      )}

      {activeTab === 'quotes' && (
        <DataTableShell
          testId="marketplace-quotes-table"
          ariaLabel="Shift Quotes"
          data={quotesRes.data?.items ?? []}
          columns={quoteColumns}
          loading={quotesRes.status === 'loading'}
          error={quotesRes.status === 'error' ? quotesRes.error : null}
          emptyMessage={hasAuth ? 'No shift quotes recorded yet.' : 'Sign in to load live PG16 shift quotes.'}
          sortKey={sortKey}
          sortDir={sortDir}
          onSortChange={handleSort}
          filterValue={statusFilter}
          filterLabel="Quote status"
          filterOptions={[
            { value: 'SENT', label: 'SENT' },
            { value: 'ACCEPTED', label: 'ACCEPTED' },
            { value: 'DECLINED', label: 'DECLINED' },
            { value: 'EXPIRED', label: 'EXPIRED' },
          ]}
          onFilterChange={(v) => {
            setStatusFilter(v);
            setCursor(null);
          }}
          nextCursor={quotesRes.data?.nextCursor ?? null}
          onNextPage={() => setCursor(quotesRes.data?.nextCursor ?? null)}
          onRefresh={hasAuth ? quotesRes.reload : undefined}
        />
      )}

      {activeTab === 'assignments' && (
        <DataTableShell
          testId="marketplace-assignments-table"
          ariaLabel="Worker Shift Assignments"
          data={assignmentsRes.data?.items ?? []}
          columns={assignmentColumns}
          loading={assignmentsRes.status === 'loading'}
          error={assignmentsRes.status === 'error' ? assignmentsRes.error : null}
          emptyMessage={hasAuth ? 'No shift assignments recorded yet.' : 'Sign in to load live PG16 assignments.'}
          sortKey={sortKey}
          sortDir={sortDir}
          onSortChange={handleSort}
          nextCursor={assignmentsRes.data?.nextCursor ?? null}
          onNextPage={() => setCursor(assignmentsRes.data?.nextCursor ?? null)}
          onRefresh={hasAuth ? assignmentsRes.reload : undefined}
        />
      )}

      {activeTab === 'compliance' && (
        <DataTableShell
          testId="marketplace-compliance-table"
          ariaLabel="Agency Compliance Documents"
          data={complianceRes.data?.items ?? []}
          columns={complianceColumns}
          loading={complianceRes.status === 'loading'}
          error={complianceRes.status === 'error' ? complianceRes.error : null}
          emptyMessage={hasAuth ? 'No agency compliance documents recorded yet.' : 'Sign in to load masked compliance documents.'}
          sortKey={sortKey}
          sortDir={sortDir}
          onSortChange={handleSort}
          nextCursor={complianceRes.data?.nextCursor ?? null}
          onNextPage={() => setCursor(complianceRes.data?.nextCursor ?? null)}
          onRefresh={hasAuth ? complianceRes.reload : undefined}
        />
      )}

      {activeTab === 'claims' && (
        <DataTableShell
          testId="marketplace-claims-table"
          ariaLabel="Standby Claims"
          data={claimsRes.data?.items ?? []}
          columns={claimColumns}
          loading={claimsRes.status === 'loading'}
          error={claimsRes.status === 'error' ? claimsRes.error : null}
          emptyMessage={hasAuth ? 'No standby claims recorded yet.' : 'Sign in to load live standby claims.'}
          sortKey={sortKey}
          sortDir={sortDir}
          onSortChange={handleSort}
          nextCursor={claimsRes.data?.nextCursor ?? null}
          onNextPage={() => setCursor(claimsRes.data?.nextCursor ?? null)}
          onRefresh={hasAuth ? claimsRes.reload : undefined}
        />
      )}

      {activeTab === 'audit' && (
        <DataTableShell
          testId="marketplace-audit-table"
          ariaLabel="Marketplace Audit Log"
          data={auditRes.data?.items ?? []}
          columns={auditColumns}
          loading={auditRes.status === 'loading'}
          error={auditRes.status === 'error' ? auditRes.error : null}
          emptyMessage={hasAuth && isAdmin ? 'No audit events recorded yet.' : 'Sign in as Admin to inspect audit log.'}
          sortKey={sortKey}
          sortDir={sortDir}
          onSortChange={handleSort}
          nextCursor={auditRes.data?.nextCursor ?? null}
          onNextPage={() => setCursor(auditRes.data?.nextCursor ?? null)}
          onRefresh={hasAuth && isAdmin ? auditRes.reload : undefined}
        />
      )}
    </SurfaceCard>
  );
}

export default MarketplaceOpsPanel;
