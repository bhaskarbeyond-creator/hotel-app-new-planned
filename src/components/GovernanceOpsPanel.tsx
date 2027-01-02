/**
 * AtithiOps V14.56 — Wave F Governance, DPDP Export/Erasure, Notification Outbox,
 * Multi-City Launch Config & Maker-Checker Policy Approvals Panel (Lazy-Loaded, Live-First PG16)
 *
 * Tabs: DPDP Requests, Notification Outbox, Templates, Multi-City Launch, Policy Approvals.
 * Zero fake governance records when offline — strictly `previewData: null`.
 * Notification outbox is queue + atomic claim state machine only (live WhatsApp dispatch pending).
 */
import { useFeatureText } from '../i18n/useFeatureText';
import React, { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Bell, CheckSquare, FileText, Globe, ShieldCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import {
  Button,
  MakerCheckerDiffCard,
  MaskedIdentifierChip,
  StatusPill,
  SurfaceCard,
  type StatusPillTone,
} from '../ui';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  DPDP_REQUEST_KINDS,
  DPDP_REQUEST_STATUSES,
  GOVERNANCE_LIVE_BADGE,
  GOVERNANCE_OFFLINE_BADGE,
  PILOT_TIERS,
  POLICY_DECISIONS,
  SUPPORTED_LOCALES,
  cityLaunchConfigPageSchema,
  claimNotificationOutbox,
  createDpdpRequest,
  createPolicyApproval,
  deadLetterOutboxPageSchema,
  dpdpRequestPageSchema,
  enqueueNotificationOutbox,
  fetchCityLaunchConfigs,
  fetchDeadLetterOutbox,
  fetchDpdpRequests,
  fetchNotificationOutbox,
  fetchNotificationTemplates,
  fetchPolicyApprovals,
  notificationOutboxPageSchema,
  notificationTemplatePageSchema,
  patchDpdpRequest,
  policyApprovalPageSchema,
  upsertCityLaunchConfig,
  upsertNotificationTemplate,
  type CityLaunchConfigRecord,
  type DeadLetterOutboxPage,
  type DpdpRequestKind,
  type DpdpRequestRecord,
  type DpdpRequestStatus,
  type GovernanceLocale,
  type NotificationOutboxRecord,
  type NotificationTemplateRecord,
  type PilotTier,
  type PolicyApprovalRecord,
  type PolicyDecision,
} from '../domain/waveFClient';
import type { KeysetPage } from '../domain/waveCClient';

type GovernanceTab = 'dpdp' | 'outbox' | 'templates' | 'cities' | 'approvals';

export interface GovernanceOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const BADGE_TONES: Record<string, StatusPillTone> = {
  REQUESTED: 'petrol',
  VERIFIED: 'petrol',
  BLOCKED_LEGAL_HOLD: 'danger',
  BLOCKED_RETENTION: 'warn',
  COMPLETED: 'success',
  REJECTED: 'danger',
  APPROVED: 'success',
  PENDING: 'warn',
  CLAIMED: 'petrol',
  SENT: 'success',
  FAILED: 'danger',
  CANCELLED: 'neutral',
  DARK: 'neutral',
  PILOT_ONLY: 'warn',
  GENERAL: 'success',
};

function StatusBadge({ value }: { value: string }) {
  return <StatusPill tone={BADGE_TONES[value] ?? 'neutral'} label={value} mono />;
}

const FIELD_CLASS =
  'ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-xs text-[var(--ao-ink)]';

const TEXTAREA_CLASS =
  'ao-focus w-full px-3 py-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-xs text-[var(--ao-ink)]';

export function GovernanceOpsPanel({ authToken, authUser }: GovernanceOpsPanelProps) {
  const ft = useFeatureText();
  const [activeTab, setActiveTab] = useState<GovernanceTab>('dpdp');
  const [sortKey, setSortKey] = useState<string>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [cursor, setCursor] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // DPDP create state
  const [dpdpKind, setDpdpKind] = useState<DpdpRequestKind>('EXPORT');
  const [dpdpReason, setDpdpReason] = useState('');
  const [dpdpLegalHold, setDpdpLegalHold] = useState(false);
  const [dpdpRetentionDate, setDpdpRetentionDate] = useState('');

  // DPDP admin patch state
  const [patchId, setPatchId] = useState('');
  const [patchRowVersion, setPatchRowVersion] = useState('1');
  const [patchStatus, setPatchStatus] = useState<DpdpRequestStatus>('VERIFIED');
  const [patchLegalHold, setPatchLegalHold] = useState(false);
  const [patchRetentionDate, setPatchRetentionDate] = useState('');
  const [patchSummary, setPatchSummary] = useState('');

  // Outbox state
  const [outboxRecipientId, setOutboxRecipientId] = useState('');
  const [outboxTemplateKey, setOutboxTemplateKey] = useState('shift.reminder');
  const [outboxPurpose, setOutboxPurpose] = useState('SHIFT_ALERT');
  const [outboxLocale, setOutboxLocale] = useState<GovernanceLocale>('en');
  const [claimWorkerId, setClaimWorkerId] = useState('outbox-worker-1');

  // Template state
  const [tplKey, setTplKey] = useState('');
  const [tplPurpose, setTplPurpose] = useState('SHIFT_ALERT');
  const [tplLocale, setTplLocale] = useState<GovernanceLocale>('en');
  const [tplBody, setTplBody] = useState('');
  const [tplApproved, setTplApproved] = useState(false);

  // City launch config state
  const [cityCode, setCityCode] = useState('');
  const [cityName, setCityName] = useState('');
  const [cityTier, setCityTier] = useState<PilotTier>('DARK');
  const [cityEnabled, setCityEnabled] = useState(false);

  // Policy approval state
  const [polKey, setPolKey] = useState('');
  const [polVersion, setPolVersion] = useState('1');
  const [polSha, setPolSha] = useState('');
  const [polMakerId, setPolMakerId] = useState('');
  const [polDecision, setPolDecision] = useState<PolicyDecision>('APPROVED');
  const [polEffectiveDate, setPolEffectiveDate] = useState('2026-12-27');

  const hasAuth = Boolean(authToken);
  const isAdmin = authUser?.role === 'ADMIN';
  const callerId = authUser?.sub ?? null;

  const switchTab = (next: GovernanceTab) => {
    setActiveTab(next);
    setSortKey(next === 'cities' ? 'updatedAt' : 'createdAt');
    setSortDir('desc');
    setCursor(null);
    setActionMsg(null);
    setActionErr(null);
  };

  const resourceKey = `${authUser?.tenantId ?? 'anon'}:${callerId ?? 'none'}:${activeTab}:${sortKey}:${sortDir}:${cursor ?? ''}`;

  const dpdpRes = usePilotOpsResource<KeysetPage<DpdpRequestRecord>>({
    authToken: hasAuth && activeTab === 'dpdp' ? authToken : null,
    enabled: hasAuth && activeTab === 'dpdp',
    resourceKey,
    loader: (tok) => fetchDpdpRequests(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: dpdpRequestPageSchema,
    previewData: null,
  });

  const [deadLetterCursor, setDeadLetterCursor] = useState<string | null>(null);
  const deadLetterResourceKey = `${authUser?.tenantId ?? 'anon'}:${callerId ?? 'none'}:outbox-dlq:${deadLetterCursor ?? ''}`;

  const outboxRes = usePilotOpsResource<KeysetPage<NotificationOutboxRecord>>({
    authToken: hasAuth && isAdmin && activeTab === 'outbox' ? authToken : null,
    enabled: hasAuth && isAdmin && activeTab === 'outbox',
    resourceKey,
    loader: (tok) => fetchNotificationOutbox(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: notificationOutboxPageSchema,
    previewData: null,
  });

  const deadLetterRes = usePilotOpsResource<DeadLetterOutboxPage>({
    authToken: hasAuth && isAdmin && activeTab === 'outbox' ? authToken : null,
    enabled: hasAuth && isAdmin && activeTab === 'outbox',
    resourceKey: deadLetterResourceKey,
    loader: (tok) =>
      fetchDeadLetterOutbox(tok, { sort: 'createdAt', dir: 'desc', limit: 25, cursor: deadLetterCursor }),
    schema: deadLetterOutboxPageSchema,
    previewData: null,
  });

  const templatesRes = usePilotOpsResource<KeysetPage<NotificationTemplateRecord>>({
    authToken: hasAuth && activeTab === 'templates' ? authToken : null,
    enabled: hasAuth && activeTab === 'templates',
    resourceKey,
    loader: (tok) => fetchNotificationTemplates(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: notificationTemplatePageSchema,
    previewData: null,
  });

  const citiesRes = usePilotOpsResource<KeysetPage<CityLaunchConfigRecord>>({
    authToken: hasAuth && activeTab === 'cities' ? authToken : null,
    enabled: hasAuth && activeTab === 'cities',
    resourceKey,
    loader: (tok) => fetchCityLaunchConfigs(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: cityLaunchConfigPageSchema,
    previewData: null,
  });

  const approvalsRes = usePilotOpsResource<KeysetPage<PolicyApprovalRecord>>({
    authToken: hasAuth && activeTab === 'approvals' ? authToken : null,
    enabled: hasAuth && activeTab === 'approvals',
    resourceKey,
    loader: (tok) => fetchPolicyApprovals(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: policyApprovalPageSchema,
    previewData: null,
  });

  const handleSort = (nextKey: string, nextDir: 'asc' | 'desc') => {
    setSortKey(nextKey);
    setSortDir(nextDir);
    setCursor(null);
  };

  const handleCreateDpdp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await createDpdpRequest(authToken, {
      requestKind: dpdpKind,
      reasonNote: dpdpReason.trim(),
      ...(isAdmin
        ? {
            legalHold: dpdpLegalHold,
            statutoryRetentionUntil: dpdpRetentionDate.trim() ? dpdpRetentionDate.trim() : null,
          }
        : {}),
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setDpdpReason('');
    setActionMsg(`DPDP ${res.data.requestKind} request created (${res.data.id.slice(0, 8)} · ${res.data.status}).`);
    dpdpRes.reload();
  };

  const handlePatchDpdp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await patchDpdpRequest(authToken, patchId.trim(), {
      rowVersion: Number(patchRowVersion),
      status: patchStatus,
      legalHold: patchLegalHold,
      statutoryRetentionUntil: patchRetentionDate.trim() ? patchRetentionDate.trim() : null,
      summary: patchSummary.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setPatchSummary('');
    setPatchRowVersion(String(res.data.rowVersion));
    setActionMsg(`Updated DPDP request ${res.data.id.slice(0, 8)} to ${res.data.status} (v${res.data.rowVersion}).`);
    dpdpRes.reload();
  };

  const handleEnqueueOutbox = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await enqueueNotificationOutbox(authToken, {
      recipientUserId: outboxRecipientId.trim(),
      templateKey: outboxTemplateKey.trim(),
      purpose: outboxPurpose.trim(),
      locale: outboxLocale,
      idempotencyKey: `outbox-${crypto.randomUUID()}`,
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setActionMsg(
      `${res.data.replayed ? 'Replayed' : 'Enqueued'} notification ${res.data.templateKey} (${res.data.status}).`
    );
    outboxRes.reload();
  };

  const handleClaimOutbox = async () => {
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await claimNotificationOutbox(authToken, {
      workerId: claimWorkerId.trim() || 'outbox-worker-1',
      limit: 5,
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setActionMsg(`Claimed ${res.data.items.length} outbox job(s) with FOR UPDATE SKIP LOCKED.`);
    outboxRes.reload();
    deadLetterRes.reload();
  };

  const handleUpsertTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await upsertNotificationTemplate(authToken, {
      templateKey: tplKey.trim(),
      purpose: tplPurpose.trim(),
      locale: tplLocale,
      bodyTemplate: tplBody.trim(),
      approved: tplApproved,
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setTplBody('');
    setActionMsg(`Saved template ${res.data.templateKey} (${res.data.locale}).`);
    templatesRes.reload();
  };

  const handleUpsertCity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await upsertCityLaunchConfig(authToken, {
      cityCode: cityCode.trim().toUpperCase(),
      cityName: cityName.trim(),
      pilotTier: cityTier,
      launchEnabled: cityEnabled,
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setActionMsg(`Saved city ${res.data.cityCode} (${res.data.pilotTier}, enabled=${String(res.data.launchEnabled)}).`);
    citiesRes.reload();
  };

  const handleCreatePolicyApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isAdmin) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await createPolicyApproval(authToken, {
      policyKey: polKey.trim(),
      version: Number(polVersion),
      policySha256: polSha.trim().toLowerCase(),
      makerUserId: polMakerId.trim(),
      decision: polDecision,
      effectiveDate: polEffectiveDate.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setActionMsg(
      `Recorded ${res.data.decision} for ${res.data.policyKey} v${res.data.version} (effective ${res.data.effectiveDate}).`
    );
    approvalsRes.reload();
  };

  const dpdpCols = useMemo<ColumnDef<DpdpRequestRecord, unknown>[]>(
    () => [
      {
        id: 'id',
        header: ft("governanceOps.requestId", "Request ID"),
        accessorKey: 'id',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono text-[11px]">{String(getValue()).slice(0, 8)}</span>,
      },
      { id: 'requestKind', header: ft("governanceOps.kind", "Kind"), accessorKey: 'requestKind', enableSorting: false },
      {
        id: 'status',
        header: ft("governanceOps.status", "Status"),
        accessorKey: 'status',
        cell: ({ getValue }) => <StatusBadge value={String(getValue())} />,
      },
      {
        id: 'legalHold',
        header: ft("governanceOps.legalHold", "Legal Hold"),
        accessorKey: 'legalHold',
        enableSorting: false,
        cell: ({ getValue }) => (getValue() ? <StatusBadge value="BLOCKED_LEGAL_HOLD" /> : 'No'),
      },
      {
        id: 'statutoryRetentionUntil',
        header: ft("governanceOps.retentionUntil", "Retention Until"),
        accessorKey: 'statutoryRetentionUntil',
        enableSorting: false,
        cell: ({ getValue }) => (
          <span className="tabular-nums font-mono text-[11px]">{getValue() ? String(getValue()) : '—'}</span>
        ),
      },
      {
        id: 'rowVersion',
        header: ft("governanceOps.ver", "Ver"),
        accessorKey: 'rowVersion',
        enableSorting: false,
        cell: ({ getValue }) => <span className="tabular-nums font-mono text-[11px]">{String(getValue())}</span>,
      },
      { id: 'reasonNote', header: ft("governanceOps.reason", "Reason"), accessorKey: 'reasonNote', enableSorting: false },
    ],
    [ft]
  );

  const outboxCols = useMemo<ColumnDef<NotificationOutboxRecord, unknown>[]>(
    () => [
      { id: 'templateKey', header: 'Template', accessorKey: 'templateKey', enableSorting: false },
      { id: 'purpose', header: ft("governanceOps.purpose", "Purpose"), accessorKey: 'purpose', enableSorting: false },
      { id: 'locale', header: ft("governanceOps.locale", "Locale"), accessorKey: 'locale', enableSorting: false },
      {
        id: 'status',
        header: ft("governanceOps.status", "Status"),
        accessorKey: 'status',
        cell: ({ getValue }) => <StatusBadge value={String(getValue())} />,
      },
      {
        id: 'attempts',
        header: ft("governanceOps.attempts", "Attempts"),
        accessorKey: 'attempts',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.attempts}/{row.original.maxAttempts}
          </span>
        ),
      },
      {
        id: 'claimedBy',
        header: ft("governanceOps.claimedBy", "Claimed By"),
        accessorKey: 'claimedBy',
        enableSorting: false,
        cell: ({ getValue }) => (getValue() ? String(getValue()) : '—'),
      },
    ],
    [ft]
  );

  const templateCols = useMemo<ColumnDef<NotificationTemplateRecord, unknown>[]>(
    () => [
      { id: 'templateKey', header: ft("governanceOps.templateKey", "Template Key"), accessorKey: 'templateKey' },
      { id: 'purpose', header: ft("governanceOps.purpose", "Purpose"), accessorKey: 'purpose', enableSorting: false },
      { id: 'locale', header: ft("governanceOps.locale", "Locale"), accessorKey: 'locale', enableSorting: false },
      {
        id: 'approved',
        header: 'Approved',
        accessorKey: 'approved',
        enableSorting: false,
        cell: ({ getValue }) => <StatusBadge value={getValue() ? 'APPROVED' : 'PENDING'} />,
      },
      { id: 'bodyTemplate', header: ft("governanceOps.body", "Body"), accessorKey: 'bodyTemplate', enableSorting: false },
    ],
    [ft]
  );

  const cityCols = useMemo<ColumnDef<CityLaunchConfigRecord, unknown>[]>(
    () => [
      { id: 'cityCode', header: ft("governanceOps.code", "Code"), accessorKey: 'cityCode' },
      { id: 'cityName', header: ft("governanceOps.city", "City"), accessorKey: 'cityName', enableSorting: false },
      {
        id: 'pilotTier',
        header: ft("governanceOps.tier", "Tier"),
        accessorKey: 'pilotTier',
        enableSorting: false,
        cell: ({ getValue }) => <StatusBadge value={String(getValue())} />,
      },
      {
        id: 'launchEnabled',
        header: ft("governanceOps.launchEnabled", "Launch Enabled"),
        accessorKey: 'launchEnabled',
        enableSorting: false,
        cell: ({ getValue }) => (getValue() ? 'Yes' : 'No (default-deny)'),
      },
      {
        id: 'updatedAt',
        header: ft("governanceOps.updatedUtc", "Updated (UTC)"),
        accessorKey: 'updatedAt',
        cell: ({ getValue }) => (
          <span className="tabular-nums font-mono text-[11px]">
            {String(getValue()).slice(0, 16).replace('T', ' ')}
          </span>
        ),
      },
    ],
    [ft]
  );

  const approvalCols = useMemo<ColumnDef<PolicyApprovalRecord, unknown>[]>(
    () => [
      { id: 'policyKey', header: ft("governanceOps.policyKey", "Policy Key"), accessorKey: 'policyKey', enableSorting: false },
      {
        id: 'version',
        header: ft("governanceOps.ver", "Ver"),
        accessorKey: 'version',
        enableSorting: false,
        cell: ({ getValue }) => <span className="tabular-nums font-mono text-[11px]">{String(getValue())}</span>,
      },
      {
        id: 'decision',
        header: ft("governanceOps.decision", "Decision"),
        accessorKey: 'decision',
        enableSorting: false,
        cell: ({ getValue }) => <StatusBadge value={String(getValue())} />,
      },
      {
        id: 'effectiveDate',
        header: ft("governanceOps.effectiveDate", "Effective Date"),
        accessorKey: 'effectiveDate',
        cell: ({ getValue }) => <span className="tabular-nums font-mono text-[11px]">{String(getValue())}</span>,
      },
      {
        id: 'makerUserId',
        header: 'Maker',
        accessorKey: 'makerUserId',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono text-[11px]">{String(getValue()).slice(0, 8)}</span>,
      },
      {
        id: 'checkerUserId',
        header: 'Checker',
        accessorKey: 'checkerUserId',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono text-[11px]">{String(getValue()).slice(0, 8)}</span>,
      },
      {
        id: 'policySha256',
        header: 'SHA-256',
        accessorKey: 'policySha256',
        enableSorting: false,
        cell: ({ getValue }) => <span className="font-mono text-[11px]">{String(getValue()).slice(0, 12)}</span>,
      },
    ],
    [ft]
  );

  const tabs: Array<{ id: GovernanceTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dpdp', label: ft("governanceOps.dpdpRequests", "DPDP Requests"), icon: ShieldCheck },
    { id: 'outbox', label: ft("governanceOps.notificationOutbox", "Notification Outbox"), icon: Bell },
    { id: 'templates', label: ft("governanceOps.templates", "Templates"), icon: FileText },
    { id: 'cities', label: ft("governanceOps.multiCityLaunch", "Multi-City Launch"), icon: Globe },
    { id: 'approvals', label: ft("governanceOps.policyApprovals", "Policy Approvals"), icon: CheckSquare },
  ];

  const liveBadge = hasAuth ? GOVERNANCE_LIVE_BADGE : GOVERNANCE_OFFLINE_BADGE;
  const latestApproval = approvalsRes.status === 'live' ? approvalsRes.data?.items[0] ?? null : null;

  return (
    <section className="min-w-0 max-w-full [overflow-wrap:anywhere] space-y-4" data-testid="governance-ops-panel">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[var(--ao-ink)]">{ft("governanceOps.governanceDpdpApprovals", "Governance, DPDP & Approvals")}</h2>
          <p className="text-xs text-[var(--ao-ink-soft)]">
            DPDP Rule 14 export/erasure queue with legal hold &amp; statutory retention gates, consent-gated notification outbox, default-deny city launches, and maker-checker policy approvals.
          </p>
        </div>
        <span data-testid="governance-source-badge" className="inline-flex w-fit">
          <StatusPill tone={hasAuth ? 'success' : 'warn'} label={liveBadge} mono />
        </span>
      </div>

      <div role="tablist" aria-label={ft("governanceOps.governanceOperationsSections", "Governance operations sections")} className="flex flex-wrap gap-2">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => switchTab(id)}
            className={`ao-focus min-h-11 min-w-11 max-w-full whitespace-normal py-2 inline-flex items-center gap-1.5 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium transition-colors ${
              activeTab === id
                ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {actionMsg && (
        <div
          role="status"
          className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-xs text-[var(--ao-success-fg)]"
        >
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div
          role="alert"
          className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]"
        >
          {actionErr}
        </div>
      )}

      {activeTab === 'dpdp' && (
        <div className="space-y-4">
          <div
            data-testid="dpdp-workflow-scope-note"
            className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] text-xs text-[var(--ao-petrol)]"
          >
            Tracks verified DPDP request workflow, legal holds, retention checks &amp; immutable outcomes; automated data export/erasure execution pending.
          </div>
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Erasure completion is blocked while legal hold is active or the statutory retention date is on or after today (IST). Every status transition appends an immutable outcome record.
          </p>
          {hasAuth && (
            <SurfaceCard elevation={1} padding="md">
              <form onSubmit={handleCreateDpdp} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.requestKind", "Request Kind")}</span>
                    <select
                      value={dpdpKind}
                      onChange={(e) => setDpdpKind(e.target.value as DpdpRequestKind)}
                      className={FIELD_CLASS}
                    >
                      {DPDP_REQUEST_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1 sm:col-span-2">
                    <span>{ft("governanceOps.reasonNoteNoRawPii", "Reason Note (no raw PII)")}</span>
                    <input
                      type="text"
                      maxLength={250}
                      required
                      value={dpdpReason}
                      onChange={(e) => setDpdpReason(e.target.value)}
                      placeholder={ft("governanceOps.eGDpdpRule14SelfServiceData", "e.g. DPDP Rule 14 self-service data export request")}
                      className={FIELD_CLASS}
                    />
                  </label>
                </div>
                {isAdmin && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--ao-ink-soft)] min-h-11">
                      <input
                        type="checkbox"
                        checked={dpdpLegalHold}
                        onChange={(e) => setDpdpLegalHold(e.target.checked)}
                      />
                      <span>{ft("governanceOps.applyLegalHold", "Apply Legal Hold")}</span>
                    </label>
                    <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                      <span>{ft("governanceOps.statutoryRetentionUntilYyyyMmDdOptional", "Statutory Retention Until (YYYY-MM-DD, optional)")}</span>
                      <input
                        type="text"
                        pattern="\d{4}-\d{2}-\d{2}"
                        value={dpdpRetentionDate}
                        onChange={(e) => setDpdpRetentionDate(e.target.value)}
                        placeholder="2027-03-31"
                        className={`${FIELD_CLASS} font-mono tabular-nums`}
                      />
                    </label>
                  </div>
                )}
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  {ft("governanceOps.submitDpdpRequest", "Submit DPDP Request")}
                </Button>
              </form>
            </SurfaceCard>
          )}

          {hasAuth && isAdmin && (
            <SurfaceCard elevation={1} padding="md">
              <form onSubmit={handlePatchDpdp} className="space-y-3">
                <div className="text-xs font-semibold text-[var(--ao-ink)]">{ft("governanceOps.adminReviewTransitionDpdpRequest", "Admin: Review / Transition DPDP Request")}</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.requestUuid", "Request UUID")}</span>
                    <input
                      type="text"
                      required
                      value={patchId}
                      onChange={(e) => setPatchId(e.target.value)}
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.rowVersion", "Row Version")}</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={patchRowVersion}
                      onChange={(e) => setPatchRowVersion(e.target.value)}
                      className={`${FIELD_CLASS} tabular-nums`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.targetStatus", "Target Status")}</span>
                    <select
                      value={patchStatus}
                      onChange={(e) => setPatchStatus(e.target.value as DpdpRequestStatus)}
                      className={FIELD_CLASS}
                    >
                      {DPDP_REQUEST_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--ao-ink-soft)] min-h-11">
                    <input
                      type="checkbox"
                      checked={patchLegalHold}
                      onChange={(e) => setPatchLegalHold(e.target.checked)}
                    />
                    <span>{ft("governanceOps.legalHoldActive", "Legal Hold Active")}</span>
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.retentionUntilOptional", "Retention Until (optional)")}</span>
                    <input
                      type="text"
                      pattern="\d{4}-\d{2}-\d{2}"
                      value={patchRetentionDate}
                      onChange={(e) => setPatchRetentionDate(e.target.value)}
                      placeholder={ft("governanceOps.leaveBlankToClear", "leave blank to clear")}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.outcomeSummaryNoRawPii", "Outcome Summary (no raw PII)")}</span>
                    <input
                      type="text"
                      maxLength={250}
                      required
                      value={patchSummary}
                      onChange={(e) => setPatchSummary(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  </label>
                </div>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  {ft("governanceOps.updateDpdpStatus", "Update DPDP Status")}
                </Button>
              </form>
            </SurfaceCard>
          )}

          <DataTableShell
            ariaLabel="DPDP export and erasure requests"
            testId="governance-dpdp-table"
            data={dpdpRes.data?.items ?? []}
            columns={dpdpCols}
            loading={dpdpRes.status === 'loading'}
            error={dpdpRes.error}
            emptyMessage={!hasAuth ? 'Sign in to submit or view live PG16 DPDP requests.' : ft("governanceOps.noDpdpRequestsRecordedYet", "No DPDP requests recorded yet.")}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={dpdpRes.data?.nextCursor ?? null}
            onNextPage={() => dpdpRes.data?.nextCursor && setCursor(dpdpRes.data.nextCursor)}
            onRefresh={dpdpRes.reload}
          />
        </div>
      )}

      {activeTab === 'outbox' && (
        <div className="space-y-4">
          <div
            data-testid="outbox-pending-dispatch-note"
            className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] text-xs text-[var(--ao-petrol)]"
          >
            <strong>{ft("governanceOps.queueAtomicClaimStateMachineOnlyLiveWhatsapp", "Queue & atomic claim state machine only — live WhatsApp dispatch is pending.")}</strong> Enqueueing requires the recipient&apos;s latest <code>dpdp_consents</code> row for the matching purpose to be granted.
          </div>
          {hasAuth && isAdmin && (
            <SurfaceCard elevation={1} padding="md">
              <form onSubmit={handleEnqueueOutbox} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.recipientUserUuid", "Recipient User UUID")}</span>
                    <input
                      type="text"
                      required
                      value={outboxRecipientId}
                      onChange={(e) => setOutboxRecipientId(e.target.value)}
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.templateKey", "Template Key")}</span>
                    <input
                      type="text"
                      required
                      value={outboxTemplateKey}
                      onChange={(e) => setOutboxTemplateKey(e.target.value)}
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.consentPurpose", "Consent Purpose")}</span>
                    <input
                      type="text"
                      required
                      value={outboxPurpose}
                      onChange={(e) => setOutboxPurpose(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.locale", "Locale")}</span>
                    <select
                      value={outboxLocale}
                      onChange={(e) => setOutboxLocale(e.target.value as GovernanceLocale)}
                      className={FIELD_CLASS}
                    >
                      {SUPPORTED_LOCALES.map((loc) => (
                        <option key={loc} value={loc}>
                          {loc}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                    {ft("governanceOps.enqueueOutboxJob", "Enqueue Outbox Job")}
                  </Button>
                  <input
                    type="text"
                    aria-label={ft("governanceOps.outboxWorkerIdentifier", "Outbox worker identifier")}
                    value={claimWorkerId}
                    onChange={(e) => setClaimWorkerId(e.target.value)}
                    className="ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-xs font-mono text-[var(--ao-ink)]"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={handleClaimOutbox}
                    className="text-xs"
                  >
                    {ft("governanceOps.claimNextBatch", "Claim Next Batch")}
                  </Button>
                </div>
              </form>
            </SurfaceCard>
          )}
          <DataTableShell
            ariaLabel="Notification outbox queue"
            testId="governance-outbox-table"
            data={outboxRes.data?.items ?? []}
            columns={outboxCols}
            loading={outboxRes.status === 'loading'}
            error={outboxRes.error}
            emptyMessage={
              !hasAuth
                ? 'Sign in as an admin to inspect the live notification outbox.'
                : !isAdmin
                  ? 'Notification outbox management is restricted to admins.'
                  : ft("governanceOps.noNotificationOutboxJobsQueuedYet", "No notification outbox jobs queued yet.")
            }
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={outboxRes.data?.nextCursor ?? null}
            onNextPage={() => outboxRes.data?.nextCursor && setCursor(outboxRes.data.nextCursor)}
            onRefresh={outboxRes.reload}
          />
          {hasAuth && isAdmin && (
            <div className="space-y-3 pt-2 border-t border-[var(--ao-border)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("governanceOps.deadLetterQueueFailed", "Dead-Letter Queue (FAILED)")}</h3>
                  <p className="text-xs text-[var(--ao-ink-soft)]">
                    {ft("governanceOps.exhaustedNotificationJobsWhoseLeaseExpiredAtMax", "Exhausted notification jobs whose lease expired at max attempts.")}
                  </p>
                </div>
                <span data-testid="outbox-dead-letter-count" className="inline-flex">
                  <StatusPill
                    tone="danger"
                    label={
                      deadLetterRes.status === 'live' && deadLetterRes.data !== null
                        ? `${deadLetterRes.data.failedCount} FAILED`
                        : '—'
                    }
                    mono
                  />
                </span>
              </div>
              <DataTableShell
                ariaLabel="Notification outbox dead-letter queue"
                testId="governance-outbox-dead-letter-table"
                data={deadLetterRes.data?.items ?? []}
                columns={outboxCols}
                loading={deadLetterRes.status === 'loading'}
                error={deadLetterRes.error}
                emptyMessage={ft("governanceOps.noDeadLetterFailedNotificationJobs", "No dead-letter (FAILED) notification jobs.")}
                sortKey="createdAt"
                sortDir="desc"
                onSortChange={() => {}}
                nextCursor={deadLetterRes.data?.nextCursor ?? null}
                onNextPage={() =>
                  deadLetterRes.data?.nextCursor && setDeadLetterCursor(deadLetterRes.data.nextCursor)
                }
                onRefresh={deadLetterRes.reload}
              />
            </div>
          )}
        </div>
      )}

      {activeTab === 'templates' && (
        <div className="space-y-4">
          <p className="text-xs text-[var(--ao-ink-soft)]">
            {ft("governanceOps.localizedNotificationTemplatesEnNonAdminAccountsOnly", "Localized notification templates (EN / తెలుగు / हिन्दी). Non-admin accounts only see approved templates.")}
          </p>
          {hasAuth && isAdmin && (
            <SurfaceCard elevation={1} padding="md">
              <form onSubmit={handleUpsertTemplate} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.templateKey", "Template Key")}</span>
                    <input
                      type="text"
                      required
                      value={tplKey}
                      onChange={(e) => setTplKey(e.target.value)}
                      placeholder="shift.reminder"
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.purpose", "Purpose")}</span>
                    <input
                      type="text"
                      required
                      value={tplPurpose}
                      onChange={(e) => setTplPurpose(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.locale", "Locale")}</span>
                    <select
                      value={tplLocale}
                      onChange={(e) => setTplLocale(e.target.value as GovernanceLocale)}
                      className={FIELD_CLASS}
                    >
                      {SUPPORTED_LOCALES.map((loc) => (
                        <option key={loc} value={loc}>
                          {loc}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="block text-xs text-[var(--ao-ink-soft)] space-y-1">
                  <span>{ft("governanceOps.bodyTemplateNoRawPii", "Body Template (no raw PII)")}</span>
                  <textarea
                    rows={2}
                    maxLength={500}
                    required
                    value={tplBody}
                    onChange={(e) => setTplBody(e.target.value)}
                    className={TEXTAREA_CLASS}
                  />
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-[var(--ao-ink-soft)] min-h-11">
                  <input
                    type="checkbox"
                    checked={tplApproved}
                    onChange={(e) => setTplApproved(e.target.checked)}
                  />
                  <span>{ft("governanceOps.markTemplateApproved", "Mark template approved")}</span>
                </label>
                <div>
                  <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                    {ft("governanceOps.saveNotificationTemplate", "Save Notification Template")}
                  </Button>
                </div>
              </form>
            </SurfaceCard>
          )}
          <DataTableShell
            ariaLabel="Notification templates"
            testId="governance-templates-table"
            data={templatesRes.data?.items ?? []}
            columns={templateCols}
            loading={templatesRes.status === 'loading'}
            error={templatesRes.error}
            emptyMessage={!hasAuth ? 'Sign in to view approved notification templates.' : ft("governanceOps.noNotificationTemplatesFound", "No notification templates found.")}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={templatesRes.data?.nextCursor ?? null}
            onNextPage={() => templatesRes.data?.nextCursor && setCursor(templatesRes.data.nextCursor)}
            onRefresh={templatesRes.reload}
          />
        </div>
      )}

      {activeTab === 'cities' && (
        <div className="space-y-4">
          <div
            data-testid="city-default-deny-note"
            className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-xs text-[var(--ao-ink-soft)]"
          >
            <strong>{ft("governanceOps.defaultDenyCityRollout", "Default-deny city rollout:")}</strong> New cities default to <code>DARK</code> with <code>launch_enabled = false</code>. Enabling launch on a <code>DARK</code> city is rejected server-side.
          </div>
          {hasAuth && isAdmin && (
            <SurfaceCard elevation={1} padding="md">
              <form onSubmit={handleUpsertCity} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.cityCodeAZ", "City Code (A-Z)")}</span>
                    <input
                      type="text"
                      maxLength={8}
                      required
                      value={cityCode}
                      onChange={(e) => setCityCode(e.target.value)}
                      placeholder="VTZ"
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.cityName", "City Name")}</span>
                    <input
                      type="text"
                      maxLength={80}
                      required
                      value={cityName}
                      onChange={(e) => setCityName(e.target.value)}
                      placeholder="Visakhapatnam"
                      className={FIELD_CLASS}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.pilotTier", "Pilot Tier")}</span>
                    <select
                      value={cityTier}
                      onChange={(e) => setCityTier(e.target.value as PilotTier)}
                      className={FIELD_CLASS}
                    >
                      {PILOT_TIERS.map((tier) => (
                        <option key={tier} value={tier}>
                          {tier}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--ao-ink-soft)] min-h-11">
                    <input
                      type="checkbox"
                      checked={cityEnabled}
                      onChange={(e) => setCityEnabled(e.target.checked)}
                    />
                    <span>{ft("governanceOps.launchEnabled", "Launch Enabled")}</span>
                  </label>
                </div>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  {ft("governanceOps.saveCityLaunchConfig", "Save City Launch Config")}
                </Button>
              </form>
            </SurfaceCard>
          )}
          <DataTableShell
            ariaLabel="Multi-city launch configurations"
            testId="governance-cities-table"
            data={citiesRes.data?.items ?? []}
            columns={cityCols}
            loading={citiesRes.status === 'loading'}
            error={citiesRes.error}
            emptyMessage={!hasAuth ? 'Sign in to inspect city launch flags.' : ft("governanceOps.noCityLaunchConfigurationsRecordedYet", "No city launch configurations recorded yet.")}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={citiesRes.data?.nextCursor ?? null}
            onNextPage={() => citiesRes.data?.nextCursor && setCursor(citiesRes.data.nextCursor)}
            onRefresh={citiesRes.reload}
          />
        </div>
      )}

      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Append-only maker-checker policy decisions. Self-approval is blocked at both API and PostgreSQL CHECK constraint layers.
          </p>
          {latestApproval && (
            <MakerCheckerDiffCard
              title={`Latest Policy Decision: ${latestApproval.policyKey}`}
              referenceId={`v${latestApproval.version} · Effective ${latestApproval.effectiveDate}`}
              statusLabel={latestApproval.decision}
              statusTone={BADGE_TONES[latestApproval.decision] ?? 'neutral'}
              makerLabel={latestApproval.makerUserId.slice(0, 8)}
              checkerLabel={latestApproval.checkerUserId.slice(0, 8)}
              diffs={[
                {
                  field: 'Decision',
                  before: 'PENDING',
                  after: latestApproval.decision,
                },
                {
                  field: 'Policy Version',
                  before: latestApproval.version > 1 ? `v${latestApproval.version - 1}` : 'Draft',
                  after: `v${latestApproval.version}`,
                  numeric: true,
                },
                {
                  field: 'Effective Date',
                  before: 'Unscheduled',
                  after: latestApproval.effectiveDate,
                  numeric: true,
                },
              ]}
              footer={
                <MaskedIdentifierChip
                  label={ft("governanceOps.policySha256", "Policy SHA-256")}
                  maskedValue={`${latestApproval.policySha256.slice(0, 10)}…${latestApproval.policySha256.slice(-6)}`}
                />
              }
            />
          )}
          {hasAuth && isAdmin && (
            <SurfaceCard elevation={1} padding="md">
              <form onSubmit={handleCreatePolicyApproval} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.policyKey", "Policy Key")}</span>
                    <input
                      type="text"
                      required
                      value={polKey}
                      onChange={(e) => setPolKey(e.target.value)}
                      placeholder="dpdp.retention.v1"
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.version", "Version")}</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={polVersion}
                      onChange={(e) => setPolVersion(e.target.value)}
                      className={`${FIELD_CLASS} tabular-nums`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.decision", "Decision")}</span>
                    <select
                      value={polDecision}
                      onChange={(e) => setPolDecision(e.target.value as PolicyDecision)}
                      className={FIELD_CLASS}
                    >
                      {POLICY_DECISIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.makerUserUuid", "Maker User UUID")}</span>
                    <input
                      type="text"
                      required
                      value={polMakerId}
                      onChange={(e) => setPolMakerId(e.target.value)}
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.effectiveDateYyyyMmDd", "Effective Date (YYYY-MM-DD)")}</span>
                    <input
                      type="text"
                      pattern="\d{4}-\d{2}-\d{2}"
                      required
                      value={polEffectiveDate}
                      onChange={(e) => setPolEffectiveDate(e.target.value)}
                      className={`${FIELD_CLASS} font-mono tabular-nums`}
                    />
                  </label>
                  <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                    <span>{ft("governanceOps.policySha25664Hex", "Policy SHA-256 (64 hex)")}</span>
                    <input
                      type="text"
                      pattern="[0-9a-fA-F]{64}"
                      required
                      value={polSha}
                      onChange={(e) => setPolSha(e.target.value)}
                      className={`${FIELD_CLASS} font-mono`}
                    />
                  </label>
                </div>
                <Button type="submit" variant="primary" disabled={busy} className="text-xs">
                  {ft("governanceOps.recordPolicyDecision", "Record Policy Decision")}
                </Button>
              </form>
            </SurfaceCard>
          )}
          <DataTableShell
            ariaLabel="Policy approvals ledger"
            testId="governance-approvals-table"
            data={approvalsRes.data?.items ?? []}
            columns={approvalCols}
            loading={approvalsRes.status === 'loading'}
            error={approvalsRes.error}
            emptyMessage={!hasAuth ? 'Sign in to inspect policy approval records.' : ft("governanceOps.noPolicyApprovalsRecordedYet", "No policy approvals recorded yet.")}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={approvalsRes.data?.nextCursor ?? null}
            onNextPage={() => approvalsRes.data?.nextCursor && setCursor(approvalsRes.data.nextCursor)}
            onRefresh={approvalsRes.reload}
          />
        </div>
      )}
    </section>
  );
}

export default GovernanceOpsPanel;
