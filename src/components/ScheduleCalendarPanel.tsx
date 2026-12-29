/**
 * AtithiOps — Wave V4-08E.1 (2/2): Authoritative Zero-Dep Schedule Calendar Panel
 *
 * Security & UI Invariants:
 *   - Zero external calendar libraries; pure TypeScript + `--ao-*` Light Mode tokens only.
 *   - Zero browser storage APIs: all state stays strictly in React memory.
 *   - Uses `credentials: 'include'` + `buildCookieRequestHeaders` (`X-CSRF-Token` on mutations) + `AbortController`.
 *   - Honest loading, empty ("No scheduled shifts in this range"), and error ("Data unavailable") states.
 *   - Desktop 7-column Mon-Sun week view + Mobile single-column Agenda cards (`min-h-11` interactive targets).
 *   - Enforces UI Maker != Checker and surfaces server `409 SCHEDULE_OVERLAP` & `VERSION_CONFLICT` clearly.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  buildCookieRequestHeaders,
  buildScheduleCalendarQuery,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  validateScheduleCalendarResponse,
  validateScheduleChangeCreateResponse,
  validateScheduleChangeDecisionResponse,
  type ClientBookingStatus,
  type ClientScheduleCalendarItem,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

export interface ScheduleCalendarPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  onOpenBooking?: (bookingId: string) => void;
  onBookingScheduleUpdated?: (bookingId: string) => void;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

const DAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

const BOOKING_STATUS_TONE: Record<ClientBookingStatus, StatusPillTone> = {
  OPEN: 'petrol',
  ALLOCATED: 'petrol',
  IN_PROGRESS: 'warn',
  RECONCILING: 'warn',
  CLOSED: 'success',
  CANCELLED: 'neutral',
};

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function startOfMondayWeek(date: Date): Date {
  const local = startOfLocalDay(date);
  const day = local.getDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return new Date(local.getFullYear(), local.getMonth(), local.getDate() + diffToMonday, 0, 0, 0, 0);
}

function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toLocalDateTimeInputValue(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const dt = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function formatShortDateLabel(date: Date): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
    }).format(date);
  } catch {
    return toDayKey(date);
  }
}

function formatTimeRange(startIso: string, endIso: string): string {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 'Time unavailable';
  try {
    const timeFmt = new Intl.DateTimeFormat('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const startTime = timeFmt.format(new Date(startMs));
    const endTime = timeFmt.format(new Date(endMs));
    const sameDay = toDayKey(new Date(startMs)) === toDayKey(new Date(endMs));
    if (sameDay) {
      return `${startTime} – ${endTime}`;
    }
    const dayFmt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' });
    return `${startTime} – ${dayFmt.format(new Date(endMs))} ${endTime}`;
  } catch {
    return `${startIso.slice(11, 16)} – ${endIso.slice(11, 16)}`;
  }
}

function formatFullDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unavailable';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function readScheduleErrorPayload(
  payload: unknown,
  fallbackStatus: number
): { code: string; message: string } {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const code =
    typeof obj.code === 'string' && obj.code.trim()
      ? obj.code.trim()
      : typeof obj.error === 'string' && obj.error.trim()
        ? obj.error.trim()
        : `HTTP_${fallbackStatus}`;
  const rawMessage =
    typeof obj.message === 'string' && obj.message.trim()
      ? obj.message.trim()
      : typeof obj.error === 'string' && obj.error.trim() && obj.error.trim() !== code
        ? obj.error.trim()
        : typeof obj.reason === 'string' && obj.reason.trim()
          ? obj.reason.trim()
          : '';
  return {
    code,
    message: rawMessage || `Request failed (${code})`,
  };
}

export default function ScheduleCalendarPanel({
  authToken,
  authUser,
  onOpenBooking,
  onBookingScheduleUpdated,
  onCurrentSessionRevoked,
}: ScheduleCalendarPanelProps) {
  const [windowStart, setWindowStart] = useState<Date>(() => startOfMondayWeek(new Date()));
  const [windowDays, setWindowDays] = useState<7 | 14>(7);

  const [items, setItems] = useState<ClientScheduleCalendarItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<{ code: string; message: string } | null>(null);

  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [draftStart, setDraftStart] = useState('');
  const [draftEnd, setDraftEnd] = useState('');
  const [draftReason, setDraftReason] = useState('');
  const [actionBusy, setActionBusy] = useState<'submit' | 'APPROVE' | 'REJECT' | null>(null);
  const [actionError, setActionError] = useState<{
    status: number;
    code: string;
    message: string;
  } | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const requestGenRef = useRef(0);

  const windowEnd = useMemo(
    () => new Date(windowStart.getTime() + windowDays * ONE_DAY_MS),
    [windowStart, windowDays]
  );

  const loadCalendar = useCallback(
    async (opts?: { cursor?: string | null; append?: boolean }) => {
      if (!authToken || !authUser) {
        setItems([]);
        setNextCursor(null);
        return;
      }
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      requestGenRef.current += 1;
      const gen = requestGenRef.current;

      const isAppend = Boolean(opts?.append && opts?.cursor);
      if (isAppend) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setLoadError(null);
      }

      try {
        const query = buildScheduleCalendarQuery({
          from: windowStart.toISOString(),
          to: windowEnd.toISOString(),
          cursor: opts?.cursor ?? null,
          limit: 50,
        });
        const res = await fetch(`/api/v1/schedule/calendar?${query}`, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        });
        if (controller.signal.aborted || gen !== requestGenRef.current) return;

        const payload: unknown = await res.json().catch(() => null);
        if (!res.ok) {
          const err = readScheduleErrorPayload(payload, res.status);
          if (shouldClearSessionForAuthError(res.status, err.code)) {
            onCurrentSessionRevoked?.({
              status: res.status,
              code: err.code,
              message: formatReauthBannerMessage(err.code),
            });
            return;
          }
          if (!isAppend) {
            setItems([]);
            setNextCursor(null);
          }
          setLoadError(err);
          return;
        }

        const validated = validateScheduleCalendarResponse(payload);
        if (!validated.ok) {
          if (!isAppend) {
            setItems([]);
            setNextCursor(null);
          }
          setLoadError({
            code: 'INVALID_RESPONSE_SCHEMA',
            message: validated.reason,
          });
          return;
        }

        setLoadError(null);
        setAsOf(validated.value.asOf);
        setNextCursor(validated.value.nextCursor);
        if (isAppend) {
          setItems((prev) => {
            const seen = new Set(prev.map((row) => row.bookingId));
            const merged = [...prev];
            for (const row of validated.value.items) {
              if (!seen.has(row.bookingId)) {
                seen.add(row.bookingId);
                merged.push(row);
              }
            }
            return merged;
          });
        } else {
          setItems(validated.value.items);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (gen !== requestGenRef.current) return;
        if (!isAppend) {
          setItems([]);
          setNextCursor(null);
        }
        setLoadError({
          code: 'NETWORK_ERROR',
          message: 'Unable to reach scheduling service.',
        });
      } finally {
        if (!controller.signal.aborted && gen === requestGenRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [authToken, authUser, windowStart, windowEnd, onCurrentSessionRevoked]
  );

  useEffect(() => {
    void loadCalendar();
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [loadCalendar]);

  const selectedItem = useMemo(
    () => items.find((item) => item.bookingId === selectedBookingId) ?? null,
    [items, selectedBookingId]
  );

  const openShiftDetail = (item: ClientScheduleCalendarItem) => {
    setSelectedBookingId(item.bookingId);
    setDraftStart(toLocalDateTimeInputValue(item.startsAt));
    setDraftEnd(toLocalDateTimeInputValue(item.endsAt));
    setDraftReason('');
    setActionError(null);
    setActionNotice(null);
  };

  const daysInWindow = useMemo(() => {
    return Array.from({ length: windowDays }, (_, index) => {
      const date = new Date(
        windowStart.getFullYear(),
        windowStart.getMonth(),
        windowStart.getDate() + index,
        0,
        0,
        0,
        0
      );
      return {
        date,
        key: toDayKey(date),
      };
    });
  }, [windowStart, windowDays]);

  const weekRows = useMemo(() => {
    const rows: Array<typeof daysInWindow> = [];
    for (let i = 0; i < daysInWindow.length; i += 7) {
      rows.push(daysInWindow.slice(i, i + 7));
    }
    return rows;
  }, [daysInWindow]);

  const itemsByDayKey = useMemo(() => {
    const map = new Map<string, ClientScheduleCalendarItem[]>();
    const firstKey = daysInWindow[0]?.key ?? '';
    const lastKey = daysInWindow[daysInWindow.length - 1]?.key ?? '';

    for (const item of items) {
      const startMs = Date.parse(item.startsAt);
      let bucketKey = Number.isFinite(startMs) ? toDayKey(new Date(startMs)) : firstKey;
      // Shifts starting before the visible window that extend into it appear on the first visible day
      if (firstKey && bucketKey < firstKey) {
        bucketKey = firstKey;
      } else if (lastKey && bucketKey > lastKey) {
        bucketKey = lastKey;
      }
      const list = map.get(bucketKey);
      if (list) {
        list.push(item);
      } else {
        map.set(bucketKey, [item]);
      }
    }
    return map;
  }, [items, daysInWindow]);

  const todayKey = toDayKey(new Date());

  const agendaDays = useMemo(() => {
    return daysInWindow.filter(
      (day) => (itemsByDayKey.get(day.key)?.length ?? 0) > 0 || day.key === todayKey
    );
  }, [daysInWindow, itemsByDayKey, todayKey]);

  const rangeHeadingLabel = useMemo(() => {
    const inclusiveEnd = new Date(windowEnd.getTime() - 1);
    return `${formatShortDateLabel(windowStart)} – ${formatShortDateLabel(inclusiveEnd)}`;
  }, [windowStart, windowEnd]);

  const handleSubmitScheduleChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem || !authUser || authUser.role === 'WORKER') return;

    const startMs = Date.parse(draftStart);
    const endMs = Date.parse(draftEnd);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      setActionError({
        status: 400,
        code: 'INVALID_DATE_RANGE',
        message: 'Proposed end time must be strictly after proposed start time.',
      });
      return;
    }

    const trimmedReason = draftReason.trim();
    if (trimmedReason.length < 5 || trimmedReason.length > 250) {
      setActionError({
        status: 400,
        code: 'INVALID_REASON',
        message: 'Reason must be between 5 and 250 characters.',
      });
      return;
    }

    setActionBusy('submit');
    setActionError(null);
    setActionNotice(null);

    try {
      const res = await fetch(
        `/api/v1/bookings/${encodeURIComponent(selectedItem.bookingId)}/schedule-changes`,
        {
          method: 'POST',
          credentials: 'include',
          headers: buildCookieRequestHeaders({
            method: 'POST',
            includeCsrf: true,
            hasJsonBody: true,
          }),
          body: JSON.stringify({
            startsAt: new Date(startMs).toISOString(),
            endsAt: new Date(endMs).toISOString(),
            reason: trimmedReason,
            expectedBookingVersion: selectedItem.rowVersion,
          }),
        }
      );

      const payload: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const err = readScheduleErrorPayload(payload, res.status);
        if (shouldClearSessionForAuthError(res.status, err.code)) {
          onCurrentSessionRevoked?.({
            status: res.status,
            code: err.code,
            message: formatReauthBannerMessage(err.code),
          });
          return;
        }
        setActionError({ status: res.status, ...err });
        if (res.status === 409) {
          void loadCalendar();
        }
        return;
      }

      const validated = validateScheduleChangeCreateResponse(payload);
      if (!validated.ok) {
        setActionError({
          status: res.status,
          code: 'INVALID_RESPONSE_SCHEMA',
          message: validated.reason,
        });
        return;
      }

      setDraftReason('');
      setActionNotice(
        'Schedule change request submitted. A second reviewer (ADMIN or owning BUYER) must approve or reject it.'
      );
      await loadCalendar();
    } catch {
      setActionError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Network error submitting schedule change request.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  const handleDecidePendingChange = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!selectedItem || !selectedItem.pendingScheduleChange || !authUser) return;
    if (authUser.role !== 'ADMIN' && authUser.role !== 'BUYER') return;

    const pending = selectedItem.pendingScheduleChange;
    setActionBusy(decision === 'APPROVED' ? 'APPROVE' : 'REJECT');
    setActionError(null);
    setActionNotice(null);

    try {
      const res = await fetch(`/api/v1/schedule/changes/${encodeURIComponent(pending.id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: buildCookieRequestHeaders({
          method: 'PATCH',
          includeCsrf: true,
          hasJsonBody: true,
        }),
        body: JSON.stringify({
          status: decision,
          expectedRowVersion: pending.rowVersion,
        }),
      });

      const payload: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const err = readScheduleErrorPayload(payload, res.status);
        if (shouldClearSessionForAuthError(res.status, err.code)) {
          onCurrentSessionRevoked?.({
            status: res.status,
            code: err.code,
            message: formatReauthBannerMessage(err.code),
          });
          return;
        }
        setActionError({ status: res.status, ...err });
        if (
          res.status === 409 &&
          err.code !== 'SCHEDULE_OVERLAP'
        ) {
          void loadCalendar();
        }
        return;
      }

      const validated = validateScheduleChangeDecisionResponse(payload);
      if (!validated.ok) {
        setActionError({
          status: res.status,
          code: 'INVALID_RESPONSE_SCHEMA',
          message: validated.reason,
        });
        return;
      }

      setActionNotice(
        decision === 'APPROVED'
          ? 'Schedule change approved and booking timing updated.'
          : 'Schedule change request rejected.'
      );
      await loadCalendar();
      onBookingScheduleUpdated?.(selectedItem.bookingId);
    } catch {
      setActionError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Network error reviewing schedule change.',
      });
    } finally {
      setActionBusy(null);
    }
  };

  if (!authToken || !authUser) {
    return (
      <SurfaceCard elevation={1} padding="md" className="space-y-2" data-testid="schedule-calendar-panel">
        <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">Schedule Calendar</h2>
        <p className="text-sm text-[var(--ao-muted)]">Sign in to view live scheduled shifts.</p>
      </SurfaceCard>
    );
  }

  const canRequestScheduleChange =
    authUser.role === 'ADMIN' || authUser.role === 'BUYER' || authUser.role === 'AGENCY';
  const canDecideScheduleChange = authUser.role === 'ADMIN' || authUser.role === 'BUYER';
  const isTerminalSelected =
    selectedItem?.status === 'CLOSED' || selectedItem?.status === 'CANCELLED';
  const pendingChange = selectedItem?.pendingScheduleChange ?? null;
  const isSelfRequested = Boolean(
    pendingChange &&
      pendingChange.requestedByUserId.toLowerCase() === authUser.sub.toLowerCase()
  );

  const renderShiftCard = (item: ClientScheduleCalendarItem, compactLabel: boolean) => {
    const isSelected = selectedBookingId === item.bookingId;
    return (
      <button
        key={item.bookingId}
        type="button"
        data-testid={`schedule-shift-card-${item.bookingId}`}
        onClick={() => openShiftDetail(item)}
        className={`ao-focus w-full min-h-11 text-left rounded-[var(--ao-radius-sm)] border p-2 transition-colors space-y-1 ${
          isSelected
            ? 'border-[var(--ao-petrol)] bg-[var(--ao-petrol-tint)]'
            : 'border-[var(--ao-border)] bg-[var(--ao-surface)] hover:bg-[var(--ao-hover-tint)]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-xs font-semibold text-[var(--ao-ink)] break-words min-w-0">
            {item.title}
          </span>
          <StatusPill
            tone={BOOKING_STATUS_TONE[item.status]}
            label={item.status}
            showDot={false}
            mono
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-[var(--ao-ink-soft)]">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--ao-muted)]" aria-hidden="true" />
            {formatTimeRange(item.startsAt, item.endsAt)}
          </span>
          <span>
            {item.assignedCount}/{item.headcount}
          </span>
        </div>
        {!compactLabel && (
          <div className="text-[11px] text-[var(--ao-muted)] break-words">
            {item.roleCode} · v{item.rowVersion}
          </div>
        )}
        {item.myAssignmentStatus && (
          <div>
            <StatusPill
              tone={item.myAssignmentStatus === 'ACCEPTED' ? 'success' : 'petrol'}
              label={`My shift: ${item.myAssignmentStatus}`}
              showDot={false}
              mono
            />
          </div>
        )}
        {item.pendingScheduleChange && (
          <div>
            <StatusPill
              tone="warn"
              label="Time change pending"
              showDot={false}
            />
          </div>
        )}
      </button>
    );
  };

  return (
    <section
      data-testid="schedule-calendar-panel"
      aria-label="Authoritative Schedule Calendar"
      className="space-y-4"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Calendar className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">
                {authUser.role === 'WORKER'
                  ? 'Upcoming Shifts Schedule'
                  : authUser.role === 'BUYER'
                    ? 'Event Schedule Calendar'
                    : authUser.role === 'AGENCY'
                      ? 'Confirmed Shift Calendar'
                      : 'Master Schedule Calendar'}
              </h2>
              <StatusPill tone="petrol" label={rangeHeadingLabel} showDot={false} />
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              {authUser.role === 'WORKER'
                ? 'Assigned shifts with live timing and overlap protection.'
                : 'Authoritative shift timing with Maker != Checker approval and GiST worker overlap protection.'}
              {asOf ? ` Updated ${formatFullDateTime(asOf)}.` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Calendar window length"
              className="inline-flex rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-1"
            >
              <button
                type="button"
                data-testid="schedule-window-7d"
                aria-pressed={windowDays === 7}
                onClick={() => setWindowDays(7)}
                className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors ${
                  windowDays === 7
                    ? 'bg-[var(--ao-surface)] text-[var(--ao-ink)] shadow-[var(--ao-elevation-1)]'
                    : 'text-[var(--ao-muted)] hover:text-[var(--ao-ink)]'
                }`}
              >
                Week
              </button>
              <button
                type="button"
                data-testid="schedule-window-14d"
                aria-pressed={windowDays === 14}
                onClick={() => setWindowDays(14)}
                className={`ao-focus min-h-11 px-3 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors ${
                  windowDays === 14
                    ? 'bg-[var(--ao-surface)] text-[var(--ao-ink)] shadow-[var(--ao-elevation-1)]'
                    : 'text-[var(--ao-muted)] hover:text-[var(--ao-ink)]'
                }`}
              >
                2 Weeks
              </button>
            </div>

            <Button
              type="button"
              variant="secondary"
              data-testid="schedule-prev-btn"
              disabled={loading}
              onClick={() =>
                setWindowStart(
                  (prev) =>
                    new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() - 7, 0, 0, 0, 0)
                )
              }
              className="text-xs"
            >
              Prev
            </Button>
            <Button
              type="button"
              variant="secondary"
              data-testid="schedule-today-btn"
              disabled={loading}
              onClick={() => setWindowStart(startOfMondayWeek(new Date()))}
              className="text-xs"
            >
              Today
            </Button>
            <Button
              type="button"
              variant="secondary"
              data-testid="schedule-next-btn"
              disabled={loading}
              onClick={() =>
                setWindowStart(
                  (prev) =>
                    new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + 7, 0, 0, 0, 0)
                )
              }
              className="text-xs"
            >
              Next
            </Button>
            <Button
              type="button"
              variant="secondary"
              data-testid="schedule-refresh-btn"
              disabled={loading}
              onClick={() => void loadCalendar()}
              leftIcon={
                <RefreshCw
                  className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              }
              className="text-xs"
            >
              Refresh
            </Button>
          </div>
        </div>

        {loadError && (
          <div
            role="alert"
            data-testid="schedule-calendar-error"
            className="flex flex-wrap items-start justify-between gap-3 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <div className="font-semibold">Data unavailable</div>
                <div className="break-words">
                  {loadError.code}: {loadError.message}
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              data-testid="schedule-retry-btn"
              onClick={() => void loadCalendar()}
              className="text-xs"
            >
              Retry
            </Button>
          </div>
        )}

        {loading && items.length === 0 ? (
          <div
            role="status"
            aria-label="Loading schedule calendar"
            data-testid="schedule-calendar-loading"
            className="space-y-3"
          >
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-20 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] animate-pulse"
              />
            ))}
          </div>
        ) : !loadError && items.length === 0 ? (
          <div
            data-testid="schedule-calendar-empty"
            className="p-6 text-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-1"
          >
            <p className="text-sm font-medium text-[var(--ao-ink)]">
              No scheduled shifts in this range
            </p>
            <p className="text-xs text-[var(--ao-muted)]">
              {authUser.role === 'WORKER'
                ? 'Accepted shifts assigned to you inside these dates will appear here.'
                : 'Shift bookings overlapping this date window will appear here.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop: 7-column Mon-Sun calendar layout */}
            <div
              role="grid"
              aria-label="Weekly schedule grid"
              data-testid="schedule-desktop-grid"
              className="hidden md:flex flex-col gap-3"
            >
              <div role="row" className="flex gap-2">
                {DAY_HEADERS.map((dayName) => (
                  <div
                    key={dayName}
                    role="columnheader"
                    className="flex-1 min-w-0 text-xs font-semibold text-[var(--ao-muted)] px-2"
                  >
                    {dayName}
                  </div>
                ))}
              </div>
              {weekRows.map((row, rowIdx) => (
                <div key={rowIdx} role="row" className="flex gap-2 items-stretch">
                  {row.map((day) => {
                    const dayItems = itemsByDayKey.get(day.key) ?? [];
                    const isToday = day.key === todayKey;
                    return (
                      <div
                        key={day.key}
                        role="gridcell"
                        data-testid={`schedule-grid-day-${day.key}`}
                        className={`flex-1 min-w-0 rounded-[var(--ao-radius-md)] border p-2 flex flex-col gap-2 ${
                          isToday
                            ? 'border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)]'
                            : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-xs">
                          <span className="font-semibold text-[var(--ao-ink)] ao-tabular">
                            {day.date.getDate()}{' '}
                            {day.date.toLocaleString('en-IN', { month: 'short' })}
                          </span>
                          {dayItems.length > 0 && (
                            <span className="font-mono text-[11px] text-[var(--ao-muted)]">
                              {dayItems.length}
                            </span>
                          )}
                        </div>
                        {dayItems.length === 0 ? (
                          <div className="text-[11px] text-[var(--ao-muted)] py-2">
                            No shifts
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {dayItems.map((item) => renderShiftCard(item, true))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            {/* Mobile: Single-column chronological Agenda cards */}
            <div
              data-testid="schedule-mobile-agenda"
              className="md:hidden grid grid-cols-1 gap-3"
            >
              {agendaDays.map((day) => {
                const dayItems = itemsByDayKey.get(day.key) ?? [];
                const isToday = day.key === todayKey;
                return (
                  <div
                    key={day.key}
                    data-testid={`schedule-agenda-day-${day.key}`}
                    className={`rounded-[var(--ao-radius-md)] border p-3 space-y-2 min-w-0 ${
                      isToday
                        ? 'border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)]'
                        : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--ao-ink)]">
                        {formatShortDateLabel(day.date)}
                        {isToday ? ' · Today' : ''}
                      </span>
                      <StatusPill
                        tone="neutral"
                        label={`${dayItems.length} ${dayItems.length === 1 ? 'shift' : 'shifts'}`}
                        showDot={false}
                      />
                    </div>
                    {dayItems.length === 0 ? (
                      <p className="text-xs text-[var(--ao-muted)]">No shifts scheduled today.</p>
                    ) : (
                      <div className="space-y-2">
                        {dayItems.map((item) => renderShiftCard(item, false))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {nextCursor && (
              <div className="pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  loading={loadingMore}
                  disabled={loadingMore}
                  onClick={() => void loadCalendar({ cursor: nextCursor, append: true })}
                  className="w-full text-xs"
                >
                  {loadingMore ? 'Loading more shifts…' : 'Load More Shifts'}
                </Button>
              </div>
            )}
          </>
        )}
      </SurfaceCard>

      {/* Inline Shift Detail & Schedule-Change Request / Approval Drawer */}
      {selectedItem && (
        <SurfaceCard
          as="section"
          elevation={2}
          padding="md"
          data-testid="schedule-detail-drawer"
          aria-label="Selected shift schedule controls"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-[var(--ao-ink)] break-words">
                  {selectedItem.title}
                </h3>
                <StatusPill
                  tone={BOOKING_STATUS_TONE[selectedItem.status]}
                  label={selectedItem.status}
                  showDot={false}
                  mono
                />
              </div>
              <p className="text-xs font-mono text-[var(--ao-muted)] break-words">
                {selectedItem.roleCode} · {selectedItem.assignedCount}/{selectedItem.headcount} staffed · Booking v{selectedItem.rowVersion}
              </p>
              <p className="text-xs text-[var(--ao-ink-soft)]">
                Scheduled: {formatFullDateTime(selectedItem.startsAt)} – {formatFullDateTime(selectedItem.endsAt)}
              </p>
              {selectedItem.myAssignmentStatus && (
                <p className="text-xs font-medium text-[var(--ao-petrol)]">
                  Your assignment status: {selectedItem.myAssignmentStatus}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenBooking && (
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="schedule-open-booking-btn"
                  onClick={() => onOpenBooking(selectedItem.bookingId)}
                  className="text-xs"
                >
                  Open Booking
                </Button>
              )}
              <button
                type="button"
                data-testid="schedule-close-drawer-btn"
                aria-label="Close shift schedule drawer"
                onClick={() => {
                  setSelectedBookingId(null);
                  setActionError(null);
                  setActionNotice(null);
                }}
                className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {actionError && (
            <div
              role="alert"
              data-testid={
                actionError.code === 'SCHEDULE_OVERLAP'
                  ? 'schedule-overlap-alert'
                  : 'schedule-action-error'
              }
              className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <div className="font-semibold">
                  {actionError.status > 0
                    ? `${actionError.status} ${actionError.code}`
                    : actionError.code}
                </div>
                <div className="break-words">{actionError.message}</div>
              </div>
            </div>
          )}

          {actionNotice && (
            <div
              role="status"
              data-testid="schedule-action-notice"
              className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-xs text-[var(--ao-success-fg)]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="break-words min-w-0">{actionNotice}</span>
            </div>
          )}

          {pendingChange ? (
            <div
              data-testid="schedule-pending-change-card"
              className="rounded-[var(--ao-radius-md)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[var(--ao-ink)]">
                  Pending Schedule Change Request
                </span>
                <StatusPill
                  tone="warn"
                  label={`${pendingChange.status} · v${pendingChange.rowVersion}`}
                  showDot={false}
                  mono
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-[var(--ao-muted)]">Proposed Start</div>
                  <div className="font-medium text-[var(--ao-ink)]">
                    {formatFullDateTime(pendingChange.proposedStartAt)}
                  </div>
                </div>
                <div>
                  <div className="text-[var(--ao-muted)]">Proposed End</div>
                  <div className="font-medium text-[var(--ao-ink)]">
                    {formatFullDateTime(pendingChange.proposedEndAt)}
                  </div>
                </div>
              </div>
              <p className="text-xs text-[var(--ao-ink-soft)] break-words">
                Reason: {pendingChange.reason}
              </p>

              {canDecideScheduleChange ? (
                isSelfRequested ? (
                  <p
                    role="status"
                    data-testid="schedule-maker-checker-notice"
                    className="text-xs font-medium text-[var(--ao-warn-fg)]"
                  >
                    Maker != Checker enforced: you submitted this schedule change, so another ADMIN or owning BUYER must approve or reject it.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="primary"
                      data-testid="schedule-approve-change-btn"
                      loading={actionBusy === 'APPROVE'}
                      disabled={actionBusy !== null}
                      onClick={() => void handleDecidePendingChange('APPROVED')}
                      className="text-xs"
                    >
                      Approve Change
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      data-testid="schedule-reject-change-btn"
                      loading={actionBusy === 'REJECT'}
                      disabled={actionBusy !== null}
                      onClick={() => void handleDecidePendingChange('REJECTED')}
                      className="text-xs"
                    >
                      Reject Change
                    </Button>
                  </div>
                )
              ) : (
                <p className="text-xs text-[var(--ao-muted)]">
                  Awaiting ADMIN or owning BUYER review.
                </p>
              )}
            </div>
          ) : canRequestScheduleChange ? (
            isTerminalSelected ? (
              <p className="text-xs text-[var(--ao-muted)]">
                Closed or cancelled bookings cannot be rescheduled.
              </p>
            ) : (
              <form
                onSubmit={(e) => void handleSubmitScheduleChange(e)}
                data-testid="schedule-change-form"
                className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-4 space-y-3"
              >
                <h4 className="text-sm font-semibold text-[var(--ao-ink)]">
                  Request Schedule Time Change
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="schedule-change-start"
                      className="block text-xs font-medium text-[var(--ao-ink-soft)]"
                    >
                      Proposed Start
                    </label>
                    <input
                      id="schedule-change-start"
                      type="datetime-local"
                      required
                      value={draftStart}
                      onChange={(e) => {
                        setDraftStart(e.target.value);
                        setActionError(null);
                      }}
                      data-testid="schedule-change-start-input"
                      className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="schedule-change-end"
                      className="block text-xs font-medium text-[var(--ao-ink-soft)]"
                    >
                      Proposed End
                    </label>
                    <input
                      id="schedule-change-end"
                      type="datetime-local"
                      required
                      value={draftEnd}
                      onChange={(e) => {
                        setDraftEnd(e.target.value);
                        setActionError(null);
                      }}
                      data-testid="schedule-change-end-input"
                      className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="schedule-change-reason"
                    className="block text-xs font-medium text-[var(--ao-ink-soft)]"
                  >
                    Audit Reason (5–250 chars; no personal phone, email, PAN, or exact GPS)
                  </label>
                  <input
                    id="schedule-change-reason"
                    type="text"
                    required
                    minLength={5}
                    maxLength={250}
                    value={draftReason}
                    onChange={(e) => {
                      setDraftReason(e.target.value);
                      setActionError(null);
                    }}
                    placeholder="e.g. Ballroom setup pushed by 60 minutes per duty manager"
                    data-testid="schedule-change-reason-input"
                    className="ao-focus w-full min-h-11 px-3 text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-[var(--ao-muted)]">
                    Optimistic lock: v{selectedItem.rowVersion}
                  </span>
                  <Button
                    type="submit"
                    variant="primary"
                    data-testid="schedule-submit-change-btn"
                    loading={actionBusy === 'submit'}
                    disabled={actionBusy !== null}
                    className="text-xs whitespace-normal min-w-0"
                  >
                    Submit Change Request
                  </Button>
                </div>
              </form>
            )
          ) : (
            <p className="text-xs text-[var(--ao-muted)]">
              Read-only schedule view for workers. Contact your agency dispatcher if timing needs adjustment.
            </p>
          )}
        </SurfaceCard>
      )}
    </section>
  );
}
