import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  ConflictBanner,
  EmptyState,
  ErrorBanner,
  ForbiddenCard,
  LoadingSkeleton,
  MaintenanceBanner,
  OfflineBanner,
  RateLimitBanner,
  StaleDataChip,
  SuccessToast,
  ZeroResultsCard,
} from '../components/AppStates';

type UserRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';
type BookingStatus = 'OPEN' | 'ALLOCATED' | 'IN_PROGRESS' | 'RECONCILING' | 'CLOSED' | 'CANCELLED';
type QrPurpose = 'CHECK_IN' | 'CHECK_OUT';

interface SessionUser {
  sub: string;
  tenantId: string;
  role: UserRole;
  displayName: string;
  propertyId: string | null;
}

interface WorkerOption {
  id: string;
  displayName: string;
}

interface BookingItem {
  id: string;
  tenantId: string;
  buyerUserId: string;
  agencyTenantId: string | null;
  propertyId: string;
  title: string;
  roleCode: string;
  headcount: number;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  rowVersion: number;
  createdAt: string;
}

interface AssignmentItem {
  id: string;
  tenantId: string;
  bookingId: string;
  seatNo: number;
  workerId: string;
  workerUserId: string | null;
  workerName: string;
  status: 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'REPLACED';
  replacesId: string | null;
  rowVersion: number;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  createdAt: string;
}

interface ReportItem {
  id: string;
  tenantId: string;
  bookingId: string;
  revisionNo: number;
  submittedBy: string;
  verifiedHeadcount: number;
  approvedBy: string | null;
  status: 'SUBMITTED' | 'APPROVED' | 'REVISION_REQUESTED';
  notes: string;
  createdAt: string;
}

interface DisputeItem {
  id: string;
  tenantId: string;
  bookingId: string;
  openedBy: string;
  resolvedBy: string | null;
  status: 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'REJECTED';
  evidenceNote: string;
  resolutionNote: string | null;
  rowVersion: number;
  createdAt: string;
}

interface BookingDetail {
  booking: BookingItem;
  assignments: AssignmentItem[];
  reports: ReportItem[];
  disputes: DisputeItem[];
  persistenceMode: string;
}

interface PilotHint {
  email: string;
  role: UserRole;
  label: string;
  tenantLabel: string;
}

// Synthetic email/role autofill hints only — NO passwords are ever stored or displayed in the browser.
const PILOT_HINTS: readonly PilotHint[] = [
  { email: 'buyer@grandpalace.demo', role: 'BUYER', label: 'Ananya Rao (Grand Palace)', tenantLabel: 'Tenant A' },
  { email: 'agency@deccancrew.demo', role: 'AGENCY', label: 'Vikram Nair (Deccan Crew)', tenantLabel: 'Tenant A' },
  { email: 'worker@deccancrew.demo', role: 'WORKER', label: 'Ravi Kumar (Banquet Captain)', tenantLabel: 'Tenant A' },
  { email: 'worker2@deccancrew.demo', role: 'WORKER', label: 'Suresh Reddy (Steward)', tenantLabel: 'Tenant A' },
  { email: 'admin@atithiops.demo', role: 'ADMIN', label: 'Ops Admin (Tenant A)', tenantLabel: 'Tenant A' },
  { email: 'buyer@royalcourt.demo', role: 'BUYER', label: 'Meera Desai (Royal Court)', tenantLabel: 'Tenant B' },
  { email: 'admin@royalcourt.demo', role: 'ADMIN', label: 'Ops Admin (Tenant B)', tenantLabel: 'Tenant B' },
];

const STATUS_BADGE: Record<BookingStatus, string> = {
  OPEN: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  ALLOCATED: 'bg-[#F5F3FF] text-[#6D28D9] border-[#DDD6FE]',
  IN_PROGRESS: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  RECONCILING: 'bg-[#FFF7ED] text-[#9A3412] border-[#FED7AA]',
  CLOSED: 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]',
  CANCELLED: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
};

const NEXT_BOOKING_STATUSES: Record<BookingStatus, BookingStatus[]> = {
  OPEN: ['ALLOCATED', 'CANCELLED'],
  ALLOCATED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['RECONCILING', 'CANCELLED'],
  RECONCILING: ['CLOSED', 'CANCELLED'],
  CLOSED: [],
  CANCELLED: [],
};

interface ApiErrorState {
  status: number;
  code: string;
  message: string;
  retryAfterSec?: number;
}

function makeUuidLikeKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function toLocalDateTimeInput(offsetHours: number): string {
  const dt = new Date(Date.now() + offsetHours * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function ProductShellView() {
  // Bearer session token stays strictly in React memory (never localStorage/sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [persistenceMode, setPersistenceMode] = useState<string>('memory');
  const [audience, setAudience] = useState<string>('product-v1');

  // AbortController tracking for P1-09: cancels all in-flight requests on logout / account switch
  const activeAbortRef = useRef<AbortController | null>(null);

  // Login form state (per-user email + password; zero shared passcode, zero stored passwords)
  const [email, setEmail] = useState('buyer@grandpalace.demo');
  const [role, setRole] = useState<UserRole>('BUYER');
  const [password, setPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  // Network & feedback state
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [apiError, setApiError] = useState<ApiErrorState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');

  // Bookings list, pagination & filters
  const [bookings, setBookings] = useState<BookingItem[]>([]);
  const [bookingsTotal, setBookingsTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [availableWorkers, setAvailableWorkers] = useState<WorkerOption[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Selected booking detail
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BookingDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Create booking draft + stable idempotency key reused on retry (P1-08)
  const [newTitle, setNewTitle] = useState('Poolside Cocktail Dinner');
  const [newRoleCode, setNewRoleCode] = useState('BANQUET_SERVER');
  const [newHeadcount, setNewHeadcount] = useState(6);
  const [newStartsAt, setNewStartsAt] = useState(() => toLocalDateTimeInput(3));
  const [newEndsAt, setNewEndsAt] = useState(() => toLocalDateTimeInput(9));
  const [bookingIdemKey, setBookingIdemKey] = useState<string>(() => makeUuidLikeKey('ui-bk'));

  // Roster form
  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [seatNoInput, setSeatNoInput] = useState(1);

  // Purpose-bound QR token state (held in memory only)
  const [mintedQrByAssignment, setMintedQrByAssignment] = useState<
    Record<string, { token: string; jti: string; purpose: QrPurpose }>
  >({});

  // Report & Dispute drafts (cleared on logout per P1-10)
  const [reportNotes, setReportNotes] = useState('Shift completed smoothly; gate attendance verified.');
  const [disputeEvidence, setDisputeEvidence] = useState('Gate register shows 25 minutes post-event breakdown.');
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      activeAbortRef.current?.abort();
    };
  }, []);

  const resetDrafts = useCallback(() => {
    setNewTitle('Poolside Cocktail Dinner');
    setNewRoleCode('BANQUET_SERVER');
    setNewHeadcount(6);
    setNewStartsAt(toLocalDateTimeInput(3));
    setNewEndsAt(toLocalDateTimeInput(9));
    setBookingIdemKey(makeUuidLikeKey('ui-bk'));
    setReportNotes('Shift completed smoothly; gate attendance verified.');
    setDisputeEvidence('Gate register shows 25 minutes post-event breakdown.');
    setResolutionNotes({});
    setSelectedWorkerId('');
    setSeatNoInput(1);
    setSearchQuery('');
    setStatusFilter('ALL');
  }, []);

  const clearSession = useCallback(
    (notice?: ApiErrorState) => {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      setToken(null);
      setUser(null);
      setPassword('');
      setBookings([]);
      setBookingsTotal(0);
      setNextCursor(null);
      setAvailableWorkers([]);
      setSelectedId(null);
      setDetail(null);
      setMintedQrByAssignment({});
      resetDrafts();
      setApiError(notice ?? null);
    },
    [resetDrafts]
  );

  const apiFetch = useCallback(
    async <T,>(
      path: string,
      options: { method?: string; body?: unknown; headers?: Record<string, string>; overrideToken?: string | null } = {}
    ): Promise<{ ok: true; status: number; data: T } | { ok: false; aborted?: boolean; error: ApiErrorState }> => {
      const controller = new AbortController();
      const prevController = activeAbortRef.current;
      // Track latest controller for cancellation on logout/switch
      if (path !== '/api/v1/auth/logout') {
        activeAbortRef.current = controller;
      }
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...(options.headers ?? {}),
      };
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      const activeToken = options.overrideToken !== undefined ? options.overrideToken : token;
      if (activeToken) {
        headers.Authorization = `Bearer ${activeToken}`;
      }
      try {
        const res = await fetch(path, {
          method: options.method ?? 'GET',
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });
        const retryHeader = res.headers.get('retry-after');
        const retryAfterSec = retryHeader ? Number(retryHeader) : undefined;
        const contentType = res.headers.get('content-type') ?? '';
        // P1-10: Reject non-JSON responses instead of silently returning {}
        if (!contentType.toLowerCase().includes('application/json')) {
          return {
            ok: false,
            error: {
              status: res.status,
              code: 'NON_JSON_RESPONSE',
              message: `Expected JSON response from ${path}, received "${contentType || 'unknown'}".`,
            },
          };
        }
        let payload: Record<string, unknown>;
        try {
          const decoded = (await res.json()) as unknown;
          if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
            throw new Error('INVALID_JSON_OBJECT');
          }
          payload = decoded as Record<string, unknown>;
        } catch {
          return {
            ok: false,
            error: {
              status: res.status,
              code: 'MALFORMED_JSON_RESPONSE',
              message: `Server returned malformed JSON for ${path}.`,
            },
          };
        }
        if (!res.ok) {
          const code = typeof payload.error === 'string' ? payload.error : `HTTP_${res.status}`;
          const detailMsg = typeof payload.reason === 'string' ? payload.reason : code;
          const errState: ApiErrorState = {
            status: res.status,
            code,
            message: detailMsg,
            retryAfterSec: Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
          };
          if (res.status === 401 && activeToken && path !== '/api/v1/auth/login') {
            clearSession({
              status: 401,
              code,
              message: `Session rejected (${code}). Please sign in again.`,
            });
          }
          return { ok: false, error: errState };
        }
        return { ok: true, status: res.status, data: payload as T };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return {
            ok: false,
            aborted: true,
            error: { status: 0, code: 'ABORTED', message: 'Request cancelled.' },
          };
        }
        return {
          ok: false,
          error: { status: 0, code: 'NETWORK_ERROR', message: 'Unable to reach /api/v1 server.' },
        };
      } finally {
        if (activeAbortRef.current === controller) {
          activeAbortRef.current = prevController === controller ? null : null;
        }
      }
    },
    [token, clearSession]
  );

  const loadBookings = useCallback(
    async (opts?: { activeToken?: string | null; cursor?: string; append?: boolean }) => {
      setLoadingList(true);
      const q = new URLSearchParams({ limit: '10' });
      if (opts?.cursor) q.set('cursor', opts.cursor);
      const res = await apiFetch<{
        items: BookingItem[];
        nextCursor: string | null;
        total: number;
        availableWorkers?: WorkerOption[];
        persistenceMode?: string;
      }>(`/api/v1/bookings?${q.toString()}`, { overrideToken: opts?.activeToken });
      setLoadingList(false);
      if (!res.ok) {
        if (!res.aborted) setApiError(res.error);
        return;
      }
      setBookings((prev) => (opts?.append ? [...prev, ...res.data.items] : res.data.items));
      setNextCursor(res.data.nextCursor);
      setBookingsTotal(res.data.total);
      if (res.data.availableWorkers) {
        setAvailableWorkers(res.data.availableWorkers);
        if (!selectedWorkerId && res.data.availableWorkers[0]) {
          setSelectedWorkerId(res.data.availableWorkers[0].id);
        }
      }
      if (res.data.persistenceMode) setPersistenceMode(res.data.persistenceMode);
      setLastSyncedAt(new Date().toLocaleTimeString());
    },
    [apiFetch, selectedWorkerId]
  );

  const loadBookingDetail = useCallback(
    async (bookingId: string, activeToken?: string | null) => {
      setLoadingDetail(true);
      const res = await apiFetch<BookingDetail>(`/api/v1/bookings/${encodeURIComponent(bookingId)}`, {
        overrideToken: activeToken,
      });
      setLoadingDetail(false);
      if (!res.ok) {
        if (!res.aborted) setApiError(res.error);
        return;
      }
      setDetail(res.data);
      setSelectedId(bookingId);
    },
    [apiFetch]
  );

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    activeAbortRef.current?.abort();
    setLoginLoading(true);
    setApiError(null);
    setToast(null);
    const loginRes = await apiFetch<{
      token: string;
      audience: string;
      persistenceMode: string;
      user: SessionUser;
    }>('/api/v1/auth/login', {
      method: 'POST',
      overrideToken: null,
      body: { email: email.trim(), password, role },
    });
    if (!loginRes.ok) {
      setLoginLoading(false);
      if (!loginRes.aborted) setApiError(loginRes.error);
      return;
    }
    const issuedToken = loginRes.data.token;
    setPassword('');
    setToken(issuedToken);
    setAudience(loginRes.data.audience);
    setPersistenceMode(loginRes.data.persistenceMode);

    const meRes = await apiFetch<SessionUser>('/api/v1/me', { overrideToken: issuedToken });
    setLoginLoading(false);
    if (!meRes.ok) {
      if (!meRes.aborted) setApiError(meRes.error);
      return;
    }
    setUser(meRes.data);
    setToast(`Signed in as ${meRes.data.displayName} (${meRes.data.role})`);
    await loadBookings({ activeToken: issuedToken });
  };

  const handleLogout = async () => {
    activeAbortRef.current?.abort();
    setActionBusy(true);
    const res = await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    setActionBusy(false);
    if (!res.ok && !res.aborted && res.error.status !== 401) {
      setApiError(res.error);
      return;
    }
    clearSession();
    setToast('Signed out, cancelled in-flight requests, cleared drafts, and revoked session token.');
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch<{ booking: BookingItem; idempotentReplay: boolean }>('/api/v1/bookings', {
      method: 'POST',
      headers: { 'Idempotency-Key': bookingIdemKey },
      body: {
        title: newTitle.trim(),
        roleCode: newRoleCode.trim().toUpperCase(),
        headcount: Number(newHeadcount),
        startsAt: new Date(newStartsAt).toISOString(),
        endsAt: new Date(newEndsAt).toISOString(),
      },
    });
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    // Rotate Idempotency-Key only after confirmed success so retries reuse the same key!
    setBookingIdemKey(makeUuidLikeKey('ui-bk'));
    setToast(`Created booking "${res.data.booking.title}" (v${res.data.booking.rowVersion}).`);
    await loadBookings();
    await loadBookingDetail(res.data.booking.id);
  };

  const handleTransitionStatus = async (booking: BookingItem, nextStatus: BookingStatus) => {
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch<{ booking: BookingItem }>(`/api/v1/bookings/${encodeURIComponent(booking.id)}`, {
      method: 'PATCH',
      body: { status: nextStatus, expectedVersion: booking.rowVersion },
    });
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Booking moved to ${res.data.booking.status} (v${res.data.booking.rowVersion}).`);
    await loadBookings();
    await loadBookingDetail(booking.id);
  };

  const handleAssignRoster = async (booking: BookingItem) => {
    if (!selectedWorkerId) {
      setApiError({ status: 400, code: 'WORKER_REQUIRED', message: 'Select a worker from the roster.' });
      return;
    }
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(`/api/v1/bookings/${encodeURIComponent(booking.id)}/assignments`, {
      method: 'PUT',
      body: {
        expectedVersion: booking.rowVersion,
        assignments: [{ seatNo: Number(seatNoInput), workerId: selectedWorkerId }],
      },
    });
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Assigned seat #${seatNoInput} non-destructively.`);
    await loadBookings();
    await loadBookingDetail(booking.id);
  };

  const handleAssignmentDecision = async (a: AssignmentItem, status: 'ACCEPTED' | 'DECLINED') => {
    if (!selectedId) return;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(`/api/v1/assignments/${encodeURIComponent(a.id)}`, {
      method: 'PATCH',
      body: { status, expectedVersion: a.rowVersion },
    });
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Assignment updated to ${status}.`);
    await loadBookingDetail(selectedId);
  };

  const handleMintGateToken = async (assignmentId: string, purpose: QrPurpose) => {
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch<{ token: string; jti: string; purpose: QrPurpose }>(
      `/api/v1/assignments/${encodeURIComponent(assignmentId)}/gate-token`,
      { method: 'POST', body: { purpose, ttlMs: 5 * 60 * 1000 } }
    );
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setMintedQrByAssignment((prev) => ({
      ...prev,
      [assignmentId]: { token: res.data.token, jti: res.data.jti, purpose: res.data.purpose },
    }));
    setToast(`Minted single-use ${res.data.purpose} QR (jti: ${res.data.jti.slice(0, 8)}…).`);
  };

  const handleClockWithQr = async (assignmentId: string, action: QrPurpose) => {
    if (!selectedId) return;
    const qr = mintedQrByAssignment[assignmentId];
    if (!qr) {
      setApiError({ status: 400, code: 'QR_TOKEN_REQUIRED', message: `Mint a ${action} QR token first.` });
      return;
    }
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch<{ clocked: boolean; jti: string }>(
      `/api/v1/assignments/${encodeURIComponent(assignmentId)}/clock`,
      { method: 'POST', body: { token: qr.token, action } }
    );
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Recorded ${action} event via single-use QR (${res.data.jti.slice(0, 8)}…).`);
    await loadBookings();
    await loadBookingDetail(selectedId);
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch<{ report: ReportItem }>(`/api/v1/bookings/${encodeURIComponent(selectedId)}/reports`, {
      method: 'POST',
      body: { notes: reportNotes.trim() },
    });
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(
      `Submitted report revision #${res.data.report.revisionNo} (server-verified headcount: ${res.data.report.verifiedHeadcount}).`
    );
    await loadBookings();
    await loadBookingDetail(selectedId);
  };

  const handleReviewReport = async (reportId: string, status: 'APPROVED' | 'REVISION_REQUESTED') => {
    if (!selectedId) return;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(`/api/v1/reports/${encodeURIComponent(reportId)}`, {
      method: 'PATCH',
      body: {
        status,
        notes: status === 'APPROVED' ? 'Verified against attendance events.' : 'Please verify shift breakdown.',
      },
    });
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Report marked ${status}.`);
    await loadBookings();
    await loadBookingDetail(selectedId);
  };

  const handleOpenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(`/api/v1/bookings/${encodeURIComponent(selectedId)}/disputes`, {
      method: 'POST',
      body: { evidenceNote: disputeEvidence.trim() },
    });
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast('Dispute opened for Ops Admin review.');
    await loadBookingDetail(selectedId);
  };

  const handleResolveDispute = async (d: DisputeItem, status: 'RESOLVED' | 'REJECTED') => {
    if (!selectedId) return;
    const note = (resolutionNotes[d.id] ?? '').trim() || `Marked ${status.toLowerCase()} by Ops Admin.`;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(`/api/v1/disputes/${encodeURIComponent(d.id)}`, {
      method: 'PATCH',
      body: { status, resolutionNote: note, expectedVersion: d.rowVersion },
    });
    setActionBusy(false);
    if (!res.ok) {
      if (!res.aborted) setApiError(res.error);
      return;
    }
    setToast(`Dispute ${status.toLowerCase()}.`);
    await loadBookingDetail(selectedId);
  };

  const filteredBookings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bookings.filter((b) => {
      if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.roleCode.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q)
      );
    });
  }, [bookings, searchQuery, statusFilter]);

  const renderApiError = () => {
    if (!apiError) return null;
    if (apiError.status === 409) {
      return (
        <ConflictBanner
          message={`${apiError.code} — ${apiError.message}`}
          onRefresh={() => {
            setApiError(null);
            if (user) {
              void loadBookings();
              if (selectedId) void loadBookingDetail(selectedId);
            }
          }}
        />
      );
    }
    if (apiError.status === 429) {
      return <RateLimitBanner retryAfterSec={apiError.retryAfterSec} />;
    }
    if (apiError.status === 503) {
      return <MaintenanceBanner message={`${apiError.code} — ${apiError.message}`} />;
    }
    if (apiError.status === 403) {
      return <ForbiddenCard roleLabel={user?.role} message={`${apiError.code} — ${apiError.message}`} />;
    }
    return (
      <ErrorBanner
        title={`API Error (${apiError.status || 'Network'})`}
        message={`${apiError.code} — ${apiError.message}`}
        onRetry={
          user
            ? () => {
                setApiError(null);
                void loadBookings();
              }
            : undefined
        }
      />
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">
            Banquet Reconciliation Lite — Live App (<code>/api/v1</code>)
          </h1>
          <p className="text-xs text-[#475569] mt-1">
            Audience-isolated (<span className="font-mono">{audience}</span>) · Persistence:{' '}
            <span className="font-mono font-semibold text-[#0F172A]">{persistenceMode}</span>
          </p>
        </div>
        {user && (
          <div className="flex flex-wrap items-center gap-2">
            {lastSyncedAt && (
              <StaleDataChip
                lastSyncedLabel={lastSyncedAt}
                onRefresh={() => {
                  void loadBookings();
                  if (selectedId) void loadBookingDetail(selectedId);
                }}
              />
            )}
            <button
              type="button"
              onClick={handleLogout}
              disabled={actionBusy}
              className="inline-flex items-center gap-1.5 min-h-11 px-3 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Logout</span>
            </button>
          </div>
        )}
      </div>

      {!online && <OfflineBanner />}
      {toast && <SuccessToast message={toast} onDismiss={() => setToast(null)} />}
      {renderApiError()}

      {!user ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleLogin}
            className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#1D4ED8]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#0F172A]">Invite-Only Sign-In (X-01)</h2>
            </div>
            <p className="text-xs text-[#475569] leading-relaxed">
              Authenticates against per-user salted <span className="font-mono">scrypt</span> hashes and issues an audience-isolated <span className="font-mono">product-v1</span> Bearer token stored in memory only (revoked durably on logout).
            </p>
            <div className="space-y-1.5">
              <label htmlFor="product-email" className="block text-xs font-medium text-[#334155]">
                Account Email
              </label>
              <input
                id="product-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-11 px-3 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="product-role" className="block text-xs font-medium text-[#334155]">
                Expected Role
              </label>
              <select
                id="product-role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full min-h-11 px-3 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              >
                <option value="BUYER">BUYER (Hotel / Banquet Desk)</option>
                <option value="AGENCY">AGENCY (Staffing Vendor)</option>
                <option value="WORKER">WORKER (Crew / Captain)</option>
                <option value="ADMIN">ADMIN (Ops Dispute Resolver)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="product-password" className="block text-xs font-medium text-[#334155]">
                Password
              </label>
              <input
                id="product-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter per-user account password"
                className="w-full min-h-11 px-3 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
            <button
              type="submit"
              disabled={loginLoading || !online}
              className="w-full min-h-11 px-4 py-2 text-sm font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-60 transition-colors"
            >
              {loginLoading ? 'Signing in…' : 'Sign In via POST /api/v1/auth/login'}
            </button>
          </form>

          <section className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-3">
            <h2 className="text-sm font-semibold text-[#0F172A]">Synthetic Pilot Account Hints</h2>
            <p className="text-xs text-[#64748B]">
              Select a synthetic account to autofill email and role. Account passwords are never stored, exposed, or prefilled in the browser.
            </p>
            <div className="divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-md">
              {PILOT_HINTS.map((hint) => (
                <button
                  key={`${hint.email}-${hint.role}`}
                  type="button"
                  onClick={() => {
                    setEmail(hint.email);
                    setRole(hint.role);
                    setApiError(null);
                  }}
                  className="w-full min-h-11 text-left px-3.5 py-2.5 hover:bg-[#F8FAFC] flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#0F172A] truncate">{hint.label}</div>
                    <div className="text-[11px] font-mono text-[#475569] truncate">{hint.email}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="inline-block px-2 py-0.5 text-[11px] font-mono font-semibold bg-[#F1F5F9] text-[#0F172A] border border-[#CBD5E1] rounded">
                      {hint.role}
                    </span>
                    <div className="text-[10px] text-[#64748B] mt-0.5">{hint.tenantLabel}</div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <UserCheck className="h-5 w-5 text-[#15803D] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#0F172A] truncate">{user.displayName}</div>
                <div className="text-[11px] font-mono text-[#475569] truncate">
                  sub: {user.sub} · tenant: {user.tenantId}
                </div>
              </div>
            </div>
            <span className="inline-flex items-center px-2.5 py-1 text-xs font-mono font-semibold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] rounded shrink-0 self-start sm:self-center">
              ROLE: {user.role}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#0F172A] flex items-center gap-1.5">
                    <ClipboardList className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                    <span>Bookings ({bookingsTotal})</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => void loadBookings()}
                    disabled={loadingList}
                    className="inline-flex items-center gap-1 min-h-11 px-3 py-1 text-xs font-medium text-[#334155] border border-[#CBD5E1] rounded hover:bg-[#F8FAFC]"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingList ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Refresh</span>
                  </button>
                </div>

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <label htmlFor="booking-search" className="sr-only">
                      Search bookings
                    </label>
                    <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-3.5" aria-hidden="true" />
                    <input
                      id="booking-search"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter title, role, ID…"
                      className="w-full min-h-11 pl-8 pr-2.5 text-xs border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <label htmlFor="booking-status-filter" className="sr-only">
                    Filter by booking status
                  </label>
                  <select
                    id="booking-status-filter"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="min-h-11 px-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
                  >
                    <option value="ALL">All</option>
                    <option value="OPEN">OPEN</option>
                    <option value="ALLOCATED">ALLOCATED</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="RECONCILING">RECONCILING</option>
                    <option value="CLOSED">CLOSED</option>
                    <option value="CANCELLED">CANCELLED</option>
                  </select>
                </div>

                {loadingList && bookings.length === 0 ? (
                  <LoadingSkeleton rows={3} label="Loading bookings..." />
                ) : bookings.length === 0 ? (
                  <EmptyState
                    title="No visible bookings"
                    description={
                      user.role === 'WORKER'
                        ? 'Workers see only bookings with an active assignment.'
                        : 'Create a booking to begin the banquet reconciliation workflow.'
                    }
                  />
                ) : filteredBookings.length === 0 ? (
                  <ZeroResultsCard
                    query={searchQuery}
                    onReset={() => {
                      setSearchQuery('');
                      setStatusFilter('ALL');
                    }}
                  />
                ) : (
                  <div className="space-y-2">
                    {filteredBookings.map((b) => {
                      const isSelected = selectedId === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => void loadBookingDetail(b.id)}
                          className={`w-full min-h-11 text-left p-3 rounded-md border transition-colors ${
                            isSelected
                              ? 'border-[#1D4ED8] bg-[#EFF6FF]/60'
                              : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold text-[#0F172A]">{b.title}</span>
                            <span className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold border rounded shrink-0 ${STATUS_BADGE[b.status]}`}>
                              {b.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#475569] mt-1 font-mono">
                            {b.roleCode} · {b.headcount} staff · v{b.rowVersion}
                          </div>
                        </button>
                      );
                    })}
                    {nextCursor && (
                      <button
                        type="button"
                        disabled={loadingList}
                        onClick={() => void loadBookings({ cursor: nextCursor, append: true })}
                        className="w-full min-h-11 px-3 py-2 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-md hover:bg-[#DBEAFE] disabled:opacity-60"
                      >
                        {loadingList ? 'Loading more…' : 'Load More Bookings'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {(user.role === 'BUYER' || user.role === 'ADMIN') ? (
                <form
                  onSubmit={handleCreateBooking}
                  className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3"
                >
                  <h3 className="text-sm font-semibold text-[#0F172A] flex items-center gap-1.5">
                    <Plus className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
                    <span>Create Booking</span>
                  </h3>
                  <div className="space-y-1">
                    <label htmlFor="new-booking-title" className="block text-[11px] font-medium text-[#334155]">
                      Event Title
                    </label>
                    <input
                      id="new-booking-title"
                      type="text"
                      required
                      minLength={3}
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      className="w-full min-h-11 px-2.5 text-xs border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor="new-booking-role" className="block text-[11px] font-medium text-[#334155]">
                        Role Code
                      </label>
                      <input
                        id="new-booking-role"
                        type="text"
                        required
                        value={newRoleCode}
                        onChange={(e) => setNewRoleCode(e.target.value)}
                        className="w-full min-h-11 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-booking-headcount" className="block text-[11px] font-medium text-[#334155]">
                        Headcount
                      </label>
                      <input
                        id="new-booking-headcount"
                        type="number"
                        required
                        min={1}
                        max={500}
                        value={newHeadcount}
                        onChange={(e) => setNewHeadcount(Number(e.target.value))}
                        className="w-full min-h-11 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor="new-booking-start" className="block text-[11px] font-medium text-[#334155]">
                        Starts At
                      </label>
                      <input
                        id="new-booking-start"
                        type="datetime-local"
                        required
                        value={newStartsAt}
                        onChange={(e) => setNewStartsAt(e.target.value)}
                        className="w-full min-h-11 px-2 text-[11px] border border-[#CBD5E1] rounded-md"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="new-booking-end" className="block text-[11px] font-medium text-[#334155]">
                        Ends At
                      </label>
                      <input
                        id="new-booking-end"
                        type="datetime-local"
                        required
                        value={newEndsAt}
                        onChange={(e) => setNewEndsAt(e.target.value)}
                        className="w-full min-h-11 px-2 text-[11px] border border-[#CBD5E1] rounded-md"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={actionBusy || !online}
                    className="w-full min-h-11 px-3 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-60"
                  >
                    Create Booking
                  </button>
                  <p className="text-[10px] font-mono text-[#64748B] truncate">
                    Retry-safe Idempotency-Key: {bookingIdemKey}
                  </p>
                </form>
              ) : (
                <ForbiddenCard
                  roleLabel={user.role}
                  message="Only BUYER or ADMIN roles can create new banquet bookings."
                />
              )}
            </div>

            <div className="lg:col-span-7 space-y-4">
              {loadingDetail ? (
                <LoadingSkeleton rows={4} label="Loading booking detail..." />
              ) : !detail ? (
                <EmptyState
                  title="Select a booking to inspect its workflow"
                  description="Manage non-destructive seat rosters, mint purpose-bound single-use QR grants, record CHECK_IN before CHECK_OUT, submit server-verified reports, and resolve disputes."
                />
              ) : (
                <div className="space-y-4">
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-[#0F172A]">{detail.booking.title}</h2>
                        <div className="text-[11px] font-mono text-[#475569] mt-0.5 break-all">
                          ID: {detail.booking.id} · v{detail.booking.rowVersion} · Property: {detail.booking.propertyId}
                        </div>
                      </div>
                      <span className={`px-2 py-1 text-xs font-mono font-semibold border rounded self-start ${STATUS_BADGE[detail.booking.status]}`}>
                        {detail.booking.status}
                      </span>
                    </div>

                    {(user.role === 'BUYER' || user.role === 'ADMIN') &&
                      NEXT_BOOKING_STATUSES[detail.booking.status].length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F1F5F9]">
                          <span className="text-[11px] font-medium text-[#64748B]">Transition:</span>
                          {NEXT_BOOKING_STATUSES[detail.booking.status].map((nextSt) => (
                            <button
                              key={nextSt}
                              type="button"
                              disabled={actionBusy}
                              onClick={() => void handleTransitionStatus(detail.booking, nextSt)}
                              className="min-h-11 px-3 py-1.5 text-xs font-mono font-medium bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A] rounded hover:bg-[#E2E8F0] disabled:opacity-60"
                            >
                              → {nextSt}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>

                  {/* Roster Assignments & Purpose-Bound QR Gate Flow */}
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-[#0F172A] flex items-center gap-1.5">
                      <Users className="h-4 w-4 text-[#6D28D9]" aria-hidden="true" />
                      <span>Seat Assignments &amp; Purpose-Bound QR Gate</span>
                    </h3>

                    {(user.role === 'AGENCY' || user.role === 'ADMIN') &&
                      detail.booking.status !== 'CLOSED' &&
                      detail.booking.status !== 'CANCELLED' && (
                        <div className="flex flex-col sm:flex-row gap-2 pb-3 border-b border-[#F1F5F9] items-end">
                          <div className="space-y-1 w-full sm:w-20">
                            <label htmlFor="assign-seat-no" className="block text-[11px] font-medium text-[#334155]">
                              Seat #
                            </label>
                            <input
                              id="assign-seat-no"
                              type="number"
                              min={1}
                              max={detail.booking.headcount}
                              value={seatNoInput}
                              onChange={(e) => setSeatNoInput(Number(e.target.value))}
                              className="w-full min-h-11 px-2 text-xs font-mono border border-[#CBD5E1] rounded-md"
                            />
                          </div>
                          <div className="space-y-1 flex-1 w-full">
                            <label htmlFor="assign-worker-select" className="block text-[11px] font-medium text-[#334155]">
                              Worker
                            </label>
                            <select
                              id="assign-worker-select"
                              value={selectedWorkerId}
                              onChange={(e) => setSelectedWorkerId(e.target.value)}
                              className="w-full min-h-11 px-2.5 text-xs border border-[#CBD5E1] rounded-md bg-white"
                            >
                              {availableWorkers.length === 0 && <option value="">No workers available</option>}
                              {availableWorkers.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.displayName}
                                </option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleAssignRoster(detail.booking)}
                            className="min-h-11 px-3 py-2 text-xs font-medium text-white bg-[#6D28D9] rounded-md hover:bg-[#5B21B6] disabled:opacity-60 whitespace-nowrap w-full sm:w-auto"
                          >
                            Assign Seat
                          </button>
                        </div>
                      )}

                    {detail.assignments.length === 0 ? (
                      <p className="text-xs text-[#64748B]">No crew assigned yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {detail.assignments.map((a) => {
                          const qr = mintedQrByAssignment[a.id];
                          return (
                            <div key={a.id} className="p-3 border border-[#E2E8F0] rounded-md bg-[#F8FAFC] space-y-2.5">
                              <div className="text-xs font-semibold text-[#0F172A]">
                                Seat #{a.seatNo} · {a.workerName}{' '}
                                <span className="font-mono font-normal text-[#475569]">
                                  ({a.status} · v{a.rowVersion})
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-[#64748B]">
                                In: {a.checkedInAt ? new Date(a.checkedInAt).toLocaleTimeString() : '—'} · Out:{' '}
                                {a.checkedOutAt ? new Date(a.checkedOutAt).toLocaleTimeString() : '—'}
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {a.status === 'OFFERED' &&
                                  (user.role === 'WORKER' || user.role === 'AGENCY' || user.role === 'ADMIN') && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={actionBusy}
                                        onClick={() => void handleAssignmentDecision(a, 'ACCEPTED')}
                                        className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] rounded"
                                      >
                                        Accept
                                      </button>
                                      <button
                                        type="button"
                                        disabled={actionBusy}
                                        onClick={() => void handleAssignmentDecision(a, 'DECLINED')}
                                        className="min-h-11 px-3 py-1.5 text-xs font-medium bg-white border border-[#CBD5E1] text-[#334155] rounded"
                                      >
                                        Decline
                                      </button>
                                    </>
                                  )}
                                {(user.role === 'BUYER' || user.role === 'AGENCY' || user.role === 'ADMIN') && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleMintGateToken(a.id, 'CHECK_IN')}
                                      className="inline-flex items-center gap-1 min-h-11 px-3 py-1.5 text-xs font-medium bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] rounded"
                                    >
                                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Mint CHECK_IN QR</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleMintGateToken(a.id, 'CHECK_OUT')}
                                      className="inline-flex items-center gap-1 min-h-11 px-3 py-1.5 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded"
                                    >
                                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Mint CHECK_OUT QR</span>
                                    </button>
                                  </>
                                )}
                                {qr && (user.role === 'AGENCY' || user.role === 'WORKER' || user.role === 'ADMIN') && (
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => void handleClockWithQr(a.id, qr.purpose)}
                                    className="min-h-11 px-3 py-1.5 text-xs font-medium text-white bg-[#0F172A] rounded hover:bg-[#1E293B]"
                                  >
                                    Redeem {qr.purpose} QR
                                  </button>
                                )}
                              </div>
                              {qr && (
                                <div className="text-[10px] font-mono text-[#475569] break-all bg-white border border-[#E2E8F0] rounded p-2">
                                  Active {qr.purpose} QR jti: {qr.jti} (single-use; CHECK_OUT requires prior CHECK_IN)
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Reports (hidden from WORKER per object-level privacy) */}
                  {user.role !== 'WORKER' && (
                    <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                      <h3 className="text-sm font-semibold text-[#0F172A] flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
                        <span>Report Revisions (Server-Verified Headcount)</span>
                      </h3>

                      {(user.role === 'AGENCY' || user.role === 'ADMIN') && (
                        <form onSubmit={handleSubmitReport} className="space-y-2 pb-3 border-b border-[#F1F5F9]">
                          <label htmlFor="report-notes" className="block text-[11px] font-medium text-[#334155]">
                            Revision Notes
                          </label>
                          <input
                            id="report-notes"
                            type="text"
                            required
                            value={reportNotes}
                            onChange={(e) => setReportNotes(e.target.value)}
                            className="w-full min-h-11 px-2.5 text-xs border border-[#CBD5E1] rounded-md"
                          />
                          <button
                            type="submit"
                            disabled={actionBusy}
                            className="min-h-11 px-3 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B]"
                          >
                            Submit Report Revision
                          </button>
                        </form>
                      )}

                      {detail.reports.length === 0 ? (
                        <p className="text-xs text-[#64748B]">No report revisions submitted yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {detail.reports.map((r) => (
                            <div key={r.id} className="p-3 border border-[#E2E8F0] rounded-md space-y-1.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[#0F172A]">
                                  Rev #{r.revisionNo} — {r.notes}
                                </span>
                                <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[#F1F5F9] border border-[#CBD5E1] rounded">
                                  {r.status}
                                </span>
                              </div>
                              <div className="text-[11px] font-mono text-[#475569]">
                                Server-verified headcount: {r.verifiedHeadcount}
                              </div>
                              {r.status !== 'APPROVED' &&
                                r.submittedBy !== user.sub &&
                                (user.role === 'BUYER' || user.role === 'ADMIN') && (
                                  <div className="flex gap-2 pt-1">
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleReviewReport(r.id, 'APPROVED')}
                                      className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] rounded"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleReviewReport(r.id, 'REVISION_REQUESTED')}
                                      className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded"
                                    >
                                      Request Revision
                                    </button>
                                  </div>
                                )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Disputes */}
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-[#0F172A]">Disputes</h3>
                    <form onSubmit={handleOpenDispute} className="space-y-2 pb-3 border-b border-[#F1F5F9]">
                      <label htmlFor="dispute-evidence" className="block text-[11px] font-medium text-[#334155]">
                        Evidence Note
                      </label>
                      <input
                        id="dispute-evidence"
                        type="text"
                        required
                        value={disputeEvidence}
                        onChange={(e) => setDisputeEvidence(e.target.value)}
                        className="w-full min-h-11 px-2.5 text-xs border border-[#CBD5E1] rounded-md"
                      />
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="min-h-11 px-3 py-2 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F8FAFC]"
                      >
                        Open Dispute
                      </button>
                    </form>

                    {detail.disputes.length === 0 ? (
                      <p className="text-xs text-[#64748B]">No disputes recorded for this booking.</p>
                    ) : (
                      <div className="space-y-2">
                        {detail.disputes.map((d) => (
                          <div key={d.id} className="p-3 border border-[#E2E8F0] rounded-md space-y-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A]">
                                {d.evidenceNote} <span className="font-mono font-normal text-[#64748B]">(v{d.rowVersion})</span>
                              </span>
                              <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[#F1F5F9] border border-[#CBD5E1] rounded">
                                {d.status}
                              </span>
                            </div>
                            {d.resolutionNote && (
                              <p className="text-[11px] font-medium text-[#15803D]">Resolution: {d.resolutionNote}</p>
                            )}
                            {user.role === 'ADMIN' &&
                              d.openedBy !== user.sub &&
                              d.status !== 'RESOLVED' &&
                              d.status !== 'REJECTED' && (
                                <div className="flex flex-col sm:flex-row gap-2 pt-1 items-end">
                                  <div className="flex-1 w-full space-y-1">
                                    <label htmlFor={`res-note-${d.id}`} className="block text-[11px] font-medium text-[#334155]">
                                      Resolution Note
                                    </label>
                                    <input
                                      id={`res-note-${d.id}`}
                                      type="text"
                                      value={resolutionNotes[d.id] ?? ''}
                                      onChange={(e) =>
                                        setResolutionNotes((prev) => ({ ...prev, [d.id]: e.target.value }))
                                      }
                                      className="w-full min-h-11 px-2.5 text-xs border border-[#CBD5E1] rounded"
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => void handleResolveDispute(d, 'RESOLVED')}
                                    className="min-h-11 px-3 py-1.5 text-xs font-medium text-white bg-[#15803D] rounded w-full sm:w-auto"
                                  >
                                    Resolve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => void handleResolveDispute(d, 'REJECTED')}
                                    className="min-h-11 px-3 py-1.5 text-xs font-medium bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded w-full sm:w-auto"
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <footer className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-4 py-3 text-[11px] text-[#475569] space-y-1">
        <p>
          <strong className="text-[#0F172A]">Privacy &amp; Grievance (DPDP Act 2023):</strong> Synthetic pilot data only; session Bearer tokens are kept strictly in memory, cancelled on logout, and durably revoked server-side. Grievance Officer contact: pending pilot entity incorporation.
        </p>
        <p>
          <strong className="text-[#0F172A]">FY 2026–27 Tax &amp; SAC Notice:</strong> TDS reference{' '}
          <span className="font-mono">§393 (Income-tax Act 2025, formerly 194-O — CA confirmation required)</span>. SAC codes{' '}
          <span className="font-mono">998513 / 998514 / 998519 / 998596 / 998315</span> pending CA confirmation (no predetermined <span className="font-mono">998434</span> SaaS SAC).
        </p>
      </footer>
    </div>
  );
}
