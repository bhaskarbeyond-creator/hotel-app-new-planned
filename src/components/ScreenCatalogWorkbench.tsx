/**
 * Lazy Canonical Screens Catalog Workbench
 *
 * Reads all canonical entries directly from src/data/screenRegistry.ts and maps
 * every entry to one of the 6 reusable enterprise archetypes plus a live 17-state
 * switcher backed by src/components/AppStates.tsx.
 *
 * Strictly preview-only — zero live database writes or fake persistence confirmations.
 */
import React, { Suspense, lazy, useMemo, useState } from 'react';
import { Info, Layers, Search } from 'lucide-react';
import type { ClientSessionUser } from '../domain/productApiClient';
import type { ShellAuthScreenId } from './ShellAuthOpsPanel';
import type { FinalSixScreenId } from './FinalSixOpsPanel';
import {
  SCREEN_REGISTRY,
  UNIVERSAL_17_STATES,
  getScreenRegistrySummary,
  type ScreenPriority,
  type ScreenRegistryEntry,
  type ScreenStatus,
  type ScreenWave,
  type UniversalStateSpec,
} from '../data/screenRegistry';
import {
  ApprovalQueuePage,
  DataTablePage,
  DetailWorkspacePage,
  FieldMobileFlow,
  FormFlowPage,
  KpiDashboardPage,
  type ApprovalQueueItem,
  type DashboardPeriod,
  type DataTableColumn,
} from './archetypes';
import {
  ConflictBanner,
  DocumentExpiredCard,
  EmptyState,
  ErrorBanner,
  ForbiddenCard,
  LoadingSkeleton,
  MaintenanceBanner,
  OfflineBanner,
  OtpCooldownTimer,
  PartialSuccessPanel,
  PrepaidExhaustedCard,
  RateLimitBanner,
  SessionExpiryDraftBar,
  StaleDataChip,
  SuccessToast,
  UnauthenticatedCard,
  ZeroResultsCard,
} from './AppStates';

const LazyShellAuthOpsPanel = lazy(() => import('./ShellAuthOpsPanel'));
const WAVE_R_SCREEN_IDS = new Set<string>(['X-01', 'X-02', 'X-03', 'X-04', 'A1', 'A2', 'A3', 'A4']);
const LazyFinalSixOpsPanel = lazy(() => import('./FinalSixOpsPanel'));
const WAVE_S_SCREEN_IDS = new Set<string>(['W-06', 'C10', 'M2', 'M3', 'L2', 'I2']);
const LazyAdminControlsPanel = lazy(() => import('./AdminControlsPanel'));
const WAVE_U_SCREEN_IDS = new Set<string>(['O-01']);
const LazyTeamLeadOpsPanel = lazy(() => import('./TeamLeadOpsPanel'));
const WAVE_X_SCREEN_IDS = new Set<string>(['B13', 'B4', 'O-02', 'W-10']);

export type ArchetypeKind =
  | 'DataTablePage'
  | 'FormFlowPage'
  | 'DetailWorkspacePage'
  | 'ApprovalQueuePage'
  | 'KpiDashboardPage'
  | 'FieldMobileFlow';

const APPROVAL_IDS = new Set([
  'O-06',
  'E-05',
  'E-06',
  'E1',
  'E2',
  'E4',
  'D4',
  'W-09',
  'L2',
  'J2',
  'A-01',
  'C6',
  'B7',
  'B8',
]);

const FORM_IDS = new Set([
  'A1',
  'A2',
  'A4',
  'B-00',
  'B-01',
  'B-02',
  'B-03',
  'B-04',
  'B2',
  'B3',
  'B12',
  'A-00',
  'A-02',
  'A-03',
  'W-05',
  'L1',
  'C9',
  'I2',
  'I3',
  'D1',
  'E-09',
]);

const DASHBOARD_IDS = new Set([
  'O-00',
  'O-04',
  'B1',
  'B9',
  'B11',
  'B13',
  'C1',
  'C8',
  'E-01',
  'E-02',
  'E-03',
  'E-07',
  'E-11',
  'E12',
  'W-08',
  'M1',
  'M3',
  'G5',
  'DS-X01',
  'DS-X02',
]);

const DETAIL_IDS = new Set([
  'X-01',
  'X-02',
  'X-03',
  'X-04',
  'O1',
  'O-03',
  'O-08',
  'O-09',
  'B-05',
  'W-02',
  'W-03',
  'E-10',
  'D2',
  'D3',
  'D5',
  'F3',
  'F4',
  'G4',
  'J1',
  'M4',
  'L3',
]);

/**
 * Pure deterministic mapping from any canonical screen entry to one of the 6 enterprise archetypes.
 */
export function resolveArchetypeForScreen(entry: ScreenRegistryEntry): ArchetypeKind {
  if (APPROVAL_IDS.has(entry.id)) return 'ApprovalQueuePage';
  if (FORM_IDS.has(entry.id)) return 'FormFlowPage';
  if (DASHBOARD_IDS.has(entry.id)) return 'KpiDashboardPage';
  if (DETAIL_IDS.has(entry.id)) return 'DetailWorkspacePage';
  if (entry.module === 'worker-portal' || entry.module === 'shift-comms') return 'FieldMobileFlow';
  return 'DataTablePage';
}

const STATUS_BADGE_CLASSES: Record<ScreenStatus, string> = {
  API_READY: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#93C5FD]',
  SPEC_TAB_PREVIEW: 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]',
  WIREFRAME_SPEC: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
  MISSING: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]',
};

interface SyntheticRow {
  id: string;
  reference: string;
  label: string;
  owner: string;
  status: string;
  updatedAt: string;
}

function buildSyntheticRows(screen: ScreenRegistryEntry): SyntheticRow[] {
  return [
    {
      id: `${screen.id}-01`,
      reference: `REF-${screen.id}-101`,
      label: `${screen.title} — Primary Pilot Record`,
      owner: `${screen.module} · VIZ`,
      status: 'PREVIEW_DRAFT',
      updatedAt: '2026-12-26 14:20 IST',
    },
    {
      id: `${screen.id}-02`,
      reference: `REF-${screen.id}-102`,
      label: `${screen.title} — Pending Review Item`,
      owner: `${screen.module} · HYD`,
      status: 'AWAITING_SERVER',
      updatedAt: '2026-12-26 12:05 IST',
    },
    {
      id: `${screen.id}-03`,
      reference: `REF-${screen.id}-103`,
      label: `${screen.title} — Historical Audit Snapshot`,
      owner: `${screen.module} · VIZ`,
      status: 'SYNTHETIC_SAMPLE',
      updatedAt: '2026-12-25 19:40 IST',
    },
  ];
}

function buildSyntheticApprovals(screen: ScreenRegistryEntry): ApprovalQueueItem[] {
  return [
    {
      id: `${screen.id}-AP-1`,
      title: `${screen.title} · Request #1 (Preview)`,
      referenceCode: `${screen.id}-2026-001`,
      submittedBy: 'requester@pilot.demo',
      submittedAt: '2026-12-26 15:10 IST',
      amountLabel: 'Preview item',
      evidenceSummary:
        'Synthetic dossier for interactive review only. No live database write or statutory filing occurs from this preview screen.',
    },
    {
      id: `${screen.id}-AP-2`,
      title: `${screen.title} · Self-Submitted Guard Example`,
      referenceCode: `${screen.id}-2026-002`,
      submittedBy: 'catalog-preview-reviewer',
      submittedAt: '2026-12-26 13:45 IST',
      amountLabel: 'Maker-checker',
      evidenceSummary:
        'Demonstrates maker-checker separation: the submitting actor cannot approve or reject their own request.',
    },
  ];
}

function renderUniversalStatePreview(
  stateId: UniversalStateSpec['id'],
  screen: ScreenRegistryEntry,
  onClearState: () => void
) {
  switch (stateId) {
    case 'empty':
      return (
        <EmptyState
          title={`No records yet for ${screen.id}`}
          description={`Preview empty state for ${screen.title}. Return to the interactive archetype view to inspect sample preview controls.`}
          actionLabel="Return to Preview"
          onAction={onClearState}
        />
      );
    case 'loading':
      return <LoadingSkeleton rows={3} label={`Loading ${screen.title} preview…`} />;
    case 'error-500':
      return (
        <ErrorBanner
          title="Server error (500)"
          message={`Safe reference REF-${screen.id}-500. Internal details are redacted.`}
          onRetry={onClearState}
        />
      );
    case 'offline':
      return <OfflineBanner />;
    case '401-unauth':
      return (
        <UnauthenticatedCard
          title="Authentication required (401)"
          message={`Sign in to access live tenant-scoped data for ${screen.id}.`}
          actionLabel="Return to Preview"
          onAction={onClearState}
        />
      );
    case '403-forbidden':
      return (
        <ForbiddenCard
          roleLabel="PREVIEW_VIEWER"
          message={`Your role cannot mutate records on ${screen.id} (${screen.title}).`}
        />
      );
    case '409-conflict':
      return (
        <ConflictBanner
          message={`Version mismatch on ${screen.id} (row_version changed). Refresh before continuing.`}
          onRefresh={onClearState}
        />
      );
    case '429-rate-limited':
      return <RateLimitBanner retryAfterSec={30} />;
    case '503-maintenance':
      return <MaintenanceBanner />;
    case 'stale-data':
      return (
        <div className="p-4 bg-white border border-[#E2E8F0] rounded-md">
          <StaleDataChip lastSyncedLabel="12m ago (preview)" onRefresh={onClearState} />
        </div>
      );
    case 'partial-success':
      return (
        <PartialSuccessPanel
          succeededCount={8}
          failedCount={2}
          summary={`Preview batch summary for ${screen.id}: 2 rows require review before retry.`}
          onRetryFailed={onClearState}
        />
      );
    case 'session-expiry-with-draft':
      return (
        <SessionExpiryDraftBar
          draftLabel={`unsaved draft on ${screen.id}`}
          onRestore={onClearState}
          onDiscard={onClearState}
        />
      );
    case 'prepaid-exhausted-mid-flow':
      return (
        <PrepaidExhaustedCard
          availableLabel="₹0"
          requiredLabel="₹12,000"
          onTopUp={onClearState}
        />
      );
    case 'document-expired-block':
      return (
        <DocumentExpiredCard
          documentName={`Compliance Document (${screen.id})`}
          expiredOn="2026-10-31"
          onUpload={onClearState}
        />
      );
    case 'success-toast':
      return (
        <SuccessToast
          message={`Preview check acknowledged for ${screen.id} — no server persistence occurred.`}
          onDismiss={onClearState}
        />
      );
    case 'zero-results-search':
      return <ZeroResultsCard query={screen.id} onReset={onClearState} />;
    case 'otp-cooldown':
      return (
        <div className="p-4 bg-white border border-[#E2E8F0] rounded-md">
          <OtpCooldownTimer secondsRemaining={45} onResend={onClearState} />
        </div>
      );
  }
}

export interface ScreenCatalogWorkbenchProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

export function ScreenCatalogWorkbench({ authToken = null, authUser = null }: ScreenCatalogWorkbenchProps = {}) {
  const summary = useMemo(() => getScreenRegistrySummary(), []);
  const modules = useMemo(
    () => Array.from(new Set(SCREEN_REGISTRY.map((s) => s.module))).sort(),
    []
  );

  const [query, setQuery] = useState('');
  const [waveFilter, setWaveFilter] = useState<'ALL' | ScreenWave>('ALL');
  const [moduleFilter, setModuleFilter] = useState<string>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | ScreenPriority>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ScreenStatus>('ALL');
  const [selectedId, setSelectedId] = useState<string>('O-01');
  const [statePreview, setStatePreview] = useState<'NORMAL' | UniversalStateSpec['id']>('NORMAL');
  const [previewNote, setPreviewNote] = useState<string | null>(null);

  // Local interactive archetype state (reset cleanly when switching screen)
  const [period, setPeriod] = useState<DashboardPeriod>('30d');
  const [formTitle, setFormTitle] = useState('');
  const [formScope, setFormScope] = useState('VIZ_PILOT_001');
  const [formNotes, setFormNotes] = useState('');
  const [dismissedApprovals, setDismissedApprovals] = useState<Set<string>>(new Set());

  const filteredScreens = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SCREEN_REGISTRY.filter((entry) => {
      if (waveFilter !== 'ALL' && entry.wave !== waveFilter) return false;
      if (moduleFilter !== 'ALL' && entry.module !== moduleFilter) return false;
      if (priorityFilter !== 'ALL' && entry.priority !== priorityFilter) return false;
      if (statusFilter !== 'ALL' && entry.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = `${entry.id} ${entry.title} ${entry.module} ${entry.wave} ${entry.priority} ${entry.status} ${(entry.apiRefs ?? []).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [query, waveFilter, moduleFilter, priorityFilter, statusFilter]);

  const selectedScreen = useMemo(
    () =>
      SCREEN_REGISTRY.find((s) => s.id === selectedId) ??
      filteredScreens[0] ??
      SCREEN_REGISTRY[0],
    [selectedId, filteredScreens]
  );

  const selectedArchetype = resolveArchetypeForScreen(selectedScreen);

  const syntheticRows = useMemo(() => buildSyntheticRows(selectedScreen), [selectedScreen]);
  const approvalItems = useMemo(
    () =>
      buildSyntheticApprovals(selectedScreen).filter((item) => !dismissedApprovals.has(item.id)),
    [selectedScreen, dismissedApprovals]
  );

  const tableColumns = useMemo<ReadonlyArray<DataTableColumn<SyntheticRow>>>(
    () => [
      {
        key: 'reference',
        header: 'Ref',
        csvValue: (r) => r.reference,
        render: (r) => <span className="font-mono text-xs text-[#475569]">{r.reference}</span>,
      },
      {
        key: 'label',
        header: 'Record',
        csvValue: (r) => r.label,
        render: (r) => <span className="text-xs font-medium text-[#0F172A]">{r.label}</span>,
      },
      {
        key: 'owner',
        header: 'Scope',
        csvValue: (r) => r.owner,
        render: (r) => <span className="font-mono text-xs text-[#334155]">{r.owner}</span>,
      },
      {
        key: 'status',
        header: 'Status',
        csvValue: (r) => r.status,
        render: (r) => <span className="font-mono text-[11px] text-[#475569]">{r.status}</span>,
      },
      {
        key: 'updatedAt',
        header: 'Updated',
        align: 'right',
        csvValue: (r) => r.updatedAt,
        render: (r) => (
          <span className="font-mono text-xs text-[#475569] tabular-nums whitespace-nowrap">
            {r.updatedAt}
          </span>
        ),
      },
    ],
    []
  );

  const handleSelectScreen = (id: string) => {
    setSelectedId(id);
    setStatePreview('NORMAL');
    setPreviewNote(null);
    setFormTitle('');
    setFormNotes('');
  };

  const resetFilters = () => {
    setQuery('');
    setWaveFilter('ALL');
    setModuleFilter('ALL');
    setPriorityFilter('ALL');
    setStatusFilter('ALL');
  };

  const hasActiveFilters =
    query.trim() !== '' ||
    waveFilter !== 'ALL' ||
    moduleFilter !== 'ALL' ||
    priorityFilter !== 'ALL' ||
    statusFilter !== 'ALL';

  return (
    <section
      data-testid="screen-catalog-workbench"
      aria-labelledby="catalog-workbench-title"
      className="space-y-5"
    >
      {/* Header & Honest Coverage Strip */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
          <div>
            <h2
              id="catalog-workbench-title"
              className="text-lg font-semibold text-[#0F172A] flex items-center gap-2"
            >
              <Layers className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>All {summary.total} Canonical Screens Workbench</span>
            </h2>
            <p className="text-xs text-[#475569] mt-0.5 tabular-nums">
              {summary.total} Total ({summary.operationalTotal} Operational ·{' '}
              {summary.designSystemCount} Design System) · {summary.apiReady} API Ready (
              {summary.apiReadyOperationalPct}% operational) · {summary.specTabPreview} Preview ·{' '}
              {summary.wireframeSpec} Wireframe Spec ·{' '}
              <strong data-testid="catalog-missing-count" className="text-[#0F172A]">
                {summary.missing} Missing
              </strong>
            </p>
          </div>
          <span className="text-xs font-mono text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1 rounded w-fit">
            {summary.lastWave} · INTERACTIVE PREVIEW
          </span>
        </div>

        <div
          role="note"
          className="flex items-start gap-2.5 px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md text-xs text-[#1E3A8A]"
        >
          <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Interactive Archetype Preview — no live database writes on this preview surface. Select
            any canonical screen below to inspect its mapped enterprise archetype and test all 17
            universal UX states.
          </span>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="sm:col-span-2 lg:col-span-2 space-y-1">
            <label htmlFor="catalog-search" className="block text-xs font-medium text-[#334155]">
              Search Screens
            </label>
            <div className="relative">
              <Search
                className="h-4 w-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="catalog-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ID (e.g. L2, O-01, E-08), title, or API…"
                className="w-full min-h-11 pl-9 pr-3 py-2 text-xs text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="catalog-wave" className="block text-xs font-medium text-[#334155]">
              Wave
            </label>
            <select
              id="catalog-wave"
              value={waveFilter}
              onChange={(e) => setWaveFilter(e.target.value as 'ALL' | ScreenWave)}
              className="w-full min-h-11 px-2.5 py-2 text-xs text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              <option value="ALL">All Waves</option>
              {(['W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6'] as const).map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="catalog-module" className="block text-xs font-medium text-[#334155]">
              Module / Product
            </label>
            <select
              id="catalog-module"
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="w-full min-h-11 px-2.5 py-2 text-xs text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              <option value="ALL">All Modules</option>
              {modules.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="catalog-priority" className="block text-xs font-medium text-[#334155]">
              Priority
            </label>
            <select
              id="catalog-priority"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as 'ALL' | ScreenPriority)}
              className="w-full min-h-11 px-2.5 py-2 text-xs text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              <option value="ALL">All Priorities</option>
              <option value="P0">P0</option>
              <option value="P1">P1</option>
              <option value="P2">P2</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="catalog-status" className="block text-xs font-medium text-[#334155]">
              Status
            </label>
            <select
              id="catalog-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ScreenStatus)}
              className="w-full min-h-11 px-2.5 py-2 text-xs text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              <option value="ALL">All Statuses</option>
              <option value="API_READY">API_READY</option>
              <option value="SPEC_TAB_PREVIEW">SPEC_TAB_PREVIEW</option>
              <option value="WIREFRAME_SPEC">WIREFRAME_SPEC</option>
              <option value="MISSING">MISSING</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
          <span className="tabular-nums">
            Showing <strong className="text-[#0F172A]">{filteredScreens.length}</strong> of{' '}
            {summary.total} screens
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-11 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Main Split View: Screen Index + Live Archetype Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Filterable Canonical List */}
        <div
          aria-label="Canonical screen directory"
          className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden"
        >
          <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-medium text-[#475569]">
            Canonical Registry ({filteredScreens.length})
          </div>
          {filteredScreens.length === 0 ? (
            <div className="p-4">
              <ZeroResultsCard query={query} onReset={resetFilters} />
            </div>
          ) : (
            <ul className="divide-y divide-[#E2E8F0] max-h-[640px] overflow-y-auto">
              {filteredScreens.map((entry) => {
                const isSelected = entry.id === selectedScreen.id;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      data-testid={`catalog-screen-${entry.id}`}
                      aria-pressed={isSelected}
                      onClick={() => handleSelectScreen(entry.id)}
                      className={`w-full text-left px-4 py-3 min-h-11 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1D4ED8] ${
                        isSelected ? 'bg-[#EFF6FF]' : 'bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-[#0F172A]">
                          {entry.id}
                        </span>
                        <span className="text-[11px] font-mono text-[#475569]">
                          {entry.wave} · {entry.priority} · {entry.status}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-[#334155] leading-snug">{entry.title}</div>
                      <div className="mt-1 text-[11px] text-[#64748B]">
                        {entry.module} · {resolveArchetypeForScreen(entry)}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Right: Interactive Archetype Preview Workspace */}
        <div
          data-testid="catalog-preview-pane"
          aria-live="polite"
          className="lg:col-span-8 space-y-4"
        >
          {/* Selected Screen Metadata + 17-State Switcher */}
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#475569]">
                  <span data-testid="catalog-selected-id" className="font-semibold text-[#0F172A]">
                    {selectedScreen.id}
                  </span>
                  <span>·</span>
                  <span>{selectedScreen.wave}</span>
                  <span>·</span>
                  <span>{selectedScreen.module}</span>
                  <span>·</span>
                  <span>{selectedScreen.priority}</span>
                </div>
                <h3
                  data-testid="catalog-selected-title"
                  className="text-base font-semibold text-[#0F172A]"
                >
                  {selectedScreen.title}
                </h3>
                <p className="text-xs text-[#475569]">
                  Archetype: <span className="font-mono text-[#0F172A]">{selectedArchetype}</span>
                  {selectedScreen.apiRefs && selectedScreen.apiRefs.length > 0 && (
                    <>
                      {' '}
                      · API:{' '}
                      <span className="font-mono text-[#1E3A8A]">
                        {selectedScreen.apiRefs.join(', ')}
                      </span>
                    </>
                  )}
                </p>
              </div>
              <span
                className={`inline-flex px-2.5 py-1 text-[11px] font-mono border rounded w-fit shrink-0 ${STATUS_BADGE_CLASSES[selectedScreen.status]}`}
              >
                {selectedScreen.status}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-2 border-t border-[#E2E8F0]">
              <div className="space-y-1 flex-1 max-w-sm">
                <label
                  htmlFor="catalog-state-switcher"
                  className="block text-xs font-medium text-[#334155]"
                >
                  Universal 17-State Preview
                </label>
                <select
                  id="catalog-state-switcher"
                  data-testid="catalog-state-switcher"
                  value={statePreview}
                  onChange={(e) =>
                    setStatePreview(e.target.value as 'NORMAL' | UniversalStateSpec['id'])
                  }
                  className="w-full min-h-11 px-3 py-2 text-xs text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                >
                  <option value="NORMAL">Interactive Archetype ({selectedArchetype})</option>
                  {UNIVERSAL_17_STATES.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label} ({st.id})
                    </option>
                  ))}
                </select>
              </div>
              <span className="text-[11px] font-mono text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1.5 rounded w-fit">
                INTERACTIVE PREVIEW — Server persistence pending post-freeze
              </span>
            </div>
          </div>

          {previewNote && (
            <div
              role="status"
              data-testid="catalog-preview-note"
              className="flex items-center justify-between gap-3 px-4 py-3 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-xs text-[#0F172A]"
            >
              <span>{previewNote}</span>
              <button
                type="button"
                onClick={() => setPreviewNote(null)}
                className="min-h-11 px-2 text-xs underline whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Live Wave R Panel when viewing X-01..X-04 / A1..A4 */}
          {WAVE_R_SCREEN_IDS.has(selectedScreen.id) && (
            <Suspense
              fallback={
                <div
                  role="status"
                  className="bg-white border border-[#E2E8F0] rounded-lg p-4 text-xs text-[#475569]"
                >
                  Loading live shell &amp; auth controls…
                </div>
              }
            >
              <LazyShellAuthOpsPanel
                authToken={authToken}
                authUser={authUser}
                initialScreen={selectedScreen.id as ShellAuthScreenId}
              />
            </Suspense>
          )}

          {/* Live Wave S Panel when viewing W-06 / C10 / M2 / M3 / L2 / I2 */}
          {WAVE_S_SCREEN_IDS.has(selectedScreen.id) && (
            <Suspense
              fallback={
                <div
                  role="status"
                  className="bg-white border border-[#E2E8F0] rounded-lg p-4 text-xs text-[#475569]"
                >
                  Loading final six operational controls…
                </div>
              }
            >
              <LazyFinalSixOpsPanel
                authToken={authToken}
                authUser={authUser}
                initialScreen={selectedScreen.id as FinalSixScreenId}
              />
            </Suspense>
          )}

          {/* Live Wave U Panel when viewing O-01 */}
          {WAVE_U_SCREEN_IDS.has(selectedScreen.id) && (
            <Suspense
              fallback={
                <div
                  role="status"
                  className="bg-white border border-[#E2E8F0] rounded-lg p-4 text-xs text-[#475569]"
                >
                  Loading granular ADMIN controls…
                </div>
              }
            >
              <LazyAdminControlsPanel
                authToken={authToken}
                authUser={authUser}
              />
            </Suspense>
          )}

          {/* Live Wave X Panel when viewing B13 / B4 / O-02 / W-10 */}
          {WAVE_X_SCREEN_IDS.has(selectedScreen.id) && (
            <Suspense
              fallback={
                <div
                  role="status"
                  className="bg-white border border-[#E2E8F0] rounded-lg p-4 text-xs text-[#475569]"
                >
                  Loading event team lead controls…
                </div>
              }
            >
              <LazyTeamLeadOpsPanel
                authToken={authToken}
                authUser={authUser}
              />
            </Suspense>
          )}

          {/* Live 17-State or Mapped Archetype Surface */}
          {statePreview !== 'NORMAL' ? (
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 space-y-3">
              <div className="text-xs text-[#475569]">
                Previewing state <span className="font-mono text-[#0F172A]">{statePreview}</span> on{' '}
                <span className="font-mono text-[#0F172A]">{selectedScreen.id}</span>
              </div>
              {renderUniversalStatePreview(statePreview, selectedScreen, () =>
                setStatePreview('NORMAL')
              )}
            </div>
          ) : (
            <>
              {selectedArchetype === 'DataTablePage' && (
                <DataTablePage
                  title={`${selectedScreen.id} · ${selectedScreen.title}`}
                  subtitle={`DataTablePage interactive preview · Module: ${selectedScreen.module} · No live DB reads/writes.`}
                  rows={syntheticRows}
                  columns={tableColumns}
                  getSearchText={(r) => `${r.reference} ${r.label} ${r.owner} ${r.status}`}
                  getFilterValue={(r) => r.status}
                  filterOptions={[
                    { value: 'PREVIEW_DRAFT', label: 'PREVIEW_DRAFT' },
                    { value: 'AWAITING_SERVER', label: 'AWAITING_SERVER' },
                    { value: 'SYNTHETIC_SAMPLE', label: 'SYNTHETIC_SAMPLE' },
                  ]}
                  csvFilename={`atithiops-${selectedScreen.id.toLowerCase()}-preview.csv`}
                />
              )}

              {selectedArchetype === 'FormFlowPage' && (
                <FormFlowPage
                  title={`${selectedScreen.id} · ${selectedScreen.title}`}
                  subtitle="FormFlowPage interactive preview — entries remain strictly in local memory."
                  submitLabel="Preview Draft Action"
                  fields={[
                    {
                      id: `form-${selectedScreen.id}-title`,
                      label: 'Record Label / Request Summary',
                      value: formTitle,
                      onChange: setFormTitle,
                      placeholder: `Enter preview details for ${selectedScreen.id}…`,
                      required: true,
                    },
                    {
                      id: `form-${selectedScreen.id}-scope`,
                      label: 'City / Pilot Scope',
                      type: 'select',
                      value: formScope,
                      onChange: setFormScope,
                      options: [
                        { value: 'VIZ_PILOT_001', label: 'Vizag (VIZ) — Pilot #001' },
                        { value: 'HYD_EXPANSION', label: 'Hyderabad (HYD) — Blocked Pre-Gate' },
                      ],
                    },
                    {
                      id: `form-${selectedScreen.id}-notes`,
                      label: 'Notes / Evidence Reference',
                      type: 'textarea',
                      value: formNotes,
                      onChange: setFormNotes,
                      helperText:
                        'Do not enter raw Aadhaar, PAN, bank account numbers, or live secrets.',
                    },
                  ]}
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPreviewNote(
                      `INTERACTIVE PREVIEW (${selectedScreen.id}): Draft checked in local memory only — server persistence pending post-freeze.`
                    );
                  }}
                  onCancel={() => {
                    setFormTitle('');
                    setFormNotes('');
                  }}
                />
              )}

              {selectedArchetype === 'DetailWorkspacePage' && (
                <DetailWorkspacePage
                  title={selectedScreen.title}
                  recordId={`${selectedScreen.id} · ${selectedScreen.module}`}
                  statusLabel={selectedScreen.status}
                  statusTone={
                    selectedScreen.status === 'API_READY'
                      ? 'info'
                      : selectedScreen.status === 'WIREFRAME_SPEC'
                        ? 'warning'
                        : 'neutral'
                  }
                  kpis={[
                    { label: 'Canonical Wave', value: selectedScreen.wave },
                    { label: 'Priority', value: selectedScreen.priority },
                    {
                      label: 'Linked Routes',
                      value: String(selectedScreen.apiRefs?.length ?? 0),
                    },
                    { label: 'Persistence', value: 'Preview Only' },
                  ]}
                  timeline={[
                    {
                      id: `${selectedScreen.id}-t1`,
                      timestamp: '2026-12-26 10:00 IST',
                      actor: 'screen-registry',
                      summary: `Registered ${selectedScreen.id} under ${selectedScreen.wave} / ${selectedScreen.module}.`,
                    },
                    {
                      id: `${selectedScreen.id}-t2`,
                      timestamp: '2026-12-26 14:15 IST',
                      actor: 'archetype-workbench',
                      summary: `Mapped to interactive DetailWorkspacePage preview (server persistence pending post-freeze).`,
                    },
                  ]}
                  actions={
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewNote(
                          `INTERACTIVE PREVIEW (${selectedScreen.id}): Diagnostic preview triggered locally — no backend mutation executed.`
                        )
                      }
                      className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B]"
                    >
                      Run Preview Check
                    </button>
                  }
                >
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 text-xs text-[#334155] space-y-2">
                    <p>
                      Honest pre-production status:{' '}
                      <strong className="font-mono text-[#0F172A]">{selectedScreen.status}</strong>.
                    </p>
                    <p>
                      Server persistence and production RBAC wiring remain pending post-freeze.
                    </p>
                  </div>
                </DetailWorkspacePage>
              )}

              {selectedArchetype === 'ApprovalQueuePage' && (
                <ApprovalQueuePage
                  title={`${selectedScreen.id} · ${selectedScreen.title}`}
                  subtitle="ApprovalQueuePage interactive preview · Maker-checker self-approval blocked."
                  items={approvalItems}
                  currentActorId="catalog-preview-reviewer"
                  onApprove={(id) => {
                    setDismissedApprovals((prev) => new Set(prev).add(id));
                    setPreviewNote(
                      `INTERACTIVE PREVIEW (${selectedScreen.id}): Approve preview recorded in memory for ${id} — server persistence pending post-freeze.`
                    );
                  }}
                  onReject={(id) => {
                    setDismissedApprovals((prev) => new Set(prev).add(id));
                    setPreviewNote(
                      `INTERACTIVE PREVIEW (${selectedScreen.id}): Reject preview recorded in memory for ${id} — server persistence pending post-freeze.`
                    );
                  }}
                  onEscalate={(id) => {
                    setDismissedApprovals((prev) => new Set(prev).add(id));
                    setPreviewNote(
                      `INTERACTIVE PREVIEW (${selectedScreen.id}): Escalate preview recorded in memory for ${id} — server persistence pending post-freeze.`
                    );
                  }}
                />
              )}

              {selectedArchetype === 'KpiDashboardPage' && (
                <KpiDashboardPage
                  title={`${selectedScreen.id} · ${selectedScreen.title}`}
                  subtitle="KpiDashboardPage interactive preview — synthetic values only."
                  period={period}
                  onPeriodChange={setPeriod}
                  lastSyncedLabel="preview snapshot"
                  onRefresh={() =>
                    setPreviewNote(
                      `INTERACTIVE PREVIEW (${selectedScreen.id}): Snapshot refreshed with synthetic preview figures (${period}).`
                    )
                  }
                  kpis={[
                    {
                      id: 'p-metric-1',
                      label: `Preview Volume (${period})`,
                      value: period === '7d' ? '14' : period === '30d' ? '56' : '168',
                      delta: 'Synthetic preview data',
                      tone: 'neutral',
                    },
                    {
                      id: 'p-metric-2',
                      label: 'Module Scope',
                      value: selectedScreen.module,
                      delta: `${selectedScreen.wave} · ${selectedScreen.priority}`,
                      tone: 'neutral',
                    },
                    {
                      id: 'p-metric-3',
                      label: 'Registry Status',
                      value: selectedScreen.status,
                      delta: 'No live DB backing yet',
                      tone: 'warning',
                    },
                    {
                      id: 'p-metric-4',
                      label: 'API Links',
                      value: String(selectedScreen.apiRefs?.length ?? 0),
                      delta: selectedScreen.apiRefs?.[0] ?? 'Pending post-freeze',
                      tone: 'neutral',
                    },
                  ]}
                >
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 text-xs text-[#475569]">
                    Live metrics for <span className="font-mono text-[#0F172A]">{selectedScreen.id}</span>{' '}
                    will populate once backend aggregation endpoints are enabled after freeze.
                  </div>
                </KpiDashboardPage>
              )}

              {selectedArchetype === 'FieldMobileFlow' && (
                <FieldMobileFlow
                  title={selectedScreen.id}
                  subtitle={selectedScreen.title}
                  onQrAction={() =>
                    setPreviewNote(
                      `INTERACTIVE PREVIEW (${selectedScreen.id}): QR preview action triggered locally — not a live gate credential.`
                    )
                  }
                  onGpsAction={() =>
                    setPreviewNote(
                      `INTERACTIVE PREVIEW (${selectedScreen.id}): GPS check simulated locally — no location stored.`
                    )
                  }
                  onSosAction={() =>
                    setPreviewNote(
                      `INTERACTIVE PREVIEW (${selectedScreen.id}): SOS preview only — call 112 in a real emergency.`
                    )
                  }
                >
                  <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-md p-3 text-xs text-[#334155] space-y-1">
                    <div className="font-semibold text-[#0F172A]">{selectedScreen.title}</div>
                    <div>₹0 worker fee · Preview mode only</div>
                    <div className="font-mono text-[11px] text-[#475569]">
                      {selectedScreen.wave} · {selectedScreen.status}
                    </div>
                  </div>
                </FieldMobileFlow>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export default ScreenCatalogWorkbench;
