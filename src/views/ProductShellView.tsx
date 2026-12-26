import React, { useCallback, useEffect, useMemo, useState } from 'react';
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

interface SessionUser {
  sub: string;
  tenantId: string;
  role: UserRole;
  displayName: string;
  propertyId: string | null;
}

interface BookingItem {
  id: string;
  tenantId: string;
  venueId: string;
  title: string;
  roleCode: string;
  headcount: number;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface AssignmentItem {
  id: string;
  tenantId: string;
  bookingId: string;
  workerSub: string;
  workerName: string;
  roleCode: string;
  seatNo: number;
  status: 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'REPLACED';
  checkedInAt: string | null;
  checkedOutAt: string | null;
  updatedAt: string;
}

interface ReportItem {
  id: string;
  tenantId: string;
  bookingId: string;
  submittedBy: string;
  summary: string;
  headcountVerified: number;
  grossAmountPaise: number | null;
  status: 'SUBMITTED' | 'APPROVED' | 'REVISION_REQUESTED';
  reviewerNote: string | null;
  createdAt: string;
  updatedAt: string;
}

interface DisputeItem {
  id: string;
  tenantId: string;
  bookingId: string;
  openedBy: string;
  openedByRole: string;
  reason: string;
  evidenceNote: string;
  status: 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'REJECTED';
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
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

const PILOT_HINTS: readonly PilotHint[] = [
  { email: 'buyer@grandpalace.demo', role: 'BUYER', label: 'Ananya Rao (Grand Palace)', tenantLabel: 'Tenant A' },
  { email: 'agency@deccancrew.demo', role: 'AGENCY', label: 'Vikram Nair (Deccan Crew)', tenantLabel: 'Tenant A' },
  { email: 'worker@deccancrew.demo', role: 'WORKER', label: 'Ravi Kumar (Banquet Captain)', tenantLabel: 'Tenant A' },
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
  // Bearer session token stays strictly in React memory (never persisted to localStorage/sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authMode, setAuthMode] = useState<string>('');
  const [persistenceMode, setPersistenceMode] = useState<string>('memory');

  // Login form state
  const [email, setEmail] = useState('buyer@grandpalace.demo');
  const [role, setRole] = useState<UserRole>('BUYER');
  const [passcode, setPasscode] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  // Network & feedback state
  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [apiError, setApiError] = useState<ApiErrorState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');

  // Bookings list & filters
  const [bookings, setBookings] = useState<BookingItem[]>([]);
  const [bookingsTotal, setBookingsTotal] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Selected booking detail
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BookingDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Create booking form
  const [newTitle, setNewTitle] = useState('Poolside Cocktail Dinner');
  const [newRoleCode, setNewRoleCode] = useState('BANQUET_SERVER');
  const [newHeadcount, setNewHeadcount] = useState(6);
  const [newStartsAt, setNewStartsAt] = useState(() => toLocalDateTimeInput(3));
  const [newEndsAt, setNewEndsAt] = useState(() => toLocalDateTimeInput(9));

  // Roster form
  const [workerSubInput, setWorkerSubInput] = useState('usr_worker_dc');
  const [workerNameInput, setWorkerNameInput] = useState('Ravi Kumar');

  // QR token state (held in memory only for live replay verification)
  const [mintedQrByAssignment, setMintedQrByAssignment] = useState<Record<string, { token: string; jti: string }>>({});

  // Report form
  const [reportSummary, setReportSummary] = useState('Shift completed smoothly; gate attendance verified.');
  const [reportHeadcount, setReportHeadcount] = useState(1);
  const [reportAmountRupees, setReportAmountRupees] = useState('4500');

  // Dispute form
  const [disputeReason, setDisputeReason] = useState('Overtime count clarification');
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
    };
  }, []);

  const clearSession = useCallback((notice?: ApiErrorState) => {
    setToken(null);
    setUser(null);
    setBookings([]);
    setSelectedId(null);
    setDetail(null);
    setMintedQrByAssignment({});
    setApiError(notice ?? null);
  }, []);

  const apiFetch = useCallback(
    async <T,>(
      path: string,
      options: { method?: string; body?: unknown; headers?: Record<string, string>; overrideToken?: string | null } = {}
    ): Promise<{ ok: true; status: number; data: T } | { ok: false; error: ApiErrorState }> => {
      const headers: Record<string, string> = {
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
        });
        const retryHeader = res.headers.get('retry-after');
        const retryAfterSec = retryHeader ? Number(retryHeader) : undefined;
        let payload: Record<string, unknown> = {};
        try {
          payload = (await res.json()) as Record<string, unknown>;
        } catch {
          payload = {};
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
      } catch {
        return {
          ok: false,
          error: { status: 0, code: 'NETWORK_ERROR', message: 'Unable to reach /api/v1 server.' },
        };
      }
    },
    [token, clearSession]
  );

  const loadBookings = useCallback(
    async (activeToken?: string | null) => {
      setLoadingList(true);
      const res = await apiFetch<{ items: BookingItem[]; total: number; persistenceMode?: string }>(
        '/api/v1/bookings?limit=50',
        { overrideToken: activeToken }
      );
      setLoadingList(false);
      if (!res.ok) {
        setApiError(res.error);
        return;
      }
      setBookings(res.data.items);
      setBookingsTotal(res.data.total);
      if (res.data.persistenceMode) setPersistenceMode(res.data.persistenceMode);
      setLastSyncedAt(new Date().toLocaleTimeString());
    },
    [apiFetch]
  );

  const loadBookingDetail = useCallback(
    async (bookingId: string, activeToken?: string | null) => {
      setLoadingDetail(true);
      const res = await apiFetch<BookingDetail>(`/api/v1/bookings/${encodeURIComponent(bookingId)}`, {
        overrideToken: activeToken,
      });
      setLoadingDetail(false);
      if (!res.ok) {
        setApiError(res.error);
        return;
      }
      setDetail(res.data);
      setSelectedId(bookingId);
      setReportHeadcount(Math.max(1, res.data.assignments.length || 1));
    },
    [apiFetch]
  );

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    setApiError(null);
    setToast(null);
    const loginRes = await apiFetch<{
      token: string;
      authMode: string;
      persistenceMode: string;
      user: SessionUser;
    }>('/api/v1/auth/login', {
      method: 'POST',
      overrideToken: null,
      body: { email: email.trim(), role, ...(passcode ? { passcode } : {}) },
    });
    if (!loginRes.ok) {
      setLoginLoading(false);
      setApiError(loginRes.error);
      return;
    }
    const issuedToken = loginRes.data.token;
    setToken(issuedToken);
    setAuthMode(loginRes.data.authMode);
    setPersistenceMode(loginRes.data.persistenceMode);

    // Confirm identity directly from GET /api/v1/me
    const meRes = await apiFetch<SessionUser>('/api/v1/me', { overrideToken: issuedToken });
    setLoginLoading(false);
    if (!meRes.ok) {
      setApiError(meRes.error);
      return;
    }
    setUser(meRes.data);
    setToast(`Signed in as ${meRes.data.displayName} (${meRes.data.role})`);
    await loadBookings(issuedToken);
  };

  const handleLogout = async () => {
    setActionBusy(true);
    const res = await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    setActionBusy(false);
    if (!res.ok && res.error.status !== 401) {
      setApiError(res.error);
      return;
    }
    clearSession();
    setToast('Signed out and revoked session token.');
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch<{ booking: BookingItem; idempotentReplay: boolean }>('/api/v1/bookings', {
      method: 'POST',
      headers: { 'Idempotency-Key': makeUuidLikeKey('ui-bk') },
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
      setApiError(res.error);
      return;
    }
    setToast(`Created booking "${res.data.booking.title}" (${res.data.booking.status}).`);
    await loadBookings();
    await loadBookingDetail(res.data.booking.id);
  };

  const handleTransitionStatus = async (bookingId: string, nextStatus: BookingStatus) => {
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch<{ booking: BookingItem }>(`/api/v1/bookings/${encodeURIComponent(bookingId)}`, {
      method: 'PATCH',
      body: { status: nextStatus },
    });
    setActionBusy(false);
    if (!res.ok) {
      setApiError(res.error);
      return;
    }
    setToast(`Booking moved to ${res.data.booking.status}.`);
    await loadBookings();
    await loadBookingDetail(bookingId);
  };

  const handleAssignRoster = async (bookingId: string) => {
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(`/api/v1/bookings/${encodeURIComponent(bookingId)}/assignments`, {
      method: 'PUT',
      body: {
        assignments: [
          {
            workerSub: workerSubInput.trim(),
            workerName: workerNameInput.trim(),
          },
        ],
      },
    });
    setActionBusy(false);
    if (!res.ok) {
      setApiError(res.error);
      return;
    }
    setToast('Roster assigned atomically.');
    await loadBookings();
    await loadBookingDetail(bookingId);
  };

  const handleAssignmentDecision = async (assignmentId: string, status: 'ACCEPTED' | 'DECLINED') => {
    if (!selectedId) return;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(`/api/v1/assignments/${encodeURIComponent(assignmentId)}`, {
      method: 'PATCH',
      body: { status },
    });
    setActionBusy(false);
    if (!res.ok) {
      setApiError(res.error);
      return;
    }
    setToast(`Assignment updated to ${status}.`);
    await loadBookingDetail(selectedId);
  };

  const handleMintGateToken = async (assignmentId: string) => {
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch<{ token: string; jti: string }>(
      `/api/v1/assignments/${encodeURIComponent(assignmentId)}/gate-token`,
      { method: 'POST', body: { ttlMs: 5 * 60 * 1000 } }
    );
    setActionBusy(false);
    if (!res.ok) {
      setApiError(res.error);
      return;
    }
    setMintedQrByAssignment((prev) => ({
      ...prev,
      [assignmentId]: { token: res.data.token, jti: res.data.jti },
    }));
    setToast(`Minted single-use QR token (jti: ${res.data.jti.slice(0, 8)}…).`);
  };

  const handleClockWithQr = async (assignmentId: string, action: 'CHECK_IN' | 'CHECK_OUT') => {
    if (!selectedId) return;
    const qr = mintedQrByAssignment[assignmentId];
    if (!qr) {
      setApiError({ status: 400, code: 'QR_TOKEN_REQUIRED', message: 'Mint a gate QR token first.' });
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
      setApiError(res.error);
      return;
    }
    setToast(`${action === 'CHECK_IN' ? 'Checked in' : 'Checked out'} with single-use QR (${res.data.jti.slice(0, 8)}…).`);
    await loadBookings();
    await loadBookingDetail(selectedId);
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setActionBusy(true);
    setApiError(null);
    const rupeesNum = Number(reportAmountRupees);
    const res = await apiFetch(`/api/v1/bookings/${encodeURIComponent(selectedId)}/reports`, {
      method: 'POST',
      body: {
        summary: reportSummary.trim(),
        headcountVerified: Number(reportHeadcount),
        ...(Number.isFinite(rupeesNum) && rupeesNum >= 0
          ? { grossAmountPaise: Math.round(rupeesNum * 100) }
          : {}),
      },
    });
    setActionBusy(false);
    if (!res.ok) {
      setApiError(res.error);
      return;
    }
    setToast('Reconciliation report submitted.');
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
        note: status === 'APPROVED' ? 'Verified against gate register.' : 'Please confirm overtime minutes.',
      },
    });
    setActionBusy(false);
    if (!res.ok) {
      setApiError(res.error);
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
      body: {
        reason: disputeReason.trim(),
        evidenceNote: disputeEvidence.trim(),
      },
    });
    setActionBusy(false);
    if (!res.ok) {
      setApiError(res.error);
      return;
    }
    setToast('Dispute opened for Admin review.');
    await loadBookingDetail(selectedId);
  };

  const handleResolveDispute = async (disputeId: string, status: 'RESOLVED' | 'REJECTED') => {
    if (!selectedId) return;
    const note = (resolutionNotes[disputeId] ?? '').trim() || `Marked ${status.toLowerCase()} by Ops Admin.`;
    setActionBusy(true);
    setApiError(null);
    const res = await apiFetch(`/api/v1/disputes/${encodeURIComponent(disputeId)}`, {
      method: 'PATCH',
      body: { status, resolutionNote: note },
    });
    setActionBusy(false);
    if (!res.ok) {
      setApiError(res.error);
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
            Role-aware product shell connected to 15 live tenant-scoped routes · Persistence:{' '}
            <span className="font-mono font-semibold text-[#0F172A]">{persistenceMode}</span>
            {authMode ? ` · Auth: ${authMode}` : ''}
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
              <h2 className="text-base font-semibold text-[#0F172A]">Invite-Only Pilot Sign-In (X-01)</h2>
            </div>
            <p className="text-xs text-[#475569] leading-relaxed">
              Sign in with a synthetic pilot account to receive a signed HMAC-SHA256 session Bearer token (held in memory only, max 8h TTL). Never exposes internal API tokens to the browser.
            </p>
            <div className="space-y-1.5">
              <label htmlFor="pilot-email" className="block text-xs font-medium text-[#334155]">
                Pilot Email
              </label>
              <input
                id="pilot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-11 px-3 text-sm border border-[#CBD5E1] rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="pilot-role" className="block text-xs font-medium text-[#334155]">
                Role
              </label>
              <select
                id="pilot-role"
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
              <label htmlFor="pilot-passcode" className="block text-xs font-medium text-[#334155]">
                Pilot Passcode <span className="text-[#64748B] font-normal">(required only when PILOT_LOGIN_CODE is set)</span>
              </label>
              <input
                id="pilot-passcode"
                type="password"
                autoComplete="current-password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Leave blank in dev invite preview"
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
            <h2 className="text-sm font-semibold text-[#0F172A]">Synthetic Pilot Accounts (Select to Autofill Email & Role)</h2>
            <p className="text-xs text-[#64748B]">
              Tenant B cannot view Tenant A bookings — switch accounts to verify strict tenant isolation live.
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
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#F8FAFC] flex items-center justify-between gap-3 transition-colors"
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
          {/* Active Session Summary */}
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
            {/* Left Column: Booking List + Create Booking */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#0F172A] flex items-center gap-1.5">
                    <ClipboardList className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                    <span>Tenant Bookings ({bookingsTotal})</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => void loadBookings()}
                    disabled={loadingList}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#334155] border border-[#CBD5E1] rounded hover:bg-[#F8FAFC]"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingList ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Refresh</span>
                  </button>
                </div>

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-3" aria-hidden="true" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter title, role, ID…"
                      className="w-full min-h-9 pl-8 pr-2.5 text-xs border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="min-h-9 px-2 text-xs border border-[#CBD5E1] rounded-md bg-white"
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

                {loadingList ? (
                  <LoadingSkeleton rows={3} label="Loading bookings..." />
                ) : bookings.length === 0 ? (
                  <EmptyState
                    title="No bookings for this tenant yet"
                    description="Create a booking (BUYER or ADMIN) or sign into Tenant A to inspect the seeded Grand Ballroom Wedding Reception."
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
                          className={`w-full text-left p-3 rounded-md border transition-colors ${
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
                            {b.roleCode} · {b.headcount} staff
                          </div>
                        </button>
                      );
                    })}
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
                    <span>Create Booking (<code>POST /api/v1/bookings</code>)</span>
                  </h3>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Event title"
                    className="w-full min-h-9 px-2.5 text-xs border border-[#CBD5E1] rounded-md"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={newRoleCode}
                      onChange={(e) => setNewRoleCode(e.target.value)}
                      placeholder="Role code"
                      className="min-h-9 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      type="number"
                      required
                      min={1}
                      max={500}
                      value={newHeadcount}
                      onChange={(e) => setNewHeadcount(Number(e.target.value))}
                      className="min-h-9 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="datetime-local"
                      required
                      aria-label="Start time"
                      value={newStartsAt}
                      onChange={(e) => setNewStartsAt(e.target.value)}
                      className="min-h-9 px-2 text-[11px] border border-[#CBD5E1] rounded-md"
                    />
                    <input
                      type="datetime-local"
                      required
                      aria-label="End time"
                      value={newEndsAt}
                      onChange={(e) => setNewEndsAt(e.target.value)}
                      className="min-h-9 px-2 text-[11px] border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={actionBusy || !online}
                    className="w-full min-h-10 px-3 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-60"
                  >
                    Create Booking (Auto Idempotency-Key)
                  </button>
                </form>
              ) : (
                <ForbiddenCard
                  roleLabel={user.role}
                  message="Only BUYER or ADMIN roles can create new banquet bookings."
                />
              )}
            </div>

            {/* Right Column: Booking Detail Workflow */}
            <div className="lg:col-span-7 space-y-4">
              {loadingDetail ? (
                <LoadingSkeleton rows={4} label="Loading booking detail..." />
              ) : !detail ? (
                <EmptyState
                  title="Select a booking to inspect its live workflow"
                  description="Choose any tenant booking on the left to assign crew, mint single-use QR gate tokens, test replay protection (409), submit reconciliation reports, and resolve disputes."
                />
              ) : (
                <div className="space-y-4">
                  {/* Header + State Transitions */}
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-[#0F172A]">{detail.booking.title}</h2>
                        <div className="text-[11px] font-mono text-[#475569] mt-0.5 break-all">
                          ID: {detail.booking.id} · Venue: {detail.booking.venueId}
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
                              onClick={() => void handleTransitionStatus(detail.booking.id, nextSt)}
                              className="min-h-9 px-3 py-1.5 text-xs font-mono font-medium bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A] rounded hover:bg-[#E2E8F0] disabled:opacity-60"
                            >
                              → {nextSt}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>

                  {/* Roster Assignments & QR Gate Flow */}
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-[#0F172A] flex items-center gap-1.5">
                      <Users className="h-4 w-4 text-[#6D28D9]" aria-hidden="true" />
                      <span>Roster Assignments & Single-Use QR Gate</span>
                    </h3>

                    {(user.role === 'AGENCY' || user.role === 'ADMIN') &&
                      detail.booking.status !== 'CLOSED' &&
                      detail.booking.status !== 'CANCELLED' && (
                        <div className="flex flex-col sm:flex-row gap-2 pb-3 border-b border-[#F1F5F9]">
                          <input
                            type="text"
                            value={workerSubInput}
                            onChange={(e) => setWorkerSubInput(e.target.value)}
                            placeholder="workerSub"
                            className="min-h-9 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md sm:w-40"
                          />
                          <input
                            type="text"
                            value={workerNameInput}
                            onChange={(e) => setWorkerNameInput(e.target.value)}
                            placeholder="Worker full name"
                            className="min-h-9 px-2.5 text-xs border border-[#CBD5E1] rounded-md flex-1"
                          />
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleAssignRoster(detail.booking.id)}
                            className="min-h-9 px-3 py-1.5 text-xs font-medium text-white bg-[#6D28D9] rounded-md hover:bg-[#5B21B6] disabled:opacity-60 whitespace-nowrap"
                          >
                            Assign Roster
                          </button>
                        </div>
                      )}

                    {detail.assignments.length === 0 ? (
                      <p className="text-xs text-[#64748B]">No crew assigned yet. Sign in as AGENCY or ADMIN to assign a roster.</p>
                    ) : (
                      <div className="space-y-3">
                        {detail.assignments.map((a) => {
                          const qr = mintedQrByAssignment[a.id];
                          return (
                            <div key={a.id} className="p-3 border border-[#E2E8F0] rounded-md bg-[#F8FAFC] space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <div className="text-xs font-semibold text-[#0F172A]">
                                    #{a.seatNo} {a.workerName} <span className="font-mono font-normal text-[#475569]">({a.workerSub})</span>
                                  </div>
                                  <div className="text-[11px] font-mono text-[#64748B]">
                                    Status: {a.status} · In: {a.checkedInAt ? new Date(a.checkedInAt).toLocaleTimeString() : '—'} · Out: {a.checkedOutAt ? new Date(a.checkedOutAt).toLocaleTimeString() : '—'}
                                  </div>
                                </div>
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {(user.role === 'WORKER' || user.role === 'AGENCY' || user.role === 'ADMIN') && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleAssignmentDecision(a.id, 'ACCEPTED')}
                                      className="min-h-9 px-2.5 py-1 text-xs font-medium bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] rounded hover:bg-[#DCFCE7]"
                                    >
                                      Accept
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleAssignmentDecision(a.id, 'DECLINED')}
                                      className="min-h-9 px-2.5 py-1 text-xs font-medium bg-white border border-[#CBD5E1] text-[#334155] rounded hover:bg-[#F1F5F9]"
                                    >
                                      Decline
                                    </button>
                                  </>
                                )}
                                {(user.role === 'BUYER' || user.role === 'AGENCY' || user.role === 'ADMIN') && (
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => void handleMintGateToken(a.id)}
                                    className="inline-flex items-center gap-1 min-h-9 px-2.5 py-1 text-xs font-medium bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] rounded hover:bg-[#DBEAFE]"
                                  >
                                    <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Mint Gate QR</span>
                                  </button>
                                )}
                                {qr && (user.role === 'AGENCY' || user.role === 'WORKER' || user.role === 'ADMIN') && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleClockWithQr(a.id, 'CHECK_IN')}
                                      className="min-h-9 px-2.5 py-1 text-xs font-medium text-white bg-[#0F172A] rounded hover:bg-[#1E293B]"
                                    >
                                      Clock In (Use QR)
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() => void handleClockWithQr(a.id, 'CHECK_OUT')}
                                      className="min-h-9 px-2.5 py-1 text-xs font-medium bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] rounded hover:bg-[#FEF3C7]"
                                    >
                                      Test Clock Out / Replay
                                    </button>
                                  </>
                                )}
                              </div>
                              {qr && (
                                <div className="text-[10px] font-mono text-[#475569] break-all bg-white border border-[#E2E8F0] rounded p-2">
                                  Active QR jti: {qr.jti} (single-use — clicking twice returns 409 QR_ALREADY_USED)
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Reconciliation Reports */}
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-[#0F172A] flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
                      <span>Reconciliation Reports</span>
                    </h3>

                    {(user.role === 'AGENCY' || user.role === 'ADMIN') && (
                      <form onSubmit={handleSubmitReport} className="space-y-2 pb-3 border-b border-[#F1F5F9]">
                        <input
                          type="text"
                          required
                          value={reportSummary}
                          onChange={(e) => setReportSummary(e.target.value)}
                          placeholder="Report summary"
                          className="w-full min-h-9 px-2.5 text-xs border border-[#CBD5E1] rounded-md"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="number"
                            required
                            min={0}
                            max={detail.booking.headcount}
                            value={reportHeadcount}
                            onChange={(e) => setReportHeadcount(Number(e.target.value))}
                            placeholder="Verified headcount"
                            className="min-h-9 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md"
                          />
                          <input
                            type="number"
                            min={0}
                            value={reportAmountRupees}
                            onChange={(e) => setReportAmountRupees(e.target.value)}
                            placeholder="Gross INR (optional)"
                            className="min-h-9 px-2.5 text-xs font-mono border border-[#CBD5E1] rounded-md"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={actionBusy}
                          className="min-h-9 px-3 py-1.5 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B]"
                        >
                          Submit Report
                        </button>
                      </form>
                    )}

                    {detail.reports.length === 0 ? (
                      <p className="text-xs text-[#64748B]">No reconciliation reports submitted yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {detail.reports.map((r) => (
                          <div key={r.id} className="p-3 border border-[#E2E8F0] rounded-md space-y-1.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A]">{r.summary}</span>
                              <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[#F1F5F9] border border-[#CBD5E1] rounded">
                                {r.status}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-[#475569]">
                              Verified: {r.headcountVerified} staff
                              {r.grossAmountPaise !== null ? ` · ₹${(r.grossAmountPaise / 100).toLocaleString('en-IN')}` : ''}
                            </div>
                            {r.reviewerNote && <div className="text-[11px] text-[#475569]">Note: {r.reviewerNote}</div>}
                            {(user.role === 'BUYER' || user.role === 'ADMIN') && (
                              <div className="flex gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleReviewReport(r.id, 'APPROVED')}
                                  className="min-h-9 px-2.5 py-1 text-xs font-medium bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] rounded"
                                >
                                  Approve (Closes Booking)
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleReviewReport(r.id, 'REVISION_REQUESTED')}
                                  className="min-h-9 px-2.5 py-1 text-xs font-medium bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded"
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

                  {/* Disputes */}
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-[#0F172A]">Disputes</h3>
                    <form onSubmit={handleOpenDispute} className="space-y-2 pb-3 border-b border-[#F1F5F9]">
                      <input
                        type="text"
                        required
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        placeholder="Dispute reason"
                        className="w-full min-h-9 px-2.5 text-xs border border-[#CBD5E1] rounded-md"
                      />
                      <input
                        type="text"
                        required
                        value={disputeEvidence}
                        onChange={(e) => setDisputeEvidence(e.target.value)}
                        placeholder="Evidence note"
                        className="w-full min-h-9 px-2.5 text-xs border border-[#CBD5E1] rounded-md"
                      />
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="min-h-9 px-3 py-1.5 text-xs font-medium bg-white border border-[#CBD5E1] text-[#0F172A] rounded-md hover:bg-[#F8FAFC]"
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
                              <span className="font-semibold text-[#0F172A]">{d.reason}</span>
                              <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[#F1F5F9] border border-[#CBD5E1] rounded">
                                {d.status}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#475569]">
                              {d.evidenceNote} (opened by {d.openedByRole})
                            </p>
                            {d.resolutionNote && (
                              <p className="text-[11px] font-medium text-[#15803D]">Resolution: {d.resolutionNote}</p>
                            )}
                            {user.role === 'ADMIN' && d.status !== 'RESOLVED' && d.status !== 'REJECTED' && (
                              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                                <input
                                  type="text"
                                  value={resolutionNotes[d.id] ?? ''}
                                  onChange={(e) =>
                                    setResolutionNotes((prev) => ({ ...prev, [d.id]: e.target.value }))
                                  }
                                  placeholder="Resolution note (required)"
                                  className="min-h-9 px-2.5 text-xs border border-[#CBD5E1] rounded flex-1"
                                />
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleResolveDispute(d.id, 'RESOLVED')}
                                  className="min-h-9 px-2.5 py-1 text-xs font-medium text-white bg-[#15803D] rounded"
                                >
                                  Resolve
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleResolveDispute(d.id, 'REJECTED')}
                                  className="min-h-9 px-2.5 py-1 text-xs font-medium bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded"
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

      {/* Privacy, Grievance & Statutory Compliance Footer Note */}
      <footer className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-4 py-3 text-[11px] text-[#475569] space-y-1">
        <p>
          <strong className="text-[#0F172A]">Privacy &amp; Grievance (DPDP Act 2023):</strong> Synthetic pilot data only; session Bearer tokens are kept strictly in memory and cleared on logout. Grievance Officer contact: pending pilot entity incorporation.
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
