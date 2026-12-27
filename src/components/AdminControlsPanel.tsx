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
import type { ClientSessionUser } from '../domain/productApiClient';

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

async function apiJson<T>(
  path: string,
  token: string,
  opts: { method?: string; body?: unknown } = {}
): Promise<{ ok: true; data: T } | { ok: false; code: string; error: string }> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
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

export default function AdminControlsPanel({
  authToken,
  authUser,
  initialTab = 'tenants',
}: AdminControlsPanelProps) {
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
  const isAdmin = authUser?.role === 'ADMIN';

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
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (activeTab === 'tenants') {
        const res = await apiJson<{ items: TenantRecord[] }>('/api/wave-u/admin/tenants', authToken);
        if (res.ok) setTenants(res.data.items);
        else setErrorMsg(`${res.code}: ${res.error}`);
      } else if (activeTab === 'flags') {
        const res = await apiJson<{ items: FeatureFlagRecord[] }>('/api/wave-u/admin/feature-flags', authToken);
        if (res.ok) setFlags(res.data.items);
        else setErrorMsg(`${res.code}: ${res.error}`);
      } else {
        const res = await apiJson<{ items: AuditLogRecord[] }>('/api/wave-u/admin/control-audit', authToken);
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
    if (!authToken) return;
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiJson<{ item: TenantRecord }>('/api/wave-u/admin/tenants', authToken, {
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
        setStatusMsg(`Provisioned tenant ${res.data.item.tenantCode} (v${res.data.item.rowVersion}).`);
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
    if (!authToken) return;
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiJson<{ item: TenantRecord }>(
        `/api/wave-u/admin/tenants/${record.id}/status`,
        authToken,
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
        setStatusMsg(`Updated ${res.data.item.tenantCode} to ${res.data.item.status} (v${res.data.item.rowVersion}).`);
        await loadActiveTab();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleProposeFlag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiJson<{ item: FeatureFlagRecord }>(
        '/api/wave-u/admin/feature-flags/propose',
        authToken,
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
          `Proposed ${res.data.item.flagKey} -> ${String(res.data.item.pendingEnabled)} (awaiting second ADMIN).`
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
    if (!authToken) return;
    setBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiJson<{ item: FeatureFlagRecord }>(
        `/api/wave-u/admin/feature-flags/${flag.id}/decide`,
        authToken,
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
          `${decision === 'APPROVE' ? 'Approved' : 'Rejected'} ${res.data.item.flagKey} (enabled: ${String(res.data.item.enabled)}).`
        );
        await loadActiveTab();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Wave U Admin Controls"
      className="bg-white border border-[#CBD5E1] rounded-lg p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
          <h3 className="text-base font-semibold text-[#0F172A]">
            Granular ADMIN Controls (O-01)
          </h3>
        </div>
        <button
          type="button"
          disabled={!authToken || !isAdmin || busy}
          onClick={() => void loadActiveTab()}
          className="inline-flex items-center justify-center gap-1.5 min-h-11 px-3 py-2 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9] disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {/* Honest Maker-Checker Notice */}
      <div className="flex items-start gap-2 px-3 py-2.5 bg-[#FFFBEB] border border-[#FDE68A] rounded-md text-xs text-[#78350F]">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          <strong>Maker-checker enforced:</strong> Proposing a feature flag never flips it
          immediately. A second <span className="font-mono">ADMIN</span> must approve or reject
          (self-approval returns <span className="font-mono">403 SELF_APPROVAL_FORBIDDEN</span>).
          No runtime RBAC editor or break-glass override exists.
        </p>
      </div>

      {/* Keyboard-accessible tab strip */}
      <div
        role="tablist"
        aria-label="Admin control sections"
        className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-3"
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
              className={`min-h-11 px-3 py-2 text-xs font-medium rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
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

      {!authToken ? (
        <p className="text-xs text-[#475569]">Sign in as an ADMIN to manage tenant lifecycle and feature flags.</p>
      ) : !isAdmin ? (
        <p className="text-xs text-[#991B1B]">
          Access restricted: active role is <span className="font-mono">{authUser?.role ?? 'UNKNOWN'}</span>. ADMIN required.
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
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
              >
                <div className="space-y-1">
                  <label htmlFor="wu-tenant-code" className="block text-xs font-medium text-[#334155]">
                    Tenant Code
                  </label>
                  <input
                    id="wu-tenant-code"
                    required
                    value={tenantCode}
                    onChange={(e) => setTenantCode(e.target.value)}
                    placeholder="GRAND_VIZAG"
                    className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-tenant-name" className="block text-xs font-medium text-[#334155]">
                    Display Name
                  </label>
                  <input
                    id="wu-tenant-name"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Grand Vizag Banquet"
                    className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-business-type" className="block text-xs font-medium text-[#334155]">
                    Business Type
                  </label>
                  <select
                    id="wu-business-type"
                    value={businessType}
                    onChange={(e) => setBusinessType(e.target.value as TenantRecord['businessType'])}
                    className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  >
                    {BUSINESS_TYPES.map((bt) => (
                      <option key={bt} value={bt}>
                        {bt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-tenant-reason" className="block text-xs font-medium text-[#334155]">
                    Reason
                  </label>
                  <input
                    id="wu-tenant-reason"
                    required
                    value={tenantReason}
                    onChange={(e) => setTenantReason(e.target.value)}
                    placeholder="Onboarding pilot venue"
                    className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-4">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Provision Tenant
                  </button>
                </div>
              </form>

              <div className="overflow-x-auto border border-[#E2E8F0] rounded-md">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Code</th>
                      <th className="px-3 py-2 font-medium">Name</th>
                      <th className="px-3 py-2 font-medium">Type</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Ver</th>
                      <th className="px-3 py-2 font-medium">Transitions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {tenants.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-4 text-center text-[#64748B]">
                          No tenant lifecycle records yet.
                        </td>
                      </tr>
                    ) : (
                      tenants.map((t) => (
                        <tr key={t.id}>
                          <td className="px-3 py-2 font-mono text-[#0F172A]">{t.tenantCode}</td>
                          <td className="px-3 py-2 text-[#0F172A]">{t.displayName}</td>
                          <td className="px-3 py-2 text-[#475569]">{t.businessType}</td>
                          <td className="px-3 py-2 font-mono text-[#0F172A]">{t.status}</td>
                          <td className="px-3 py-2 font-mono tabular-nums text-[#475569]">v{t.rowVersion}</td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1.5">
                              {NEXT_STATUSES[t.status].length === 0 ? (
                                <span className="text-[#64748B]">Terminal</span>
                              ) : (
                                NEXT_STATUSES[t.status].map((next) => (
                                  <button
                                    key={next}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleTransitionTenant(t, next)}
                                    className="min-h-11 px-2.5 py-1 text-[11px] font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded hover:bg-[#F1F5F9] disabled:opacity-50"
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
                className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
              >
                <div className="space-y-1">
                  <label htmlFor="wu-flag-key" className="block text-xs font-medium text-[#334155]">
                    Flag Key
                  </label>
                  <input
                    id="wu-flag-key"
                    required
                    value={flagKey}
                    onChange={(e) => setFlagKey(e.target.value)}
                    placeholder="gate_qr_offline_mode"
                    className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-flag-target" className="block text-xs font-medium text-[#334155]">
                    Proposed State
                  </label>
                  <select
                    id="wu-flag-target"
                    value={pendingEnabled ? 'true' : 'false'}
                    onChange={(e) => setPendingEnabled(e.target.value === 'true')}
                    className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  >
                    <option value="true">Enabled (true)</option>
                    <option value="false">Disabled (false)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="wu-flag-reason" className="block text-xs font-medium text-[#334155]">
                    Reason
                  </label>
                  <input
                    id="wu-flag-reason"
                    required
                    value={flagReason}
                    onChange={(e) => setFlagReason(e.target.value)}
                    placeholder="Pilot rollout gate"
                    className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  />
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                    Propose Flag Change
                  </button>
                </div>
              </form>

              <div className="overflow-x-auto border border-[#E2E8F0] rounded-md">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Flag Key</th>
                      <th className="px-3 py-2 font-medium">Enabled</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Pending</th>
                      <th className="px-3 py-2 font-medium">Maker-Checker</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {flags.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-[#64748B]">
                          No feature flags proposed yet.
                        </td>
                      </tr>
                    ) : (
                      flags.map((f) => (
                        <tr key={f.id}>
                          <td className="px-3 py-2 font-mono text-[#0F172A]">{f.flagKey}</td>
                          <td className="px-3 py-2 font-mono text-[#0F172A]">{String(f.enabled)}</td>
                          <td className="px-3 py-2 font-mono text-[#475569]">{f.changeStatus}</td>
                          <td className="px-3 py-2 font-mono text-[#475569]">
                            {f.pendingEnabled === null ? '—' : String(f.pendingEnabled)}
                          </td>
                          <td className="px-3 py-2">
                            {f.changeStatus === 'PENDING_APPROVAL' ? (
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDecideFlag(f, 'APPROVE')}
                                  className="min-h-11 px-2.5 py-1 text-[11px] font-medium text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded hover:bg-[#D1FAE5] disabled:opacity-50"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDecideFlag(f, 'REJECT')}
                                  className="min-h-11 px-2.5 py-1 text-[11px] font-medium text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded hover:bg-[#FEE2E2] disabled:opacity-50"
                                >
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span className="text-[#64748B]">Stable (v{f.rowVersion})</span>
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
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-md">
              <div className="flex items-center gap-1.5 px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs text-[#475569]">
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Append-only audit log (UPDATE / DELETE / TRUNCATE blocked by DB triggers)</span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Entity</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Reason (Scrubbed)</th>
                    <th className="px-3 py-2 font-medium">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {auditRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-4 text-center text-[#64748B]">
                        No audit entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    auditRows.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2 font-mono text-[#0F172A]">{row.entityType}</td>
                        <td className="px-3 py-2 font-mono text-[#1D4ED8]">{row.action}</td>
                        <td className="px-3 py-2 text-[#334155]">{row.reason}</td>
                        <td className="px-3 py-2 font-mono text-[#64748B]">{row.createdAt}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
