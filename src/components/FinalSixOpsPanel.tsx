/**
 * AtithiOps V14.70 — Wave S Final Six Operational Screens Panel
 * Covers `W-06`, `C10`, `M2`, `M3`, `L2`, and `I2` live against `/api/wave-s/*`.
 *
 * Security & Accessibility Invariants:
 *   - ₹0 worker fee forever; ZERO worker wallets; ZERO raw phone/email/PAN/Aadhaar/GPS/secrets.
 *   - Honest sandbox / external-pending notices where live dispatch or settlement is off.
 *   - Strict k-anonymity (`>= 5`) display on `M3` (`Suppressed (< 5)` when `kSuppressed: true`).
 *   - WCAG 2.1 AA: 44px touch targets (`min-h-11`), roving tabIndex + arrow/Home/End keys, `role="tabpanel"`.
 *   - Strictly `previewData: null` on authenticated `usePilotOpsResource` hooks.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileText,
  MapPin,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { usePilotOpsResource } from '../hooks/usePilotOpsResource';
import type { ClientSessionUser } from '../domain/productApiClient';
import {
  FINAL_SIX_LIVE_BADGE,
  FINAL_SIX_OFFLINE_BADGE,
  biddingDiscoverySchema,
  createRosterBlast,
  fetchBiddingDiscovery,
  fetchConnectorWebhookEvents,
  fetchDpdpExportBundle,
  fetchRazorpaySandboxStatus,
  fetchRosterBlasts,
  fetchSupplyDensity,
  fetchWorkerPayoutTracker,
  payoutTrackerListSchema,
  razorpaySandboxStatusSchema,
  respondRosterBlast,
  rosterBlastListSchema,
  runDpdpErasureDryRun,
  supplyDensitySchema,
  webhookEventListSchema,
  type BiddingDiscoveryPayload,
  type DpdpErasureDryRun,
  type DpdpExportBundle,
  type PayoutTrackerList,
  type RazorpaySandboxStatus,
  type RosterBlastList,
  type SupplyDensityPayload,
  type WebhookEventList,
} from '../domain/waveSClient';

export type FinalSixScreenId = 'W-06' | 'C10' | 'M2' | 'M3' | 'L2' | 'I2';

export interface FinalSixOpsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  initialScreen?: FinalSixScreenId;
}

const SCREEN_TABS: Array<{ id: FinalSixScreenId; label: string }> = [
  { id: 'W-06', label: 'W-06 DBT Payout' },
  { id: 'C10', label: 'C10 Roster Blast' },
  { id: 'M2', label: 'M2 Bidding Gate' },
  { id: 'M3', label: 'M3 Density (k≥5)' },
  { id: 'L2', label: 'L2 DPDP Rule 14' },
  { id: 'I2', label: 'I2 Razorpay Sandbox' },
];

function formatInr(paise: number): string {
  const rupees = Math.round(paise) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(rupees);
}

export default function FinalSixOpsPanel({
  authToken,
  authUser,
  initialScreen = 'W-06',
}: FinalSixOpsPanelProps) {
  const [activeTab, setActiveTab] = useState<FinalSixScreenId>(initialScreen);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tabRefs = useRef<Partial<Record<FinalSixScreenId, HTMLButtonElement | null>>>({});

  const selectTabWithFocus = (nextId: FinalSixScreenId) => {
    setActiveTab(nextId);
    setStatusMsg(null);
    setErrorMsg(null);
    tabRefs.current[nextId]?.focus();
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % SCREEN_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + SCREEN_TABS.length) % SCREEN_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = SCREEN_TABS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      selectTabWithFocus(SCREEN_TABS[nextIdx].id);
    }
  };

  useEffect(() => {
    setActiveTab(initialScreen);
    setStatusMsg(null);
    setErrorMsg(null);
  }, [initialScreen]);

  const role = authUser?.role ?? null;
  const isAdmin = role === 'ADMIN';
  const isWorkerOrAdmin = role === 'WORKER' || isAdmin;
  const isAgencyOrAdmin = role === 'AGENCY' || isAdmin;
  const isDensityRole = role === 'BUYER' || role === 'AGENCY' || isAdmin;

  // W-06: Worker DBT Payout Tracker
  const payoutRes = usePilotOpsResource<PayoutTrackerList>({
    authToken,
    enabled: Boolean(authToken && isWorkerOrAdmin && activeTab === 'W-06'),
    resourceKey: 'ws-payout-tracker',
    loader: (t) => fetchWorkerPayoutTracker(t, { limit: 20 }),
    schema: payoutTrackerListSchema,
    previewData: null,
  });

  // C10: Roster Blasts
  const [blastTemplate, setBlastTemplate] = useState('shift_confirm_v1');
  const [blastAliases, setBlastAliases] = useState('Crew-A, Crew-B');
  const blastsRes = usePilotOpsResource<RosterBlastList>({
    authToken,
    enabled: Boolean(authToken && isAgencyOrAdmin && activeTab === 'C10'),
    resourceKey: 'ws-roster-blasts',
    loader: (t) => fetchRosterBlasts(t, { limit: 15 }),
    schema: rosterBlastListSchema,
    previewData: null,
  });

  // M2: City-gated Bidding Discovery
  const [discoveryCity, setDiscoveryCity] = useState('VIZ');
  const discoveryRes = usePilotOpsResource<BiddingDiscoveryPayload>({
    authToken,
    enabled: Boolean(authToken && activeTab === 'M2'),
    resourceKey: `ws-bidding-${discoveryCity.toUpperCase()}`,
    loader: (t) => fetchBiddingDiscovery(t, discoveryCity),
    schema: biddingDiscoverySchema,
    previewData: null,
  });

  // M3: k-Anonymized Supply Density
  const [densityCity, setDensityCity] = useState('');
  const densityRes = usePilotOpsResource<SupplyDensityPayload>({
    authToken,
    enabled: Boolean(authToken && isDensityRole && activeTab === 'M3'),
    resourceKey: `ws-density-${densityCity.toUpperCase() || 'ALL'}`,
    loader: (t) => fetchSupplyDensity(t, densityCity || undefined),
    schema: supplyDensitySchema,
    previewData: null,
  });

  // L2: DPDP Rule 14 Export Manifest & Erasure Dry-Run
  const [dpdpReqId, setDpdpReqId] = useState('');
  const [exportBundle, setExportBundle] = useState<DpdpExportBundle | null>(null);
  const [dryRunResult, setDryRunResult] = useState<DpdpErasureDryRun | null>(null);

  // I2: Razorpay Sandbox Flags & Webhook Events (ADMIN only)
  const sandboxRes = usePilotOpsResource<RazorpaySandboxStatus>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'I2'),
    resourceKey: 'ws-razorpay-sandbox',
    loader: (t) => fetchRazorpaySandboxStatus(t),
    schema: razorpaySandboxStatusSchema,
    previewData: null,
  });
  const webhooksRes = usePilotOpsResource<WebhookEventList>({
    authToken,
    enabled: Boolean(authToken && isAdmin && activeTab === 'I2'),
    resourceKey: 'ws-webhook-events',
    loader: (t) => fetchConnectorWebhookEvents(t, { limit: 20 }),
    schema: webhookEventListSchema,
    previewData: null,
  });

  const handleCreateBlast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const aliases = blastAliases
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (aliases.length === 0) {
      setErrorMsg('Enter at least one masked worker alias (no raw phone numbers).');
      return;
    }
    setBusy(true);
    const res = await createRosterBlast(authToken, {
      templateCode: blastTemplate.trim(),
      recipients: aliases.map((workerAlias) => ({ workerAlias })),
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    setStatusMsg(
      `Queued sandbox blast (${res.data.totalRecipients} masked recipients). Live WhatsApp dispatch is pending.`
    );
    blastsRes.reload();
  };

  const handleBlastRespond = async (
    blastId: string,
    recipientId: string,
    response: 'CONFIRMED' | 'DECLINED'
  ) => {
    if (!authToken) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    const res = await respondRosterBlast(authToken, blastId, { recipientId, response });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    setStatusMsg(`Recorded ${response} response. Blast status: ${res.data.blast.status}.`);
    blastsRes.reload();
  };

  const handleLoadExportBundle = async () => {
    if (!authToken || !dpdpReqId.trim()) {
      setErrorMsg('Enter a DPDP request UUID first.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    const res = await fetchDpdpExportBundle(authToken, dpdpReqId.trim());
    setBusy(false);
    if (!res.ok) {
      setExportBundle(null);
      setErrorMsg(res.error);
      return;
    }
    setExportBundle(res.data);
    setStatusMsg('Loaded scrubbed metadata-only DPDP export manifest.');
  };

  const handleRunErasureDryRun = async () => {
    if (!authToken || !dpdpReqId.trim()) {
      setErrorMsg('Enter a DPDP request UUID first.');
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    const res = await runDpdpErasureDryRun(authToken, dpdpReqId.trim());
    setBusy(false);
    if (!res.ok) {
      setDryRunResult(null);
      setErrorMsg(res.error);
      return;
    }
    setDryRunResult(res.data);
    setStatusMsg(`Erasure dry-run verdict: ${res.data.verdict}. No data was modified.`);
  };

  const badgeText = authToken ? FINAL_SIX_LIVE_BADGE : FINAL_SIX_OFFLINE_BADGE;

  return (
    <section
      data-testid="final-six-ops-panel"
      aria-labelledby="final-six-ops-heading"
      className="bg-white border border-[#CBD5E1] rounded-lg overflow-hidden"
    >
      <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
          <h3 id="final-six-ops-heading" className="text-sm font-semibold text-[#0F172A]">
            Final Six Operational Screens (Wave S · V14.70)
          </h3>
        </div>
        <span
          className={`text-[11px] font-mono px-2.5 py-1 rounded border w-fit ${
            authToken
              ? 'bg-[#EFF6FF] text-[#1E3A8A] border-[#93C5FD]'
              : 'bg-[#FFFBEB] text-[#78350F] border-[#FDE68A]'
          }`}
        >
          {badgeText}
        </span>
      </div>

      {/* Keyboard-accessible tablist with roving tabIndex */}
      <div
        role="tablist"
        aria-label="Wave S operational screens"
        className="flex flex-wrap gap-1 px-3 py-2 bg-white border-b border-[#E2E8F0]"
      >
        {SCREEN_TABS.map((tab, idx) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`ws-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`ws-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                setActiveTab(tab.id);
                setStatusMsg(null);
                setErrorMsg(null);
              }}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`min-h-11 px-3 py-2 text-xs font-medium rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                selected
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:bg-[#F1F5F9]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {statusMsg && (
          <div
            role="status"
            className="flex items-start gap-2 px-3 py-2.5 text-xs text-[#14532D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-md"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{statusMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 px-3 py-2.5 text-xs text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] rounded-md"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* ── W-06: Bank / UPI DBT Payout Tracker ── */}
        {activeTab === 'W-06' && (
          <div
            role="tabpanel"
            id="ws-panel-W-06"
            aria-labelledby="ws-tab-W-06"
            className="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <Wallet className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                <span>DBT Payout Status Tracker (₹0 Worker Fee Forever)</span>
              </div>
              {authToken && isWorkerOrAdmin && (
                <button
                  type="button"
                  onClick={() => payoutRes.reload()}
                  className="min-h-11 px-3 py-2 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9] inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Refresh
                </button>
              )}
            </div>
            <p className="text-xs text-[#475569]">
              Sandbox read-only view — live bank settlement is pending RazorpayX production keys.
              Zero worker wallet balances are held. Bank &amp; UTR references are masked to last-4 only.
            </p>
            {!authToken ? (
              <div className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 rounded-md">
                Sign in as a Worker or Admin to inspect live payout tracker records.
              </div>
            ) : !isWorkerOrAdmin ? (
              <div className="text-xs text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] px-3 py-2.5 rounded-md">
                403 — WORKER or ADMIN role required for payout tracker access.
              </div>
            ) : payoutRes.status === 'loading' ? (
              <div className="text-xs text-[#475569]">Loading payout tracker…</div>
            ) : payoutRes.status === 'error' ? (
              <div role="alert" className="text-xs text-[#7F1D1D]">
                {payoutRes.error ?? 'Failed to load payout tracker.'}
              </div>
            ) : payoutRes.data && payoutRes.data.items.length === 0 ? (
              <div className="text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-3 rounded-md">
                No scheduled DBT payouts yet.
              </div>
            ) : (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-md">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Bank / UPI</th>
                      <th className="px-3 py-2 font-medium">Gross</th>
                      <th className="px-3 py-2 font-medium">Worker Fee</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">UTR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {payoutRes.data?.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2 font-mono text-[#0F172A]">
                          {item.bankAccountMasked}
                          {item.upiHandleMasked ? ` · ${item.upiHandleMasked}` : ''}
                        </td>
                        <td className="px-3 py-2 tabular-nums">{formatInr(item.grossAmountPaise)}</td>
                        <td className="px-3 py-2 font-mono text-[#14532D]">₹0</td>
                        <td className="px-3 py-2 font-mono">{item.status}</td>
                        <td className="px-3 py-2 font-mono text-[#475569]">
                          {item.utrMasked ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ── C10: Agency WhatsApp Roster Blast ── */}
        {activeTab === 'C10' && (
          <div
            role="tabpanel"
            id="ws-panel-C10"
            aria-labelledby="ws-tab-C10"
            className="space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
              <MessageSquare className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
              <span>Agency Roster Blast &amp; Confirmation Tracker (Sandbox Queued)</span>
            </div>
            <p className="text-xs text-[#475569]">
              Zero raw phone numbers are accepted or stored. Use masked worker aliases only. Live
              WhatsApp dispatch stays disabled until Meta production sign-off.
            </p>
            {!authToken ? (
              <div className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 rounded-md">
                Sign in as an Agency or Admin to create and manage roster blasts.
              </div>
            ) : !isAgencyOrAdmin ? (
              <div className="text-xs text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] px-3 py-2.5 rounded-md">
                403 — AGENCY or ADMIN role required.
              </div>
            ) : (
              <>
                <form
                  onSubmit={handleCreateBlast}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end bg-[#F8FAFC] border border-[#E2E8F0] rounded-md p-3"
                >
                  <div className="space-y-1">
                    <label htmlFor="ws-blast-template" className="block text-xs font-medium text-[#334155]">
                      Template Code
                    </label>
                    <input
                      id="ws-blast-template"
                      type="text"
                      value={blastTemplate}
                      onChange={(e) => setBlastTemplate(e.target.value)}
                      required
                      className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ws-blast-aliases" className="block text-xs font-medium text-[#334155]">
                      Masked Worker Aliases (comma-separated)
                    </label>
                    <input
                      id="ws-blast-aliases"
                      type="text"
                      value={blastAliases}
                      onChange={(e) => setBlastAliases(e.target.value)}
                      placeholder="Crew-A, Crew-B"
                      required
                      className="w-full min-h-11 px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    {busy ? 'Queuing…' : 'Queue Sandbox Blast'}
                  </button>
                </form>

                {blastsRes.data && blastsRes.data.items.length === 0 ? (
                  <div className="text-xs text-[#475569]">No roster blasts queued yet.</div>
                ) : (
                  <div className="space-y-3">
                    {blastsRes.data?.items.map((blast) => (
                      <div key={blast.id} className="border border-[#E2E8F0] rounded-md p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold text-[#0F172A]">
                            {blast.templateCode}
                          </span>
                          <span className="font-mono text-[#334155] tabular-nums">
                            {blast.status} · {blast.confirmedCount} confirmed / {blast.declinedCount} declined / {blast.totalRecipients} total
                          </span>
                        </div>
                        <div className="divide-y divide-[#F1F5F9]">
                          {blast.recipients.map((rec) => (
                            <div
                              key={rec.id}
                              className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-mono text-[#0F172A]">{rec.workerAlias}</span>
                              {rec.responseStatus === 'PENDING' ? (
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleBlastRespond(blast.id, rec.id, 'CONFIRMED')}
                                    className="min-h-11 px-3 py-1.5 text-xs font-medium text-[#14532D] bg-[#F0FDF4] border border-[#BBF7D0] rounded-md hover:bg-[#DCFCE7]"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleBlastRespond(blast.id, rec.id, 'DECLINED')}
                                    className="min-h-11 px-3 py-1.5 text-xs font-medium text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] rounded-md hover:bg-[#FEE2E2]"
                                  >
                                    Decline
                                  </button>
                                </div>
                              ) : (
                                <span className="font-mono text-[#475569]">{rec.responseStatus}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ── M2: Multi-Hotel Bidding Discovery ── */}
        {activeTab === 'M2' && (
          <div
            role="tabpanel"
            id="ws-panel-M2"
            aria-labelledby="ws-tab-M2"
            className="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <Building2 className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                <span>Multi-Hotel Bidding Discovery (City-Launch Gated)</span>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="ws-m2-city" className="text-xs text-[#475569]">
                  City
                </label>
                <input
                  id="ws-m2-city"
                  type="text"
                  value={discoveryCity}
                  onChange={(e) => setDiscoveryCity(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8))}
                  className="min-h-11 w-24 px-2.5 py-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded-md"
                />
              </div>
            </div>
            {!authToken ? (
              <div className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 rounded-md">
                Sign in to inspect city-launch gated bidding discovery listings.
              </div>
            ) : discoveryRes.data && !discoveryRes.data.cityLive ? (
              <div
                role="note"
                className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-3 py-3 rounded-md"
              >
                City <strong>{discoveryRes.data.cityCode}</strong> is not live (
                <span className="font-mono">{discoveryRes.data.reason ?? 'CITY_NOT_LIVE'}</span> ·
                tier <span className="font-mono">{discoveryRes.data.pilotTier}</span>). Marketplace
                discovery fails closed with 0 listings.
              </div>
            ) : discoveryRes.data && discoveryRes.data.listings.length === 0 ? (
              <div className="text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-3 rounded-md">
                City <strong>{discoveryRes.data.cityCode}</strong> is live, with 0 active approved listings right now.
              </div>
            ) : (
              <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md">
                {discoveryRes.data?.listings.map((slot) => (
                  <li key={slot.id} className="px-3 py-2.5 text-xs flex flex-wrap justify-between gap-2">
                    <span className="font-medium text-[#0F172A]">{slot.title}</span>
                    <span className="font-mono text-[#475569]">{slot.slotType}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* ── M3: Dynamic Supply Density (k-anonymity >= 5) ── */}
        {activeTab === 'M3' && (
          <div
            role="tabpanel"
            id="ws-panel-M3"
            aria-labelledby="ws-tab-M3"
            className="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <MapPin className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                <span>Coarse Supply Density (k-Anonymized, k ≥ 5)</span>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="ws-m3-city" className="text-xs text-[#475569]">
                  City Filter
                </label>
                <input
                  id="ws-m3-city"
                  type="text"
                  value={densityCity}
                  placeholder="ALL"
                  onChange={(e) => setDensityCity(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8))}
                  className="min-h-11 w-24 px-2.5 py-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded-md"
                />
              </div>
            </div>
            <p className="text-xs text-[#475569]">
              Zero exact GPS coordinates are exposed. Any coarse zone with fewer than 5 distinct
              assigned workers is strictly suppressed (<code>Suppressed (&lt; 5)</code>).
            </p>
            {!authToken ? (
              <div className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 rounded-md">
                Sign in as a Buyer, Agency, or Admin to view coarse supply density buckets.
              </div>
            ) : !isDensityRole ? (
              <div className="text-xs text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] px-3 py-2.5 rounded-md">
                403 — BUYER, AGENCY, or ADMIN role required.
              </div>
            ) : densityRes.data && densityRes.data.buckets.length === 0 ? (
              <div className="text-xs text-[#475569]">No active coarse zones found.</div>
            ) : (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-md">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-3 py-2 font-medium">City</th>
                      <th className="px-3 py-2 font-medium">Coarse Zone</th>
                      <th className="px-3 py-2 font-medium">Active Venues</th>
                      <th className="px-3 py-2 font-medium">Assigned Workers</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {densityRes.data?.buckets.map((b) => (
                      <tr key={`${b.cityCode}-${b.zoneCode}`}>
                        <td className="px-3 py-2 font-mono">{b.cityCode}</td>
                        <td className="px-3 py-2 font-mono text-[#0F172A]">{b.zoneCode}</td>
                        <td className="px-3 py-2 tabular-nums">{b.activeVenueCount}</td>
                        <td className="px-3 py-2 font-mono tabular-nums">
                          {b.kSuppressed || b.workerCount === null ? (
                            <span className="text-[#78350F]">Suppressed (&lt; 5)</span>
                          ) : (
                            b.workerCount
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ── L2: DPDP Rule 14 Export Manifest & Erasure Dry-Run ── */}
        {activeTab === 'L2' && (
          <div
            role="tabpanel"
            id="ws-panel-L2"
            aria-labelledby="ws-tab-L2"
            className="space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
              <FileText className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
              <span>DPDP Rule 14 Export Manifest &amp; Erasure Dry-Run</span>
            </div>
            <p className="text-xs text-[#475569]">
              Returns a scrubbed metadata-only JSON manifest and read-only legal-hold / statutory
              retention verdict. Automated deletion remains disabled.
            </p>
            {!authToken ? (
              <div className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 rounded-md">
                Sign in as the requester or Admin to inspect a DPDP request manifest.
              </div>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                  <div className="flex-1 space-y-1">
                    <label htmlFor="ws-l2-req-id" className="block text-xs font-medium text-[#334155]">
                      DPDP Request UUID
                    </label>
                    <input
                      id="ws-l2-req-id"
                      type="text"
                      value={dpdpReqId}
                      onChange={(e) => setDpdpReqId(e.target.value)}
                      placeholder="00000000-0000-4000-8000-000000000000"
                      className="w-full min-h-11 px-3 py-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded-md"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleLoadExportBundle}
                    className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    Export Manifest
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRunErasureDryRun}
                    className="min-h-11 px-4 py-2 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9] disabled:opacity-50"
                  >
                    Erasure Dry-Run
                  </button>
                </div>

                {exportBundle && (
                  <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-md p-3 text-xs space-y-1">
                    <div className="font-semibold text-[#0F172A]">
                      Export Manifest ({exportBundle.requestKind} · {exportBundle.status})
                    </div>
                    <div className="font-mono text-[11px] text-[#475569] break-all">
                      SHA-256: {exportBundle.manifestSha256}
                    </div>
                    <ul className="pt-1 space-y-0.5 text-[#334155]">
                      {exportBundle.collections.map((c) => (
                        <li key={c.table} className="font-mono tabular-nums">
                          {c.table}: {c.recordCount} records (scrubbed)
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {dryRunResult && (
                  <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-md p-3 text-xs text-[#1E3A8A] space-y-1">
                    <div>
                      Verdict: <strong className="font-mono">{dryRunResult.verdict}</strong>
                    </div>
                    <div>
                      Legal hold: <strong>{dryRunResult.legalHold ? 'Yes' : 'No'}</strong> ·
                      Retention until:{' '}
                      <span className="font-mono">
                        {dryRunResult.statutoryRetentionUntil ?? 'None'}
                      </span>{' '}
                      · Automated erasure: <strong>Disabled (dry-run only)</strong>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ── I2: Razorpay / RazorpayX Sandbox Connector ── */}
        {activeTab === 'I2' && (
          <div
            role="tabpanel"
            id="ws-panel-I2"
            aria-labelledby="ws-tab-I2"
            className="space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
              <Activity className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
              <span>Razorpay / RazorpayX Sandbox Connector (Read-Only Flags)</span>
            </div>
            <p className="text-xs text-[#475569]">
              ADMIN-only boolean configuration flags and sanitized webhook metadata hashes. Secret
              values and raw webhook payloads are never returned or stored.
            </p>
            {!authToken || !isAdmin ? (
              <div className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 rounded-md">
                Sign in as an ADMIN to inspect connector configuration flags and webhook metadata.
              </div>
            ) : (
              <>
                {sandboxRes.data && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                    {[
                      ['Razorpay Key ID', sandboxRes.data.razorpayKeyIdConfigured],
                      ['Razorpay Key Secret', sandboxRes.data.razorpayKeySecretConfigured],
                      ['Razorpay Webhook Secret', sandboxRes.data.razorpayWebhookSecretConfigured],
                      ['Payments Webhook Secret', sandboxRes.data.razorpayPaymentsWebhookSecretConfigured],
                      ['RazorpayX Key ID', sandboxRes.data.razorpayXKeyIdConfigured],
                      ['RazorpayX Key Secret', sandboxRes.data.razorpayXKeySecretConfigured],
                      ['RazorpayX Account', sandboxRes.data.razorpayXAccountConfigured],
                      ['WhatsApp Token', sandboxRes.data.whatsappTokenConfigured],
                      ['WhatsApp App Secret', sandboxRes.data.whatsappAppSecretConfigured],
                    ].map(([label, ok]) => (
                      <div
                        key={String(label)}
                        className="flex items-center justify-between px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md"
                      >
                        <span className="text-[#334155]">{label}</span>
                        <span
                          className={`font-mono font-medium ${
                            ok ? 'text-[#14532D]' : 'text-[#78350F]'
                          }`}
                        >
                          {ok ? 'SET' : 'UNSET'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-[#0F172A]">
                      Sanitized Webhook Events (Append-Only)
                    </h4>
                    <button
                      type="button"
                      onClick={() => webhooksRes.reload()}
                      className="min-h-11 px-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
                    >
                      Refresh
                    </button>
                  </div>
                  {webhooksRes.data && webhooksRes.data.items.length === 0 ? (
                    <div className="text-xs text-[#475569]">No sanitized webhook events recorded.</div>
                  ) : (
                    <div className="overflow-x-auto border border-[#E2E8F0] rounded-md">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                          <tr>
                            <th className="px-3 py-2 font-medium">Provider</th>
                            <th className="px-3 py-2 font-medium">Event Type</th>
                            <th className="px-3 py-2 font-medium">Sig Verified</th>
                            <th className="px-3 py-2 font-medium">HTTP</th>
                            <th className="px-3 py-2 font-medium">Payload SHA-256</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {webhooksRes.data?.items.map((ev) => (
                            <tr key={ev.id}>
                              <td className="px-3 py-2 font-mono">{ev.provider}</td>
                              <td className="px-3 py-2 font-mono text-[#0F172A]">{ev.eventType}</td>
                              <td className="px-3 py-2 font-mono">
                                {ev.signatureVerified ? 'YES' : 'NO'}
                              </td>
                              <td className="px-3 py-2 font-mono tabular-nums">{ev.httpStatus}</td>
                              <td className="px-3 py-2 font-mono text-[11px] text-[#475569]">
                                {ev.payloadSha256.slice(0, 16)}…
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
