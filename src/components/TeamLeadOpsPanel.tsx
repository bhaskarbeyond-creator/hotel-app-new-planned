/**
 * AtithiOps V14.76.0 — Wave X Dynamic Event Team Lead Operations Panel
 *
 * Covers:
 *   1. Lead Rotation (worker opt-in toggle, Model 4 nomination, audited veto -> backup promotion, zero-gaming booster evaluation)
 *   2. Attestations (advisory-only masked witness notes; never writes attendance_events or approvals)
 *   3. Appreciation Bonus (optional hotel-funded flat bonus; ₹0 worker fee forever, zero tipping/escrow)
 *
 * Design & Accessibility:
 *   - Light-mode enterprise UI only (NO dark mode).
 *   - WCAG 2.1 AA: roving `tabIndex`, `aria-controls`, `role="tabpanel"`, `aria-labelledby`,
 *     ArrowLeft/ArrowRight/Home/End keyboard navigation, `min-h-11` (44px) touch targets,
 *     `role="status"` / `role="alert"`, tabular numerals (`tabular-nums`).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { buildCookieRequestHeaders, type ClientSessionUser } from '../domain/productApiClient';
import { Button, StatusPill, SurfaceCard, ZeroFeeTrustShield } from '../ui';
import { rupeesToPaiseRounded } from '../domain/decimalShift';

export type TeamLeadTabId = 'rotation' | 'attestations' | 'bonus';

export interface TeamLeadOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialTab?: TeamLeadTabId;
}

interface TeamLeadRecord {
  id: string;
  bookingId: string;
  workerId: string | null;
  workerAlias: string;
  status:
    | 'ASSIGNED'
    | 'AT_RISK'
    | 'BACKUP_ACTIVATED'
    | 'NO_LEAD_FALLBACK'
    | 'REVOKED'
    | 'COMPLETED';
  isColdStart: boolean;
  validFrom: string;
  validUntil: string;
  stipendPaise: number;
  boosterPaise: number;
  boosterUnlocked: boolean;
  vetoReason: string | null;
  rowVersion: number;
  updatedAt: string;
}

interface AttestationRecord {
  id: string;
  bookingId: string;
  leadAssignmentId: string;
  workerAlias: string;
  attestationType: 'CHECK_IN_WITNESS' | 'CHECK_OUT_WITNESS' | 'INCIDENT' | 'QUALITY_NOTE';
  noteScrubbed: string;
  createdAt: string;
}

interface BoosterSignals {
  leadCheckedInAndOut: boolean;
  acceptedWorkersCount: number;
  completedWorkersCount: number;
  crewAttendancePct: number;
  crewAttendanceMet: boolean;
  ratingCount: number;
  avgRating: number | null;
  ratingMet: boolean;
  openSeriousIncidents: number;
  zeroSeriousIncidents: boolean;
  attestationsConsulted: boolean;
}

interface OptInState {
  workerId: string;
  workerAlias: string;
  leadOptIn: boolean;
  updatedAt: string | null;
}

const TABS: Array<{ id: TeamLeadTabId; label: string }> = [
  { id: 'rotation', label: 'Lead Rotation' },
  { id: 'attestations', label: 'Attestations' },
  { id: 'bonus', label: 'Appreciation Bonus' },
];

const ATTESTATION_TYPE_OPTIONS: Array<AttestationRecord['attestationType']> = [
  'CHECK_IN_WITNESS',
  'CHECK_OUT_WITNESS',
  'INCIDENT',
  'QUALITY_NOTE',
];

function formatInr(paise: number): string {
  const rupees = (paise / 100).toFixed(2);
  return `₹${rupees}`;
}

async function apiJson<T>(
  path: string,
  _token: string,
  opts: { method?: string; body?: unknown } = {}
): Promise<{ ok: true; data: T } | { ok: false; code: string; error: string }> {
  const method = opts.method ?? 'GET';
  const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const headers = buildCookieRequestHeaders({
    method,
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

export default function TeamLeadOpsPanel({
  authToken,
  authUser,
  initialTab = 'rotation',
}: TeamLeadOpsPanelProps) {
  const [activeTab, setActiveTab] = useState<TeamLeadTabId>(initialTab);
  const tabRefs = useRef<Record<TeamLeadTabId, HTMLButtonElement | null>>({
    rotation: null,
    attestations: null,
    bonus: null,
  });

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [bookingId, setBookingId] = useState('');
  const [leads, setLeads] = useState<TeamLeadRecord[]>([]);
  const [optIn, setOptIn] = useState<OptInState | null>(null);

  const [stipendRupees, setStipendRupees] = useState('200');
  const [boosterRupees, setBoosterRupees] = useState('100');
  const [vetoReasons, setVetoReasons] = useState<Record<string, string>>({});
  const [lastSignals, setLastSignals] = useState<BoosterSignals | null>(null);

  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [attestations, setAttestations] = useState<AttestationRecord[]>([]);
  const [attAlias, setAttAlias] = useState('WRK-1001');
  const [attType, setAttType] = useState<AttestationRecord['attestationType']>('CHECK_IN_WITNESS');
  const [attNote, setAttNote] = useState('');

  const [bonusBookingId, setBonusBookingId] = useState('');
  const [bonusWorkerId, setBonusWorkerId] = useState('');
  const [bonusRupees, setBonusRupees] = useState('100');
  const [bonusResult, setBonusResult] = useState<{
    bookingId: string;
    bonusPaise: number;
    updatedCount: number;
    workerFeePaiseLocked: number;
  } | null>(null);

  const role = authUser?.role ?? null;
  const canOptIn = role === 'WORKER' || role === 'ADMIN';
  const canNominateOrVeto = role === 'BUYER' || role === 'AGENCY' || role === 'ADMIN';
  const canEvaluateBooster = role === 'BUYER' || role === 'ADMIN';
  const canPostAttestation = role === 'WORKER' || role === 'ADMIN';
  const canSetBonus = role === 'BUYER' || role === 'ADMIN';

  const loadOptIn = useCallback(async () => {
    if (!authToken || !canOptIn) return;
    const res = await apiJson<OptInState>('/api/wave-x/opt-in', authToken);
    if (res.ok) setOptIn(res.data);
  }, [authToken, canOptIn]);

  const loadLeads = useCallback(
    async (filterBooking?: string) => {
      if (!authToken) return;
      setBusy(true);
      setErrorMsg(null);
      const target = (filterBooking ?? bookingId).trim();
      const qs = target ? `?bookingId=${encodeURIComponent(target)}` : '';
      const res = await apiJson<{ items: TeamLeadRecord[] }>(`/api/wave-x/team-leads${qs}`, authToken);
      setBusy(false);
      if (!res.ok) {
        setErrorMsg(`${res.code}: ${res.error}`);
        return;
      }
      setLeads(res.data.items);
      if (!selectedLeadId && res.data.items.length > 0) {
        setSelectedLeadId(res.data.items[0].id);
      }
    },
    [authToken, bookingId, selectedLeadId]
  );

  const loadAttestations = useCallback(
    async (leadId: string) => {
      if (!authToken || !leadId.trim()) return;
      setBusy(true);
      setErrorMsg(null);
      const res = await apiJson<{ items: AttestationRecord[] }>(
        `/api/wave-x/team-leads/${encodeURIComponent(leadId.trim())}/attestations`,
        authToken
      );
      setBusy(false);
      if (!res.ok) {
        setErrorMsg(`${res.code}: ${res.error}`);
        return;
      }
      setAttestations(res.data.items);
    },
    [authToken]
  );

  useEffect(() => {
    if (!authToken) return;
    void loadOptIn();
    void loadLeads('');
  }, [authToken]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = TABS[nextIdx];
    setActiveTab(target.id);
    tabRefs.current[target.id]?.focus();
  };

  const handleToggleOptIn = async () => {
    if (!authToken || !canOptIn) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const nextValue = !(optIn?.leadOptIn ?? false);
    const res = await apiJson<OptInState>('/api/wave-x/opt-in', authToken, {
      method: 'POST',
      body: { leadOptIn: nextValue },
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(`${res.code}: ${res.error}`);
      return;
    }
    setOptIn(res.data);
    setStatusMsg(`Team Lead opt-in updated to ${res.data.leadOptIn ? 'opted in' : 'opted out'} (zero penalty).`);
  };

  const handleNominate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !canNominateOrVeto) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const stipendPaise = Math.max(0, rupeesToPaiseRounded(Number(stipendRupees || '0')));
    const boosterPaise = Math.max(0, rupeesToPaiseRounded(Number(boosterRupees || '0')));
    const res = await apiJson<{ status: string; lead: TeamLeadRecord | null }>(
      '/api/wave-x/team-leads/nominate',
      authToken,
      {
        method: 'POST',
        body: {
          bookingId: bookingId.trim(),
          stipendPaise,
          boosterPaise,
        },
      }
    );
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(`${res.code}: ${res.error}`);
      return;
    }
    if (res.data.status === 'NO_LEAD_FALLBACK' || !res.data.lead) {
      setStatusMsg('No eligible opted-in candidate right now — event continues under NO_LEAD_FALLBACK.');
    } else {
      setStatusMsg(
        `Assigned ${res.data.lead.workerAlias} (${res.data.lead.isColdStart ? 'cold-start pool' : 'experienced pool'}).`
      );
      setSelectedLeadId(res.data.lead.id);
    }
    void loadLeads(bookingId.trim());
  };

  const handleVeto = async (lead: TeamLeadRecord) => {
    if (!authToken || !canNominateOrVeto) return;
    const reason = (vetoReasons[lead.id] ?? '').trim();
    if (reason.length < 3) {
      setErrorMsg('Enter an audited reason (at least 3 characters) before revoking a lead.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiJson<{
      status: string;
      revoked: TeamLeadRecord;
      replacement: TeamLeadRecord;
    }>(`/api/wave-x/team-leads/${encodeURIComponent(lead.id)}/veto`, authToken, {
      method: 'POST',
      body: { reason, expectedRowVersion: lead.rowVersion },
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(`${res.code}: ${res.error}`);
      return;
    }
    setVetoReasons((prev) => ({ ...prev, [lead.id]: '' }));
    setStatusMsg(
      res.data.status === 'BACKUP_ACTIVATED'
        ? `Revoked ${res.data.revoked.workerAlias} and auto-promoted ${res.data.replacement.workerAlias}.`
        : `Revoked ${res.data.revoked.workerAlias}; no backup available so event moved to NO_LEAD_FALLBACK.`
    );
    void loadLeads(lead.bookingId);
  };

  const handleEvaluateBooster = async (lead: TeamLeadRecord) => {
    if (!authToken || !canEvaluateBooster) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiJson<{
      boosterUnlocked: boolean;
      lead: TeamLeadRecord;
      signals: BoosterSignals;
    }>(`/api/wave-x/team-leads/${encodeURIComponent(lead.id)}/evaluate-booster`, authToken, {
      method: 'POST',
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(`${res.code}: ${res.error}`);
      return;
    }
    setLastSignals(res.data.signals);
    setStatusMsg(
      `Booster ${res.data.boosterUnlocked ? 'unlocked' : 'not unlocked'} using independent attendance, rating, and incident checks (attestations not consulted).`
    );
    void loadLeads(lead.bookingId);
  };

  const handlePostAttestation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !canPostAttestation || !selectedLeadId.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiJson<{ attestation: AttestationRecord }>(
      `/api/wave-x/team-leads/${encodeURIComponent(selectedLeadId.trim())}/attestations`,
      authToken,
      {
        method: 'POST',
        body: {
          workerAlias: attAlias.trim(),
          attestationType: attType,
          note: attNote.trim(),
        },
      }
    );
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(`${res.code}: ${res.error}`);
      return;
    }
    setAttNote('');
    setStatusMsg('Advisory witness note recorded (append-only; does not alter attendance or payouts).');
    void loadAttestations(selectedLeadId.trim());
  };

  const handleApplyBonus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || !canSetBonus) return;
    const bonusPaise = rupeesToPaiseRounded(Number(bonusRupees || '0'));
    if (!Number.isFinite(bonusPaise) || bonusPaise < 0 || bonusPaise > 500_000) {
      setErrorMsg('Bonus must be between ₹0 and ₹5,000 per shift.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await apiJson<{
      bookingId: string;
      bonusPaise: number;
      updatedCount: number;
      workerFeePaiseLocked: number;
    }>('/api/wave-x/payout-bonus', authToken, {
      method: 'POST',
      body: {
        bookingId: bonusBookingId.trim(),
        workerId: bonusWorkerId.trim(),
        bonusPaise,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(`${res.code}: ${res.error}`);
      return;
    }
    setBonusResult(res.data);
    setStatusMsg(
      `Applied ${formatInr(res.data.bonusPaise)} optional hotel-funded bonus to ${res.data.updatedCount} tracker(s). Worker fee remains ₹0.`
    );
  };

  const leadStatusTone = (status: TeamLeadRecord['status']) => {
    if (status === 'COMPLETED' || status === 'ASSIGNED') return 'success' as const;
    if (status === 'BACKUP_ACTIVATED') return 'petrol' as const;
    if (status === 'AT_RISK' || status === 'NO_LEAD_FALLBACK') return 'warn' as const;
    return 'danger' as const;
  };

  return (
    <SurfaceCard
      as="section"
      aria-label="Dynamic Event Team Lead Controls"
      elevation={1}
      padding="md"
      className="space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-[var(--ao-border)] pb-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Users className="w-4 h-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
            <h3 className="text-base font-semibold tracking-tight text-[var(--ao-ink)]">
              Event Team Lead Rotation &amp; Appreciation Bonus
            </h3>
            <ZeroFeeTrustShield compact label="₹0 Worker Fee · Zero Wallet" />
          </div>
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Advisory coordination only. Team Leads never approve attendance, overtime, payouts, or
            disputes. Worker fee is permanently locked at ₹0; zero customer tipping or escrow pooling.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            void loadLeads();
            if (canOptIn) void loadOptIn();
          }}
          disabled={!authToken || busy}
          leftIcon={<RefreshCw className="w-4 h-4" />}
          className="whitespace-nowrap shrink-0"
        >
          Refresh
        </Button>
      </div>

      {!authToken && (
        <div
          role="status"
          className="flex items-start gap-2.5 p-3 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-md text-xs text-[var(--ao-warn-fg)]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>Sign in to access live Team Lead rotation, advisory notes, and bonus controls.</span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 p-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-md text-xs text-[var(--ao-danger-fg)]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div
          role="status"
          className="flex items-start gap-2 p-3 bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-md text-xs text-[var(--ao-success-fg)]"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Accessible Tablist */}
      <div
        role="tablist"
        aria-label="Team Lead workflow tabs"
        className="flex items-center gap-1 border-b border-[var(--ao-border)] overflow-x-auto"
      >
        {TABS.map((tab, idx) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`wave-x-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`wave-x-panel-${tab.id}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`ao-focus min-h-11 px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                isActive
                  ? 'border-[var(--ao-petrol)] text-[var(--ao-petrol)] font-semibold'
                  : 'border-transparent text-[var(--ao-ink-soft)] hover:text-[var(--ao-ink)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Lead Rotation */}
      <div
        id="wave-x-panel-rotation"
        role="tabpanel"
        aria-labelledby="wave-x-tab-rotation"
        hidden={activeTab !== 'rotation'}
        className="space-y-4"
      >
        {canOptIn && (
          <SurfaceCard
            as="div"
            tone="soft"
            elevation={0}
            padding="sm"
            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-[var(--ao-ink)]">
                Voluntary Lead Opt-In ({optIn?.workerAlias ?? 'Current Account'})
              </div>
              <div className="text-xs text-[var(--ao-ink-soft)]">
                Default is opted out with zero penalty. Cooldown: 72 hours, max 2 lead shifts per 7 days.
              </div>
            </div>
            <Button
              variant="secondary"
              onClick={() => void handleToggleOptIn()}
              disabled={!authToken || busy}
              className="whitespace-nowrap shrink-0"
            >
              {optIn?.leadOptIn ? 'Opt Out of Rotation' : 'Opt In to Rotation'}
            </Button>
          </SurfaceCard>
        )}

        {canNominateOrVeto && (
          <form onSubmit={handleNominate} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="wx-booking-id" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Booking UUID
              </label>
              <input
                id="wx-booking-id"
                type="text"
                value={bookingId}
                onChange={(e) => setBookingId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="ao-focus w-full min-h-11 px-3 py-2 text-xs font-mono text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="wx-stipend" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Stipend / Booster (₹)
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  id="wx-stipend"
                  type="number"
                  min={0}
                  max={2000}
                  value={stipendRupees}
                  onChange={(e) => setStipendRupees(e.target.value)}
                  aria-label="Stipend in rupees"
                  className="ao-focus w-full min-h-11 px-2.5 py-2 text-xs tabular-nums text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
                />
                <input
                  id="wx-booster"
                  type="number"
                  min={0}
                  max={2000}
                  value={boosterRupees}
                  onChange={(e) => setBoosterRupees(e.target.value)}
                  aria-label="Booster in rupees"
                  className="ao-focus w-full min-h-11 px-2.5 py-2 text-xs tabular-nums text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
                />
              </div>
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={!authToken || busy || !bookingId.trim()}
              className="whitespace-nowrap"
            >
              Nominate Lead
            </Button>
          </form>
        )}

        <div role="region" aria-label="Team lead rotation table" tabIndex={0} className="ao-focus overflow-x-auto min-w-0 border border-[var(--ao-border)] rounded-md">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-b border-[var(--ao-border)]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Alias</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium">Pool</th>
                <th className="py-2.5 px-3 font-medium text-right">Stipend</th>
                <th className="py-2.5 px-3 font-medium text-right">Booster</th>
                <th className="py-2.5 px-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)]">
              {leads.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 px-3 text-center text-[var(--ao-muted)]">
                    No team lead assignments loaded yet.
                  </td>
                </tr>
              ) : (
                leads.map((lead) => {
                  const isActive =
                    lead.status === 'ASSIGNED' || lead.status === 'BACKUP_ACTIVATED';
                  return (
                    <tr key={lead.id} className="hover:bg-[var(--ao-hover-tint)]">
                      <td className="py-2.5 px-3 font-mono text-[var(--ao-ink)] whitespace-nowrap">
                        {lead.workerAlias}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <StatusPill
                          tone={leadStatusTone(lead.status)}
                          label={lead.status}
                          showDot={false}
                          mono
                        />
                      </td>
                      <td className="py-2.5 px-3 text-[var(--ao-ink-soft)] whitespace-nowrap">
                        {lead.isColdStart ? 'Cold-start' : 'Merit (≥5)'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--ao-ink)] whitespace-nowrap">
                        {formatInr(lead.stipendPaise)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[var(--ao-ink)] whitespace-nowrap">
                        {formatInr(lead.boosterPaise)}{' '}
                        <span className="text-[var(--ao-muted)]">
                          ({lead.boosterUnlocked ? 'unlocked' : 'locked'})
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-2">
                          {canEvaluateBooster && lead.workerId && (
                            <Button
                              variant="secondary"
                              onClick={() => void handleEvaluateBooster(lead)}
                              disabled={busy}
                              className="whitespace-nowrap"
                            >
                              Check Booster
                            </Button>
                          )}
                          {canNominateOrVeto && isActive && (
                            <>
                              <input
                                type="text"
                                aria-label={`Veto reason for ${lead.workerAlias}`}
                                placeholder="Veto reason"
                                value={vetoReasons[lead.id] ?? ''}
                                onChange={(e) =>
                                  setVetoReasons((prev) => ({
                                    ...prev,
                                    [lead.id]: e.target.value,
                                  }))
                                }
                                className="ao-focus min-h-11 w-36 px-2.5 py-1.5 text-xs text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
                              />
                              <Button
                                variant="danger"
                                onClick={() => void handleVeto(lead)}
                                disabled={busy}
                                className="whitespace-nowrap"
                              >
                                Veto &amp; Rotate
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {lastSignals && (
          <SurfaceCard as="div" tone="soft" elevation={0} padding="sm" className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ao-ink)]">
              <ShieldCheck className="w-4 h-4 text-[var(--ao-petrol)]" aria-hidden="true" />
              Last Zero-Gaming Booster Evaluation
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-[var(--ao-muted)]">Lead Check-In/Out</div>
                <div className="font-mono text-[var(--ao-ink)]">
                  {lastSignals.leadCheckedInAndOut ? 'PASS' : 'PENDING'}
                </div>
              </div>
              <div>
                <div className="text-[var(--ao-muted)]">Crew Attendance</div>
                <div className="font-mono tabular-nums text-[var(--ao-ink)]">
                  {lastSignals.crewAttendancePct}% ({lastSignals.completedWorkersCount}/
                  {lastSignals.acceptedWorkersCount})
                </div>
              </div>
              <div>
                <div className="text-[var(--ao-muted)]">Blind Rating</div>
                <div className="font-mono tabular-nums text-[var(--ao-ink)]">
                  {lastSignals.ratingCount > 0 ? `${lastSignals.avgRating} / 5` : 'No ratings yet'}
                </div>
              </div>
              <div>
                <div className="text-[var(--ao-muted)]">Attestations Read</div>
                <div className="font-mono text-[var(--ao-ink)]">
                  {lastSignals.attestationsConsulted ? 'YES' : 'NO (ignored)'}
                </div>
              </div>
            </div>
          </SurfaceCard>
        )}
      </div>

      {/* Tab 2: Attestations */}
      <div
        id="wave-x-panel-attestations"
        role="tabpanel"
        aria-labelledby="wave-x-tab-attestations"
        hidden={activeTab !== 'attestations'}
        className="space-y-4"
      >
        <div className="flex items-start gap-2 p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-md text-xs text-[var(--ao-ink-soft)]">
          <ClipboardList className="w-4 h-4 shrink-0 mt-0.5 text-[var(--ao-muted)]" aria-hidden="true" />
          <span>
            Append-only advisory witness notes. These records never write official attendance events,
            never unlock boosters, and mask worker identities using aliases only.
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2 items-end">
          <div className="flex-1 space-y-1">
            <label htmlFor="wx-att-lead-id" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
              Team Lead Assignment UUID
            </label>
            <input
              id="wx-att-lead-id"
              type="text"
              value={selectedLeadId}
              onChange={(e) => setSelectedLeadId(e.target.value)}
              placeholder="Select from Rotation tab or paste UUID"
              className="ao-focus w-full min-h-11 px-3 py-2 text-xs font-mono text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
            />
          </div>
          <Button
            variant="secondary"
            onClick={() => void loadAttestations(selectedLeadId)}
            disabled={!authToken || busy || !selectedLeadId.trim()}
            className="whitespace-nowrap"
          >
            Load Notes
          </Button>
        </div>

        {canPostAttestation && (
          <form onSubmit={handlePostAttestation} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="space-y-1">
              <label htmlFor="wx-att-alias" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Masked Alias
              </label>
              <input
                id="wx-att-alias"
                type="text"
                value={attAlias}
                onChange={(e) => setAttAlias(e.target.value)}
                maxLength={48}
                className="ao-focus w-full min-h-11 px-3 py-2 text-xs font-mono text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="wx-att-type" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Type
              </label>
              <select
                id="wx-att-type"
                value={attType}
                onChange={(e) => setAttType(e.target.value as AttestationRecord['attestationType'])}
                className="ao-focus w-full min-h-11 px-3 py-2 text-xs text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
              >
                {ATTESTATION_TYPE_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="wx-att-note" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Advisory Note
              </label>
              <input
                id="wx-att-note"
                type="text"
                value={attNote}
                onChange={(e) => setAttNote(e.target.value)}
                placeholder="No phone, email, PAN, or Aadhaar"
                maxLength={240}
                className="ao-focus w-full min-h-11 px-3 py-2 text-xs text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={!authToken || busy || !selectedLeadId.trim() || attNote.trim().length < 2}
              className="whitespace-nowrap"
            >
              Add Note
            </Button>
          </form>
        )}

        <div role="region" aria-label="Advisory attestations table" tabIndex={0} className="ao-focus overflow-x-auto min-w-0 border border-[var(--ao-border)] rounded-md">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-b border-[var(--ao-border)]">
              <tr>
                <th className="py-2.5 px-3 font-medium">Alias</th>
                <th className="py-2.5 px-3 font-medium">Type</th>
                <th className="py-2.5 px-3 font-medium">Scrubbed Note</th>
                <th className="py-2.5 px-3 font-medium">Recorded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ao-border)]">
              {attestations.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 px-3 text-center text-[var(--ao-muted)]">
                    No advisory attestations loaded for this assignment.
                  </td>
                </tr>
              ) : (
                attestations.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2.5 px-3 font-mono text-[var(--ao-ink)] whitespace-nowrap">
                      {row.workerAlias}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[var(--ao-ink-soft)] whitespace-nowrap">
                      {row.attestationType}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--ao-ink)]">{row.noteScrubbed}</td>
                    <td className="py-2.5 px-3 font-mono text-[var(--ao-muted)] whitespace-nowrap tabular-nums">
                      {row.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tab 3: Appreciation Bonus */}
      <div
        id="wave-x-panel-bonus"
        role="tabpanel"
        aria-labelledby="wave-x-tab-bonus"
        hidden={activeTab !== 'bonus'}
        className="space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-md text-xs text-[var(--ao-ink-soft)]">
          <div className="flex items-start gap-2">
            <Award className="w-4 h-4 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
            <span>
              Optional flat hotel-funded appreciation bonus (₹0 to ₹5,000 per shift). Never collects
              customer tips, never pools or splits cash through a Team Lead, and keeps worker fee
              locked at ₹0 forever.
            </span>
          </div>
          <ZeroFeeTrustShield compact label="₹0 Worker Fee" className="shrink-0 w-fit" />
        </div>

        {canSetBonus ? (
          <form onSubmit={handleApplyBonus} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="space-y-1">
              <label htmlFor="wx-bonus-booking" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Booking UUID
              </label>
              <input
                id="wx-bonus-booking"
                type="text"
                value={bonusBookingId}
                onChange={(e) => setBonusBookingId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="ao-focus w-full min-h-11 px-3 py-2 text-xs font-mono text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="wx-bonus-worker" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Worker UUID
              </label>
              <input
                id="wx-bonus-worker"
                type="text"
                required
                value={bonusWorkerId}
                onChange={(e) => setBonusWorkerId(e.target.value)}
                placeholder="xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx"
                className="ao-focus w-full min-h-11 px-3 py-2 text-xs font-mono text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="wx-bonus-rupees" className="block text-xs font-medium text-[var(--ao-ink-soft)]">
                Flat Bonus per Worker (₹)
              </label>
              <input
                id="wx-bonus-rupees"
                type="number"
                min={0}
                max={5000}
                step="1"
                value={bonusRupees}
                onChange={(e) => setBonusRupees(e.target.value)}
                className="ao-focus w-full min-h-11 px-3 py-2 text-xs tabular-nums text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              disabled={!authToken || busy || !bonusBookingId.trim() || !bonusWorkerId.trim()}
              className="whitespace-nowrap"
            >
              Apply Bonus
            </Button>
          </form>
        ) : (
          <p className="text-xs text-[var(--ao-ink-soft)]">
            Only HOTEL/BUYER or ADMIN accounts can allocate an optional appreciation bonus.
          </p>
        )}

        {bonusResult && (
          <SurfaceCard
            as="div"
            tone="soft"
            elevation={0}
            padding="sm"
            className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs"
          >
            <div>
              <div className="text-[var(--ao-muted)]">Bonus Applied</div>
              <div className="font-mono tabular-nums font-semibold text-[var(--ao-ink)]">
                {formatInr(bonusResult.bonusPaise)}
              </div>
            </div>
            <div>
              <div className="text-[var(--ao-muted)]">Trackers Updated</div>
              <div className="font-mono tabular-nums font-semibold text-[var(--ao-ink)]">
                {bonusResult.updatedCount}
              </div>
            </div>
            <div>
              <div className="text-[var(--ao-muted)]">Worker Fee Lock</div>
              <div className="font-mono tabular-nums font-semibold text-[var(--ao-success-fg)]">
                {formatInr(bonusResult.workerFeePaiseLocked)}
              </div>
            </div>
          </SurfaceCard>
        )}
      </div>
    </SurfaceCard>
  );
}
