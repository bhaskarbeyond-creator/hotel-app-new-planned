import { useFeatureText } from '../i18n/useFeatureText';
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
  const ft = useFeatureText();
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
    setActionMsg(ft("trust.grievance.submittedMsg", "Grievance submitted ({id} · SLA {slaDueAt}Z).", { id: String(res.data.id.slice(0, 8)), slaDueAt: String(res.data.slaDueAt.slice(0, 16)) }));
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
    setActionMsg(ft("trust.sos.loggedMsg", "SOS logged for \"{zone}\". In an emergency, dial 112 immediately.", { zone: String(res.data.coarseZone) }));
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
        setActionMsg(ft("trust.posh.ackedMsg", "PoSH policy acknowledged (SHA-256 {digest}…).", { digest: String(res.data.ackSha256.slice(0, 12)) }));
        poshRes.reload();
      }
    } catch (err) {
      console.warn('[worker-trust] hash failed:', err instanceof Error ? err.name : 'unknown');
      setActionErr(ft("trust.posh.errHash", "Unable to hash signature locally in this browser."));
    } finally {
      setBusy(false);
    }
  };

  const grievanceCols = useMemo<ColumnDef<GrievanceRecord, unknown>[]>(
    () => [
      { id: 'category', header: ft("trust.col.category", "Category"), accessorKey: 'category', enableSorting: false },
      {
        id: 'severity',
        header: ft("trust.col.severity", "Severity"),
        accessorKey: 'severity',
        cell: ({ getValue }) => <TrustBadge value={String(getValue())} />,
      },
      {
        id: 'status',
        header: ft("trust.col.status", "Status"),
        accessorKey: 'status',
        cell: ({ getValue }) => <TrustBadge value={String(getValue())} />,
      },
      { id: 'summary', header: ft("trust.col.summary", "Summary"), accessorKey: 'summary', enableSorting: false },
      {
        id: 'slaDueAt',
        header: ft("trust.col.slaDueUtc", "SLA Due (UTC)"),
        accessorKey: 'slaDueAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
      { id: 'rowVersion', header: ft("trust.col.rev", "Rev"), accessorKey: 'rowVersion', enableSorting: false },
    ],
    [ft]
  );

  const incidentCols = useMemo<ColumnDef<IncidentRecord, unknown>[]>(
    () => [
      { id: 'refMasked', header: ft("trust.col.ref", "Ref"), accessorKey: 'refMasked', enableSorting: false },
      { id: 'category', header: ft("trust.col.category", "Category"), accessorKey: 'category' },
      {
        id: 'status',
        header: ft("trust.col.status", "Status"),
        accessorKey: 'status',
        cell: ({ getValue }) => <TrustBadge value={String(getValue())} />,
      },
      { id: 'summary', header: ft("trust.col.summary", "Summary"), accessorKey: 'summary', enableSorting: false },
      {
        id: 'createdAt',
        header: ft("trust.col.logged", "Logged"),
        accessorKey: 'createdAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
    ],
    [ft]
  );

  const sosCols = useMemo<ColumnDef<SosRecord, unknown>[]>(
    () => [
      { id: 'coarseZone', header: ft("trust.col.coarseZone", "Coarse Zone"), accessorKey: 'coarseZone', enableSorting: false },
      {
        id: 'status',
        header: ft("trust.col.status", "Status"),
        accessorKey: 'status',
        cell: ({ getValue }) => <TrustBadge value={String(getValue())} />,
      },
      {
        id: 'createdAt',
        header: ft("trust.col.timeUtc", "Time (UTC)"),
        accessorKey: 'createdAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
    ],
    [ft]
  );

  const poshCols = useMemo<ColumnDef<PoshAckRecord, unknown>[]>(
    () => [
      { id: 'policyVersion', header: ft("trust.col.policy", "Policy"), accessorKey: 'policyVersion' },
      { id: 'locale', header: ft("trust.col.locale", "Locale"), accessorKey: 'locale', enableSorting: false },
      {
        id: 'ackSha256',
        header: ft("trust.col.sha256Digest", "SHA-256 Digest"),
        accessorKey: 'ackSha256',
        enableSorting: false,
        cell: ({ getValue }) => `${String(getValue()).slice(0, 16)}…`,
      },
      {
        id: 'createdAt',
        header: ft("trust.col.signedAt", "Signed At"),
        accessorKey: 'createdAt',
        cell: ({ getValue }) => String(getValue()).slice(0, 16).replace('T', ' '),
      },
    ],
    [ft]
  );

  const tabs: Array<{ id: TrustTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'passport', label: ft("trust.tab.passport", "Passport"), icon: UserCheck },
    { id: 'payout', label: ft("trust.tab.payout", "Payout Status"), icon: CheckCircle2 },
    { id: 'grievances', label: ft("trust.tab.grievances", "Grievances"), icon: FileWarning },
    { id: 'incidents', label: ft("trust.tab.incidents", "Incidents"), icon: Info },
    { id: 'sos', label: ft("trust.tab.sos", "SOS Safety"), icon: AlertOctagon },
    { id: 'posh', label: ft("trust.tab.posh", "PoSH Ack"), icon: ShieldCheck },
  ];


  const activeResource = { passport: passportRes, payout: payoutRes, grievances: grievancesRes, incidents: incidentsRes, sos: sosRes, posh: poshRes }[activeTab];
  const verified = activeResource.status === 'live';
  const liveBadge = !hasAuth ? ft('trust.badge.offlinePreview', TRUST_OFFLINE_BADGE)
    : verified ? ft('trust.badge.livePg16', TRUST_LIVE_BADGE)
    : activeResource.status === 'loading' ? ft('trust.badge.checking', 'Checking live records')
    : ft('trust.badge.unavailable', 'Data unavailable');

  return (
    <section className="space-y-4 min-w-0" data-testid="worker-trust-panel">
      <SurfaceCard elevation={1} padding="sm" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--ao-ink)]">{ft("trust.header.title", "Worker Trust & Safety")}</h2>
            <p className="text-xs text-[var(--ao-ink-soft)]">{ft("trust.header.subtitle", "Shift passport, read-only payout status mirror, grievances, incidents, SOS logs, and hash-only PoSH acknowledgements.")}</p>
          </div>
          <span data-testid="trust-source-badge" className="shrink-0">
            <StatusPill
              tone={verified ? 'success' : 'warn'}
              label={liveBadge}
              mono
              className="text-[11px]"
            />
          </span>
        </div>

        <div
          role="tablist"
          aria-label={ft("trust.aria.tabs", "Worker trust sections")}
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
              <span className="min-w-0 whitespace-normal break-words leading-snug">{label}</span>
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
                ? ft("trust.passport.signInPrompt", "Sign in with a worker account to view your live PG16 shift passport.")
                : ft("trust.passport.restrictedToWorker", "Worker shift passport is restricted to WORKER accounts.")}
            </p>
          ) : passportRes.status === 'loading' ? (
            <p role="status" aria-busy="true" className="text-xs text-[var(--ao-ink-soft)]">{ft("trust.passport.loading", "Loading live shift passport…")}</p>
          ) : passportRes.error ? (
            <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">{passportRes.error}</p>
          ) : passportRes.data ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 tabular-nums">
              <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                <div className="text-[11px] text-[var(--ao-muted)]">{ft("trust.passport.activeShifts", "Active Shifts")}</div>
                <div className="text-xl font-semibold text-[var(--ao-ink)]">{passportRes.data.activeAssignments}</div>
              </div>
              <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                <div className="text-[11px] text-[var(--ao-muted)]">{ft("trust.passport.completedShifts", "Completed Shifts")}</div>
                <div className="text-xl font-semibold text-[var(--ao-ink)]">{passportRes.data.completedShifts}</div>
              </div>
              <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                <div className="text-[11px] text-[var(--ao-muted)]">{ft("trust.passport.openGrievances", "Open Grievances")}</div>
                <div className="text-xl font-semibold text-[var(--ao-ink)]">{passportRes.data.openGrievances}</div>
              </div>
              <div className="p-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)]">
                <div className="text-[11px] text-[var(--ao-muted)]">{ft("trust.tab.posh", "PoSH Ack")}</div>
                <div className="text-sm font-semibold text-[var(--ao-ink)] mt-1">
                  {passportRes.data.poshAcknowledged
                    ? ft("trust.passport.signedVersion", "Signed ({version})", { version: String(passportRes.data.latestPoshPolicyVersion ?? 'v1') })
                    : ft("trust.passport.pending", "Pending")}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[var(--ao-ink-soft)]">{ft("trust.passport.empty", "No passport records found.")}</p>
          )}
        </SurfaceCard>
      )}

      {activeTab === 'payout' && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--ao-ink-soft)]">{ft("trust.payout.mirrorNote", "Read-only status mirror only — zero worker wallet or balance ledger is maintained here.")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <ZeroFeeTrustShield compact label={ft("trust.payout.zeroFeeShield", "₹0 worker fee forever · No worker wallet · Direct bank DBT")} />

            </div>
          </div>
          {!hasAuth ? (
            <p className="text-xs text-[var(--ao-ink-soft)]">{ft("trust.payout.signInPrompt", "Sign in to view live booking and payout status strings.")}</p>
          ) : payoutRes.status === 'loading' ? (
            <p role="status" aria-busy="true" className="text-xs text-[var(--ao-ink-soft)]">{ft("trust.payout.loading", "Loading status mirror…")}</p>
          ) : payoutRes.error ? (
            <p role="alert" className="text-xs text-[var(--ao-danger-fg)]">{payoutRes.error}</p>
          ) : payoutRes.data && payoutRes.data.bookingStatuses.length > 0 ? (
            <div className="divide-y divide-[var(--ao-border)]">
              {payoutRes.data.bookingStatuses.map((b) => (
                <div key={b.bookingId} className="py-2 flex flex-wrap items-center justify-between text-xs gap-2">
                  <span className="ao-tabular text-[var(--ao-ink-soft)]">{b.bookingId.slice(0, 8)}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <TrustBadge value={b.bookingStatus} />
                    <TrustBadge value={b.payoutReadinessStatus} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--ao-ink-soft)]">{ft("trust.payout.empty", "No payout status rows yet.")}</p>
          )}
        </SurfaceCard>
      )}

      {activeTab === 'grievances' && (
        <div className="space-y-4">
          {hasAuth && isWorker && (
            <form onSubmit={handleCreateGrievance} className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-[var(--ao-radius-lg)] p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                  <span>{ft("trust.col.category", "Category")}</span>
                  <select
                    value={gCategory}
                    onChange={(e) => setGCategory(e.target.value as GrievanceRecord['category'])}
                    className="ao-focus w-full min-h-11 px-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs"
                  >
                    <option value="PAY_DELAY">{ft("trust.grievance.category.PAY_DELAY", "PAY_DELAY")}</option>
                    <option value="SAFETY">{ft("trust.grievance.category.SAFETY", "SAFETY")}</option>
                    <option value="MISCONDUCT">{ft("trust.grievance.category.MISCONDUCT", "MISCONDUCT")}</option>
                    <option value="SHIFT_DISPUTE">{ft("trust.grievance.category.SHIFT_DISPUTE", "SHIFT_DISPUTE")}</option>
                    <option value="OTHER">{ft("trust.grievance.category.OTHER", "OTHER")}</option>
                  </select>
                </label>
                <label className="text-xs text-[var(--ao-ink-soft)] space-y-1">
                  <span>{ft("trust.col.severity", "Severity")}</span>
                  <select
                    value={gSeverity}
                    onChange={(e) => setGSeverity(e.target.value as GrievanceRecord['severity'])}
                    className="ao-focus w-full min-h-11 px-2 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs"
                  >
                    <option value="LOW">{ft("trust.grievance.severity.LOW", "LOW (7d SLA)")}</option>
                    <option value="MEDIUM">{ft("trust.grievance.severity.MEDIUM", "MEDIUM (72h SLA)")}</option>
                    <option value="HIGH">{ft("trust.grievance.severity.HIGH", "HIGH (24h SLA)")}</option>
                    <option value="CRITICAL">{ft("trust.grievance.severity.CRITICAL", "CRITICAL (4h SLA)")}</option>
                  </select>
                </label>
              </div>
              <label className="block text-xs text-[var(--ao-ink-soft)] space-y-1">
                <span>{ft("trust.grievance.summaryLabel", "Summary (no phone, Aadhaar, PAN, or email)")}</span>
                <input
                  type="text"
                  maxLength={300}
                  value={gSummary}
                  onChange={(e) => setGSummary(e.target.value)}
                  placeholder={ft("trust.grievance.summaryPlaceholder", "Describe the shift or safety issue briefly")}
                  className="ao-focus w-full min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs placeholder:text-[var(--ao-muted)]"
                />
              </label>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !gSummary.trim()}
                className="text-xs"
              >{ft("trust.grievance.submitBtn", "Submit Grievance")}</Button>
            </form>
          )}
          <DataTableShell
            ariaLabel={ft("trust.grievance.tableAria", "Worker grievances")}
            testId="trust-grievances-table"
            data={grievancesRes.data?.items ?? []}
            columns={grievanceCols}
            loading={grievancesRes.status === 'loading'}
            error={grievancesRes.error}
            emptyMessage={!hasAuth ? ft("trust.grievance.emptySignedOut", "Sign in as a worker or admin to view grievances.") : ft("trust.grievance.emptySignedIn", "No grievances recorded.")}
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
              <h3 className="text-xs font-semibold text-[var(--ao-ink)]">{ft("trust.incident.adminHeading", "Safety & SOS Incident Queue (O-05) — Masked Incidents")}</h3>
              <p className="text-[11px] text-[var(--ao-muted)] mt-0.5">{ft("trust.incident.adminSubheading", "Tenant-wide operator review queue for masked venue and safety incident reports.")}</p>
            </div>
          )}
          <DataTableShell
            ariaLabel={ft("trust.incident.tableAria", "Incident reports")}
            testId="trust-incidents-table"
            data={incidentsRes.data?.items ?? []}
            columns={incidentCols}
            loading={incidentsRes.status === 'loading'}
            error={incidentsRes.error}
            emptyMessage={!hasAuth ? ft("trust.incident.emptySignedOut", "Sign in to view incident reports.") : ft("trust.incident.emptySignedIn", "No incident reports recorded.")}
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
              <h3 className="text-xs font-semibold text-[var(--ao-danger-fg)]">{ft("trust.sos.adminHeading", "Safety & SOS Incident Queue (O-05) — Append-Only SOS Signals")}</h3>
              <p className="text-[11px] text-[var(--ao-danger-fg)] mt-0.5">{ft("trust.sos.adminSubheading", "Tenant-wide operator monitor for worker SOS events (coarse zone only, no exact GPS).")}</p>
            </div>
          )}
          {hasAuth && isWorker && (
            <div className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-lg)] p-4 space-y-3">
              <p className="text-xs text-[var(--ao-danger-fg)] font-medium">
                {ft("trust.sos.emergencyNote", "In a life-safety emergency, call 112 immediately. Coarse zone only — never enter exact GPS coordinates or phone numbers.")}
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  maxLength={64}
                  value={sosZone}
                  onChange={(e) => setSosZone(e.target.value)}
                  aria-label={ft("trust.sos.zoneAria", "Coarse venue zone")}
                  className="ao-focus flex-1 min-h-11 px-3 rounded-[var(--ao-radius-md)] border border-[var(--ao-border-control)] bg-[var(--ao-surface)] text-[var(--ao-ink)] text-xs"
                />
                <Button
                  variant="danger"
                  disabled={busy || !sosZone.trim()}
                  onClick={handleTriggerSos}
                  className="text-xs"
                >{ft("trust.sos.triggerBtn", "Trigger SOS Alert")}</Button>
              </div>
            </div>
          )}
          <DataTableShell
            ariaLabel={ft("trust.sos.tableAria", "SOS events")}
            testId="trust-sos-table"
            data={sosRes.data?.items ?? []}
            columns={sosCols}
            loading={sosRes.status === 'loading'}
            error={sosRes.error}
            emptyMessage={!hasAuth ? ft("trust.sos.emptySignedOut", "Sign in as a worker or admin to view SOS logs.") : ft("trust.sos.emptySignedIn", "No SOS events recorded.")}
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
              {ft("trust.posh.drawNote", "Draw your acknowledgement below. It is hashed locally with SHA-256 — only the hash is sent and stored (no signature image leaves your device).")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-[var(--ao-ink-soft)] flex items-center gap-2">
                <span>{ft("trust.posh.languageLabel", "Language")}</span>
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
              aria-label={ft("trust.posh.canvasAria", "PoSH acknowledgement signature pad")}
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
              >{ft("trust.posh.clearBtn", "Clear")}</Button>
              <Button
                variant="primary"
                disabled={busy || !hasAuth || !isWorker || !hasStroke}
                onClick={handleSubmitPosh}
                className="text-xs"
              >{ft("trust.posh.ackBtn", "Acknowledge Policy (Hash Only)")}</Button>
            </div>
          </div>
          <DataTableShell
            ariaLabel={ft("trust.posh.tableAria", "PoSH acknowledgements")}
            testId="trust-posh-table"
            data={poshRes.data?.items ?? []}
            columns={poshCols}
            loading={poshRes.status === 'loading'}
            error={poshRes.error}
            emptyMessage={!hasAuth ? ft("trust.posh.emptySignedOut", "Sign in as a worker or admin to view PoSH acknowledgements.") : ft("trust.posh.emptySignedIn", "No PoSH acknowledgements recorded.")}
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
