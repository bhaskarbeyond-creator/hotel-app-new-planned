/**
 * B13 + Wave V4-08E.2 (2/2) — Live Attendance Summary & Venue Coverage Panel
 *
 * Security & Honesty Invariants:
 *   - Light Mode `--ao-*` CSS variables only (zero raw hexes, zero dark classes, zero banned utilities).
 *   - Zero browser storage APIs: all session and muster state stays strictly in React memory.
 *   - Fetches live PG16 data via `credentials: 'include'` + `AbortController` + 15s visibility-aware polling.
 *   - "Unknown is not zero": missing feeds, unmapped zones (`venueConfigId === null`), `replacementEta === null`,
 *     and `financeClose === null` are never coerced to zero or fake values.
 *   - M3 k >= 5 privacy: `SUPPRESSED` and density buckets (`<5`, `5-9`, `10-14`, `15+`) render band-only strings.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useI18n } from '../i18n';
import {
  LIVE_BADGE_LABEL,
  OFFLINE_BADGE_LABEL,
  isAuthoritativeShiftId,
  listShiftAlerts,
  listStandbyPool,
  updateShiftAlertStatus,
  type PilotOpsMode,
  type ShiftAlertRecord,
  type StandbyPoolRecord,
} from '../domain/pilotOpsClient';
import {
  containsRawPiiInNotes,
  createFinanceShiftClose,
  listFinanceShiftCloses,
  type FinanceShiftCloseRecord,
  type ShiftCloseStatus,
} from '../domain/waveBClient';
import {
  fetchBookingAttendanceSummary,
  fetchVenuesCoverage,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientAttendanceSummaryFinanceClose,
  type ClientAttendanceSummaryRoleRow,
  type ClientUserRole,
  type ClientVenueCoverageBand,
  type ClientVenueCoverageItem,
} from '../domain/productApiClient';
import {
  ArrivalRadialRing,
  Button,
  StatusPill,
  SurfaceCard,
  VenueScheduleGantt,
  type GanttBarTone,
  type GanttShiftBarInput,
  type StatusPillTone,
} from '../ui';

export interface MusterRoleRow {
  roleCode: string;
  roleLabel: string;
  committed: number;
  arrived: number;
  replacementEta: string | null;
  updatedAt: string;
}

export interface BuyerMusterPanelProps {
  rows?: readonly MusterRoleRow[];
  scheduleRows?: readonly GanttShiftBarInput[];
  isAuthenticated?: boolean;
  snapshotLabel?: string;
  authToken?: string | null;
  bookingId?: string | null;
  authUserRole?: ClientUserRole | null;
  onSelectBooking?: (bookingId: string) => void;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

const ATTENDANCE_POLL_INTERVAL_MS = 15_000;
const COVERAGE_WINDOW_BACK_DAYS = 1;
const COVERAGE_WINDOW_FORWARD_DAYS = 7;

const PREVIEW_MUSTER_ROWS: readonly MusterRoleRow[] = [
  {
    roleCode: 'BANQUET_CAPTAIN',
    roleLabel: 'Banquet Captain',
    committed: 2,
    arrived: 2,
    replacementEta: null,
    updatedAt: '17:58 IST',
  },
  {
    roleCode: 'BANQUET_SERVER',
    roleLabel: 'Banquet Server',
    committed: 12,
    arrived: 10,
    replacementEta: '18:25 IST (2 standby en route)',
    updatedAt: '18:02 IST',
  },
  {
    roleCode: 'BUFFET_RUNNER',
    roleLabel: 'Buffet Runner',
    committed: 8,
    arrived: 8,
    replacementEta: null,
    updatedAt: '18:00 IST',
  },
  {
    roleCode: 'BARTENDER',
    roleLabel: 'Bartender',
    committed: 4,
    arrived: 3,
    replacementEta: '18:40 IST (pending agency confirm)',
    updatedAt: '18:03 IST',
  },
];

const COVERAGE_BAND_TONE: Record<ClientVenueCoverageBand, StatusPillTone> = {
  UNKNOWN: 'neutral',
  SUPPRESSED: 'neutral',
  FULL: 'success',
  HIGH: 'petrol',
  PARTIAL: 'warn',
  LOW: 'danger',
};

const COVERAGE_BAND_LABEL: Record<ClientVenueCoverageBand, string> = {
  UNKNOWN: 'Unknown',
  SUPPRESSED: 'Suppressed (k < 5)',
  FULL: 'Full (100%+)',
  HIGH: 'High (80–99%)',
  PARTIAL: 'Partial (50–79%)',
  LOW: 'Low (<50%)',
};

export function formatRoleCodeLabel(roleCode: string): string {
  const trimmed = roleCode.trim();
  if (!trimmed) return 'Hospitality Role';
  return trimmed
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatIstShortTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unavailable';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const h = parts.find((p) => p.type === 'hour')?.value ?? '';
    const m = parts.find((p) => p.type === 'minute')?.value ?? '';
    return h && m ? `${h}:${m} IST` : iso.slice(11, 16) + ' UTC';
  } catch {
    return iso.slice(11, 16) + ' UTC';
  }
}

function formatIstTimestampFromIso(iso?: string | null): string {
  const ms = iso ? Date.parse(iso) : Date.now();
  if (!Number.isFinite(ms)) return 'Unavailable';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')} IST`;
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

function toIstMinutesOfDay(iso: string): number | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const istMs = ms + 330 * 60 * 1000;
  const dt = new Date(istMs);
  return dt.getUTCHours() * 60 + dt.getUTCMinutes();
}

export function mapAttendanceSummaryRowsToMusterRows(
  rows: readonly ClientAttendanceSummaryRoleRow[]
): MusterRoleRow[] {
  return rows.map((row) => ({
    roleCode: row.roleCode,
    roleLabel: formatRoleCodeLabel(row.roleCode),
    committed: row.committed,
    arrived: row.arrived,
    replacementEta: row.replacementEta,
    updatedAt: formatIstShortTime(row.updatedAt),
  }));
}

export function mapCoverageItemsToGanttRows(
  items: readonly ClientVenueCoverageItem[]
): GanttShiftBarInput[] {
  return items.map((item) => {
    const rawStart = toIstMinutesOfDay(item.startsAt);
    const rawEnd = toIstMinutesOfDay(item.endsAt);
    const startMin = rawStart ?? 16 * 60;
    const endMin =
      rawEnd !== null && rawEnd > startMin
        ? rawEnd
        : rawEnd !== null && rawEnd <= startMin
          ? 24 * 60
          : Math.min(24 * 60, startMin + 240);
    const tone: GanttBarTone =
      item.coverageBand === 'FULL'
        ? 'success'
        : item.coverageBand === 'PARTIAL' || item.coverageBand === 'LOW'
          ? 'warn'
          : item.coverageBand === 'HIGH'
            ? 'petrol'
            : 'brass';
    return {
      id: item.bookingId,
      roleLabel: item.zoneCode
        ? `${formatRoleCodeLabel(item.roleCode)} · ${item.zoneCode}`
        : formatRoleCodeLabel(item.roleCode),
      crewCount: item.committedHeadcount,
      startMin,
      endMin,
      tone,
    };
  });
}

export function shouldPollAttendanceCoverage(
  visibilityState: string | undefined,
  isLiveSession: boolean,
  hasExplicitRowsProp: boolean
): boolean {
  if (!isLiveSession || hasExplicitRowsProp) return false;
  return visibilityState !== 'hidden';
}

/**
 * Computes muster totals by summing each role's deficit independently so surplus in
 * one role never masks a shortfall in another.
 */
export function computeMusterTotals(rows: readonly MusterRoleRow[]) {
  const committed = rows.reduce((sum, r) => sum + Math.max(0, r.committed), 0);
  const arrived = rows.reduce((sum, r) => sum + Math.max(0, r.arrived), 0);
  const shortfall = rows.reduce((sum, r) => sum + Math.max(0, r.committed - r.arrived), 0);
  return { committed, arrived, shortfall };
}

function buildDefaultCoverageWindow(daysForward = COVERAGE_WINDOW_FORWARD_DAYS): {
  fromIso: string;
  toIso: string;
} {
  const now = new Date();
  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - COVERAGE_WINDOW_BACK_DAYS,
    0,
    0,
    0,
    0
  );
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysForward, 23, 59, 59, 0);
  return {
    fromIso: from.toISOString(),
    toIso: to.toISOString(),
  };
}

export function BuyerMusterPanel({
  rows,
  scheduleRows,
  isAuthenticated = false,
  snapshotLabel,
  authToken,
  bookingId = null,
  authUserRole = null,
  onSelectBooking,
  onCurrentSessionRevoked,
}: BuyerMusterPanelProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<PilotOpsMode>('OFFLINE');
  const [alerts, setAlerts] = useState<ShiftAlertRecord[]>([]);
  const [standby, setStandby] = useState<StandbyPoolRecord[]>([]);
  const [shiftCloses, setShiftCloses] = useState<FinanceShiftCloseRecord[]>([]);
  const [alertError, setAlertError] = useState<string | null>(null);
  const [standbyError, setStandbyError] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeSuccess, setCloseSuccess] = useState<string | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeHeadcount, setCloseHeadcount] = useState<string>('');
  const [closeStatus, setCloseStatus] = useState<ShiftCloseStatus>('SUBMITTED');
  const [closeNotes, setCloseNotes] = useState<string>('');
  const [standbyRetrying, setStandbyRetrying] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null);

  // Live attendance summary & venue coverage state
  const [liveSummaryRows, setLiveSummaryRows] = useState<ClientAttendanceSummaryRoleRow[] | null>(
    null
  );
  const [liveFinanceClose, setLiveFinanceClose] =
    useState<ClientAttendanceSummaryFinanceClose | null>(null);
  const [liveSummaryLoading, setLiveSummaryLoading] = useState(false);
  const [liveSummaryError, setLiveSummaryError] = useState<string | null>(null);
  const [liveSummaryStaleError, setLiveSummaryStaleError] = useState<string | null>(null);
  const [coverageItems, setCoverageItems] = useState<ClientVenueCoverageItem[] | null>(null);
  const [coverageLoading, setCoverageLoading] = useState(false);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const [coverageStaleError, setCoverageStaleError] = useState<string | null>(null);
  const [coverageDays, setCoverageDays] = useState<7 | 14>(7);
  const [pickedBookingId, setPickedBookingId] = useState<string | null>(null);

  const sessionGenRef = useRef(0);
  const liveGenRef = useRef(0);
  const liveAbortRef = useRef<AbortController | null>(null);
  const liveSummaryRowsRef = useRef<ClientAttendanceSummaryRoleRow[] | null>(null);
  const coverageItemsRef = useRef<ClientVenueCoverageItem[] | null>(null);

  liveSummaryRowsRef.current = liveSummaryRows;
  coverageItemsRef.current = coverageItems;

  const isLiveSession = Boolean(isAuthenticated || authToken);
  const hasExplicitRowsProp = Boolean(rows);
  const effectiveBookingId = useMemo(() => {
    if (bookingId && isAuthoritativeShiftId(bookingId)) return bookingId;
    if (pickedBookingId && isAuthoritativeShiftId(pickedBookingId)) return pickedBookingId;
    return null;
  }, [bookingId, pickedBookingId]);

  const mappedLiveMusterRows = useMemo(
    () => (liveSummaryRows ? mapAttendanceSummaryRowsToMusterRows(liveSummaryRows) : []),
    [liveSummaryRows]
  );

  const activeRows = rows ?? (isLiveSession ? mappedLiveMusterRows : PREVIEW_MUSTER_ROWS);
  const headcountsArePreview = !rows && !isLiveSession;
  const liveFeedUnavailable = isLiveSession && !rows && mappedLiveMusterRows.length === 0;
  const attendanceDataUnavailable = liveFeedUnavailable || (isLiveSession && activeRows.length === 0);
  const usingPreview = !isLiveSession && !rows;
  const resolvedSnapshotLabel =
    snapshotLabel ?? (usingPreview ? 'Preview snapshot' : lastFetchedAt ?? 'Unavailable');
  const hasAuthoritativeBooking = Boolean(
    effectiveBookingId && isAuthoritativeShiftId(effectiveBookingId)
  );
  const isAdminRole = authUserRole === 'ADMIN';
  const isWorkerRole = authUserRole === 'WORKER';
  const canSubmitShiftClose =
    Boolean(authToken) &&
    hasAuthoritativeBooking &&
    !isWorkerRole &&
    closeHeadcount.trim() !== '' &&
    (isAdminRole || closeStatus !== 'FINANCE_APPROVED');

  const totals = useMemo(() => computeMusterTotals(activeRows), [activeRows]);
  const resolvedScheduleRows = useMemo(
    () => scheduleRows ?? (coverageItems ? mapCoverageItemsToGanttRows(coverageItems) : []),
    [scheduleRows, coverageItems]
  );

  useEffect(() => {
    if ((rows && rows.length > 0) || (isLiveSession && mappedLiveMusterRows.length > 0)) {
      setCloseHeadcount(String(totals.arrived));
    } else {
      setCloseHeadcount('');
    }
  }, [rows, isLiveSession, mappedLiveMusterRows.length, totals.arrived]);

  useEffect(() => {
    if (!isAdminRole && closeStatus === 'FINANCE_APPROVED') {
      setCloseStatus('SUBMITTED');
    }
  }, [isAdminRole, closeStatus]);

  useEffect(() => {
    setPickedBookingId(null);
  }, [authToken, authUserRole]);

  useEffect(() => {
    const gen = ++sessionGenRef.current;
    // A51-10: Immediately clear prior-session data when authToken changes/clears
    setAlerts([]);
    setStandby([]);
    setShiftCloses([]);
    setAlertError(null);
    setStandbyError(null);
    setCloseError(null);
    setCloseSuccess(null);
    setCloseBusy(false);
    setStandbyRetrying(false);
    setUpdatingId(null);
    if (!authToken) {
      setLastFetchedAt(null);
      setMode('OFFLINE');
      return;
    }
    void (async () => {
      const [alertsRes, standbyRes, closesRes] = await Promise.all([
        listShiftAlerts(authToken),
        listStandbyPool(authToken),
        authUserRole === 'WORKER'
          ? Promise.resolve(null)
          : listFinanceShiftCloses(
              authToken,
              effectiveBookingId && isAuthoritativeShiftId(effectiveBookingId)
                ? effectiveBookingId
                : null
            ),
      ]);
      if (sessionGenRef.current !== gen) return;
      if (alertsRes.ok) {
        setAlerts(alertsRes.data);
        setAlertError(null);
      } else if (alertsRes.mode === 'ERROR') {
        setAlertError(alertsRes.error);
      }
      if (standbyRes.ok) {
        setStandby(standbyRes.data);
        setStandbyError(null);
      } else {
        setStandby([]);
        setStandbyError(standbyRes.error || 'Unable to load standby pool — retry');
      }
      if (closesRes) {
        if (closesRes.ok) {
          setShiftCloses(closesRes.data);
          setCloseError(null);
        } else if (closesRes.mode === 'ERROR') {
          setCloseError(closesRes.error);
        }
      }
      if (alertsRes.ok || standbyRes.ok || closesRes?.ok) {
        setMode('LIVE');
        setLastFetchedAt((prev) => prev ?? formatIstTimestampFromIso());
      } else {
        setMode('OFFLINE');
      }
    })();
  }, [authToken, effectiveBookingId, authUserRole]);

  const loadLiveFeeds = useCallback(
    async (opts?: { background?: boolean }) => {
      if (!isLiveSession || hasExplicitRowsProp) return;
      liveAbortRef.current?.abort();
      const controller = new AbortController();
      liveAbortRef.current = controller;
      const gen = ++liveGenRef.current;

      const isBackground = Boolean(opts?.background);
      if (!isBackground) {
        if (hasAuthoritativeBooking && !liveSummaryRowsRef.current) {
          setLiveSummaryLoading(true);
        }
        if (!isWorkerRole && !coverageItemsRef.current) {
          setCoverageLoading(true);
        }
        setLiveSummaryError(null);
        setCoverageError(null);
      }

      const { fromIso, toIso } = buildDefaultCoverageWindow(coverageDays);
      const [summaryRes, coverageRes] = await Promise.all([
        hasAuthoritativeBooking && effectiveBookingId
          ? fetchBookingAttendanceSummary(effectiveBookingId, {
              signal: controller.signal,
              scope: isWorkerRole ? 'own' : undefined,
            })
          : Promise.resolve(null),
        !isWorkerRole
          ? fetchVenuesCoverage(
              { from: fromIso, to: toIso, limit: 50 },
              { signal: controller.signal }
            )
          : Promise.resolve(null),
      ]);

      if (controller.signal.aborted || liveGenRef.current !== gen) return;

      setLiveSummaryLoading(false);
      setCoverageLoading(false);

      const authFailure = [summaryRes, coverageRes].find(
        (res) => res && !res.ok && !res.aborted && shouldClearSessionForAuthError(res.status, res.code)
      );
      if (authFailure && !authFailure.ok) {
        onCurrentSessionRevoked?.({
          status: authFailure.status,
          code: authFailure.code,
          message: formatReauthBannerMessage(authFailure.code),
        });
        return;
      }

      let anyOk = false;
      let latestAsOf: string | null = null;

      if (summaryRes) {
        if (summaryRes.ok) {
          setLiveSummaryRows(summaryRes.data.rows);
          setLiveFinanceClose(summaryRes.data.financeClose);
          setLiveSummaryError(null);
          setLiveSummaryStaleError(null);
          anyOk = true;
          latestAsOf = summaryRes.data.asOf;
        } else if (!summaryRes.aborted) {
          if (isBackground && liveSummaryRowsRef.current) {
            setLiveSummaryStaleError(summaryRes.message);
          } else {
            setLiveSummaryRows(null);
            setLiveFinanceClose(null);
            setLiveSummaryError(summaryRes.message);
          }
        }
      } else {
        setLiveSummaryRows(null);
        setLiveFinanceClose(null);
        setLiveSummaryError(null);
        setLiveSummaryStaleError(null);
      }

      if (coverageRes) {
        if (coverageRes.ok) {
          setCoverageItems(coverageRes.data.items);
          setCoverageError(null);
          setCoverageStaleError(null);
          anyOk = true;
          latestAsOf = latestAsOf ?? coverageRes.data.asOf;
          if (!effectiveBookingId && coverageRes.data.items[0]?.bookingId) {
            setPickedBookingId(coverageRes.data.items[0].bookingId);
          }
        } else if (!coverageRes.aborted) {
          if (isBackground && coverageItemsRef.current) {
            setCoverageStaleError(coverageRes.message);
          } else {
            setCoverageItems(null);
            setCoverageError(coverageRes.message);
          }
        }
      } else if (isWorkerRole) {
        setCoverageItems(null);
        setCoverageError(null);
        setCoverageStaleError(null);
      }

      if (anyOk) {
        setMode('LIVE');
        setLastFetchedAt(formatIstTimestampFromIso(latestAsOf));
      }
    },
    [
      isLiveSession,
      hasExplicitRowsProp,
      hasAuthoritativeBooking,
      effectiveBookingId,
      isWorkerRole,
      coverageDays,
      onCurrentSessionRevoked,
    ]
  );

  useEffect(() => {
    liveAbortRef.current?.abort();
    liveGenRef.current += 1;

    if (!isLiveSession || hasExplicitRowsProp) {
      setLiveSummaryRows(null);
      setLiveFinanceClose(null);
      setLiveSummaryLoading(false);
      setLiveSummaryError(null);
      setLiveSummaryStaleError(null);
      setCoverageItems(null);
      setCoverageLoading(false);
      setCoverageError(null);
      setCoverageStaleError(null);
      return;
    }

    void loadLiveFeeds({ background: false });

    const intervalId =
      typeof window !== 'undefined'
        ? window.setInterval(() => {
            const vis = typeof document !== 'undefined' ? document.visibilityState : 'visible';
            if (shouldPollAttendanceCoverage(vis, isLiveSession, hasExplicitRowsProp)) {
              void loadLiveFeeds({ background: true });
            }
          }, ATTENDANCE_POLL_INTERVAL_MS)
        : undefined;

    const handleVisibilityChange = () => {
      const vis = typeof document !== 'undefined' ? document.visibilityState : 'visible';
      if (shouldPollAttendanceCoverage(vis, isLiveSession, hasExplicitRowsProp)) {
        void loadLiveFeeds({ background: true });
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      if (intervalId !== undefined) window.clearInterval(intervalId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      liveAbortRef.current?.abort();
    };
  }, [isLiveSession, hasExplicitRowsProp, loadLiveFeeds]);

  const handleSubmitShiftClose = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setCloseError(null);
    setCloseSuccess(null);
    if (!authToken || !effectiveBookingId || !hasAuthoritativeBooking) {
      setCloseError('Select an authoritative booking UUID while signed in to submit a live finance shift close.');
      return;
    }
    if (!isAdminRole && closeStatus === 'FINANCE_APPROVED') {
      setCloseError('Only ADMIN may approve FINANCE_APPROVED shift closes.');
      return;
    }
    const rawHeadcount = closeHeadcount.trim();
    if (!rawHeadcount) {
      setCloseError('Enter an explicit verified headcount (0–10,000) before recording Shift Close.');
      return;
    }
    const parsedCount = Number(rawHeadcount);
    if (!Number.isSafeInteger(parsedCount) || parsedCount < 0 || parsedCount > 10_000) {
      setCloseError('Approved headcount must be a whole number between 0 and 10,000.');
      return;
    }
    const trimmedNotes = closeNotes.trim();
    if (trimmedNotes.length > 300) {
      setCloseError('Notes must be 300 characters or fewer.');
      return;
    }
    if (trimmedNotes && containsRawPiiInNotes(trimmedNotes)) {
      setCloseError('Remove raw phone numbers, Aadhaar, or PAN identifiers from notes.');
      return;
    }
    const gen = sessionGenRef.current;
    setCloseBusy(true);
    try {
      const res = await createFinanceShiftClose(
        {
          bookingId: effectiveBookingId,
          approvedHeadcount: parsedCount,
          status: closeStatus,
          notes: trimmedNotes || null,
        },
        authToken
      );
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        setCloseError(res.error);
        return;
      }
      setShiftCloses((prev) => [res.data, ...prev]);
      setCloseNotes('');
      setCloseSuccess(
        `Recorded ${res.data.status} (${res.data.approvedHeadcount} headcount · ref ${res.data.id.slice(0, 8)}).`
      );
      setMode('LIVE');
      void loadLiveFeeds({ background: true });
    } finally {
      if (sessionGenRef.current === gen) setCloseBusy(false);
    }
  };

  const handleRetryStandby = async () => {
    if (!authToken) return;
    const gen = sessionGenRef.current;
    setStandbyRetrying(true);
    setStandbyError(null);
    try {
      const standbyRes = await listStandbyPool(authToken);
      if (sessionGenRef.current !== gen) return;
      if (standbyRes.ok) {
        setStandby(standbyRes.data);
        setStandbyError(null);
        setMode('LIVE');
      } else {
        setStandby([]);
        setStandbyError(standbyRes.error || 'Unable to load standby pool — retry');
      }
    } finally {
      if (sessionGenRef.current === gen) setStandbyRetrying(false);
    }
  };

  const handleAlertTransition = async (id: string, status: 'ACKNOWLEDGED' | 'RESOLVED') => {
    if (!authToken) {
      setAlertError(OFFLINE_BADGE_LABEL);
      return;
    }
    const gen = sessionGenRef.current;
    setAlertError(null);
    setUpdatingId(id);
    try {
      const res = await updateShiftAlertStatus(id, { status }, authToken);
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        if (res.mode === 'OFFLINE') setMode('OFFLINE');
        setAlertError(res.error);
        return;
      }
      setMode('LIVE');
      setAlerts((prev) => prev.map((a) => (a.id === id ? res.data : a)));
    } finally {
      if (sessionGenRef.current === gen) setUpdatingId(null);
    }
  };

  const handleSelectCoverageBooking = (nextId: string) => {
    setPickedBookingId(nextId);
    onSelectBooking?.(nextId);
  };

  const badgeLabel =
    mode === 'LIVE'
      ? liveFeedUnavailable
        ? 'LIVE · Select event or awaiting feed'
        : headcountsArePreview
          ? 'LIVE ALERTS · Headcounts preview'
          : LIVE_BADGE_LABEL
      : OFFLINE_BADGE_LABEL;

  const liveSummaryRow = liveSummaryRows?.[0] ?? null;

  return (
    <section
      data-testid="buyer-muster-panel"
      aria-labelledby="muster-panel-title"
      className="space-y-4 min-w-0"
    >
      <SurfaceCard as="div" elevation={1} padding="md" className="space-y-5 min-w-0">
        <header className="space-y-2 border-b border-[var(--ao-border)] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)] tabular-nums">
                Hotel Buyer · Command · {usingPreview ? t('muster.previewSource') : t('muster.liveSource')} · {resolvedSnapshotLabel}
              </p>
              <h2
                id="muster-panel-title"
                className="font-display text-2xl font-semibold tracking-tight text-[var(--ao-ink)] flex items-center gap-2 min-w-0"
              >
                <Users className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{t('muster.title')}</span>
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill
                tone={attendanceDataUnavailable ? 'neutral' : totals.shortfall > 0 ? 'warn' : 'success'}
                label={
                  attendanceDataUnavailable
                    ? '○ Data unavailable'
                    : totals.shortfall > 0
                      ? `Gap: ${totals.shortfall}`
                      : 'On Track'
                }
                showDot={false}
              />
              <span data-testid="muster-mode-badge" className="inline-flex">
                <StatusPill
                  tone={mode === 'LIVE' && !headcountsArePreview ? 'success' : 'warn'}
                  label={badgeLabel}
                  showDot={false}
                  mono
                />
              </span>
              {isLiveSession && !hasExplicitRowsProp && (
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="muster-refresh-live-btn"
                  disabled={liveSummaryLoading || coverageLoading}
                  onClick={() => void loadLiveFeeds({ background: false })}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                  className="min-h-11 text-xs"
                >
                  {liveSummaryLoading || coverageLoading ? 'Syncing…' : 'Refresh Live'}
                </Button>
              )}
            </div>
          </div>
          <p className="text-sm text-[var(--ao-ink-soft)]">{t('muster.subtitle')}</p>
        </header>

        {usingPreview && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-3.5 py-2.5 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink-soft)]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
            <span>{t('muster.previewNotice')}</span>
          </div>
        )}

        {isLiveSession && !hasExplicitRowsProp && liveSummaryLoading && !liveSummaryRows && (
          <div
            role="status"
            aria-busy="true"
            data-testid="muster-live-loading"
            className="p-4 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2.5"
          >
            <div className="h-4 w-36 rounded bg-[var(--ao-tonal)] animate-pulse" />
            <div className="h-16 w-full rounded bg-[var(--ao-tonal)] animate-pulse" />
          </div>
        )}

        {liveSummaryError && !liveSummaryRows && (
          <div
            role="alert"
            data-testid="muster-live-summary-error"
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
          >
            <span className="min-w-0">
              Data unavailable — attendance summary request failed ({liveSummaryError}).
            </span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void loadLiveFeeds({ background: false })}
              className="min-h-11 text-xs"
            >
              Retry
            </Button>
          </div>
        )}

        {(liveSummaryStaleError || coverageStaleError) && (
          <div
            role="status"
            data-testid="muster-live-stale-notice"
            className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
          >
            <span className="min-w-0">
              Background 15s refresh interrupted ({liveSummaryStaleError ?? coverageStaleError}) — showing last verified snapshot.
            </span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void loadLiveFeeds({ background: false })}
              className="min-h-11 text-xs"
            >
              Retry Sync
            </Button>
          </div>
        )}

        {attendanceDataUnavailable && !liveSummaryLoading && (
          <div
            role="note"
            data-testid="muster-live-unavailable-notice"
            className="flex items-start gap-2.5 px-3.5 py-2.5 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Unknown is not zero — awaiting verified attendance feed. Preview muster numbers are never loaded into authenticated sessions; enter verified headcount explicitly before recording Shift Close.
            </span>
          </div>
        )}

        {isLiveSession && !hasExplicitRowsProp && liveSummaryRow && (
          <div
            data-testid="muster-live-pipeline-strip"
            className="rounded-[var(--ao-radius-card)] bg-[var(--ao-surface)] border border-[var(--ao-border)] p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
              <div>
                <span className="text-[var(--ao-muted)]">Offered </span>
                <span className="font-mono font-semibold text-[var(--ao-ink)]">
                  {liveSummaryRow.offered}
                </span>
              </div>
              <div>
                <span className="text-[var(--ao-muted)]">Accepted </span>
                <span className="font-mono font-semibold text-[var(--ao-ink)]">
                  {liveSummaryRow.accepted}
                </span>
              </div>
              <div>
                <span className="text-[var(--ao-muted)]">On-Floor Present </span>
                <span className="font-mono font-semibold text-[var(--ao-petrol)]">
                  {liveSummaryRow.present}
                </span>
              </div>
              <div>
                <span className="text-[var(--ao-muted)]">Completed </span>
                <span className="font-mono font-semibold text-[var(--ao-success-fg)]">
                  {liveSummaryRow.completed}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {liveFinanceClose ? (
                <StatusPill
                  tone={liveFinanceClose.evidenceVerified ? 'success' : 'warn'}
                  label={`Close ${liveFinanceClose.status} · ${liveFinanceClose.approvedHeadcount} seats · ${
                    liveFinanceClose.evidenceVerified ? 'Evidence verified' : 'Unverified evidence'
                  }`}
                  showDot={false}
                  mono
                />
              ) : (
                <span
                  data-testid="muster-finance-close-null"
                  className="inline-flex items-center gap-1.5 text-xs text-[var(--ao-muted)]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>No finance shift close recorded yet</span>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Top row: Verified Arrivals + Staffing Coverage Bars */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
          <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Verified Arrivals</h3>
              <span className="text-[11px] font-mono text-[var(--ao-muted)] tabular-nums">
                {attendanceDataUnavailable
                  ? '— / —'
                  : totals.committed > 0
                    ? `${Math.round((totals.arrived / totals.committed) * 100)}%`
                    : '0%'}
              </span>
            </div>
            <div className="flex items-center gap-4">
              <div className="shrink-0">
                <ArrivalRadialRing
                  checkedIn={totals.arrived}
                  committed={totals.committed}
                  label="Crew arrival rate"
                  size={112}
                  strokeWidth={10}
                  unavailable={attendanceDataUnavailable}
                />
              </div>
              <div className="flex-1 space-y-2 text-xs min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--ao-ink-soft)]">{t('muster.totalCommitted')}</span>
                  <span
                    data-testid="muster-total-committed"
                    className="font-mono font-semibold tabular-nums text-[var(--ao-ink)]"
                  >
                    {attendanceDataUnavailable ? '— / —' : totals.committed}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--ao-ink-soft)]">{t('muster.totalArrived')}</span>
                  <span
                    data-testid="muster-total-arrived"
                    className="font-mono font-semibold tabular-nums text-[var(--ao-ink)]"
                  >
                    {attendanceDataUnavailable ? '— / —' : totals.arrived}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ao-border)]">
                  <span
                    className={
                      attendanceDataUnavailable
                        ? 'font-medium text-[var(--ao-muted)]'
                        : totals.shortfall > 0
                          ? 'font-medium text-[var(--ao-danger-fg)]'
                          : 'font-medium text-[var(--ao-success-fg)]'
                    }
                  >
                    {t('muster.totalShortfall')}
                  </span>
                  <span
                    data-testid="muster-total-shortfall"
                    className={`font-mono font-semibold tabular-nums ${
                      attendanceDataUnavailable
                        ? 'text-[var(--ao-muted)]'
                        : totals.shortfall > 0
                          ? 'text-[var(--ao-danger-fg)]'
                          : 'text-[var(--ao-success-fg)]'
                    }`}
                  >
                    {attendanceDataUnavailable ? '— / —' : totals.shortfall}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Staffing Coverage</h3>
              <span className="text-[11px] font-mono text-[var(--ao-muted)] tabular-nums">
                {activeRows.length} roles
              </span>
            </div>
            {activeRows.length === 0 ? (
              <p className="text-xs text-[var(--ao-muted)] py-4 text-center">{t('muster.emptyState')}</p>
            ) : (
              <ul className="space-y-3 flex-1 flex flex-col justify-center">
                {activeRows.map((row) => {
                  const pct =
                    row.committed > 0
                      ? Math.min(100, Math.round((row.arrived / row.committed) * 100))
                      : 0;
                  const gap = Math.max(0, row.committed - row.arrived);
                  return (
                    <li key={row.roleCode} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[var(--ao-ink)] truncate">
                          {row.roleLabel}
                        </span>
                        <span className="flex items-center gap-1.5 font-mono tabular-nums shrink-0">
                          <span
                            className={
                              gap > 0 ? 'text-[var(--ao-brass)] font-semibold' : 'text-[var(--ao-ink-soft)]'
                            }
                          >
                            {row.arrived} / {row.committed}
                          </span>
                          {gap > 0 ? (
                            <AlertTriangle className="h-3.5 w-3.5 text-[var(--ao-brass)]" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ao-success-fg)]" aria-hidden="true" />
                          )}
                        </span>
                      </div>
                      <div
                        className="h-3 w-full rounded-full bg-[var(--ao-tonal)] overflow-hidden"
                        role="img"
                        aria-label={`${row.roleLabel}: ${row.arrived} of ${row.committed} arrived`}
                      >
                        <div
                          className={`h-full rounded-full ${
                            gap > 0 ? 'bg-brass-chart' : 'bg-[var(--ao-petrol)]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Wave V4-08E.2 (2/2): Live Venue Coverage Matrix with M3 k >= 5 Privacy Bands */}
        {isLiveSession && !hasExplicitRowsProp && !isWorkerRole && (
          <div
            data-testid="muster-venue-coverage-section"
            className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                  <span>Live Venue Coverage (M3 k≥5 Band-Protected)</span>
                </h3>
                <p className="text-xs text-[var(--ao-ink-soft)]">
                  Worker counts under 5 are privacy-suppressed to band labels (&lt;5). Unmapped zones display Unknown.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {([7, 14] as const).map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setCoverageDays(days)}
                    aria-pressed={coverageDays === days}
                    className={`ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium ${
                      coverageDays === days
                        ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                        : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                    }`}
                  >
                    {days}d window
                  </button>
                ))}
              </div>
            </div>

            {coverageLoading && !coverageItems ? (
              <div
                role="status"
                aria-busy="true"
                className="space-y-2"
              >
                <div className="h-16 w-full rounded bg-[var(--ao-tonal)] animate-pulse" />
                <div className="h-16 w-full rounded bg-[var(--ao-tonal)] animate-pulse" />
              </div>
            ) : coverageError ? (
              <div
                role="alert"
                data-testid="muster-venue-coverage-error"
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
              >
                <span>Data unavailable — venue coverage feed failed ({coverageError}).</span>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void loadLiveFeeds({ background: false })}
                  className="min-h-11 text-xs"
                >
                  Retry
                </Button>
              </div>
            ) : !coverageItems || coverageItems.length === 0 ? (
              <p
                data-testid="muster-venue-coverage-empty"
                className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-4 text-center"
              >
                No bookings in selected coverage window.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] bg-[var(--ao-surface)] rounded-[var(--ao-radius-md)]">
                {coverageItems.map((item) => {
                  const isSelected = effectiveBookingId === item.bookingId;
                  const zoneText = item.venueMapped
                    ? `${item.venueLabel ?? 'Mapped Venue'}${item.zoneCode ? ` · Zone ${item.zoneCode}` : ''}${
                        item.radiusMeters ? ` · ${item.radiusMeters}m` : ''
                      }`
                    : 'Unmapped zone (no geofence config)';
                  return (
                    <li
                      key={item.bookingId}
                      data-testid={`coverage-item-${item.bookingId}`}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--ao-ink)] break-words">
                            {item.title}
                          </span>
                          <StatusPill
                            tone={COVERAGE_BAND_TONE[item.coverageBand]}
                            label={COVERAGE_BAND_LABEL[item.coverageBand]}
                            showDot={false}
                            mono
                          />
                        </div>
                        <div className="text-xs text-[var(--ao-ink-soft)]">
                          {formatRoleCodeLabel(item.roleCode)} · {zoneText}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[var(--ao-muted)]">
                          <span>Committed: {item.committedHeadcount}</span>
                          <span>Assigned band: {item.workerCounts.assigned.band}</span>
                          <span>Arrived band: {item.workerCounts.arrived.band}</span>
                          <span>Shortfall band: {item.workerCounts.shortfall.band}</span>
                          {item.suppressed && (
                            <span className="text-[var(--ao-warn-fg)]">M3 privacy k&lt;5 active</span>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant={isSelected ? 'primary' : 'secondary'}
                        onClick={() => handleSelectCoverageBooking(item.bookingId)}
                        className="min-h-11 text-xs shrink-0"
                      >
                        {isSelected ? 'Inspecting Muster' : 'Load Muster'}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <VenueScheduleGantt
          rows={resolvedScheduleRows}
          title="Venue crew coverage (4 PM – 12 AM IST)"
        />

        {activeRows.length > 0 && (
          totals.shortfall > 0 ? (
            <div
              role="alert"
              data-testid="muster-shortfall-alert"
              className="flex items-start gap-2.5 px-4 py-3 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold">{t('muster.alertHeading')}: </span>
                <span>{t('muster.alertBody')}</span>
              </div>
            </div>
          ) : (
            <div
              role="status"
              className="flex items-center gap-2 px-4 py-3 bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-success-fg)]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('muster.allPresent')}</span>
            </div>
          )
        )}

        {/* Bottom row: Time Intervals & Uncovered Gaps Table */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Time Intervals &amp; Uncovered Gaps</h3>
            <span className="text-xs text-[var(--ao-muted)] tabular-nums">
              {attendanceDataUnavailable
                ? 'Unknown is not zero — awaiting verified attendance feed.'
                : totals.shortfall > 0
                  ? `${totals.shortfall} position${totals.shortfall === 1 ? '' : 's'} require standby fill`
                  : 'All roles covered'}
            </span>
          </div>
          {activeRows.length === 0 ? (
            <div className="p-6 text-center text-sm text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)]">
              {attendanceDataUnavailable
                ? 'Unknown is not zero — awaiting verified attendance feed.'
                : t('muster.emptyState')}
            </div>
          ) : (
            <div className="overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-[var(--ao-tonal-soft)] border-b border-[var(--ao-border)] text-xs font-medium text-[var(--ao-ink-soft)]">
                    <th scope="col" className="py-2.5 px-4 whitespace-nowrap">{t('muster.colRole')}</th>
                    <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colCommitted')}</th>
                    <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colArrived')}</th>
                    <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colShortfall')}</th>
                    <th scope="col" className="py-2.5 px-4 whitespace-nowrap">{t('muster.colEta')}</th>
                    <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colTimestamp')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {activeRows.map((row) => {
                    const shortfall = Math.max(0, row.committed - row.arrived);
                    return (
                      <tr
                        key={row.roleCode}
                        className={
                          shortfall > 0
                            ? 'bg-[var(--ao-brass-tint)] hover:bg-[var(--ao-warn-bg)]'
                            : 'hover:bg-[var(--ao-hover-tint)]'
                        }
                      >
                        <td className="py-3 px-4">
                          <div className="font-medium text-[var(--ao-ink)]">{row.roleLabel}</div>
                          <div className="text-[11px] font-mono text-[var(--ao-muted)]">{row.roleCode}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-[var(--ao-ink)] tabular-nums">
                          {row.committed}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-[var(--ao-ink)] tabular-nums">
                          {row.arrived}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {shortfall > 0 ? (
                            <span className="font-mono text-xs font-semibold tabular-nums text-[var(--ao-danger-fg)]">
                              Gap: {shortfall}
                            </span>
                          ) : (
                            <span className="font-mono text-xs font-semibold tabular-nums text-[var(--ao-success-fg)]">
                              Covered
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-[var(--ao-ink-soft)]">
                          {shortfall > 0 ? row.replacementEta ?? 'Unknown ETA' : t('muster.etaNotNeeded')}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-[var(--ao-muted)] tabular-nums whitespace-nowrap">
                          {row.updatedAt}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Live Worker Shift Alerts & Standby Replacement Pool */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-[var(--ao-border)] pt-4">
          <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Live Worker Shift Alerts</h3>
              <StatusPill
                tone={mode === 'LIVE' ? (alerts.length > 0 ? 'warn' : 'success') : 'neutral'}
                label={mode === 'LIVE' ? `${alerts.length} alerts` : 'Sign-in required'}
                showDot={false}
              />
            </div>
            {mode !== 'LIVE' ? (
              <p className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-3">
                Sign in with an active buyer session to receive real-time running late and SOS swap alerts.
              </p>
            ) : alertError ? (
              <div
                role="alert"
                data-testid="muster-alerts-error"
                className="px-3 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
              >
                {alertError}
              </div>
            ) : alerts.length === 0 ? (
              <p className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-3">
                No open shift alerts recorded.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] bg-[var(--ao-surface)] rounded-[var(--ao-radius-md)] text-xs">
                {alerts.slice(0, 8).map((alert) => (
                  <li key={alert.id} className="p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[var(--ao-ink)] tabular-nums">
                        {alert.shiftRef} · {alert.alertType}
                        {alert.etaMinutes !== null ? ` (+${alert.etaMinutes}m)` : ''}
                      </span>
                      <span className="font-mono text-[var(--ao-muted)]">{alert.status}</span>
                    </div>
                    {alert.status !== 'RESOLVED' && (
                      <div className="flex flex-wrap gap-2">
                        {alert.status === 'OPEN' && (
                          <Button
                            variant="secondary"
                            disabled={updatingId === alert.id}
                            onClick={() => void handleAlertTransition(alert.id, 'ACKNOWLEDGED')}
                            className="min-h-11 text-xs"
                          >
                            Acknowledge
                          </Button>
                        )}
                        <Button
                          variant="primary"
                          disabled={updatingId === alert.id}
                          onClick={() => void handleAlertTransition(alert.id, 'RESOLVED')}
                          className="min-h-11 text-xs"
                        >
                          Resolve
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Standby Replacement Pool</h3>
              {mode === 'LIVE' && authToken ? (
                <Button
                  variant="secondary"
                  disabled={standbyRetrying}
                  loading={standbyRetrying}
                  onClick={() => void handleRetryStandby()}
                  className="min-h-11 text-xs"
                >
                  {standbyRetrying ? 'Refreshing…' : 'Refresh Pool'}
                </Button>
              ) : (
                <StatusPill tone="neutral" label="Read-only" showDot={false} />
              )}
            </div>
            {mode !== 'LIVE' ? (
              <p className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-3">
                Sign in with an active buyer session to view standby crew availability and dispatch replacements.
              </p>
            ) : standbyError ? (
              <div
                role="alert"
                data-testid="muster-standby-error"
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
              >
                <span>Unable to load standby pool — retry ({standbyError})</span>
                <Button
                  variant="secondary"
                  disabled={standbyRetrying}
                  loading={standbyRetrying}
                  onClick={() => void handleRetryStandby()}
                  className="min-h-11 text-xs"
                >
                  {standbyRetrying ? 'Retrying…' : 'Retry'}
                </Button>
              </div>
            ) : standby.length === 0 ? (
              <p className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-3">
                No standby pool entries configured.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] bg-[var(--ao-surface)] rounded-[var(--ao-radius-md)] text-xs">
                {standby.slice(0, 8).map((member) => (
                  <li key={member.id} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[var(--ao-ink)]">
                      #{member.priorityRank} {member.workerLabelMasked} · {member.roleName}
                    </span>
                    <StatusPill
                      tone={member.availabilityStatus === 'READY' ? 'success' : 'neutral'}
                      label={member.availabilityStatus}
                      showDot={false}
                      mono
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Wave B: Append-Only Finance Shift Close */}
        <div
          data-testid="finance-shift-close-section"
          className="border-t border-[var(--ao-border)] pt-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                Append-only Shift Close Record
              </h3>
              <p className="text-xs text-[var(--ao-ink-soft)]">
                {isLiveSession && liveSummaryRows && liveSummaryRows.length > 0
                  ? 'Append-only Shift Close Record — synced with verified attendance totals. Buyers and agencies may submit or dispute; only Admin may approve FINANCE_APPROVED.'
                  : 'Append-only Shift Close Record (headcount lock pending live attendance feed). Buyers and agencies may submit or dispute; only Admin may approve FINANCE_APPROVED.'}
              </p>
            </div>
            <StatusPill
              tone={authToken && hasAuthoritativeBooking ? 'success' : 'warn'}
              label={
                authToken && hasAuthoritativeBooking
                  ? `LIVE · ${effectiveBookingId?.slice(0, 8)}`
                  : 'DISABLED — demo booking'
              }
              showDot={false}
              mono
            />
          </div>

          {(!authToken || !hasAuthoritativeBooking) && (
            <p
              role="note"
              className="px-3 py-2 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-md text-xs text-[var(--ao-warn-fg)]"
            >
              Finance shift close is disabled on demo bookings. Sign in and select a live booking UUID in Product Shell to submit an append-only close record.
            </p>
          )}

          <form onSubmit={(e) => void handleSubmitShiftClose(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
              <span>Approved Headcount</span>
              <input
                type="number"
                min={0}
                max={10000}
                step={1}
                placeholder="Enter verified count"
                disabled={closeBusy || !authToken || !hasAuthoritativeBooking || isWorkerRole}
                value={closeHeadcount}
                onChange={(e) => setCloseHeadcount(e.target.value)}
                data-testid="shift-close-headcount"
                className="ao-focus w-full min-h-11 px-3 bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md text-sm text-[var(--ao-ink)] tabular-nums disabled:bg-[var(--ao-tonal)] disabled:opacity-60"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
              <span>Status</span>
              <select
                disabled={closeBusy || !authToken || !hasAuthoritativeBooking || isWorkerRole}
                value={closeStatus}
                onChange={(e) => setCloseStatus(e.target.value as ShiftCloseStatus)}
                data-testid="shift-close-status"
                className="ao-focus w-full min-h-11 px-3 bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md text-sm text-[var(--ao-ink)] disabled:bg-[var(--ao-tonal)] disabled:opacity-60"
              >
                <option value="SUBMITTED">SUBMITTED</option>
                {isAdminRole && <option value="FINANCE_APPROVED">FINANCE_APPROVED</option>}
                <option value="DISPUTED">DISPUTED</option>
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
              <span>Notes (no phone/PAN/Aadhaar)</span>
              <input
                type="text"
                maxLength={300}
                disabled={closeBusy || !authToken || !hasAuthoritativeBooking || isWorkerRole}
                value={closeNotes}
                onChange={(e) => setCloseNotes(e.target.value)}
                placeholder="e.g. Gate 2 tally matched muster"
                data-testid="shift-close-notes"
                className="ao-focus w-full min-h-11 px-3 bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md text-sm text-[var(--ao-ink)] disabled:bg-[var(--ao-tonal)] disabled:opacity-60"
              />
            </label>
            <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                variant="primary"
                disabled={closeBusy || !canSubmitShiftClose}
                loading={closeBusy}
                data-testid="shift-close-submit"
                className="min-h-11"
              >
                {closeBusy ? 'Submitting…' : 'Record Shift Close'}
              </Button>
              {closeError && (
                <span role="alert" className="text-xs text-[var(--ao-danger-fg)]">
                  {closeError}
                </span>
              )}
              {closeSuccess && (
                <span role="status" className="text-xs text-[var(--ao-success-fg)]">
                  {closeSuccess}
                </span>
              )}
            </div>
          </form>

          {shiftCloses.length > 0 && (
            <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-md text-xs">
              {shiftCloses.slice(0, 8).map((sc) => (
                <li key={sc.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[var(--ao-ink)] tabular-nums">
                    {sc.bookingId.slice(0, 8)} · {sc.actorRole} · {sc.approvedHeadcount} seats
                    {sc.notes ? ` · ${sc.notes}` : ''}
                  </span>
                  <span className="font-mono text-[var(--ao-muted)]">{sc.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SurfaceCard>
    </section>
  );
}

export default BuyerMusterPanel;
