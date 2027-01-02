import { useFeatureText } from '../i18n/useFeatureText';
/**
 * AtithiOps V14.88 — Wave V4-08A.3b Admin TOTP MFA & Step-Up Grant Panel
 *
 * Security & UI Invariants:
 *   - Light-mode enterprise UI ONLY using `--ao-*` CSS tokens (zero raw hexes, zero legacy classes).
 *   - Zero `localStorage` / `sessionStorage`: secrets, recovery codes & step-up tokens live strictly
 *     in React component state and are cleared on acknowledgement or unmount.
 *   - Uses `credentials: 'include'` + `buildCookieRequestHeaders` (sends `X-CSRF-Token` on mutations).
 *   - Honest status, loading, empty, locked, and error states (zero synthetic placeholder data).
 *   - WCAG 2.1 AA: `min-h-11` (44px) interactive touch targets, inline warnings, `role="status"` / `role="alert"`.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  validateMfaEnrollConfirmResponse,
  validateMfaEnrollStartResponse,
  validateMfaRecoverResponse,
  validateMfaStatusResponse,
  validateMfaStepUpResponse,
  validateMfaVerifyResponse,
  type ClientMfaEnrollStartResponse,
  type ClientMfaStatusResponse,
  type ClientMfaStepUpResponse,
  type ClientSessionUser,
  type ClientUserRole,
} from '../domain/productApiClient';
import {
  CANONICAL_ADMIN_ROLES,
  buildAdminStepUpMintRequest,
  maskStepUpTokenPreview,
} from '../domain/v4AdminGuards';
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

export interface AdminMfaPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

const STEP_UP_PRESETS = [
  { value: 'MFA_RESET', label: 'MFA Reset / Re-enroll', method: 'POST', path: '/api/v1/auth/mfa/enroll' },
  { value: 'ADMIN_USER_STATUS', label: 'Suspend / Reactivate User', method: 'POST', path: '/api/v1/admin/users' },
  { value: 'ADMIN_USER_ROLE', label: 'Change User Role', method: 'POST', path: '/api/v1/admin/users' },
] as const;

type StepUpPresetValue = (typeof STEP_UP_PRESETS)[number]['value'];

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Unavailable';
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

function readErrorPayload(payload: unknown, fallbackStatus: number): { code: string; message?: string } {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const code =
    typeof obj.error === 'string' && obj.error.trim() ? obj.error.trim() : `HTTP_${fallbackStatus}`;
  const message =
    typeof obj.reason === 'string' && obj.reason.trim()
      ? obj.reason.trim()
      : typeof obj.message === 'string' && obj.message.trim()
        ? obj.message.trim()
        : undefined;
  return { code, message };
}

export default function AdminMfaPanel({
  authToken,
  authUser,
  onCurrentSessionRevoked,
}: AdminMfaPanelProps) {
  const ft = useFeatureText();
  const [status, setStatus] = useState<ClientMfaStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [enrollment, setEnrollment] = useState<ClientMfaEnrollStartResponse | null>(null);
  const [resetStepUpInput, setResetStepUpInput] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [recoveryAck, setRecoveryAck] = useState(false);

  const [verifyMode, setVerifyMode] = useState<'totp' | 'recovery'>('totp');
  const [verifyCode, setVerifyCode] = useState('');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');

  const [stepUpAction, setStepUpAction] = useState<StepUpPresetValue>('MFA_RESET');
  const [stepUpTargetId, setStepUpTargetId] = useState('');
  const [stepUpActiveValue, setStepUpActiveValue] = useState<boolean>(false);
  const [stepUpRoleValue, setStepUpRoleValue] = useState<ClientUserRole>('AGENCY');
  const [stepUpReason, setStepUpReason] = useState('');
  const [stepUpResult, setStepUpResult] = useState<ClientMfaStepUpResponse | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const recoveryHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (recoveryCodes) {
      recoveryHeadingRef.current?.focus();
    }
  }, [recoveryCodes]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      setEnrollment(null);
      setRecoveryCodes(null);
      setStepUpResult(null);
    };
  }, []);

  const handleCopyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNoticeMsg(ft("mfa.copiedToClipboardNotice", "{label} copied to clipboard.", { label: String(label) }));
    } catch {
      setErrorMsg(ft("mfa.copyFailedError", "Unable to copy {label} — select and copy manually.", { label: String(label.toLowerCase()) }));
    }
  };

  const loadStatus = useCallback(async () => {
    if (!authUser || authUser.role !== 'ADMIN') {
      setStatus(null);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setErrorMsg(null);
    try {
      const headers = buildCookieRequestHeaders({ method: 'GET' });
      const res = await fetch('/api/v1/auth/mfa/status', {
        method: 'GET',
        credentials: 'include',
        headers,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        const err = readErrorPayload(payload, res.status);
        if (shouldClearSessionForAuthError(res.status, err.code)) {
          onCurrentSessionRevoked?.({
            status: res.status,
            code: err.code,
            message: formatReauthBannerMessage(err.code),
          });
          return;
        }
        setStatus(null);
        setErrorMsg(`MFA status unavailable (${err.code}).${err.message ? ` ${err.message}` : ''}`);
        return;
      }
      const validated = validateMfaStatusResponse(payload);
      if (!validated.ok) {
        setStatus(null);
        setErrorMsg(ft("mfa.unexpectedStatusResponse", "Unexpected MFA status response ({reason}).", { reason: String(validated.reason) }));
        return;
      }
      setStatus(validated.value);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setStatus(null);
      setErrorMsg(ft("mfa.serviceUnreachableError", "Unable to reach MFA service."));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [authUser, onCurrentSessionRevoked, ft]);

  useEffect(() => {
    void loadStatus();
  }, [authToken, loadStatus]);

  const postMfaJson = async (
    url: string,
    body: Record<string, unknown>,
    extraHeaders?: Record<string, string>
  ): Promise<{ ok: true; payload: unknown } | { ok: false }> => {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...buildCookieRequestHeaders({ method: 'POST', includeCsrf: true, hasJsonBody: true }),
        ...(extraHeaders ?? {}),
      },
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const err = readErrorPayload(payload, res.status);
      if (shouldClearSessionForAuthError(res.status, err.code)) {
        onCurrentSessionRevoked?.({
          status: res.status,
          code: err.code,
          message: formatReauthBannerMessage(err.code),
        });
        return { ok: false };
      }
      setErrorMsg(`${err.code}${err.message ? `: ${err.message}` : ''}`);
      return { ok: false };
    }
    return { ok: true, payload };
  };

  const handleStartEnrollment = async () => {
    setBusyAction('enroll-start');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const trimmedToken = resetStepUpInput.trim();
      const extraHeaders = trimmedToken ? { 'X-MFA-Step-Up': trimmedToken } : undefined;
      const result = await postMfaJson(
        '/api/v1/auth/mfa/enroll/start',
        trimmedToken ? { stepUpToken: trimmedToken } : {},
        extraHeaders
      );
      if (!result.ok) return;
      const validated = validateMfaEnrollStartResponse(result.payload);
      if (!validated.ok) {
        setErrorMsg(ft("mfa.invalidEnrollPayloadError", "Invalid enrollment payload ({reason}).", { reason: String(validated.reason) }));
        return;
      }
      setEnrollment(validated.value);
      setConfirmCode('');
      setResetStepUpInput('');
      setRecoveryCodes(null);
      setRecoveryAck(false);
      setNoticeMsg(ft("mfa.enrollGeneratedNotice", "Authenticator setup generated. Confirm with a 6-digit code before expiry."));
      await loadStatus();
    } catch {
      setErrorMsg(ft("mfa.enrollStartNetworkError", "Network error starting MFA enrollment."));
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollment) return;
    setBusyAction('enroll-confirm');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const result = await postMfaJson('/api/v1/auth/mfa/enroll/confirm', {
        enrollmentToken: enrollment.enrollmentToken,
        code: confirmCode.trim(),
      });
      if (!result.ok) return;
      const validated = validateMfaEnrollConfirmResponse(result.payload);
      if (!validated.ok) {
        setErrorMsg(ft("mfa.invalidConfirmPayloadError", "Invalid confirm payload ({reason}).", { reason: String(validated.reason) }));
        return;
      }
      setEnrollment(null);
      setConfirmCode('');
      setRecoveryCodes(validated.value.recoveryCodes);
      setRecoveryAck(false);
      setNoticeMsg(ft("mfa.enrollConfirmedNotice", "MFA enrolled and session verified. Save your 10 single-use recovery codes now."));
      await loadStatus();
    } catch {
      setErrorMsg(ft("mfa.enrollConfirmNetworkError", "Network error confirming MFA enrollment."));
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('verify');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      if (verifyMode === 'totp') {
        const result = await postMfaJson('/api/v1/auth/mfa/verify', { code: verifyCode.trim() });
        if (!result.ok) return;
        const validated = validateMfaVerifyResponse(result.payload);
        if (!validated.ok) {
          setErrorMsg(ft("mfa.invalidVerifyPayloadError", "Invalid verify payload ({reason}).", { reason: String(validated.reason) }));
          return;
        }
        setVerifyCode('');
        setNoticeMsg(ft("mfa.totpVerifiedNotice", "Current session verified with TOTP."));
      } else {
        const result = await postMfaJson('/api/v1/auth/mfa/recover', {
          recoveryCode: recoveryCodeInput.trim(),
        });
        if (!result.ok) return;
        const validated = validateMfaRecoverResponse(result.payload);
        if (!validated.ok) {
          setErrorMsg(ft("mfa.invalidRecoveryPayloadError", "Invalid recovery payload ({reason}).", { reason: String(validated.reason) }));
          return;
        }
        setRecoveryCodeInput('');
        setNoticeMsg(
          ft("mfa.recoveryActiveNotice", "Recovery session active ({remainingCodes} codes left). Re-enroll a new authenticator immediately.", { remainingCodes: String(validated.value.remainingCodes) })
        );
      }
      await loadStatus();
    } catch {
      setErrorMsg(ft("mfa.verifyNetworkError", "Network error verifying MFA challenge."));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('step-up');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const targetId = stepUpTargetId.trim();
      const mintReq =
        stepUpAction === 'MFA_RESET'
          ? buildAdminStepUpMintRequest({ action: 'MFA_RESET', actorUserId: authUser?.sub })
          : stepUpAction === 'ADMIN_USER_STATUS'
            ? buildAdminStepUpMintRequest({
                action: 'ADMIN_USER_STATUS',
                targetUserId: targetId,
                active: stepUpActiveValue,
                reason: stepUpReason,
              })
            : buildAdminStepUpMintRequest({
                action: 'ADMIN_USER_ROLE',
                targetUserId: targetId,
                role: stepUpRoleValue,
                reason: stepUpReason,
              });
      if (!mintReq.ok) {
        setErrorMsg(`${mintReq.code}: ${mintReq.message}`);
        return;
      }

      const result = await postMfaJson('/api/v1/auth/mfa/step-up', {
        ...mintReq.payload,
      });
      if (!result.ok) return;
      const validated = validateMfaStepUpResponse(result.payload);
      if (!validated.ok) {
        setErrorMsg(ft("mfa.invalidStepUpPayloadError", "Invalid step-up payload ({reason}).", { reason: String(validated.reason) }));
        return;
      }
      setStepUpResult(validated.value);
      setNoticeMsg(ft("mfa.stepUpIssuedNotice", "5-minute single-use action-bound step-up grant issued."));
    } catch {
      setErrorMsg(ft("mfa.stepUpNetworkError", "Network error issuing step-up grant."));
    } finally {
      setBusyAction(null);
    }
  };

  if (!authUser || authUser.role !== 'ADMIN') {
    return null;
  }

  let statusLabel = ft("mfa.statusNotEnrolled", "Not enrolled");
  let statusTone: StatusPillTone = 'neutral';
  if (status?.locked) {
    statusLabel = ft("mfa.statusLocked", "Locked");
    statusTone = 'danger';
  } else if (status?.sessionState === 'VERIFIED') {
    statusLabel = ft("mfa.statusSessionVerified", "Session verified");
    statusTone = 'success';
  } else if (status?.sessionState === 'RECOVERY') {
    statusLabel = ft("mfa.statusRecoveryMode", "Recovery mode");
    statusTone = 'warn';
  } else if (status?.enrolled) {
    statusLabel = ft("mfa.statusEnrolled", "Enrolled");
    statusTone = 'petrol';
  }

  return (
    <SurfaceCard elevation={1} padding="md" className="space-y-4" data-testid="admin-mfa-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <h2 className="ao-editorial-h1 text-lg text-[var(--ao-ink)]">{ft("mfa.title", "Admin Authenticator & Step-Up (MFA)")}</h2>
            {status && (
              <span data-testid="admin-mfa-status-pill">
                <StatusPill tone={statusTone} label={statusLabel} />
              </span>
            )}
          </div>
          <p className="text-sm text-[var(--ao-muted)]">{ft("mfa.subtitlePrefix", "RFC-6238 TOTP protection for privileged actions.")}{status && (status.stepUpEnforced ? ft("mfa.stepUpEnforcedText", "Action step-up is enforced.") : ft("mfa.stepUpOptionalText", "Step-up enforcement is optional in this environment."))}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="md"
          disabled={loading}
          onClick={() => void loadStatus()}
          data-testid="admin-mfa-refresh"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />{ft("mfa.refreshButton", "Refresh")}</Button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          data-testid="admin-mfa-error"
          className="flex items-start gap-2 rounded-[var(--ao-radius-sm)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-2 text-sm text-[var(--ao-danger-fg)]"
        >
          <AlertTriangle className="h-4 w-4 text-[var(--ao-danger-fg)] shrink-0 mt-0.5" aria-hidden="true" />
          <span className="break-words min-w-0">{errorMsg}</span>
        </div>
      )}

      {noticeMsg && (
        <div
          role="status"
          data-testid="admin-mfa-notice"
          className="flex items-start gap-2 rounded-[var(--ao-radius-sm)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] px-3 py-2 text-sm text-[var(--ao-ink)]"
        >
          <CheckCircle2 className="h-4 w-4 text-[var(--ao-petrol)] shrink-0 mt-0.5" aria-hidden="true" />
          <span className="break-words min-w-0">{noticeMsg}</span>
        </div>
      )}

      {loading && !status && (
        <p className="text-sm text-[var(--ao-muted)]" role="status" aria-busy="true">{ft("mfa.loadingStatus", "Loading authenticator status…")}</p>
      )}

      {!loading && !status && !errorMsg && (
        <p className="text-sm text-[var(--ao-muted)]">{ft("mfa.emptyStatus", "No authenticator status available yet. Click Refresh to check.")}</p>
      )}

      {status && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-xs text-[var(--ao-muted)]">{ft("mfa.cardEnrollmentLabel", "Enrollment")}</div>
            <div className="font-medium text-[var(--ao-ink)] mt-0.5">
              {status.enrolled ? ft("mfa.enrollmentActiveEpoch", "Active (epoch {epoch})", { epoch: String(status.epoch) }) : ft("mfa.statusNotEnrolled", "Not enrolled")}
            </div>
          </div>
          <div className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-xs text-[var(--ao-muted)]">{ft("mfa.cardRecoveryCodesLabel", "Recovery Codes")}</div>
            <div className="font-medium text-[var(--ao-ink)] mt-0.5">
              {status.enrolled ? ft("mfa.recoveryCodesRemaining", "{count} remaining", { count: String(status.remainingRecoveryCodes) }) : ft("mfa.recoveryIssuedOnSetup", "Issued on setup")}
            </div>
          </div>
          <div className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3">
            <div className="text-xs text-[var(--ao-muted)]">{ft("mfa.cardSessionStateLabel", "Session State")}</div>
            <div className="font-medium text-[var(--ao-ink)] mt-0.5">
              {status.locked
                ? ft("mfa.lockedUntilLabel", "Locked until {time}", { time: String(formatTimestamp(status.lockedUntil)) })
                : status.sessionState === 'VERIFIED'
                  ? ft("mfa.verifiedAtLabel", "Verified {time}", { time: String(formatTimestamp(status.sessionVerifiedAt)) })
                  : status.sessionState === 'RECOVERY'
                    ? ft("mfa.recoveryOnlyReenroll", "Recovery only (re-enroll)")
                    : ft("mfa.notVerifiedLabel", "Not verified")}
            </div>
          </div>
        </div>
      )}

      {/* One-time Recovery Codes Display */}
      {recoveryCodes && (
        <div
          role="alert"
          aria-live="polite"
          data-testid="admin-mfa-recovery-codes"
          className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] p-4 space-y-3"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 text-[var(--ao-warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <h3
                ref={recoveryHeadingRef}
                tabIndex={-1}
                className="text-sm font-semibold text-[var(--ao-ink)]"
              >{ft("mfa.recoveryHeading", "Save your 10 single-use recovery codes now")}</h3>
              <p className="text-xs text-[var(--ao-muted)]">{ft("mfa.recoverySubtext", "These codes are shown only once and are never stored in plaintext. Never share them.")}</p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-xs">
            {recoveryCodes.map((code) => (
              <div
                key={code}
                className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-2.5 py-2 text-[var(--ao-ink)] select-all break-all"
              >
                {code}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-[var(--ao-ink)] min-h-11 cursor-pointer">
              <input
                type="checkbox"
                checked={recoveryAck}
                onChange={(e) => setRecoveryAck(e.target.checked)}
                data-testid="admin-mfa-recovery-ack"
                className="h-4 w-4 accent-[var(--ao-petrol)]"
              />
              <span>{ft("mfa.recoveryAckLabel", "I have saved these 10 single-use recovery codes safely.")}</span>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => void handleCopyText(recoveryCodes.join('\n'), 'Recovery codes')}
              >
                <Copy className="h-4 w-4" aria-hidden="true" />{ft("mfa.copyAllButton", "Copy All")}</Button>
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={!recoveryAck}
                onClick={() => {
                  setRecoveryCodes(null);
                  setRecoveryAck(false);
                }}
                data-testid="admin-mfa-recovery-dismiss"
              >{ft("mfa.doneButton", "Done")}</Button>
            </div>
          </div>
        </div>
      )}

      {/* Enrollment / Re-enrollment */}
      {status && !status.locked && (
        <div className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                {status.enrolled ? ft("mfa.rotateAuthenticatorHeading", "Rotate / Re-enroll Authenticator") : ft("mfa.setupAuthenticatorHeading", "Set Up Authenticator App")}
              </h3>
            </div>
            <Button
              type="button"
              variant={status.enrolled ? 'secondary' : 'primary'}
              size="md"
              disabled={busyAction !== null}
              onClick={() => void handleStartEnrollment()}
              data-testid="admin-mfa-enroll-start"
            >
              {busyAction === 'enroll-start'
                ? ft("mfa.startingButton", "Starting…")
                : status.enrolled
                  ? ft("mfa.startReenrollButton", "Start Re-enrollment")
                  : ft("mfa.enrollAuthenticatorButton", "Enroll Authenticator")}
            </Button>
          </div>

          {status.enrolled && !enrollment && (
            <div className="space-y-1.5">
              <label
                htmlFor="mfa-reset-stepup"
                className="block text-xs font-medium text-[var(--ao-muted)]"
              >{ft("mfa.resetStepUpLabel", "MFA_RESET step-up token (required to re-enroll an active authenticator)")}</label>
              <input
                id="mfa-reset-stepup"
                type="password"
                autoComplete="off"
                value={resetStepUpInput}
                onChange={(e) => setResetStepUpInput(e.target.value)}
                placeholder={ft("mfa.resetStepUpPlaceholder", "Paste 5-min MFA_RESET step-up grant")}
                className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
              />
            </div>
          )}

          {enrollment && (
            <form onSubmit={(e) => void handleConfirmEnrollment(e)} className="space-y-3 pt-1">
              <div className="flex items-start gap-2 rounded-[var(--ao-radius-sm)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] px-3 py-2 text-xs text-[var(--ao-danger-fg)]">
                <Lock className="h-4 w-4 text-[var(--ao-danger-fg)] shrink-0 mt-0.5" aria-hidden="true" />
                <span>{ft("mfa.secretSecurityWarning", "Never share this secret or provisioning URI. Anyone with it can generate your admin codes.")}</span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="space-y-1">
                  <div className="text-[var(--ao-muted)] font-medium">{ft("mfa.base32SecretLabel", "Base32 Secret")}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <code
                      data-testid="admin-mfa-secret"
                      className="flex-1 min-w-0 break-all rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] px-3 py-2 text-[var(--ao-ink)]"
                    >
                      {enrollment.secretBase32}
                    </code>
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => void handleCopyText(enrollment.secretBase32, 'Base32 secret')}
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />{ft("mfa.copySecretButton", "Copy Secret")}</Button>
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-[var(--ao-muted)] font-medium">{ft("mfa.provisioningUriLabel", "otpauth:// Provisioning URI")}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <code
                      data-testid="admin-mfa-uri"
                      className="flex-1 min-w-0 break-all rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] px-3 py-2 text-[var(--ao-ink)]"
                    >
                      {enrollment.provisioningUri}
                    </code>
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => void handleCopyText(enrollment.provisioningUri, 'Provisioning URI')}
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />{ft("mfa.copyUriButton", "Copy URI")}</Button>
                  </div>
                </div>
                <p className="text-[var(--ao-muted)]">{ft("mfa.challengeExpiresAt", "Challenge expires at {time}.", { time: String(formatTimestamp(enrollment.expiresAt)) })}</p>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                <div className="flex-1 min-w-[180px] space-y-1">
                  <label htmlFor="mfa-confirm-code" className="block text-xs font-medium text-[var(--ao-muted)]">{ft("mfa.confirmCodeLabel", "6-digit code from authenticator")}</label>
                  <input
                    id="mfa-confirm-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="one-time-code"
                    required
                    value={confirmCode}
                    onChange={(e) => setConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    data-testid="admin-mfa-confirm-code"
                    className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 font-mono text-sm text-[var(--ao-ink)]"
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={busyAction !== null || confirmCode.length !== 6}
                  data-testid="admin-mfa-enroll-confirm"
                >
                  {busyAction === 'enroll-confirm' ? ft("mfa.confirmingButton", "Confirming…") : ft("mfa.confirmEnrollmentButton", "Confirm Enrollment")}
                </Button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Verify Session + Step-Up Grant */}
      {status?.enrolled && !status.locked && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form
            onSubmit={(e) => void handleVerifySubmit(e)}
            className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("mfa.verifySessionHeading", "Verify Current Session")}</h3>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant={verifyMode === 'totp' ? 'primary' : 'secondary'}
                  size="md"
                  onClick={() => setVerifyMode('totp')}
                >{ft("mfa.verifyModeTotpButton", "TOTP")}</Button>
                <Button
                  type="button"
                  variant={verifyMode === 'recovery' ? 'primary' : 'secondary'}
                  size="md"
                  onClick={() => setVerifyMode('recovery')}
                >{ft("mfa.verifyModeRecoveryButton", "Recovery")}</Button>
              </div>
            </div>

            {verifyMode === 'totp' ? (
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                required
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder={ft("mfa.verifyTotpPlaceholder", "Enter 6-digit TOTP code")}
                aria-label={ft("mfa.verifyTotpAriaLabel", "6-digit TOTP code")}
                data-testid="admin-mfa-verify-code"
                className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 font-mono text-sm text-[var(--ao-ink)]"
              />
            ) : (
              <input
                type="text"
                autoComplete="off"
                required
                value={recoveryCodeInput}
                onChange={(e) => setRecoveryCodeInput(e.target.value)}
                placeholder={ft("mfa.recoveryCodePlaceholder", "xxxx-xxxx-xxxx-xxxx-…")}
                aria-label={ft("mfa.recoveryCodeAriaLabel", "Single-use recovery code")}
                data-testid="admin-mfa-recover-code"
                className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 font-mono text-sm text-[var(--ao-ink)]"
              />
            )}
            <Button
              type="submit"
              variant="primary"
              size="md"
              className="w-full"
              disabled={busyAction !== null}
              data-testid="admin-mfa-verify-submit"
            >
              {busyAction === 'verify'
                ? ft("mfa.verifyingButton", "Verifying…")
                : verifyMode === 'totp'
                  ? ft("mfa.verifySessionButton", "Verify Session")
                  : ft("mfa.redeemRecoveryButton", "Redeem Recovery Code")}
            </Button>
          </form>

          <form
            onSubmit={(e) => void handleRequestStepUp(e)}
            className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("mfa.requestStepUpHeading", "Request 5-Min Action Step-Up")}</h3>
            <select
              value={stepUpAction}
              onChange={(e) => setStepUpAction(e.target.value as StepUpPresetValue)}
              aria-label={ft("mfa.stepUpActionAriaLabel", "Step-up action")}
              data-testid="admin-mfa-stepup-action"
              className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
            >
              {STEP_UP_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.value === 'MFA_RESET' ? ft("mfa.stepUpPresetMfaReset", "MFA Reset / Re-enroll") : preset.value === 'ADMIN_USER_STATUS' ? ft("mfa.stepUpPresetUserStatus", "Suspend / Reactivate User") : ft("mfa.stepUpPresetUserRole", "Change User Role")}
                </option>
              ))}
            </select>
            {stepUpAction !== 'MFA_RESET' && (
              <div className="space-y-2.5">
                <input
                  type="text"
                  required
                  value={stepUpTargetId}
                  onChange={(e) => setStepUpTargetId(e.target.value)}
                  placeholder={ft("mfa.targetUserRequired", "Target user UUID (required)")}
                  aria-label={ft("mfa.stepUpTargetAriaLabel", "Target user UUID")}
                  data-testid="admin-mfa-stepup-target"
                  className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 font-mono text-xs text-[var(--ao-ink)]"
                />
                {stepUpAction === 'ADMIN_USER_STATUS' ? (
                  <select
                    value={stepUpActiveValue ? 'true' : 'false'}
                    onChange={(e) => setStepUpActiveValue(e.target.value === 'true')}
                    aria-label={ft("mfa.targetStatus", "Target status")}
                    data-testid="admin-mfa-stepup-status"
                    className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-xs text-[var(--ao-ink)]"
                  >
                    <option value="false">{ft("mfa.suspendAccount", "Suspend account (active = false)")}</option>
                    <option value="true">{ft("mfa.reactivateAccount", "Reactivate account (active = true)")}</option>
                  </select>
                ) : (
                  <select
                    value={stepUpRoleValue}
                    onChange={(e) => setStepUpRoleValue(e.target.value as ClientUserRole)}
                    aria-label={ft("mfa.targetRole", "Target role")}
                    data-testid="admin-mfa-stepup-role"
                    className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-xs text-[var(--ao-ink)]"
                  >
                    {CANONICAL_ADMIN_ROLES.map((roleOpt) => (
                      <option key={roleOpt} value={roleOpt}>
                        {roleOpt}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  required
                  value={stepUpReason}
                  onChange={(e) => setStepUpReason(e.target.value)}
                  placeholder={ft("mfa.auditReasonMin", "Exact audit reason (min 5 chars)")}
                  aria-label={ft("mfa.auditReason", "Exact audit reason")}
                  data-testid="admin-mfa-stepup-reason"
                  className="w-full min-h-11 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-xs text-[var(--ao-ink)]"
                />
              </div>
            )}
            <Button
              type="submit"
              variant="secondary"
              size="md"
              className="w-full"
              disabled={busyAction !== null}
              data-testid="admin-mfa-stepup-submit"
            >
              {busyAction === 'step-up' ? ft("mfa.issuingButton", "Issuing…") : ft("mfa.issueStepUpButton", "Issue Step-Up Grant")}
            </Button>
            {stepUpResult && (
              <div
                data-testid="admin-mfa-stepup-result"
                className="rounded-[var(--ao-radius-sm)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] p-2.5 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--ao-ink)]">{ft("mfa.stepUpExpiresAt", "Expires {time}", { time: String(formatTimestamp(stepUpResult.expiresAt)) })}</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => void handleCopyText(stepUpResult.stepUpToken, 'Step-up token')}
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />{ft("mfa.copyButton", "Copy")}</Button>
                </div>
                <code className="block break-all text-[var(--ao-muted)]">
                  {maskStepUpTokenPreview(stepUpResult.stepUpToken)}
                </code>
              </div>
            )}
          </form>
        </div>
      )}
    </SurfaceCard>
  );
}
