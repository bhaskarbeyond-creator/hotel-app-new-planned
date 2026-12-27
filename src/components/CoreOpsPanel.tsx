/**
 * AtithiOps V14.67 — Wave P Core Operating Loop Panel
 * (`B2`, `B7`, `B8`, `A-02`, `B-03`, `C9`).
 *
 * Lazy-loaded, strictly `previewData: null`, honest per-tab `LIVE PG16` badge,
 * role-filtered `visibleTabs` with `isTabAllowed` gating on every resource hook,
 * formula-safe `papaparse` (`escapeFormulae: true`) CSV preview & import for `A-02`.
 * Zero raw Aadhaar/PAN/OTP/phone/email/exact GPS.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import Papa from 'papaparse';
import { Briefcase } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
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
  { id: 'create-event', label: 'Post Event (B2)', roles: ['BUYER', 'ADMIN'] },
  { id: 'overtime', label: 'Overtime (B7)', roles: ['BUYER', 'AGENCY', 'ADMIN'] },
  { id: 'corrections', label: 'Corrections (B8)', roles: ['BUYER', 'AGENCY', 'ADMIN'] },
  { id: 'roster-imports', label: 'Roster CSV (A-02)', roles: ['AGENCY', 'ADMIN'] },
  { id: 'buyer-delegations', label: 'Delegations (B-03)', roles: ['BUYER', 'ADMIN'] },
  { id: 'agency-permissions', label: 'Staff Scopes (C9)', roles: ['AGENCY', 'ADMIN'] },
];

interface ParsedCsvPreviewRow {
  alias: string;
  roleName: string;
  priorityRank: number;
  valid: boolean;
}

function statusBadgeClass(status: string): string {
  if (status === 'APPROVED' || status === 'COMPLETED') {
    return 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]';
  }
  if (status === 'REJECTED') {
    return 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FCA5A5]';
  }
  return 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]';
}

export function CoreOpsPanel({ authToken, authUser }: CoreOpsPanelProps) {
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
      { header: 'Extra (m)', accessorKey: 'extraMinutes' },
      { header: 'Break (m)', accessorKey: 'breakMinutes' },
      { header: 'Reason', accessorKey: 'reason' },
      {
        header: 'Status',
        cell: ({ row }) => (
          <span className={`px-2 py-0.5 text-[11px] font-medium border rounded ${statusBadgeClass(row.original.status)}`}>
            {row.original.status}
          </span>
        ),
      },
      {
        header: 'Action',
        cell: ({ row }) => {
          const item = row.original;
          const canDecide =
            item.status === 'SUBMITTED' &&
            (authUser?.role === 'ADMIN' || authUser?.role === 'BUYER') &&
            item.requestedByUserId !== authUser?.sub;
          if (!canDecide) return <span className="text-xs text-[#64748B]">—</span>;
          return (
            <div className="flex gap-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDecideOvertime(item, 'APPROVED')}
                className="px-2 py-1 text-[11px] font-medium bg-[#14532D] text-white rounded min-h-[32px]"
              >
                Approve
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDecideOvertime(item, 'REJECTED')}
                className="px-2 py-1 text-[11px] font-medium bg-[#7F1D1D] text-white rounded min-h-[32px]"
              >
                Reject
              </button>
            </div>
          );
        },
      },
    ],
    [authUser?.sub, authUser?.role, saving]
  );

  const correctionCols = useMemo<ColumnDef<CorrectionItem>[]>(
    () => [
      { header: 'Booking', accessorFn: (r) => r.bookingId.slice(0, 8) },
      { header: 'Field', accessorKey: 'fieldName' },
      { header: 'Proposed', accessorKey: 'proposedValue' },
      { header: 'Reason', accessorKey: 'reason' },
      {
        header: 'Status',
        cell: ({ row }) => (
          <span className={`px-2 py-0.5 text-[11px] font-medium border rounded ${statusBadgeClass(row.original.status)}`}>
            {row.original.status}
          </span>
        ),
      },
      {
        header: 'Maker-Checker',
        cell: ({ row }) => {
          const item = row.original;
          if (item.status !== 'SUBMITTED' || item.requestedByUserId === authUser?.sub) {
            return <span className="text-xs text-[#64748B]">—</span>;
          }
          return (
            <div className="flex gap-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDecideCorrection(item, 'APPROVED')}
                className="px-2 py-1 text-[11px] font-medium bg-[#14532D] text-white rounded min-h-[32px]"
              >
                Approve
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDecideCorrection(item, 'REJECTED')}
                className="px-2 py-1 text-[11px] font-medium bg-[#7F1D1D] text-white rounded min-h-[32px]"
              >
                Reject
              </button>
            </div>
          );
        },
      },
    ],
    [authUser?.sub, saving]
  );

  const rosterCols = useMemo<ColumnDef<RosterBatch>[]>(
    () => [
      { header: 'Batch', accessorFn: (r) => r.id.slice(0, 8) },
      { header: 'Total', accessorKey: 'totalRows' },
      { header: 'Accepted', accessorKey: 'acceptedRows' },
      { header: 'Rejected', accessorKey: 'rejectedRows' },
      {
        header: 'Status',
        cell: ({ row }) => (
          <span className={`px-2 py-0.5 text-[11px] font-medium border rounded ${statusBadgeClass(row.original.status)}`}>
            {row.original.status}
          </span>
        ),
      },
      { header: 'Created', accessorFn: (r) => r.createdAt.slice(0, 19) },
    ],
    []
  );

  const delegationCols = useMemo<ColumnDef<BuyerDelegationItem>[]>(
    () => [
      { header: 'Delegate', accessorKey: 'delegateLabelMasked' },
      { header: 'Scope', accessorKey: 'permissionScope' },
      { header: 'Active', accessorFn: (r) => (r.active ? 'YES' : 'NO') },
      { header: 'Ver', accessorKey: 'rowVersion' },
      {
        header: 'Toggle',
        cell: ({ row }) => (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleToggleDelegation(row.original)}
            className="px-2.5 py-1 text-[11px] font-medium border border-[#CBD5E1] rounded hover:bg-[#F8FAFC] min-h-[32px]"
          >
            {row.original.active ? 'Revoke' : 'Activate'}
          </button>
        ),
      },
    ],
    [saving]
  );

  const agencyPermCols = useMemo<ColumnDef<AgencyPermissionItem>[]>(
    () => [
      { header: 'Staff Alias', accessorKey: 'staffLabelMasked' },
      { header: 'Scope', accessorKey: 'permissionScope' },
      { header: 'Active', accessorFn: (r) => (r.active ? 'YES' : 'NO') },
      { header: 'Ver', accessorKey: 'rowVersion' },
      {
        header: 'Toggle',
        cell: ({ row }) => (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleToggleAgencyPerm(row.original)}
            className="px-2.5 py-1 text-[11px] font-medium border border-[#CBD5E1] rounded hover:bg-[#F8FAFC] min-h-[32px]"
          >
            {row.original.active ? 'Revoke' : 'Activate'}
          </button>
        ),
      },
    ],
    [saving]
  );

  if (visibleTabs.length === 0) {
    return (
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 text-center text-xs text-[#475569]">
        Core operating workflows are scoped to BUYER, AGENCY, and ADMIN accounts. Worker fees remain ₹0 forever.
      </div>
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#E2E8F0] rounded-lg p-4">
        <div className="flex items-center gap-2">
          <Briefcase className="w-4 h-4 text-[#0F172A]" />
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Core Operating Loop (B2, B7, B8, A-02, B-03, C9)
          </h2>
        </div>
        <span
          className={`px-2 py-0.5 text-[11px] font-semibold border rounded ${
            isLive
              ? 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]'
              : 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1]'
          }`}
        >
          {isLive ? CORE_OPS_LIVE_BADGE : CORE_OPS_OFFLINE_BADGE}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => handleTabChange(t.id)}
            className={`px-3 py-2 text-xs font-medium rounded border min-h-[40px] ${
              activeTab === t.id
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div role="status" className="bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] text-xs rounded p-3">
          {feedback}
        </div>
      )}
      {mutError && (
        <div role="alert" className="bg-[#FEF2F2] border border-[#FCA5A5] text-[#7F1D1D] text-xs rounded p-3">
          {mutError}
        </div>
      )}

      {activeTab === 'create-event' && (
        <form onSubmit={(e) => void handleCreateBooking(e)} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
          <p className="text-xs text-[#475569]">
            Create a real OPEN shift requirement in PG16. Buyer property scope is enforced server-side.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              required
              minLength={3}
              maxLength={120}
              value={bkTitle}
              onChange={(e) => setBkTitle(e.target.value)}
              placeholder="Event title (3–120 chars)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              required
              value={bkRoleCode}
              onChange={(e) => setBkRoleCode(e.target.value)}
              placeholder="Role code (e.g. BANQUET_SERVER)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              required
              type="number"
              min={1}
              max={500}
              value={bkHeadcount}
              onChange={(e) => setBkHeadcount(e.target.value)}
              placeholder="Headcount (1–500)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              required
              value={bkStartsAt}
              onChange={(e) => setBkStartsAt(e.target.value)}
              placeholder="Start ISO (e.g. 2027-01-10T10:00:00Z)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              required
              value={bkEndsAt}
              onChange={(e) => setBkEndsAt(e.target.value)}
              placeholder="End ISO (must be after start)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              value={bkPropertyId}
              onChange={(e) => setBkPropertyId(e.target.value)}
              placeholder="Property UUID (optional for bound buyer)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={!authToken || saving}
              className="px-4 py-2 text-xs font-semibold bg-[#0F172A] text-white rounded disabled:opacity-50 min-h-[40px]"
            >
              {saving ? 'Saving…' : 'Create OPEN Booking'}
            </button>
            <span className="text-xs text-[#64748B]">
              Last created: {lastBookingId ? lastBookingId : '—'}
            </span>
          </div>
        </form>
      )}

      {activeTab === 'overtime' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleCreateOvertime(e)} className="bg-white border border-[#E2E8F0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              required
              value={otBookingId}
              onChange={(e) => setOtBookingId(e.target.value)}
              placeholder="Booking UUID"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              required
              type="number"
              min={1}
              max={480}
              value={otExtraMin}
              onChange={(e) => setOtExtraMin(e.target.value)}
              placeholder="Extra min (1–480)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              required
              type="number"
              min={0}
              max={120}
              value={otBreakMin}
              onChange={(e) => setOtBreakMin(e.target.value)}
              placeholder="Break min (0–120)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              required
              maxLength={250}
              value={otReason}
              onChange={(e) => setOtReason(e.target.value)}
              placeholder="Reason (no raw PII)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={!authToken || saving}
              className="px-3 py-2 text-xs font-semibold bg-[#0F172A] text-white rounded disabled:opacity-50 min-h-[40px]"
            >
              Request OT
            </button>
          </form>
          <DataTableShell
            ariaLabel="Overtime adjustments"
            columns={overtimeCols}
            data={overtimeRes.status === 'live' && overtimeRes.data ? overtimeRes.data.items : []}
            emptyMessage={overtimeRes.status === 'live' ? 'No overtime adjustments yet.' : '—'}
          />
        </div>
      )}

      {activeTab === 'corrections' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleCreateCorrection(e)} className="bg-white border border-[#E2E8F0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              required
              value={crBookingId}
              onChange={(e) => setCrBookingId(e.target.value)}
              placeholder="Booking UUID"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <select
              value={crField}
              onChange={(e) => setCrField(e.target.value as typeof crField)}
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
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
              placeholder="Proposed value"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <input
              required
              maxLength={250}
              value={crReason}
              onChange={(e) => setCrReason(e.target.value)}
              placeholder="Reason (no raw PII)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={!authToken || saving}
              className="px-3 py-2 text-xs font-semibold bg-[#0F172A] text-white rounded disabled:opacity-50 min-h-[40px]"
            >
              Submit v2
            </button>
          </form>
          <DataTableShell
            ariaLabel="Booking corrections"
            columns={correctionCols}
            data={correctionsRes.status === 'live' && correctionsRes.data ? correctionsRes.data.items : []}
            emptyMessage={correctionsRes.status === 'live' ? 'No booking corrections yet.' : '—'}
          />
        </div>
      )}

      {activeTab === 'roster-imports' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[#475569]">
                Masked aliases only (<code>^[A-Z]&#123;2,4&#125;-[0-9A-F]&#123;4,6&#125;$</code>). Raw phone/Aadhaar/PAN/names are rejected automatically.
              </p>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="px-3 py-1.5 text-xs font-medium border border-[#CBD5E1] rounded hover:bg-[#F8FAFC]"
              >
                Download Formula-Safe Template
              </button>
            </div>
            <textarea
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full font-mono text-xs border border-[#CBD5E1] rounded p-2"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handlePreviewCsv}
                className="px-3 py-2 text-xs font-medium border border-[#CBD5E1] rounded hover:bg-[#F8FAFC] min-h-[40px]"
              >
                Preview CSV Rows
              </button>
              <button
                type="button"
                disabled={!authToken || saving || previewRows.length === 0}
                onClick={() => void handleImportRoster()}
                className="px-4 py-2 text-xs font-semibold bg-[#0F172A] text-white rounded disabled:opacity-50 min-h-[40px]"
              >
                Import Masked Batch ({previewRows.length})
              </button>
            </div>
          </div>
          <DataTableShell
            ariaLabel="Roster import batches"
            columns={rosterCols}
            data={rosterRes.status === 'live' && rosterRes.data ? rosterRes.data.items : []}
            emptyMessage={rosterRes.status === 'live' ? 'No roster import batches yet.' : '—'}
          />
        </div>
      )}

      {activeTab === 'buyer-delegations' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleCreateDelegation(e)} className="bg-white border border-[#E2E8F0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              required
              value={delLabel}
              onChange={(e) => setDelLabel(e.target.value)}
              placeholder="Masked alias (e.g. MGR-10A2)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <select
              value={delScope}
              onChange={(e) => setDelScope(e.target.value as typeof delScope)}
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            >
              <option value="CREATE_EVENT">CREATE_EVENT</option>
              <option value="VIEW_QUOTES">VIEW_QUOTES</option>
              <option value="APPROVE_OVERTIME">APPROVE_OVERTIME</option>
              <option value="GATE_QR">GATE_QR</option>
            </select>
            <button
              type="submit"
              disabled={!authToken || saving}
              className="px-3 py-2 text-xs font-semibold bg-[#0F172A] text-white rounded disabled:opacity-50 min-h-[40px]"
            >
              Add Delegation
            </button>
          </form>
          <DataTableShell
            ariaLabel="Buyer delegations"
            columns={delegationCols}
            data={delegationsRes.status === 'live' && delegationsRes.data ? delegationsRes.data.items : []}
            emptyMessage={delegationsRes.status === 'live' ? 'No delegations configured.' : '—'}
          />
        </div>
      )}

      {activeTab === 'agency-permissions' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleCreateAgencyPerm(e)} className="bg-white border border-[#E2E8F0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              required
              value={agLabel}
              onChange={(e) => setAgLabel(e.target.value)}
              placeholder="Masked alias (e.g. SUP-44F0)"
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            />
            <select
              value={agScope}
              onChange={(e) => setAgScope(e.target.value as typeof agScope)}
              className="border border-[#CBD5E1] rounded px-3 py-2 text-xs"
            >
              <option value="MANAGE_ROSTER">MANAGE_ROSTER</option>
              <option value="SUBMIT_QUOTES">SUBMIT_QUOTES</option>
              <option value="STANDBY_DESK">STANDBY_DESK</option>
              <option value="COMPLIANCE_READ">COMPLIANCE_READ</option>
            </select>
            <button
              type="submit"
              disabled={!authToken || saving}
              className="px-3 py-2 text-xs font-semibold bg-[#0F172A] text-white rounded disabled:opacity-50 min-h-[40px]"
            >
              Add Scope
            </button>
          </form>
          <DataTableShell
            ariaLabel="Agency staff permissions"
            columns={agencyPermCols}
            data={agencyPermRes.status === 'live' && agencyPermRes.data ? agencyPermRes.data.items : []}
            emptyMessage={agencyPermRes.status === 'live' ? 'No supervisor scopes configured.' : '—'}
          />
        </div>
      )}
    </section>
  );
}

export default CoreOpsPanel;
