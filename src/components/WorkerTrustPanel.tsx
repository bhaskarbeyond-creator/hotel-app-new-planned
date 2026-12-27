/**
 * AtithiOps V14.54 — Wave D Worker Trust & Safety Panel (Lazy-Loaded, Live-First PG16)
 *
 * Tabs: Passport, Payout Status (read-only mirror), Grievances, Incidents, SOS, PoSH Ack.
 * Powered by `usePilotOpsResource`, `DataTableShell` (`@tanstack/react-table@8.21.3`),
 * and `signature_pad` (hashed client-side via `crypto.subtle.digest('SHA-256', ...)` —
 * raw signature image NEVER leaves the browser!).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import SignaturePad from 'signature_pad';
import { AlertOctagon, CheckCircle2, FileWarning, Info, ShieldCheck, UserCheck } from 'lucide-react';
import { DataTableShell } from './DataTableShell';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  TRUST_LIVE_BADGE,
  TRUST_OFFLINE_BADGE,
  createGrievance,
  fetchGrievances,
  fetchIncidents,
  fetchPayoutStatusMirror,
  fetchPoshAcks,
  fetchSosEvents,
  fetchWorkerPassport,
  grievancePageSchema,
  incidentPageSchema,
  payoutStatusMirrorSchema,
  poshAckPageSchema,
  sha256HexClient,
  sosPageSchema,
  submitPoshAck,
  triggerSosEvent,
  workerPassportSchema,
  type GrievanceRecord,
  type IncidentRecord,
  type PayoutStatusMirror,
  type PoshAckRecord,
  type SosRecord,
  type WorkerPassport,
} from '../domain/waveDClient';
import type { KeysetPage } from '../domain/waveCClient';

type TrustTab = 'passport' | 'payout' | 'grievances' | 'incidents' | 'sos' | 'posh';

export interface WorkerTrustPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
}

const BADGE_CLASSES: Record<string, string> = {
  OPEN: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
  TRIAGED: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]',
  UNDER_REVIEW: 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]',
  RESOLVED: 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]',
  CLOSED: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
  TRIGGERED: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]',
  BROADCAST: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
  CRITICAL: 'bg-[#FEF2F2] text-[#7F1D1D] border-[#FECACA]',
  HIGH: 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]',
};

function TrustBadge({ value }: { value: string }) {
  return (
    <span
      className={`inline-flex px-2 py-0.5 text-[11px] font-mono rounded border ${
        BADGE_CLASSES[value] ?? 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]'
      }`}
    >
      {value}
    </span>
  );
}

export function WorkerTrustPanel({ authToken, authUser }: WorkerTrustPanelProps) {
  const [activeTab, setActiveTab] = useState<TrustTab>('passport');
  const [sortKey, setSortKey] = useState<string>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [cursor, setCursor] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Forms
  const [gCategory, setGCategory] = useState<GrievanceRecord['category']>('SHIFT_DISPUTE');
  const [gSeverity, setGSeverity] = useState<GrievanceRecord['severity']>('MEDIUM');
  const [gSummary, setGSummary] = useState('');
  const [sosZone, setSosZone] = useState('Main Banquet Hall - Zone A');
  const [poshLocale, setPoshLocale] = useState<'en' | 'te' | 'hi'>('en');
  const [hasStroke, setHasStroke] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const padRef = useRef<SignaturePad | null>(null);

  const hasAuth = Boolean(authToken);
  const isWorker = authUser?.role === 'WORKER';
  const isAdmin = authUser?.role === 'ADMIN';

  const switchTab = (next: TrustTab) => {
    setActiveTab(next);
    setSortKey('createdAt');
    setSortDir('desc');
    setCursor(null);
    setActionMsg(null);
    setActionErr(null);
  };

  useEffect(() => {
    if (activeTab !== 'posh' || !canvasRef.current) return;
    const pad = new SignaturePad(canvasRef.current, { backgroundColor: '#FFFFFF', penColor: '#0F172A' });
    const onEnd = () => setHasStroke(!pad.isEmpty());
    pad.addEventListener('endStroke', onEnd);
    padRef.current = pad;
    return () => {
      pad.removeEventListener('endStroke', onEnd);
      pad.off();
      padRef.current = null;
      setHasStroke(false);
    };
  }, [activeTab]);

  const resourceKey = `${authUser?.tenantId ?? 'anon'}:${activeTab}:${sortKey}:${sortDir}:${cursor ?? ''}`;

  const passportRes = usePilotOpsResource<WorkerPassport>({
    authToken: hasAuth && activeTab === 'passport' && isWorker ? authToken : null,
    enabled: hasAuth && activeTab === 'passport' && isWorker,
    resourceKey,
    loader: (tok) => fetchWorkerPassport(tok),
    schema: workerPassportSchema,
    previewData: null,
  });

  const payoutRes = usePilotOpsResource<PayoutStatusMirror>({
    authToken: hasAuth && activeTab === 'payout' ? authToken : null,
    enabled: hasAuth && activeTab === 'payout',
    resourceKey,
    loader: (tok) => fetchPayoutStatusMirror(tok),
    schema: payoutStatusMirrorSchema,
    previewData: null,
  });

  const grievancesRes = usePilotOpsResource<KeysetPage<GrievanceRecord>>({
    authToken: hasAuth && activeTab === 'grievances' && (isWorker || isAdmin) ? authToken : null,
    enabled: hasAuth && activeTab === 'grievances' && (isWorker || isAdmin),
    resourceKey,
    loader: (tok) => fetchGrievances(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: grievancePageSchema,
    previewData: null,
  });

  const incidentsRes = usePilotOpsResource<KeysetPage<IncidentRecord>>({
    authToken: hasAuth && activeTab === 'incidents' ? authToken : null,
    enabled: hasAuth && activeTab === 'incidents',
    resourceKey,
    loader: (tok) => fetchIncidents(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: incidentPageSchema,
    previewData: null,
  });

  const sosRes = usePilotOpsResource<KeysetPage<SosRecord>>({
    authToken: hasAuth && activeTab === 'sos' && (isWorker || isAdmin) ? authToken : null,
    enabled: hasAuth && activeTab === 'sos' && (isWorker || isAdmin),
    resourceKey,
    loader: (tok) => fetchSosEvents(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: sosPageSchema,
    previewData: null,
  });

  const poshRes = usePilotOpsResource<KeysetPage<PoshAckRecord>>({
    authToken: hasAuth && activeTab === 'posh' && (isWorker || isAdmin) ? authToken : null,
    enabled: hasAuth && activeTab === 'posh' && (isWorker || isAdmin),
    resourceKey,
    loader: (tok) => fetchPoshAcks(tok, { sort: sortKey, dir: sortDir, limit: 25, cursor }),
    schema: poshAckPageSchema,
    previewData: null,
  });

  const handleSort = (nextKey: string, nextDir: 'asc' | 'desc') => {
    setSortKey(nextKey);
    setSortDir(nextDir);
    setCursor(null);
  };

  const handleCreateGrievance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !isWorker || !gSummary.trim()) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await createGrievance(authToken, {
      category: gCategory,
      severity: gSeverity,
      summary: gSummary.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setGSummary('');
    setActionMsg(`Grievance submitted (${res.data.id.slice(0, 8)} · SLA ${res.data.slaDueAt.slice(0, 16)}Z).`);
    grievancesRes.reload();
  };

  const handleTriggerSos = async () => {
    if (!authToken || !isWorker || !sosZone.trim()) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    const idem = `sos-${crypto.randomUUID()}`;
    const res = await triggerSosEvent(authToken, {
      coarseZone: sosZone.trim(),
      idempotencyKey: idem,
    });
    setBusy(false);
    if (!res.ok) {
      setActionErr(`${res.code}: ${res.error}`);
      return;
    }
    setActionMsg(`SOS logged for "${res.data.coarseZone}". In an emergency, dial 112 immediately.`);
    sosRes.reload();
  };

  const handleSubmitPosh = async () => {
    if (!authToken || !isWorker || !padRef.current || padRef.current.isEmpty()) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    try {
      // Hash signature data locally — raw signature image NEVER hits the backend!
      const svgPayload = padRef.current.toDataURL('image/svg+xml');
      const ackSha256 = await sha256HexClient(`posh-v1|${poshLocale}|${svgPayload}`);
      const res = await submitPoshAck(authToken, {
        policyVersion: 'posh-2026-v1',
        ackSha256,
        locale: poshLocale,
      });
      if (!res.ok) {
        setActionErr(`${res.code}: ${res.error}`);
      } else {
        padRef.current.clear();
        setHasStroke(false);
        setActionMsg(`PoSH policy acknowledged (SHA-256 ${res.data.ackSha256.slice(0, 12)}…).`);
        poshRes.reload();
      }
    } catch {
      setActionErr('Unable to hash signature locally in this browser.');
    } finally {
      setBusy(false);
    }
  };

  const grievanceCols = useMemo<ColumnDef<GrievanceRecord, unknown>[]>(
    () => [
      { id: 'category', header: 'Category', accessorKey: 'category', enableSorting: false },
      {
        id: 'severity',
        header: 'Severity',
        accessorKey: 'severity',
        cell: ({ getValue }) => <TrustBadge value={String(getValue())} />,
      },
      {
        id: 'status',
        header: 'Status',
        accessorKey: 'status',
        cell: ({ getValue }) => <TrustBadge value={String(getValue())} />,
      },
      { id: 'summary', header: 'Summary', accessorKey: 'summary', enableSorting: false },
      {
        id: 'slaDueAt',
        header: 'SLA Due (UTC)',
        accessorKey: 'slaDueAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
      { id: 'rowVersion', header: 'Rev', accessorKey: 'rowVersion', enableSorting: false },
    ],
    []
  );

  const incidentCols = useMemo<ColumnDef<IncidentRecord, unknown>[]>(
    () => [
      { id: 'refMasked', header: 'Ref', accessorKey: 'refMasked', enableSorting: false },
      { id: 'category', header: 'Category', accessorKey: 'category' },
      {
        id: 'status',
        header: 'Status',
        accessorKey: 'status',
        cell: ({ getValue }) => <TrustBadge value={String(getValue())} />,
      },
      { id: 'summary', header: 'Summary', accessorKey: 'summary', enableSorting: false },
      {
        id: 'createdAt',
        header: 'Logged',
        accessorKey: 'createdAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
    ],
    []
  );

  const sosCols = useMemo<ColumnDef<SosRecord, unknown>[]>(
    () => [
      { id: 'coarseZone', header: 'Coarse Zone', accessorKey: 'coarseZone', enableSorting: false },
      {
        id: 'status',
        header: 'Status',
        accessorKey: 'status',
        cell: ({ getValue }) => <TrustBadge value={String(getValue())} />,
      },
      {
        id: 'createdAt',
        header: 'Time (UTC)',
        accessorKey: 'createdAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
    ],
    []
  );

  const poshCols = useMemo<ColumnDef<PoshAckRecord, unknown>[]>(
    () => [
      { id: 'policyVersion', header: 'Policy', accessorKey: 'policyVersion' },
      { id: 'locale', header: 'Locale', accessorKey: 'locale', enableSorting: false },
      {
        id: 'ackSha256',
        header: 'SHA-256 Digest',
        accessorKey: 'ackSha256',
        enableSorting: false,
        cell: ({ getValue }) => `${String(getValue()).slice(0, 16)}…`,
      },
      {
        id: 'createdAt',
        header: 'Signed At',
        accessorKey: 'createdAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
    ],
    []
  );

  const tabs: Array<{ id: TrustTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'passport', label: 'Passport', icon: UserCheck },
    { id: 'payout', label: 'Payout Status', icon: CheckCircle2 },
    { id: 'grievances', label: 'Grievances', icon: FileWarning },
    { id: 'incidents', label: 'Incidents', icon: Info },
    { id: 'sos', label: 'SOS Safety', icon: AlertOctagon },
    { id: 'posh', label: 'PoSH Ack', icon: ShieldCheck },
  ];

  const liveBadge = hasAuth ? TRUST_LIVE_BADGE : TRUST_OFFLINE_BADGE;

  return (
    <section className="space-y-4" data-testid="worker-trust-panel">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#0F172A]">Worker Trust &amp; Safety</h2>
          <p className="text-xs text-[#475569]">
            Shift passport, read-only payout status mirror, grievances, incidents, SOS logs, and hash-only PoSH acknowledgements.
          </p>
        </div>
        <span
          data-testid="trust-source-badge"
          className={`inline-flex items-center px-2.5 py-1 text-[11px] font-mono rounded border ${
            hasAuth
              ? 'bg-[#F0FDF4] text-[#14532D] border-[#BBF7D0]'
              : 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]'
          }`}
        >
          {liveBadge}
        </span>
      </div>

      <div role="tablist" aria-label="Worker trust sections" className="flex flex-wrap gap-2">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => switchTab(id)}
            className={`min-h-[44px] inline-flex items-center gap-1.5 px-3 rounded border text-xs font-medium transition-colors ${
              activeTab === id
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {actionMsg && (
        <div role="status" className="p-3 rounded border border-[#BBF7D0] bg-[#F0FDF4] text-xs text-[#14532D]">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div role="alert" className="p-3 rounded border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#7F1D1D]">
          {actionErr}
        </div>
      )}

      {activeTab === 'passport' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
          {!hasAuth || !isWorker ? (
            <p className="text-xs text-[#475569]">
              {!hasAuth
                ? 'Sign in with a worker account to view your live PG16 shift passport.'
                : 'Worker shift passport is restricted to WORKER accounts.'}
            </p>
          ) : passportRes.status === 'loading' ? (
            <p className="text-xs text-[#475569]">Loading live shift passport…</p>
          ) : passportRes.error ? (
            <p role="alert" className="text-xs text-[#7F1D1D]">{passportRes.error}</p>
          ) : passportRes.data ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 tabular-nums">
              <div className="p-3 rounded border border-[#E2E8F0]">
                <div className="text-[11px] text-[#475569]">Active Shifts</div>
                <div className="text-xl font-semibold text-[#0F172A]">{passportRes.data.activeAssignments}</div>
              </div>
              <div className="p-3 rounded border border-[#E2E8F0]">
                <div className="text-[11px] text-[#475569]">Completed Shifts</div>
                <div className="text-xl font-semibold text-[#0F172A]">{passportRes.data.completedShifts}</div>
              </div>
              <div className="p-3 rounded border border-[#E2E8F0]">
                <div className="text-[11px] text-[#475569]">Open Grievances</div>
                <div className="text-xl font-semibold text-[#0F172A]">{passportRes.data.openGrievances}</div>
              </div>
              <div className="p-3 rounded border border-[#E2E8F0]">
                <div className="text-[11px] text-[#475569]">PoSH Ack</div>
                <div className="text-sm font-semibold text-[#0F172A] mt-1">
                  {passportRes.data.poshAcknowledged
                    ? `Signed (${passportRes.data.latestPoshPolicyVersion ?? 'v1'})`
                    : 'Pending'}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#475569]">No passport records found.</p>
          )}
        </div>
      )}

      {activeTab === 'payout' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
          <p className="text-xs text-[#475569]">
            Read-only status mirror only — zero stored-value wallet or balance ledger is maintained here.
          </p>
          {!hasAuth ? (
            <p className="text-xs text-[#475569]">Sign in to view live booking and payout status strings.</p>
          ) : payoutRes.status === 'loading' ? (
            <p className="text-xs text-[#475569]">Loading status mirror…</p>
          ) : payoutRes.error ? (
            <p role="alert" className="text-xs text-[#7F1D1D]">{payoutRes.error}</p>
          ) : payoutRes.data && payoutRes.data.bookingStatuses.length > 0 ? (
            <div className="divide-y divide-[#E2E8F0]">
              {payoutRes.data.bookingStatuses.map((b) => (
                <div key={b.bookingId} className="py-2 flex items-center justify-between text-xs gap-2">
                  <span className="font-mono text-[#334155]">{b.bookingId.slice(0, 8)}</span>
                  <div className="flex items-center gap-2">
                    <TrustBadge value={b.bookingStatus} />
                    <TrustBadge value={b.payoutReadinessStatus} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#475569]">No payout status rows yet.</p>
          )}
        </div>
      )}

      {activeTab === 'grievances' && (
        <div className="space-y-4">
          {hasAuth && isWorker && (
            <form onSubmit={handleCreateGrievance} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Category</span>
                  <select
                    value={gCategory}
                    onChange={(e) => setGCategory(e.target.value as GrievanceRecord['category'])}
                    className="w-full min-h-[44px] px-2 rounded border border-[#CBD5E1] bg-white text-xs"
                  >
                    <option value="PAY_DELAY">PAY_DELAY</option>
                    <option value="SAFETY">SAFETY</option>
                    <option value="MISCONDUCT">MISCONDUCT</option>
                    <option value="SHIFT_DISPUTE">SHIFT_DISPUTE</option>
                    <option value="OTHER">OTHER</option>
                  </select>
                </label>
                <label className="text-xs text-[#334155] space-y-1">
                  <span>Severity</span>
                  <select
                    value={gSeverity}
                    onChange={(e) => setGSeverity(e.target.value as GrievanceRecord['severity'])}
                    className="w-full min-h-[44px] px-2 rounded border border-[#CBD5E1] bg-white text-xs"
                  >
                    <option value="LOW">LOW (7d SLA)</option>
                    <option value="MEDIUM">MEDIUM (72h SLA)</option>
                    <option value="HIGH">HIGH (24h SLA)</option>
                    <option value="CRITICAL">CRITICAL (4h SLA)</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs text-[#334155] space-y-1">
                <span>Summary (no phone, Aadhaar, PAN, or email)</span>
                <input
                  type="text"
                  maxLength={300}
                  value={gSummary}
                  onChange={(e) => setGSummary(e.target.value)}
                  placeholder="Describe the shift or safety issue briefly"
                  className="w-full min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs"
                />
              </label>
              <button
                type="submit"
                disabled={busy || !gSummary.trim()}
                className="min-h-[44px] px-4 rounded bg-[#0F172A] text-white text-xs font-medium disabled:opacity-50"
              >
                Submit Grievance
              </button>
            </form>
          )}
          <DataTableShell
            ariaLabel="Worker grievances"
            testId="trust-grievances-table"
            data={grievancesRes.data?.items ?? []}
            columns={grievanceCols}
            loading={grievancesRes.status === 'loading'}
            error={grievancesRes.error}
            emptyMessage={!hasAuth ? 'Sign in as a worker or admin to view grievances.' : 'No grievances recorded.'}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={grievancesRes.data?.nextCursor ?? null}
            onNextPage={() => grievancesRes.data?.nextCursor && setCursor(grievancesRes.data.nextCursor)}
            onRefresh={grievancesRes.reload}
          />
        </div>
      )}

      {activeTab === 'incidents' && (
        <div className="space-y-3">
          {isAdmin && (
            <div
              data-testid="operator-incidents-queue-header"
              className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3"
            >
              <h3 className="text-xs font-semibold text-[#0F172A]">
                Safety &amp; SOS Incident Queue (O-05) — Masked Incidents
              </h3>
              <p className="text-[11px] text-[#475569] mt-0.5">
                Tenant-wide operator review queue for masked venue and safety incident reports.
              </p>
            </div>
          )}
          <DataTableShell
            ariaLabel="Incident reports"
            testId="trust-incidents-table"
            data={incidentsRes.data?.items ?? []}
            columns={incidentCols}
            loading={incidentsRes.status === 'loading'}
            error={incidentsRes.error}
            emptyMessage={!hasAuth ? 'Sign in to view incident reports.' : 'No incident reports recorded.'}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={incidentsRes.data?.nextCursor ?? null}
            onNextPage={() => incidentsRes.data?.nextCursor && setCursor(incidentsRes.data.nextCursor)}
            onRefresh={incidentsRes.reload}
          />
        </div>
      )}

      {activeTab === 'sos' && (
        <div className="space-y-4">
          {isAdmin && (
            <div
              data-testid="operator-sos-queue-header"
              className="bg-white border border-[#FECACA] rounded-lg px-4 py-3"
            >
              <h3 className="text-xs font-semibold text-[#7F1D1D]">
                Safety &amp; SOS Incident Queue (O-05) — Append-Only SOS Signals
              </h3>
              <p className="text-[11px] text-[#7F1D1D] mt-0.5">
                Tenant-wide operator monitor for worker SOS events (coarse zone only, no exact GPS).
              </p>
            </div>
          )}
          {hasAuth && isWorker && (
            <div className="bg-white border border-[#FECACA] rounded-lg p-4 space-y-3">
              <p className="text-xs text-[#7F1D1D]">
                In a life-safety emergency, call <strong>112</strong> immediately. Coarse zone only — never enter exact GPS coordinates or phone numbers.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={64}
                  value={sosZone}
                  onChange={(e) => setSosZone(e.target.value)}
                  aria-label="Coarse venue zone"
                  className="flex-1 min-h-[44px] px-3 rounded border border-[#CBD5E1] text-xs"
                />
                <button
                  type="button"
                  disabled={busy || !sosZone.trim()}
                  onClick={handleTriggerSos}
                  className="min-h-[44px] px-4 rounded bg-[#B91C1C] text-white text-xs font-medium disabled:opacity-50"
                >
                  Trigger SOS Alert
                </button>
              </div>
            </div>
          )}
          <DataTableShell
            ariaLabel="SOS events"
            testId="trust-sos-table"
            data={sosRes.data?.items ?? []}
            columns={sosCols}
            loading={sosRes.status === 'loading'}
            error={sosRes.error}
            emptyMessage={!hasAuth ? 'Sign in as a worker or admin to view SOS logs.' : 'No SOS events recorded.'}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={sosRes.data?.nextCursor ?? null}
            onNextPage={() => sosRes.data?.nextCursor && setCursor(sosRes.data.nextCursor)}
            onRefresh={sosRes.reload}
          />
        </div>
      )}

      {activeTab === 'posh' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
            <p className="text-xs text-[#334155]">
              Draw your acknowledgement below. It is hashed locally with SHA-256 — <strong>only the hash</strong> is sent and stored (no signature image leaves your device).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-[#334155] flex items-center gap-2">
                <span>Language</span>
                <select
                  value={poshLocale}
                  onChange={(e) => setPoshLocale(e.target.value as 'en' | 'te' | 'hi')}
                  className="min-h-[44px] px-2 rounded border border-[#CBD5E1] bg-white text-xs"
                >
                  <option value="en">English (en)</option>
                  <option value="te">తెలుగు (te)</option>
                  <option value="hi">हिन्दी (hi)</option>
                </select>
              </label>
            </div>
            <canvas
              ref={canvasRef}
              width={480}
              height={140}
              aria-label="PoSH acknowledgement signature pad"
              className="w-full max-w-[480px] h-[140px] border border-[#CBD5E1] rounded bg-white touch-none"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  padRef.current?.clear();
                  setHasStroke(false);
                }}
                className="min-h-[44px] px-3 rounded border border-[#CBD5E1] bg-white text-xs text-[#334155]"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={busy || !hasAuth || !isWorker || !hasStroke}
                onClick={handleSubmitPosh}
                className="min-h-[44px] px-4 rounded bg-[#0F172A] text-white text-xs font-medium disabled:opacity-50"
              >
                Acknowledge Policy (Hash Only)
              </button>
            </div>
          </div>
          <DataTableShell
            ariaLabel="PoSH acknowledgements"
            testId="trust-posh-table"
            data={poshRes.data?.items ?? []}
            columns={poshCols}
            loading={poshRes.status === 'loading'}
            error={poshRes.error}
            emptyMessage={!hasAuth ? 'Sign in as a worker or admin to view PoSH acknowledgements.' : 'No PoSH acknowledgements recorded.'}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={handleSort}
            nextCursor={poshRes.data?.nextCursor ?? null}
            onNextPage={() => poshRes.data?.nextCursor && setCursor(poshRes.data.nextCursor)}
            onRefresh={poshRes.reload}
          />
        </div>
      )}
    </section>
  );
}

export default WorkerTrustPanel;
