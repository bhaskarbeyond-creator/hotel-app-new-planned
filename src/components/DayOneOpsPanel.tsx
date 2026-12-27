/**
 * AtithiOps V14.68 — Wave Q Day-One Operations Panel
 * Atomic Shift-Swap, In-App Notifications Bell, Mutual Ratings, and Tally-Compatible CSV Export (`I3`).
 *
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge,
 * role-filtered `visibleTabs` with `isTabAllowed` gating on every resource hook,
 * formula-safe `papaparse` (`escapeFormulae: true`) CSV export for `I3`.
 * Zero raw Aadhaar/PAN/OTP/phone/email/exact GPS. ₹0 worker fee forever.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import Papa from 'papaparse';
import { Bell, Download, Repeat2, Star } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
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
  { id: 'tally-export', label: 'Tally CSV (I3)', roles: ['ADMIN'] },
];

function severityBadgeClass(severity: string): string {
  if (severity === 'HIGH') return 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]';
  if (severity === 'MEDIUM') return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
  return 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]';
}

function formatPaiseInr(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

export default function DayOneOpsPanel({ authToken, authUser }: DayOneOpsPanelProps) {
  const role = (authUser?.role ?? 'WORKER') as RoleCode;
  const currentUserId = authUser?.sub?.toLowerCase() ?? '';
  const visibleTabs = useMemo(
    () => TABS.filter((t) => t.roles.includes(role)),
    [role]
  );

  const [activeTab, setActiveTab] = useState<DayOneTab>(() => visibleTabs[0]?.id ?? 'notifications');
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
      { header: 'Booking', accessorFn: (r) => r.bookingId.slice(0, 8) },
      { header: 'Released', accessorFn: (r) => r.releasedAssignmentId.slice(0, 8) },
      { header: 'Replacement', accessorFn: (r) => r.replacementAssignmentId.slice(0, 8) },
      { header: 'Reason', accessorKey: 'reason' },
      { header: 'Created', accessorFn: (r) => r.createdAt.slice(0, 19).replace('T', ' ') },
    ],
    []
  );

  const notifColumns = useMemo<ColumnDef<NotificationItem, unknown>[]>(
    () => [
      {
        header: 'Kind',
        accessorKey: 'itemKind',
      },
      { header: 'Title', accessorKey: 'title' },
      {
        header: 'Severity',
        cell: ({ row }) => (
          <span
            className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${severityBadgeClass(
              row.original.severity
            )}`}
          >
            {row.original.severity}
          </span>
        ),
      },
      { header: 'Status', accessorKey: 'status' },
      {
        header: 'Read State',
        cell: ({ row }) =>
          row.original.read ? (
            <span className="text-xs text-[#64748B]">Read</span>
          ) : (
            <button
              type="button"
              disabled={saving || !authToken}
              onClick={() => void handleMarkRead(row.original)}
              className="min-h-11 rounded border border-[#CBD5E1] bg-white px-3 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
            >
              Mark read
            </button>
          ),
      },
    ],
    [saving, authToken]
  );

  const ratingColumns = useMemo<ColumnDef<ShiftRatingItem, unknown>[]>(
    () => [
      { header: 'Booking', accessorFn: (r) => r.bookingId.slice(0, 8) },
      {
        header: 'Direction',
        accessorFn: (r) =>
          r.raterUserId.toLowerCase() === currentUserId ? 'Given' : 'Received',
      },
      { header: 'Score', accessorFn: (r) => `${r.score} / 5` },
      { header: 'Note', accessorFn: (r) => r.note ?? '—' },
      { header: 'Created', accessorFn: (r) => r.createdAt.slice(0, 19).replace('T', ' ') },
    ],
    [currentUserId]
  );

  const tallyColumns = useMemo<ColumnDef<AccountingExportRow, unknown>[]>(
    () => [
      { header: 'Type', accessorKey: 'docKind' },
      { header: 'FY', accessorKey: 'fyCode' },
      { header: 'Number', accessorKey: 'invoiceNumber' },
      { header: 'Issue Date', accessorKey: 'issueDate' },
      { header: 'SAC', accessorKey: 'sacCode' },
      { header: 'Taxable', accessorFn: (r) => formatPaiseInr(r.taxablePaise) },
      { header: 'GST', accessorFn: (r) => formatPaiseInr(r.gstPaise) },
      { header: 'Total', accessorFn: (r) => formatPaiseInr(r.totalPaise) },
      { header: 'Ref Invoice', accessorFn: (r) => r.referenceInvoiceNumber ?? '—' },
    ],
    []
  );

  return (
    <section
      aria-label="Day-One Operations"
      className="space-y-4 rounded-lg border border-[#E2E8F0] bg-white p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div>
          <h2 className="text-base font-semibold text-[#0F172A]">Day-One Operations</h2>
          <p className="mt-0.5 text-xs text-[#475569]">
            Atomic shift swaps, caller-scoped notification bell, mutual ratings, and Tally-compatible CSV export (live API sync pending). ₹0 worker fee forever.
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded border px-2.5 py-1 text-[11px] font-semibold ${
            isLive
              ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#14532D]'
              : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
          }`}
        >
          {isLive ? DAY_ONE_LIVE_BADGE : DAY_ONE_OFFLINE_BADGE}
        </span>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Day-One sections">
        {visibleTabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleTabChange(t.id)}
              className={`min-h-11 inline-flex items-center gap-2 rounded-md border px-3.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-[#0F172A] bg-[#0F172A] text-white'
                  : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
              }`}
            >
              {t.id === 'swaps' && <Repeat2 className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.id === 'notifications' && <Bell className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.id === 'ratings' && <Star className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.id === 'tally-export' && <Download className="h-3.5 w-3.5" aria-hidden="true" />}
              {t.label}
              {t.id === 'notifications' && activeTab === 'notifications' && (
                <span className="ml-1 rounded bg-white/20 px-1.5 py-0.5 text-[10px]">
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
          className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs text-[#14532D]"
        >
          {feedback}
        </div>
      )}
      {mutError && (
        <div
          role="alert"
          className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
        >
          {mutError}
        </div>
      )}

      {!authToken && (
        <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#475569]">
          Sign in with a verified session to load live records or submit updates. No synthetic rows are shown.
        </div>
      )}

      {isTabAllowed && activeTab === 'swaps' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSwapSubmit}
            className="grid grid-cols-1 gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-3"
          >
            <label className="block text-xs font-medium text-[#334155]">
              Released Assignment UUID
              <input
                type="text"
                required
                value={releasedAssignmentId}
                onChange={(e) => setReleasedAssignmentId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="mt-1 min-h-11 w-full rounded-md border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Replacement Worker UUID
              <input
                type="text"
                required
                value={replacementWorkerUserId}
                onChange={(e) => setReplacementWorkerUserId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="mt-1 min-h-11 w-full rounded-md border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Reason (masked — no PII)
              <input
                type="text"
                required
                maxLength={250}
                value={swapReason}
                onChange={(e) => setSwapReason(e.target.value)}
                placeholder="Shift handover due to transit delay"
                className="mt-1 min-h-11 w-full rounded-md border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
              />
            </label>
            <div className="sm:col-span-3 flex items-center justify-between gap-2">
              <p className="text-[11px] text-[#64748B]">
                Runs atomically: if the replacement worker overlaps another shift, the original assignment remains active.
              </p>
              <button
                type="submit"
                disabled={saving || !authToken}
                className="min-h-11 rounded-md bg-[#0F172A] px-4 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                {saving ? 'Swapping…' : 'Execute Atomic Swap'}
              </button>
            </div>
          </form>

          <DataTableShell
            ariaLabel="Atomic shift swaps history"
            data={swapsRes.data?.items ?? []}
            columns={swapColumns}
            loading={swapsRes.status === 'loading'}
            error={swapsRes.status === 'error' ? swapsRes.error : null}
            emptyMessage="No shift swaps recorded yet."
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155]">
                Source
                <select
                  value={notifKindFilter}
                  onChange={(e) => setNotifKindFilter(e.target.value as 'ALL' | NotificationKind)}
                  className="min-h-11 rounded-md border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A]"
                >
                  <option value="ALL">All</option>
                  <option value="SHIFT_ALERT">Shift Alerts</option>
                  <option value="OUTBOX">Outbox</option>
                  <option value="DPDP_REQUEST">Privacy Requests</option>
                </select>
              </label>
              <label className="inline-flex min-h-11 items-center gap-2 text-xs text-[#334155]">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(e) => setUnreadOnly(e.target.checked)}
                />
                Unread only
              </label>
            </div>
            <div className="text-xs font-medium text-[#0F172A]">
              Unread: <span className="tabular-nums font-semibold">{unreadCountDisplay}</span>
            </div>
          </div>

          <DataTableShell
            ariaLabel="In-app notifications inbox"
            data={notifRes.data?.items ?? []}
            columns={notifColumns}
            loading={notifRes.status === 'loading'}
            error={notifRes.status === 'error' ? notifRes.error : null}
            emptyMessage="No notifications found for your account."
            onRefresh={() => notifRes.reload()}
          />
        </div>
      )}

      {isTabAllowed && activeTab === 'ratings' && (
        <div className="space-y-4">
          <form
            onSubmit={handleRatingSubmit}
            className="grid grid-cols-1 gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-4"
          >
            <label className="block text-xs font-medium text-[#334155]">
              Booking UUID
              <input
                type="text"
                required
                value={ratingBookingId}
                onChange={(e) => setRatingBookingId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="mt-1 min-h-11 w-full rounded-md border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Ratee User UUID
              <input
                type="text"
                required
                value={rateeUserId}
                onChange={(e) => setRateeUserId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="mt-1 min-h-11 w-full rounded-md border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
              />
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Score (1–5)
              <select
                value={ratingScore}
                onChange={(e) => setRatingScore(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-md border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
              >
                <option value="5">5 — Excellent</option>
                <option value="4">4 — Good</option>
                <option value="3">3 — Satisfactory</option>
                <option value="2">2 — Needs Improvement</option>
                <option value="1">1 — Issue Reported</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-[#334155]">
              Note (optional, no PII)
              <input
                type="text"
                maxLength={200}
                value={ratingNote}
                onChange={(e) => setRatingNote(e.target.value)}
                placeholder="Punctual handover"
                className="mt-1 min-h-11 w-full rounded-md border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
              />
            </label>
            <div className="sm:col-span-4 flex items-center justify-between gap-2">
              <p className="text-[11px] text-[#64748B]">
                Ratings are append-only. Self-ratings and duplicate ratings per booking are blocked by the database.
              </p>
              <button
                type="submit"
                disabled={saving || !authToken}
                className="min-h-11 rounded-md bg-[#0F172A] px-4 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                {saving ? 'Submitting…' : 'Submit Rating'}
              </button>
            </div>
          </form>

          <DataTableShell
            ariaLabel="Mutual shift ratings"
            data={ratingsRes.data?.items ?? []}
            columns={ratingColumns}
            loading={ratingsRes.status === 'loading'}
            error={ratingsRes.status === 'error' ? ratingsRes.error : null}
            emptyMessage="No ratings recorded yet."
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
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="block text-xs font-medium text-[#334155]">
                Financial Year (optional, NN-NN)
                <input
                  type="text"
                  value={fyCodeFilter}
                  onChange={(e) => setFyCodeFilter(e.target.value)}
                  placeholder="26-27"
                  pattern="[0-9]{2}-[0-9]{2}"
                  className="mt-1 min-h-11 w-32 rounded-md border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
                />
              </label>
              <button
                type="button"
                onClick={() => setAppliedFyCode(fyCodeFilter.trim())}
                className="min-h-11 rounded-md border border-[#CBD5E1] bg-white px-3.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                Apply Filter
              </button>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-[#475569]">
                Rows: <strong className="tabular-nums text-[#0F172A]">{tallyRowCountDisplay}</strong>
              </span>
              <button
                type="button"
                disabled={!tallyRes.data || tallyRes.data.rows.length === 0}
                onClick={handleExportCsv}
                className="min-h-11 inline-flex items-center gap-2 rounded-md bg-[#0F172A] px-4 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export Formula-Safe CSV
              </button>
            </div>
          </div>

          <p className="text-[11px] text-[#64748B]">
            Tally-compatible CSV export — live API sync pending. Values are formula-escaped before download; worker fee stays ₹0.
          </p>

          <DataTableShell
            ariaLabel="Tally-compatible GST invoice export rows"
            data={tallyRes.data?.rows ?? []}
            columns={tallyColumns}
            loading={tallyRes.status === 'loading'}
            error={tallyRes.status === 'error' ? tallyRes.error : null}
            emptyMessage="No invoice or adjustment note rows match this filter."
            onRefresh={() => tallyRes.reload()}
          />
        </div>
      )}
    </section>
  );
}
