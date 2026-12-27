/**
 * AtithiOps V14.58 — Wave H Option D Metadata-Driven CRUD Engine Panel (Lazy-Loaded, Live-First PG16)
 *
 * Drives all 10 explicitly allowlisted CRUD_ONLY canonical screens through one thin,
 * forced-RLS, audited PostgreSQL engine (`/api/v1/ops-engine/*`).
 *
 * Honesty contract:
 *   - Strictly `previewData: null` — zero synthetic records displayed as live.
 *   - Displays `—` (never `0`) while not in live PG16 state.
 *   - Soft-archive only (`recordStatus: 'ARCHIVED'`); optimistic locking via `rowVersion`.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Archive, Database, Edit3, Plus, Search } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  OPS_ENGINE_LIVE_BADGE,
  OPS_ENGINE_OFFLINE_BADGE,
  OPS_RECORD_PRIORITIES,
  OPS_RECORD_STATUSES,
  createOpsRecord,
  fetchOpsRecords,
  fetchOpsResources,
  opsRecordPageSchema,
  opsResourceCatalogSchema,
  patchOpsRecord,
  type OpsRecord,
  type OpsRecordPriority,
  type OpsRecordStatus,
  type OpsResourceCatalog,
  type OpsResourceMeta,
} from '../domain/opsEngineClient';
import type { KeysetPage } from '../domain/waveCClient';

export interface OpsEnginePanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const STATUS_BADGE_CLASSES: Record<OpsRecordStatus, string> = {
  DRAFT: 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]',
  ACTIVE: 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]',
  PAUSED: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
  ARCHIVED: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]',
};

const PRIORITY_BADGE_CLASSES: Record<OpsRecordPriority, string> = {
  LOW: 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0]',
  NORMAL: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]',
  HIGH: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]',
};

function parseMetadataJson(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Metadata JSON must be a plain object (e.g. {"owner":"ops"}).' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'Metadata JSON is not valid JSON.' };
  }
}

export function OpsEnginePanel({ authToken, authUser }: OpsEnginePanelProps) {
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [sortKey, setSortKey] = useState<string>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [appliedSearch, setAppliedSearch] = useState<string>('');
  const [cursor, setCursor] = useState<string | null>(null);

  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create form state
  const [newTitle, setNewTitle] = useState('');
  const [newStatus, setNewStatus] = useState<OpsRecordStatus>('DRAFT');
  const [newPriority, setNewPriority] = useState<OpsRecordPriority>('NORMAL');
  const [newPayloadRaw, setNewPayloadRaw] = useState('');

  // Edit / Archive state
  const [editing, setEditing] = useState<OpsRecord | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editStatus, setEditStatus] = useState<OpsRecordStatus>('ACTIVE');
  const [editPriority, setEditPriority] = useState<OpsRecordPriority>('NORMAL');
  const [editPayloadRaw, setEditPayloadRaw] = useState('{}');

  const catalogRes = usePilotOpsResource<OpsResourceCatalog>({
    authToken,
    resourceKey: 'ops-engine-catalog',
    loader: (token) => fetchOpsResources(token),
    schema: opsResourceCatalogSchema,
    previewData: null,
  });

  const resources: OpsResourceMeta[] = useMemo(
    () => (catalogRes.status === 'live' && catalogRes.data ? catalogRes.data.items : []),
    [catalogRes.status, catalogRes.data]
  );

  useEffect(() => {
    if (resources.length === 0) {
      setSelectedKey('');
      setEditing(null);
      return;
    }
    if (!resources.some((r) => r.resourceKey === selectedKey)) {
      setSelectedKey(resources[0].resourceKey);
      setCursor(null);
      setStatusFilter('');
      setAppliedSearch('');
      setSearchInput('');
      setEditing(null);
    }
  }, [resources, selectedKey]);

  const activeMeta: OpsResourceMeta | null = useMemo(
    () => resources.find((r) => r.resourceKey === selectedKey) ?? null,
    [resources, selectedKey]
  );

  const recordsRes = usePilotOpsResource<KeysetPage<OpsRecord>>({
    authToken,
    enabled: Boolean(authToken && activeMeta),
    resourceKey: `${selectedKey}|${sortKey}|${sortDir}|${statusFilter}|${appliedSearch}|${cursor ?? ''}`,
    loader: (token) =>
      fetchOpsRecords(token, selectedKey, {
        sort: sortKey,
        dir: sortDir,
        limit: 20,
        cursor,
        status: (statusFilter || undefined) as OpsRecordStatus | undefined,
        q: appliedSearch || undefined,
      }),
    schema: opsRecordPageSchema,
    previewData: null,
  });

  const records: OpsRecord[] =
    recordsRes.status === 'live' && recordsRes.data ? recordsRes.data.items : [];
  const catalogLive = catalogRes.status === 'live';
  const isLive = catalogLive && recordsRes.status === 'live';

  const startEdit = (row: OpsRecord) => {
    setActionErr(null);
    setActionMsg(null);
    setEditing(row);
    setEditTitle(row.title);
    setEditStatus(row.recordStatus);
    setEditPriority(row.priority);
    setEditPayloadRaw(JSON.stringify(row.payload, null, 2));
  };

  const handleResourceChange = (nextKey: string) => {
    setSelectedKey(nextKey);
    setCursor(null);
    setStatusFilter('');
    setSearchInput('');
    setAppliedSearch('');
    setEditing(null);
    setActionErr(null);
    setActionMsg(null);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !activeMeta) return;
    setActionErr(null);
    setActionMsg(null);
    const title = newTitle.trim();
    if (!title) {
      setActionErr('Title is required.');
      return;
    }
    const metaParsed = parseMetadataJson(newPayloadRaw);
    if (!metaParsed.ok) {
      setActionErr(metaParsed.error);
      return;
    }
    setBusy(true);
    try {
      const res = await createOpsRecord(authToken, activeMeta.resourceKey, {
        title,
        recordStatus: newStatus,
        priority: newPriority,
        payload: metaParsed.value,
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
        return;
      }
      setNewTitle('');
      setNewStatus('DRAFT');
      setNewPriority('NORMAL');
      setNewPayloadRaw('');
      setCursor(null);
      setActionMsg(`Created "${res.data.title}" (v${res.data.rowVersion}) in ${activeMeta.screenId}.`);
      recordsRes.reload();
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !activeMeta || !editing) return;
    setActionErr(null);
    setActionMsg(null);
    const title = editTitle.trim();
    if (!title) {
      setActionErr('Title is required.');
      return;
    }
    const metaParsed = parseMetadataJson(editPayloadRaw);
    if (!metaParsed.ok) {
      setActionErr(metaParsed.error);
      return;
    }
    setBusy(true);
    try {
      const res = await patchOpsRecord(authToken, activeMeta.resourceKey, editing.id, {
        rowVersion: editing.rowVersion,
        title,
        recordStatus: editStatus,
        priority: editPriority,
        payload: metaParsed.value,
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
        return;
      }
      setEditing(null);
      setActionMsg(`Updated "${res.data.title}" to v${res.data.rowVersion}.`);
      recordsRes.reload();
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (row: OpsRecord) => {
    if (!authToken || !activeMeta) return;
    setActionErr(null);
    setActionMsg(null);
    setBusy(true);
    try {
      const res = await patchOpsRecord(authToken, activeMeta.resourceKey, row.id, {
        rowVersion: row.rowVersion,
        recordStatus: 'ARCHIVED',
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
        return;
      }
      if (editing?.id === row.id) setEditing(null);
      setActionMsg(`Archived "${res.data.title}" (v${res.data.rowVersion}).`);
      recordsRes.reload();
    } finally {
      setBusy(false);
    }
  };

  const columns: ColumnDef<OpsRecord, unknown>[] = useMemo(
    () => [
      {
        id: 'title',
        header: 'Title',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-[180px]">
            <p className="text-xs font-medium text-[#0F172A]">{row.original.title}</p>
            <p className="text-[11px] font-mono text-[#64748B]">
              {row.original.screenId} · v{row.original.rowVersion}
            </p>
          </div>
        ),
      },
      {
        id: 'recordStatus',
        header: 'Status',
        enableSorting: true,
        cell: ({ row }) => (
          <span
            className={`inline-flex px-2 py-0.5 text-[11px] font-mono rounded border ${
              STATUS_BADGE_CLASSES[row.original.recordStatus]
            }`}
          >
            {row.original.recordStatus}
          </span>
        ),
      },
      {
        id: 'priority',
        header: 'Priority',
        enableSorting: true,
        cell: ({ row }) => (
          <span
            className={`inline-flex px-2 py-0.5 text-[11px] font-mono rounded border ${
              PRIORITY_BADGE_CLASSES[row.original.priority]
            }`}
          >
            {row.original.priority}
          </span>
        ),
      },
      {
        id: 'metadata',
        header: 'Metadata Keys',
        enableSorting: false,
        cell: ({ row }) => {
          const keys = Object.keys(row.original.payload);
          return (
            <span className="text-[11px] font-mono text-[#475569]">
              {keys.length > 0 ? keys.slice(0, 4).join(', ') + (keys.length > 4 ? '…' : '') : '—'}
            </span>
          );
        },
      },
      {
        id: 'updatedAt',
        header: 'Updated',
        enableSorting: true,
        cell: ({ row }) => (
          <span className="text-[11px] font-mono text-[#475569]">
            {row.original.updatedAt.slice(0, 19).replace('T', ' ')}
          </span>
        ),
      },
      {
        id: 'actions',
        header: 'Actions',
        enableSorting: false,
        cell: ({ row }) =>
          activeMeta?.canWrite ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => startEdit(row.original)}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded hover:bg-[#F8FAFC] disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                Edit
              </button>
              {row.original.recordStatus !== 'ARCHIVED' && (
                <button
                  type="button"
                  onClick={() => void handleArchive(row.original)}
                  disabled={busy}
                  className="min-h-[44px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] rounded hover:bg-[#FEE2E2] disabled:opacity-50"
                >
                  <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                  Archive
                </button>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-[#64748B]">Read-only</span>
          ),
      },
    ],
    [activeMeta?.canWrite, busy]
  );

  return (
    <section
      data-testid="ops-engine-panel"
      aria-label="Metadata-Driven Operations Engine"
      className="space-y-5"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#0F172A]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#0F172A]">
                Metadata-Driven Operations Engine
              </h2>
            </div>
            <p className="text-xs text-[#475569]">
              Explicitly allowlisted non-financial, non-KYC operational registers backed by forced-RLS
              PostgreSQL storage, optimistic locking, and append-only audit logs.
            </p>
          </div>
          <span
            data-testid="ops-engine-source-badge"
            className={`inline-flex items-center px-2.5 py-1 text-[11px] font-mono rounded border w-fit ${
              isLive
                ? 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]'
                : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
            }`}
          >
            {isLive ? OPS_ENGINE_LIVE_BADGE : OPS_ENGINE_OFFLINE_BADGE}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
            <p className="text-[11px] font-mono text-[#64748B] uppercase">Accessible Registers</p>
            <p data-testid="ops-engine-resource-count" className="text-lg font-semibold text-[#0F172A] mt-0.5">
              {catalogLive ? String(resources.length) : '—'}
            </p>
          </div>
          <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
            <p className="text-[11px] font-mono text-[#64748B] uppercase">Loaded Records</p>
            <p data-testid="ops-engine-record-count" className="text-lg font-semibold text-[#0F172A] mt-0.5">
              {recordsRes.status === 'live' ? String(records.length) : '—'}
            </p>
          </div>
          <div className="border border-[#E2E8F0] rounded-md p-3 bg-[#F8FAFC]">
            <p className="text-[11px] font-mono text-[#64748B] uppercase">Active Role</p>
            <p className="text-lg font-semibold text-[#0F172A] mt-0.5">
              {authUser?.role ?? '—'}
            </p>
          </div>
        </div>

        {!authToken && (
          <div
            role="status"
            className="bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] rounded-md p-3 text-xs"
          >
            Sign in with a verified product session to load allowlisted registers from live PG16.
            Zero synthetic rows are shown offline.
          </div>
        )}

        {catalogRes.status === 'error' && (
          <div
            role="alert"
            className="bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-md p-3 text-xs"
          >
            {catalogRes.errorCode}: {catalogRes.error}
          </div>
        )}

        {catalogLive && resources.length === 0 && (
          <div
            role="status"
            className="bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] rounded-md p-3 text-xs"
          >
            No operational registers are assigned to role {authUser?.role ?? 'UNKNOWN'}.
          </div>
        )}

        {catalogLive && resources.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div>
              <label
                htmlFor="ops-engine-resource-select"
                className="block text-xs font-medium text-[#334155] mb-1"
              >
                Register (Screen ID)
              </label>
              <select
                id="ops-engine-resource-select"
                data-testid="ops-engine-resource-select"
                value={selectedKey}
                onChange={(e) => handleResourceChange(e.target.value)}
                className="w-full min-h-[44px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              >
                {resources.map((res) => (
                  <option key={res.resourceKey} value={res.resourceKey}>
                    {res.screenId} — {res.label}
                  </option>
                ))}
              </select>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setCursor(null);
                setAppliedSearch(searchInput.trim());
              }}
              className="flex items-end gap-2"
            >
              <div className="flex-1">
                <label
                  htmlFor="ops-engine-search-input"
                  className="block text-xs font-medium text-[#334155] mb-1"
                >
                  Search Title
                </label>
                <input
                  id="ops-engine-search-input"
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Filter by title keyword…"
                  maxLength={100}
                  className="w-full min-h-[44px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                />
              </div>
              <button
                type="submit"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B]"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                Search
              </button>
            </form>
          </div>
        )}

        {actionMsg && (
          <div
            role="status"
            className="bg-[#F0FDF4] border border-[#BBF7D0] text-[#14532D] rounded-md p-3 text-xs"
          >
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div
            role="alert"
            className="bg-[#FEF2F2] border border-[#FECACA] text-[#7F1D1D] rounded-md p-3 text-xs"
          >
            {actionErr}
          </div>
        )}
      </div>

      {catalogLive && activeMeta && (
        <>
          <DataTableShell
            ariaLabel={`${activeMeta.label} records`}
            testId="ops-engine-table"
            data={records}
            columns={columns}
            loading={recordsRes.status === 'loading'}
            error={recordsRes.status === 'error' ? `${recordsRes.errorCode}: ${recordsRes.error}` : null}
            emptyMessage={`No live records found in ${activeMeta.screenId} (${activeMeta.resourceKey}).`}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={(nextKey, nextDir) => {
              setSortKey(nextKey);
              setSortDir(nextDir);
              setCursor(null);
            }}
            filterValue={statusFilter}
            filterLabel="Filter status"
            filterOptions={activeMeta.allowedStatuses.map((s) => ({ value: s, label: s }))}
            onFilterChange={(next) => {
              setStatusFilter(next);
              setCursor(null);
            }}
            nextCursor={recordsRes.data?.nextCursor ?? null}
            onNextPage={() => {
              if (recordsRes.data?.nextCursor) {
                setCursor(recordsRes.data.nextCursor);
              }
            }}
            onRefresh={() => {
              setCursor(null);
              recordsRes.reload();
            }}
          />

          {activeMeta.canWrite && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form
                onSubmit={(e) => void handleCreate(e)}
                className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[#0F172A]" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    Add Record to {activeMeta.screenId}
                  </h3>
                </div>
                <p className="text-[11px] text-[#64748B]">
                  No raw PII, phone numbers, Aadhaar/PAN, bank details, or exact GPS coordinates are
                  accepted.
                </p>
                <div>
                  <label htmlFor="ops-create-title" className="block text-xs font-medium text-[#334155] mb-1">
                    Title
                  </label>
                  <input
                    id="ops-create-title"
                    type="text"
                    required
                    maxLength={160}
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Concise operational entry title"
                    className="w-full min-h-[44px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="ops-create-status" className="block text-xs font-medium text-[#334155] mb-1">
                      Status
                    </label>
                    <select
                      id="ops-create-status"
                      value={newStatus}
                      onChange={(e) => setNewStatus(e.target.value as OpsRecordStatus)}
                      className="w-full min-h-[44px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                    >
                      {activeMeta.allowedStatuses.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ops-create-priority" className="block text-xs font-medium text-[#334155] mb-1">
                      Priority
                    </label>
                    <select
                      id="ops-create-priority"
                      value={newPriority}
                      onChange={(e) => setNewPriority(e.target.value as OpsRecordPriority)}
                      className="w-full min-h-[44px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                    >
                      {OPS_RECORD_PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="ops-create-payload" className="block text-xs font-medium text-[#334155] mb-1">
                    Metadata JSON (Optional)
                  </label>
                  <textarea
                    id="ops-create-payload"
                    rows={3}
                    value={newPayloadRaw}
                    onChange={(e) => setNewPayloadRaw(e.target.value)}
                    placeholder='{"category":"checklist","targetCity":"VTZ"}'
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Create Record
                </button>
              </form>

              <form
                onSubmit={(e) => void handleUpdate(e)}
                className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Edit3 className="w-4 h-4 text-[#0F172A]" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-[#0F172A]">
                      {editing ? `Edit Record (v${editing.rowVersion})` : 'Edit Selected Record'}
                    </h3>
                  </div>
                  {editing && (
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      className="min-h-[44px] px-2.5 text-xs text-[#475569] hover:text-[#0F172A]"
                    >
                      Cancel
                    </button>
                  )}
                </div>

                {!editing ? (
                  <p className="text-xs text-[#64748B] py-6">
                    Select &ldquo;Edit&rdquo; on any row above to modify fields or change status with
                    optimistic version locking.
                  </p>
                ) : (
                  <>
                    <div>
                      <label htmlFor="ops-edit-title" className="block text-xs font-medium text-[#334155] mb-1">
                        Title
                      </label>
                      <input
                        id="ops-edit-title"
                        type="text"
                        required
                        maxLength={160}
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full min-h-[44px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="ops-edit-status" className="block text-xs font-medium text-[#334155] mb-1">
                          Status
                        </label>
                        <select
                          id="ops-edit-status"
                          value={editStatus}
                          onChange={(e) => setEditStatus(e.target.value as OpsRecordStatus)}
                          className="w-full min-h-[44px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                        >
                          {OPS_RECORD_STATUSES.filter((s) => activeMeta.allowedStatuses.includes(s)).map(
                            (s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            )
                          )}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="ops-edit-priority" className="block text-xs font-medium text-[#334155] mb-1">
                          Priority
                        </label>
                        <select
                          id="ops-edit-priority"
                          value={editPriority}
                          onChange={(e) => setEditPriority(e.target.value as OpsRecordPriority)}
                          className="w-full min-h-[44px] px-3 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                        >
                          {OPS_RECORD_PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="ops-edit-payload" className="block text-xs font-medium text-[#334155] mb-1">
                        Metadata JSON
                      </label>
                      <textarea
                        id="ops-edit-payload"
                        rows={3}
                        value={editPayloadRaw}
                        onChange={(e) => setEditPayloadRaw(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-4 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
                    >
                      Save Update (v{editing.rowVersion + 1})
                    </button>
                  </>
                )}
              </form>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default OpsEnginePanel;
