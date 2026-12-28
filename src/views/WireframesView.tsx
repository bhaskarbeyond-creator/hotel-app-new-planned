import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { INR, formatINR } from '../domain/commercial';
import { evaluateZeroToleranceFraudGate } from '../domain/fraudGuard';
import { verifyVenueGeofence } from '../domain/geoLocation';
import {
  MAX_REASONABLE_EVENTS,
  evaluateAgencyComplianceTier,
  evaluateReferralCredit,
  quoteTierWithPromo,
  recommendBestTierForEvents,
  type SaasTierCode,
} from '../domain/promotions';
import {
  evaluateWorkerPassportTier,
  quoteProtectedEventReliability,
  transitionShiftFlexState,
  type ReliabilityTier,
  type ShiftFlexState,
} from '../domain/workerPassport';
import {
  evaluateCircumventionRisk,
  evaluateContactChannelPolicy,
  scanAndRedactMessage,
} from '../domain/commGuard';
import {
  E2E_SHORTAGE_STEPS,
  WIREFRAME_OPERATION_MAP,
  agencyAcceptBooking,
  assignCrewToBooking,
  buildTallyZohoCsv,
  cancelWireframeBooking,
  computeWireframeFinanceSummary,
  createInitialWireframeState,
  createWireframeBooking,
  getBookingHeadcountSummary,
  hotelApproveWireframeReport,
  hotelRejectWireframeReport,
  hotelRequestV2Correction,
  markCrewArrivedAndNoShows,
  markCsvExported,
  performWorkerShiftAction,
  queueOfflinePaperRecord,
  recordFinanceAdjustment,
  replaceNoShows,
  resolveOfflinePaperConflict,
  runShortageE2EUpToStep,
  submitSignedBookingReport,
  syncOfflinePaperQueue,
  updateBookingHeadcount,
  verifyAllActiveAttendance,
  type WireframeFlowId,
  type WireframeRole,
  type WireframeState,
  type WireframeUiState,
} from '../domain/wireframes';
import { MetricCell, NoticeCallout, SectionHeader } from '../components/ui';

const FLOW_TABS: Array<{ id: WireframeFlowId; label: string; role: WireframeRole }> = [
  { id: 'hotel', label: '1. Hotel Approval', role: 'HOTEL_MANAGER' },
  { id: 'operator', label: '2. Agency / Operator', role: 'OPERATOR_ADMIN' },
  { id: 'worker', label: '3. Worker Attendance', role: 'WORKER' },
  { id: 'offline', label: '4. Offline Paper Sync', role: 'OFFLINE_CLERK' },
  { id: 'finance', label: '5. Finance & GST CSV', role: 'HOTEL_FINANCE' },
];

const ROLE_OPTIONS: Array<{ id: WireframeRole; label: string; flow: WireframeFlowId }> = [
  { id: 'HOTEL_MANAGER', label: 'Hotel Manager', flow: 'hotel' },
  { id: 'OPERATOR_ADMIN', label: 'Agency / Operator', flow: 'operator' },
  { id: 'WORKER', label: 'Worker (Mobile)', flow: 'worker' },
  { id: 'OFFLINE_CLERK', label: 'Offline Gate Clerk', flow: 'offline' },
  { id: 'HOTEL_FINANCE', label: 'Hotel Finance', flow: 'finance' },
];

const UI_STATES: Array<{ id: WireframeUiState; label: string }> = [
  { id: 'ready', label: 'Ready' },
  { id: 'loading', label: 'Loading' },
  { id: 'empty', label: 'Empty' },
  { id: 'error', label: 'Error' },
  { id: 'offline', label: 'Offline' },
];

type WorkerLang = 'EN' | 'TE' | 'HI';

const SHORT_STEP_TITLES: Record<number, string> = {
  1: 'Request 20',
  2: 'Assign Crew',
  3: '18 Arrive',
  4: '2 Short',
  5: 'Replace 2',
  6: 'Verify',
  7: 'Submit',
  8: 'Approve',
  9: 'GST CSV',
  10: 'Audit Seal',
};

const WORKER_I18N: Record<
  WorkerLang,
  {
    codeLabel: string;
    appTitle: string;
    feeBadge: string;
    softwareFeeLine: string;
    checkIn: string;
    checkOut: string;
    available: string;
    offline: string;
    toggleOff: string;
    toggleOn: string;
    sos: string;
    quickTaps: readonly [string, string, string];
  }
> = {
  EN: {
    codeLabel: 'EN',
    appTitle: 'Worker Shift App',
    feeBadge: 'Shift Fee ₹0',
    softwareFeeLine: 'Shift Fee: ₹0',
    checkIn: 'Check-In',
    checkOut: 'Check-Out',
    available: 'AVAILABLE',
    offline: 'OFFLINE',
    toggleOff: 'Toggle OFF',
    toggleOn: 'Toggle ON',
    sos: 'SOS / Help',
    quickTaps: ['Reached Gate', 'Need Uniform', 'Running 10m Late'],
  },
  TE: {
    codeLabel: 'తె',
    appTitle: 'వర్కర్ షిఫ్ట్ యాప్',
    feeBadge: 'షిఫ్ట్ రుసుము ₹0',
    softwareFeeLine: 'షిఫ్ట్ రుసుము: ₹0',
    checkIn: 'చెక్-ఇన్',
    checkOut: 'చెక్-అవుట్',
    available: 'అందుబాటులో',
    offline: 'ఆఫ్‌లైన్',
    toggleOff: 'ఆఫ్ చేయండి',
    toggleOn: 'ఆన్ చేయండి',
    sos: 'SOS / సహాయం',
    quickTaps: ['గేట్ వద్దకు చేరాను', 'యూనిఫాం కావాలి', '10 ని. ఆలస్యం'],
  },
  HI: {
    codeLabel: 'हि',
    appTitle: 'वर्कर शिफ्ट ऐप',
    feeBadge: 'शिफ्ट शुल्क ₹0',
    softwareFeeLine: 'शिफ्ट शुल्क: ₹0',
    checkIn: 'चेक-इन',
    checkOut: 'चेक-आउट',
    available: 'उपलब्ध',
    offline: 'ऑफ़लाइन',
    toggleOff: 'बंद करें',
    toggleOn: 'चालू करें',
    sos: 'SOS / सहायता',
    quickTaps: ['गेट पर पहुँच गया', 'यूनिफॉर्म चाहिए', '10 मि. देरी'],
  },
};

export interface WireframesViewProps {
  viewMode?: 'product' | 'engineering';
}

export function WireframesView({ viewMode = 'product' }: WireframesViewProps = {}) {
  const isEngineering = viewMode === 'engineering';
  const [workerLang, setWorkerLang] = useState<WorkerLang>('EN');
  const wText = WORKER_I18N[workerLang];
  const [state, setState] = useState<WireframeState>(() => createInitialWireframeState());
  const [activeFlow, setActiveFlow] = useState<WireframeFlowId>('hotel');
  const [role, setRole] = useState<WireframeRole>('HOTEL_MANAGER');
  const [uiState, setUiState] = useState<WireframeUiState>('ready');
  const [feedback, setFeedback] = useState<{ msg: string; opId: string; tone: 'green' | 'amber' | 'red' } | null>(null);

  // Hotel form inputs
  const [newTitle, setNewTitle] = useState('Monsoon Gala Reception (Demo)');
  const [newVenue, setNewVenue] = useState('Sample Hall B (Synthetic)');
  const [newDate] = useState('2026-12-30');
  const [newHeadcount, setNewHeadcount] = useState(20);
  const [headcountDraft, setHeadcountDraft] = useState(20);
  const [v2Note, setV2Note] = useState('Adjusted captain overtime note (+30m verified) — pending v2 sign-off');

  // Worker form inputs
  const [selectedCrewId, setSelectedCrewId] = useState<string>('');
  const [disputeReason, setDisputeReason] = useState('30-min overtime not reflected on initial clock-out');

  // Offline form inputs
  const [paperRef, setPaperRef] = useState('PPR-204-02');
  const [paperCount, setPaperCount] = useState(20);
  const [paperNote, setPaperNote] = useState('Signed gate register page #2 (synthetic)');

  // Finance form inputs
  const [adjType, setAdjType] = useState<'PAYMENT_RECEIPT' | 'CREDIT_NOTE' | 'DEBIT_NOTE'>('PAYMENT_RECEIPT');
  const [adjRupees, setAdjRupees] = useState(15000);
  const [adjNote, setAdjNote] = useState('Simulated partial NEFT receipt (invoiced vs collected GST)');
  const [isInterStateGst, setIsInterStateGst] = useState(false);
  const [refPaid, setRefPaid] = useState(true);
  const [refDays, setRefDays] = useState(95);

  // Integrated domain-engine controls (V14.5)
  const [quoteTier, setQuoteTier] = useState<SaasTierCode>('STARTER_15');
  const [quotePromo, setQuotePromo] = useState<string>('FOUNDER10');
  const [quoteEventsPerMonth, setQuoteEventsPerMonth] = useState<number>(20);
  const [quoteEventsError, setQuoteEventsError] = useState<string | null>(null);
  const [agencyClraActive, setAgencyClraActive] = useState(true);
  const [agencyEcrUploaded, setAgencyEcrUploaded] = useState(true);
  const [agencyNoShows, setAgencyNoShows] = useState(0);
  const [gpsDistanceMode, setGpsDistanceMode] = useState<'INSIDE' | 'OUTSIDE' | 'WEAK' | 'QR_TOKEN'>('INSIDE');
  const [serverQrTokenVerified, setServerQrTokenVerified] = useState(false);
  const [dpdpConsentChecked, setDpdpConsentChecked] = useState(false);

  // V14.16 Worker Shift Passport, Merit Tiers & Dynamic Shift-Flex preview state
  const [passportShifts, setPassportShifts] = useState(12);
  const [flexState, setFlexState] = useState<ShiftFlexState>('AVAILABLE');
  const [reliabilityTier, setReliabilityTier] = useState<ReliabilityTier>('PROTECTED');

  // V14.18 / V14.19 In-App Protected Chat (commGuard.ts DLP preview state)
  const [chatDraft, setChatDraft] = useState('Reached gate — call 98765 43210 or pay raj@ybl directly');
  const [chatLeakCount, setChatLeakCount] = useState(1);
  const [sosTriggered, setSosTriggered] = useState(false);
  const chatScan = useMemo(() => scanAndRedactMessage(chatDraft), [chatDraft]);
  const chatRisk = useMemo(() => evaluateCircumventionRisk({ leakAttemptCount: chatLeakCount }), [chatLeakCount]);
  const chatPolicy = useMemo(
    () =>
      evaluateContactChannelPolicy({
        nowMs: 1_766_896_200_000,
        shiftStartMs: 1_766_896_200_000 + 60 * 60_000,
        shiftEndMs: 1_766_896_200_000 + 7 * 60 * 60_000,
      }),
    []
  );

  const passportEval = useMemo(
    () =>
      evaluateWorkerPassportTier({
        workerId: 'SYNTH-W-01',
        role: 'STEWARD',
        kycVerified: true,
        dpdpConsentRecorded: true,
        verifiedCompletedShifts: passportShifts,
        ghostOrKycFlagsCount: 0,
        onTimePct: passportShifts >= 25 ? 99 : passportShifts >= 10 ? 96 : 92,
        noShowsLast10: 0,
        noShowsLast20: 0,
        disputeRatePct: passportShifts >= 25 ? 0.8 : 1.5,
        supervisorRatings:
          passportShifts >= 25
            ? [
                { score: 5, verifiedCompletedShift: true, reviewerRole: 'SUPERVISOR' },
                { score: 5, verifiedCompletedShift: true, reviewerRole: 'HOTEL_MANAGER' },
                { score: 5, verifiedCompletedShift: true, reviewerRole: 'SUPERVISOR' },
                { score: 5, verifiedCompletedShift: true, reviewerRole: 'SUPERVISOR' },
                { score: 4.8, verifiedCompletedShift: true, reviewerRole: 'HOTEL_MANAGER' },
              ]
            : passportShifts >= 10
              ? [
                  { score: 4.6, verifiedCompletedShift: true, reviewerRole: 'SUPERVISOR' },
                  { score: 4.5, verifiedCompletedShift: true, reviewerRole: 'HOTEL_MANAGER' },
                ]
              : [{ score: 4.2, verifiedCompletedShift: true, reviewerRole: 'SUPERVISOR' }],
      }),
    [passportShifts]
  );

  const standbyQuote = useMemo(
    () =>
      quoteProtectedEventReliability({
        tier: reliabilityTier,
        primaryWorkers: 20,
        standbyWorkers: reliabilityTier === 'PROTECTED' ? 4 : undefined,
        standbyHours: 4,
      }),
    [reliabilityTier]
  );

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeBooking = useMemo(
    () => state.bookings.find((b) => b.id === state.activeBookingId) ?? state.bookings[0],
    [state.bookings, state.activeBookingId]
  );

  const headcount = useMemo(
    () => getBookingHeadcountSummary(state, activeBooking?.id ?? ''),
    [state, activeBooking]
  );

  const finance = useMemo(() => computeWireframeFinanceSummary(state), [state]);
  const csvPreview = useMemo(() => buildTallyZohoCsv(state), [state]);

  const saasQuote = useMemo(
    () =>
      quoteTierWithPromo({
        tier: quoteTier,
        promoCodes: quotePromo === 'NONE' ? [] : [quotePromo],
        existingFounderCohortCount: 3,
        nowMs: Date.UTC(2026, 11, 26),
      }),
    [quoteTier, quotePromo]
  );

  const tierRecommendation = useMemo(() => {
    if (!Number.isSafeInteger(quoteEventsPerMonth) || quoteEventsPerMonth < 0 || quoteEventsPerMonth > MAX_REASONABLE_EVENTS) {
      return null;
    }
    try {
      return recommendBestTierForEvents(quoteEventsPerMonth);
    } catch {
      return null;
    }
  }, [quoteEventsPerMonth]);

  const agencyTier = useMemo(
    () =>
      evaluateAgencyComplianceTier({
        activeClraLicense: agencyClraActive,
        timelyMonthlyEcr: agencyEcrUploaded,
        noShowCountLast10Events: agencyNoShows,
        disputeRatePct: 0.5,
      }),
    [agencyClraActive, agencyEcrUploaded, agencyNoShows]
  );

  const geofenceCheck = useMemo(() => {
    const venueGate = { lat: 17.7105, lng: 83.3186 }; // Synthetic Vizag Beach Rd gate
    const nowMs = Date.UTC(2026, 11, 26, 12, 0, 0);
    if (gpsDistanceMode === 'QR_TOKEN') {
      return verifyVenueGeofence({
        venueGate,
        reading: { lat: 0, lng: 0, accuracyMeters: 0, timestampMs: nowMs, source: 'QR_GATE_FALLBACK' },
        nowMs,
        serverVerifiedQrGateToken: serverQrTokenVerified,
      });
    }
    if (gpsDistanceMode === 'WEAK') {
      return verifyVenueGeofence({
        venueGate,
        reading: { lat: 17.7106, lng: 83.3187, accuracyMeters: 120, timestampMs: nowMs, source: 'GPS' },
        nowMs,
      });
    }
    if (gpsDistanceMode === 'OUTSIDE') {
      return verifyVenueGeofence({
        venueGate,
        reading: { lat: 17.7219, lng: 83.3372, accuracyMeters: 12, timestampMs: nowMs, source: 'GPS' },
        nowMs,
      });
    }
    return verifyVenueGeofence({
      venueGate,
      reading: { lat: 17.7108, lng: 83.3188, accuracyMeters: 14, timestampMs: nowMs, source: 'GPS' },
      nowMs,
    });
  }, [gpsDistanceMode, serverQrTokenVerified]);

  const liveFraudGate = useMemo(() => {
    const nowMs = Date.UTC(2026, 11, 26, 12, 0, 0);
    const verifiedCount = Math.max(0, headcount.verifiedCount);
    return evaluateZeroToleranceFraudGate({
      threeWay: {
        bookingId: activeBooking?.id ?? 'EVT-204',
        beoAuthorizedHeadcount: headcount.requested,
        writtenAddendumApproved: false,
        securityGatePassCount: verifiedCount || headcount.arrivedCount,
        spotCheckCount: verifiedCount || headcount.arrivedCount,
        billedHeadcount: verifiedCount || headcount.arrivedCount,
      },
      assignments:
        verifiedCount > 0 || headcount.arrivedCount > 0
          ? [
              {
                workerId: 'CRW-01',
                kycMaskedHash: 'a'.repeat(64),
                propertyId: 'PROP-VIZAG-01',
                bookingId: activeBooking?.id ?? 'EVT-204',
                shiftStartMs: nowMs - 8 * 3_600_000,
                shiftEndMs: nowMs,
                verifiedRole: 'STEWARD',
                billedRole: 'STEWARD',
                clockInDistanceMeters: geofenceCheck.distanceMeters ?? undefined,
                scheduledMinutes: 480,
                billedMinutes: 480,
                actualWorkedMinutes: 480,
                floorExtensionApproved: false,
                surgeMultiplierApplied: 1,
                surgeApproved: false,
                dpdpConsentRecorded: dpdpConsentChecked,
              },
            ]
          : [],
      collusion: { managerId: 'mgr_demo_hotel', totalBookingsReviewed: 10, topAgencyBookingsCount: 5, reviewDurationSeconds: 180 },
      settlement: {
        channel: 'UPI',
        agencyLicenseValidUntilMs: agencyClraActive ? nowMs + 90 * 86_400_000 : nowMs - 86_400_000,
        evaluationTimeMs: nowMs,
        monthlyEcrUploaded: agencyEcrUploaded,
        offeredDailyWagePaise: 90000,
        stateMinDailyWagePaise: 70000,
        invoiceAgeDays: 12,
        invoicePaid: false,
      },
    });
  }, [activeBooking, headcount, geofenceCheck, dpdpConsentChecked, agencyClraActive, agencyEcrUploaded]);

  const referralCheck = useMemo(
    () =>
      evaluateReferralCredit({
        referredHotelPaidAnnualInvoice: refPaid,
        referredHotelActiveDays: refDays,
        creditAlreadyIssued: false,
        referrerActive: true,
      }),
    [refPaid, refDays]
  );

  const activeCrewRows = useMemo(
    () => state.crew.filter((c) => c.bookingId === activeBooking?.id),
    [state.crew, activeBooking]
  );

  const selectedWorker = useMemo(
    () => activeCrewRows.find((c) => c.id === selectedCrewId) ?? activeCrewRows[0],
    [activeCrewRows, selectedCrewId]
  );

  const applyResult = (res: { ok: boolean; state: WireframeState; operationId: string; message: string }) => {
    setState(res.state);
    setFeedback({
      msg: res.message,
      opId: res.operationId,
      tone: res.ok ? 'green' : res.operationId === 'uploadPaperBackupReport' ? 'amber' : 'red',
    });
  };

  const handleSelectFlow = (flow: WireframeFlowId) => {
    setActiveFlow(flow);
    const meta = FLOW_TABS.find((t) => t.id === flow);
    if (meta) setRole(meta.role);
  };

  const handleRoleChange = (nextRole: WireframeRole) => {
    setRole(nextRole);
    const meta = ROLE_OPTIONS.find((r) => r.id === nextRole);
    if (meta) setActiveFlow(meta.flow);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % FLOW_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + FLOW_TABS.length) % FLOW_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = FLOW_TABS.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      handleSelectFlow(FLOW_TABS[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  const runE2EStep = (step: number) => {
    const next = runShortageE2EUpToStep(step);
    const meta = E2E_SHORTAGE_STEPS[step - 1];
    setState(next);
    setUiState(step === 9 ? 'ready' : 'ready');
    if (meta) {
      handleSelectFlow(meta.flow);
      setFeedback({ msg: `E2E Step ${meta.step}/10: ${meta.description}`, opId: meta.operationId, tone: 'green' });
    }
  };

  const handleReset = () => {
    setState(createInitialWireframeState());
    setSelectedCrewId('');
    setUiState('ready');
    setFeedback({ msg: 'Reset wireframe demo to clean synthetic initial state.', opId: 'createBooking', tone: 'amber' });
  };

  const handleDownloadCsv = () => {
    const blob = new Blob([csvPreview], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `AtithiOps-${activeBooking?.id ?? 'EVT'}-Tally-Zoho-Synthetic.csv`;
    a.click();
    URL.revokeObjectURL(url);
    const next = markCsvExported(state);
    setState(next);
    setFeedback({
      msg: 'Downloaded RFC-4180 formula-neutralized Tally/Zoho CSV (synthetic data only).',
      opId: 'exportReport',
      tone: 'green',
    });
  };

  const mappedOps = WIREFRAME_OPERATION_MAP[activeFlow];

  return (
    <div className="space-y-6">
      {/* Page Title & Synthetic Guardrail Banner */}
      <SectionHeader
        title="Pre-Production Interactive Wireframes (5 Core Flows)"
        description="Shared synthetic state machine across Hotel, Agency, Worker, Offline Paper Sync, and Finance. Zero real PII, zero live payments, ₹0 worker software fee."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => runE2EStep(10)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-[var(--ao-petrol)] rounded-md hover:bg-[var(--ao-petrol-dark)] transition-colors whitespace-nowrap min-h-11"
            >
              <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Run 20-Worker Shortage E2E Demo</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3 min-h-11 py-2 text-xs sm:text-sm font-medium text-[var(--ao-ink-soft)] bg-[var(--ao-surface)] border border-[var(--ao-border-strong)] rounded-md hover:bg-[var(--ao-tonal-soft)] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>
        }
      />

      {/* Role Switcher + UI State Preview Controls */}
      <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[var(--ao-muted)] uppercase tracking-wider mr-1">Role:</span>
          {ROLE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleRoleChange(opt.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                role === opt.id
                  ? 'bg-[var(--ao-ink)] text-white border-[var(--ao-ink)]'
                  : 'bg-[var(--ao-tonal-soft)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-surface)]'
              } min-h-11`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[var(--ao-muted)] uppercase tracking-wider mr-1">UI State:</span>
          {UI_STATES.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setUiState(st.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                uiState === st.id
                  ? st.id === 'error'
                    ? 'bg-[var(--ao-danger-fg)] text-white border-[var(--ao-danger-fg)]'
                    : st.id === 'offline'
                    ? 'bg-[var(--ao-warn-fg)] text-white border-[var(--ao-warn-fg)]'
                    : 'bg-[var(--ao-petrol)] text-white border-[var(--ao-petrol)]'
                  : 'bg-[var(--ao-surface)] text-[var(--ao-muted)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-tonal-soft)]'
              } min-h-11`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* 10-Step E2E Shortage Stepper */}
      <section className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-4 space-y-3" aria-label="20-Worker Shortage E2E Stepper">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
              20-Worker Shortage E2E Stepper ({state.e2eStep}/10 complete)
            </h3>
            <p className="text-xs text-[var(--ao-muted)]">
              Click any milestone to jump directly to that verified state across the 5 portals.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={state.e2eStep <= 1}
              onClick={() => runE2EStep(Math.max(1, state.e2eStep - 1))}
              className="px-2.5 py-1 text-xs font-medium border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)] hover:bg-[var(--ao-tonal-soft)] disabled:opacity-40 min-h-11"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={state.e2eStep >= 10}
              onClick={() => runE2EStep(Math.min(10, state.e2eStep + 1))}
              className="px-2.5 py-1 text-xs font-medium border border-[var(--ao-ink)] rounded bg-[var(--ao-ink)] text-white hover:bg-[var(--ao-petrol-dark)] disabled:opacity-40 min-h-11"
            >
              Next Step
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-2">
          {E2E_SHORTAGE_STEPS.map((st) => {
            const done = st.step <= state.e2eStep;
            const current = st.step === state.e2eStep;
            const shortTitle = SHORT_STEP_TITLES[st.step] ?? st.label;
            return (
              <button
                key={st.step}
                type="button"
                title={st.description}
                onClick={() => runE2EStep(st.step)}
                className={`text-left p-2 rounded border text-xs transition-colors overflow-hidden min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ao-focus-ring)] ${
                  current
                    ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol)] text-[var(--ao-petrol)] font-semibold'
                    : done
                    ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
                    : 'bg-[var(--ao-tonal-soft)] border-[var(--ao-border)] text-[var(--ao-muted)] hover:border-[var(--ao-border-control)]'
                } min-h-11`}
              >
                <div className="font-mono text-[11px] opacity-80 truncate">
                  {isEngineering ? `#${st.step} · ${st.operationId}` : `Step ${st.step}`}
                </div>
                <div className="mt-0.5 font-medium truncate">
                  {isEngineering ? st.label : shortTitle}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Shared Live Headcount & Finance Summary Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <MetricCell
          label="Active Booking"
          value={activeBooking?.id ?? 'NONE'}
          subtext={activeBooking?.status.replace(/_/g, ' ') ?? 'No booking'}
        />
        <MetricCell
          label="Active Crew / Req"
          value={`${headcount.activeAssigned}/${headcount.requested}`}
          subtext={headcount.shortageCount > 0 ? `${headcount.shortageCount} shortage alert` : `${headcount.replacedCount} replaced`}
          tone={headcount.shortageCount > 0 ? 'warning' : 'positive'}
        />
        <MetricCell
          label="Billable Reports"
          value={String(finance.billableReportCount)}
          subtext="v1 preserved while v2 pending"
        />
        <MetricCell
          label="Invoiced / Collected GST"
          value={`${formatINR(finance.gstInvoicedPaise, 0)} / ${formatINR(finance.gstCollectedPaise, 0)}`}
          subtext="18% GST tracked separately"
          tone={finance.gstPendingCollectionPaise > 0 ? 'warning' : 'default'}
        />
        <MetricCell
          label="Worker Software Fee"
          value="₹0"
          subtext={isEngineering ? 'Protected by workerSoftwareFeePaise()' : 'Free for workers — always ₹0'}
          tone="positive"
        />
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.tone === 'red' ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-lg border text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            feedback.tone === 'green'
              ? 'bg-[var(--ao-success-bg)] border-[var(--ao-success-border)] text-[var(--ao-success-fg)]'
              : feedback.tone === 'amber'
              ? 'bg-[var(--ao-warn-bg)] border-[var(--ao-warn-border)] text-[var(--ao-warn-fg)]'
              : 'bg-[var(--ao-danger-bg)] border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)]'
          }`}
        >
          <span>
            {isEngineering && <strong className="font-mono text-xs mr-2">[{feedback.opId}]</strong>}
            {feedback.msg}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs underline whitespace-nowrap self-start sm:self-center min-h-11">
            Dismiss
          </button>
        </div>
      )}

      {/* Offline Banner when uiState === 'offline' */}
      {uiState === 'offline' && (
        <NoticeCallout tone="amber" title="Offline Mode Active">
          <WifiOff className="inline h-4 w-4 mr-1 -mt-0.5" aria-hidden="true" />
          Live API writes are paused. Use Flow 4 (Offline Paper Sync) to queue gate-register paper references locally,
          then switch UI State back to <strong>Ready</strong> to simulate reconnect sync.
        </NoticeCallout>
      )}

      {/* Keyboard-Accessible Flow Tabs */}
      <div
        role="tablist"
        aria-label="Wireframe user flows"
        className="flex items-center gap-6 overflow-x-auto border-b border-[var(--ao-border)]"
      >
        {FLOW_TABS.map((tab, idx) => {
          const isActive = tab.id === activeFlow;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={`wf-tab-${tab.id}`}
              role="tab"
              type="button"
              tabIndex={isActive ? 0 : -1}
              aria-selected={isActive}
              aria-controls={`wf-panel-${tab.id}`}
              onClick={() => handleSelectFlow(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`relative pb-3 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ao-focus-ring)] focus-visible:ring-offset-2 ${
                isActive
                  ? 'text-[var(--ao-ink)] border-b-2 border-[var(--ao-petrol)] -mb-[1px]'
                  : 'text-[var(--ao-muted)] hover:text-[var(--ao-ink)]'
              } min-h-11`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Main Panel */}
      <div
        id={`wf-panel-${activeFlow}`}
        role="tabpanel"
        aria-labelledby={`wf-tab-${activeFlow}`}
        className="space-y-6"
      >
        {uiState === 'loading' && (
          <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-10 text-center space-y-3" aria-busy="true">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--ao-petrol)] mx-auto" aria-hidden="true" />
            <div className="text-sm font-medium text-[var(--ao-ink)]">Loading wireframe records from API contract…</div>
            <div className="text-xs text-[var(--ao-muted)]">Simulated loading skeleton preview (switch UI State to Ready to resume).</div>
          </div>
        )}

        {uiState === 'empty' && (
          <div className="bg-[var(--ao-surface)] border border-dashed border-[var(--ao-border-strong)] rounded-lg p-10 text-center space-y-3">
            <div className="text-sm font-semibold text-[var(--ao-ink)]">No synthetic records in this view</div>
            <p className="text-xs text-[var(--ao-muted)] max-w-md mx-auto">
              Empty-state preview for onboarding flows. Switch UI State to Ready or launch the 20-Worker Shortage E2E Demo to populate records.
            </p>
            <button
              type="button"
              onClick={() => setUiState('ready')}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[var(--ao-ink)] rounded-md hover:bg-[var(--ao-petrol-dark)] min-h-11"
            >
              Return to Ready State
            </button>
          </div>
        )}

        {uiState === 'error' && (
          <div role="alert" className="bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-lg p-6 space-y-3">
            <div className="flex items-center gap-2 text-[var(--ao-danger-fg)] font-semibold text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Simulated API Error (503 ServiceUnavailable503)</span>
            </div>
            <p className="text-xs text-[var(--ao-danger-fg)]">
              Error-state wireframe preview: fail-closed UI retains the last verified state, never fabricates a billable
              approval, and lets the user retry safely using the same idempotency key.
            </p>
            <button
              type="button"
              onClick={() => setUiState('ready')}
              className="px-3 py-1.5 text-xs font-medium text-white bg-[var(--ao-danger-fg)] rounded hover:opacity-90 min-h-11"
            >
              Retry Request
            </button>
          </div>
        )}

        {/* READY or OFFLINE render the real interactive wireframe flows */}
        {(uiState === 'ready' || uiState === 'offline') && (
          <>
            {/* FLOW 1: HOTEL APPROVAL */}
            {activeFlow === 'hotel' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 space-y-5">
                  {headcount.shortageCount > 0 && (
                    <NoticeCallout tone="amber" title={`Shortage Alert (${headcount.shortageCount} unfilled)`}>
                      {headcount.activeAssigned}/{headcount.requested} active seats filled on{' '}
                      <span className="font-mono">{activeBooking?.id}</span>. Dispatch replacement crew in Flow 2.
                      {isEngineering && <span className="ml-2 font-mono text-xs">[getBookingById]</span>}
                    </NoticeCallout>
                  )}

                  <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Active Bookings &amp; Headcount Control</h3>
                      <select
                        aria-label="Select booking"
                        value={activeBooking?.id ?? ''}
                        onChange={(e) => setState((s) => ({ ...s, activeBookingId: e.target.value }))}
                        className="text-xs border border-[var(--ao-border-strong)] rounded px-2.5 py-1.5 bg-[var(--ao-surface)]"
                      >
                        {state.bookings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.id} — {b.eventTitle} ({b.requestedHeadcount})
                          </option>
                        ))}
                      </select>
                    </div>

                    {activeBooking && (
                      <div className="flex flex-wrap items-center gap-3 text-xs bg-[var(--ao-tonal-soft)] p-3 rounded border border-[var(--ao-border)]">
                        <div>
                          <div className="font-semibold text-[var(--ao-ink)]">{activeBooking.eventTitle}</div>
                          <div className="text-[var(--ao-muted)]">{activeBooking.venueName} · {activeBooking.eventDate} · {activeBooking.status}</div>
                        </div>
                        <div className="ml-auto flex items-center gap-2">
                          <label htmlFor="wf-hc-adjust" className="text-[var(--ao-muted)]">Headcount:</label>
                          <input
                            id="wf-hc-adjust"
                            type="number"
                            min={1}
                            max={200}
                            value={headcountDraft}
                            onChange={(e) => setHeadcountDraft(Number(e.target.value))}
                            className="w-16 border border-[var(--ao-border-strong)] rounded px-2 py-1 font-mono bg-[var(--ao-surface)]"
                          />
                          <button
                            type="button"
                            onClick={() => applyResult(updateBookingHeadcount(state, activeBooking.id, headcountDraft))}
                            className="px-2.5 py-1 font-medium text-white bg-[var(--ao-ink)] rounded hover:bg-[var(--ao-petrol-dark)] min-h-11"
                          >
                            Set
                          </button>
                          <button
                            type="button"
                            onClick={() => applyResult(cancelWireframeBooking(state, activeBooking.id))}
                            className="px-2.5 py-1 font-medium text-[var(--ao-danger-fg)] border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] rounded hover:bg-[var(--ao-danger-bg)] min-h-11"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        applyResult(
                          createWireframeBooking(state, {
                            eventTitle: newTitle,
                            venueName: newVenue,
                            eventDate: newDate,
                            requestedHeadcount: newHeadcount,
                          })
                        );
                      }}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-[var(--ao-border)]"
                    >
                      <input
                        aria-label="New booking title"
                        value={newTitle}
                        onChange={(e) => setNewTitle(e.target.value)}
                        placeholder="Event title (synthetic)"
                        className="sm:col-span-5 text-xs border border-[var(--ao-border-strong)] rounded px-2.5 py-2"
                      />
                      <input
                        aria-label="Venue name"
                        value={newVenue}
                        onChange={(e) => setNewVenue(e.target.value)}
                        placeholder="Venue"
                        className="sm:col-span-3 text-xs border border-[var(--ao-border-strong)] rounded px-2.5 py-2"
                      />
                      <input
                        aria-label="Requested headcount"
                        type="number"
                        min={1}
                        max={200}
                        value={newHeadcount}
                        onChange={(e) => setNewHeadcount(Number(e.target.value))}
                        className="sm:col-span-2 text-xs font-mono border border-[var(--ao-border-strong)] rounded px-2.5 py-2"
                      />
                      <button
                        type="submit"
                        disabled={uiState === 'offline'}
                        className="sm:col-span-2 text-xs font-medium text-white bg-[var(--ao-petrol)] rounded px-3 min-h-11 py-2 hover:bg-[var(--ao-petrol-dark)] disabled:opacity-40 whitespace-nowrap"
                      >
                        Create
                      </button>
                    </form>
                  </div>

                  {/* Live Fraud Gate & Tiered SaaS Quote (V14.5 Integrated Engines) */}
                  <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Live Pre-Settlement Fraud Gate</h3>
                      <span
                        className={`px-2.5 py-1 rounded text-xs font-mono font-semibold ${
                          liveFraudGate.passed
                            ? 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)]'
                            : liveFraudGate.noBlock
                            ? 'bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)]'
                            : 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)]'
                        }`}
                      >
                        {liveFraudGate.passed ? 'PASS (READY)' : liveFraudGate.noBlock ? 'HOLD_REVIEW' : 'BLOCKED'}
                      </span>
                    </div>
                    {liveFraudGate.findings.length === 0 ? (
                      <p className="text-xs text-[var(--ao-success-fg)]">All F-01..F-07 &amp; C-01 controls passed with zero findings.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs">
                        {liveFraudGate.findings.slice(0, 4).map((f, idx) => (
                          <li key={`${f.code}-${idx}`} className="flex items-start gap-2 text-[var(--ao-ink-soft)]">
                            <span className="font-mono font-semibold text-[var(--ao-danger-fg)] shrink-0">{f.code}</span>
                            <span>{f.message}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="pt-3 border-t border-[var(--ao-border)] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-[var(--ao-ink)] uppercase">Tiered Annual Quote (ex-GST)</h4>
                        <span className="text-xs font-mono text-[var(--ao-muted)]">Floor: ₹54,000/yr</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          aria-label="SaaS tier plan"
                          value={quoteTier}
                          onChange={(e) => setQuoteTier(e.target.value as SaasTierCode)}
                          className="min-h-11 text-xs border border-[var(--ao-border-strong)] rounded px-2.5 bg-[var(--ao-surface)]"
                        >
                          <option value="STARTER_15">STARTER_15 (≤15 events/mo · ₹59,990/yr)</option>
                          <option value="GROWTH_40">GROWTH_40 (≤40 events/mo · ₹86,070/yr)</option>
                          <option value="ENTERPRISE">ENTERPRISE (≤100 events/mo · ₹97,920/yr)</option>
                        </select>
                        <select
                          aria-label="Promo code"
                          value={quotePromo}
                          onChange={(e) => setQuotePromo(e.target.value)}
                          className="min-h-11 text-xs border border-[var(--ao-border-strong)] rounded px-2.5 bg-[var(--ao-surface)]"
                        >
                          <option value="NONE">No promo code</option>
                          <option value="FOUNDER10">FOUNDER10 (waives ₹9,999 setup only)</option>
                          <option value="SHADOW14">SHADOW14 (14-day shadow pilot)</option>
                        </select>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor="wf-events-mo" className="text-[var(--ao-muted)]">Est. banquets/mo:</label>
                          <input
                            id="wf-events-mo"
                            type="number"
                            min={0}
                            max={MAX_REASONABLE_EVENTS}
                            step={1}
                            value={quoteEventsPerMonth}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_REASONABLE_EVENTS) {
                                setQuoteEventsError(`Enter a whole number between 0 and ${MAX_REASONABLE_EVENTS.toLocaleString('en-IN')}.`);
                                return;
                              }
                              setQuoteEventsError(null);
                              setQuoteEventsPerMonth(raw);
                            }}
                            className="w-24 min-h-11 border border-[var(--ao-border-strong)] rounded px-2 font-mono"
                          />
                          {tierRecommendation && !quoteEventsError && (
                            <span className="text-[var(--ao-success-fg)] font-medium">
                              Best value: <strong>{tierRecommendation.recommendedTier}</strong>
                              {tierRecommendation.savingsVsStarterPaise > 0
                                ? ` (saves ${formatINR(tierRecommendation.savingsVsStarterPaise, 0)}/yr vs Starter)`
                                : ''}
                            </span>
                          )}
                        </div>
                        {quoteEventsError && (
                          <div role="alert" className="text-xs font-medium text-[var(--ao-danger-fg)]">
                            {quoteEventsError}
                          </div>
                        )}
                      </div>
                      <div className="text-xs font-mono bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded p-3 flex flex-wrap justify-between gap-2">
                        <span>ARR: {formatINR(saasQuote.effectiveAnnualArrExGstPaise, 0)}</span>
                        <span>Setup: {formatINR(saasQuote.effectiveSetupFeeExGstPaise, 0)}</span>
                        <span className="font-semibold text-[var(--ao-ink)]">Total incl. 18% GST: {formatINR(saasQuote.totalFirstYearInclGstPaise, 2)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Report Approvals & v2 Correction */}
                  <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg overflow-hidden">
                    <div className="px-5 py-3 border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Reports &amp; Versioned Sign-Off</h3>
                      <span className="font-mono text-xs text-[var(--ao-muted)]">Billable: {finance.billableReportCount}</span>
                    </div>
                    <div className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          aria-label="v2 correction note"
                          value={v2Note}
                          onChange={(e) => setV2Note(e.target.value)}
                          className="flex-1 text-xs border border-[var(--ao-border-strong)] rounded px-2.5 py-1.5"
                          placeholder="Correction reason for v2"
                        />
                      </div>
                      {state.reports.length === 0 ? (
                        <p className="text-xs text-[var(--ao-muted)] py-4 text-center">
                          No reports submitted yet. Assign crew &amp; submit a report in Flow 2, or click E2E Step #7.
                        </p>
                      ) : (
                        <div className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded">
                          {state.reports.map((r) => (
                            <div key={r.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                              <div>
                                <div className="font-mono font-semibold text-[var(--ao-ink)]">
                                  {r.id} · v{r.version} · <span className={r.status === 'ACCEPTED' ? 'text-[var(--ao-success-fg)]' : r.status === 'SUPERSEDED' ? 'text-[var(--ao-muted)]' : 'text-[var(--ao-warn-fg)]'}>{r.status}</span>
                                </div>
                                <div className="text-[var(--ao-muted)] mt-0.5">
                                  Verified {r.headcountVerified}/{r.headcountRequested} · {r.overtimeMinutesTotal}m OT · {r.note}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {r.status === 'SUBMITTED' && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={uiState === 'offline'}
                                      onClick={() => applyResult(hotelApproveWireframeReport(state, r.id))}
                                      className="px-2.5 py-1 font-medium text-white bg-[var(--ao-success-fg)] rounded hover:bg-[var(--ao-petrol-dark)] disabled:opacity-40 min-h-11"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      disabled={uiState === 'offline'}
                                      onClick={() => applyResult(hotelRejectWireframeReport(state, r.id))}
                                      className="px-2.5 py-1 font-medium text-[var(--ao-danger-fg)] border border-[var(--ao-danger-border)] bg-[var(--ao-surface)] rounded hover:bg-[var(--ao-danger-bg)] disabled:opacity-40 min-h-11"
                                    >
                                      Reject
                                    </button>
                                  </>
                                )}
                                {r.status === 'ACCEPTED' && (
                                  <button
                                    type="button"
                                    disabled={uiState === 'offline'}
                                    onClick={() => applyResult(hotelRequestV2Correction(state, r.id, v2Note))}
                                    className="px-2.5 py-1 font-medium text-[var(--ao-petrol)] border border-[var(--ao-petrol-border)] bg-[var(--ao-petrol-tint)] rounded hover:bg-[var(--ao-petrol-tint)] disabled:opacity-40 min-h-11"
                                  >
                                    Request v2 Correction
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Audit History Panel */}
                <div className="lg:col-span-5 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg overflow-hidden">
                  <div className="px-5 py-3 border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Audit History ({state.auditLog.length})</h3>
                    <ShieldCheck className="h-4 w-4 text-[var(--ao-success-fg)]" aria-hidden="true" />
                  </div>
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-[var(--ao-border)]">
                    {state.auditLog.map((entry) => (
                      <div key={entry.id} className="px-4 py-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--ao-ink)]">{entry.action}</span>
                          {isEngineering && <span className="font-mono text-xs text-[var(--ao-petrol)]">{entry.operationId}</span>}
                        </div>
                        <div className="text-[var(--ao-muted)] mt-0.5">{entry.detail}</div>
                        <div className="text-xs font-mono text-[var(--ao-muted)] mt-0.5">
                          {entry.timestampIso} · {entry.actor} ({entry.role})
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* FLOW 2: AGENCY / OPERATOR */}
            {activeFlow === 'operator' && (
              <div className="space-y-5">
                <div className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                        Dispatch Workbench — {activeBooking?.id} ({headcount.activeAssigned}/{headcount.requested} active)
                      </h3>
                      <p className="text-xs text-[var(--ao-muted)] mt-0.5">
                        {headcount.noShowCount} no-show · {headcount.replacedCount} replaced · {headcount.verifiedCount} verified · ₹0 worker software fee
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={uiState === 'offline'}
                        onClick={() => activeBooking && applyResult(agencyAcceptBooking(state, activeBooking.id))}
                        className="px-3 py-1.5 text-xs font-medium text-[var(--ao-ink)] border border-[var(--ao-border-strong)] bg-[var(--ao-surface)] rounded hover:bg-[var(--ao-tonal-soft)] disabled:opacity-40 min-h-11"
                      >
                        Accept Booking
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'offline' || headcount.shortageCount === 0}
                        onClick={() => activeBooking && applyResult(assignCrewToBooking(state, activeBooking.id))}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[var(--ao-ink)] rounded hover:bg-[var(--ao-petrol-dark)] disabled:opacity-40 min-h-11"
                      >
                        Assign Crew ({headcount.shortageCount})
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'offline'}
                        onClick={() => activeBooking && applyResult(markCrewArrivedAndNoShows(state, activeBooking.id, 2))}
                        className="px-3 py-1.5 text-xs font-medium text-[var(--ao-warn-fg)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] rounded hover:bg-[var(--ao-warn-bg)] disabled:opacity-40 min-h-11"
                      >
                        Simulate 2 No-Shows
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'offline' || headcount.noShowCount === 0}
                        onClick={() => activeBooking && applyResult(replaceNoShows(state, activeBooking.id))}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[var(--ao-petrol)] rounded hover:bg-[var(--ao-petrol-dark)] disabled:opacity-40 min-h-11"
                      >
                        Replace No-Shows ({headcount.noShowCount})
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'offline'}
                        onClick={() => activeBooking && applyResult(submitSignedBookingReport(state, activeBooking.id))}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[var(--ao-success-fg)] rounded hover:bg-[var(--ao-petrol-dark)] disabled:opacity-40 min-h-11"
                      >
                        Submit Signed Report
                      </button>
                    </div>
                  </div>

                  {/* Agency Compliance & Gold Tier Panel (V14.5 Integrated) */}
                  <div className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-[var(--ao-ink)] uppercase">Agency Compliance &amp; Faster-Pay Tier</h4>
                        <p className="text-xs text-[var(--ao-muted)]">CLRA licence + monthly ECR challan unlocks Gold 7-day SLA &amp; waterfall priority.</p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded text-xs font-mono font-semibold ${
                          agencyTier.tier === 'GOLD'
                            ? 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)]'
                            : agencyTier.tier === 'STANDARD'
                            ? 'bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)]'
                            : 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)]'
                        }`}
                      >
                        {agencyTier.tier} · {agencyTier.fasterPaySlaDays ? `${agencyTier.fasterPaySlaDays}d SLA` : 'PAYOUT HOLD'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-xs">
                      <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)]">
                        <input type="checkbox" checked={agencyClraActive} onChange={(e) => setAgencyClraActive(e.target.checked)} />
                        <span>Active CLRA Licence</span>
                      </label>
                      <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)]">
                        <input type="checkbox" checked={agencyEcrUploaded} onChange={(e) => setAgencyEcrUploaded(e.target.checked)} />
                        <span>Monthly EPF/ESIC ECR</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setAgencyNoShows((n) => (n === 0 ? 1 : 0))}
                        className="min-h-11 px-3 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)] font-medium hover:bg-[var(--ao-tonal)]"
                      >
                        No-Shows (last 10): {agencyNoShows}
                      </button>
                    </div>
                  </div>

                  {activeCrewRows.length === 0 ? (
                    <p className="text-xs text-[var(--ao-muted)] py-6 text-center border border-dashed border-[var(--ao-border-strong)] rounded">
                      No crew assigned yet. Click <strong>Assign Crew</strong> to populate {headcount.requested} synthetic crew slots.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-[var(--ao-border)] rounded">
                      <table className="w-full min-w-[600px] text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-[var(--ao-tonal-soft)] border-b border-[var(--ao-border)] text-[var(--ao-muted)] font-semibold">
                            <th className="py-2 px-3">Code</th>
                            <th className="py-2 px-3">Synthetic Crew</th>
                            <th className="py-2 px-3">Role</th>
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-3">Replaces</th>
                            <th className="py-2 px-3 text-right">Wage</th>
                            <th className="py-2 px-3 text-right">Worker Fee</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--ao-border)]">
                          {activeCrewRows.map((c) => (
                            <tr key={c.id} className={c.status === 'NO_SHOW' ? 'bg-[var(--ao-warn-bg)]' : c.status === 'REPLACED' ? 'bg-[var(--ao-tonal-soft)] text-[var(--ao-muted)]' : ''}>
                              <td className="py-2 px-3 font-mono font-semibold">{c.workerCode}</td>
                              <td className="py-2 px-3">{c.displayName}</td>
                              <td className="py-2 px-3">{c.roleLabel}</td>
                              <td className="py-2 px-3 font-mono font-semibold">{c.status}</td>
                              <td className="py-2 px-3 font-mono text-xs">{c.replacesId ? c.replacesId.split('-').slice(-2).join('-') : '—'}</td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">{formatINR(c.wagePaise, 0)}</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-[var(--ao-success-fg)]">₹0</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* FLOW 3: WORKER ATTENDANCE (MOBILE-FIRST) */}
            {activeFlow === 'worker' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-5 mx-auto w-full max-w-[390px] bg-[var(--ao-surface)] border-2 border-[var(--ao-ink)] rounded-[var(--ao-radius-card)] overflow-hidden shadow-[var(--ao-elevation-1)]">
                  <div className="bg-[var(--ao-ink)] text-white px-4 py-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold min-w-0 truncate">
                        <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{wText.appTitle}</span>
                      </span>
                      <span className="font-mono text-[var(--ao-success-border)] whitespace-nowrap shrink-0">{wText.feeBadge}</span>
                    </div>
                    <div
                      role="group"
                      aria-label="Worker app language"
                      data-testid="worker-lang-toggle"
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="text-[11px] text-[var(--ao-inverse)] opacity-80">Language</span>
                      <div className="inline-flex items-center rounded border border-[var(--ao-ink-soft)] bg-[var(--ao-petrol-dark)] p-0.5 gap-0.5">
                        {(['EN', 'TE', 'HI'] as const).map((code) => (
                          <button
                            key={code}
                            type="button"
                            aria-pressed={workerLang === code}
                            onClick={() => setWorkerLang(code)}
                            className={`min-h-11 min-w-11 px-2.5 py-1 rounded text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ao-inverse)] ${
                              workerLang === code
                                ? 'bg-[var(--ao-petrol)] text-white'
                                : 'text-[var(--ao-inverse)] opacity-80 hover:opacity-100'
                            }`}
                          >
                            {WORKER_I18N[code].codeLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="p-4 space-y-4">
                    {/* Agency Compliance & Gold Tier Panel (V14.5 Integrated) */}
                  <div className="bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-[var(--ao-ink)] uppercase">Agency Compliance &amp; Faster-Pay Tier</h4>
                        <p className="text-xs text-[var(--ao-muted)]">CLRA licence + monthly ECR challan unlocks Gold 7-day SLA &amp; waterfall priority.</p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded text-xs font-mono font-semibold ${
                          agencyTier.tier === 'GOLD'
                            ? 'bg-[var(--ao-success-bg)] text-[var(--ao-success-fg)]'
                            : agencyTier.tier === 'STANDARD'
                            ? 'bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)]'
                            : 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)]'
                        }`}
                      >
                        {agencyTier.tier} · {agencyTier.fasterPaySlaDays ? `${agencyTier.fasterPaySlaDays}d SLA` : 'PAYOUT HOLD'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-xs">
                      <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)]">
                        <input type="checkbox" checked={agencyClraActive} onChange={(e) => setAgencyClraActive(e.target.checked)} />
                        <span>Active CLRA Licence</span>
                      </label>
                      <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)]">
                        <input type="checkbox" checked={agencyEcrUploaded} onChange={(e) => setAgencyEcrUploaded(e.target.checked)} />
                        <span>Monthly EPF/ESIC ECR</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setAgencyNoShows((n) => (n === 0 ? 1 : 0))}
                        className="min-h-11 px-3 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)] font-medium hover:bg-[var(--ao-tonal)]"
                      >
                        No-Shows (last 10): {agencyNoShows}
                      </button>
                    </div>
                  </div>

                  {activeCrewRows.length === 0 ? (
                      <div className="text-center py-8 space-y-2">
                        <p className="text-xs text-[var(--ao-muted)]">No shifts assigned yet. Assign crew in Flow 2 or jump to E2E Step #2.</p>
                        <button
                          type="button"
                          onClick={() => runE2EStep(2)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-[var(--ao-petrol)] rounded min-h-11"
                        >
                          Jump to 20 Assigned
                        </button>
                      </div>
                    ) : (
                      <>
                        <div>
                          <label htmlFor="wf-worker-select" className="text-xs font-semibold text-[var(--ao-muted)] uppercase">
                            Select Synthetic Worker
                          </label>
                          <select
                            id="wf-worker-select"
                            value={selectedWorker?.id ?? ''}
                            onChange={(e) => setSelectedCrewId(e.target.value)}
                            className="mt-1 w-full text-xs border border-[var(--ao-border-strong)] rounded px-2.5 py-2 bg-[var(--ao-surface)]"
                          >
                            {activeCrewRows.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.workerCode} — {c.displayName} ({c.status})
                              </option>
                            ))}
                          </select>
                        </div>

                        {selectedWorker && (
                          <div className="space-y-3">
                            {/* Zero-Cost OpenMaps Geofence & DPDP Consent Card (V14.5 Integrated) */}
                            <div className="p-3 rounded-lg bg-[var(--ao-petrol-tint)] border border-[var(--ao-petrol-border)] space-y-2 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[var(--ao-petrol)]">OpenMaps Gate Geofence (250m)</span>
                                <span className={`font-mono font-semibold ${geofenceCheck.allowed ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-danger-fg)]'}`}>
                                  {geofenceCheck.allowed ? 'VERIFIED' : geofenceCheck.requiresQrFallback ? 'QR REQ' : 'OUTSIDE'}
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-1.5">
                                {(['INSIDE', 'OUTSIDE', 'WEAK', 'QR_TOKEN'] as const).map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => setGpsDistanceMode(m)}
                                    className={`min-h-11 px-2 rounded border text-xs font-medium ${
                                      gpsDistanceMode === m ? 'bg-[var(--ao-petrol)] text-white border-[var(--ao-petrol)]' : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)]'
                                    }`}
                                  >
                                    {m === 'INSIDE' ? 'GPS 38m (OK)' : m === 'OUTSIDE' ? 'GPS 2.3km' : m === 'WEAK' ? 'Weak GPS 120m' : 'Basement QR'}
                                  </button>
                                ))}
                              </div>
                              {gpsDistanceMode === 'QR_TOKEN' && (
                                <label className="inline-flex items-center gap-2 min-h-11 text-xs text-[var(--ao-ink-soft)]">
                                  <input
                                    type="checkbox"
                                    checked={serverQrTokenVerified}
                                    onChange={(e) => setServerQrTokenVerified(e.target.checked)}
                                  />
                                  <span>Server-verified gate QR token (anti-spoof)</span>
                                </label>
                              )}
                              <div className="text-[var(--ao-ink-soft)]">
                                {geofenceCheck.reason ?? `Distance: ${geofenceCheck.distanceMeters ?? 0}m from service gate (OpenFreeMap / OSM · ₹0 API cost).`}
                              </div>
                              <label className="inline-flex items-center gap-2 min-h-11 pt-1 border-t border-[var(--ao-petrol-border)] text-xs text-[var(--ao-ink-soft)]">
                                <input type="checkbox" checked={dpdpConsentChecked} onChange={(e) => setDpdpConsentChecked(e.target.checked)} />
                                <span>DPDP Act 2023 consent recorded (masked last-4 only)</span>
                              </label>
                            </div>

                            <div className="p-3 rounded-lg bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] space-y-1 text-xs">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-[var(--ao-ink)]">{selectedWorker.displayName}</span>
                                <span className="font-mono font-semibold text-[var(--ao-petrol)]">{selectedWorker.status}</span>
                              </div>
                              <div className="text-[var(--ao-muted)]">{selectedWorker.roleLabel} · Wage: {formatINR(selectedWorker.wagePaise, 0)}</div>
                              <div className="text-[var(--ao-muted)] flex items-center justify-between">
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" aria-hidden="true" />
                                  Overtime: <strong>{selectedWorker.overtimeMinutes} min</strong>
                                </span>
                                <span className="text-[var(--ao-success-fg)] font-semibold">{wText.softwareFeeLine}</span>
                              </div>
                              <div className="text-xs text-[var(--ao-muted)] font-mono">
                                Confirmed: {selectedWorker.workerConfirmed ? 'YES' : 'NO'}
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'ACCEPT'))}
                                className="py-2 text-xs font-medium border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)] hover:bg-[var(--ao-tonal-soft)] min-h-11"
                              >
                                Accept Shift
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'DECLINE'))}
                                className="py-2 text-xs font-medium border border-[var(--ao-danger-border)] text-[var(--ao-danger-fg)] rounded bg-[var(--ao-danger-bg)] hover:bg-[var(--ao-danger-bg)] min-h-11"
                              >
                                Decline Shift
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'CLOCK_IN'))}
                                className="py-2 text-xs font-medium text-white bg-[var(--ao-ink)] rounded hover:bg-[var(--ao-petrol-dark)] min-h-11"
                              >
                                {wText.checkIn}
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'CLOCK_OUT'))}
                                className="py-2 text-xs font-medium text-white bg-[var(--ao-petrol)] rounded hover:bg-[var(--ao-petrol-dark)] min-h-11"
                              >
                                {wText.checkOut}
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'ADD_OVERTIME'))}
                                className="py-2 text-xs font-medium border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)] hover:bg-[var(--ao-tonal-soft)] min-h-11"
                              >
                                +30m Overtime
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'CONFIRM'))}
                                className="py-2 text-xs font-medium text-white bg-[var(--ao-success-fg)] rounded hover:bg-[var(--ao-petrol-dark)] min-h-11"
                              >
                                Confirm Hours
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'VERIFY'))}
                              className="w-full py-2 text-xs font-medium text-[var(--ao-success-fg)] border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] rounded hover:bg-[var(--ao-success-bg)] min-h-11"
                            >
                              Supervisor Verify Shift (Independent Reviewer)
                            </button>

                            <div className="pt-2 border-t border-[var(--ao-border)] space-y-2">
                              <input
                                aria-label="Dispute reason"
                                value={disputeReason}
                                onChange={(e) => setDisputeReason(e.target.value)}
                                className="w-full text-xs border border-[var(--ao-border-strong)] rounded px-2.5 py-1.5"
                                placeholder="Reason for attendance dispute"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  applyResult(
                                    performWorkerShiftAction(state, selectedWorker.id, 'DISPUTE', { reason: disputeReason })
                                  )
                                }
                                className="w-full py-2 text-xs font-medium text-[var(--ao-warn-fg)] border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] rounded hover:bg-[var(--ao-warn-bg)] min-h-11"
                              >
                                Raise Attendance Dispute
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-7 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Shift Verification Summary</h3>
                    <button
                      type="button"
                      disabled={uiState === 'offline' || activeCrewRows.length === 0}
                      onClick={() => activeBooking && applyResult(verifyAllActiveAttendance(state, activeBooking.id))}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-[var(--ao-success-fg)] rounded hover:bg-[var(--ao-petrol-dark)] disabled:opacity-40 min-h-11"
                    >
                      Verify All Active Shifts
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded">
                      <div className="text-[var(--ao-muted)]">Arrived</div>
                      <div className="text-lg font-mono font-semibold text-[var(--ao-ink)]">{headcount.arrivedCount}</div>
                    </div>
                    <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded">
                      <div className="text-[var(--ao-muted)]">Verified</div>
                      <div className="text-lg font-mono font-semibold text-[var(--ao-success-fg)]">{headcount.verifiedCount}</div>
                    </div>
                    <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded">
                      <div className="text-[var(--ao-muted)]">Disputed</div>
                      <div className="text-lg font-mono font-semibold text-[var(--ao-warn-fg)]">{headcount.disputedCount}</div>
                    </div>
                    <div className="p-3 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded">
                      <div className="text-[var(--ao-muted)]">Total OT (min)</div>
                      <div className="text-lg font-mono font-semibold text-[var(--ao-ink)]">{headcount.overtimeMinutesTotal}</div>
                    </div>
                  </div>
                  <NoticeCallout tone="green" title="Worker Protection Policy">
                    {isEngineering ? (
                      <>
                        Workers are always charged <strong>₹0 software fee</strong>. Self-verification is blocked by{' '}
                        <span className="font-mono text-xs">transitionShiftStatus()</span>; disputes cannot jump directly to{' '}
                        <span className="font-mono text-xs">SETTLED</span> without independent review.
                      </>
                    ) : (
                      <>
                        Workers are always charged <strong>₹0 software fee</strong>. Self-verification is blocked, and any
                        disputed shift requires independent supervisor review before payout.
                      </>
                    )}
                  </NoticeCallout>

                  {/* V14.16 Worker Shift Passport, Merit Tiers & Dynamic Shift-Flex Preview */}
                  <div className="pt-4 border-t border-[var(--ao-border)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-[var(--ao-ink)]">Worker Shift Passport &amp; Shift-Flex</h4>
                        <p className="text-xs text-[var(--ao-muted)]">₹0 Worker Fee · Zero forced minimums · Appeal before downgrade</p>
                      </div>
                      <span className="inline-flex items-center px-2.5 py-1 rounded text-xs font-semibold border bg-[var(--ao-petrol-tint)] text-[var(--ao-petrol)] border-[var(--ao-petrol-border)]">
                        {passportEval.tier} · {passportEval.bayesianRating.toFixed(2)}/5
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      {[
                        { label: 'NEW (1 shift)', shifts: 1 },
                        { label: 'VERIFIED (5)', shifts: 5 },
                        { label: 'RELIABLE (12)', shifts: 12 },
                        { label: 'ELITE (28)', shifts: 28 },
                      ].map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setPassportShifts(opt.shifts)}
                          className={`min-h-11 px-2.5 py-1.5 rounded border font-medium ${
                            passportShifts === opt.shifts
                              ? 'bg-[var(--ao-ink)] text-white border-[var(--ao-ink)]'
                              : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-tonal-soft)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div className="p-3 rounded bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span>
                        <strong className="text-[var(--ao-ink)]">{passportEval.badgeLabel}</strong> · Priority window:{' '}
                        <span className="font-mono">{passportEval.priorityWindowMinutes}m</span>
                        {passportEval.protectedStarterSlotSharePct > 0
                          ? ` · Protected starter share: ${passportEval.protectedStarterSlotSharePct}%`
                          : ''}
                      </span>
                      <span className="font-mono text-[var(--ao-success-fg)]">Fee: ₹0 · Fines: Disabled</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          const target: ShiftFlexState = flexState === 'AVAILABLE' ? 'OFFLINE' : 'AVAILABLE';
                          const res = transitionShiftFlexState({
                            currentState: flexState === 'AVAILABLE' || flexState === 'OFFLINE' ? flexState : 'OFFLINE',
                            nextState: target,
                            assignmentId: 'FLEX-DEMO-1',
                          });
                          if (res.allowed) setFlexState(res.state);
                        }}
                        className={`min-h-11 px-3 py-1.5 rounded border font-medium ${
                          flexState === 'AVAILABLE'
                            ? 'bg-[var(--ao-success-fg)] text-white border-[var(--ao-success-fg)]'
                            : 'bg-[var(--ao-surface)] text-[var(--ao-muted)] border-[var(--ao-border-strong)]'
                        }`}
                      >
                        {flexState === 'AVAILABLE'
                          ? `${wText.available} (${wText.toggleOff})`
                          : `${wText.offline} (${wText.toggleOn})`}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next =
                            flexState === 'AVAILABLE'
                              ? transitionShiftFlexState({ currentState: 'AVAILABLE', nextState: 'INVITED', assignmentId: 'FLEX-DEMO-1' })
                              : flexState === 'INVITED'
                                ? transitionShiftFlexState({ currentState: 'INVITED', nextState: 'ACCEPTED', assignmentId: 'FLEX-DEMO-1' })
                                : flexState === 'ACCEPTED'
                                  ? transitionShiftFlexState({ currentState: 'ACCEPTED', nextState: 'CONFIRMED_T3H', assignmentId: 'FLEX-DEMO-1' })
                                  : transitionShiftFlexState({ currentState: 'OFFLINE', nextState: 'AVAILABLE', assignmentId: 'FLEX-DEMO-1' });
                          if (next.allowed) setFlexState(next.state);
                        }}
                        className="min-h-11 px-3 py-1.5 rounded border border-[var(--ao-border-strong)] bg-[var(--ao-surface)] text-[var(--ao-ink)] font-medium hover:bg-[var(--ao-tonal-soft)]"
                      >
                        Advance T-24h / T-3h ({flexState})
                      </button>
                    </div>

                    <div className="p-3 rounded border border-[var(--ao-border)] bg-[var(--ao-surface)] space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--ao-ink)]">Event Reliability Standby Quote (20-worker banquet)</span>
                        <div className="flex flex-wrap gap-1.5">
                          {(['STANDARD', 'PROTECTED', 'CRITICAL'] as const).map((tier) => (
                            <button
                              key={tier}
                              type="button"
                              onClick={() => setReliabilityTier(tier)}
                              className={`min-h-11 px-2.5 py-1 rounded border font-medium ${
                                reliabilityTier === tier
                                  ? 'bg-[var(--ao-petrol)] text-white border-[var(--ao-petrol)]'
                                  : 'bg-[var(--ao-surface)] text-[var(--ao-muted)] border-[var(--ao-border-strong)]'
                              }`}
                            >
                              {tier}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 text-[var(--ao-muted)] font-mono">
                        <span>
                          {standbyQuote.customQuoteRequired
                            ? 'Custom SLA quote required (hotel-funded)'
                            : standbyQuote.standbyWorkers === 0
                              ? 'Best-effort replacement · ₹0 standby buffer'
                              : `${standbyQuote.standbyWorkers} standby x ${standbyQuote.standbyHours}h = ${formatINR(standbyQuote.standbyCostExGstPaise, 0)} ex-GST (${formatINR(standbyQuote.totalStandbyInclGstPaise, 2)} incl. 18% GST)`}
                        </span>
                        <span className="text-[var(--ao-success-fg)]">Day-1: ₹0 Worker · Hotel-funded</span>
                      </div>
                    </div>
                  </div>

                  {/* V14.18 In-App Protected Chat (commGuard.ts DLP Scrubber Preview) */}
                  <div className="p-3.5 rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-[var(--ao-ink)]">In-App Protected Chat</h4>
                        <p className="text-xs text-[var(--ao-muted)]">
                          Live DLP redaction for phones, UPI handles, emails &amp; off-app links. Zero wage penalties.
                        </p>
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold px-2.5 py-1 rounded border whitespace-nowrap ${
                          chatPolicy === 'MASKED_RELAY_ALLOWED'
                            ? 'bg-[var(--ao-petrol-tint)] border-[var(--ao-petrol-border)] text-[var(--ao-petrol)]'
                            : 'bg-[var(--ao-tonal)] border-[var(--ao-border-strong)] text-[var(--ao-ink-soft)]'
                        }`}
                      >
                        {chatPolicy}
                      </span>
                    </div>

                    <div className="space-y-2 text-xs">
                      <label className="block">
                        <span className="font-medium text-[var(--ao-muted)]">Draft message (try phone or @ybl handle)</span>
                        <input
                          type="text"
                          value={chatDraft}
                          onChange={(e) => setChatDraft(e.target.value)}
                          className="mt-1 w-full min-h-11 px-3 py-2 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)] text-xs"
                        />
                      </label>
                      <div className="p-2.5 rounded border border-[var(--ao-border)] bg-[var(--ao-surface)] space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[var(--ao-muted)]">Sanitized output:</span>
                          <span
                            className={`font-mono font-semibold ${
                              !chatScan.ok || chatScan.leakBlocked ? 'text-[var(--ao-danger-fg)]' : 'text-[var(--ao-success-fg)]'
                            }`}
                          >
                            {!chatScan.ok
                              ? `INVALID: ${chatScan.reason ?? 'INVALID_MESSAGE'}`
                              : chatScan.leakBlocked
                                ? `BLOCKED: ${chatScan.leakCodes.join(', ')}`
                                : 'CLEAN'}
                          </span>
                        </div>
                        {!chatScan.ok ? (
                          <div role="alert" className="text-[var(--ao-danger-fg)] font-medium">
                            Message rejected ({chatScan.reason ?? 'INVALID_MESSAGE'} · {chatScan.codePointLength}/2000 code points). Enter valid non-empty text without NUL bytes.
                          </div>
                        ) : (
                          <div className="font-mono text-[var(--ao-ink)] break-words">{chatScan.sanitizedText}</div>
                        )}
                      </div>
                    </div>

                    {sosTriggered && (
                      <div
                        role="alert"
                        className="p-2.5 rounded border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] text-xs text-[var(--ao-danger-fg)] flex flex-wrap items-center justify-between gap-2"
                      >
                        <span>
                          <strong>SOS Safety Escalation Active:</strong> Routed to Human Safety Desk (zero wage or rating penalty; audit leak history preserved: {chatLeakCount}).
                        </span>
                        <button
                          type="button"
                          onClick={() => setSosTriggered(false)}
                          className="min-h-11 px-3 py-1 rounded border border-[var(--ao-danger-border)] bg-[var(--ao-surface)] text-[var(--ao-danger-fg)] font-medium"
                        >
                          Acknowledge SOS
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 text-xs">
                      {([
                        { id: 'GATE', label: wText.quickTaps[0], isSos: false },
                        { id: 'UNIFORM', label: wText.quickTaps[1], isSos: false },
                        { id: 'LATE', label: wText.quickTaps[2], isSos: false },
                        { id: 'SOS', label: wText.sos, isSos: true },
                      ] as const).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setChatDraft(item.label);
                            if (item.isSos) {
                              setSosTriggered(true);
                            }
                          }}
                          className={`min-h-11 px-3 py-1.5 rounded border font-medium ${
                            item.isSos
                              ? 'bg-[var(--ao-danger-bg)] text-[var(--ao-danger-fg)] border-[var(--ao-danger-border)]'
                              : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-strong)] hover:bg-[var(--ao-tonal-soft)]'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={!chatScan.ok}
                        onClick={() => {
                          if (!chatScan.ok) return;
                          const nextCount = chatScan.leakBlocked ? chatLeakCount + 1 : chatLeakCount;
                          setChatLeakCount(nextCount);
                        }}
                        className="min-h-11 px-3 py-1.5 rounded border border-[var(--ao-ink)] bg-[var(--ao-ink)] text-white font-medium disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        Test Send ({chatRisk.decision})
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* FLOW 4: OFFLINE PAPER RECONCILIATION */}
            {activeFlow === 'offline' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Record Gate Paper Sheet</h3>
                    <span className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${uiState === 'offline' ? 'text-[var(--ao-warn-fg)]' : 'text-[var(--ao-success-fg)]'}`}>
                      {uiState === 'offline' ? <WifiOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Wifi className="h-3.5 w-3.5" aria-hidden="true" />}
                      {uiState === 'offline' ? 'OFFLINE' : 'ONLINE'}
                    </span>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    <input
                      aria-label="Paper reference"
                      value={paperRef}
                      onChange={(e) => setPaperRef(e.target.value)}
                      placeholder="Paper ref (e.g., PPR-204-02)"
                      className="w-full border border-[var(--ao-border-strong)] rounded px-2.5 py-2 font-mono"
                    />
                    <input
                      aria-label="Paper headcount"
                      type="number"
                      min={0}
                      max={200}
                      value={paperCount}
                      onChange={(e) => setPaperCount(Number(e.target.value))}
                      className="w-full border border-[var(--ao-border-strong)] rounded px-2.5 py-2 font-mono"
                    />
                    <input
                      aria-label="Paper note"
                      value={paperNote}
                      onChange={(e) => setPaperNote(e.target.value)}
                      placeholder="Note from signed gate register"
                      className="w-full border border-[var(--ao-border-strong)] rounded px-2.5 py-2"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        applyResult(
                          queueOfflinePaperRecord(state, {
                            bookingId: activeBooking?.id ?? 'EVT-204',
                            paperRef,
                            headcount: paperCount,
                            note: paperNote,
                          })
                        )
                      }
                      className="w-full py-2 font-medium text-white bg-[var(--ao-ink)] rounded hover:bg-[var(--ao-petrol-dark)] min-h-11"
                    >
                      Queue Offline Record Locally
                    </button>
                  </div>

                  <div className="pt-3 border-t border-[var(--ao-border)] space-y-2 text-xs">
                    <div className="text-xs font-semibold text-[var(--ao-muted)] uppercase">Quick Test Scenarios</div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          applyResult(
                            queueOfflinePaperRecord(state, {
                              bookingId: 'EVT-204',
                              paperRef: 'PPR-204-01',
                              headcount: 18,
                              note: 'Gate register sheet #1 signed at 18:05 IST (synthetic).',
                            })
                          )
                        }
                        className="px-2.5 py-1.5 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-tonal-soft)] hover:bg-[var(--ao-surface)] min-h-11"
                      >
                        Queue Exact Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          applyResult(
                            queueOfflinePaperRecord(state, {
                              bookingId: 'EVT-204',
                              paperRef: 'PPR-204-01',
                              headcount: 20,
                              note: 'Mutated recount after shift ended',
                            })
                          )
                        }
                        className="px-2.5 py-1.5 border border-[var(--ao-warn-border)] bg-[var(--ao-warn-bg)] text-[var(--ao-warn-fg)] rounded hover:bg-[var(--ao-warn-bg)] min-h-11"
                      >
                        Queue Conflicting Edit
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => applyResult(syncOfflinePaperQueue(state, uiState === 'offline'))}
                    className="w-full py-2 text-xs font-medium text-white bg-[var(--ao-petrol)] rounded hover:bg-[var(--ao-petrol-dark)] min-h-11"
                  >
                    Simulate Reconnect &amp; Sync Queue
                  </button>
                </div>

                <div className="lg:col-span-7 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg overflow-hidden">
                  <div className="px-5 py-3 border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Offline Sync Queue ({state.offlineQueue.length})</h3>
                    <span className="font-mono text-xs text-[var(--ao-muted)]">Server refs: {state.serverSyncedRefs.length}</span>
                  </div>
                  <div className="divide-y divide-[var(--ao-border)]">
                    {state.offlineQueue.map((item) => (
                      <div key={item.id} className="p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="font-mono font-semibold text-[var(--ao-ink)]">
                            {item.paperRef} · {item.headcount} crew ·{' '}
                            <span
                              className={
                                item.syncStatus === 'SYNCED'
                                  ? 'text-[var(--ao-success-fg)]'
                                  : item.syncStatus === 'DUPLICATE_SKIPPED'
                                  ? 'text-[var(--ao-muted)]'
                                  : item.syncStatus === 'CONFLICT'
                                  ? 'text-[var(--ao-danger-fg)]'
                                  : 'text-[var(--ao-warn-fg)]'
                              }
                            >
                              {item.syncStatus}
                            </span>
                          </div>
                          <div className="text-[var(--ao-muted)] mt-0.5">{item.note}</div>
                          <div className="font-mono text-xs text-[var(--ao-muted)] mt-0.5">
                            Key: {item.idempotencyKey} · SHA-256: {item.payloadFingerprint.slice(0, 14)}…
                          </div>
                        </div>
                        {item.syncStatus === 'CONFLICT' && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => applyResult(resolveOfflinePaperConflict(state, item.id, 'KEEP_SERVER'))}
                              className="px-2.5 py-1 border border-[var(--ao-border-strong)] bg-[var(--ao-surface)] rounded hover:bg-[var(--ao-tonal-soft)] min-h-11"
                            >
                              Keep Server
                            </button>
                            <button
                              type="button"
                              onClick={() => applyResult(resolveOfflinePaperConflict(state, item.id, 'KEEP_PAPER_V2'))}
                              className="px-2.5 py-1 text-white bg-[var(--ao-ink)] rounded hover:bg-[var(--ao-petrol-dark)] min-h-11"
                            >
                              Accept Paper v2
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* FLOW 5: FINANCE & ACCOUNTING */}
            {activeFlow === 'finance' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <MetricCell
                    label="Invoiced Base (ex-GST)"
                    value={formatINR(finance.netInvoicedBasePaise, 2)}
                    subtext={`${finance.acceptedReports.length} accepted report(s)`}
                  />
                  <MetricCell
                    label="Invoiced GST (18%)"
                    value={formatINR(finance.gstInvoicedPaise, 2)}
                    subtext="Accrual liability on invoice"
                  />
                  <MetricCell
                    label="Collected GST (18%)"
                    value={formatINR(finance.gstCollectedPaise, 2)}
                    subtext={`On ${formatINR(finance.collectedBasePaise, 0)} collected`}
                    tone="positive"
                  />
                  <MetricCell
                    label="GST Pending Collection"
                    value={formatINR(finance.gstPendingCollectionPaise, 2)}
                    subtext="Invoiced minus collected GST"
                    tone={finance.gstPendingCollectionPaise > 0 ? 'warning' : 'default'}
                  />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-5 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg p-5 space-y-4">
                    <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Simulated Adjustment / Receipt</h3>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        applyResult(
                          recordFinanceAdjustment(state, {
                            reportId: finance.acceptedReports[0]?.id ?? `${activeBooking?.id ?? 'EVT-204'}-V1`,
                            type: adjType,
                            amountPaise: INR(Math.max(1, adjRupees)),
                            note: adjNote,
                          })
                        );
                      }}
                      className="space-y-2.5 text-xs"
                    >
                      <select
                        aria-label="Adjustment type"
                        value={adjType}
                        onChange={(e) => setAdjType(e.target.value as 'PAYMENT_RECEIPT' | 'CREDIT_NOTE' | 'DEBIT_NOTE')}
                        className="w-full border border-[var(--ao-border-strong)] rounded px-2.5 py-2 bg-[var(--ao-surface)]"
                      >
                        <option value="PAYMENT_RECEIPT">PAYMENT_RECEIPT (updates Collected GST)</option>
                        <option value="CREDIT_NOTE">CREDIT_NOTE (reduces Invoiced Base)</option>
                        <option value="DEBIT_NOTE">DEBIT_NOTE (increases Invoiced Base)</option>
                      </select>
                      <input
                        aria-label="Amount in rupees"
                        type="number"
                        min={1}
                        value={adjRupees}
                        onChange={(e) => setAdjRupees(Number(e.target.value))}
                        className="w-full border border-[var(--ao-border-strong)] rounded px-2.5 py-2 font-mono"
                      />
                      <input
                        aria-label="Adjustment note"
                        value={adjNote}
                        onChange={(e) => setAdjNote(e.target.value)}
                        placeholder="Note (formula chars like = + - @ are neutralized in CSV)"
                        className="w-full border border-[var(--ao-border-strong)] rounded px-2.5 py-2"
                      />
                      <button
                        type="submit"
                        disabled={uiState === 'offline'}
                        className="w-full min-h-11 py-2 font-medium text-white bg-[var(--ao-ink)] rounded hover:bg-[var(--ao-petrol-dark)] disabled:opacity-40"
                      >
                        Record Simulated Adjustment
                      </button>
                    </form>
                    <p className="text-xs text-[var(--ao-muted)]">
                      Tip: Enter a note starting with <span className="font-mono">=SUM(A1)</span> to verify RFC-4180 formula neutralization in the CSV preview.
                    </p>

                    {/* GST Tax Split Preview + SAC 9985 + Referral Credit Checker */}
                    <div className="pt-3 border-t border-[var(--ao-border)] space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--ao-ink)] uppercase">GST Invoice Split (SAC 9985)</span>
                        <button
                          type="button"
                          onClick={() => setIsInterStateGst((v) => !v)}
                          className="min-h-11 px-3 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-tonal-soft)] font-medium"
                        >
                          {isInterStateGst ? 'Inter-State (IGST 18%)' : 'Intra-State (CGST 9% + SGST 9%)'}
                        </button>
                      </div>
                      <div className="font-mono bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded p-3 space-y-1">
                        <div>Supplier GSTIN: 37AAACA0000A1Z5 (Synthetic)</div>
                        <div>Buyer GSTIN: 37AABCT1111B1Z2 (Synthetic)</div>
                        {isInterStateGst ? (
                          <div>IGST (18%): <strong>{formatINR(finance.gstInvoicedPaise, 2)}</strong></div>
                        ) : (
                          <div>
                            CGST (9%): <strong>{formatINR(Math.floor(finance.gstInvoicedPaise / 2), 2)}</strong> · SGST (9%):{' '}
                            <strong>{formatINR(finance.gstInvoicedPaise - Math.floor(finance.gstInvoicedPaise / 2), 2)}</strong>
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-[var(--ao-border)] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[var(--ao-ink)]">Renewal-Only Referral Credit</span>
                          <span className={`font-mono font-semibold ${referralCheck.eligible ? 'text-[var(--ao-success-fg)]' : 'text-[var(--ao-warn-fg)]'}`}>
                            {referralCheck.eligible ? `ELIGIBLE (${formatINR(referralCheck.creditPaise, 0)})` : 'LOCKED'}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[var(--ao-border-strong)] rounded bg-[var(--ao-surface)]">
                            <input type="checkbox" checked={refPaid} onChange={(e) => setRefPaid(e.target.checked)} />
                            <span>Invoice paid</span>
                          </label>
                          <input
                            aria-label="Referred hotel active days"
                            type="number"
                            min={0}
                            value={refDays}
                            onChange={(e) => setRefDays(Number(e.target.value))}
                            className="w-24 min-h-11 border border-[var(--ao-border-strong)] rounded px-2 font-mono"
                          />
                          <span className="self-center text-[var(--ao-muted)]">days active (min 90)</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="lg:col-span-7 bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg overflow-hidden">
                    <div className="px-5 py-3 border-b border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-[var(--ao-ink)]">Tally / Zoho CSV Export (Formula-Neutralized)</h3>
                        <div className="text-xs text-[var(--ao-muted)]">Exports: {state.csvExportedCount} · Worker fee column fixed at 0.00</div>
                      </div>
                      <button
                        type="button"
                        onClick={handleDownloadCsv}
                        className="inline-flex items-center gap-1.5 px-3 min-h-11 min-h-11 py-2 text-xs font-medium text-white bg-[var(--ao-success-fg)] rounded hover:bg-[var(--ao-petrol-dark)]"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download CSV</span>
                      </button>
                    </div>
                    <pre className="p-4 text-xs font-mono text-[var(--ao-ink-soft)] bg-[var(--ao-tonal-soft)] overflow-x-auto max-h-[260px]">
                      {csvPreview}
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Mapped OpenAPI operationId Reference (Engineering View) / Clean Trust Strip (Product View) */}
      {isEngineering ? (
        <footer className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ao-ink)]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ao-petrol)]" aria-hidden="true" />
            OpenAPI Mapping:
          </span>
          {mappedOps.map((m) => (
            <span key={m.action} className="text-[var(--ao-muted)]">
              {m.action} → <span className="font-mono font-semibold text-[var(--ao-petrol)]">{m.operationId}</span>
            </span>
          ))}
        </footer>
      ) : (
        <footer className="bg-[var(--ao-surface)] border border-[var(--ao-border)] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ao-muted)]">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ao-ink)]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ao-success-fg)]" aria-hidden="true" />
            Hotel-ready banquet staffing walkthrough
          </span>
          <span>Synthetic demo · Zero live charges · Zero personal data · ₹0 worker fee</span>
        </footer>
      )}
    </div>
  );
}
