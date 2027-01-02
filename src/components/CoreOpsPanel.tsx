/**
 * AtithiOps V14.67 — Wave P Core Operating Loop Panel
 * (`B2`, `B7`, `B8`, `A-02`, `B-03`, `C9`).
 *
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge,
 * role-filtered `visibleTabs` with `isTabAllowed` gating on every resource hook,
 * formula-safe `papaparse` (`escapeFormulae: true`) CSV preview & import for `A-02`.
 * Zero raw Aadhaar/PAN/OTP/phone/email/exact GPS.
 */
import { useFeatureText } from '../i18n/useFeatureText';
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import Papa from 'papaparse';
import { Briefcase, ShieldCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { Button, StatusPill, SurfaceCard, type StatusPillTone } from '../ui';
import { usePilotOpsResource, type PilotOpsResourceState } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  CORE_OPS_LIVE_BADGE,
  CORE_OPS_OFFLINE_BADGE,
  MASKED_ALIAS_PATTERN,
  agencyPermissionListResponseSchema,
  buyerDelegationListResponseSchema,
  correctionListResponseSchema,
  createAgencyPermission,
  createBookingCorrection,
  createBuyerDelegation,
  createCoreBooking,
  createOvertimeAdjustment,
  decideBookingCorrection,
  decideOvertimeAdjustment,
  fetchAgencyPermissions,
  fetchBookingCorrections,
  fetchBuyerDelegations,
  fetchOvertimeAdjustments,
  fetchRosterImportBatches,
  overtimeListResponseSchema,
  rosterBatchListResponseSchema,
  submitRosterImportBatch,
  updateAgencyPermission,
  updateBuyerDelegation,
  type AgencyPermissionItem,
  type AgencyPermissionListResponse,
  type BuyerDelegationItem,
  type BuyerDelegationListResponse,
  type CorrectionItem,
  type CorrectionListResponse,
  type OvertimeItem,
  type OvertimeListResponse,
  type RosterBatch,
  type RosterBatchListResponse,
} from '../domain/wavePClient';

export interface CoreOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

type CoreOpsTab =
  | 'create-event'
  | 'overtime'
  | 'corrections'
  | 'roster-imports'
  | 'buyer-delegations'
  | 'agency-permissions';

const TABS: Array<{
  id: CoreOpsTab;
  label: string;
  roles: Array<'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN'>;
}> = [
  { id: 'create-event', label: 'Post Event', roles: ['BUYER', 'ADMIN'] },
  { id: 'overtime', label: 'Overtime', roles: ['BUYER', 'AGENCY', 'ADMIN'] },
  { id: 'corrections', label: 'Corrections', roles: ['BUYER', 'AGENCY', 'ADMIN'] },
  { id: 'roster-imports', label: 'Roster CSV', roles: ['AGENCY', 'ADMIN'] },
  { id: 'buyer-delegations', label: 'Delegations', roles: ['BUYER', 'ADMIN'] },
  { id: 'agency-permissions', label: 'Staff Scopes', roles: ['AGENCY', 'ADMIN'] },
];

interface ParsedCsvPreviewRow {
  alias: string;
  roleName: string;
  priorityRank: number;
  valid: boolean;
}

function statusPillTone(status: string): StatusPillTone {
  if (status === 'APPROVED' || status === 'COMPLETED') return 'success';
  if (status === 'REJECTED') return 'danger';
  return 'warn';
}

export function formatCoreOpsReadError<T>(
  res: Pick<PilotOpsResourceState<T>, 'status' | 'error' | 'errorCode'>
): string | null {
  if (res.status !== 'error' && !(res.status === 'preview' && Boolean(res.error))) {
    return null;
  }
  const code = res.errorCode?.trim();
  if (code === 'HTTP_401' || code === 'UNAUTHORIZED') {
    return 'HTTP_401: Session expired or unauthorized — sign in again and retry.';
  }
  if (code === 'HTTP_503' || code === 'SERVICE_UNAVAILABLE') {
    return 'HTTP_503: Live service temporarily unavailable — retry in a moment.';
  }
  if (code === 'NETWORK_ERROR' || code === 'HTTP_0') {
    return 'NETWORK_ERROR: Unable to reach server — check connection and retry.';
  }
  const rawMsg = res.error?.trim() || 'Unable to load records — retry.';
  const safeMsg =
    /\b(select|insert|update|delete|from|where)\b|bearer\s+[a-z0-9._-]+|eyj[a-z0-9._-]+|postgres:\/\//i.test(
      rawMsg
    )
      ? 'Unable to load live records — retry in a moment.'
      : rawMsg;
  return code ? `${code}: ${safeMsg}` : safeMsg;
}

export function CoreOpsPanel({ authToken, authUser }: CoreOpsPanelProps) {
  const ft = useFeatureText();
  const visibleTabs = useMemo(() => {
    const role = authUser?.role;
    if (!role) return TABS;
    return TABS.filter((t) => t.roles.includes(role));
  }, [authUser?.role]);

  const [activeTab, setActiveTab] = useState<CoreOpsTab>(visibleTabs[0]?.id ?? 'create-event');
  const [cursor, setCursor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [mutError, setMutError] = useState<string | null>(null);

  // B2 Booking form
  const [bkTitle, setBkTitle] = useState('');
  const [bkRoleCode, setBkRoleCode] = useState('BANQUET_SERVER');
  const [bkHeadcount, setBkHeadcount] = useState('25');
  const [bkStartsAt, setBkStartsAt] = useState('');
  const [bkEndsAt, setBkEndsAt] = useState('');
  const [bkPropertyId, setBkPropertyId] = useState('');
  const [lastBookingId, setLastBookingId] = useState<string | null>(null);

  // B7 Overtime form
  const [otBookingId, setOtBookingId] = useState('');
  const [otExtraMin, setOtExtraMin] = useState('60');
  const [otBreakMin, setOtBreakMin] = useState('15');
  const [otReason, setOtReason] = useState('');

  // B8 Correction form
  const [crBookingId, setCrBookingId] = useState('');
  const [crField, setCrField] = useState<'HEADCOUNT' | 'SHIFT_TIME' | 'ROLE_CODE' | 'TITLE'>('HEADCOUNT');
  const [crValue, setCrValue] = useState('');
  const [crReason, setCrReason] = useState('');

  // A-02 Roster CSV import state
  const [csvText, setCsvText] = useState('alias,roleName,priorityRank\nWKR-A101,Banquet Server,1\nWKR-B202,Steward,2');
  const [previewRows, setPreviewRows] = useState<ParsedCsvPreviewRow[]>([]);

  // B-03 Buyer delegation form
  const [delLabel, setDelLabel] = useState('');
  const [delScope, setDelScope] = useState<'CREATE_EVENT' | 'VIEW_QUOTES' | 'APPROVE_OVERTIME' | 'GATE_QR'>('CREATE_EVENT');

  // C9 Agency permission form
  const [agLabel, setAgLabel] = useState('');
  const [agScope, setAgScope] = useState<'MANAGE_ROSTER' | 'SUBMIT_QUOTES' | 'STANDBY_DESK' | 'COMPLIANCE_READ'>('MANAGE_ROSTER');

  useEffect(() => {
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === activeTab)) {
      setActiveTab(visibleTabs[0].id);
      setCursor(null);
      setFeedback(null);
      setMutError(null);
    }
  }, [visibleTabs, activeTab]);

  const isTabAllowed = visibleTabs.some((t) => t.id === activeTab);

  const overtimeRes = usePilotOpsResource<OvertimeListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'overtime'),
    resourceKey: `wp-ot|${cursor ?? ''}`,
    loader: (t) => fetchOvertimeAdjustments(t, { limit: 20, cursor }),
    schema: overtimeListResponseSchema,
    previewData: null,
  });

  const correctionsRes = usePilotOpsResource<CorrectionListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'corrections'),
    resourceKey: `wp-corr|${cursor ?? ''}`,
    loader: (t) => fetchBookingCorrections(t, { limit: 20, cursor }),
    schema: correctionListResponseSchema,
    previewData: null,
  });

  const rosterRes = usePilotOpsResource<RosterBatchListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'roster-imports'),
    resourceKey: `wp-roster|${cursor ?? ''}`,
    loader: (t) => fetchRosterImportBatches(t, { limit: 20, cursor }),
    schema: rosterBatchListResponseSchema,
    previewData: null,
  });

  const delegationsRes = usePilotOpsResource<BuyerDelegationListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'buyer-delegations'),
    resourceKey: `wp-del|${cursor ?? ''}`,
    loader: (t) => fetchBuyerDelegations(t, { limit: 20, cursor }),
    schema: buyerDelegationListResponseSchema,
    previewData: null,
  });

  const agencyPermRes = usePilotOpsResource<AgencyPermissionListResponse>({
    authToken,
    enabled: Boolean(authToken && isTabAllowed && activeTab === 'agency-permissions'),
    resourceKey: `wp-agp|${cursor ?? ''}`,
    loader: (t) => fetchAgencyPermissions(t, { limit: 20, cursor }),
    schema: agencyPermissionListResponseSchema,
    previewData: null,
  });

  const isLive =
    activeTab === 'create-event'
      ? Boolean(authToken && lastBookingId)
      : activeTab === 'overtime'
        ? overtimeRes.status === 'live'
        : activeTab === 'corrections'
          ? correctionsRes.status === 'live'
          : activeTab === 'roster-imports'
            ? rosterRes.status === 'live'
            : activeTab === 'buyer-delegations'
              ? delegationsRes.status === 'live'
              : agencyPermRes.status === 'live';

  const activeReadRes =
    activeTab === 'overtime'
      ? overtimeRes
      : activeTab === 'corrections'
        ? correctionsRes
        : activeTab === 'roster-imports'
          ? rosterRes
          : activeTab === 'buyer-delegations'
            ? delegationsRes
            : activeTab === 'agency-permissions'
              ? agencyPermRes
              : null;

  const activeReadError = activeReadRes ? formatCoreOpsReadError(activeReadRes) : null;
  const activeReadLoading = activeReadRes?.status === 'loading';

  const handleTabChange = (next: CoreOpsTab) => {
    if (!visibleTabs.some((t) => t.id === next)) return;
    setActiveTab(next);
    setCursor(null);
    setFeedback(null);
    setMutError(null);
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createCoreBooking(authToken, {
      title: bkTitle.trim(),
      roleCode: bkRoleCode.trim().toUpperCase(),
      headcount: Number(bkHeadcount),
      startsAt: bkStartsAt.trim(),
      endsAt: bkEndsAt.trim(),
      ...(bkPropertyId.trim() ? { propertyId: bkPropertyId.trim() } : {}),
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setLastBookingId(res.data.booking.id);
    setOtBookingId(res.data.booking.id);
    setCrBookingId(res.data.booking.id);
    setBkTitle('');
    setFeedback(`Created OPEN booking ${res.data.booking.id.slice(0, 8)}…`);
  };

  const handleCreateOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createOvertimeAdjustment(authToken, {
      bookingId: otBookingId.trim(),
      extraMinutes: Number(otExtraMin),
      breakMinutes: Number(otBreakMin),
      reason: otReason.trim(),
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setOtReason('');
    setFeedback(`Submitted overtime request (${res.data.item.extraMinutes}m).`);
    overtimeRes.reload();
  };

  const handleDecideOvertime = async (row: OvertimeItem, status: 'APPROVED' | 'REJECTED') => {
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await decideOvertimeAdjustment(authToken, row.id, {
      status,
      expectedRowVersion: row.rowVersion,
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(`Overtime marked ${res.data.item.status} (v${res.data.item.rowVersion}).`);
    overtimeRes.reload();
  };

  const handleCreateCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createBookingCorrection(authToken, {
      bookingId: crBookingId.trim(),
      fieldName: crField,
      proposedValue: crValue.trim(),
      reason: crReason.trim(),
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setCrValue('');
    setCrReason('');
    setFeedback(`Submitted ${res.data.item.fieldName} correction for maker-checker review.`);
    correctionsRes.reload();
  };

  const handleDecideCorrection = async (row: CorrectionItem, status: 'APPROVED' | 'REJECTED') => {
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await decideBookingCorrection(authToken, row.id, {
      status,
      expectedRowVersion: row.rowVersion,
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(`Correction marked ${res.data.item.status} (v${res.data.item.rowVersion}).`);
    correctionsRes.reload();
  };

  const handlePreviewCsv = () => {
    setMutError(null);
    setFeedback(null);
    const parsed = Papa.parse<Record<string, unknown>>(csvText, {
      header: true,
      skipEmptyLines: true,
    });
    const rows: ParsedCsvPreviewRow[] = (parsed.data ?? []).slice(0, 500).map((r) => {
      const alias = String(r.alias ?? '').trim();
      const roleName = String(r.roleName ?? '').trim();
      const rank = Number(r.priorityRank ?? 0);
      const valid =
        MASKED_ALIAS_PATTERN.test(alias) &&
        roleName.length >= 1 &&
        roleName.length <= 64 &&
        Number.isInteger(rank) &&
        rank >= 1 &&
        rank <= 999;
      return { alias, roleName, priorityRank: Number.isFinite(rank) ? rank : 0, valid };
    });
    setPreviewRows(rows);
    const validCount = rows.filter((r) => r.valid).length;
    setFeedback(`Preview ready: ${validCount} valid masked aliases, ${rows.length - validCount} rejected.`);
  };

  const handleDownloadTemplate = () => {
    const safeCsv = Papa.unparse(
      [
        { alias: 'WKR-A101', roleName: 'Banquet Server', priorityRank: 1 },
        { alias: 'WKR-B202', roleName: 'Steward', priorityRank: 2 },
      ],
      { escapeFormulae: true }
    );
    const blob = new Blob([safeCsv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'roster-masked-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportRoster = async () => {
    if (!authToken) return;
    const rowsToSend = previewRows.length > 0
      ? previewRows.map((r) => ({ alias: r.alias, roleName: r.roleName, priorityRank: r.priorityRank }))
      : [];
    if (rowsToSend.length === 0) {
      setMutError('Preview CSV rows before submitting import.');
      return;
    }
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await submitRosterImportBatch(authToken, rowsToSend);
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(
      `Imported batch ${res.data.batch.status}: ${res.data.batch.acceptedRows} accepted, ${res.data.batch.rejectedRows} rejected.`
    );
    setPreviewRows([]);
    rosterRes.reload();
  };

  const handleCreateDelegation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createBuyerDelegation(authToken, {
      delegateLabelMasked: delLabel.trim().toUpperCase(),
      permissionScope: delScope,
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setDelLabel('');
    setFeedback(`Added delegation ${res.data.item.delegateLabelMasked} (${res.data.item.permissionScope}).`);
    delegationsRes.reload();
  };

  const handleToggleDelegation = async (row: BuyerDelegationItem) => {
    if (!authToken) return;
    setSaving(true);
    setMutError(null);
    const res = await updateBuyerDelegation(authToken, row.id, {
      expectedRowVersion: row.rowVersion,
      active: !row.active,
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(`Updated delegation ${res.data.item.delegateLabelMasked} (v${res.data.item.rowVersion}).`);
    delegationsRes.reload();
  };

  const handleCreateAgencyPerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setSaving(true);
    setFeedback(null);
    setMutError(null);
    const res = await createAgencyPermission(authToken, {
      staffLabelMasked: agLabel.trim().toUpperCase(),
      permissionScope: agScope,
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setAgLabel('');
    setFeedback(`Added scope ${res.data.item.staffLabelMasked} (${res.data.item.permissionScope}).`);
    agencyPermRes.reload();
  };

  const handleToggleAgencyPerm = async (row: AgencyPermissionItem) => {
    if (!authToken) return;
    setSaving(true);
    setMutError(null);
    const res = await updateAgencyPermission(authToken, row.id, {
      expectedRowVersion: row.rowVersion,
      active: !row.active,
    });
    setSaving(false);
    if (!res.ok) {
      setMutError(`${res.code}: ${res.error}`);
      return;
    }
    setFeedback(`Updated scope ${res.data.item.staffLabelMasked} (v${res.data.item.rowVersion}).`);
    agencyPermRes.reload();
  };

  const overtimeCols = useMemo<ColumnDef<OvertimeItem>[]>(
    () => [
      { header: 'Booking', accessorFn: (r) => r.bookingId.slice(0, 8) },
      {
        header: ft("coreOps.extraM", "Extra (m)"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink)]">
            {row.original.extraMinutes}
          </span>
        ),
      },
      {
        header: ft("coreOps.breakM", "Break (m)"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink-soft)]">
            {row.original.breakMinutes}
          </span>
        ),
      },
      { header: ft("coreOps.reason", "Reason"), accessorKey: 'reason' },
      {
        header: ft("coreOps.status", "Status"),
        cell: ({ row }) => (
          <StatusPill tone={statusPillTone(row.original.status)} label={row.original.status} />
        ),
      },
      {
        header: ft("coreOps.action", "Action"),
        cell: ({ row }) => {
          const item = row.original;
          const canDecide =
            item.status === 'SUBMITTED' &&
            (authUser?.role === 'ADMIN' || authUser?.role === 'BUYER') &&
            item.requestedByUserId !== authUser?.sub;
          if (!canDecide) return <span className="text-xs text-[var(--ao-muted)]">—</span>;
          return (
            <div className="flex flex-wrap gap-1.5">
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void handleDecideOvertime(item, 'APPROVED')}
                className="text-xs"
              >
                {ft("coreOps.approve", "Approve")}
              </Button>
              <Button
                variant="danger"
                disabled={saving}
                onClick={() => void handleDecideOvertime(item, 'REJECTED')}
                className="text-xs"
              >
                {ft("coreOps.reject", "Reject")}
              </Button>
            </div>
          );
        },
      },
    ],
    [ft, authUser?.sub, authUser?.role, saving]
  );

  const correctionCols = useMemo<ColumnDef<CorrectionItem>[]>(
    () => [
      { header: 'Booking', accessorFn: (r) => r.bookingId.slice(0, 8) },
      { header: ft("coreOps.field", "Field"), accessorKey: 'fieldName' },
      { header: ft("coreOps.proposed", "Proposed"), accessorKey: 'proposedValue' },
      { header: ft("coreOps.reason", "Reason"), accessorKey: 'reason' },
      {
        header: ft("coreOps.status", "Status"),
        cell: ({ row }) => (
          <StatusPill tone={statusPillTone(row.original.status)} label={row.original.status} />
        ),
      },
      {
        header: ft("coreOps.makerChecker", "Maker-Checker"),
        cell: ({ row }) => {
          const item = row.original;
          if (item.status !== 'SUBMITTED' || item.requestedByUserId === authUser?.sub) {
            return <span className="text-xs text-[var(--ao-muted)]">—</span>;
          }
          return (
            <div className="flex flex-wrap gap-1.5">
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void handleDecideCorrection(item, 'APPROVED')}
                className="text-xs"
              >
                {ft("coreOps.approve", "Approve")}
              </Button>
              <Button
                variant="danger"
                disabled={saving}
                onClick={() => void handleDecideCorrection(item, 'REJECTED')}
                className="text-xs"
              >
                {ft("coreOps.reject", "Reject")}
              </Button>
            </div>
          );
        },
      },
    ],
    [ft, authUser?.sub, saving]
  );

  const rosterCols = useMemo<ColumnDef<RosterBatch>[]>(
    () => [
      { header: ft("coreOps.batch", "Batch"), accessorFn: (r) => r.id.slice(0, 8) },
      {
        header: ft("coreOps.total", "Total"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink)]">
            {row.original.totalRows}
          </span>
        ),
      },
      {
        header: ft("coreOps.accepted", "Accepted"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-success-fg)]">
            {row.original.acceptedRows}
          </span>
        ),
      },
      {
        header: ft("coreOps.rejected", "Rejected"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-danger-fg)]">
            {row.original.rejectedRows}
          </span>
        ),
      },
      {
        header: ft("coreOps.status", "Status"),
        cell: ({ row }) => (
          <StatusPill tone={statusPillTone(row.original.status)} label={row.original.status} />
        ),
      },
      {
        header: ft("coreOps.created", "Created"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink-soft)]">
            {row.original.createdAt.slice(0, 19)}
          </span>
        ),
      },
    ],
    [ft]
  );

  const delegationCols = useMemo<ColumnDef<BuyerDelegationItem>[]>(
    () => [
      { header: ft("coreOps.delegate", "Delegate"), accessorKey: 'delegateLabelMasked' },
      { header: ft("coreOps.scope", "Scope"), accessorKey: 'permissionScope' },
      { header: ft("coreOps.active", "Active"), accessorFn: (r) => (r.active ? 'YES' : 'NO') },
      {
        header: ft("coreOps.ver", "Ver"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink-soft)]">
            {row.original.rowVersion}
          </span>
        ),
      },
      {
        header: ft("coreOps.toggle", "Toggle"),
        cell: ({ row }) => (
          <Button
            variant="secondary"
            disabled={saving}
            onClick={() => void handleToggleDelegation(row.original)}
            className="text-xs"
          >
            {row.original.active ? ft("coreOps.revoke", "Revoke") : ft("coreOps.activate", "Activate")}
          </Button>
        ),
      },
    ],
    [ft, saving]
  );

  const agencyPermCols = useMemo<ColumnDef<AgencyPermissionItem>[]>(
    () => [
      { header: ft("coreOps.staffAlias", "Staff Alias"), accessorKey: 'staffLabelMasked' },
      { header: ft("coreOps.scope", "Scope"), accessorKey: 'permissionScope' },
      { header: ft("coreOps.active", "Active"), accessorFn: (r) => (r.active ? 'YES' : 'NO') },
      {
        header: ft("coreOps.ver", "Ver"),
        cell: ({ row }) => (
          <span className="font-mono tabular-nums text-[var(--ao-ink-soft)]">
            {row.original.rowVersion}
          </span>
        ),
      },
      {
        header: ft("coreOps.toggle", "Toggle"),
        cell: ({ row }) => (
          <Button
            variant="secondary"
            disabled={saving}
            onClick={() => void handleToggleAgencyPerm(row.original)}
            className="text-xs"
          >
            {row.original.active ? ft("coreOps.revoke", "Revoke") : ft("coreOps.activate", "Activate")}
          </Button>
        ),
      },
    ],
    [ft, saving]
  );

  const fieldClass =
    'ao-focus min-h-11 border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] px-3 py-2 text-xs bg-[var(--ao-surface)] text-[var(--ao-ink)]';

  if (visibleTabs.length === 0) {
    return (
      <SurfaceCard elevation={1} className="text-center text-xs text-[var(--ao-ink-soft)]">
        {ft("coreOps.coreOperatingWorkflowsAreScopedToBuyerAgency", "Core operating workflows are scoped to BUYER, AGENCY, and ADMIN accounts. Worker fees remain ₹0 forever.")}
      </SurfaceCard>
    );
  }

  return (
    <section className="min-w-0 max-w-full [overflow-wrap:anywhere] space-y-4">
      <SurfaceCard elevation={1} padding="md" className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
            {ft("coreOps.buyerAgencyOperations", "Buyer & Agency Operations")}
          </p>
          <div className="flex items-center gap-2">
            <Briefcase className="w-5 h-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
              {ft("coreOps.bookingsOvertimeApprovals", "Bookings, Overtime & Approvals")}
            </h2>
          </div>
        </div>
        <StatusPill
          tone={isLive ? 'success' : 'neutral'}
          label={isLive ? CORE_OPS_LIVE_BADGE : CORE_OPS_OFFLINE_BADGE}
          mono
        />
      </SurfaceCard>

      <div role="tablist" aria-label={ft("coreOps.coreOperatingLoopTabs", "Core operating loop tabs")} className="flex flex-wrap gap-2">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={activeTab === t.id}
            onClick={() => handleTabChange(t.id)}
            className={`ao-focus px-3 py-2 text-xs font-medium rounded-[var(--ao-radius-md)] border min-h-11 ${
              activeTab === t.id
                ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
            }`}
          >
            {t.label === "Post Event" ? ft("coreOps.postEvent", "Post Event") : t.label === "Overtime" ? ft("coreOps.overtime", "Overtime") : t.label === "Corrections" ? ft("coreOps.corrections", "Corrections") : t.label === "Roster CSV" ? ft("coreOps.rosterCsv", "Roster CSV") : t.label === "Delegations" ? ft("coreOps.delegations", "Delegations") : t.label === "Staff Scopes" ? ft("coreOps.staffScopes", "Staff Scopes") : t.label}
          </button>
        ))}
      </div>

      {!authToken && (
        <div
          role="status"
          className="bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)] text-xs rounded-[var(--ao-radius-md)] p-3"
        >
          {ft("coreOps.signInWithAVerifiedProductSessionTo", "Sign in with a verified product session to load live PG16 records and submit core operations. Zero sample rows are substituted offline.")}
        </div>
      )}
      {activeReadError && activeReadRes && (
        <div
          role="alert"
          data-testid="core-ops-error-banner"
          className="flex flex-wrap items-center justify-between gap-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] text-xs rounded-[var(--ao-radius-md)] p-3"
        >
          <span className="min-w-0 break-words">{activeReadError}</span>
          <Button
            type="button"
            variant="secondary"
            data-testid="core-ops-retry-btn"
            onClick={() => activeReadRes.reload()}
            disabled={activeReadLoading}
            className="min-h-11 text-xs shrink-0"
          >
            {ft("coreOps.retry", "Retry")}
          </Button>
        </div>
      )}
      {feedback && (
        <div role="status" className="bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] text-[var(--ao-success-fg)] text-xs rounded-[var(--ao-radius-md)] p-3">
          {feedback}
        </div>
      )}
      {mutError && (
        <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] text-xs rounded-[var(--ao-radius-md)] p-3">
          {mutError}
        </div>
      )}

      {activeTab === 'create-event' && (() => {
        const invalidTimeOrder =
          Boolean(bkStartsAt.trim() && bkEndsAt.trim()) &&
          !Number.isNaN(Date.parse(bkStartsAt)) &&
          !Number.isNaN(Date.parse(bkEndsAt)) &&
          Date.parse(bkEndsAt) <= Date.parse(bkStartsAt);
        const invalidHeadcount =
          bkHeadcount.trim() !== '' &&
          (!Number.isInteger(Number(bkHeadcount)) || Number(bkHeadcount) < 1 || Number(bkHeadcount) > 500);
        return (
          <SurfaceCard elevation={1} padding="md">
            <form onSubmit={(e) => void handleCreateBooking(e)} className="space-y-5">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("coreOps.createShiftBooking", "Create Shift Booking")}</h3>
                <p className="text-xs text-[var(--ao-ink-soft)]">
                  {ft("coreOps.publishAnOpenShiftRequirementDirectlyToPg16", "Publish an open shift requirement directly to PG16. Buyer property scope is enforced server-side.")}
                </p>
              </div>

              <div className="rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
                  {ft("coreOps.01EventCrewRole", "01. Event & Crew Role")}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
                    <span>{ft("coreOps.eventTitle3120Chars", "Event Title (3–120 chars)")}</span>
                    <input
                      required
                      minLength={3}
                      maxLength={120}
                      value={bkTitle}
                      onChange={(e) => setBkTitle(e.target.value)}
                      placeholder={ft("coreOps.grandBallroomReception", "Grand Ballroom Reception")}
                      className={`${fieldClass} w-full`}
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
                    <span>{ft("coreOps.roleCode", "Role Code")}</span>
                    <input
                      required
                      value={bkRoleCode}
                      onChange={(e) => setBkRoleCode(e.target.value)}
                      placeholder="BANQUET_SERVER"
                      className={`${fieldClass} w-full font-mono`}
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
                    <span>{ft("coreOps.headcount1500", "Headcount (1–500)")}</span>
                    <input
                      required
                      type="number"
                      min={1}
                      max={500}
                      value={bkHeadcount}
                      onChange={(e) => setBkHeadcount(e.target.value)}
                      placeholder="25"
                      className={`${fieldClass} w-full font-mono tabular-nums`}
                    />
                    {invalidHeadcount && (
                      <span className="block text-[11px] text-[var(--ao-danger-fg)]">
                        {ft("coreOps.enterAWholeNumberBetween1And500", "Enter a whole number between 1 and 500.")}
                      </span>
                    )}
                  </label>
                </div>
              </div>

              <div className="rounded-[var(--ao-radius-md)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)]">
                  {ft("coreOps.02SchedulePropertyScope", "02. Schedule & Property Scope")}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
                    <span>{ft("coreOps.startTimeIso", "Start Time (ISO)")}</span>
                    <input
                      required
                      value={bkStartsAt}
                      onChange={(e) => setBkStartsAt(e.target.value)}
                      placeholder="2027-01-10T10:00:00Z"
                      className={`${fieldClass} w-full font-mono tabular-nums`}
                    />
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
                    <span>{ft("coreOps.endTimeIso", "End Time (ISO)")}</span>
                    <input
                      required
                      value={bkEndsAt}
                      onChange={(e) => setBkEndsAt(e.target.value)}
                      placeholder="2027-01-10T18:00:00Z"
                      className={`${fieldClass} w-full font-mono tabular-nums`}
                    />
                    {invalidTimeOrder && (
                      <span className="block text-[11px] text-[var(--ao-danger-fg)]">
                        {ft("coreOps.endTimeMustBeAfterStartTime", "End time must be after start time.")}
                      </span>
                    )}
                  </label>
                  <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
                    <span>{ft("coreOps.propertyUuidOptional", "Property UUID (optional)")}</span>
                    <input
                      value={bkPropertyId}
                      onChange={(e) => setBkPropertyId(e.target.value)}
                      placeholder={ft("coreOps.boundBuyerDefault", "Bound buyer default")}
                      className={`${fieldClass} w-full font-mono`}
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-[var(--ao-muted)] font-mono tabular-nums">
                  {ft("coreOps.lastCreated", "Last created:")} {lastBookingId ? lastBookingId : '—'}
                </span>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!authToken || saving || invalidTimeOrder || invalidHeadcount}
                  className="text-xs"
                >
                  {saving ? ft("coreOps.saving", "Saving…") : ft("coreOps.createOpenBooking", "Create OPEN Booking")}
                </Button>
              </div>
            </form>
          </SurfaceCard>
        );
      })()}

      {activeTab === 'overtime' && (
        <div className="space-y-4">
          <div
            role="note"
            className="flex items-start gap-2.5 px-4 py-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-brass-tint)] border border-[var(--ao-brass-border)] text-xs text-[var(--ao-brass)]"
          >
            <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>{ft("coreOps.makerCheckerControl", "Maker-Checker Control:")}</strong> {ft("coreOps.requestersCannotApproveTheirOwnOvertimeEntriesFinal", "Requesters cannot approve their own overtime entries. Final sign-off requires an authorized Buyer or Admin reviewer.")}
            </span>
          </div>
          <SurfaceCard elevation={1} padding="md" className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("coreOps.requestOvertimeAdjustment", "Request Overtime Adjustment")}</h3>
            <form onSubmit={(e) => void handleCreateOvertime(e)} className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <input
                required
                value={otBookingId}
                onChange={(e) => setOtBookingId(e.target.value)}
                placeholder={ft("coreOps.bookingUuid", "Booking UUID")}
                className={`${fieldClass} font-mono`}
              />
              <input
                required
                type="number"
                min={1}
                max={480}
                value={otExtraMin}
                onChange={(e) => setOtExtraMin(e.target.value)}
                placeholder={ft("coreOps.extraMin1480", "Extra min (1–480)")}
                className={`${fieldClass} font-mono tabular-nums`}
              />
              <input
                required
                type="number"
                min={0}
                max={120}
                value={otBreakMin}
                onChange={(e) => setOtBreakMin(e.target.value)}
                placeholder={ft("coreOps.breakMin0120", "Break min (0–120)")}
                className={`${fieldClass} font-mono tabular-nums`}
              />
              <input
                required
                maxLength={250}
                value={otReason}
                onChange={(e) => setOtReason(e.target.value)}
                placeholder={ft("coreOps.reasonNoRawPii", "Reason (no raw PII)")}
                className={fieldClass}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={!authToken || saving}
                className="text-xs"
              >
                {ft("coreOps.requestOt", "Request OT")}
              </Button>
            </form>
          </SurfaceCard>
          <DataTableShell
            ariaLabel="Overtime adjustments"
            columns={overtimeCols}
            data={overtimeRes.status === 'live' && overtimeRes.data ? overtimeRes.data.items : []}
            loading={overtimeRes.status === 'loading'}
            error={formatCoreOpsReadError(overtimeRes)}
            emptyMessage={
              overtimeRes.status === 'error'
                ? 'Unable to load overtime adjustments — use Retry above.'
                : !authToken
                  ? 'Sign in with a verified product session to view overtime adjustments.'
                  : ft("coreOps.noOvertimeAdjustmentsYet", "No overtime adjustments yet.")
            }
            onRefresh={overtimeRes.reload}
          />
        </div>
      )}

      {activeTab === 'corrections' && (
        <div className="space-y-4">
          <div
            role="note"
            className="flex items-start gap-2.5 px-4 py-3 rounded-[var(--ao-radius-md)] bg-[var(--ao-brass-tint)] border border-[var(--ao-brass-border)] text-xs text-[var(--ao-brass)]"
          >
            <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>{ft("coreOps.makerCheckerReview", "Maker-Checker Review:")}</strong> {ft("coreOps.submittedCorrectionsCreateAnImmutableAuditRecordA", "Submitted corrections create an immutable audit record. A separate authorized reviewer must approve or reject.")}
            </span>
          </div>
          <SurfaceCard elevation={1} padding="md" className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{ft("coreOps.submitShiftCorrection", "Submit Shift Correction")}</h3>
            <form onSubmit={(e) => void handleCreateCorrection(e)} className="grid grid-cols-1 md:grid-cols-5 gap-3">
              <input
                required
                value={crBookingId}
                onChange={(e) => setCrBookingId(e.target.value)}
                placeholder={ft("coreOps.bookingUuid", "Booking UUID")}
                className={`${fieldClass} font-mono`}
              />
              <select
                value={crField}
                onChange={(e) => setCrField(e.target.value as typeof crField)}
                className={fieldClass}
              >
                <option value="HEADCOUNT">HEADCOUNT</option>
                <option value="SHIFT_TIME">SHIFT_TIME</option>
                <option value="ROLE_CODE">ROLE_CODE</option>
                <option value="TITLE">TITLE</option>
              </select>
              <input
                required
                maxLength={120}
                value={crValue}
                onChange={(e) => setCrValue(e.target.value)}
                placeholder={ft("coreOps.proposedValue", "Proposed value")}
                className={fieldClass}
              />
              <input
                required
                maxLength={250}
                value={crReason}
                onChange={(e) => setCrReason(e.target.value)}
                placeholder={ft("coreOps.reasonNoRawPii", "Reason (no raw PII)")}
                className={fieldClass}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={!authToken || saving}
                className="text-xs"
              >
                {ft("coreOps.submitV2", "Submit v2")}
              </Button>
            </form>
          </SurfaceCard>
          <DataTableShell
            ariaLabel="Booking corrections"
            columns={correctionCols}
            data={correctionsRes.status === 'live' && correctionsRes.data ? correctionsRes.data.items : []}
            loading={correctionsRes.status === 'loading'}
            error={formatCoreOpsReadError(correctionsRes)}
            emptyMessage={
              correctionsRes.status === 'error'
                ? 'Unable to load booking corrections — use Retry above.'
                : !authToken
                  ? 'Sign in with a verified product session to view booking corrections.'
                  : ft("coreOps.noBookingCorrectionsYet", "No booking corrections yet.")
            }
            onRefresh={correctionsRes.reload}
          />
        </div>
      )}

      {activeTab === 'roster-imports' && (
        <div className="space-y-4">
          <SurfaceCard elevation={1} padding="md" className="space-y-4">
            <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <li className="rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] px-3 py-2 font-medium text-[var(--ao-ink)]">
                {ft("coreOps.1DownloadTemplate", "1. Download Template")}
              </li>
              <li
                className={`rounded-[var(--ao-radius-md)] border px-3 py-2 font-medium ${
                  previewRows.length > 0
                    ? 'border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)]'
                    : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-[var(--ao-ink)]'
                }`}
              >
                {ft("coreOps.2ValidateMaskedCsv", "2. Validate Masked CSV")}
              </li>
              <li
                className={`rounded-[var(--ao-radius-md)] border px-3 py-2 font-medium ${
                  previewRows.length > 0 && authToken
                    ? 'border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)]'
                    : 'border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)]'
                }`}
              >
                {ft("coreOps.3SubmitRoster", "3. Submit Roster")}
              </li>
            </ol>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[var(--ao-ink-soft)]">
                Masked aliases only (<code>^[A-Z]&#123;2,4&#125;-[0-9A-F]&#123;4,6&#125;$</code>). Raw phone/Aadhaar/PAN/names are rejected automatically.
              </p>
              <Button variant="secondary" onClick={handleDownloadTemplate} className="text-xs">
                {ft("coreOps.downloadFormulaSafeTemplate", "Download Formula-Safe Template")}
              </Button>
            </div>
            <textarea
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="ao-focus w-full font-mono text-xs border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] p-2 bg-[var(--ao-surface)] text-[var(--ao-ink)]"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={handlePreviewCsv} className="text-xs">
                {ft("coreOps.previewCsvRows", "Preview CSV Rows")}
              </Button>
              <Button
                variant="primary"
                disabled={!authToken || saving || previewRows.length === 0}
                onClick={() => void handleImportRoster()}
                className="text-xs"
              >
                Import Masked Batch ({previewRows.length})
              </Button>
            </div>
          </SurfaceCard>
          <DataTableShell
            ariaLabel="Roster import batches"
            columns={rosterCols}
            data={rosterRes.status === 'live' && rosterRes.data ? rosterRes.data.items : []}
            loading={rosterRes.status === 'loading'}
            error={formatCoreOpsReadError(rosterRes)}
            emptyMessage={
              rosterRes.status === 'error'
                ? 'Unable to load roster import batches — use Retry above.'
                : !authToken
                  ? 'Sign in with a verified product session to view roster import batches.'
                  : ft("coreOps.noRosterImportBatchesYet", "No roster import batches yet.")
            }
            onRefresh={rosterRes.reload}
          />
        </div>
      )}

      {activeTab === 'buyer-delegations' && (
        <div className="space-y-4">
          <SurfaceCard elevation={1} padding="sm">
            <form onSubmit={(e) => void handleCreateDelegation(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                required
                value={delLabel}
                onChange={(e) => setDelLabel(e.target.value)}
                placeholder={ft("coreOps.maskedAliasEGMgr10a2", "Masked alias (e.g. MGR-10A2)")}
                className={`${fieldClass} font-mono`}
              />
              <select
                value={delScope}
                onChange={(e) => setDelScope(e.target.value as typeof delScope)}
                className={fieldClass}
              >
                <option value="CREATE_EVENT">CREATE_EVENT</option>
                <option value="VIEW_QUOTES">VIEW_QUOTES</option>
                <option value="APPROVE_OVERTIME">APPROVE_OVERTIME</option>
                <option value="GATE_QR">GATE_QR</option>
              </select>
              <Button
                type="submit"
                variant="primary"
                disabled={!authToken || saving}
                className="text-xs"
              >
                {ft("coreOps.addDelegation", "Add Delegation")}
              </Button>
            </form>
          </SurfaceCard>
          <DataTableShell
            ariaLabel="Buyer delegations"
            columns={delegationCols}
            data={delegationsRes.status === 'live' && delegationsRes.data ? delegationsRes.data.items : []}
            loading={delegationsRes.status === 'loading'}
            error={formatCoreOpsReadError(delegationsRes)}
            emptyMessage={
              delegationsRes.status === 'error'
                ? 'Unable to load buyer delegations — use Retry above.'
                : !authToken
                  ? 'Sign in with a verified product session to view buyer delegations.'
                  : ft("coreOps.noDelegationsConfigured", "No delegations configured.")
            }
            onRefresh={delegationsRes.reload}
          />
        </div>
      )}

      {activeTab === 'agency-permissions' && (
        <div className="space-y-4">
          <SurfaceCard elevation={1} padding="sm">
            <form onSubmit={(e) => void handleCreateAgencyPerm(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                required
                value={agLabel}
                onChange={(e) => setAgLabel(e.target.value)}
                placeholder={ft("coreOps.maskedAliasEGSup44f0", "Masked alias (e.g. SUP-44F0)")}
                className={`${fieldClass} font-mono`}
              />
              <select
                value={agScope}
                onChange={(e) => setAgScope(e.target.value as typeof agScope)}
                className={fieldClass}
              >
                <option value="MANAGE_ROSTER">MANAGE_ROSTER</option>
                <option value="SUBMIT_QUOTES">SUBMIT_QUOTES</option>
                <option value="STANDBY_DESK">STANDBY_DESK</option>
                <option value="COMPLIANCE_READ">COMPLIANCE_READ</option>
              </select>
              <Button
                type="submit"
                variant="primary"
                disabled={!authToken || saving}
                className="text-xs"
              >
                {ft("coreOps.addScope", "Add Scope")}
              </Button>
            </form>
          </SurfaceCard>
          <DataTableShell
            ariaLabel="Agency staff permissions"
            columns={agencyPermCols}
            data={agencyPermRes.status === 'live' && agencyPermRes.data ? agencyPermRes.data.items : []}
            loading={agencyPermRes.status === 'loading'}
            error={formatCoreOpsReadError(agencyPermRes)}
            emptyMessage={
              agencyPermRes.status === 'error'
                ? 'Unable to load supervisor scopes — use Retry above.'
                : !authToken
                  ? 'Sign in with a verified product session to view supervisor scopes.'
                  : ft("coreOps.noSupervisorScopesConfigured", "No supervisor scopes configured.")
            }
            onRefresh={agencyPermRes.reload}
          />
        </div>
      )}
    </section>
  );
}

export default CoreOpsPanel;
