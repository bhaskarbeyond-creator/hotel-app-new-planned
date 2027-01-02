/**
 * AtithiOps V14.84 — Wave V4-08A.2 Active Sessions List & Selective Revoke Panel
 *
 * Security & UI Invariants:
 *   - Light-mode enterprise UI ONLY using `--ao-*` CSS tokens (zero raw hexes, zero legacy white utility classes, zero `dark:`).
 *   - ZERO raw session tokens or full SHA-256 digests ever received or rendered (`sess_xxxxxxxx` masked handle only).
 *   - Uses `credentials: 'include'` + `buildCookieRequestHeaders` (sends `X-CSRF-Token` on revoke mutations).
 *   - Honest unavailable / error / loading / empty states (zero synthetic placeholder session rows).
 *   - WCAG 2.1 AA: `min-h-11` (44px) interactive touch targets, inline confirmations (NO `window.confirm`), `role="status"` / `role="alert"`.
 */
import { useFeatureText } from '../i18n/useFeatureText';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Laptop,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  validateActiveSessionsResponse,
  validateRevokeOtherSessionsResponse,
  validateRevokeSessionResponse,
  type ClientActiveSessionItem,
  type ClientActiveSessionScope,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

export interface ActiveSessionsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  allowTenantScope?: boolean;
  compact?: boolean;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

const ROLE_TONE: Record<ClientSessionUser['role'], StatusPillTone> = {
  ADMIN: 'warn',
  BUYER: 'petrol',
  AGENCY: 'neutral',
  WORKER: 'success',
};

function formatSessionTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unavailable';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function formatRemainingWindow(iso: string): string {
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms)) return 'Unavailable';
  if (ms <= 0) return 'Expiring';
  const totalMin = Math.ceil(ms / 60_000);
  if (totalMin < 60) return `${totalMin}m left`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs}h ${mins}m left` : `${hrs}h left`;
}

export default function ActiveSessionsPanel({
  authToken,
  authUser,
  allowTenantScope = false,
  compact = false,
  onCurrentSessionRevoked,
}: ActiveSessionsPanelProps) {
  const ft = useFeatureText();
  const isAdminWithTenantView = Boolean(authUser?.role === 'ADMIN' && allowTenantScope);
  const [scope, setScope] = useState<ClientActiveSessionScope>(() =>
    isAdminWithTenantView ? 'tenant' : 'self'
  );
  const effectiveScope: ClientActiveSessionScope = isAdminWithTenantView ? scope : 'self';

  const [sessions, setSessions] = useState<ClientActiveSessionItem[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [unavailableError, setUnavailableError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [confirmRevokeRef, setConfirmRevokeRef] = useState<string | null>(null);
  const [confirmRevokeOthers, setConfirmRevokeOthers] = useState<boolean>(false);
  const [busyRef, setBusyRef] = useState<string | null>(null);
  const [busyOthers, setBusyOthers] = useState<boolean>(false);
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isAdminWithTenantView && scope !== 'self') {
      setScope('self');
    }
  }, [isAdminWithTenantView, scope]);

  const loadSessions = useCallback(
    async (targetScope: ClientActiveSessionScope) => {
      if (!authToken || !authUser) {
        setSessions([]);
        return;
      }
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      setLoading(true);
      setUnavailableError(null);
      try {
        const query = targetScope === 'tenant' ? '?scope=tenant' : '?scope=self';
        const res = await fetch(`/api/v1/auth/sessions${query}`, {
          method: 'GET',
          credentials: 'include',
          headers: buildCookieRequestHeaders({ method: 'GET' }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        let payload: unknown = null;
        try {
          payload = await res.json();
        } catch {
          payload = null;
        }
        if (!res.ok) {
          const errObj = (payload && typeof payload === 'object' ? payload : {}) as Record<
            string,
            unknown
          >;
          const code =
            typeof errObj.error === 'string' && errObj.error.trim()
              ? errObj.error.trim()
              : `HTTP_${res.status}`;
          if (shouldClearSessionForAuthError(res.status, code)) {
            onCurrentSessionRevoked?.({
              status: res.status,
              code,
              message: formatReauthBannerMessage(code),
            });
            return;
          }
          setSessions([]);
          setUnavailableError(`Data unavailable (${code}).`);
          return;
        }
        const validated = validateActiveSessionsResponse(payload);
        if (!validated.ok) {
          setSessions([]);
          setUnavailableError(`Data unavailable (${validated.reason}).`);
          return;
        }
        setSessions(validated.value.sessions);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setSessions([]);
        setUnavailableError('Data unavailable — unable to reach session service.');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [authToken, authUser, onCurrentSessionRevoked]
  );

  useEffect(() => {
    void loadSessions(effectiveScope);
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [effectiveScope, loadSessions]);

  const ownOtherSessionsCount = useMemo(() => {
    if (!authUser) return 0;
    return sessions.filter((s) => !s.isCurrent && s.userId === authUser.sub).length;
  }, [sessions, authUser]);

  const handleConfirmRevokeSingle = async (sessionRef: string) => {
    if (!authToken || !authUser) return;
    setBusyRef(sessionRef);
    setUnavailableError(null);
    setStatusNotice(null);
    try {
      const res = await fetch(`/api/v1/auth/sessions/${encodeURIComponent(sessionRef)}/revoke`, {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST' }),
      });
      let payload: unknown = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }
      if (!res.ok) {
        const errObj = (payload && typeof payload === 'object' ? payload : {}) as Record<
          string,
          unknown
        >;
        const code =
          typeof errObj.error === 'string' && errObj.error.trim()
            ? errObj.error.trim()
            : `HTTP_${res.status}`;
        if (shouldClearSessionForAuthError(res.status, code)) {
          onCurrentSessionRevoked?.({
            status: res.status,
            code,
            message: formatReauthBannerMessage(code),
          });
          return;
        }
        setUnavailableError(`Unable to revoke ${sessionRef} (${code}).`);
        return;
      }
      const validated = validateRevokeSessionResponse(payload);
      if (!validated.ok) {
        setUnavailableError(`Unexpected revoke response (${validated.reason}).`);
        return;
      }
      setConfirmRevokeRef(null);
      if (validated.value.currentSessionRevoked) {
        onCurrentSessionRevoked?.({
          status: 401,
          code: 'TOKEN_REVOKED',
          message: 'Current browser session was revoked. Sign in again to continue.',
        });
        return;
      }
      setSessions((prev) => prev.filter((item) => item.sessionRef !== sessionRef));
      setStatusNotice(`Session ${sessionRef} revoked.`);
    } catch {
      setUnavailableError(`Unable to revoke ${sessionRef} — network error.`);
    } finally {
      setBusyRef(null);
    }
  };

  const handleConfirmRevokeOthers = async () => {
    if (!authToken || !authUser) return;
    setBusyOthers(true);
    setUnavailableError(null);
    setStatusNotice(null);
    try {
      const res = await fetch('/api/v1/auth/sessions/revoke-others', {
        method: 'POST',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'POST' }),
      });
      let payload: unknown = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }
      if (!res.ok) {
        const errObj = (payload && typeof payload === 'object' ? payload : {}) as Record<
          string,
          unknown
        >;
        const code =
          typeof errObj.error === 'string' && errObj.error.trim()
            ? errObj.error.trim()
            : `HTTP_${res.status}`;
        if (shouldClearSessionForAuthError(res.status, code)) {
          onCurrentSessionRevoked?.({
            status: res.status,
            code,
            message: formatReauthBannerMessage(code),
          });
          return;
        }
        setUnavailableError(`Unable to revoke other sessions (${code}).`);
        return;
      }
      const validated = validateRevokeOtherSessionsResponse(payload);
      if (!validated.ok) {
        setUnavailableError(`Unexpected response (${validated.reason}).`);
        return;
      }
      setConfirmRevokeOthers(false);
      setConfirmRevokeRef(null);
      setStatusNotice(
        validated.value.revokedCount === 0
          ? 'No other active sessions remained to sign out.'
          : `Signed out ${validated.value.revokedCount} other active ${
              validated.value.revokedCount === 1 ? 'session' : 'sessions'
            }.`
      );
      await loadSessions(effectiveScope);
    } catch {
      setUnavailableError('Unable to sign out other sessions — network error.');
    } finally {
      setBusyOthers(false);
    }
  };

  return (
    <section
      data-testid="active-sessions-panel"
      aria-label={ft("activeSessions.activeSessionsAndSelectiveRevoke", "Active sessions and selective revoke")}
      className="min-w-0 max-w-full [overflow-wrap:anywhere] space-y-4"
    >
      <SurfaceCard elevation={1} padding={compact ? 'sm' : 'md'} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">{ft("activeSessions.activeSessions", "Active Sessions")}</h2>
              <StatusPill
                tone="petrol"
                label={effectiveScope === 'tenant' ? ft("activeSessions.tenantScope", "Tenant Scope") : ft("activeSessions.mySessions", "My Sessions")}
                showDot={false}
              />
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              {ft("activeSessions.httponlyCookieSessionsStoredAsSha256Digests", "HttpOnly cookie sessions stored as SHA-256 digests only. Sliding idle timer (15m Admin / 30m standard) and strict 8h ceiling.")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isAdminWithTenantView && (
              <div
                role="group"
                aria-label={ft("activeSessions.sessionScopeFilter", "Session scope filter")}
                className="flex flex-wrap max-w-full rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-1"
              >
                <button
                  type="button"
                  data-testid="sessions-scope-tenant"
                  aria-pressed={scope === 'tenant'}
                  onClick={() => {
                    setConfirmRevokeRef(null);
                    setConfirmRevokeOthers(false);
                    setScope('tenant');
                  }}
                  className={`ao-focus min-h-11 min-w-11 max-w-full whitespace-normal px-3 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors ${
                    scope === 'tenant'
                      ? 'bg-[var(--ao-surface)] text-[var(--ao-ink)] shadow-[var(--ao-elevation-1)]'
                      : 'text-[var(--ao-muted)] hover:text-[var(--ao-ink)]'
                  }`}
                >
                  {ft("activeSessions.allTenant", "All Tenant")}
                </button>
                <button
                  type="button"
                  data-testid="sessions-scope-self"
                  aria-pressed={scope === 'self'}
                  onClick={() => {
                    setConfirmRevokeRef(null);
                    setConfirmRevokeOthers(false);
                    setScope('self');
                  }}
                  className={`ao-focus min-h-11 min-w-11 max-w-full whitespace-normal px-3 text-xs font-medium rounded-[var(--ao-radius-sm)] transition-colors ${
                    scope === 'self'
                      ? 'bg-[var(--ao-surface)] text-[var(--ao-ink)] shadow-[var(--ao-elevation-1)]'
                      : 'text-[var(--ao-muted)] hover:text-[var(--ao-ink)]'
                  }`}
                >
                  {ft("activeSessions.mySessions", "My Sessions")}
                </button>
              </div>
            )}
            <Button
              type="button"
              variant="secondary"
              onClick={() => void loadSessions(effectiveScope)}
              disabled={loading || busyOthers || busyRef !== null}
              leftIcon={
                <RefreshCw
                  className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              }
              className="text-xs"
            >
              {ft("activeSessions.refresh", "Refresh")}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="text-[var(--ao-ink)] font-semibold ao-tabular">
              {unavailableError
                ? ft("activeSessions.activeSessions2", "Active sessions: —")
                : ft("activeSessions.countActiveSessions", "{count} active sessions", { count: sessions.length })}
            </span>
            {!unavailableError && authUser && (
              <span className="text-[var(--ao-muted)] ao-tabular">
                {ft("activeSessions.otherSessionsOnYourAccount", "Other sessions on your account:")} {ownOtherSessionsCount}
              </span>
            )}
          </div>
          {!confirmRevokeOthers ? (
            <Button
              type="button"
              variant="secondary"
              data-testid="revoke-other-sessions-btn"
              disabled={loading || busyOthers || ownOtherSessionsCount === 0}
              onClick={() => {
                setConfirmRevokeRef(null);
                setConfirmRevokeOthers(true);
              }}
              leftIcon={<LogOut className="h-4 w-4" aria-hidden="true" />}
              className="text-xs"
            >
              {ft("activeSessions.signOutAllOtherSessions", "Sign out all other sessions")}
            </Button>
          ) : (
            <div
              data-testid="revoke-other-sessions-confirm"
              className="flex flex-wrap items-center gap-2"
            >
              <span className="text-xs font-medium text-[var(--ao-warn-fg)]">
                {ft("activeSessions.revokeCountOtherSessions", "Revoke {count} other sessions?", { count: ownOtherSessionsCount })}
              </span>
              <Button
                type="button"
                variant="danger"
                data-testid="confirm-revoke-others-btn"
                loading={busyOthers}
                onClick={() => void handleConfirmRevokeOthers()}
                className="text-xs"
              >
                {ft("activeSessions.confirmSignOutOthers", "Confirm Sign Out Others")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={busyOthers}
                onClick={() => setConfirmRevokeOthers(false)}
                className="text-xs"
              >
                {ft("activeSessions.cancel", "Cancel")}
              </Button>
            </div>
          )}
        </div>

        {statusNotice && (
          <div
            role="status"
            data-testid="active-sessions-status"
            className="flex items-center gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-xs text-[var(--ao-success-fg)]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{statusNotice}</span>
          </div>
        )}

        {unavailableError && (
          <div
            role="alert"
            data-testid="active-sessions-error"
            className="flex items-start gap-2 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <div className="font-semibold">{ft("activeSessions.dataUnavailable", "Data unavailable")}</div>
              <div>{unavailableError}</div>
            </div>
          </div>
        )}

        {loading && sessions.length === 0 ? (
          <div
            role="status"
            className="space-y-3"
            aria-label={ft("activeSessions.loadingActiveSessions", "Loading active sessions")}
          >
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="h-16 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] animate-pulse"
              />
            ))}
          </div>
        ) : !unavailableError && sessions.length === 0 ? (
          <div className="p-6 text-center rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-1">
            <p className="text-sm font-medium text-[var(--ao-ink)]">{ft("activeSessions.noActiveCookieSessions", "No active cookie sessions")}</p>
            <p className="text-xs text-[var(--ao-muted)]">
              {ft("activeSessions.noUnexpiredBrowserSessionsExistInThisScope", "No unexpired browser sessions exist in this scope.")}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {sessions.map((item) => {
              const isConfirming = confirmRevokeRef === item.sessionRef;
              const isBusy = busyRef === item.sessionRef;
              return (
                <article
                  key={item.sessionRef}
                  data-testid={`session-row-${item.sessionRef}`}
                  className={`p-3 rounded-[var(--ao-radius-md)] border space-y-2 ${
                    item.isCurrent
                      ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)]'
                      : 'bg-[var(--ao-surface)] border-[var(--ao-border)]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Laptop
                          className="h-4 w-4 text-[var(--ao-petrol)] shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-sm font-semibold text-[var(--ao-ink)] truncate">
                          {`…${item.sessionRef.slice(-6)}`}
                        </span>
                        <StatusPill
                          tone={ROLE_TONE[item.role]}
                          label={item.role}
                          showDot={false}
                          mono
                        />
                        {item.isCurrent && (
                          <StatusPill
                            tone="petrol"
                            label={ft("activeSessions.currentDevice", "Current device")}
                            showDot
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ao-ink-soft)]">
                        <span className="font-mono tabular-nums text-[var(--ao-ink)]">
                          {item.sessionRef}
                        </span>
                        {effectiveScope === 'tenant' && (
                          <span className="font-mono tabular-nums text-[var(--ao-muted)]">
                            uid:{item.userId.slice(0, 8)}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 ao-tabular">
                          <Clock className="h-4 w-4 text-[var(--ao-muted)]" aria-hidden="true" />
                          {ft("activeSessions.lastSeen", "Last seen")} {formatSessionTime(item.lastSeenAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!isConfirming ? (
                        <Button
                          type="button"
                          variant="secondary"
                          data-testid={`revoke-session-${item.sessionRef}`}
                          disabled={busyOthers || (busyRef !== null && !isBusy)}
                          onClick={() => {
                            setConfirmRevokeOthers(false);
                            setConfirmRevokeRef(item.sessionRef);
                          }}
                          className="text-xs text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)]"
                        >
                          {ft("activeSessions.revoke", "Revoke")}
                        </Button>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="danger"
                            data-testid={`confirm-revoke-${item.sessionRef}`}
                            loading={isBusy}
                            onClick={() => void handleConfirmRevokeSingle(item.sessionRef)}
                            className="text-xs"
                          >
                            {item.isCurrent ? ft("activeSessions.revokeCurrentSignOut", "Revoke Current & Sign Out") : ft("activeSessions.confirmRevoke", "Confirm Revoke")}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={isBusy}
                            onClick={() => setConfirmRevokeRef(null)}
                            className="text-xs"
                          >
                            {ft("activeSessions.cancel", "Cancel")}
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--ao-border)] text-xs text-[var(--ao-muted)]">
                    <div className="ao-tabular">
                      {ft("activeSessions.started", "Started:")}{' '}
                      <span className="font-mono text-[var(--ao-ink-soft)]">
                        {formatSessionTime(item.createdAt)}
                      </span>
                    </div>
                    <div className="ao-tabular">
                      {ft("activeSessions.idleExpiry", "Idle expiry:")}{' '}
                      <span className="font-mono text-[var(--ao-ink-soft)]">
                        {formatSessionTime(item.idleExpiresAt)} ({formatRemainingWindow(item.idleExpiresAt)})
                      </span>
                    </div>
                    <div className="ao-tabular">
                      {ft("activeSessions.8hCap", "8h cap:")}{' '}
                      <span className="font-mono text-[var(--ao-ink-soft)]">
                        {formatSessionTime(item.absoluteExpiresAt)}
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </SurfaceCard>
    </section>
  );
}
