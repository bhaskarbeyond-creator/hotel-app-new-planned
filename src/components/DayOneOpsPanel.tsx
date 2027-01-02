/**
 * AtithiOps V14.68 — Wave Q Day-One Operations Panel
 * Atomic Shift-Swap, In-App Notifications Bell, Mutual Ratings, and Tally-Compatible CSV Export (`I3`).
 *
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge,
 * role-filtered `visibleTabs` with `isTabAllowed` gating on every resource hook,
 * formula-safe `papaparse` (`escapeFormulae: true`) CSV export for `I3`.
 * Zero raw Aadhaar/PAN/OTP/phone/email/exact GPS. ₹0 worker fee forever.
 */
import { useFeatureText } from '../i18n/useFeatureText';
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import Papa from 'papaparse';
import { Bell, Download, Repeat2, ShieldCheck, Star } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { Button, StatusPill, StepDropFunnel, SurfaceCard, type StatusPillTone } from '../ui';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  DAY_ONE_LIVE_BADGE,
  DAY_ONE_OFFLINE_BADGE,
  accountingExportResponseSchema,
  createShiftRating,
  createShiftSwap,
  fetchAccountingExportInvoices,
  fetchNotifications,
  fetchShiftRatings,
  fetchShiftSwaps,
  markNotificationRead,
  notificationsResponseSchema,
  shiftRatingListResponseSchema,
  shiftSwapListResponseSchema,
  type AccountingExportResponse,
  type AccountingExportRow,
  type NotificationItem,
  type NotificationKind,
  type NotificationsResponse,
  type ShiftRatingItem,
  type ShiftRatingListResponse,
  type ShiftSwapItem,
  type ShiftSwapListResponse,
} from '../domain/waveQClient';

export interface DayOneOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: DayOneTab;
}

type DayOneTab = 'swaps' | 'notifications' | 'ratings' | 'tally-export';
type RoleCode = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';

const TABS: Array<{
  id: DayOneTab;
  label: string;
  roles: RoleCode[];
}> = [
  { id: 'swaps', label: 'Shift Swaps', roles: ['AGENCY', 'ADMIN'] },
  { id: 'notifications', label: 'Notifications', roles: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'] },
  { id: 'ratings', label: 'Mutual Ratings', roles: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'] },
  { id: 'tally-export', label: 'Tally CSV', roles: ['ADMIN'] },
];

function severityPillTone(severity: string): StatusPillTone {
  if (severity === 'HIGH') return 'danger';
  if (severity === 'MEDIUM') return 'warn';
  return 'neutral';
}

function formatPaiseInr(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

export default function DayOneOpsPanel({ authToken, authUser, initialTab }: DayOneOpsPanelProps) {
  const ft = useFeatureText();
  const role = (authUser?.role ?? 'WORKER') as RoleCode;
  const currentUserId = authUser?.sub?.toLowerCase() ?? '';
  const visibleTabs = useMemo(
    () => TABS.filter((t) => t.roles.includes(role)),
    [role]
  );

  const [activeTab, setActiveTab] = useState<DayOneTab>(() =>
    initialTab && visibleTabs.some((t) => t.id === initialTab)
      ? initialTab
      : visibleTabs[0]?.id ?? 'notifications'
  );
  const [cursor, setCursor] = useState<string | null>(null);
  const [notifKindFilter, setNotifKindFilter] = useState<'ALL' | NotificationKind>('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [fyCodeFilter, setFyCodeFilter] = useState('');
  const [appliedFyCode, setAppliedFyCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [mutError, setMutError] = useState<string | null>(null);

  // Atomic swap form state
  const [releasedAssignmentId, setReleasedAssignmentId] = useState('');
  const [replacementWorkerUserId, setReplacementWorkerUserId] = useState('');
  const [swapReason, setSwapReason] = useState('');

  // Mutual rating form state
  const [ratingBookingId, setRatingBookingId] = useState('');
  const [rateeUserId, setRateeUserId] = useState('');
  const [ratingScore, setRatingScore] = useState('5');
  const [ratingNote, setRatingNote] = useState('');

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab(visibleTabs[0].id);
      setCursor(null);
      setFeedback(null);
      setMutError(null);
    }
  }, [visibleTabs, activeTab]);

  const isTabAllowed = visibleTabs.some((t) => t.id === activeTab);

  const swapsRes = usePilotOpsResource<ShiftSwapListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'swaps'),
    resourceKey: `wq-swaps|${cursor ?? ''}`,
    loader: (t) => fetchShiftSwaps(t, { limit: 20, cursor }),
    schema: shiftSwapListResponseSchema,
    previewData: null,
  });

  const notifRes = usePilotOpsResource<NotificationsResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'notifications'),
    resourceKey: `wq-notif|${notifKindFilter}|${unreadOnly ? '1' : '0'}`,
    loader: (t) => fetchNotifications(t, { kind: notifKindFilter, unreadOnly, limit: 50 }),
    schema: notificationsResponseSchema,
    previewData: null,
  });

  const ratingsRes = usePilotOpsResource<ShiftRatingListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'ratings'),
    resourceKey: `wq-ratings|${cursor ?? ''}`,
    loader: (t) => fetchShiftRatings(t, { limit: 20, cursor }),
    schema: shiftRatingListResponseSchema,
    previewData: null,
  });

  const tallyRes = usePilotOpsResource<AccountingExportResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'tally-export'),
    resourceKey: `wq-tally|${appliedFyCode}`,
    loader: (t) => fetchAccountingExportInvoices(t, { fyCode: appliedFyCode || undefined }),
    schema: accountingExportResponseSchema,
    previewData: null,
  });

  const isLive =
    activeTab === 'swaps'
      ? swapsRes.status === 'live'
      : activeTab === 'notifications'
        ? notifRes.status === 'live'
        : activeTab === 'ratings'
          ? ratingsRes.status === 'live'
          : tallyRes.status === 'live';

  const unreadCountDisplay =
    notifRes.status === 'live' && notifRes.data ? String(notifRes.data.unreadCount) : '—';
  const tallyRowCountDisplay =
    tallyRes.status === 'live' && tallyRes.data ? String(tallyRes.data.rowCount) : '—';

  const handleTabChange = (next: DayOneTab) => {
    if (!visibleTabs.some((t) => t.id === next)) return;
    setActiveTab(next);
    setCursor(null);
    setFeedback(null);
    setMutError(null);
  };

  const handleSwapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createShiftSwap(authToken, {
      releasedAssignmentId: releasedAssignmentId.trim(),
      replacementWorkerUserId: replacementWorkerUserId.trim(),
      reason: swapReason.trim(),
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(
      `Atomic swap committed: replacement assignment ${res.data.replacementAssignmentId.slice(0, 8)}…`
    );
    setReleasedAssignmentId('');
    setReplacementWorkerUserId('');
    setSwapReason('');
    setCursor(null);
    swapsRes.reload();
  };

  const handleMarkRead = async (item: NotificationItem) => {
    if (!authToken || item.read) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await markNotificationRead(authToken, {
      itemKind: item.itemKind,
      itemId: item.itemId,
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(`Marked ${item.itemKind} as read.`);
    notifRes.reload();
  };

  const handleRatingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createShiftRating(authToken, {
      bookingId: ratingBookingId.trim(),
      rateeUserId: rateeUserId.trim(),
      score: Number(ratingScore),
      ...(ratingNote.trim() ? { note: ratingNote.trim() } : {}),
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(`Rating submitted (${res.data.item.score}/5).`);
    setRatingBookingId('');
    setRateeUserId('');
    setRatingNote('');
    setCursor(null);
    ratingsRes.reload();
  };

  const handleExportCsv = () => {
    if (!tallyRes.data || tallyRes.data.rows.length === 0) return;
    const rowsForCsv = tallyRes.data.rows.map((r) => ({
      doc_kind: r.docKind,
      fy_code: r.fyCode,
      invoice_number: r.invoiceNumber,
      issue_date: r.issueDate,
      sac_code: r.sacCode,
      gst_rate_bps: r.gstRateBps,
      taxable_paise: r.taxablePaise,
      gst_paise: r.gstPaise,
      total_paise: r.totalPaise,
      reference_invoice_number: r.referenceInvoiceNumber ?? '',
      reason: r.reason ?? '',
    }));
    const csv = Papa.unparse(rowsForCsv, { escapeFormulae: true });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `atithiops-tally-export-${appliedFyCode || 'all'}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setFeedback(`Downloaded ${rowsForCsv.length} formula-safe CSV row(s).`);
  };

  const swapColumns = useMemo<ColumnDef<ShiftSwapItem, unknown>[]>(
    () => [
      {
        header: 'Booking',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.bookingId.slice(0, 8)}
          </span>
        ),
      },
      {
        header: 'Released',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">
            {row.original.releasedAssignmentId.slice(0, 8)}
          </span>
        ),
      },
      {
        header: 'Replacement',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.replacementAssignmentId.slice(0, 8)}
          </span>
        ),
      },
      { header: ft("dayOneOps.reason", "Reason"), accessorKey: 'reason' },
      {
        header: ft("dayOneOps.created", "Created"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[11px] text-[var(--ao-muted)]">
            {row.original.createdAt.slice(0, 19).replace('T', ' ')}
          </span>
        ),
      },
    ],
    [ft]
  );

  const notifColumns = useMemo<ColumnDef<NotificationItem, unknown>[]>(
    () => [
      {
        header: ft("dayOneOps.kind", "Kind"),
        accessorKey: 'itemKind',
      },
      { header: 'Title', accessorKey: 'title' },
      {
        header: ft("dayOneOps.severity", "Severity"),
        cell: ({ row }) => (
          <StatusPill
            tone={severityPillTone(row.original.severity)}
            label={row.original.severity}
            mono
          />
        ),
      },
      { header: ft("dayOneOps.status", "Status"), accessorKey: 'status' },
      {
        header: 'Read State',
        cell: ({ row }) =>
          row.original.read ? (
            <span className="text-xs text-[var(--ao-muted)]">{ft("dayOneOps.read", "Read")}</span>
          ) : (
            <Button
              type="button"
              variant="secondary"
              disabled={saving || !authToken}
              onClick={() => void handleMarkRead(row.original)}
            >
              {ft("dayOneOps.markRead", "Mark read")}
            </Button>
          ),
      },
    ],
    [ft, saving, authToken]
  );

  const ratingColumns = useMemo<ColumnDef<ShiftRatingItem, unknown>[]>(
    () => [
      {
        header: 'Booking',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.bookingId.slice(0, 8)}
          </span>
        ),
      },
      {
        header: 'Direction',
        accessorFn: (r) =>
          r.raterUserId.toLowerCase() === currentUserId ? 'Given' : 'Received',
      },
      {
        header: 'Score',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs font-medium text-[var(--ao-ink)]">
            {row.original.score} / 5
          </span>
        ),
      },
      { header: 'Note', accessorFn: (r) => r.note ?? '—' },
      {
        header: ft("dayOneOps.created", "Created"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[11px] text-[var(--ao-muted)]">
            {row.original.createdAt.slice(0, 19).replace('T', ' ')}
          </span>
        ),
      },
    ],
    [ft, currentUserId]
  );

  const tallyColumns = useMemo<ColumnDef<AccountingExportRow, unknown>[]>(
    () => [
      { header: ft("dayOneOps.type", "Type"), accessorKey: 'docKind' },
      {
        header: 'FY',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.fyCode}
          </span>
        ),
      },
      {
        header: 'Number',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {row.original.invoiceNumber}
          </span>
        ),
      },
      {
        header: ft("dayOneOps.issueDate", "Issue Date"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">
            {row.original.issueDate}
          </span>
        ),
      },
      {
        header: 'SAC',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">
            {row.original.sacCode}
          </span>
        ),
      },
      {
        header: ft("dayOneOps.taxable", "Taxable"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {formatPaiseInr(row.original.taxablePaise)}
          </span>
        ),
      },
      {
        header: 'GST',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink)]">
            {formatPaiseInr(row.original.gstPaise)}
          </span>
        ),
      },
      {
        header: ft("dayOneOps.total", "Total"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs font-semibold text-[var(--ao-ink)]">
            {formatPaiseInr(row.original.totalPaise)}
          </span>
        ),
      },
      {
        header: 'Ref Invoice',
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-xs text-[var(--ao-ink-soft)]">
            {row.original.referenceInvoiceNumber ?? '—'}
          </span>
        ),
      },
    ],
    [ft]
  );

  return (
    <SurfaceCard
      as="section"
      elevation={1}
      padding="md"
      aria-label={ft("dayOneOps.dayOneOperations", "Day-One Operations")}
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ao-border)] pb-4">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
            {role === 'AGENCY' ? ft("dayOneOps.agencyCommand", "Agency Command") : ft("dayOneOps.dayOneOperations", "Day-One Operations")}
          </p>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
            {role === 'AGENCY' ? ft("dayOneOps.crewOperationsCompliance", "Crew Operations & Compliance") : ft("dayOneOps.dayOneOperations", "Day-One Operations")}
          </h2>
          <p className="text-xs text-[var(--ao-muted)]">
            Atomic shift swaps, caller-scoped notification bell, mutual ratings, and Tally-compatible CSV export (live API sync pending). ₹0 worker fee forever.
          </p>
        </div>
        <StatusPill
          tone={isLive ? 'success' : 'warn'}
          label={isLive ? DAY_ONE_LIVE_BADGE : DAY_ONE_OFFLINE_BADGE}
          showDot
          mono
        />
      </div>

      {/* KPI Summary Strip — strictly live counts or honest "—" */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3.5">
          <p className="text-xs text-[var(--ao-ink-soft)]">{ft("dayOneOps.shiftSwapsLogged", "Shift Swaps Logged")}</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-[var(--ao-ink)] mt-0.5">
            {swapsRes.status === 'live' && swapsRes.data ? swapsRes.data.items.length : '—'}
          </p>
        </div>
        <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3.5">
          <p className="text-xs text-[var(--ao-ink-soft)]">{ft("dayOneOps.unreadNotifications", "Unread Notifications")}</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-[var(--ao-ink)] mt-0.5">
            {unreadCountDisplay}
          </p>
        </div>
        <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3.5">
          <p className="text-xs text-[var(--ao-ink-soft)]">{ft("dayOneOps.mutualRatings", "Mutual Ratings")}</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-[var(--ao-ink)] mt-0.5">
            {ratingsRes.status === 'live' && ratingsRes.data ? ratingsRes.data.items.length : '—'}
          </p>
        </div>
      </div>

      {/* 2-Column Agency Command Overview: StepDropFunnel + Compliance Countdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        <StepDropFunnel
          title={ft("dayOneOps.liveActivityFunnelLoadedRecords", "Live Activity Funnel (Loaded Records)")}
          ariaLabel="Live activity step-drop summary"
          stages={[
            {
              id: 'notif-total',
              label: 'Notifications Fetched',
              count: notifRes.status === 'live' && notifRes.data ? notifRes.data.items.length : 0,
            },
            {
              id: 'notif-unread',
              label: 'Unread Action Items',
              count: notifRes.status === 'live' && notifRes.data ? notifRes.data.unreadCount : 0,
            },
            {
              id: 'swaps-count',
              label: 'Swaps Committed',
              count: swapsRes.status === 'live' && swapsRes.data ? swapsRes.data.items.length : 0,
            },
            {
              id: 'ratings-count',
              label: 'Ratings Recorded',
              count: ratingsRes.status === 'live' && ratingsRes.data ? ratingsRes.data.items.length : 0,
            },
          ]}
        />

        <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-surface)] border border-[var(--ao-border)] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <span>{ft("dayOneOps.complianceCountdown", "Compliance Countdown")}</span>
            </h3>
            <StatusPill
              tone="warn"
              label={authToken ? ft("dayOneOps.checkVault", "Check Vault") : ft("dayOneOps.signInRequired", "Sign-in required")}
              showDot={false}
            />
          </div>
          <ul className="divide-y divide-[var(--ao-border)] text-xs">
            <li className="py-2.5 flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--ao-ink)]">{ft("dayOneOps.gstRegistration", "GST Registration")}</span>
              <span className="font-mono text-[var(--ao-muted)] tabular-nums">{ft("dayOneOps.verifyInVault", "Verify in Vault")}</span>
            </li>
            <li className="py-2.5 flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--ao-ink)]">{ft("dayOneOps.clraLabourLicence", "CLRA Labour Licence")}</span>
              <span className="font-mono text-[var(--ao-muted)] tabular-nums">{ft("dayOneOps.verifyInVault", "Verify in Vault")}</span>
            </li>
            <li className="py-2.5 flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--ao-ink)]">{ft("dayOneOps.statutoryDocsPfEsic", "Statutory Docs (PF / ESIC)")}</span>
              <span className="font-mono text-[var(--ao-muted)] tabular-nums">{ft("dayOneOps.verifyInVault", "Verify in Vault")}</span>
            </li>
          </ul>
          <p className="text-[11px] text-[var(--ao-muted)]">
            {ft("dayOneOps.expiryDatesLoadExclusivelyFromVerifiedVaultRecords", "Expiry dates load exclusively from verified Vault records — zero simulated countdowns shown.")}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label={ft("dayOneOps.dayOneSections", "Day-One sections")}>
        {visibleTabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleTabChange(t.id)}
              className={`ao-focus min-h-11 inline-flex items-center gap-2 rounded-[var(--ao-radius-md)] border px-3.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-[var(--ao-petrol)] bg-[var(--ao-petrol)] text-[var(--ao-inverse)]'
                  : 'border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {t.id === 'swaps' && <Repeat2 className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.id === 'notifications' && <Bell className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.id === 'ratings' && <Star className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.id === 'tally-export' && <Download className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.label === "Shift Swaps" ? ft("dayOneOps.shiftSwaps", "Shift Swaps") : t.label === "Notifications" ? ft("dayOneOps.notifications", "Notifications") : t.label === "Mutual Ratings" ? ft("dayOneOps.mutualRatings", "Mutual Ratings") : t.label === "Tally CSV" ? ft("dayOneOps.tallyCsv", "Tally CSV") : t.label}
              {t.id === 'notifications' && activeTab === 'notifications' && (
                <span className="ml-1 rounded bg-[var(--ao-surface)] px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-[var(--ao-petrol)]">
                  {unreadCountDisplay}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          role="status"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] px-3 py-2 text-xs text-[var(--ao-success-fg)]"
        >
          {feedback}
        </div>
      )}
      {mutError && (
        <div
          role="alert"
          className="rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-2 text-xs text-[var(--ao-danger-fg)]"
        >
          {mutError}
        </div>
      )}

      {!authToken && (
        <div className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-4 text-xs text-[var(--ao-muted)]">
          {ft("dayOneOps.signInWithAVerifiedSessionToLoad", "Sign in with a verified session to load live records or submit updates. No synthetic rows are shown.")}
        </div>
      )}

      {isTabAllowed && activeTab === 'swaps' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSwapSubmit}
            className="grid grid-cols-1 gap-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-4 sm:grid-cols-3"
          >
            <label className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {ft("dayOneOps.releasedAssignmentUuid", "Released Assignment UUID")}
              <input
                type="text"
                required
                value={releasedAssignmentId}
                onChange={(e) => setReleasedAssignmentId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="ao-focus mt-1 min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs font-mono text-[var(--ao-ink)]"
              />
            </label>
            <label className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {ft("dayOneOps.replacementWorkerUuid", "Replacement Worker UUID")}
              <input
                type="text"
                required
                value={replacementWorkerUserId}
                onChange={(e) => setReplacementWorkerUserId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="ao-focus mt-1 min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs font-mono text-[var(--ao-ink)]"
              />
            </label>
            <label className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {ft("dayOneOps.reasonMaskedNoPii", "Reason (masked — no PII)")}
              <input
                type="text"
                required
                maxLength={250}
                value={swapReason}
                onChange={(e) => setSwapReason(e.target.value)}
                placeholder={ft("dayOneOps.shiftHandoverDueToTransitDelay", "Shift handover due to transit delay")}
                className="ao-focus mt-1 min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs text-[var(--ao-ink)]"
              />
            </label>
            <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-[var(--ao-muted)]">
                {ft("dayOneOps.runsAtomicallyIfTheReplacementWorkerOverlapsAnother", "Runs atomically: if the replacement worker overlaps another shift, the original assignment remains active.")}
              </p>
              <Button type="submit" variant="primary" disabled={saving || !authToken}>
                {saving ? ft("dayOneOps.swapping", "Swapping…") : ft("dayOneOps.executeAtomicSwap", "Execute Atomic Swap")}
              </Button>
            </div>
          </form>

          <DataTableShell
            ariaLabel="Atomic shift swaps history"
            data={swapsRes.data?.items ?? []}
            columns={swapColumns}
            loading={swapsRes.status === 'loading'}
            error={swapsRes.status === 'error' ? swapsRes.error : null}
            emptyMessage={ft("dayOneOps.noShiftSwapsRecordedYet", "No shift swaps recorded yet.")}
            nextCursor={swapsRes.data?.nextCursor ?? null}
            onNextPage={() => {
              if (swapsRes.data?.nextCursor) setCursor(swapsRes.data.nextCursor);
            }}
            onRefresh={() => swapsRes.reload()}
          />
        </div>
      )}

      {isTabAllowed && activeTab === 'notifications' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--ao-ink-soft)]">
                {ft("dayOneOps.source", "Source")}
                <select
                  value={notifKindFilter}
                  onChange={(e) => setNotifKindFilter(e.target.value as 'ALL' | NotificationKind)}
                  className="ao-focus min-h-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-2.5 text-xs text-[var(--ao-ink)]"
                >
                  <option value="ALL">{ft("dayOneOps.all", "All")}</option>
                  <option value="SHIFT_ALERT">{ft("dayOneOps.shiftAlerts", "Shift Alerts")}</option>
                  <option value="OUTBOX">{ft("dayOneOps.outbox", "Outbox")}</option>
                  <option value="DPDP_REQUEST">{ft("dayOneOps.privacyRequests", "Privacy Requests")}</option>
                </select>
              </label>
              <label className="inline-flex min-h-11 items-center gap-2 text-xs text-[var(--ao-ink-soft)]">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(e) => setUnreadOnly(e.target.checked)}
                />
                {ft("dayOneOps.unreadOnly", "Unread only")}
              </label>
            </div>
            <div className="text-xs font-medium text-[var(--ao-ink)]">
              {ft("dayOneOps.unread", "Unread:")} <span className="font-mono tabular-nums font-semibold">{unreadCountDisplay}</span>
            </div>
          </div>

          <DataTableShell
            ariaLabel="In-app notifications inbox"
            data={notifRes.data?.items ?? []}
            columns={notifColumns}
            loading={notifRes.status === 'loading'}
            error={notifRes.status === 'error' ? notifRes.error : null}
            emptyMessage={ft("dayOneOps.noNotificationsFoundForYourAccount", "No notifications found for your account.")}
            onRefresh={() => notifRes.reload()}
          />
        </div>
      )}

      {isTabAllowed && activeTab === 'ratings' && (
        <div className="space-y-4">
          <form
            onSubmit={handleRatingSubmit}
            className="grid grid-cols-1 gap-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-4 sm:grid-cols-4"
          >
            <label className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {ft("dayOneOps.bookingUuid", "Booking UUID")}
              <input
                type="text"
                required
                value={ratingBookingId}
                onChange={(e) => setRatingBookingId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="ao-focus mt-1 min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs font-mono text-[var(--ao-ink)]"
              />
            </label>
            <label className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {ft("dayOneOps.rateeUserUuid", "Ratee User UUID")}
              <input
                type="text"
                required
                value={rateeUserId}
                onChange={(e) => setRateeUserId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="ao-focus mt-1 min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs font-mono text-[var(--ao-ink)]"
              />
            </label>
            <label className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {ft("dayOneOps.score15", "Score (1–5)")}
              <select
                value={ratingScore}
                onChange={(e) => setRatingScore(e.target.value)}
                className="ao-focus mt-1 min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs text-[var(--ao-ink)]"
              >
                <option value="5">{ft("dayOneOps.5Excellent", "5 — Excellent")}</option>
                <option value="4">{ft("dayOneOps.4Good", "4 — Good")}</option>
                <option value="3">{ft("dayOneOps.3Satisfactory", "3 — Satisfactory")}</option>
                <option value="2">{ft("dayOneOps.2NeedsImprovement", "2 — Needs Improvement")}</option>
                <option value="1">{ft("dayOneOps.1IssueReported", "1 — Issue Reported")}</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              {ft("dayOneOps.noteOptionalNoPii", "Note (optional, no PII)")}
              <input
                type="text"
                maxLength={200}
                value={ratingNote}
                onChange={(e) => setRatingNote(e.target.value)}
                placeholder={ft("dayOneOps.punctualHandover", "Punctual handover")}
                className="ao-focus mt-1 min-h-11 w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs text-[var(--ao-ink)]"
              />
            </label>
            <div className="sm:col-span-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-[var(--ao-muted)]">
                Ratings are append-only. Self-ratings and duplicate ratings per booking are blocked by the database.
              </p>
              <Button type="submit" variant="primary" disabled={saving || !authToken}>
                {saving ? ft("dayOneOps.submitting", "Submitting…") : ft("dayOneOps.submitRating", "Submit Rating")}
              </Button>
            </div>
          </form>

          <DataTableShell
            ariaLabel="Mutual shift ratings"
            data={ratingsRes.data?.items ?? []}
            columns={ratingColumns}
            loading={ratingsRes.status === 'loading'}
            error={ratingsRes.status === 'error' ? ratingsRes.error : null}
            emptyMessage={ft("dayOneOps.noRatingsRecordedYet", "No ratings recorded yet.")}
            nextCursor={ratingsRes.data?.nextCursor ?? null}
            onNextPage={() => {
              if (ratingsRes.data?.nextCursor) setCursor(ratingsRes.data.nextCursor);
            }}
            onRefresh={() => ratingsRes.reload()}
          />
        </div>
      )}

      {isTabAllowed && activeTab === 'tally-export' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                {ft("dayOneOps.financialYearOptionalNnNn", "Financial Year (optional, NN-NN)")}
                <input
                  type="text"
                  value={fyCodeFilter}
                  onChange={(e) => setFyCodeFilter(e.target.value)}
                  placeholder="26-27"
                  pattern="[0-9]{2}-[0-9]{2}"
                  className="ao-focus mt-1 min-h-11 w-32 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] px-3 text-xs font-mono tabular-nums text-[var(--ao-ink)]"
                />
              </label>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setAppliedFyCode(fyCodeFilter.trim())}
              >
                {ft("dayOneOps.applyFilter", "Apply Filter")}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-[var(--ao-muted)]">
                {ft("dayOneOps.rows", "Rows:")} <strong className="font-mono tabular-nums text-[var(--ao-ink)]">{tallyRowCountDisplay}</strong>
              </span>
              <Button
                type="button"
                variant="primary"
                disabled={!tallyRes.data || tallyRes.data.rows.length === 0}
                onClick={handleExportCsv}
                leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                {ft("dayOneOps.exportFormulaSafeCsv", "Export Formula-Safe CSV")}
              </Button>
            </div>
          </div>

          <p className="text-[11px] text-[var(--ao-muted)]">
            Tally-compatible CSV export — live API sync pending. Values are formula-escaped before download; worker fee stays ₹0.
          </p>

          <DataTableShell
            ariaLabel="Tally-compatible GST invoice export rows"
            data={tallyRes.data?.rows ?? []}
            columns={tallyColumns}
            loading={tallyRes.status === 'loading'}
            error={tallyRes.status === 'error' ? tallyRes.error : null}
            emptyMessage={ft("dayOneOps.noInvoiceOrAdjustmentNoteRowsMatchThis", "No invoice or adjustment note rows match this filter.")}
            onRefresh={() => tallyRes.reload()}
          />
        </div>
      )}
    </SurfaceCard>
  );
}
