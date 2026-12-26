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
  const [newDate, setNewDate] = useState('2026-12-30');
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
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] transition-colors whitespace-nowrap min-h-11"
            >
              <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Run 20-Worker Shortage E2E Demo</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3 min-h-11 py-2 text-xs sm:text-sm font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Reset</span>
            </button>
          </div>
        }
      />

      {/* Role Switcher + UI State Preview Controls */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#64748B] uppercase tracking-wider mr-1">Role:</span>
          {ROLE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleRoleChange(opt.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                role === opt.id
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:bg-white'
              } min-h-11`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[#64748B] uppercase tracking-wider mr-1">UI State:</span>
          {UI_STATES.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setUiState(st.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                uiState === st.id
                  ? st.id === 'error'
                    ? 'bg-[#B91C1C] text-white border-[#B91C1C]'
                    : st.id === 'offline'
                    ? 'bg-[#B45309] text-white border-[#B45309]'
                    : 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                  : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F8FAFC]'
              } min-h-11`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* 10-Step E2E Shortage Stepper */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3" aria-label="20-Worker Shortage E2E Stepper">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">
              20-Worker Shortage E2E Stepper ({state.e2eStep}/10 complete)
            </h3>
            <p className="text-xs text-[#64748B]">
              Click any milestone to jump directly to that verified state across the 5 portals.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={state.e2eStep <= 1}
              onClick={() => runE2EStep(Math.max(1, state.e2eStep - 1))}
              className="px-2.5 py-1 text-xs font-medium border border-[#CBD5E1] rounded bg-white hover:bg-[#F8FAFC] disabled:opacity-40 min-h-11"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={state.e2eStep >= 10}
              onClick={() => runE2EStep(Math.min(10, state.e2eStep + 1))}
              className="px-2.5 py-1 text-xs font-medium border border-[#0F172A] rounded bg-[#0F172A] text-white hover:bg-[#1E293B] disabled:opacity-40 min-h-11"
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
                className={`text-left p-2 rounded border text-xs leading-snug transition-colors overflow-hidden min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] ${
                  current
                    ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1E3A8A] font-semibold'
                    : done
                    ? 'bg-[#F0FDF4] border-[#86EFAC] text-[#14532D]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:border-[#94A3B8]'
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
              ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#14532D]'
              : feedback.tone === 'amber'
              ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#7F1D1D]'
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
        className="flex items-center gap-6 overflow-x-auto border-b border-[#E2E8F0]"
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
              className={`relative pb-3 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 ${
                isActive
                  ? 'text-[#0F172A] border-b-2 border-[#1D4ED8] -mb-[1px]'
                  : 'text-[#64748B] hover:text-[#0F172A]'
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
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-10 text-center space-y-3" aria-busy="true">
            <Loader2 className="h-6 w-6 animate-spin text-[#1D4ED8] mx-auto" aria-hidden="true" />
            <div className="text-sm font-medium text-[#0F172A]">Loading wireframe records from API contract…</div>
            <div className="text-xs text-[#64748B]">Simulated loading skeleton preview (switch UI State to Ready to resume).</div>
          </div>
        )}

        {uiState === 'empty' && (
          <div className="bg-white border border-dashed border-[#CBD5E1] rounded-lg p-10 text-center space-y-3">
            <div className="text-sm font-semibold text-[#0F172A]">No synthetic records in this view</div>
            <p className="text-xs text-[#64748B] max-w-md mx-auto">
              Empty-state preview for onboarding flows. Switch UI State to Ready or launch the 20-Worker Shortage E2E Demo to populate records.
            </p>
            <button
              type="button"
              onClick={() => setUiState('ready')}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md hover:bg-[#1E293B] min-h-11"
            >
              Return to Ready State
            </button>
          </div>
        )}

        {uiState === 'error' && (
          <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-6 space-y-3">
            <div className="flex items-center gap-2 text-[#991B1B] font-semibold text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Simulated API Error (503 ServiceUnavailable503)</span>
            </div>
            <p className="text-xs text-[#7F1D1D] leading-relaxed">
              Error-state wireframe preview: fail-closed UI retains the last verified state, never fabricates a billable
              approval, and lets the user retry safely using the same idempotency key.
            </p>
            <button
              type="button"
              onClick={() => setUiState('ready')}
              className="px-3 py-1.5 text-xs font-medium text-white bg-[#991B1B] rounded hover:bg-[#7F1D1D] min-h-11"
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

                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#0F172A]">Active Bookings &amp; Headcount Control</h3>
                      <select
                        aria-label="Select booking"
                        value={activeBooking?.id ?? ''}
                        onChange={(e) => setState((s) => ({ ...s, activeBookingId: e.target.value }))}
                        className="text-xs border border-[#CBD5E1] rounded px-2.5 py-1.5 bg-white"
                      >
                        {state.bookings.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.id} — {b.eventTitle} ({b.requestedHeadcount})
                          </option>
                        ))}
                      </select>
                    </div>

                    {activeBooking && (
                      <div className="flex flex-wrap items-center gap-3 text-xs bg-[#F8FAFC] p-3 rounded border border-[#E2E8F0]">
                        <div>
                          <div className="font-semibold text-[#0F172A]">{activeBooking.eventTitle}</div>
                          <div className="text-[#64748B]">{activeBooking.venueName} · {activeBooking.eventDate} · {activeBooking.status}</div>
                        </div>
                        <div className="ml-auto flex items-center gap-2">
                          <label htmlFor="wf-hc-adjust" className="text-[#475569]">Headcount:</label>
                          <input
                            id="wf-hc-adjust"
                            type="number"
                            min={1}
                            max={200}
                            value={headcountDraft}
                            onChange={(e) => setHeadcountDraft(Number(e.target.value))}
                            className="w-16 border border-[#CBD5E1] rounded px-2 py-1 font-mono bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => applyResult(updateBookingHeadcount(state, activeBooking.id, headcountDraft))}
                            className="px-2.5 py-1 font-medium text-white bg-[#0F172A] rounded hover:bg-[#1E293B] min-h-11"
                          >
                            Set
                          </button>
                          <button
                            type="button"
                            onClick={() => applyResult(cancelWireframeBooking(state, activeBooking.id))}
                            className="px-2.5 py-1 font-medium text-[#B91C1C] border border-[#FECACA] bg-[#FEF2F2] rounded hover:bg-[#FEE2E2] min-h-11"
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
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-[#F1F5F9]"
                    >
                      <input
                        aria-label="New booking title"
                        value={newTitle}
                        onChange={(e) => setNewTitle(e.target.value)}
                        placeholder="Event title (synthetic)"
                        className="sm:col-span-5 text-xs border border-[#CBD5E1] rounded px-2.5 py-2"
                      />
                      <input
                        aria-label="Venue name"
                        value={newVenue}
                        onChange={(e) => setNewVenue(e.target.value)}
                        placeholder="Venue"
                        className="sm:col-span-3 text-xs border border-[#CBD5E1] rounded px-2.5 py-2"
                      />
                      <input
                        aria-label="Requested headcount"
                        type="number"
                        min={1}
                        max={200}
                        value={newHeadcount}
                        onChange={(e) => setNewHeadcount(Number(e.target.value))}
                        className="sm:col-span-2 text-xs font-mono border border-[#CBD5E1] rounded px-2.5 py-2"
                      />
                      <button
                        type="submit"
                        disabled={uiState === 'offline'}
                        className="sm:col-span-2 text-xs font-medium text-white bg-[#1D4ED8] rounded px-3 min-h-11 py-2 hover:bg-[#1E40AF] disabled:opacity-40 whitespace-nowrap"
                      >
                        Create
                      </button>
                    </form>
                  </div>

                  {/* Live Fraud Gate & Tiered SaaS Quote (V14.5 Integrated Engines) */}
                  <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#0F172A]">Live Pre-Settlement Fraud Gate</h3>
                      <span
                        className={`px-2.5 py-1 rounded text-xs font-mono font-semibold ${
                          liveFraudGate.passed
                            ? 'bg-[#DCFCE7] text-[#14532D]'
                            : liveFraudGate.noBlock
                            ? 'bg-[#FEF3C7] text-[#92400E]'
                            : 'bg-[#FEE2E2] text-[#991B1B]'
                        }`}
                      >
                        {liveFraudGate.passed ? 'PASS (READY)' : liveFraudGate.noBlock ? 'HOLD_REVIEW' : 'BLOCKED'}
                      </span>
                    </div>
                    {liveFraudGate.findings.length === 0 ? (
                      <p className="text-xs text-[#15803D]">All F-01..F-07 &amp; C-01 controls passed with zero findings.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs">
                        {liveFraudGate.findings.slice(0, 4).map((f, idx) => (
                          <li key={`${f.code}-${idx}`} className="flex items-start gap-2 text-[#334155]">
                            <span className="font-mono font-semibold text-[#B91C1C] shrink-0">{f.code}</span>
                            <span>{f.message}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="pt-3 border-t border-[#E2E8F0] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-[#0F172A] uppercase">Tiered Annual Quote (ex-GST)</h4>
                        <span className="text-xs font-mono text-[#64748B]">Floor: ₹54,000/yr</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          aria-label="SaaS tier plan"
                          value={quoteTier}
                          onChange={(e) => setQuoteTier(e.target.value as SaasTierCode)}
                          className="min-h-11 text-xs border border-[#CBD5E1] rounded px-2.5 bg-white"
                        >
                          <option value="STARTER_15">STARTER_15 (≤15 events/mo · ₹59,990/yr)</option>
                          <option value="GROWTH_40">GROWTH_40 (≤40 events/mo · ₹86,070/yr)</option>
                          <option value="ENTERPRISE">ENTERPRISE (≤100 events/mo · ₹97,920/yr)</option>
                        </select>
                        <select
                          aria-label="Promo code"
                          value={quotePromo}
                          onChange={(e) => setQuotePromo(e.target.value)}
                          className="min-h-11 text-xs border border-[#CBD5E1] rounded px-2.5 bg-white"
                        >
                          <option value="NONE">No promo code</option>
                          <option value="FOUNDER10">FOUNDER10 (waives ₹9,999 setup only)</option>
                          <option value="SHADOW14">SHADOW14 (14-day shadow pilot)</option>
                        </select>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor="wf-events-mo" className="text-[#475569]">Est. banquets/mo:</label>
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
                            className="w-24 min-h-11 border border-[#CBD5E1] rounded px-2 font-mono"
                          />
                          {tierRecommendation && !quoteEventsError && (
                            <span className="text-[#15803D] font-medium">
                              Best value: <strong>{tierRecommendation.recommendedTier}</strong>
                              {tierRecommendation.savingsVsStarterPaise > 0
                                ? ` (saves ${formatINR(tierRecommendation.savingsVsStarterPaise, 0)}/yr vs Starter)`
                                : ''}
                            </span>
                          )}
                        </div>
                        {quoteEventsError && (
                          <div role="alert" className="text-xs font-medium text-[#B91C1C]">
                            {quoteEventsError}
                          </div>
                        )}
                      </div>
                      <div className="text-xs font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded p-3 flex flex-wrap justify-between gap-2">
                        <span>ARR: {formatINR(saasQuote.effectiveAnnualArrExGstPaise, 0)}</span>
                        <span>Setup: {formatINR(saasQuote.effectiveSetupFeeExGstPaise, 0)}</span>
                        <span className="font-semibold text-[#0F172A]">Total incl. 18% GST: {formatINR(saasQuote.totalFirstYearInclGstPaise, 2)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Report Approvals & v2 Correction */}
                  <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                    <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#0F172A]">Reports &amp; Versioned Sign-Off</h3>
                      <span className="font-mono text-xs text-[#475569]">Billable: {finance.billableReportCount}</span>
                    </div>
                    <div className="p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          aria-label="v2 correction note"
                          value={v2Note}
                          onChange={(e) => setV2Note(e.target.value)}
                          className="flex-1 text-xs border border-[#CBD5E1] rounded px-2.5 py-1.5"
                          placeholder="Correction reason for v2"
                        />
                      </div>
                      {state.reports.length === 0 ? (
                        <p className="text-xs text-[#64748B] py-4 text-center">
                          No reports submitted yet. Assign crew &amp; submit a report in Flow 2, or click E2E Step #7.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded">
                          {state.reports.map((r) => (
                            <div key={r.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                              <div>
                                <div className="font-mono font-semibold text-[#0F172A]">
                                  {r.id} · v{r.version} · <span className={r.status === 'ACCEPTED' ? 'text-[#15803D]' : r.status === 'SUPERSEDED' ? 'text-[#64748B]' : 'text-[#B45309]'}>{r.status}</span>
                                </div>
                                <div className="text-[#475569] mt-0.5">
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
                                      className="px-2.5 py-1 font-medium text-white bg-[#15803D] rounded hover:bg-[#166534] disabled:opacity-40 min-h-11"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      type="button"
                                      disabled={uiState === 'offline'}
                                      onClick={() => applyResult(hotelRejectWireframeReport(state, r.id))}
                                      className="px-2.5 py-1 font-medium text-[#B91C1C] border border-[#FECACA] bg-white rounded hover:bg-[#FEF2F2] disabled:opacity-40 min-h-11"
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
                                    className="px-2.5 py-1 font-medium text-[#1D4ED8] border border-[#BFDBFE] bg-[#EFF6FF] rounded hover:bg-[#DBEAFE] disabled:opacity-40 min-h-11"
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
                <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#0F172A]">Audit History ({state.auditLog.length})</h3>
                    <ShieldCheck className="h-4 w-4 text-[#15803D]" aria-hidden="true" />
                  </div>
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-[#F1F5F9]">
                    {state.auditLog.map((entry) => (
                      <div key={entry.id} className="px-4 py-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F172A]">{entry.action}</span>
                          {isEngineering && <span className="font-mono text-xs text-[#1D4ED8]">{entry.operationId}</span>}
                        </div>
                        <div className="text-[#475569] mt-0.5">{entry.detail}</div>
                        <div className="text-xs font-mono text-[#64748B] mt-0.5">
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
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-[#0F172A]">
                        Dispatch Workbench — {activeBooking?.id} ({headcount.activeAssigned}/{headcount.requested} active)
                      </h3>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {headcount.noShowCount} no-show · {headcount.replacedCount} replaced · {headcount.verifiedCount} verified · ₹0 worker software fee
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={uiState === 'offline'}
                        onClick={() => activeBooking && applyResult(agencyAcceptBooking(state, activeBooking.id))}
                        className="px-3 py-1.5 text-xs font-medium text-[#0F172A] border border-[#CBD5E1] bg-white rounded hover:bg-[#F8FAFC] disabled:opacity-40 min-h-11"
                      >
                        Accept Booking
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'offline' || headcount.shortageCount === 0}
                        onClick={() => activeBooking && applyResult(assignCrewToBooking(state, activeBooking.id))}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F172A] rounded hover:bg-[#1E293B] disabled:opacity-40 min-h-11"
                      >
                        Assign Crew ({headcount.shortageCount})
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'offline'}
                        onClick={() => activeBooking && applyResult(markCrewArrivedAndNoShows(state, activeBooking.id, 2))}
                        className="px-3 py-1.5 text-xs font-medium text-[#B45309] border border-[#FDE68A] bg-[#FFFBEB] rounded hover:bg-[#FEF3C7] disabled:opacity-40 min-h-11"
                      >
                        Simulate 2 No-Shows
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'offline' || headcount.noShowCount === 0}
                        onClick={() => activeBooking && applyResult(replaceNoShows(state, activeBooking.id))}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded hover:bg-[#1E40AF] disabled:opacity-40 min-h-11"
                      >
                        Replace No-Shows ({headcount.noShowCount})
                      </button>
                      <button
                        type="button"
                        disabled={uiState === 'offline'}
                        onClick={() => activeBooking && applyResult(submitSignedBookingReport(state, activeBooking.id))}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#15803D] rounded hover:bg-[#166534] disabled:opacity-40 min-h-11"
                      >
                        Submit Signed Report
                      </button>
                    </div>
                  </div>

                  {/* Agency Compliance & Gold Tier Panel (V14.5 Integrated) */}
                  <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-[#0F172A] uppercase">Agency Compliance &amp; Faster-Pay Tier</h4>
                        <p className="text-xs text-[#64748B]">CLRA licence + monthly ECR challan unlocks Gold 7-day SLA &amp; waterfall priority.</p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded text-xs font-mono font-semibold ${
                          agencyTier.tier === 'GOLD'
                            ? 'bg-[#DCFCE7] text-[#14532D]'
                            : agencyTier.tier === 'STANDARD'
                            ? 'bg-[#FEF3C7] text-[#92400E]'
                            : 'bg-[#FEE2E2] text-[#991B1B]'
                        }`}
                      >
                        {agencyTier.tier} · {agencyTier.fasterPaySlaDays ? `${agencyTier.fasterPaySlaDays}d SLA` : 'PAYOUT HOLD'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-xs">
                      <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[#CBD5E1] rounded bg-white">
                        <input type="checkbox" checked={agencyClraActive} onChange={(e) => setAgencyClraActive(e.target.checked)} />
                        <span>Active CLRA Licence</span>
                      </label>
                      <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[#CBD5E1] rounded bg-white">
                        <input type="checkbox" checked={agencyEcrUploaded} onChange={(e) => setAgencyEcrUploaded(e.target.checked)} />
                        <span>Monthly EPF/ESIC ECR</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setAgencyNoShows((n) => (n === 0 ? 1 : 0))}
                        className="min-h-11 px-3 border border-[#CBD5E1] rounded bg-white font-medium hover:bg-[#F1F5F9]"
                      >
                        No-Shows (last 10): {agencyNoShows}
                      </button>
                    </div>
                  </div>

                  {activeCrewRows.length === 0 ? (
                    <p className="text-xs text-[#64748B] py-6 text-center border border-dashed border-[#CBD5E1] rounded">
                      No crew assigned yet. Click <strong>Assign Crew</strong> to populate {headcount.requested} synthetic crew slots.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-[#E2E8F0] rounded">
                      <table className="w-full min-w-[600px] text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569] font-semibold">
                            <th className="py-2 px-3">Code</th>
                            <th className="py-2 px-3">Synthetic Crew</th>
                            <th className="py-2 px-3">Role</th>
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-3">Replaces</th>
                            <th className="py-2 px-3 text-right">Wage</th>
                            <th className="py-2 px-3 text-right">Worker Fee</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9]">
                          {activeCrewRows.map((c) => (
                            <tr key={c.id} className={c.status === 'NO_SHOW' ? 'bg-[#FFFBEB]/70' : c.status === 'REPLACED' ? 'bg-[#F8FAFC] text-[#64748B]' : ''}>
                              <td className="py-2 px-3 font-mono font-semibold">{c.workerCode}</td>
                              <td className="py-2 px-3">{c.displayName}</td>
                              <td className="py-2 px-3">{c.roleLabel}</td>
                              <td className="py-2 px-3 font-mono font-semibold">{c.status}</td>
                              <td className="py-2 px-3 font-mono text-xs">{c.replacesId ? c.replacesId.split('-').slice(-2).join('-') : '—'}</td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">{formatINR(c.wagePaise, 0)}</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-[#15803D]">₹0</td>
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
                <div className="lg:col-span-5 mx-auto w-full max-w-[390px] bg-white border-2 border-[#0F172A] rounded-2xl overflow-hidden shadow-sm">
                  <div className="bg-[#0F172A] text-white px-4 py-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold min-w-0 truncate">
                        <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{wText.appTitle}</span>
                      </span>
                      <span className="font-mono text-[#86EFAC] whitespace-nowrap shrink-0">{wText.feeBadge}</span>
                    </div>
                    <div
                      role="group"
                      aria-label="Worker app language"
                      data-testid="worker-lang-toggle"
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="text-[11px] text-[#94A3B8]">Language</span>
                      <div className="inline-flex items-center rounded border border-[#334155] bg-[#1E293B] p-0.5 gap-0.5">
                        {(['EN', 'TE', 'HI'] as const).map((code) => (
                          <button
                            key={code}
                            type="button"
                            aria-pressed={workerLang === code}
                            onClick={() => setWorkerLang(code)}
                            className={`min-h-11 min-w-11 px-2.5 py-1 rounded text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA] ${
                              workerLang === code
                                ? 'bg-[#1D4ED8] text-white'
                                : 'text-[#CBD5E1] hover:text-white'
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
                  <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-[#0F172A] uppercase">Agency Compliance &amp; Faster-Pay Tier</h4>
                        <p className="text-xs text-[#64748B]">CLRA licence + monthly ECR challan unlocks Gold 7-day SLA &amp; waterfall priority.</p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded text-xs font-mono font-semibold ${
                          agencyTier.tier === 'GOLD'
                            ? 'bg-[#DCFCE7] text-[#14532D]'
                            : agencyTier.tier === 'STANDARD'
                            ? 'bg-[#FEF3C7] text-[#92400E]'
                            : 'bg-[#FEE2E2] text-[#991B1B]'
                        }`}
                      >
                        {agencyTier.tier} · {agencyTier.fasterPaySlaDays ? `${agencyTier.fasterPaySlaDays}d SLA` : 'PAYOUT HOLD'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 text-xs">
                      <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[#CBD5E1] rounded bg-white">
                        <input type="checkbox" checked={agencyClraActive} onChange={(e) => setAgencyClraActive(e.target.checked)} />
                        <span>Active CLRA Licence</span>
                      </label>
                      <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[#CBD5E1] rounded bg-white">
                        <input type="checkbox" checked={agencyEcrUploaded} onChange={(e) => setAgencyEcrUploaded(e.target.checked)} />
                        <span>Monthly EPF/ESIC ECR</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setAgencyNoShows((n) => (n === 0 ? 1 : 0))}
                        className="min-h-11 px-3 border border-[#CBD5E1] rounded bg-white font-medium hover:bg-[#F1F5F9]"
                      >
                        No-Shows (last 10): {agencyNoShows}
                      </button>
                    </div>
                  </div>

                  {activeCrewRows.length === 0 ? (
                      <div className="text-center py-8 space-y-2">
                        <p className="text-xs text-[#64748B]">No shifts assigned yet. Assign crew in Flow 2 or jump to E2E Step #2.</p>
                        <button
                          type="button"
                          onClick={() => runE2EStep(2)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D4ED8] rounded min-h-11"
                        >
                          Jump to 20 Assigned
                        </button>
                      </div>
                    ) : (
                      <>
                        <div>
                          <label htmlFor="wf-worker-select" className="text-xs font-semibold text-[#64748B] uppercase">
                            Select Synthetic Worker
                          </label>
                          <select
                            id="wf-worker-select"
                            value={selectedWorker?.id ?? ''}
                            onChange={(e) => setSelectedCrewId(e.target.value)}
                            className="mt-1 w-full text-xs border border-[#CBD5E1] rounded px-2.5 py-2 bg-white"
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
                            <div className="p-3 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] space-y-2 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[#1E3A8A]">OpenMaps Gate Geofence (250m)</span>
                                <span className={`font-mono font-semibold ${geofenceCheck.allowed ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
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
                                      gpsDistanceMode === m ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]' : 'bg-white text-[#334155] border-[#CBD5E1]'
                                    }`}
                                  >
                                    {m === 'INSIDE' ? 'GPS 38m (OK)' : m === 'OUTSIDE' ? 'GPS 2.3km' : m === 'WEAK' ? 'Weak GPS 120m' : 'Basement QR'}
                                  </button>
                                ))}
                              </div>
                              {gpsDistanceMode === 'QR_TOKEN' && (
                                <label className="inline-flex items-center gap-2 min-h-11 text-xs text-[#1E293B]">
                                  <input
                                    type="checkbox"
                                    checked={serverQrTokenVerified}
                                    onChange={(e) => setServerQrTokenVerified(e.target.checked)}
                                  />
                                  <span>Server-verified gate QR token (anti-spoof)</span>
                                </label>
                              )}
                              <div className="text-[#334155]">
                                {geofenceCheck.reason ?? `Distance: ${geofenceCheck.distanceMeters ?? 0}m from service gate (OpenFreeMap / OSM · ₹0 API cost).`}
                              </div>
                              <label className="inline-flex items-center gap-2 min-h-11 pt-1 border-t border-[#BFDBFE] text-xs text-[#1E293B]">
                                <input type="checkbox" checked={dpdpConsentChecked} onChange={(e) => setDpdpConsentChecked(e.target.checked)} />
                                <span>DPDP Act 2023 consent recorded (masked last-4 only)</span>
                              </label>
                            </div>

                            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1 text-xs">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-[#0F172A]">{selectedWorker.displayName}</span>
                                <span className="font-mono font-semibold text-[#1D4ED8]">{selectedWorker.status}</span>
                              </div>
                              <div className="text-[#475569]">{selectedWorker.roleLabel} · Wage: {formatINR(selectedWorker.wagePaise, 0)}</div>
                              <div className="text-[#475569] flex items-center justify-between">
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" aria-hidden="true" />
                                  Overtime: <strong>{selectedWorker.overtimeMinutes} min</strong>
                                </span>
                                <span className="text-[#15803D] font-semibold">{wText.softwareFeeLine}</span>
                              </div>
                              <div className="text-xs text-[#64748B] font-mono">
                                Confirmed: {selectedWorker.workerConfirmed ? 'YES' : 'NO'}
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'ACCEPT'))}
                                className="py-2 text-xs font-medium border border-[#CBD5E1] rounded bg-white hover:bg-[#F8FAFC] min-h-11"
                              >
                                Accept Shift
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'DECLINE'))}
                                className="py-2 text-xs font-medium border border-[#FECACA] text-[#B91C1C] rounded bg-[#FEF2F2] hover:bg-[#FEE2E2] min-h-11"
                              >
                                Decline Shift
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'CLOCK_IN'))}
                                className="py-2 text-xs font-medium text-white bg-[#0F172A] rounded hover:bg-[#1E293B] min-h-11"
                              >
                                {wText.checkIn}
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'CLOCK_OUT'))}
                                className="py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded hover:bg-[#1E40AF] min-h-11"
                              >
                                {wText.checkOut}
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'ADD_OVERTIME'))}
                                className="py-2 text-xs font-medium border border-[#CBD5E1] rounded bg-white hover:bg-[#F8FAFC] min-h-11"
                              >
                                +30m Overtime
                              </button>
                              <button
                                type="button"
                                onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'CONFIRM'))}
                                className="py-2 text-xs font-medium text-white bg-[#15803D] rounded hover:bg-[#166534] min-h-11"
                              >
                                Confirm Hours
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => applyResult(performWorkerShiftAction(state, selectedWorker.id, 'VERIFY'))}
                              className="w-full py-2 text-xs font-medium text-[#14532D] border border-[#86EFAC] bg-[#F0FDF4] rounded hover:bg-[#DCFCE7] min-h-11"
                            >
                              Supervisor Verify Shift (Independent Reviewer)
                            </button>

                            <div className="pt-2 border-t border-[#E2E8F0] space-y-2">
                              <input
                                aria-label="Dispute reason"
                                value={disputeReason}
                                onChange={(e) => setDisputeReason(e.target.value)}
                                className="w-full text-xs border border-[#CBD5E1] rounded px-2.5 py-1.5"
                                placeholder="Reason for attendance dispute"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  applyResult(
                                    performWorkerShiftAction(state, selectedWorker.id, 'DISPUTE', { reason: disputeReason })
                                  )
                                }
                                className="w-full py-2 text-xs font-medium text-[#78350F] border border-[#FDE68A] bg-[#FFFBEB] rounded hover:bg-[#FEF3C7] min-h-11"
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

                <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#0F172A]">Shift Verification Summary</h3>
                    <button
                      type="button"
                      disabled={uiState === 'offline' || activeCrewRows.length === 0}
                      onClick={() => activeBooking && applyResult(verifyAllActiveAttendance(state, activeBooking.id))}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-[#15803D] rounded hover:bg-[#166534] disabled:opacity-40 min-h-11"
                    >
                      Verify All Active Shifts
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded">
                      <div className="text-[#64748B]">Arrived</div>
                      <div className="text-lg font-mono font-semibold text-[#0F172A]">{headcount.arrivedCount}</div>
                    </div>
                    <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded">
                      <div className="text-[#64748B]">Verified</div>
                      <div className="text-lg font-mono font-semibold text-[#15803D]">{headcount.verifiedCount}</div>
                    </div>
                    <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded">
                      <div className="text-[#64748B]">Disputed</div>
                      <div className="text-lg font-mono font-semibold text-[#B45309]">{headcount.disputedCount}</div>
                    </div>
                    <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded">
                      <div className="text-[#64748B]">Total OT (min)</div>
                      <div className="text-lg font-mono font-semibold text-[#0F172A]">{headcount.overtimeMinutesTotal}</div>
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
                  <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-[#0F172A]">Worker Shift Passport &amp; Shift-Flex</h4>
                        <p className="text-xs text-[#64748B]">₹0 Worker Fee · Zero forced minimums · Appeal before downgrade</p>
                      </div>
                      <span className="inline-flex items-center px-2.5 py-1 rounded text-xs font-semibold border bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]">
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
                              ? 'bg-[#0F172A] text-white border-[#0F172A]'
                              : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div className="p-3 rounded bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span>
                        <strong className="text-[#0F172A]">{passportEval.badgeLabel}</strong> · Priority window:{' '}
                        <span className="font-mono">{passportEval.priorityWindowMinutes}m</span>
                        {passportEval.protectedStarterSlotSharePct > 0
                          ? ` · Protected starter share: ${passportEval.protectedStarterSlotSharePct}%`
                          : ''}
                      </span>
                      <span className="font-mono text-[#15803D]">Fee: ₹0 · Fines: Disabled</span>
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
                            ? 'bg-[#15803D] text-white border-[#15803D]'
                            : 'bg-white text-[#475569] border-[#CBD5E1]'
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
                        className="min-h-11 px-3 py-1.5 rounded border border-[#CBD5E1] bg-white text-[#0F172A] font-medium hover:bg-[#F8FAFC]"
                      >
                        Advance T-24h / T-3h ({flexState})
                      </button>
                    </div>

                    <div className="p-3 rounded border border-[#E2E8F0] bg-white space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F172A]">Event Reliability Standby Quote (20-worker banquet)</span>
                        <div className="flex flex-wrap gap-1.5">
                          {(['STANDARD', 'PROTECTED', 'CRITICAL'] as const).map((tier) => (
                            <button
                              key={tier}
                              type="button"
                              onClick={() => setReliabilityTier(tier)}
                              className={`min-h-11 px-2.5 py-1 rounded border font-medium ${
                                reliabilityTier === tier
                                  ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                                  : 'bg-white text-[#475569] border-[#CBD5E1]'
                              }`}
                            >
                              {tier}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 text-[#475569] font-mono">
                        <span>
                          {standbyQuote.customQuoteRequired
                            ? 'Custom SLA quote required (hotel-funded)'
                            : standbyQuote.standbyWorkers === 0
                              ? 'Best-effort replacement · ₹0 standby buffer'
                              : `${standbyQuote.standbyWorkers} standby x ${standbyQuote.standbyHours}h = ${formatINR(standbyQuote.standbyCostExGstPaise, 0)} ex-GST (${formatINR(standbyQuote.totalStandbyInclGstPaise, 2)} incl. 18% GST)`}
                        </span>
                        <span className="text-[#15803D]">Day-1: ₹0 Worker · Hotel-funded</span>
                      </div>
                    </div>
                  </div>

                  {/* V14.18 In-App Protected Chat (commGuard.ts DLP Scrubber Preview) */}
                  <div className="p-3.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-[#0F172A]">In-App Protected Chat</h4>
                        <p className="text-xs text-[#64748B]">
                          Live DLP redaction for phones, UPI handles, emails &amp; off-app links. Zero wage penalties.
                        </p>
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold px-2.5 py-1 rounded border whitespace-nowrap ${
                          chatPolicy === 'MASKED_RELAY_ALLOWED'
                            ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A]'
                            : 'bg-[#F1F5F9] border-[#CBD5E1] text-[#334155]'
                        }`}
                      >
                        {chatPolicy}
                      </span>
                    </div>

                    <div className="space-y-2 text-xs">
                      <label className="block">
                        <span className="font-medium text-[#475569]">Draft message (try phone or @ybl handle)</span>
                        <input
                          type="text"
                          value={chatDraft}
                          onChange={(e) => setChatDraft(e.target.value)}
                          className="mt-1 w-full min-h-11 px-3 py-2 border border-[#CBD5E1] rounded bg-white text-xs"
                        />
                      </label>
                      <div className="p-2.5 rounded border border-[#E2E8F0] bg-white space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[#475569]">Sanitized output:</span>
                          <span
                            className={`font-mono font-semibold ${
                              !chatScan.ok || chatScan.leakBlocked ? 'text-[#B91C1C]' : 'text-[#15803D]'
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
                          <div role="alert" className="text-[#B91C1C] font-medium">
                            Message rejected ({chatScan.reason ?? 'INVALID_MESSAGE'} · {chatScan.codePointLength}/2000 code points). Enter valid non-empty text without NUL bytes.
                          </div>
                        ) : (
                          <div className="font-mono text-[#0F172A] break-words">{chatScan.sanitizedText}</div>
                        )}
                      </div>
                    </div>

                    {sosTriggered && (
                      <div
                        role="alert"
                        className="p-2.5 rounded border border-[#FECACA] bg-[#FEF2F2] text-xs text-[#991B1B] flex flex-wrap items-center justify-between gap-2"
                      >
                        <span>
                          <strong>SOS Safety Escalation Active:</strong> Routed to Human Safety Desk (zero wage or rating penalty; audit leak history preserved: {chatLeakCount}).
                        </span>
                        <button
                          type="button"
                          onClick={() => setSosTriggered(false)}
                          className="min-h-11 px-3 py-1 rounded border border-[#FCA5A5] bg-white text-[#991B1B] font-medium"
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
                              ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                              : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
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
                        className="min-h-11 px-3 py-1.5 rounded border border-[#0F172A] bg-[#0F172A] text-white font-medium disabled:opacity-40 disabled:cursor-not-allowed"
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
                <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#0F172A]">Record Gate Paper Sheet</h3>
                    <span className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${uiState === 'offline' ? 'text-[#B45309]' : 'text-[#15803D]'}`}>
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
                      className="w-full border border-[#CBD5E1] rounded px-2.5 py-2 font-mono"
                    />
                    <input
                      aria-label="Paper headcount"
                      type="number"
                      min={0}
                      max={200}
                      value={paperCount}
                      onChange={(e) => setPaperCount(Number(e.target.value))}
                      className="w-full border border-[#CBD5E1] rounded px-2.5 py-2 font-mono"
                    />
                    <input
                      aria-label="Paper note"
                      value={paperNote}
                      onChange={(e) => setPaperNote(e.target.value)}
                      placeholder="Note from signed gate register"
                      className="w-full border border-[#CBD5E1] rounded px-2.5 py-2"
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
                      className="w-full py-2 font-medium text-white bg-[#0F172A] rounded hover:bg-[#1E293B] min-h-11"
                    >
                      Queue Offline Record Locally
                    </button>
                  </div>

                  <div className="pt-3 border-t border-[#F1F5F9] space-y-2 text-xs">
                    <div className="text-xs font-semibold text-[#64748B] uppercase">Quick Test Scenarios</div>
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
                        className="px-2.5 py-1.5 border border-[#CBD5E1] rounded bg-[#F8FAFC] hover:bg-white min-h-11"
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
                        className="px-2.5 py-1.5 border border-[#FDE68A] bg-[#FFFBEB] text-[#78350F] rounded hover:bg-[#FEF3C7] min-h-11"
                      >
                        Queue Conflicting Edit
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => applyResult(syncOfflinePaperQueue(state, uiState === 'offline'))}
                    className="w-full py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded hover:bg-[#1E40AF] min-h-11"
                  >
                    Simulate Reconnect &amp; Sync Queue
                  </button>
                </div>

                <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#0F172A]">Offline Sync Queue ({state.offlineQueue.length})</h3>
                    <span className="font-mono text-xs text-[#64748B]">Server refs: {state.serverSyncedRefs.length}</span>
                  </div>
                  <div className="divide-y divide-[#E2E8F0]">
                    {state.offlineQueue.map((item) => (
                      <div key={item.id} className="p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="font-mono font-semibold text-[#0F172A]">
                            {item.paperRef} · {item.headcount} crew ·{' '}
                            <span
                              className={
                                item.syncStatus === 'SYNCED'
                                  ? 'text-[#15803D]'
                                  : item.syncStatus === 'DUPLICATE_SKIPPED'
                                  ? 'text-[#475569]'
                                  : item.syncStatus === 'CONFLICT'
                                  ? 'text-[#B91C1C]'
                                  : 'text-[#B45309]'
                              }
                            >
                              {item.syncStatus}
                            </span>
                          </div>
                          <div className="text-[#475569] mt-0.5">{item.note}</div>
                          <div className="font-mono text-xs text-[#64748B] mt-0.5">
                            Key: {item.idempotencyKey} · SHA-256: {item.payloadFingerprint.slice(0, 14)}…
                          </div>
                        </div>
                        {item.syncStatus === 'CONFLICT' && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => applyResult(resolveOfflinePaperConflict(state, item.id, 'KEEP_SERVER'))}
                              className="px-2.5 py-1 border border-[#CBD5E1] bg-white rounded hover:bg-[#F8FAFC] min-h-11"
                            >
                              Keep Server
                            </button>
                            <button
                              type="button"
                              onClick={() => applyResult(resolveOfflinePaperConflict(state, item.id, 'KEEP_PAPER_V2'))}
                              className="px-2.5 py-1 text-white bg-[#0F172A] rounded hover:bg-[#1E293B] min-h-11"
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
                  <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
                    <h3 className="text-sm font-semibold text-[#0F172A]">Simulated Adjustment / Receipt</h3>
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
                        className="w-full border border-[#CBD5E1] rounded px-2.5 py-2 bg-white"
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
                        className="w-full border border-[#CBD5E1] rounded px-2.5 py-2 font-mono"
                      />
                      <input
                        aria-label="Adjustment note"
                        value={adjNote}
                        onChange={(e) => setAdjNote(e.target.value)}
                        placeholder="Note (formula chars like = + - @ are neutralized in CSV)"
                        className="w-full border border-[#CBD5E1] rounded px-2.5 py-2"
                      />
                      <button
                        type="submit"
                        disabled={uiState === 'offline'}
                        className="w-full min-h-11 py-2 font-medium text-white bg-[#0F172A] rounded hover:bg-[#1E293B] disabled:opacity-40"
                      >
                        Record Simulated Adjustment
                      </button>
                    </form>
                    <p className="text-xs text-[#64748B]">
                      Tip: Enter a note starting with <span className="font-mono">=SUM(A1)</span> to verify RFC-4180 formula neutralization in the CSV preview.
                    </p>

                    {/* GST Tax Split Preview + SAC 9985 + Referral Credit Checker */}
                    <div className="pt-3 border-t border-[#E2E8F0] space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F172A] uppercase">GST Invoice Split (SAC 9985)</span>
                        <button
                          type="button"
                          onClick={() => setIsInterStateGst((v) => !v)}
                          className="min-h-11 px-3 border border-[#CBD5E1] rounded bg-[#F8FAFC] font-medium"
                        >
                          {isInterStateGst ? 'Inter-State (IGST 18%)' : 'Intra-State (CGST 9% + SGST 9%)'}
                        </button>
                      </div>
                      <div className="font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded p-3 space-y-1">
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

                      <div className="pt-2 border-t border-[#E2E8F0] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#0F172A]">Renewal-Only Referral Credit</span>
                          <span className={`font-mono font-semibold ${referralCheck.eligible ? 'text-[#15803D]' : 'text-[#B45309]'}`}>
                            {referralCheck.eligible ? `ELIGIBLE (${formatINR(referralCheck.creditPaise, 0)})` : 'LOCKED'}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <label className="inline-flex items-center gap-2 min-h-11 px-2 border border-[#CBD5E1] rounded bg-white">
                            <input type="checkbox" checked={refPaid} onChange={(e) => setRefPaid(e.target.checked)} />
                            <span>Invoice paid</span>
                          </label>
                          <input
                            aria-label="Referred hotel active days"
                            type="number"
                            min={0}
                            value={refDays}
                            onChange={(e) => setRefDays(Number(e.target.value))}
                            className="w-24 min-h-11 border border-[#CBD5E1] rounded px-2 font-mono"
                          />
                          <span className="self-center text-[#64748B]">days active (min 90)</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                    <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-[#0F172A]">Tally / Zoho CSV Export (Formula-Neutralized)</h3>
                        <div className="text-xs text-[#64748B]">Exports: {state.csvExportedCount} · Worker fee column fixed at 0.00</div>
                      </div>
                      <button
                        type="button"
                        onClick={handleDownloadCsv}
                        className="inline-flex items-center gap-1.5 px-3 min-h-11 min-h-11 py-2 text-xs font-medium text-white bg-[#15803D] rounded hover:bg-[#166534]"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download CSV</span>
                      </button>
                    </div>
                    <pre className="p-4 text-xs font-mono leading-relaxed text-[#1E293B] bg-[#F8FAFC] overflow-x-auto max-h-[260px]">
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
        <footer className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
            OpenAPI Mapping:
          </span>
          {mappedOps.map((m) => (
            <span key={m.action} className="text-[#475569]">
              {m.action} → <span className="font-mono font-semibold text-[#1D4ED8]">{m.operationId}</span>
            </span>
          ))}
        </footer>
      ) : (
        <footer className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
            Hotel-ready banquet staffing walkthrough
          </span>
          <span>Synthetic demo · Zero live charges · Zero personal data · ₹0 worker fee</span>
        </footer>
      )}
    </div>
  );
}
