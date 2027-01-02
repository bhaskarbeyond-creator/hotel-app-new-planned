import { useFeatureText } from '../i18n/useFeatureText';
/**
 * AtithiOps V14.84 — Wave V4-08B.2 Audited User Directory & Access Controls (ADMIN -> People & Access)
 *
 * Security & UI Invariants:
 *   - Directory and mutations strictly scoped to the authenticated tenant.
 *   - Zero raw identifiers (masked emails remain personal data under DPDP): emails are always masked (e.g. a***@grandpalace.demo), zero password hashes or tokens.
 *   - Light-mode enterprise UI ONLY using standard ao tokens.
 *   - Inline confirmation drawers for Suspend/Reactivate and Role Changes (zero browser confirm dialogs).
 *   - Current user row marked with "You" badge and protected from self-suspension or self-role-change.
 *   - Cookie auth + in-memory X-CSRF-Token on all mutations; zero browser storage.
 *   - Keyset pagination with honest empty, loading, and error states.
 *   - WCAG 2.1 AA touch targets (min-h-11), accessible filter controls, and keyboard navigation.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Building2,
  CheckCircle2,
  Filter,
  KeyRound,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  User,
  UserCheck,
  UserCog,
  UserX,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  buildCookieRequestHeaders,
  validateAdminUsersResponse,
  type ClientAdminUserItem,
  type ClientAdminUsersCountsByRole,
  type ClientSessionUser,
  type ClientUserRole,
} from '../domain/productApiClient';
import {
  CANONICAL_ADMIN_ROLES,
  executeAdminUserMutationWithStepUp,
  formatAdminStepUpErrorMessage,
  validateAdminMutationReason,
} from '../domain/v4AdminGuards';
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';

export interface UserDirectoryPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  onNavigateSessions?: () => void;
}

type DirectoryRoleFilter = 'ALL' | ClientUserRole;
type DirectoryActiveFilter = 'all' | 'true' | 'false';

const ROLE_TONES: Record<ClientUserRole, StatusPillTone> = {
  ADMIN: 'warn',
  BUYER: 'petrol',
  AGENCY: 'neutral',
  WORKER: 'success',
};

const ALL_USER_ROLES: readonly ClientUserRole[] = CANONICAL_ADMIN_ROLES;

type ActiveDrawer =
  | { userId: string; mode: 'status' }
  | { userId: string; mode: 'role' }
  | null;

function formatUserCreatedDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unavailable';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 10);
  }
}

const formatAdminActionError = formatAdminStepUpErrorMessage;

export default function UserDirectoryPanel({
  authToken,
  authUser,
  onNavigateSessions,
}: UserDirectoryPanelProps) {
  const ft = useFeatureText();
  const roleLabels = {
    ALL: ft("users.roleFilterAll", "All Users"),
    ADMIN: ft("users.roleFilterAdmin", "Administrators"),
    BUYER: ft("users.roleFilterBuyer", "Hotel Accounts"),
    AGENCY: ft("users.roleFilterAgency", "Agency Accounts"),
    WORKER: ft("users.roleFilterWorker", "Worker Directory"),
  };
  const [roleFilter, setRoleFilter] = useState<DirectoryRoleFilter>('ALL');
  const [activeFilter, setActiveFilter] = useState<DirectoryActiveFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');

  const [users, setUsers] = useState<ClientAdminUserItem[]>([]);
  const [countsByRole, setCountsByRole] = useState<ClientAdminUsersCountsByRole | null>(null);
  const [totalFiltered, setTotalFiltered] = useState<number | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [persistenceMode, setPersistenceMode] = useState<string | null>(null);

  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null);
  const [inspectedUserId, setInspectedUserId] = useState<string | null>(null);
  const [inspectorMode, setInspectorMode] = useState<'overview' | 'status' | 'role'>('overview');
  const [drawerReason, setDrawerReason] = useState<string>('');
  const [drawerRole, setDrawerRole] = useState<ClientUserRole>('BUYER');
  const [drawerTotpCode, setDrawerTotpCode] = useState<string>('');
  const [drawerNeedsTotp, setDrawerNeedsTotp] = useState<boolean>(false);
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const fetchAbortRef = useRef<AbortController | null>(null);
  const inspectorDialogRef = useRef<HTMLDivElement | null>(null);
  const inspectorCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const inspectorTriggerRef = useRef<HTMLElement | null>(null);

  // Debounce search query changes
  useEffect(() => {
    const handle = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 250);
    return () => clearTimeout(handle);
  }, [searchQuery]);

  const fetchUsers = useCallback(
    async (
      cursor: string | null = null,
      isLoadMore: boolean = false
    ): Promise<void> => {
      if (fetchAbortRef.current) {
        fetchAbortRef.current.abort();
      }
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      if (isLoadMore) {
        setLoadingMore(true);
      } else {
        setLoadingInitial(true);
        setErrorMessage(null);
      }

      try {
        const queryParams = new URLSearchParams();
        if (roleFilter !== 'ALL') {
          queryParams.set('role', roleFilter);
        }
        if (activeFilter !== 'all') {
          queryParams.set('active', activeFilter);
        }
        if (debouncedQuery) {
          queryParams.set('q', debouncedQuery);
        }
        queryParams.set('limit', '25');
        if (cursor) {
          queryParams.set('cursor', cursor);
        }

        const headers = buildCookieRequestHeaders({ method: 'GET', includeCsrf: false });
        const res = await fetch(`/api/v1/admin/users?${queryParams.toString()}`, {
          method: 'GET',
          headers,
          credentials: 'include',
          signal: controller.signal,
        });

        if (!res.ok) {
          let errText = 'Data unavailable';
          try {
            const errJson = (await res.json()) as { error?: string; message?: string };
            errText = errJson.message || errJson.error || `HTTP ${res.status}`;
          } catch (err: unknown) {
            errText = res.status ? `Data unavailable (HTTP ${res.status})` : 'Data unavailable';
            if (!controller.signal.aborted) {
              console.warn(
                `[UserDirectoryPanel] Failed to parse error response (HTTP ${res.status}):`,
                err instanceof Error ? err.message : String(err)
              );
            }
          }
          if (!controller.signal.aborted) {
            setErrorMessage(errText);
            if (!isLoadMore) {
              setUsers([]);
              setCountsByRole(null);
              setTotalFiltered(null);
            }
          }
          return;
        }

        const data: unknown = await res.json();
        const validation = validateAdminUsersResponse(data);
        if (!validation.ok) {
          if (!controller.signal.aborted) {
            setErrorMessage(ft("users.errInvalidSchema", "Data unavailable: invalid response schema"));
            if (!isLoadMore) {
              setUsers([]);
              setCountsByRole(null);
              setTotalFiltered(null);
            }
          }
          return;
        }

        const validated = validation.value;
        if (!controller.signal.aborted) {
          setErrorMessage(null);
          setCountsByRole(validated.countsByRole);
          setTotalFiltered(validated.total);
          setNextCursor(validated.nextCursor);
          if (validated.persistenceMode) {
            setPersistenceMode(validated.persistenceMode);
          }

          if (isLoadMore) {
            setUsers((prev) => [...prev, ...validated.items]);
          } else {
            setUsers(validated.items);
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        if (!controller.signal.aborted) {
          setErrorMessage(ft("users.errNetwork", "Data unavailable: network error"));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingInitial(false);
          setLoadingMore(false);
        }
      }
    },
    [roleFilter, activeFilter, debouncedQuery, authToken, ft]
  );

  // Trigger initial / filter changes fetch
  useEffect(() => {
    void fetchUsers(null, false);
    return () => {
      if (fetchAbortRef.current) {
        fetchAbortRef.current.abort();
      }
    };
  }, [fetchUsers]);

  const handleLoadMore = () => {
    if (nextCursor && !loadingMore) {
      void fetchUsers(nextCursor, true);
    }
  };

  const handleRefresh = () => {
    void fetchUsers(null, false);
  };

  const inspectedUser = inspectedUserId
    ? users.find((u) => u.id === inspectedUserId) ?? null
    : null;

  const restoreInspectorFocus = useCallback(() => {
    const trigger = inspectorTriggerRef.current;
    inspectorTriggerRef.current = null;
    if (trigger && trigger.isConnected) {
      requestAnimationFrame(() => trigger.focus());
    }
  }, []);

  const closeInspector = useCallback(() => {
    if (drawerSubmitting) return;
    setInspectedUserId(null);
    setInspectorMode('overview');
    setDrawerReason('');
    setDrawerTotpCode('');
    setDrawerNeedsTotp(false);
    setDrawerError(null);
    restoreInspectorFocus();
  }, [drawerSubmitting, restoreInspectorFocus]);

  const openInspector = (item: ClientAdminUserItem, triggerEl?: HTMLElement | null) => {
    inspectorTriggerRef.current =
      triggerEl ??
      (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    setActiveDrawer(null);
    setActionSuccess(null);
    setDrawerError(null);
    setDrawerReason('');
    setDrawerTotpCode('');
    setDrawerNeedsTotp(false);
    setDrawerRole(item.role);
    setInspectorMode('overview');
    setInspectedUserId(item.id);
  };

  useEffect(() => {
    if (inspectedUserId && !loadingInitial && !users.some((u) => u.id === inspectedUserId)) {
      setInspectedUserId(null);
      setInspectorMode('overview');
      setDrawerReason('');
      setDrawerTotpCode('');
      setDrawerNeedsTotp(false);
      setDrawerError(null);
      restoreInspectorFocus();
    }
  }, [inspectedUserId, loadingInitial, users, restoreInspectorFocus]);

  useEffect(() => {
    if (!inspectedUser) return;
    const frame = requestAnimationFrame(() => {
      inspectorCloseBtnRef.current?.focus();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeInspector();
        return;
      }
      if (e.key === 'Tab' && inspectorDialogRef.current) {
        const focusables = Array.from(
          inspectorDialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), [href], select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !inspectorDialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !inspectorDialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [inspectedUser, closeInspector]);

  const openStatusDrawer = (item: ClientAdminUserItem) => {
    setInspectedUserId(null);
    setInspectorMode('overview');
    setActionSuccess(null);
    setDrawerError(null);
    setDrawerReason('');
    setDrawerTotpCode('');
    setDrawerNeedsTotp(false);
    setActiveDrawer((prev) =>
      prev && prev.userId === item.id && prev.mode === 'status'
        ? null
        : { userId: item.id, mode: 'status' }
    );
  };

  const openRoleDrawer = (item: ClientAdminUserItem) => {
    setInspectedUserId(null);
    setInspectorMode('overview');
    setActionSuccess(null);
    setDrawerError(null);
    setDrawerReason('');
    setDrawerTotpCode('');
    setDrawerNeedsTotp(false);
    setDrawerRole(item.role);
    setActiveDrawer((prev) =>
      prev && prev.userId === item.id && prev.mode === 'role'
        ? null
        : { userId: item.id, mode: 'role' }
    );
  };

  const closeDrawer = () => {
    if (drawerSubmitting) return;
    setActiveDrawer(null);
    setDrawerReason('');
    setDrawerTotpCode('');
    setDrawerNeedsTotp(false);
    setDrawerError(null);
  };

  const handleConfirmStatusChange = async (item: ClientAdminUserItem) => {
    const reasonCheck = validateAdminMutationReason(drawerReason);
    if (!reasonCheck.ok) {
      setDrawerError(reasonCheck.message);
      return;
    }
    setDrawerSubmitting(true);
    setDrawerError(null);
    const nextActive = !item.active;
    const outcome = await executeAdminUserMutationWithStepUp({
      mode: 'status',
      actorUserId: authUser?.sub,
      actorTenantId: authUser?.tenantId,
      targetUserId: item.id,
      active: nextActive,
      reason: reasonCheck.reason,
      totpCode: drawerTotpCode.trim() || undefined,
    });
    setDrawerSubmitting(false);
    if (!outcome.ok) {
      if (outcome.needsTotpVerify || outcome.needsStepUpPrompt) {
        setDrawerNeedsTotp(true);
      }
      setDrawerError(formatAdminActionError(outcome.error, outcome.message));
      return;
    }
    const totalRevoked = outcome.data.revokedCookieSessions + outcome.data.revokedBearerSessions;
    setActionSuccess(
      nextActive
        ? ft("users.reactivatedSuccess", "Account reactivated for {displayName}.", { displayName: outcome.data.user.displayName })
        : ft("users.suspendedSuccess", "Account suspended for {displayName}. {revokedCount} active session(s) revoked immediately.", { displayName: outcome.data.user.displayName, revokedCount: totalRevoked })
    );
    setActiveDrawer(null);
    setInspectorMode('overview');
    setDrawerReason('');
    setDrawerTotpCode('');
    setDrawerNeedsTotp(false);
    setDrawerError(null);
    void fetchUsers(null, false);
  };

  const handleConfirmRoleChange = async (item: ClientAdminUserItem) => {
    const reasonCheck = validateAdminMutationReason(drawerReason);
    if (drawerRole === item.role) {
      setDrawerError(ft("users.errSameRole", "Select a different role before confirming."));
      return;
    }
    if (!reasonCheck.ok) {
      setDrawerError(reasonCheck.message);
      return;
    }
    setDrawerSubmitting(true);
    setDrawerError(null);
    const outcome = await executeAdminUserMutationWithStepUp({
      mode: 'role',
      actorUserId: authUser?.sub,
      actorTenantId: authUser?.tenantId,
      targetUserId: item.id,
      currentRole: item.role,
      role: drawerRole,
      reason: reasonCheck.reason,
      totpCode: drawerTotpCode.trim() || undefined,
    });
    setDrawerSubmitting(false);
    if (!outcome.ok) {
      if (outcome.needsTotpVerify || outcome.needsStepUpPrompt) {
        setDrawerNeedsTotp(true);
      }
      setDrawerError(formatAdminActionError(outcome.error, outcome.message));
      return;
    }
    const totalRevoked = outcome.data.revokedCookieSessions + outcome.data.revokedBearerSessions;
    setActionSuccess(
      ft("users.roleUpdatedSuccess", "Role updated to {role} for {displayName}. {revokedCount} active session(s) revoked immediately.", { role: outcome.data.user.role, displayName: outcome.data.user.displayName, revokedCount: totalRevoked })
    );
    setActiveDrawer(null);
    setInspectorMode('overview');
    setDrawerReason('');
    setDrawerTotpCode('');
    setDrawerNeedsTotp(false);
    setDrawerError(null);
    void fetchUsers(null, false);
  };

  const roleTabItems: DirectoryRoleFilter[] = [
    'ALL',
    'ADMIN',
    'BUYER',
    'AGENCY',
    'WORKER',
  ];

  const renderStatusForm = (
    item: ClientAdminUserItem,
    scope: 'inline' | 'inspector',
    onCancel: () => void
  ) => {
    const trimmedReasonLen = drawerReason.trim().length;
    const prefix = scope === 'inspector' ? 'inspector-' : '';
    return (
      <div className="space-y-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
              {item.active
                ? ft("users.suspendHeading", "Suspend {displayName}", { displayName: String(item.displayName) })
                : ft("users.reactivateHeading", "Reactivate {displayName}", { displayName: String(item.displayName) })}
            </h3>
            <p className="text-xs text-[var(--ao-muted)] mt-0.5">
              {item.active
                ? ft("users.suspendDesc", "Suspending this account immediately revokes all active cookie and API sessions. This action is recorded in the audit log.")
                : ft("users.reactivateDesc", "Reactivating restores sign-in access for this user. This action is recorded in the audit log.")}
            </p>
          </div>
        </div>

        {item.active && (
          <div className="flex items-start gap-2 rounded-[var(--ao-radius-sm)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-soft)] p-3 text-xs text-[var(--ao-danger-fg)]">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{ft("users.suspendSessionWarning", "Active sessions for {maskedEmail} will be terminated immediately upon confirmation.", { maskedEmail: String(item.maskedEmail) })}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor={`${prefix}status-reason-${item.id}`}
            className="block text-xs font-medium text-[var(--ao-ink)]"
          >{ft("users.auditReasonLabel", "Audit reason (minimum 5 characters)")}</label>
          <textarea
            id={`${prefix}status-reason-${item.id}`}
            data-testid={scope === 'inspector' ? 'inspector-status-reason' : `user-status-reason-${item.id}`}
            rows={2}
            maxLength={500}
            value={drawerReason}
            onChange={(e) => {
              setDrawerReason(e.target.value);
              if (drawerError) setDrawerError(null);
            }}
            placeholder={
              item.active
                ? ft("users.suspendReasonPlaceholder", "Enter reason for suspending this account...")
                : ft("users.reactivateReasonPlaceholder", "Enter reason for reactivating this account...")
            }
            className="ao-focus w-full px-3 py-2 text-xs rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]"
          />
          <p className="text-[11px] text-[var(--ao-muted)] ao-tabular">{ft("users.charCountProgress", "{count}/500 characters", { count: String(trimmedReasonLen) })}</p>
        </div>

        {drawerNeedsTotp && (
          <div className="space-y-1.5">
            <label
              htmlFor={`${prefix}status-totp-${item.id}`}
              className="block text-xs font-medium text-[var(--ao-ink)]"
            >
              {ft("users.mfaCodeLabel", "6-digit Authenticator Code (MFA Step-Up)")}
            </label>
            <input
              id={`${prefix}status-totp-${item.id}`}
              data-testid={scope === 'inspector' ? 'inspector-status-totp' : `user-status-totp-${item.id}`}
              type="text"
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              value={drawerTotpCode}
              onChange={(e) => setDrawerTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={ft("mfa.verifyTotpPlaceholder", "Enter 6-digit TOTP code")}
              className="ao-focus w-full min-h-11 px-3 py-2 font-mono text-xs rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]"
            />
          </div>
        )}

        {drawerError && (
          <div
            role="alert"
            data-testid={scope === 'inspector' ? 'inspector-status-error' : `user-status-error-${item.id}`}
            className="flex items-start gap-2 rounded-[var(--ao-radius-sm)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-soft)] p-3 text-xs text-[var(--ao-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{drawerError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            data-testid={scope === 'inspector' ? 'inspector-status-cancel' : `user-status-cancel-${item.id}`}
            disabled={drawerSubmitting}
            onClick={onCancel}
            className="min-h-11 text-xs"
          >{ft("users.cancelButton", "Cancel")}</Button>
          <Button
            type="button"
            variant={item.active ? 'danger' : 'primary'}
            data-testid={scope === 'inspector' ? 'inspector-status-confirm' : `user-status-confirm-${item.id}`}
            disabled={drawerSubmitting || trimmedReasonLen < 5}
            onClick={() => void handleConfirmStatusChange(item)}
            className="min-h-11 text-xs font-semibold"
          >
            {drawerSubmitting
              ? ft("users.applyingLabel", "Applying...")
              : item.active
                ? ft("users.confirmSuspendButton", "Confirm Suspend")
                : ft("users.confirmReactivateButton", "Confirm Reactivate")}
          </Button>
        </div>
      </div>
    );
  };

  const renderRoleForm = (
    item: ClientAdminUserItem,
    scope: 'inline' | 'inspector',
    onCancel: () => void
  ) => {
    const trimmedReasonLen = drawerReason.trim().length;
    const prefix = scope === 'inspector' ? 'inspector-' : '';
    return (
      <div className="space-y-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] p-4">
        <div>
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("users.changeRoleHeading", "Change Role for {displayName}", { displayName: String(item.displayName) })}</h3>
          <p className="text-xs text-[var(--ao-muted)] mt-0.5">
            {ft("users.currentRoleLabel", "Current role: {role} ({maskedEmail})", { role: item.role, maskedEmail: item.maskedEmail })}
          </p>
        </div>

        <div className="flex items-start gap-2 rounded-[var(--ao-radius-sm)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-soft)] p-3 text-xs text-[var(--ao-danger-fg)]">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{ft("users.roleChangeWarning", "Warning: changing a user's role immediately revokes all active cookie and API sessions. They must sign in again.")}</span>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${prefix}role-select-${item.id}`}
            className="block text-xs font-medium text-[var(--ao-ink)]"
          >{ft("users.newRoleLabel", "New Role")}</label>
          <select
            id={`${prefix}role-select-${item.id}`}
            data-testid={scope === 'inspector' ? 'inspector-role-select' : `user-role-select-${item.id}`}
            value={drawerRole}
            onChange={(e) => {
              setDrawerRole(e.target.value as ClientUserRole);
              if (drawerError) setDrawerError(null);
            }}
            className="ao-focus w-full sm:w-64 min-h-11 px-3 py-2 text-xs rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink)]"
          >
            {ALL_USER_ROLES.map((roleOpt) => (
              <option key={roleOpt} value={roleOpt}>
                {roleOpt}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${prefix}role-reason-${item.id}`}
            className="block text-xs font-medium text-[var(--ao-ink)]"
          >{ft("users.auditReasonLabel", "Audit reason (minimum 5 characters)")}</label>
          <textarea
            id={`${prefix}role-reason-${item.id}`}
            data-testid={scope === 'inspector' ? 'inspector-role-reason' : `user-role-reason-${item.id}`}
            rows={2}
            maxLength={500}
            value={drawerReason}
            onChange={(e) => {
              setDrawerReason(e.target.value);
              if (drawerError) setDrawerError(null);
            }}
            placeholder={ft("users.roleReasonPlaceholder", "Enter reason for changing this user's role...")}
            className="ao-focus w-full px-3 py-2 text-xs rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]"
          />
          <p className="text-[11px] text-[var(--ao-muted)] ao-tabular">{ft("users.charCountProgress", "{count}/500 characters", { count: String(trimmedReasonLen) })}</p>
        </div>

        {drawerNeedsTotp && (
          <div className="space-y-1.5">
            <label
              htmlFor={`${prefix}role-totp-${item.id}`}
              className="block text-xs font-medium text-[var(--ao-ink)]"
            >
              {ft("users.mfaCodeLabel", "6-digit Authenticator Code (MFA Step-Up)")}
            </label>
            <input
              id={`${prefix}role-totp-${item.id}`}
              data-testid={scope === 'inspector' ? 'inspector-role-totp' : `user-role-totp-${item.id}`}
              type="text"
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              value={drawerTotpCode}
              onChange={(e) => setDrawerTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={ft("mfa.verifyTotpPlaceholder", "Enter 6-digit TOTP code")}
              className="ao-focus w-full min-h-11 px-3 py-2 font-mono text-xs rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]"
            />
          </div>
        )}

        {drawerError && (
          <div
            role="alert"
            data-testid={scope === 'inspector' ? 'inspector-role-error' : `user-role-error-${item.id}`}
            className="flex items-start gap-2 rounded-[var(--ao-radius-sm)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-soft)] p-3 text-xs text-[var(--ao-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{drawerError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            data-testid={scope === 'inspector' ? 'inspector-role-cancel' : `user-role-cancel-${item.id}`}
            disabled={drawerSubmitting}
            onClick={onCancel}
            className="min-h-11 text-xs"
          >{ft("users.cancelButton", "Cancel")}</Button>
          <Button
            type="button"
            variant="primary"
            data-testid={scope === 'inspector' ? 'inspector-role-confirm' : `user-role-confirm-${item.id}`}
            disabled={
              drawerSubmitting ||
              trimmedReasonLen < 5 ||
              drawerRole === item.role
            }
            onClick={() => void handleConfirmRoleChange(item)}
            className="min-h-11 text-xs font-semibold"
          >
            {drawerSubmitting ? ft("users.updatingLabel", "Updating...") : ft("users.confirmRoleChangeButton", "Confirm Role Change")}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="user-directory-panel"
      className="space-y-6"
    >
      {/* Header and Title */}
      <SurfaceCard className="p-6 border border-[var(--ao-border)] bg-[var(--ao-surface)] shadow-[var(--ao-elevation-1)] rounded-[var(--ao-radius-lg)]">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-[var(--ao-primary)]" aria-hidden="true" />
              <h2 className="text-lg font-bold text-[var(--ao-ink)]">{ft("users.title", "Tenant User Directory")}</h2>
              {persistenceMode && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)]">
                  {persistenceMode}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--ao-muted)] max-w-2xl">{ft("users.subtitle", "Tenant-scoped directory with audited suspension, reactivation, and role controls. All email addresses are privacy-masked to prevent PII leakage. Zero credentials or security tokens are exposed.")}</p>
          </div>

          <div className="flex items-center gap-2">
            {onNavigateSessions && (
              <Button
                type="button"
                variant="secondary"
                data-testid="nav-to-active-sessions"
                onClick={onNavigateSessions}
                leftIcon={<Shield className="h-4 w-4" aria-hidden="true" />}
                className="min-h-11 text-xs"
              >{ft("users.activeSessionsNavButton", "Active Sessions")}</Button>
            )}
            <Button
              type="button"
              variant="secondary"
              data-testid="user-directory-refresh-btn"
              onClick={handleRefresh}
              disabled={loadingInitial || loadingMore}
              leftIcon={
                <RefreshCw
                  className={`h-4 w-4 ${loadingInitial ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              }
              className="min-h-11 text-xs"
            >{ft("users.refreshButton", "Refresh")}</Button>
          </div>
        </div>

        {/* Role Tabs */}
        <div
          role="tablist"
          aria-label={ft("users.roleTabsAriaLabel", "Filter directory by role")}
          className="mt-6 flex flex-wrap gap-2 border-b border-[var(--ao-border)] pb-3"
        >
          {roleTabItems.map((tabRole) => {
            const isSelected = roleFilter === tabRole;
            const count = countsByRole === null ? '—' : (countsByRole[tabRole] ?? '—');
            return (
              <button
                key={tabRole}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`role-tab-${tabRole.toLowerCase()}`}
                onClick={() => setRoleFilter(tabRole)}
                className={`ao-focus min-h-11 px-3.5 py-2 text-xs font-medium rounded-[var(--ao-radius-md)] transition-colors flex items-center gap-2 ${
                  isSelected
                    ? 'bg-[var(--ao-primary)] text-[var(--ao-primary-fg)] font-semibold shadow-[var(--ao-elevation-1)]'
                    : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)] hover:text-[var(--ao-ink)] border border-[var(--ao-border)]'
                }`}
              >
                <span>{roleLabels[tabRole]}</span>
                <span
                  data-testid={`role-count-${tabRole.toLowerCase()}`}
                  className={`px-1.5 py-0.5 rounded-full text-[10px] ao-tabular ${
                    isSelected
                      ? 'bg-[var(--ao-primary-fg)] text-[var(--ao-primary)] font-bold'
                      : 'bg-[var(--ao-surface)] text-[var(--ao-muted)] border border-[var(--ao-border)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Filters and Search Bar */}
        <div className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-8 relative">
            <label htmlFor="user-directory-search-input" className="sr-only">{ft("users.searchSrLabel", "Search users by name or email")}</label>
            <div className="relative">
              <Search
                className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--ao-muted)] pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="user-directory-search-input"
                type="text"
                data-testid="user-directory-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={ft("users.searchPlaceholder", "Search users by name or masked email prefix...")}
                className="ao-focus w-full min-h-11 pl-10 pr-4 py-2 text-xs rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)] transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label={ft("users.clearSearchAriaLabel", "Clear search")}
                  onClick={() => setSearchQuery('')}
                  className="ao-focus min-h-11 absolute right-2 top-1/2 -translate-y-1/2 px-2 text-[var(--ao-muted)] hover:text-[var(--ao-ink)]"
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          <div className="md:col-span-4 flex items-center gap-2">
            <Filter className="h-4 w-4 text-[var(--ao-muted)] shrink-0" aria-hidden="true" />
            <label htmlFor="user-directory-status-select" className="sr-only">{ft("users.statusFilterSrLabel", "Filter by account status")}</label>
            <select
              id="user-directory-status-select"
              data-testid="user-directory-status-filter"
              value={activeFilter}
              onChange={(e) => setActiveFilter(e.target.value as DirectoryActiveFilter)}
              className="ao-focus w-full min-h-11 px-3 py-2 text-xs rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-surface)] text-[var(--ao-ink)] transition-colors"
            >
              <option value="all">{ft("users.statusOptionAll", "Status: All Statuses")}</option>
              <option value="true">{ft("users.statusOptionActive", "Status: Active Only")}</option>
              <option value="false">{ft("users.statusOptionInactive", "Status: Inactive Only")}</option>
            </select>
          </div>
        </div>

        {/* Directory Summary Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
          <div className="flex items-center gap-3 text-xs">
            <span className="text-[var(--ao-ink)] font-semibold ao-tabular">
              {errorMessage || totalFiltered === null
                ? ft("users.summaryError", "Directory: —")
                : ft("users.summaryShowing", "Showing {shown} of {total} matching accounts", { shown: String(users.length), total: String(totalFiltered) })}
            </span>
            <span className="text-[var(--ao-muted)] hidden sm:inline">|</span>
            <span className="text-[var(--ao-muted)] ao-tabular">
              {errorMessage || countsByRole === null ? ft("users.summaryTenantUnknown", "Tenant Total: —") : ft("users.summaryTenantTotal", "Tenant Total: {total} registered users", { total: countsByRole.ALL })}
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs text-[var(--ao-muted)]">
            <ShieldAlert className="h-3.5 w-3.5 text-[var(--ao-warn-fg)]" aria-hidden="true" />
            <span>{ft("users.piiMaskingActiveBadge", "PII Masking Active")}</span>
          </div>
        </div>
      </SurfaceCard>

      {/* Action success banner */}
      {actionSuccess && (
        <SurfaceCard
          data-testid="user-directory-action-success"
          role="status"
          className="p-4 border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] rounded-[var(--ao-radius-lg)] flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--ao-success-fg)]">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionSuccess}</span>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setActionSuccess(null)}
            className="min-h-11 text-xs"
          >{ft("users.dismissButton", "Dismiss")}</Button>
        </SurfaceCard>
      )}

      {/* Error state */}
      {errorMessage && (
        <SurfaceCard
          data-testid="user-directory-error"
          role="alert"
          className="p-6 border border-[var(--ao-danger-border)] bg-[var(--ao-danger-soft)] rounded-[var(--ao-radius-lg)] text-center space-y-3"
        >
          <div className="flex items-center justify-center gap-2 text-[var(--ao-danger-fg)]">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            <h3 className="text-sm font-bold">{ft("users.dataUnavailable", "Data unavailable")}</h3>
          </div>
          <p className="text-xs text-[var(--ao-danger-fg)] max-w-md mx-auto">
            {errorMessage}
          </p>
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={handleRefresh}
              className="min-h-11 text-xs"
            >{ft("users.retryButton", "Retry")}</Button>
          </div>
        </SurfaceCard>
      )}

      {/* Loading Initial Skeleton */}
      {loadingInitial && !errorMessage && (
        <SurfaceCard className="p-6 border border-[var(--ao-border)] bg-[var(--ao-surface)] rounded-[var(--ao-radius-lg)] space-y-3">
          <div className="flex items-center justify-center gap-2 py-8 text-[var(--ao-muted)]">
            <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" />
            <span className="text-xs font-medium">{ft("users.loadingDirectory", "Loading user directory...")}</span>
          </div>
        </SurfaceCard>
      )}

      {/* Empty State */}
      {!loadingInitial && !errorMessage && users.length === 0 && (
        <SurfaceCard
          data-testid="user-directory-empty"
          className="p-12 border border-[var(--ao-border)] bg-[var(--ao-surface)] rounded-[var(--ao-radius-lg)] text-center space-y-3"
        >
          <User className="h-10 w-10 text-[var(--ao-muted)] mx-auto opacity-60" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("users.emptyHeading", "No matching users found")}</h3>
          <p className="text-xs text-[var(--ao-muted)] max-w-sm mx-auto">{ft("users.emptyBody", "No users in this tenant match the selected role ({roleLabel}), status, or search query.", { roleLabel: roleLabels[roleFilter] })}</p>
          {(roleFilter !== 'ALL' || activeFilter !== 'all' || searchQuery) && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setRoleFilter('ALL');
                setActiveFilter('all');
                setSearchQuery('');
              }}
              className="min-h-11 text-xs mt-2"
            >{ft("users.resetFiltersButton", "Reset all filters")}</Button>
          )}
        </SurfaceCard>
      )}

      {/* Directory Table / Cards */}
      {!loadingInitial && !errorMessage && users.length > 0 && (
        <div className="space-y-4">
          <SurfaceCard className="overflow-hidden border border-[var(--ao-border)] bg-[var(--ao-surface)] shadow-[var(--ao-elevation-1)] rounded-[var(--ao-radius-lg)]">
            <div role="region" aria-label={ft("users.title", "Tenant User Directory")} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)] font-medium">
                    <th scope="col" className="px-4 py-3">{ft("users.colUserDisplayName", "User & Display Name")}</th>
                    <th scope="col" className="px-4 py-3">{ft("users.colRole", "Role")}</th>
                    <th scope="col" className="px-4 py-3">{ft("users.colMaskedEmail", "Masked Email")}</th>
                    <th scope="col" className="px-4 py-3">{ft("users.colPropertyId", "Property ID")}</th>
                    <th scope="col" className="px-4 py-3">{ft("users.colStatus", "Status")}</th>
                    <th scope="col" className="px-4 py-3">{ft("users.colCreated", "Created")}</th>
                    <th scope="col" className="px-4 py-3 text-right">{ft("users.colActions", "Actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {users.map((item) => {
                    const isCurrentUser = Boolean(
                      authUser?.sub && authUser.sub.toLowerCase() === item.id.toLowerCase()
                    );
                    const isStatusDrawerOpen =
                      activeDrawer?.userId === item.id && activeDrawer.mode === 'status';
                    const isRoleDrawerOpen =
                      activeDrawer?.userId === item.id && activeDrawer.mode === 'role';
                    const isInspected = inspectedUserId === item.id;

                    return (
                      <React.Fragment key={item.id}>
                        <tr
                          data-testid={`user-row-${item.id}`}
                          onClick={(e) => openInspector(item, e.currentTarget)}
                          className={`cursor-pointer transition-colors ${
                            isInspected
                              ? 'bg-[var(--ao-petrol-tint)]'
                              : 'hover:bg-[var(--ao-tonal-soft)]'
                          }`}
                        >
                          <td className="px-4 py-3.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                data-testid={`user-inspect-btn-${item.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openInspector(item, e.currentTarget);
                                }}
                                aria-label={ft("users.inspectAccountAriaLabel", "Inspect account {displayName}", { displayName: String(item.displayName) })}
                                className="ao-focus text-left font-semibold text-[var(--ao-ink)] hover:underline rounded-[var(--ao-radius-sm)]"
                              >
                                {item.displayName}
                              </button>
                              {isCurrentUser && (
                                <span
                                  data-testid={`user-you-badge-${item.id}`}
                                  className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--ao-tonal-soft)] text-[var(--ao-primary)] border border-[var(--ao-border)]"
                                >{ft("users.youBadge", "You")}</span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-[var(--ao-muted)] ao-tabular">
                              {item.id}
                            </div>
                          </td>

                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <StatusPill tone={ROLE_TONES[item.role]} label={item.role} />
                          </td>

                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span
                              data-testid="user-masked-email"
                              className="font-mono text-xs text-[var(--ao-ink)] bg-[var(--ao-tonal-soft)] px-2 py-1 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] ao-tabular"
                            >
                              {item.maskedEmail}
                            </span>
                          </td>

                          <td className="px-4 py-3.5 whitespace-nowrap text-[var(--ao-muted)] font-mono text-[11px]">
                            {item.propertyId ? (
                              <div className="flex items-center gap-1">
                                <Building2 className="h-3 w-3 text-[var(--ao-muted)]" aria-hidden="true" />
                                <span>{item.propertyId}</span>
                              </div>
                            ) : (
                              <span className="text-[var(--ao-muted)]">—</span>
                            )}
                          </td>

                          <td className="px-4 py-3.5 whitespace-nowrap">
                            {item.active ? (
                              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--ao-success-fg)] font-medium">
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />{ft("users.statusActive", "Active")}</span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--ao-muted)] font-medium">
                                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />{ft("users.statusSuspended", "Suspended")}</span>
                            )}
                          </td>

                          <td className="px-4 py-3.5 whitespace-nowrap text-[var(--ao-muted)]">
                            <div className="flex items-center gap-1.5 ao-tabular">
                              <Calendar className="h-3.5 w-3.5 text-[var(--ao-muted)]" aria-hidden="true" />
                              <span>{formatUserCreatedDate(item.createdAt)}</span>
                            </div>
                          </td>

                          <td
                            className="px-4 py-3.5 whitespace-nowrap text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-end gap-2">
                              <Button
                                type="button"
                                variant="secondary"
                                data-testid={`user-action-status-${item.id}`}
                                disabled={isCurrentUser}
                                aria-disabled={isCurrentUser}
                                title={
                                  isCurrentUser
                                    ? ft("users.cannotSuspendSelfTitle", "You cannot suspend your own active account")
                                    : item.active
                                      ? ft("users.suspendAccountTitle", "Suspend user account")
                                      : ft("users.reactivateAccountTitle", "Reactivate user account")
                                }
                                onClick={() => openStatusDrawer(item)}
                                leftIcon={
                                  item.active ? (
                                    <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                                  ) : (
                                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  )
                                }
                                className="min-h-11 px-3 text-xs"
                              >
                                {item.active ? ft("users.suspendButton", "Suspend") : ft("users.reactivateButton", "Reactivate")}
                              </Button>

                              <Button
                                type="button"
                                variant="secondary"
                                data-testid={`user-action-role-${item.id}`}
                                disabled={isCurrentUser}
                                aria-disabled={isCurrentUser}
                                title={
                                  isCurrentUser
                                    ? ft("users.cannotChangeOwnRoleTitle", "You cannot change your own role")
                                    : ft("users.changeUserRoleTitle", "Change user role")
                                }
                                onClick={() => openRoleDrawer(item)}
                                leftIcon={<UserCog className="h-3.5 w-3.5" aria-hidden="true" />}
                                className="min-h-11 px-3 text-xs"
                              >{ft("users.changeRoleButton", "Change Role")}</Button>
                            </div>
                          </td>
                        </tr>

                        {isStatusDrawerOpen && (
                          <tr
                            data-testid={`user-status-drawer-${item.id}`}
                            className="bg-[var(--ao-tonal-soft)]"
                          >
                            <td colSpan={7} className="px-4 py-4">
                              <div className="max-w-2xl">
                                {renderStatusForm(item, 'inline', closeDrawer)}
                              </div>
                            </td>
                          </tr>
                        )}

                        {isRoleDrawerOpen && (
                          <tr
                            data-testid={`user-role-drawer-${item.id}`}
                            className="bg-[var(--ao-tonal-soft)]"
                          >
                            <td colSpan={7} className="px-4 py-4">
                              <div className="max-w-2xl">
                                {renderRoleForm(item, 'inline', closeDrawer)}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SurfaceCard>

          {/* Load More Pagination */}
          {nextCursor && (
            <div className="flex justify-center pt-2">
              <Button
                type="button"
                variant="secondary"
                data-testid="user-directory-load-more"
                onClick={handleLoadMore}
                disabled={loadingMore}
                leftIcon={
                  loadingMore ? (
                    <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : undefined
                }
                className="min-h-11 px-6 text-xs font-semibold"
              >
                {loadingMore ? ft("users.loadingMoreUsers", "Loading more users...") : ft("users.loadMoreUsersButton", "Load More Users")}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Right-Side Account Inspector Drawer */}
      {inspectedUser && (() => {
        const isInspectedSelf = Boolean(
          authUser?.sub && authUser.sub.toLowerCase() === inspectedUser.id.toLowerCase()
        );
        return (
          <div
            className="fixed inset-0 z-50 flex justify-end bg-black/50"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeInspector();
            }}
          >
            <div
              ref={inspectorDialogRef}
              role="dialog"
              aria-modal="true"
              aria-label={ft("users.inspectorAriaLabel", "Account inspector for {displayName}", { displayName: String(inspectedUser.displayName) })}
              data-testid="user-inspector-drawer"
              className="w-full max-w-md h-full bg-[var(--ao-surface)] border border-[var(--ao-border)] shadow-[var(--ao-elevation-4)] flex flex-col overflow-hidden"
            >
              <header className="px-5 py-4 border-b border-[var(--ao-border)] flex items-start justify-between gap-3 bg-[var(--ao-surface)]">
                <div className="min-w-0 space-y-1.5">
                  <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">{ft("users.inspectorHeading", "Account Inspector")}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-[var(--ao-ink)] min-w-0 break-words">
                      {inspectedUser.displayName}
                    </h2>
                    {isInspectedSelf && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--ao-tonal-soft)] text-[var(--ao-primary)] border border-[var(--ao-border)]">{ft("users.youBadge", "You")}</span>
                    )}
                    <StatusPill tone={ROLE_TONES[inspectedUser.role]} label={inspectedUser.role} />
                  </div>
                </div>
                <button
                  ref={inspectorCloseBtnRef}
                  type="button"
                  data-testid="user-inspector-close"
                  aria-label={ft("users.closeInspectorAriaLabel", "Close account inspector")}
                  disabled={drawerSubmitting}
                  onClick={closeInspector}
                  className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11 rounded-[var(--ao-radius-sm)] text-[var(--ao-muted)] hover:bg-[var(--ao-tonal-soft)] hover:text-[var(--ao-ink)] shrink-0"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </header>

              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                <dl className="divide-y divide-[var(--ao-border)] rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-xs">
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[var(--ao-muted)]">{ft("users.colStatus", "Status")}</dt>
                    <dd>
                      {inspectedUser.active ? (
                        <span className="inline-flex items-center gap-1.5 text-[var(--ao-success-fg)] font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />{ft("users.statusActive", "Active")}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[var(--ao-muted)] font-semibold">
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />{ft("users.statusSuspended", "Suspended")}</span>
                      )}
                    </dd>
                  </div>
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[var(--ao-muted)]">{ft("users.colMaskedEmail", "Masked Email")}</dt>
                    <dd className="font-mono text-[var(--ao-ink)] ao-tabular break-all text-right">
                      {inspectedUser.maskedEmail}
                    </dd>
                  </div>
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[var(--ao-muted)]">{ft("users.inspectorUserIdLabel", "User ID")}</dt>
                    <dd className="font-mono text-[11px] text-[var(--ao-ink)] ao-tabular break-all text-right">
                      {inspectedUser.id}
                    </dd>
                  </div>
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[var(--ao-muted)]">{ft("users.colPropertyId", "Property ID")}</dt>
                    <dd className="font-mono text-[11px] text-[var(--ao-ink)] ao-tabular break-all text-right">
                      {inspectedUser.propertyId ?? '—'}
                    </dd>
                  </div>
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[var(--ao-muted)]">{ft("users.colCreated", "Created")}</dt>
                    <dd className="text-[var(--ao-ink)] ao-tabular">
                      {formatUserCreatedDate(inspectedUser.createdAt)}
                    </dd>
                  </div>
                </dl>

                <div className="flex items-start gap-2 rounded-[var(--ao-radius-sm)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 text-[11px] text-[var(--ao-muted)]">
                  <ShieldAlert className="h-3.5 w-3.5 text-[var(--ao-warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{ft("users.inspectorPrivacyNotice", "Privacy masking active — zero raw emails, password hashes, or tokens are exposed in this inspector.")}</span>
                </div>

                {inspectorMode === 'overview' && (
                  <div className="space-y-2.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">{ft("users.inspectorQuickActionsHeading", "Quick Actions")}</h3>
                    <div className="grid grid-cols-1 gap-2">
                      <Button
                        type="button"
                        variant={inspectedUser.active ? 'danger' : 'primary'}
                        data-testid="inspector-action-status"
                        disabled={isInspectedSelf}
                        aria-disabled={isInspectedSelf}
                        title={
                          isInspectedSelf
                            ? ft("users.cannotSuspendSelfTitle", "You cannot suspend your own active account")
                            : inspectedUser.active
                              ? ft("users.suspendAccountTitle", "Suspend user account")
                              : ft("users.reactivateAccountTitle", "Reactivate user account")
                        }
                        onClick={() => {
                          setDrawerError(null);
                          setDrawerReason('');
                          setDrawerTotpCode('');
                          setDrawerNeedsTotp(false);
                          setInspectorMode('status');
                        }}
                        leftIcon={
                          inspectedUser.active ? (
                            <UserX className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <UserCheck className="h-4 w-4" aria-hidden="true" />
                          )
                        }
                        className="min-h-11 w-full text-xs font-semibold"
                      >
                        {inspectedUser.active ? ft("users.suspendAccountButton", "Suspend Account") : ft("users.reactivateAccountButton", "Reactivate Account")}
                      </Button>

                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="inspector-action-role"
                        disabled={isInspectedSelf}
                        aria-disabled={isInspectedSelf}
                        title={
                          isInspectedSelf
                            ? ft("users.cannotChangeOwnRoleTitle", "You cannot change your own role")
                            : ft("users.changeUserRoleTitle", "Change user role")
                        }
                        onClick={() => {
                          setDrawerError(null);
                          setDrawerReason('');
                          setDrawerTotpCode('');
                          setDrawerNeedsTotp(false);
                          setDrawerRole(inspectedUser.role);
                          setInspectorMode('role');
                        }}
                        leftIcon={<UserCog className="h-4 w-4" aria-hidden="true" />}
                        className="min-h-11 w-full text-xs font-semibold"
                      >{ft("users.changeRoleButton", "Change Role")}</Button>

                      {onNavigateSessions && (
                        <Button
                          type="button"
                          variant="secondary"
                          data-testid="inspector-action-sessions"
                          onClick={() => {
                            setInspectedUserId(null);
                            setInspectorMode('overview');
                            setDrawerReason('');
                            setDrawerError(null);
                            inspectorTriggerRef.current = null;
                            onNavigateSessions();
                          }}
                          leftIcon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
                          className="min-h-11 w-full text-xs font-semibold"
                        >{ft("users.viewActiveSessionsButton", "View Active Sessions")}</Button>
                      )}
                    </div>
                    {isInspectedSelf && (
                      <p className="text-[11px] text-[var(--ao-muted)]">{ft("users.selfLockoutNotice", "Self-lockout protection prevents suspending or changing the role of your own active account.")}</p>
                    )}
                  </div>
                )}

                {inspectorMode === 'status' &&
                  renderStatusForm(inspectedUser, 'inspector', () => {
                    if (drawerSubmitting) return;
                    setDrawerError(null);
                    setDrawerReason('');
                    setDrawerTotpCode('');
                    setDrawerNeedsTotp(false);
                    setInspectorMode('overview');
                  })}

                {inspectorMode === 'role' &&
                  renderRoleForm(inspectedUser, 'inspector', () => {
                    if (drawerSubmitting) return;
                    setDrawerError(null);
                    setDrawerReason('');
                    setDrawerTotpCode('');
                    setDrawerNeedsTotp(false);
                    setInspectorMode('overview');
                  })}
              </div>

              <footer className="px-5 py-3 border-t border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex items-center justify-between gap-2 text-[11px] text-[var(--ao-muted)]">
                <span className="font-mono">{ft("users.escToCloseHint", "Esc to close")}</span>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={drawerSubmitting}
                  onClick={closeInspector}
                  className="min-h-11 text-xs"
                >{ft("users.closeButton", "Close")}</Button>
              </footer>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
