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
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield, type StatusPillTone } from '../ui';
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

const BADGE_TONES: Record<string, StatusPillTone> = {
  OPEN: 'warn',
  TRIAGED: 'petrol',
  UNDER_REVIEW: 'petrol',
  RESOLVED: 'success',
  CLOSED: 'neutral',
  TRIGGERED: 'danger',
  BROADCAST: 'warn',
  CRITICAL: 'danger',
  HIGH: 'warn',
};

function TrustBadge({ value }: { value: string }) {
  return <StatusPill tone={BADGE_TONES[value] ?? 'neutral'} label={value} mono showDot={false} className="text-[11px]" />;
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
    const styles = getComputedStyle(document.documentElement);
    const backgroundColor = styles.getPropertyValue('--ao-surface').trim() || 'white';
    const penColor = styles.getPropertyValue('--ao-ink').trim() || 'black';
    const pad = new SignaturePad(canvasRef.current, { backgroundColor, penColor });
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
      <SurfaceCard elevation={1} padding="sm" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">
              Worker Trust &amp; Safety
            </h2>
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Shift passport, read-only payout status mirror, grievances, incidents, SOS logs, and hash-only PoSH acknowledgements.
            </p>
          </div>
          <span data-testid="trust-source-badge" className="shrink-0">
            <StatusPill
              tone={hasAuth ? 'success' : 'warn'}
              label={liveBadge}
              mono
              className="text-[11px]"
            />
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Worker trust sections"
          className="grid grid-cols-2 sm:grid-cols-3 gap-2"
        >
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              onClick={() => switchTab(id)}
              className={`ao-focus min-h-[48px] min-w-[48px] inline-flex items-center justify-center gap-1.5 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium transition-colors ${
                activeTab === id
                  ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="whitespace-normal break-words leading-snug">{label}</span>
            </button>
          ))}
        </div>
      </SurfaceCard>

      {actionMsg && (
        <div role="status" className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] text-xs text-[var(--ao-success-fg)]">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div role="alert" className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)]">
          {actionErr}
        </div>
      )}

      {activeTab === 'passport' && (
        <SurfaceCard elevation={1} padding="md">
          {!hasAuth || !isWorker ? (
            <p className="text-xs text-[var(--ao-ink-soft)]">
              {!hasAuth
                ? 'Sign in with a worker account to view your live PG16 shift passport.'
                : 'Worker shift passport is restricted to WORKER accounts.'}
            </p>
          ) : passportRes.status === 'loading' ? (
            <p className="text-xs text-[var(--ao-ink-soft)]">Loading live shift passport…</p>
          ) : passportRes.error ? (
            <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">{passportRes.error}</p>
          ) : passportRes.data ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 tabular-nums">
              <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                <div className="text-[11px] text-[var(--ao-muted)]">Active Shifts</div>
                <div className="text-xl font-semibold text-[var(--ao-ink)]">{passportRes.data.activeAssignments}</div>
              </div>
              <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                <div className="text-[11px] text-[var(--ao-muted)]">Completed Shifts</div>
                <div className="text-xl font-semibold text-[var(--ao-ink)]">{passportRes.data.completedShifts}</div>
              </div>
              <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                <div className="text-[11px] text-[var(--ao-muted)]">Open Grievances</div>
                <div className="text-xl font-semibold text-[var(--ao-ink)]">{passportRes.data.openGrievances}</div>
              </div>
              <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                <div className="text-[11px] text-[var(--ao-muted)]">PoSH Ack</div>
                <div className="text-sm font-semibold text-[var(--ao-ink)] mt-1">
                  {passportRes.data.poshAcknowledged
                    ? `Signed (${passportRes.data.latestPoshPolicyVersion ?? 'v1'})`
                    : 'Pending'}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[var(--ao-ink-soft)]">No passport records found.</p>
          )}
        </SurfaceCard>
      )}

      {activeTab === 'payout' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Read-only status mirror only — zero worker wallet or balance ledger is maintained here.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <ZeroFeeTrustShield compact label="₹0 worker fee forever · No worker wallet · Direct bank DBT" />
              <StatusPill tone="success" label="Zero wallet balance" showDot={false} />
            </div>
          </div>
          {!hasAuth ? (
            <p className="text-xs text-[var(--ao-ink-soft)]">Sign in to view live booking and payout status strings.</p>
          ) : payoutRes.status === 'loading' ? (
            <p className="text-xs text-[var(--ao-ink-soft)]">Loading status mirror…</p>
          ) : payoutRes.error ? (
            <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">{payoutRes.error}</p>
          ) : payoutRes.data && payoutRes.data.bookingStatuses.length > 0 ? (
            <div className="divide-y divide-[var(--ao-border)]">
              {payoutRes.data.bookingStatuses.map((b) => (
                <div key={b.bookingId} className="py-2 flex items-center justify-between text-xs gap-2">
                  <span className="ao-tabular text-[var(--ao-ink-soft)]">{b.bookingId.slice(0, 8)}</span>
                  <div className="flex items-center gap-2">
                    <TrustBadge value={b.bookingStatus} />
                    <TrustBadge value={b.payoutReadinessStatus} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--ao-ink-soft)]">No payout status rows yet.</p>
          )}
        </SurfaceCard>
      )}

      {activeTab === 'grievances' && (
        <div className="space-y-4">
          {hasAuth && isWorker && (
            <form onSubmit={handleCreateGrievance} className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-lg)] p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                  <span>Category</span>
                  <select
                    value={gCategory}
                    onChange={(e) => setGCategory(e.target.value as GrievanceRecord['category'])}
                    className="ao-focus w-full min-h-11 px-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs"
                  >
                    <option value="PAY_DELAY">PAY_DELAY</option>
                    <option value="SAFETY">SAFETY</option>
                    <option value="MISCONDUCT">MISCONDUCT</option>
                    <option value="SHIFT_DISPUTE">SHIFT_DISPUTE</option>
                    <option value="OTHER">OTHER</option>
                  </select>
                </label>
                <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                  <span>Severity</span>
                  <select
                    value={gSeverity}
                    onChange={(e) => setGSeverity(e.target.value as GrievanceRecord['severity'])}
                    className="ao-focus w-full min-h-11 px-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs"
                  >
                    <option value="LOW">LOW (7d SLA)</option>
                    <option value="MEDIUM">MEDIUM (72h SLA)</option>
                    <option value="HIGH">HIGH (24h SLA)</option>
                    <option value="CRITICAL">CRITICAL (4h SLA)</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs text-[var(--ao-ink-soft)] space-y-1">
                <span>Summary (no phone, Aadhaar, PAN, or email)</span>
                <input
                  type="text"
                  maxLength={300}
                  value={gSummary}
                  onChange={(e) => setGSummary(e.target.value)}
                  placeholder="Describe the shift or safety issue briefly"
                  className="ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs placeholder:text-[var(--ao-muted)]"
                />
              </label>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !gSummary.trim()}
                className="text-xs"
              >
                Submit Grievance
              </Button>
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
              className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-lg)] px-4 py-3"
            >
              <h3 className="text-xs font-semibold text-[var(--ao-ink)]">
                Safety &amp; SOS Incident Queue (O-05) — Masked Incidents
              </h3>
              <p className="text-[11px] text-[var(--ao-muted)] mt-0.5">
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
              className="bg-[var(--ao-surface)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-lg)] px-4 py-3"
            >
              <h3 className="text-xs font-semibold text-[var(--ao-danger-fg)]">
                Safety &amp; SOS Incident Queue (O-05) — Append-Only SOS Signals
              </h3>
              <p className="text-[11px] text-[var(--ao-danger-fg)] mt-0.5">
                Tenant-wide operator monitor for worker SOS events (coarse zone only, no exact GPS).
              </p>
            </div>
          )}
          {hasAuth && isWorker && (
            <div className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-lg)] p-4 space-y-3">
              <p className="text-xs text-[var(--ao-danger-fg)] font-medium">
                In a life-safety emergency, call <strong>112</strong> immediately. Coarse zone only — never enter exact GPS coordinates or phone numbers.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={64}
                  value={sosZone}
                  onChange={(e) => setSosZone(e.target.value)}
                  aria-label="Coarse venue zone"
                  className="ao-focus flex-1 min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs"
                />
                <Button
                  variant="danger"
                  disabled={busy || !sosZone.trim()}
                  onClick={handleTriggerSos}
                  className="text-xs"
                >
                  Trigger SOS Alert
                </Button>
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
          <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-lg)] p-4 space-y-3">
            <p className="text-xs text-[var(--ao-ink-soft)]">
              Draw your acknowledgement below. It is hashed locally with SHA-256 — <strong>only the hash</strong> is sent and stored (no signature image leaves your device).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-[var(--ao-ink-soft)] flex items-center gap-2">
                <span>Language</span>
                <select
                  value={poshLocale}
                  onChange={(e) => setPoshLocale(e.target.value as 'en' | 'te' | 'hi')}
                  className="ao-focus min-h-11 px-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs"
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
              className="w-full max-w-[480px] h-[140px] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] bg-[var(--ao-surface)] touch-none"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  padRef.current?.clear();
                  setHasStroke(false);
                }}
                className="text-xs"
              >
                Clear
              </Button>
              <Button
                variant="primary"
                disabled={busy || !hasAuth || !isWorker || !hasStroke}
                onClick={handleSubmitPosh}
                className="text-xs"
              >
                Acknowledge Policy (Hash Only)
              </Button>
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
