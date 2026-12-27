/**
 * AtithiOps V14.69 — Wave R Shell & Auth Operations Panel
 * Covers all 8 canonical W0 operational screens (`X-01`, `X-02`, `X-03`, `X-04`, `A1`, `A2`, `A3`, `A4`).
 *
 * Security & Accessibility Invariants:
 *   - ZERO auth tokens, passwords, or raw OTP values ever persisted in browser storage.
 *   - Live IndexedDB `CLOCK_QR` queue readout on `X-04` via `defaultOfflineActionQueue`.
 *   - Honest sandbox OTP notice on `A1`, live cooldown timer on `A2`.
 *   - WCAG 2.1 AA: 44px touch targets (`min-h-11`), keyboard tab navigation, `role="status"` feedback.
 *   - Strictly `previewData: null` on authenticated `usePilotOpsResource` hooks.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  UserCog,
  WifiOff,
} from 'lucide-react';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import { defaultOfflineActionQueue } from '../domain/offlineActionQueue';
import {
  SHELL_AUTH_LIVE_BADGE,
  SHELL_AUTH_OFFLINE_BADGE,
  clientErrorListSchema,
  fetchClientErrors,
  fetchHealthGate,
  fetchOfflineQueueStatus,
  fetchRoleContexts,
  fetchSessionStatus,
  fetchShellContext,
  requestOtpChallenge,
  roleContextListSchema,
  sendReauthPing,
  sessionStatusSchema,
  shellContextSchema,
  submitClientError,
  switchRoleContext,
  verifyOtpChallenge,
  type ClientErrorList,
  type ContextRoleCode,
  type HealthGatePayload,
  type OfflineQueueStatus,
  type OtpChannel,
  type RoleContextList,
  type SessionStatusPayload,
  type ShellContext,
} from '../domain/waveRClient';

export type ShellAuthScreenId = 'X-01' | 'X-02' | 'X-03' | 'X-04' | 'A1' | 'A2' | 'A3' | 'A4';

export interface ShellAuthOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialScreen?: ShellAuthScreenId;
}

const SCREEN_TABS: Array<{ id: ShellAuthScreenId; label: string }> = [
  { id: 'X-01', label: 'X-01 Shell' },
  { id: 'X-02', label: 'X-02 Errors' },
  { id: 'X-03', label: 'X-03 Health' },
  { id: 'X-04', label: 'X-04 Offline' },
  { id: 'A1', label: 'A1 OTP Req' },
  { id: 'A2', label: 'A2 OTP Verify' },
  { id: 'A3', label: 'A3 Contexts' },
  { id: 'A4', label: 'A4 Re-Auth' },
];

export default function ShellAuthOpsPanel({
  authToken,
  authUser,
  initialScreen = 'X-01',
}: ShellAuthOpsPanelProps) {
  const [activeTab, setActiveTab] = useState<ShellAuthScreenId>(initialScreen);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tabRefs = useRef<Partial<Record<ShellAuthScreenId, HTMLButtonElement | null>>>({});

  const selectTabWithFocus = (nextId: ShellAuthScreenId) => {
    setActiveTab(nextId);
    setStatusMsg(null);
    setErrorMsg(null);
    tabRefs.current[nextId]?.focus();
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % SCREEN_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + SCREEN_TABS.length) % SCREEN_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = SCREEN_TABS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      selectTabWithFocus(SCREEN_TABS[nextIdx].id);
    }
  };

  // Sync external initialScreen selection cleanly
  useEffect(() => {
    setActiveTab(initialScreen);
    setStatusMsg(null);
    setErrorMsg(null);
  }, [initialScreen]);

  const isAdmin = authUser?.role === 'ADMIN';

  // X-01: Shell Context
  const shellRes = usePilotOpsResource<ShellContext>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'X-01'),
    resourceKey: 'wr-shell-ctx',
    loader: (t) => fetchShellContext(t),
    schema: shellContextSchema,
    previewData: null,
  });

  // X-02: Client Errors (ADMIN list + auth report form)
  const [errRouteKey, setErrRouteKey] = useState('/workbench');
  const [errCode, setErrCode] = useState('UI_BOUNDARY');
  const [errMessage, setErrMessage] = useState('');
  const errorsRes = usePilotOpsResource<ClientErrorList>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'X-02'),
    resourceKey: 'wr-client-errors',
    loader: (t) => fetchClientErrors(t, { limit: 20 }),
    schema: clientErrorListSchema,
    previewData: null,
  });

  // X-03: Public Health Gate
  const [healthState, setHealthState] = useState<{
    loading: boolean;
    ok: boolean;
    status: number;
    code: string;
    error: string | null;
    data: HealthGatePayload | null;
  }>({ loading: false, ok: false, status: 0, code: 'IDLE', error: null, data: null });

  const loadHealth = async () => {
    setHealthState((prev) => ({ ...prev, loading: true, error: null }));
    const res = await fetchHealthGate(authToken);
    if (res.ok) {
      setHealthState({
        loading: false,
        ok: true,
        status: res.status,
        code: 'READY',
        error: null,
        data: res.data,
      });
    } else {
      setHealthState({
        loading: false,
        ok: false,
        status: res.status,
        code: res.code,
        error: res.error,
        data: res.data,
      });
    }
  };

  useEffect(() => {
    if (activeTab === 'X-03') {
      void loadHealth();
    }
  }, [activeTab, authToken]);

  // X-04: Public Offline Policy + Live IndexedDB CLOCK_QR readout
  const [queuePolicy, setQueuePolicy] = useState<OfflineQueueStatus | null>(null);
  const [queuePolicyErr, setQueuePolicyErr] = useState<string | null>(null);
  const [localQueueInfo, setLocalQueueInfo] = useState<{
    available: boolean;
    pendingCount: number;
    expiredCount: number;
  }>({ available: false, pendingCount: 0, expiredCount: 0 });

  const loadOfflineQueue = async () => {
    setQueuePolicyErr(null);
    const res = await fetchOfflineQueueStatus(authToken);
    if (res.ok) {
      setQueuePolicy(res.data);
    } else {
      setQueuePolicy(null);
      setQueuePolicyErr(res.error);
    }
    if (typeof indexedDB === 'undefined') {
      setLocalQueueInfo({ available: false, pendingCount: 0, expiredCount: 0 });
      return;
    }
    try {
      if (authUser?.sub && authUser.tenantId) {
        const [pending, expired] = await Promise.all([
          defaultOfflineActionQueue.listPendingForOwner({
            userId: authUser.sub,
            tenantId: authUser.tenantId,
          }),
          defaultOfflineActionQueue.listExpiredForOwner({
            userId: authUser.sub,
            tenantId: authUser.tenantId,
          }),
        ]);
        setLocalQueueInfo({
          available: true,
          pendingCount: pending.length,
          expiredCount: expired.length,
        });
      } else {
        setLocalQueueInfo({
          available: true,
          pendingCount: 0,
          expiredCount: 0,
        });
      }
    } catch {
      setLocalQueueInfo({ available: false, pendingCount: 0, expiredCount: 0 });
    }
  };

  useEffect(() => {
    if (activeTab === 'X-04') {
      void loadOfflineQueue();
    }
  }, [activeTab, authToken, authUser?.sub, authUser?.tenantId]);

  // A1 & A2: Masked OTP request + verify with live cooldown countdown
  const [otpChannel, setOtpChannel] = useState<OtpChannel>('PHONE');
  const [otpDestination, setOtpDestination] = useState('');
  const [otpTenantId, setOtpTenantId] = useState(authUser?.tenantId ?? '');
  const [challengeId, setChallengeId] = useState('');
  const [maskedDest, setMaskedDest] = useState<string | null>(null);
  const [cooldownUntilMs, setCooldownUntilMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [otpInput, setOtpInput] = useState('');

  useEffect(() => {
    if (authUser?.tenantId && !otpTenantId) {
      setOtpTenantId(authUser.tenantId);
    }
  }, [authUser?.tenantId, otpTenantId]);

  useEffect(() => {
    if (!cooldownUntilMs || cooldownUntilMs <= Date.now()) return;
    const timer = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= cooldownUntilMs) {
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntilMs]);

  const cooldownRemainingSec = useMemo(() => {
    if (!cooldownUntilMs) return 0;
    return Math.max(0, Math.ceil((cooldownUntilMs - nowMs) / 1000));
  }, [cooldownUntilMs, nowMs]);

  // A3: Role & Tenant Context Switcher
  const contextsRes = usePilotOpsResource<RoleContextList>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'A3'),
    resourceKey: 'wr-contexts',
    loader: (t) => fetchRoleContexts(t),
    schema: roleContextListSchema,
    previewData: null,
  });

  // A4: Session Status & In-Memory Draft-Safe Re-Auth Banner
  const [draftNote, setDraftNote] = useState('');
  const sessionRes = usePilotOpsResource<SessionStatusPayload>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'A4'),
    resourceKey: 'wr-session-status',
    loader: (t) => fetchSessionStatus(t),
    schema: sessionStatusSchema,
    previewData: null,
  });

  const handleSubmitError = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    const res = await submitClientError(authToken, {
      routeKey: errRouteKey.trim(),
      errorCode: errCode.trim(),
      message: errMessage.trim(),
      userAgentFamily: 'browser',
    });
    setBusy(false);
    if (res.ok) {
      setStatusMsg(`Recorded safe reference ${res.data.errorRef} (personal details redacted).`);
      setErrMessage('');
      if (isAdmin) errorsRes.reload();
    } else {
      setErrorMsg(res.error);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    const res = await requestOtpChallenge(
      {
        channel: otpChannel,
        destination: otpDestination.trim(),
        tenantId: authUser?.tenantId ? undefined : otpTenantId.trim() || undefined,
      },
      authToken
    );
    setBusy(false);
    if (res.ok) {
      setChallengeId(res.data.challengeId);
      setMaskedDest(res.data.maskedDestination);
      setCooldownUntilMs(Date.parse(res.data.cooldownUntil));
      setNowMs(Date.now());
      setStatusMsg(
        `Sandbox challenge created for ${res.data.maskedDestination}. No external SMS or email was sent.`
      );
      setOtpDestination('');
    } else {
      setErrorMsg(res.error);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    const res = await verifyOtpChallenge(
      {
        challengeId: challengeId.trim(),
        otp: otpInput.trim(),
        tenantId: authUser?.tenantId ? undefined : otpTenantId.trim() || undefined,
      },
      authToken
    );
    setBusy(false);
    if (res.ok) {
      setStatusMsg(`Verified challenge ${res.data.challengeId} for ${res.data.maskedDestination}.`);
      setOtpInput('');
    } else {
      setErrorMsg(res.error);
    }
  };

  const handleSwitchContext = async (tenantId: string, roleCode: ContextRoleCode) => {
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    const res = await switchRoleContext(authToken, { tenantId, roleCode });
    setBusy(false);
    if (res.ok) {
      setStatusMsg(
        `Context confirmed: ${res.data.displayLabel} (${res.data.roleCode}). Tokens stay strictly in memory.`
      );
    } else {
      setErrorMsg(res.error);
    }
  };

  const handleReauthPing = async () => {
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    const res = await sendReauthPing(authToken);
    setBusy(false);
    if (res.ok) {
      setStatusMsg(
        `Session checked (${res.data.secondsRemaining}s left). Unsaved draft kept in memory only.`
      );
      sessionRes.reload();
    } else {
      setErrorMsg(res.error);
    }
  };

  const liveBadge = authToken ? SHELL_AUTH_LIVE_BADGE : SHELL_AUTH_OFFLINE_BADGE;

  return (
    <section
      data-testid="shell-auth-ops-panel"
      aria-label="Shell and Auth Operations"
      className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
          <h3 className="text-base font-semibold text-[#0F172A]">
            Shell &amp; Auth Operations ({activeTab})
          </h3>
        </div>
        <span
          className={`text-[11px] font-mono px-2.5 py-1 rounded border w-fit ${
            authToken
              ? 'bg-[#EFF6FF] text-[#1E3A8A] border-[#93C5FD]'
              : 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]'
          }`}
        >
          {liveBadge}
        </span>
      </div>

      {/* Keyboard-accessible tab strip */}
      <div
        role="tablist"
        aria-label="Shell and Auth screens"
        className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-3"
      >
        {SCREEN_TABS.map((t, idx) => {
          const selected = activeTab === t.id;
          return (
            <button
              key={t.id}
              id={`wr-tab-${t.id}`}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`wr-panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              onClick={() => {
                setActiveTab(t.id);
                setStatusMsg(null);
                setErrorMsg(null);
              }}
              className={`min-h-11 px-3 py-1.5 text-xs font-medium rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                selected
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:bg-[#F1F5F9]'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div
          role="status"
          className="flex items-center gap-2 px-3 py-2.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-md text-xs text-[#065F46]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 px-3 py-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-md text-xs text-[#991B1B]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div
        id={`wr-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`wr-tab-${activeTab}`}
        className="space-y-3"
      >
      {/* X-01: Shell Context */}
      {activeTab === 'X-01' && (
        <div className="space-y-3">
          {!authToken ? (
            <p className="text-xs text-[#475569]">Sign in to load your live workspace context.</p>
          ) : shellRes.status === 'loading' ? (
            <p className="text-xs text-[#475569]">Loading workspace context…</p>
          ) : shellRes.data ? (
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Display Label</dt>
                <dd className="font-semibold text-[#0F172A] mt-0.5">{shellRes.data.displayLabel}</dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Active Role</dt>
                <dd className="font-mono text-[#0F172A] mt-0.5">{shellRes.data.role}</dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Unread Notifications</dt>
                <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5">
                  {shellRes.data.unreadNotificationCount}
                </dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Maintenance Mode</dt>
                <dd className="font-mono text-[#0F172A] mt-0.5">
                  {shellRes.data.maintenanceMode ? 'ACTIVE' : 'OFF'}
                </dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md sm:col-span-2">
                <dt className="text-[#475569]">Server Time (IST)</dt>
                <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5">
                  {shellRes.data.serverTimeIst}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-[#991B1B]">{shellRes.error ?? 'Unable to load shell context.'}</p>
          )}
          {authToken && (
            <button
              type="button"
              onClick={() => shellRes.reload()}
              className="min-h-11 px-4 py-2 inline-flex items-center gap-2 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh Context
            </button>
          )}
        </div>
      )}

      {/* X-02: Global Error Boundary & Scrubbed Report */}
      {activeTab === 'X-02' && (
        <div className="space-y-4">
          <form onSubmit={handleSubmitError} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="wr-err-route" className="block text-xs font-medium text-[#334155]">
                  Route Key
                </label>
                <input
                  id="wr-err-route"
                  value={errRouteKey}
                  onChange={(e) => setErrRouteKey(e.target.value)}
                  required
                  className="w-full min-h-11 px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wr-err-code" className="block text-xs font-medium text-[#334155]">
                  Error Code
                </label>
                <input
                  id="wr-err-code"
                  value={errCode}
                  onChange={(e) => setErrCode(e.target.value)}
                  required
                  className="w-full min-h-11 px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="wr-err-msg" className="block text-xs font-medium text-[#334155]">
                Diagnostic Message (auto-scrubbed on server)
              </label>
              <textarea
                id="wr-err-msg"
                rows={2}
                value={errMessage}
                onChange={(e) => setErrMessage(e.target.value)}
                required
                placeholder="Describe the error — tokens, phones, emails, PAN, and Aadhaar are automatically removed."
                className="w-full px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={!authToken || busy}
              className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
            >
              Report Scrubbed Error
            </button>
          </form>

          {isAdmin && authToken && (
            <div className="space-y-2 pt-3 border-t border-[#E2E8F0]">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-[#0F172A]">
                  Recent Scrubbed Error Reports (ADMIN only)
                </h4>
                <button
                  type="button"
                  onClick={() => errorsRes.reload()}
                  className="min-h-11 px-3 py-1 text-xs border border-[#CBD5E1] rounded-md"
                >
                  Reload
                </button>
              </div>
              {errorsRes.data && errorsRes.data.items.length > 0 ? (
                <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md">
                  {errorsRes.data.items.map((item) => (
                    <li key={item.id} className="p-3 text-xs space-y-1">
                      <div className="flex justify-between gap-2 font-mono text-[#0F172A]">
                        <span>{item.errorRef}</span>
                        <span className="text-[#475569]">{item.errorCode}</span>
                      </div>
                      <p className="text-[#334155]">{item.scrubbedMessage}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[#475569]">No error reports recorded yet.</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* X-03: Health & Maintenance 503 Gate */}
      {activeTab === 'X-03' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs text-[#334155]">
            <Activity className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <span>
              Public readiness check (zero secrets exposed). Status:{' '}
              <strong className="font-mono">{healthState.code}</strong>
            </span>
          </div>
          {healthState.data && (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Database Ping</dt>
                <dd className="font-mono text-[#0F172A] mt-0.5">
                  {healthState.data.dbOk ? 'OK' : 'UNAVAILABLE'}
                </dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Maintenance</dt>
                <dd className="font-mono text-[#0F172A] mt-0.5">
                  {healthState.data.maintenanceMode ? 'ON' : 'OFF'}
                </dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Schema Ready</dt>
                <dd className="font-mono text-[#0F172A] mt-0.5">
                  {healthState.data.schemaReady ? 'YES' : 'NO'}
                </dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Checked (IST)</dt>
                <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5 truncate">
                  {healthState.data.checkedAtIst}
                </dd>
              </div>
            </dl>
          )}
          {healthState.error && (
            <p className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] p-3 rounded-md">
              {healthState.error}
            </p>
          )}
          <button
            type="button"
            disabled={healthState.loading}
            onClick={() => void loadHealth()}
            className="min-h-11 px-4 py-2 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
          >
            Re-check Health Gate
          </button>
        </div>
      )}

      {/* X-04: Offline Queue Status */}
      {activeTab === 'X-04' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs text-[#334155]">
            <WifiOff className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            <span>
              Offline storage is strictly limited to gate check-in scans (<strong>CLOCK_QR</strong>).
              Auth tokens are never stored offline.
            </span>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
              <dt className="text-[#475569]">Allowed Action Types</dt>
              <dd className="font-mono text-[#0F172A] mt-0.5">
                {queuePolicy ? queuePolicy.allowlist.join(', ') : 'CLOCK_QR'}
              </dd>
            </div>
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
              <dt className="text-[#475569]">Pending / Expired (IndexedDB)</dt>
              <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5">
                {localQueueInfo.available
                  ? `${localQueueInfo.pendingCount} pending · ${localQueueInfo.expiredCount} expired`
                  : 'IndexedDB unavailable'}
              </dd>
            </div>
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
              <dt className="text-[#475569]">Sync Window / Max Retries</dt>
              <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5">
                {queuePolicy
                  ? `${queuePolicy.syncWindowSec}s · ${queuePolicy.maxRetryAttempts} retries`
                  : '—'}
              </dd>
            </div>
          </dl>
          {queuePolicyErr && <p className="text-xs text-[#991B1B]">{queuePolicyErr}</p>}
          <button
            type="button"
            onClick={() => void loadOfflineQueue()}
            className="min-h-11 px-4 py-2 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
          >
            Refresh Queue Status
          </button>
        </div>
      )}

      {/* A1: Masked OTP Request (honest sandbox notice) */}
      {activeTab === 'A1' && (
        <form onSubmit={handleRequestOtp} className="space-y-3">
          <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#78350F]">
            <strong>Sandbox OTP Mode:</strong> Only a hashed code and last-4 masked destination are
            stored. No live SMS or email is dispatched, and the one-time code is never returned to
            the browser.
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="wr-otp-channel" className="block text-xs font-medium text-[#334155]">
                Channel
              </label>
              <select
                id="wr-otp-channel"
                value={otpChannel}
                onChange={(e) => setOtpChannel(e.target.value as OtpChannel)}
                className="w-full min-h-11 px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
              >
                <option value="PHONE">PHONE</option>
                <option value="EMAIL">EMAIL</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="wr-otp-dest" className="block text-xs font-medium text-[#334155]">
                {otpChannel === 'PHONE' ? 'Mobile Number (masked server-side)' : 'Email (masked server-side)'}
              </label>
              <input
                id="wr-otp-dest"
                type={otpChannel === 'EMAIL' ? 'email' : 'tel'}
                value={otpDestination}
                onChange={(e) => setOtpDestination(e.target.value)}
                required
                placeholder={otpChannel === 'PHONE' ? '+91 98765 43210' : 'name@example.com'}
                className="w-full min-h-11 px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
              />
            </div>
          </div>
          {!authUser?.tenantId && (
            <div className="space-y-1">
              <label htmlFor="wr-otp-tenant" className="block text-xs font-medium text-[#334155]">
                Tenant UUID
              </label>
              <input
                id="wr-otp-tenant"
                value={otpTenantId}
                onChange={(e) => setOtpTenantId(e.target.value)}
                required
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="w-full min-h-11 px-3 py-2 text-xs font-mono border border-[#CBD5E1] rounded-md"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={busy || cooldownRemainingSec > 0}
            className="min-h-11 px-4 py-2 inline-flex items-center gap-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            {cooldownRemainingSec > 0
              ? `Resend available in ${cooldownRemainingSec}s`
              : 'Request Sandbox OTP'}
          </button>
        </form>
      )}

      {/* A2: OTP Verification & Cooldown Timer */}
      {activeTab === 'A2' && (
        <form onSubmit={handleVerifyOtp} className="space-y-3">
          {maskedDest && (
            <p className="text-xs text-[#475569]">
              Active challenge for <span className="font-mono text-[#0F172A]">{maskedDest}</span>
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="wr-challenge-id" className="block text-xs font-medium text-[#334155]">
                Challenge ID
              </label>
              <input
                id="wr-challenge-id"
                value={challengeId}
                onChange={(e) => setChallengeId(e.target.value)}
                required
                className="w-full min-h-11 px-3 py-2 text-xs font-mono border border-[#CBD5E1] rounded-md"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="wr-otp-code" className="block text-xs font-medium text-[#334155]">
                6-Digit One-Time Code
              </label>
              <input
                id="wr-otp-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                className="w-full min-h-11 px-3 py-2 text-xs font-mono tracking-widest border border-[#CBD5E1] rounded-md"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={busy}
              className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
            >
              Verify Code
            </button>
            <span className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-[#475569]">
              <Clock className="h-4 w-4" aria-hidden="true" />
              {cooldownRemainingSec > 0
                ? `Cooldown: ${cooldownRemainingSec}s`
                : 'Ready for resend'}
            </span>
          </div>
        </form>
      )}

      {/* A3: Role & Tenant Context Switcher */}
      {activeTab === 'A3' && (
        <div className="space-y-3">
          {!authToken ? (
            <p className="text-xs text-[#475569]">Sign in to view your assigned role contexts.</p>
          ) : contextsRes.data && contextsRes.data.items.length > 0 ? (
            <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md">
              {contextsRes.data.items.map((ctxItem) => (
                <li
                  key={ctxItem.id}
                  className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <UserCog className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                    <div>
                      <div className="font-semibold text-[#0F172A]">{ctxItem.displayLabel}</div>
                      <div className="font-mono text-[11px] text-[#475569]">
                        {ctxItem.roleCode} · {ctxItem.tenantId.slice(0, 8)}…
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSwitchContext(ctxItem.tenantId, ctxItem.roleCode)}
                    className="min-h-11 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
                  >
                    Switch Context
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[#475569]">
              {contextsRes.error ?? 'No additional active role contexts assigned to your account.'}
            </p>
          )}
        </div>
      )}

      {/* A4: Session Expiry & Draft-Safe Re-Auth Banner */}
      {activeTab === 'A4' && (
        <div className="space-y-3">
          <div className="p-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md text-xs text-[#1E3A8A]">
            <strong>Draft-Safe In-Memory Mode:</strong> Session tokens stay exclusively in memory
            and are never written to browser storage.
          </div>
          {sessionRes.data && (
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Active Role</dt>
                <dd className="font-mono text-[#0F172A] mt-0.5">{sessionRes.data.roleCode}</dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Countdown</dt>
                <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5">
                  {sessionRes.data.secondsRemaining}s remaining
                </dd>
              </div>
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md">
                <dt className="text-[#475569]">Expires (UTC)</dt>
                <dd className="font-mono tabular-nums text-[#0F172A] mt-0.5 truncate">
                  {sessionRes.data.expiresAt}
                </dd>
              </div>
            </dl>
          )}
          <div className="space-y-1">
            <label htmlFor="wr-draft-note" className="block text-xs font-medium text-[#334155]">
              In-Memory Draft Check (cleared on refresh/sign-out)
            </label>
            <input
              id="wr-draft-note"
              value={draftNote}
              onChange={(e) => setDraftNote(e.target.value)}
              placeholder="Type a non-sensitive note to test draft preservation during re-auth ping…"
              className="w-full min-h-11 px-3 py-2 text-xs border border-[#CBD5E1] rounded-md"
            />
          </div>
          <button
            type="button"
            disabled={!authToken || busy}
            onClick={() => void handleReauthPing()}
            className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
          >
            Ping Session (Keep Draft Safe)
          </button>
        </div>
      )}
      </div>
    </section>
  );
}
