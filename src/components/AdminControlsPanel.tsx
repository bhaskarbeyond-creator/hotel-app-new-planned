import { useFeatureText } from '../i18n/useFeatureText';
/**
 * AtithiOps V14.72.0 — Wave U Granular ADMIN Controls Panel
 * Covers `O-01` Tenant Lifecycle, Maker-Checker Feature Flags, and read-only Control Audit Log.
 *
 * Security & Accessibility Invariants:
 *   - Light-mode enterprise UI only (NO dark mode).
 *   - Strictly ADMIN-only endpoints; honest maker-checker notice ("No self-approval").
 *   - NO runtime RBAC editor, NO SUPER_ADMIN break-glass.
 *   - WCAG 2.1 AA: roving `tabIndex`, `aria-controls`, `role="tabpanel"`, `aria-labelledby`,
 *     keyboard arrow/Home/End navigation, `min-h-11` (44px) touch targets, `role="status"` / `role="alert"`.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Flag,
  History,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import { ADMIN_CONTROL_PLACEHOLDERS, canAccessAdminControlTab } from '../domain/v4AdminGuards';
import {
  Button,
  MakerCheckerDiffCard,
  MaskedIdentifierChip,
  StatusPill,
  SurfaceCard,
  type StatusPillTone,
} from '../ui';

export type AdminControlsTabId = 'tenants' | 'flags' | 'audit';

export interface AdminControlsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: AdminControlsTabId;
}

interface TenantRecord {
  id: string;
  tenantCode: string;
  displayName: string;
  businessType: 'HOTEL' | 'BANQUET' | 'CATERER' | 'EVENT_COMPANY' | 'AGENCY';
  status: 'PROVISIONED' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  reason: string;
  rowVersion: number;
  updatedAt: string;
}

interface FeatureFlagRecord {
  id: string;
  flagKey: string;
  enabled: boolean;
  pendingEnabled: boolean | null;
  changeStatus: 'STABLE' | 'PENDING_APPROVAL';
  requestedBy: string | null;
  approvedBy: string | null;
  reason: string;
  rowVersion: number;
  updatedAt: string;
}

interface AuditLogRecord {
  id: string;
  entityType: 'TENANT_LIFECYCLE' | 'FEATURE_FLAG';
  entityId: string;
  action: string;
  actorUserId: string;
  reason: string;
  createdAt: string;
}

const TABS: Array<{ id: AdminControlsTabId; label: string }> = [
  { id: 'tenants', label: 'Tenants' },
  { id: 'flags', label: 'Feature Flags' },
  { id: 'audit', label: 'Audit Log' },
];

const BUSINESS_TYPES: Array<TenantRecord['businessType']> = [
  'HOTEL',
  'BANQUET',
  'CATERER',
  'EVENT_COMPANY',
  'AGENCY',
];

const NEXT_STATUSES: Record<TenantRecord['status'], Array<TenantRecord['status']>> = {
  PROVISIONED: ['ACTIVE', 'ARCHIVED'],
  ACTIVE: ['SUSPENDED', 'ARCHIVED'],
  SUSPENDED: ['ACTIVE', 'ARCHIVED'],
  ARCHIVED: [],
};

const TENANT_STATUS_TONE: Record<TenantRecord['status'], StatusPillTone> = {
  PROVISIONED: 'petrol',
  ACTIVE: 'success',
  SUSPENDED: 'warn',
  ARCHIVED: 'neutral',
};

const FIELD_CLASS =
  'ao-focus w-full min-h-11 px-3 py-2 text-xs bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] text-[var(--ao-ink)] placeholder:text-[var(--ao-muted)]';

async function apiJson<T>(
  path: string,
  _token: string,
  opts: { method?: string; body?: unknown } = {}
): Promise<{ ok: true; data: T } | { ok: false; code: string; error: string }> {
  const method = opts.method ?? 'GET';
  const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const headers = buildCookieRequestHeaders({
    method,
    includeCsrf: method.toUpperCase() !== 'GET',
    hasJsonBody: opts.body !== undefined,
  });
  const res = await fetch(path, {
    method,
    credentials: 'include',
    headers,
    body: payload,
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    data?: T;
    code?: string;
    error?: string;
  };
  if (!res.ok || !json.ok || json.data === undefined) {
    return {
      ok: false,
      code: json.code ?? `HTTP_${res.status}`,
      error: json.error ?? 'Request failed',
    };
  }
  return { ok: true, data: json.data };
}

function maskActorRef(raw: string | null | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return '••••';
  if (value.length <= 8) return `${value.slice(0, 2)}••${value.slice(-2)}`;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export default function AdminControlsPanel({
  authToken,
  authUser,
  initialTab = 'tenants',
}: AdminControlsPanelProps) {
  const ft = useFeatureText();
  const [activeTab, setActiveTab] = useState<AdminControlsTabId>(initialTab);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [flags, setFlags] = useState<FeatureFlagRecord[]>([]);
  const [auditRows, setAuditRows] = useState<AuditLogRecord[]>([]);

  // Provision tenant form
  const [tenantCode, setTenantCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [businessType, setBusinessType] = useState<TenantRecord['businessType']>('HOTEL');
  const [tenantReason, setTenantReason] = useState('');

  // Propose flag form
  const [flagKey, setFlagKey] = useState('');
  const [pendingEnabled, setPendingEnabled] = useState(true);
  const [flagReason, setFlagReason] = useState('');

  const tabRefs = useRef<Partial<Record<AdminControlsTabId, HTMLButtonElement | null>>>({});
  const isAdmin = canAccessAdminControlTab(authUser);

  const selectTabWithFocus = (nextId: AdminControlsTabId) => {
    setActiveTab(nextId);
    setStatusMsg(null);
    setErrorMsg(null);
    tabRefs.current[nextId]?.focus();
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      selectTabWithFocus(TABS[nextIdx].id);
    }
  };

  const loadActiveTab = useCallback(async () => {
    if (!isAdmin) return;
    const reqToken = authToken ?? '';
    setBusy(true);
    setErrorMsg(null);
    try {
      if (activeTab === 'tenants') {
        const res = await apiJson<{ items: TenantRecord[] }>('/api/wave-u/admin/tenants', reqToken);
        if (res.ok) setTenants(res.data.items);
        else setErrorMsg(`${res.code}: ${res.error}`);
      } else if (activeTab === 'flags') {
        const res = await apiJson<{ items: FeatureFlagRecord[] }>('/api/wave-u/admin/feature-flags', reqToken);
        if (res.ok) setFlags(res.data.items);
        else setErrorMsg(`${res.code}: ${res.error}`);
      } else {
        const res = await apiJson<{ items: AuditLogRecord[] }>('/api/wave-u/admin/control-audit', reqToken);
        if (res.ok) setAuditRows(res.data.items);
        else setErrorMsg(`${res.code}: ${res.error}`);
      }
    } finally {
      setBusy(false);
    }
  }, [activeTab, authToken, isAdmin]);

  useEffect(() => {
    void loadActiveTab();
  }, [loadActiveTab]);

  const handleProvisionTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const reqToken = authToken ?? '';
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiJson<{ item: TenantRecord }>('/api/wave-u/admin/tenants', reqToken, {
        method: 'POST',
        body: {
          tenantCode: tenantCode.trim().toUpperCase(),
          displayName: displayName.trim(),
          businessType,
          reason: tenantReason.trim(),
        },
      });
      if (!res.ok) {
        setErrorMsg(`${res.code}: ${res.error}`);
      } else {
        setStatusMsg(ft("adminControls.provisionedTenantNotice", "Provisioned tenant {tenantCode} (v{rowVersion}).", { tenantCode: String(res.data.item.tenantCode), rowVersion: String(res.data.item.rowVersion) }));
        setTenantCode('');
        setDisplayName('');
        setTenantReason('');
        await loadActiveTab();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTransitionTenant = async (
    record: TenantRecord,
    nextStatus: TenantRecord['status']
  ) => {
    if (!isAdmin) return;
    const reqToken = authToken ?? '';
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiJson<{ item: TenantRecord }>(
        `/api/wave-u/admin/tenants/${record.id}/status`,
        reqToken,
        {
          method: 'PATCH',
          body: {
            status: nextStatus,
            expectedRowVersion: record.rowVersion,
            reason: `Admin transition from ${record.status} to ${nextStatus}`,
          },
        }
      );
      if (!res.ok) setErrorMsg(`${res.code}: ${res.error}`);
      else {
        setStatusMsg(ft("adminControls.updatedTenantStatusNotice", "Updated {tenantCode} to {status} (v{rowVersion}).", { tenantCode: String(res.data.item.tenantCode), status: String(res.data.item.status), rowVersion: String(res.data.item.rowVersion) }));
        await loadActiveTab();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleProposeFlag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const reqToken = authToken ?? '';
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiJson<{ item: FeatureFlagRecord }>(
        '/api/wave-u/admin/feature-flags/propose',
        reqToken,
        {
          method: 'POST',
          body: {
            flagKey: flagKey.trim().toLowerCase(),
            pendingEnabled,
            reason: flagReason.trim(),
          },
        }
      );
      if (!res.ok) setErrorMsg(`${res.code}: ${res.error}`);
      else {
        setStatusMsg(
          ft("adminControls.proposedFlagNotice", "Proposed {flagKey} -> {pendingEnabled} (awaiting second ADMIN).", { flagKey: String(res.data.item.flagKey), pendingEnabled: String(String(res.data.item.pendingEnabled)) })
        );
        setFlagKey('');
        setFlagReason('');
        await loadActiveTab();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDecideFlag = async (
    flag: FeatureFlagRecord,
    decision: 'APPROVE' | 'REJECT'
  ) => {
    if (!isAdmin) return;
    const reqToken = authToken ?? '';
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiJson<{ item: FeatureFlagRecord }>(
        `/api/wave-u/admin/feature-flags/${flag.id}/decide`,
        reqToken,
        {
          method: 'POST',
          body: {
            decision,
            expectedRowVersion: flag.rowVersion,
            reason: `Second ADMIN ${decision.toLowerCase()} decision`,
          },
        }
      );
      if (!res.ok) setErrorMsg(`${res.code}: ${res.error}`);
      else {
        setStatusMsg(
          ft("adminControls.decidedFlagNotice", "{decisionVerb} {flagKey} (enabled: {enabled}).", { decisionVerb: String(decision === 'APPROVE' ? 'Approved' : 'Rejected'), flagKey: String(res.data.item.flagKey), enabled: String(String(res.data.item.enabled)) })
        );
        await loadActiveTab();
      }
    } finally {
      setBusy(false);
    }
  };

  const pendingFlags = flags.filter((f) => f.changeStatus === 'PENDING_APPROVAL');

  return (
    <SurfaceCard
      as="section"
      elevation={1}
      padding="md"
      aria-label={ft("adminControls.sectionAriaLabel", "Wave U Admin Controls")}
      data-testid="admin-controls-panel"
      className="space-y-4 min-w-0"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="h-5 w-5 text-[var(--ao-petrol)] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">{ft("adminControls.eyebrow", "Operator HQ · Tenant Lifecycle & Feature Flags")}</span>
            <h3 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">{ft("adminControls.title", "Tenant Lifecycle & Governance Controls")}</h3>
          </div>
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={!isAdmin || busy}
          onClick={() => void loadActiveTab()}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          className="text-xs px-3"
        >{ft("adminControls.refreshButton", "Refresh")}</Button>
      </div>

      {/* Honest Maker-Checker Notice */}
      <div className="flex items-start gap-2 px-3 py-2.5 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          <strong>{ft("adminControls.makerCheckerPrefix", "Maker-checker enforced:")}</strong> {ft("adminControls.makerCheckerBody", "Proposing a feature flag never flips it immediately. A second ADMIN must approve or reject (self-approval returns 403 SELF_APPROVAL_FORBIDDEN). No runtime RBAC editor or break-glass override exists.")}
        </p>
      </div>

      {/* Keyboard-accessible tab strip */}
      <div
        role="tablist"
        aria-label={ft("adminControls.tabsAriaLabel", "Admin control sections")}
        className="flex flex-wrap gap-1.5 border-b border-[var(--ao-border)] pb-3"
      >
        {TABS.map((t, idx) => {
          const selected = activeTab === t.id;
          return (
            <button
              key={t.id}
              id={`wu-tab-${t.id}`}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`wu-panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              onClick={() => {
                setActiveTab(t.id);
                setStatusMsg(null);
                setErrorMsg(null);
              }}
              className={`ao-focus min-h-11 px-3 py-2 text-xs font-medium rounded-[var(--ao-radius-md)] border transition-colors ${
                selected
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              {t.id === 'tenants' ? ft("adminControls.tabTenants", "Tenants") : t.id === 'flags' ? ft("adminControls.tabFeatureFlags", "Feature Flags") : ft("adminControls.tabAuditLog", "Audit Log")}
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div
          role="status"
          className="flex items-center gap-2 px-3 py-2.5 bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-success-fg)]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 px-3 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!authUser ? (
        <p className="text-xs text-[var(--ao-muted)]">{ft("adminControls.signInAsAdminNotice", "Sign in as an ADMIN to manage tenant lifecycle and feature flags.")}</p>
      ) : !isAdmin ? (
        <p className="text-xs text-[var(--ao-danger-fg)]">
          {ft("adminControls.accessRestrictedNotice", "Access restricted: active role is {role}. ADMIN required.", { role: authUser.role })}
        </p>
      ) : (
        <div
          id={`wu-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`wu-tab-${activeTab}`}
          className="space-y-4"
        >
          {activeTab === 'tenants' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => void handleProvisionTenant(e)}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]"
              >
                <div className="space-y-1">
                  <label htmlFor="wu-tenant-code" className="block text-xs font-medium text-[var(--ao-ink-soft)]">{ft("adminControls.tenantCodeLabel", "Tenant Code")}</label>
                  <input
                    id="wu-tenant-code"
                    required
                    value={tenantCode}
                    onChange={(e) => setTenantCode(e.target.value)}
                    placeholder={ADMIN_CONTROL_PLACEHOLDERS.tenantCode}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-tenant-name" className="block text-xs font-medium text-[var(--ao-ink-soft)]">{ft("adminControls.displayNameLabel", "Display Name")}</label>
                  <input
                    id="wu-tenant-name"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={ADMIN_CONTROL_PLACEHOLDERS.displayName}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-business-type" className="block text-xs font-medium text-[var(--ao-ink-soft)]">{ft("adminControls.businessTypeLabel", "Business Type")}</label>
                  <select
                    id="wu-business-type"
                    value={businessType}
                    onChange={(e) => setBusinessType(e.target.value as TenantRecord['businessType'])}
                    className={FIELD_CLASS}
                  >
                    {BUSINESS_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {bt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-tenant-reason" className="block text-xs font-medium text-[var(--ao-ink-soft)]">{ft("adminControls.reasonLabel", "Reason")}</label>
                  <input
                    id="wu-tenant-reason"
                    required
                    value={tenantReason}
                    onChange={(e) => setTenantReason(e.target.value)}
                    placeholder={ADMIN_CONTROL_PLACEHOLDERS.tenantReason}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <Button
                    type="submit"
                    disabled={busy}
                    leftIcon={<Building2 className="h-3.5 w-3.5" />}
                    className="text-xs px-4"
                  >{ft("adminControls.provisionTenantButton", "Provision Tenant")}</Button>
                </div>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink-soft)]">
                <span>
                  <strong>{ft("adminControls.zeroHardDeletesPrefix", "Zero hard deletes:")}</strong> Tenants transition strictly through <span className="font-mono">PROVISIONED → ACTIVE → SUSPENDED / ARCHIVED</span> with full audit trail.
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusPill tone="success" label={ft("adminControls.statusActivePill", "ACTIVE")} mono />
                  <StatusPill tone="warn" label={ft("adminControls.statusSuspendedPill", "SUSPENDED")} mono />
                  <StatusPill tone="neutral" label={ft("adminControls.statusArchivedPill", "ARCHIVED")} mono />
                </div>
              </div>

              <div role="region" aria-label={ft("adminControls.tabTenants", "Tenants")} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)] border-b border-[var(--ao-border)]">
                    <tr>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colTenantCode", "Code")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colTenantName", "Name")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colTenantType", "Type")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colTenantStatus", "Status")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colTenantVersion", "Ver")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colTenantTransitions", "Transitions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ao-border)]">
                    {tenants.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-4 text-center text-[var(--ao-muted)]">{ft("adminControls.tenantsEmpty", "No tenant lifecycle records yet.")}</td>
                      </tr>
                    ) : (
                      tenants.map((t) => (
                        <tr key={t.id}>
                          <td className="px-3 py-2 font-mono text-[var(--ao-ink)]">{t.tenantCode}</td>
                          <td className="px-3 py-2 text-[var(--ao-ink)]">{t.displayName}</td>
                          <td className="px-3 py-2 text-[var(--ao-muted)]">{t.businessType}</td>
                          <td className="px-3 py-2">
                            <StatusPill tone={TENANT_STATUS_TONE[t.status]} label={t.status} mono />
                          </td>
                          <td className="px-3 py-2 font-mono ao-tabular text-[var(--ao-muted)]">v{t.rowVersion}</td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1.5">
                              {NEXT_STATUSES[t.status].length === 0 ? (
                                <span className="text-[var(--ao-muted)]">{ft("adminControls.terminalStatusLabel", "Terminal")}</span>
                              ) : (
                                NEXT_STATUSES[t.status].map((next) => (
                                  <button
                                    key={next}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleTransitionTenant(t, next)}
                                    className="ao-focus min-h-11 px-2.5 py-1 text-[11px] font-medium text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-sm)] hover:bg-[var(--ao-hover-tint)] disabled:opacity-50"
                                  >
                                    {next}
                                  </button>
                                ))
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'flags' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => void handleProposeFlag(e)}
                className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]"
              >
                <div className="space-y-1">
                  <label htmlFor="wu-flag-key" className="block text-xs font-medium text-[var(--ao-ink-soft)]">{ft("adminControls.flagKeyLabel", "Flag Key")}</label>
                  <input
                    id="wu-flag-key"
                    required
                    value={flagKey}
                    onChange={(e) => setFlagKey(e.target.value)}
                    placeholder={ft("adminControls.flagKeyPlaceholder", "gate_qr_offline_mode")}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-flag-target" className="block text-xs font-medium text-[var(--ao-ink-soft)]">{ft("adminControls.proposedStateLabel", "Proposed State")}</label>
                  <select
                    id="wu-flag-target"
                    value={pendingEnabled ? 'true' : 'false'}
                    onChange={(e) => setPendingEnabled(e.target.value === 'true')}
                    className={FIELD_CLASS}
                  >
                    <option value="true">{ft("adminControls.optionEnabled", "Enabled (true)")}</option>
                    <option value="false">{ft("adminControls.optionDisabled", "Disabled (false)")}</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-flag-reason" className="block text-xs font-medium text-[var(--ao-ink-soft)]">{ft("adminControls.reasonLabel", "Reason")}</label>
                  <input
                    id="wu-flag-reason"
                    required
                    value={flagReason}
                    onChange={(e) => setFlagReason(e.target.value)}
                    placeholder={ADMIN_CONTROL_PLACEHOLDERS.flagReason}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="sm:col-span-3">
                  <Button
                    type="submit"
                    disabled={busy}
                    leftIcon={<Flag className="h-3.5 w-3.5" />}
                    className="text-xs px-4"
                  >{ft("adminControls.proposeFlagButton", "Propose Flag Change")}</Button>
                </div>
              </form>

              {pendingFlags.length > 0 && (
                <div className="space-y-3" aria-label={ft("adminControls.pendingFlagReviewsAriaLabel", "Pending maker-checker flag reviews")}>
                  {pendingFlags.map((f) => {
                    const isMaker = Boolean(
                      authUser?.sub &&
                        f.requestedBy &&
                        authUser.sub.toLowerCase() === f.requestedBy.toLowerCase()
                    );
                    return (
                      <MakerCheckerDiffCard
                        key={`diff-${f.id}`}
                        title={ft("adminControls.featureFlagCardTitle", "Feature Flag: {flagKey}", { flagKey: String(f.flagKey) })}
                        referenceId={`FLAG v${f.rowVersion} · ${f.id.slice(0, 8)}`}
                        statusLabel={isMaker ? ft("adminControls.selfApprovalBlockedStatus", "SELF-APPROVAL BLOCKED") : ft("adminControls.pendingApprovalStatus", "PENDING_APPROVAL")}
                        statusTone={isMaker ? 'danger' : 'warn'}
                        makerLabel={
                          isMaker
                            ? `${maskActorRef(f.requestedBy)} (You)`
                            : maskActorRef(f.requestedBy)
                        }
                        checkerLabel={
                          isMaker ? ft("adminControls.checkerSecondAdminRequired", "Second ADMIN required") : ft("adminControls.checkerEligible", "Eligible (distinct ADMIN)")
                        }
                        reason={f.reason}
                        diffs={[
                          {
                            field: 'enabled',
                            before: String(f.enabled),
                            after: f.pendingEnabled === null ? '—' : String(f.pendingEnabled),
                          },
                        ]}
                        footer={
                          <div className="w-full space-y-2.5">
                            {isMaker ? (
                              <div
                                role="note"
                                className="flex items-start gap-2 px-3 py-2 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
                              >
                                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                                <span>
                                  <strong>{ft("adminControls.cannotApproveMakerPrefix", "Cannot Approve (Maker-Checker):")}</strong> {ft("adminControls.cannotApproveMakerBody", "You requested this change. A second ADMIN must approve it (403 SELF_APPROVAL_FORBIDDEN).")}
                                </span>
                              </div>
                            ) : (
                              <p className="text-[11px] text-[var(--ao-muted)]">
                                {ft("adminControls.secondAdminSatisfied", "Second ADMIN verification satisfied — review diff before approving.")}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={busy || isMaker}
                                title={
                                  isMaker
                                    ? ft("adminControls.selfApproveTitle", "Maker-Checker: requester cannot self-approve (403 SELF_APPROVAL_FORBIDDEN)")
                                    : undefined
                                }
                                onClick={() => void handleDecideFlag(f, 'APPROVE')}
                                className="ao-focus min-h-11 px-3 py-1.5 text-xs font-semibold text-[var(--ao-success-fg)] bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-tonal)] disabled:opacity-50"
                              >
                                {isMaker ? ft("adminControls.approveBlockedMakerButton", "Approve Blocked (Maker)") : ft("adminControls.approveButton", "Approve")}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDecideFlag(f, 'REJECT')}
                                className="ao-focus min-h-11 px-3 py-1.5 text-xs font-semibold text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-tonal)] disabled:opacity-50"
                              >{ft("adminControls.rejectButton", "Reject")}</button>
                            </div>
                          </div>
                        }
                      />
                    );
                  })}
                </div>
              )}

              <div role="region" aria-label={ft("adminControls.tabFeatureFlags", "Feature Flags")} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]">
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead className="bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)] border-b border-[var(--ao-border)]">
                    <tr>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.flagKeyLabel", "Flag Key")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colEnabled", "Enabled")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colTenantStatus", "Status")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colPending", "Pending")}</th>
                      <th className="px-3 py-2 font-medium">{ft("adminControls.colMakerChecker", "Maker-Checker")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ao-border)]">
                    {flags.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-[var(--ao-muted)]">{ft("adminControls.flagsEmpty", "No feature flags proposed yet.")}</td>
                      </tr>
                    ) : (
                      flags.map((f) => (
                        <tr key={f.id}>
                          <td className="px-3 py-2 font-mono text-[var(--ao-ink)]">{f.flagKey}</td>
                          <td className="px-3 py-2 font-mono text-[var(--ao-ink)]">{String(f.enabled)}</td>
                          <td className="px-3 py-2">
                            <StatusPill
                              tone={f.changeStatus === 'PENDING_APPROVAL' ? 'warn' : 'success'}
                              label={f.changeStatus}
                              mono
                            />
                          </td>
                          <td className="px-3 py-2 font-mono text-[var(--ao-muted)]">
                            {f.pendingEnabled === null ? '—' : String(f.pendingEnabled)}
                          </td>
                          <td className="px-3 py-2">
                            {f.changeStatus === 'PENDING_APPROVAL' ? (() => {
                              const isMakerRow = Boolean(
                                authUser?.sub &&
                                  f.requestedBy &&
                                  authUser.sub.toLowerCase() === f.requestedBy.toLowerCase()
                              );
                              return (
                                <div className="flex flex-wrap gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busy || isMakerRow}
                                    title={
                                      isMakerRow
                                        ? ft("adminControls.selfApproveTitle", "Maker-Checker: requester cannot self-approve (403 SELF_APPROVAL_FORBIDDEN)")
                                        : undefined
                                    }
                                    onClick={() => void handleDecideFlag(f, 'APPROVE')}
                                    className="ao-focus min-h-11 px-2.5 py-1 text-[11px] font-medium text-[var(--ao-success-fg)] bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-[var(--ao-radius-sm)] hover:bg-[var(--ao-tonal)] disabled:opacity-50"
                                  >
                                    {isMakerRow ? ft("adminControls.blockedButton", "Blocked") : ft("adminControls.approveButton", "Approve")}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleDecideFlag(f, 'REJECT')}
                                    className="ao-focus min-h-11 px-2.5 py-1 text-[11px] font-medium text-[var(--ao-danger-fg)] bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-sm)] hover:bg-[var(--ao-tonal)] disabled:opacity-50"
                                  >{ft("adminControls.rejectButton", "Reject")}</button>
                                </div>
                              );
                            })() : (
                              <span className="text-[var(--ao-muted)] ao-tabular">{ft("adminControls.stableVersionLabel", "Stable (v{rowVersion})", { rowVersion: String(f.rowVersion) })}</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'audit' && (
            <div role="region" aria-label={ft("adminControls.tabAuditLog", "Audit Log")} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]">
              <div className="flex items-center gap-1.5 px-3 py-2 bg-[var(--ao-tonal-soft)] border-b border-[var(--ao-border)] text-xs text-[var(--ao-muted)]">
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{ft("adminControls.auditBanner", "Append-only audit log (UPDATE / DELETE / TRUNCATE blocked by DB triggers)")}</span>
              </div>
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)] border-b border-[var(--ao-border)]">
                  <tr>
                    <th className="px-3 py-2 font-medium">{ft("adminControls.colAuditEntity", "Entity")}</th>
                    <th className="px-3 py-2 font-medium">{ft("adminControls.colAuditAction", "Action")}</th>
                    <th className="px-3 py-2 font-medium">{ft("adminControls.colAuditActor", "Actor")}</th>
                    <th className="px-3 py-2 font-medium">{ft("adminControls.colAuditReason", "Reason (Scrubbed)")}</th>
                    <th className="px-3 py-2 font-medium">{ft("adminControls.colAuditTimestamp", "Timestamp")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {auditRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-[var(--ao-muted)]">{ft("adminControls.auditEmpty", "No audit entries recorded yet.")}</td>
                    </tr>
                  ) : (
                    auditRows.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2 font-mono text-[var(--ao-ink)]">{row.entityType}</td>
                        <td className="px-3 py-2 font-mono text-[var(--ao-petrol)]">{row.action}</td>
                        <td className="px-3 py-2">
                          <MaskedIdentifierChip label={ft("adminControls.colAuditActorIdLabel", "ID")} maskedValue={maskActorRef(row.actorUserId)} />
                        </td>
                        <td className="px-3 py-2 text-[var(--ao-ink-soft)]">{row.reason}</td>
                        <td className="px-3 py-2 font-mono ao-tabular text-[var(--ao-muted)]">{row.createdAt}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </SurfaceCard>
  );
}
