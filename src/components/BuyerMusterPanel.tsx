import { featureText } from '../i18n/featureLocales';
import { legacyLocale } from '../i18n/localeLoader';
import { useFeatureText } from '../i18n/useFeatureText';
/**
 * B13 + Wave V4-08E.2 (2/2) — Live Attendance Summary & Venue Coverage Panel
 *
 * Security & Honesty Invariants:
 *   - Light Mode `--ao-*` CSS variables only (zero raw hexes, zero dark classes, zero banned utilities).
 *   - Zero browser storage APIs: all session and muster state stays strictly in React memory.
 *   - Fetches live PG16 data via `credentials: 'include'` + `AbortController` + 15s visibility-aware polling.
 *   - "Unknown is not zero": missing feeds, unmapped zones (`venueConfigId === null`), `replacementEta === null`,
 *     and `financeClose === null` are never coerced to zero or fake values.
 *   - M3 k >= 5 privacy: `SUPPRESSED` and density buckets (`<5`, `5-9`, `10-14`, `15+`) render band-only strings.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useFeatureCopy } from '../i18n/useFeatureText';
import { useI18n, type SupportedLang, type UiLocale } from '../i18n';
import {
  LIVE_BADGE_LABEL,
  OFFLINE_BADGE_LABEL,
  isAuthoritativeShiftId,
  listShiftAlerts,
  listStandbyPool,
  updateShiftAlertStatus,
  type PilotOpsMode,
  type ShiftAlertRecord,
  type StandbyPoolRecord,
} from '../domain/pilotOpsClient';
import {
  containsRawPiiInNotes,
  createFinanceShiftClose,
  listFinanceShiftCloses,
  type FinanceShiftCloseRecord,
  type ShiftCloseStatus,
} from '../domain/waveBClient';
import {
  fetchBookingAttendanceSummary,
  fetchVenuesCoverage,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientAttendanceSummaryFinanceClose,
  type ClientAttendanceSummaryRoleRow,
  type ClientUserRole,
  type ClientVenueCoverageBand,
  type ClientVenueCoverageItem,
} from '../domain/productApiClient';
import {
  ArrivalRadialRing,
  Button,
  StatusPill,
  SurfaceCard,
  VenueScheduleGantt,
  type GanttBarTone,
  type GanttShiftBarInput,
  type StatusPillTone,
} from '../ui';

export interface MusterRoleRow {
  roleCode: string;
  roleLabel: string;
  committed: number;
  arrived: number;
  replacementEta: string | null;
  updatedAt: string;
}

export interface BuyerMusterPanelProps {
  rows?: readonly MusterRoleRow[];
  scheduleRows?: readonly GanttShiftBarInput[];
  isAuthenticated?: boolean;
  snapshotLabel?: string;
  authToken?: string | null;
  bookingId?: string | null;
  authUserRole?: ClientUserRole | null;
  onSelectBooking?: (bookingId: string) => void;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

const ATTENDANCE_POLL_INTERVAL_MS = 15_000;
const COVERAGE_WINDOW_BACK_DAYS = 1;
const COVERAGE_WINDOW_FORWARD_DAYS = 7;

const COVERAGE_BAND_TONE: Record<ClientVenueCoverageBand, StatusPillTone> = {
  UNKNOWN: 'neutral',
  SUPPRESSED: 'neutral',
  FULL: 'success',
  HIGH: 'petrol',
  PARTIAL: 'warn',
  LOW: 'danger',
};

const LOCALE_BY_LANG: Record<UiLocale, string> = {
  en: 'en-IN',
  te: 'te-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  kn: 'kn-IN',
};

const COVERAGE_BAND_LABELS: Record<SupportedLang, Record<ClientVenueCoverageBand, string>> = {
  en: {
    UNKNOWN: 'Unknown',
    SUPPRESSED: 'Privacy-protected (<5)',
    FULL: 'Full (100%+)',
    HIGH: 'High (80–99%)',
    PARTIAL: 'Partial (50–79%)',
    LOW: 'Low (<50%)',
  },
  te: {
    UNKNOWN: 'తెలియదు (Unknown)',
    SUPPRESSED: 'గోప్యత రక్షితం (<5)',
    FULL: 'పూర్తి (100%+)',
    HIGH: 'అధికం (80–99%)',
    PARTIAL: 'పాక్షికం (50–79%)',
    LOW: 'తక్కువ (<50%)',
  },
  hi: {
    UNKNOWN: 'अज्ञात (Unknown)',
    SUPPRESSED: 'गोपनीयता रक्षित (<5)',
    FULL: 'पूर्ण (100%+)',
    HIGH: 'उच्च (80–99%)',
    PARTIAL: 'आंशिक (50–79%)',
    LOW: 'कम (<50%)',
  },
};

interface MusterCopy {
  hospitalityRoleFallback: string;
  unavailableShort: string;
  previewSnapshot: string;
  commandPrefix: string;
  statusLoading: string;
  statusUnavailable: string;
  onTrack: string;
  gapPrefix: string;
  covered: string;
  syncing: string;
  refreshLive: string;
  liveSelectEvent: string;
  liveAlertsPreview: string;
  summaryFailedPrefix: string;
  coverageFailedPrefix: string;
  retry: string;
  retrySync: string;
  stalePrefix: string;
  staleSuffix: string;
  unknownNotZeroBanner: string;
  unknownNotZeroShort: string;
  allRolesLabel: string;
  pipelineOffered: string;
  pipelineAccepted: string;
  pipelinePresent: string;
  pipelineCompleted: string;
  closeLabel: string;
  seatsUnit: string;
  evidenceVerified: string;
  evidenceUnverified: string;
  noFinanceCloseYet: string;
  verifiedArrivalsHeading: string;
  crewArrivalRateAria: string;
  staffingCoverageHeading: string;
  rolesUnit: string;
  liveCoverageHeading: string;
  liveCoverageDesc: string;
  windowDaysSuffix: string;
  mappedVenueFallback: string;
  zonePrefix: string;
  unmappedZoneText: string;
  committedLabel: string;
  assignedBandLabel: string;
  arrivedBandLabel: string;
  shortfallBandLabel: string;
  m3PrivacyActive: string;
  noCoverageBookings: string;
  inspectingMuster: string;
  loadMuster: string;
  ganttTitle: string;
  timeIntervalsHeading: string;
  allRolesCovered: string;
  unknownEta: string;
  liveAlertsHeading: string;
  alertsSuffix: string;
  signInRequired: string;
  signInForAlerts: string;
  noOpenAlerts: string;
  acknowledge: string;
  resolve: string;
  standbyPoolHeading: string;
  refreshPool: string;
  refreshing: string;
  retrying: string;
  readOnly: string;
  signInForStandby: string;
  standbyLoadErrorFallback: string;
  noStandbyConfigured: string;
  shiftCloseHeading: string;
  shiftCloseDescSynced: string;
  shiftCloseDescPending: string;
  livePrefix: string;
  disabledDemoBooking: string;
  demoCloseNote: string;
  approvedHeadcountLabel: string;
  approvedHeadcountPlaceholder: string;
  statusLabel: string;
  notesLabel: string;
  notesPlaceholder: string;
  submitting: string;
  recordShiftClose: string;
  errNeedBooking: string;
  errAdminOnlyApprove: string;
  errEmptyHeadcount: string;
  errInvalidHeadcount: string;
  errNotesTooLong: string;
  errNotesPii: string;
  closeSuccessLabel: string;
  headcountUnit: string;
  refPrefix: string;
  positionsNeedStandbySingular: string;
  positionsNeedStandbyPlural: string;
}

const MUSTER_COPY: Record<SupportedLang, MusterCopy> = {
  en: {
    hospitalityRoleFallback: 'Hospitality Role',
    unavailableShort: 'Unavailable',
    previewSnapshot: 'Preview snapshot',
    commandPrefix: 'Hotel Buyer · Command',
    statusLoading: 'Loading…',
    statusUnavailable: '○ Data unavailable',
    onTrack: 'On Track',
    gapPrefix: 'Gap',
    covered: 'Covered',
    syncing: 'Syncing…',
    refreshLive: 'Refresh Live',
    liveSelectEvent: 'LIVE · Select event or awaiting feed',
    liveAlertsPreview: 'LIVE ALERTS · Headcounts preview',
    summaryFailedPrefix: 'Data unavailable — attendance summary request failed',
    coverageFailedPrefix: 'Data unavailable — venue coverage feed failed',
    retry: 'Retry',
    retrySync: 'Retry Sync',
    stalePrefix: 'Background 15s refresh interrupted',
    staleSuffix: 'showing last verified snapshot.',
    unknownNotZeroBanner:
      'Unknown is not zero — awaiting verified attendance feed. Preview muster numbers are never loaded into authenticated sessions; enter verified headcount explicitly before recording Shift Close.',
    unknownNotZeroShort: 'Unknown is not zero — awaiting verified attendance feed.',
    allRolesLabel: 'All roles',
    pipelineOffered: 'Offered',
    pipelineAccepted: 'Accepted',
    pipelinePresent: 'On-Floor Present',
    pipelineCompleted: 'Completed',
    closeLabel: 'Close',
    seatsUnit: 'seats',
    evidenceVerified: 'Evidence verified',
    evidenceUnverified: 'Unverified evidence',
    noFinanceCloseYet: 'No finance shift close recorded yet',
    verifiedArrivalsHeading: 'Verified Arrivals',
    crewArrivalRateAria: 'Crew arrival rate',
    staffingCoverageHeading: 'Staffing Coverage',
    rolesUnit: 'roles',
    liveCoverageHeading: 'Live Venue Coverage (Privacy Band-Protected)',
    liveCoverageDesc:
      'Worker counts under 5 are privacy-suppressed to band labels (<5). Unmapped zones display Unknown.',
    windowDaysSuffix: 'd window',
    mappedVenueFallback: 'Mapped Venue',
    zonePrefix: 'Zone',
    unmappedZoneText: 'Unmapped zone (no geofence config)',
    committedLabel: 'Committed',
    assignedBandLabel: 'Assigned band',
    arrivedBandLabel: 'Arrived band',
    shortfallBandLabel: 'Shortfall band',
    m3PrivacyActive: 'Privacy protection active (<5 workers)',
    noCoverageBookings: 'No bookings in selected coverage window.',
    inspectingMuster: 'Inspecting Muster',
    loadMuster: 'Load Muster',
    ganttTitle: 'Venue crew coverage (4 PM – 12 AM IST)',
    timeIntervalsHeading: 'Time Intervals & Uncovered Gaps',
    allRolesCovered: 'All roles covered',
    unknownEta: 'Unknown ETA',
    liveAlertsHeading: 'Live Worker Shift Alerts',
    alertsSuffix: 'alerts',
    signInRequired: 'Sign-in required',
    signInForAlerts:
      'Sign in with an active buyer session to receive real-time running late and SOS swap alerts.',
    noOpenAlerts: 'No open shift alerts recorded.',
    acknowledge: 'Acknowledge',
    resolve: 'Resolve',
    standbyPoolHeading: 'Standby Replacement Pool',
    refreshPool: 'Refresh Pool',
    refreshing: 'Refreshing…',
    retrying: 'Retrying…',
    readOnly: 'Read-only',
    signInForStandby:
      'Sign in with an active buyer session to view standby crew availability and dispatch replacements.',
    standbyLoadErrorFallback: 'Unable to load standby pool — retry',
    noStandbyConfigured: 'No standby pool entries configured.',
    shiftCloseHeading: 'Append-only Shift Close Record',
    shiftCloseDescSynced:
      'Append-only Shift Close Record — synced with verified attendance totals. Buyers and agencies may submit or dispute; only Admin may approve FINANCE_APPROVED.',
    shiftCloseDescPending:
      'Append-only Shift Close Record (headcount lock pending live attendance feed). Buyers and agencies may submit or dispute; only Admin may approve FINANCE_APPROVED.',
    livePrefix: 'LIVE',
    disabledDemoBooking: 'DISABLED — demo booking',
    demoCloseNote:
      'Finance shift close is disabled on demo bookings. Sign in and select a live booking UUID in Product Shell to submit an append-only close record.',
    approvedHeadcountLabel: 'Approved Headcount',
    approvedHeadcountPlaceholder: 'Enter verified count',
    statusLabel: 'Status',
    notesLabel: 'Notes (no phone/PAN/Aadhaar)',
    notesPlaceholder: 'e.g. Gate 2 tally matched muster',
    submitting: 'Submitting…',
    recordShiftClose: 'Record Shift Close',
    errNeedBooking:
      'Select an authoritative booking UUID while signed in to submit a live finance shift close.',
    errAdminOnlyApprove: 'Only ADMIN may approve FINANCE_APPROVED shift closes.',
    errEmptyHeadcount:
      'Enter an explicit verified headcount (0–10,000) before recording Shift Close.',
    errInvalidHeadcount: 'Approved headcount must be a whole number between 0 and 10,000.',
    errNotesTooLong: 'Notes must be 300 characters or fewer.',
    errNotesPii: 'Remove raw phone numbers, Aadhaar, or PAN identifiers from notes.',
    closeSuccessLabel: 'Recorded',
    headcountUnit: 'headcount',
    refPrefix: 'ref',
    positionsNeedStandbySingular: 'position requires standby fill',
    positionsNeedStandbyPlural: 'positions require standby fill',
  },
  te: {
    hospitalityRoleFallback: 'ఆతిథ్య పాత్ర',
    unavailableShort: 'అందుబాటులో లేదు',
    previewSnapshot: 'ప్రివ్యూ స్నాప్‌షాట్',
    commandPrefix: 'హోటల్ కొనుగోలుదారు · కమాండ్',
    statusLoading: 'లోడ్ అవుతోంది…',
    statusUnavailable: '○ డేటా అందుబాటులో లేదు',
    onTrack: 'సమయానికి ఉన్నారు',
    gapPrefix: 'లోటు',
    covered: 'పూర్తయింది',
    syncing: 'సింక్ అవుతోంది…',
    refreshLive: 'లైవ్ రిఫ్రెష్',
    liveSelectEvent: 'LIVE · ఈవెంట్ ఎంచుకోండి లేదా ఫీడ్ కోసం వేచి ఉంది',
    liveAlertsPreview: 'LIVE అలర్ట్‌లు · హెడ్‌కౌంట్ ప్రివ్యూ',
    summaryFailedPrefix: 'డేటా అందుబాటులో లేదు — హాజరు సారాంశ అభ్యర్థన విఫలమైంది',
    coverageFailedPrefix: 'డేటా అందుబాటులో లేదు — వేదిక కవరేజ్ ఫీడ్ విఫలమైంది',
    retry: 'మళ్లీ ప్రయత్నించండి',
    retrySync: 'సింక్ మళ్లీ ప్రయత్నించండి',
    stalePrefix: 'బ్యాక్‌గ్రౌండ్ 15s రిఫ్రెష్ అంతరాయం',
    staleSuffix: 'చివరిగా ధృవీకరించబడిన స్నాప్‌షాట్ చూపబడుతోంది.',
    unknownNotZeroBanner:
      'తెలియదు అంటే సున్నా కాదు — ధృవీకరించిన హాజరు ఫీడ్ కోసం వేచి ఉంది. ప్రివ్యూ సంఖ్యలు సైన్-ఇన్ చేసిన సెషన్‌లో లోడ్ కావు; షిఫ్ట్ క్లోజ్ నమోదు చేయడానికి ముందు ధృవీకరించిన సంఖ్యను స్పష్టంగా నమోదు చేయండి.',
    unknownNotZeroShort: 'తెలియదు అంటే సున్నా కాదు — ధృవీకరించిన హాజరు ఫీడ్ కోసం వేచి ఉంది.',
    allRolesLabel: 'అన్ని పాత్రలు',
    pipelineOffered: 'ఆఫర్ చేయబడినవి',
    pipelineAccepted: 'ఆమోదించినవి',
    pipelinePresent: 'వేదికపై ఉన్నవారు',
    pipelineCompleted: 'పూర్తయినవి',
    closeLabel: 'క్లోజ్',
    seatsUnit: 'సీట్లు',
    evidenceVerified: 'సాక్ష్యం ధృవీకరించబడింది',
    evidenceUnverified: 'ధృవీకరించని సాక్ష్యం',
    noFinanceCloseYet: 'ఫైనాన్స్ షిఫ్ట్ క్లోజ్ ఇంకా నమోదు కాలేదు',
    verifiedArrivalsHeading: 'ధృవీకరించబడిన హాజరు',
    crewArrivalRateAria: 'సిబ్బంది రాక శాతం',
    staffingCoverageHeading: 'సిబ్బంది కవరేజ్',
    rolesUnit: 'పాత్రలు',
    liveCoverageHeading: 'లైవ్ వేదిక కవరేజ్ (గోప్యతా బ్యాండ్ రక్షణ)',
    liveCoverageDesc:
      '5 కంటే తక్కువ సిబ్బంది సంఖ్యలు గోప్యత కోసం బ్యాండ్‌లుగా (<5) చూపబడతాయి. మ్యాప్ కాని జోన్లు తెలియదు అని చూపుతాయి.',
    windowDaysSuffix: 'రోజుల విండో',
    mappedVenueFallback: 'మ్యాప్ చేసిన వేదిక',
    zonePrefix: 'జోన్',
    unmappedZoneText: 'మ్యాప్ కాని జోన్ (జియోఫెన్స్ లేదు)',
    committedLabel: 'నిర్ణయించినది',
    assignedBandLabel: 'కేటాయించిన బ్యాండ్',
    arrivedBandLabel: 'వచ్చిన బ్యాండ్',
    shortfallBandLabel: 'లోటు బ్యాండ్',
    m3PrivacyActive: 'గోప్యతా రక్షణ అమలులో ఉంది (<5 సిబ్బంది)',
    noCoverageBookings: 'ఎంచుకున్న కవరేజ్ విండోలో బుకింగ్‌లు లేవు.',
    inspectingMuster: 'మస్టర్ పరిశీలిస్తోంది',
    loadMuster: 'మస్టర్ లోడ్ చేయండి',
    ganttTitle: 'వేదిక సిబ్బంది కవరేజ్ (4 PM – 12 AM IST)',
    timeIntervalsHeading: 'సమయ విరామాలు & ఖాళీలు',
    allRolesCovered: 'అన్ని పాత్రలు పూర్తయ్యాయి',
    unknownEta: 'ETA తెలియదు',
    liveAlertsHeading: 'లైవ్ షిఫ్ట్ అలర్ట్‌లు',
    alertsSuffix: 'అలర్ట్‌లు',
    signInRequired: 'సైన్-ఇన్ అవసరం',
    signInForAlerts: 'లైవ్ ఆలస్య మరియు SOS అలర్ట్‌ల కోసం కొనుగోలుదారు ఖాతాతో సైన్-ఇన్ చేయండి.',
    noOpenAlerts: 'తెరిచిన షిఫ్ట్ అలర్ట్‌లు లేవు.',
    acknowledge: 'గుర్తించండి',
    resolve: 'పరిష్కరించండి',
    standbyPoolHeading: 'స్టాండ్‌బై ప్రత్యామ్నాయ పూల్',
    refreshPool: 'పూల్ రిఫ్రెష్',
    refreshing: 'రిఫ్రెష్ అవుతోంది…',
    retrying: 'ప్రయత్నిస్తోంది…',
    readOnly: 'రీడ్-ఓన్లీ',
    signInForStandby: 'స్టాండ్‌బై సిబ్బంది లభ్యత చూడటానికి కొనుగోలుదారు సెషన్‌తో సైన్-ఇన్ చేయండి.',
    standbyLoadErrorFallback: 'స్టాండ్‌బై పూల్ లోడ్ కాలేదు — మళ్లీ ప్రయత్నించండి',
    noStandbyConfigured: 'స్టాండ్‌బై పూల్ ఎంట్రీలు లేవు.',
    shiftCloseHeading: 'అపెండ్-ఓన్లీ షిఫ్ట్ క్లోజ్ రికార్డ్',
    shiftCloseDescSynced:
      'ధృవీకరించిన హాజరుతో సింక్ అయిన షిఫ్ట్ క్లోజ్ రికార్డ్. కొనుగోలుదారులు మరియు ఏజెన్సీలు సమర్పించవచ్చు లేదా వివాదం చేయవచ్చు; ADMIN మాత్రమే FINANCE_APPROVED ఆమోదించగలరు.',
    shiftCloseDescPending:
      'షిఫ్ట్ క్లోజ్ రికార్డ్ (లైవ్ హాజరు ఫీడ్ కోసం వేచి ఉంది). కొనుగోలుదారులు మరియు ఏజెన్సీలు సమర్పించవచ్చు; ADMIN మాత్రమే FINANCE_APPROVED ఆమోదించగలరు.',
    livePrefix: 'LIVE',
    disabledDemoBooking: 'నిలిపివేయబడింది — డెమో బుకింగ్',
    demoCloseNote:
      'డెమో బుకింగ్‌లపై ఫైనాన్స్ షిఫ్ట్ క్లోజ్ నిలిపివేయబడింది. సమర్పించడానికి లైవ్ బుకింగ్ UUID ఎంచుకోండి.',
    approvedHeadcountLabel: 'ఆమోదించిన సంఖ్య',
    approvedHeadcountPlaceholder: 'ధృవీకరించిన సంఖ్య నమోదు చేయండి',
    statusLabel: 'స్థితి',
    notesLabel: 'గమనికలు (ఫోన్/PAN/ఆధార్ వద్దు)',
    notesPlaceholder: 'ఉదా. గేట్ 2 లెక్క సరిపోయింది',
    submitting: 'సమర్పిస్తోంది…',
    recordShiftClose: 'షిఫ్ట్ క్లోజ్ నమోదు చేయండి',
    errNeedBooking: 'లైవ్ ఫైనాన్స్ షిఫ్ట్ క్లోజ్ కోసం చెల్లుబాటు అయ్యే బుకింగ్ UUID ఎంచుకోండి.',
    errAdminOnlyApprove: 'FINANCE_APPROVED షిఫ్ట్ క్లోజ్‌ను ADMIN మాత్రమే ఆమోదించగలరు.',
    errEmptyHeadcount: 'షిఫ్ట్ క్లోజ్ ముందు ధృవీకరించిన సంఖ్య (0–10,000) నమోదు చేయండి.',
    errInvalidHeadcount: 'ఆమోదించిన సంఖ్య 0 నుండి 10,000 మధ్య పూర్ణాంకం అయి ఉండాలి.',
    errNotesTooLong: 'గమనికలు 300 అక్షరాలు లేదా అంతకంటే తక్కువ ఉండాలి.',
    errNotesPii: 'గమనికల నుండి ఫోన్ నంబర్లు, ఆధార్ లేదా PAN తొలగించండి.',
    closeSuccessLabel: 'నమోదైంది',
    headcountUnit: 'సిబ్బంది',
    refPrefix: 'రిఫరెన్స్',
    positionsNeedStandbySingular: 'స్థానానికి స్టాండ్‌బై అవసరం',
    positionsNeedStandbyPlural: 'స్థానాలకు స్టాండ్‌బై అవసరం',
  },
  hi: {
    hospitalityRoleFallback: 'आतिथ्य भूमिका',
    unavailableShort: 'उपलब्ध नहीं',
    previewSnapshot: 'प्रीव्यू स्नैपशॉट',
    commandPrefix: 'होटल बायर · कमांड',
    statusLoading: 'लोड हो रहा है…',
    statusUnavailable: '○ डेटा उपलब्ध नहीं',
    onTrack: 'समय पर',
    gapPrefix: 'कमी',
    covered: 'पूर्ण',
    syncing: 'सिंक हो रहा है…',
    refreshLive: 'लाइव रीफ़्रेश',
    liveSelectEvent: 'LIVE · इवेंट चुनें या फ़ीड की प्रतीक्षा में',
    liveAlertsPreview: 'LIVE अलर्ट · हेडकाउंट प्रीव्यू',
    summaryFailedPrefix: 'डेटा उपलब्ध नहीं — उपस्थिति सारांश अनुरोध विफल रहा',
    coverageFailedPrefix: 'डेटा उपलब्ध नहीं — वेन्यू कवरेज फ़ीड विफल रहा',
    retry: 'पुनः प्रयास करें',
    retrySync: 'सिंक पुनः प्रयास करें',
    stalePrefix: 'पृष्ठभूमि 15s रीफ़्रेश बाधित हुआ',
    staleSuffix: 'अंतिम सत्यापित स्नैपशॉट दिखाया जा रहा है।',
    unknownNotZeroBanner:
      'अज्ञात का अर्थ शून्य नहीं है — सत्यापित उपस्थिति फ़ीड की प्रतीक्षा है। प्रमाणित सत्र में प्रीव्यू संख्याएँ लोड नहीं होतीं; शिफ्ट क्लोज़ दर्ज करने से पहले सत्यापित संख्या स्पष्ट रूप से दर्ज करें।',
    unknownNotZeroShort: 'अज्ञात का अर्थ शून्य नहीं है — सत्यापित उपस्थिति फ़ीड की प्रतीक्षा है।',
    allRolesLabel: 'सभी भूमिकाएँ',
    pipelineOffered: 'प्रस्तावित',
    pipelineAccepted: 'स्वीकृत',
    pipelinePresent: 'फ़्लोर पर उपस्थित',
    pipelineCompleted: 'पूर्ण',
    closeLabel: 'क्लोज़',
    seatsUnit: 'सीटें',
    evidenceVerified: 'साक्ष्य सत्यापित',
    evidenceUnverified: 'असत्यापित साक्ष्य',
    noFinanceCloseYet: 'अभी तक कोई फ़ाइनेंस शिफ्ट क्लोज़ दर्ज नहीं हुआ',
    verifiedArrivalsHeading: 'सत्यापित आगमन',
    crewArrivalRateAria: 'क्रू आगमन दर',
    staffingCoverageHeading: 'स्टाफ़िंग कवरेज',
    rolesUnit: 'भूमिकाएँ',
    liveCoverageHeading: 'लाइव वेन्यू कवरेज (गोपनीयता बैंड सुरक्षित)',
    liveCoverageDesc:
      '5 से कम कर्मियों की गिनती गोपनीयता हेतु बैंड (<5) में दिखती है। अनमैप्ड ज़ोन अज्ञात दिखते हैं।',
    windowDaysSuffix: 'दिन विंडो',
    mappedVenueFallback: 'मैप्ड वेन्यू',
    zonePrefix: 'ज़ोन',
    unmappedZoneText: 'अनमैप्ड ज़ोन (जियोफ़ेंस कॉन्फ़िग नहीं)',
    committedLabel: 'निर्धारित',
    assignedBandLabel: 'आवंटित बैंड',
    arrivedBandLabel: 'आगमन बैंड',
    shortfallBandLabel: 'कमी बैंड',
    m3PrivacyActive: 'गोपनीयता सुरक्षा सक्रिय (<5 कर्मी)',
    noCoverageBookings: 'चयनित कवरेज विंडो में कोई बुकिंग नहीं है।',
    inspectingMuster: 'मस्टर देख रहे हैं',
    loadMuster: 'मस्टर लोड करें',
    ganttTitle: 'वेन्यू क्रू कवरेज (4 PM – 12 AM IST)',
    timeIntervalsHeading: 'समय अंतराल और रिक्त स्थान',
    allRolesCovered: 'सभी भूमिकाएँ पूर्ण',
    unknownEta: 'ETA अज्ञात',
    liveAlertsHeading: 'लाइव वर्कर शिफ्ट अलर्ट',
    alertsSuffix: 'अलर्ट',
    signInRequired: 'साइन-इन आवश्यक',
    signInForAlerts: 'रीयल-टाइम देरी और SOS अलर्ट के लिए सक्रिय बायर सत्र से साइन इन करें।',
    noOpenAlerts: 'कोई खुला शिफ्ट अलर्ट दर्ज नहीं है।',
    acknowledge: 'स्वीकार करें',
    resolve: 'समाधान करें',
    standbyPoolHeading: 'स्टैंडबाय प्रतिस्थापन पूल',
    refreshPool: 'पूल रीफ़्रेश',
    refreshing: 'रीफ़्रेश हो रहा है…',
    retrying: 'प्रयास जारी…',
    readOnly: 'केवल पढ़ने योग्य',
    signInForStandby: 'स्टैंडबाय क्रू उपलब्धता देखने के लिए सक्रिय बायर सत्र से साइन इन करें।',
    standbyLoadErrorFallback: 'स्टैंडबाय पूल लोड नहीं हो सका — पुनः प्रयास करें',
    noStandbyConfigured: 'कोई स्टैंडबाय पूल प्रविष्टि कॉन्फ़िगर नहीं है।',
    shiftCloseHeading: 'अपेंड-ओनली शिफ्ट क्लोज़ रिकॉर्ड',
    shiftCloseDescSynced:
      'सत्यापित उपस्थिति से सिंक अपेंड-ओनली शिफ्ट क्लोज़ रिकॉर्ड। बायर व एजेंसी सबमिट या विवाद कर सकते हैं; केवल ADMIN FINANCE_APPROVED स्वीकृत कर सकता है।',
    shiftCloseDescPending:
      'अपेंड-ओनली शिफ्ट क्लोज़ रिकॉर्ड (लाइव उपस्थिति फ़ीड लंबित)। बायर व एजेंसी सबमिट कर सकते हैं; केवल ADMIN FINANCE_APPROVED स्वीकृत कर सकता है।',
    livePrefix: 'LIVE',
    disabledDemoBooking: 'अक्षम — डेमो बुकिंग',
    demoCloseNote:
      'डेमो बुकिंग पर फ़ाइनेंस शिफ्ट क्लोज़ अक्षम है। रिकॉर्ड सबमिट करने के लिए लाइव बुकिंग UUID चुनें।',
    approvedHeadcountLabel: 'स्वीकृत संख्या',
    approvedHeadcountPlaceholder: 'सत्यापित संख्या दर्ज करें',
    statusLabel: 'स्थिति',
    notesLabel: 'टिप्पणी (फ़ोन/PAN/आधार नहीं)',
    notesPlaceholder: 'उदा. गेट 2 मिलान पूर्ण',
    submitting: 'सबमिट हो रहा है…',
    recordShiftClose: 'शिफ्ट क्लोज़ दर्ज करें',
    errNeedBooking: 'लाइव फ़ाइनेंस शिफ्ट क्लोज़ के लिए वैध बुकिंग UUID चुनें।',
    errAdminOnlyApprove: 'केवल ADMIN ही FINANCE_APPROVED शिफ्ट क्लोज़ स्वीकृत कर सकता है।',
    errEmptyHeadcount: 'शिफ्ट क्लोज़ दर्ज करने से पहले सत्यापित संख्या (0–10,000) लिखें।',
    errInvalidHeadcount: 'स्वीकृत संख्या 0 से 10,000 के बीच पूर्णांक होनी चाहिए।',
    errNotesTooLong: 'टिप्पणी 300 अक्षरों या उससे कम होनी चाहिए।',
    errNotesPii: 'टिप्पणी से फ़ोन नंबर, आधार या PAN हटाएँ।',
    closeSuccessLabel: 'दर्ज किया गया',
    headcountUnit: 'हेडकाउंट',
    refPrefix: 'संदर्भ',
    positionsNeedStandbySingular: 'पद पर स्टैंडबाय आवश्यक',
    positionsNeedStandbyPlural: 'पदों पर स्टैंडबाय आवश्यक',
  },
};

export function formatRoleCodeLabel(roleCode: string, lang: UiLocale = 'en'): string {
  const trimmed = roleCode.trim();
  if (!trimmed) return featureText(lang, 'muster.copy.hospitalityRoleFallback', MUSTER_COPY[legacyLocale(lang)].hospitalityRoleFallback);
  return trimmed
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatIstShortTime(iso: string, lang: UiLocale = 'en'): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return featureText(lang, 'muster.copy.unavailableShort', MUSTER_COPY[legacyLocale(lang)].unavailableShort);
  const locale = LOCALE_BY_LANG[lang] ?? 'en-IN';
  try {
    const formatted = new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      numberingSystem: 'latn',
    }).format(new Date(ms));
    return formatted ? `${formatted} IST` : iso.slice(11, 16) + ' UTC';
  } catch {
    return iso.slice(11, 16) + ' UTC';
  }
}

function formatIstTimestampFromIso(iso?: string | null, lang: UiLocale = 'en'): string {
  const ms = iso ? Date.parse(iso) : Date.now();
  if (!Number.isFinite(ms)) return featureText(lang, 'muster.copy.unavailableShort', MUSTER_COPY[legacyLocale(lang)].unavailableShort);
  const locale = LOCALE_BY_LANG[lang] ?? 'en-IN';
  try {
    const formatted = new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      numberingSystem: 'latn',
    }).format(new Date(ms));
    return `${formatted} IST`;
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

function toIstMinutesOfDay(iso: string): number | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const istMs = ms + 330 * 60 * 1000;
  const dt = new Date(istMs);
  return dt.getUTCHours() * 60 + dt.getUTCMinutes();
}

export function mapAttendanceSummaryRowsToMusterRows(
  rows: readonly ClientAttendanceSummaryRoleRow[],
  lang: UiLocale = 'en'
): MusterRoleRow[] {
  return rows.map((row) => ({
    roleCode: row.roleCode,
    roleLabel: formatRoleCodeLabel(row.roleCode, lang),
    committed: row.committed,
    arrived: row.arrived,
    replacementEta: row.replacementEta,
    updatedAt: formatIstShortTime(row.updatedAt, lang),
  }));
}

export function mapCoverageItemsToGanttRows(
  items: readonly ClientVenueCoverageItem[]
): GanttShiftBarInput[] {
  return items.map((item) => {
    const rawStart = toIstMinutesOfDay(item.startsAt);
    const rawEnd = toIstMinutesOfDay(item.endsAt);
    const startMin = rawStart ?? 16 * 60;
    const endMin =
      rawEnd !== null && rawEnd > startMin
        ? rawEnd
        : rawEnd !== null && rawEnd <= startMin
          ? 24 * 60
          : Math.min(24 * 60, startMin + 240);
    const tone: GanttBarTone =
      item.coverageBand === 'FULL'
        ? 'success'
        : item.coverageBand === 'PARTIAL' || item.coverageBand === 'LOW'
          ? 'warn'
          : item.coverageBand === 'HIGH'
            ? 'petrol'
            : 'brass';
    const suppressCount =
      item.suppressed ||
      item.coverageBand === 'SUPPRESSED' ||
      item.coverageBand === 'UNKNOWN' ||
      item.committedHeadcount === null ||
      item.committedHeadcount === undefined;
    return {
      id: item.bookingId,
      roleLabel: item.zoneCode
        ? `${formatRoleCodeLabel(item.roleCode)} · ${item.zoneCode}`
        : formatRoleCodeLabel(item.roleCode),
      crewCount: suppressCount ? undefined : item.committedHeadcount,
      startMin,
      endMin,
      tone,
    };
  });
}

export function shouldPollAttendanceCoverage(
  visibilityState: string | undefined,
  isLiveSession: boolean,
  hasExplicitRowsProp: boolean
): boolean {
  if (!isLiveSession || hasExplicitRowsProp) return false;
  return visibilityState !== 'hidden';
}

/**
 * Computes muster totals by summing each role's deficit independently so surplus in
 * one role never masks a shortfall in another.
 */
export function computeMusterTotals(rows: readonly MusterRoleRow[]) {
  const committed = rows.reduce((sum, r) => sum + Math.max(0, r.committed), 0);
  const arrived = rows.reduce((sum, r) => sum + Math.max(0, r.arrived), 0);
  const shortfall = rows.reduce((sum, r) => sum + Math.max(0, r.committed - r.arrived), 0);
  return { committed, arrived, shortfall };
}

function buildDefaultCoverageWindow(daysForward = COVERAGE_WINDOW_FORWARD_DAYS): {
  fromIso: string;
  toIso: string;
} {
  const now = new Date();
  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - COVERAGE_WINDOW_BACK_DAYS,
    0,
    0,
    0,
    0
  );
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysForward, 23, 59, 59, 0);
  return {
    fromIso: from.toISOString(),
    toIso: to.toISOString(),
  };
}

export function BuyerMusterPanel({
  rows,
  scheduleRows,
  isAuthenticated = false,
  snapshotLabel,
  authToken,
  bookingId = null,
  authUserRole = null,
  onSelectBooking,
  onCurrentSessionRevoked,
}: BuyerMusterPanelProps) {
  const ft = useFeatureText();
  const { lang, locale, t } = useI18n();
  const titleId = useId();
  const copy = useFeatureCopy('muster.copy', MUSTER_COPY[lang] ?? MUSTER_COPY.en);
  const bandLabels = useFeatureCopy('muster.coverageBand', COVERAGE_BAND_LABELS[lang] ?? COVERAGE_BAND_LABELS.en);
  const [mode, setMode] = useState<PilotOpsMode>('OFFLINE');
  const [alerts, setAlerts] = useState<ShiftAlertRecord[]>([]);
  const [standby, setStandby] = useState<StandbyPoolRecord[]>([]);
  const [shiftCloses, setShiftCloses] = useState<FinanceShiftCloseRecord[]>([]);
  const [alertError, setAlertError] = useState<string | null>(null);
  const [standbyError, setStandbyError] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeSuccess, setCloseSuccess] = useState<string | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeHeadcount, setCloseHeadcount] = useState<string>('');
  const [closeStatus, setCloseStatus] = useState<ShiftCloseStatus>('SUBMITTED');
  const [closeNotes, setCloseNotes] = useState<string>('');
  const [standbyRetrying, setStandbyRetrying] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [lastFetchedIso, setLastFetchedIso] = useState<string | null>(null);

  // Live attendance summary & venue coverage state
  const [liveSummaryRows, setLiveSummaryRows] = useState<ClientAttendanceSummaryRoleRow[] | null>(
    null
  );
  const [liveFinanceClose, setLiveFinanceClose] =
    useState<ClientAttendanceSummaryFinanceClose | null>(null);
  const [liveSummaryLoading, setLiveSummaryLoading] = useState(false);
  const [liveSummaryError, setLiveSummaryError] = useState<string | null>(null);
  const [liveSummaryStaleError, setLiveSummaryStaleError] = useState<string | null>(null);
  const [coverageItems, setCoverageItems] = useState<ClientVenueCoverageItem[] | null>(null);
  const [coverageLoading, setCoverageLoading] = useState(false);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const [coverageStaleError, setCoverageStaleError] = useState<string | null>(null);
  const [coverageDays, setCoverageDays] = useState<7 | 14>(7);
  const [pickedBookingId, setPickedBookingId] = useState<string | null>(null);

  const sessionGenRef = useRef(0);
  const liveGenRef = useRef(0);
  const liveAbortRef = useRef<AbortController | null>(null);
  const liveSummaryRowsRef = useRef<ClientAttendanceSummaryRoleRow[] | null>(null);
  const coverageItemsRef = useRef<ClientVenueCoverageItem[] | null>(null);

  liveSummaryRowsRef.current = liveSummaryRows;
  coverageItemsRef.current = coverageItems;

  const isLiveSession = Boolean(isAuthenticated || authToken);
  const hasExplicitRowsProp = Boolean(rows);
  const effectiveBookingId = useMemo(() => {
    if (bookingId && isAuthoritativeShiftId(bookingId)) return bookingId;
    if (pickedBookingId && isAuthoritativeShiftId(pickedBookingId)) return pickedBookingId;
    return null;
  }, [bookingId, pickedBookingId]);

  const mappedLiveMusterRows = useMemo(
    () => (liveSummaryRows ? mapAttendanceSummaryRowsToMusterRows(liveSummaryRows, locale) : []),
    [liveSummaryRows, locale]
  );

  const activeRows = rows ?? (isLiveSession ? mappedLiveMusterRows : []);
  const headcountsArePreview = false;
  const isAttendanceLoading =
    isLiveSession &&
    !hasExplicitRowsProp &&
    (liveSummaryLoading || coverageLoading) &&
    mappedLiveMusterRows.length === 0;
  const liveFeedUnavailable =
    isLiveSession &&
    !rows &&
    !liveSummaryLoading &&
    !coverageLoading &&
    mappedLiveMusterRows.length === 0;
  const attendanceDataUnavailable =
    !liveSummaryLoading &&
    !coverageLoading &&
    (liveFeedUnavailable || (isLiveSession && activeRows.length === 0));
  const hideUnverifiedTotals = attendanceDataUnavailable || isAttendanceLoading;
  const usingPreview = false;
  const lastFetchedLabel = lastFetchedIso ? formatIstTimestampFromIso(lastFetchedIso, locale) : null;
  const resolvedSnapshotLabel =
    snapshotLabel ?? (lastFetchedLabel ?? copy.unavailableShort);
  const hasAuthoritativeBooking = Boolean(
    effectiveBookingId && isAuthoritativeShiftId(effectiveBookingId)
  );
  const isAdminRole = authUserRole === 'ADMIN';
  const isWorkerRole = authUserRole === 'WORKER';
  const canSubmitShiftClose =
    Boolean(authToken) &&
    hasAuthoritativeBooking &&
    !isWorkerRole &&
    closeHeadcount.trim() !== '' &&
    (isAdminRole || closeStatus !== 'FINANCE_APPROVED');

  const totals = useMemo(() => computeMusterTotals(activeRows), [activeRows]);
  const resolvedScheduleRows = useMemo(
    () => scheduleRows ?? (coverageItems ? mapCoverageItemsToGanttRows(coverageItems) : []),
    [scheduleRows, coverageItems]
  );

  useEffect(() => {
    if ((rows && rows.length > 0) || (isLiveSession && mappedLiveMusterRows.length > 0)) {
      setCloseHeadcount(String(totals.arrived));
    } else {
      setCloseHeadcount('');
    }
  }, [rows, isLiveSession, mappedLiveMusterRows.length, totals.arrived]);

  useEffect(() => {
    if (!isAdminRole && closeStatus === 'FINANCE_APPROVED') {
      setCloseStatus('SUBMITTED');
    }
  }, [isAdminRole, closeStatus]);

  useEffect(() => {
    setPickedBookingId(null);
  }, [authToken, authUserRole]);

  useEffect(() => {
    const gen = ++sessionGenRef.current;
    // A51-10: Immediately clear prior-session data when authToken changes/clears
    setAlerts([]);
    setStandby([]);
    setShiftCloses([]);
    setAlertError(null);
    setStandbyError(null);
    setCloseError(null);
    setCloseSuccess(null);
    setCloseBusy(false);
    setStandbyRetrying(false);
    setUpdatingId(null);
    if (!authToken) {
      setLastFetchedIso(null);
      setMode('OFFLINE');
      return;
    }
    void (async () => {
      const [alertsRes, standbyRes, closesRes] = await Promise.all([
        listShiftAlerts(authToken),
        listStandbyPool(authToken),
        authUserRole === 'WORKER'
          ? Promise.resolve(null)
          : listFinanceShiftCloses(
              authToken,
              effectiveBookingId && isAuthoritativeShiftId(effectiveBookingId)
                ? effectiveBookingId
                : null
            ),
      ]);
      if (sessionGenRef.current !== gen) return;
      if (alertsRes.ok) {
        setAlerts(alertsRes.data);
        setAlertError(null);
      } else if (alertsRes.mode === 'ERROR') {
        setAlertError(alertsRes.error);
      }
      if (standbyRes.ok) {
        setStandby(standbyRes.data);
        setStandbyError(null);
      } else {
        setStandby([]);
        setStandbyError(standbyRes.error || copy.standbyLoadErrorFallback);
      }
      if (closesRes) {
        if (closesRes.ok) {
          setShiftCloses(closesRes.data);
          setCloseError(null);
        } else if (closesRes.mode === 'ERROR') {
          setCloseError(closesRes.error);
        }
      }
      if (alertsRes.ok || standbyRes.ok || closesRes?.ok) {
        setMode('LIVE');
        setLastFetchedIso((prev) => prev ?? new Date().toISOString());
      } else {
        setMode('OFFLINE');
      }
    })();
  }, [authToken, effectiveBookingId, authUserRole]);

  const loadLiveFeeds = useCallback(
    async (opts?: { background?: boolean }) => {
      if (!isLiveSession || hasExplicitRowsProp) return;
      liveAbortRef.current?.abort();
      const controller = new AbortController();
      liveAbortRef.current = controller;
      const gen = ++liveGenRef.current;

      const isBackground = Boolean(opts?.background);
      if (!isBackground) {
        if (hasAuthoritativeBooking && !liveSummaryRowsRef.current) {
          setLiveSummaryLoading(true);
        }
        if (!isWorkerRole && !coverageItemsRef.current) {
          setCoverageLoading(true);
        }
        setLiveSummaryError(null);
        setCoverageError(null);
      }

      const { fromIso, toIso } = buildDefaultCoverageWindow(coverageDays);
      const [summaryRes, coverageRes] = await Promise.all([
        hasAuthoritativeBooking && effectiveBookingId
          ? fetchBookingAttendanceSummary(effectiveBookingId, {
              signal: controller.signal,
              scope: isWorkerRole ? 'own' : undefined,
            })
          : Promise.resolve(null),
        !isWorkerRole
          ? fetchVenuesCoverage(
              { from: fromIso, to: toIso, limit: 50 },
              { signal: controller.signal }
            )
          : Promise.resolve(null),
      ]);

      if (controller.signal.aborted || liveGenRef.current !== gen) return;

      setLiveSummaryLoading(false);
      setCoverageLoading(false);

      const authFailure = [summaryRes, coverageRes].find(
        (res) => res && !res.ok && !res.aborted && shouldClearSessionForAuthError(res.status, res.code)
      );
      if (authFailure && !authFailure.ok) {
        onCurrentSessionRevoked?.({
          status: authFailure.status,
          code: authFailure.code,
          message: formatReauthBannerMessage(authFailure.code),
        });
        return;
      }

      let anyOk = false;
      let latestAsOf: string | null = null;

      if (summaryRes) {
        if (summaryRes.ok) {
          setLiveSummaryRows(summaryRes.data.rows);
          setLiveFinanceClose(summaryRes.data.financeClose);
          setLiveSummaryError(null);
          setLiveSummaryStaleError(null);
          anyOk = true;
          latestAsOf = summaryRes.data.asOf;
        } else if (!summaryRes.aborted) {
          if (isBackground && liveSummaryRowsRef.current) {
            setLiveSummaryStaleError(summaryRes.message);
          } else {
            setLiveSummaryRows(null);
            setLiveFinanceClose(null);
            setLiveSummaryError(summaryRes.message);
          }
        }
      } else {
        setLiveSummaryRows(null);
        setLiveFinanceClose(null);
        setLiveSummaryError(null);
        setLiveSummaryStaleError(null);
      }

      if (coverageRes) {
        if (coverageRes.ok) {
          setCoverageItems(coverageRes.data.items);
          setCoverageError(null);
          setCoverageStaleError(null);
          anyOk = true;
          latestAsOf = latestAsOf ?? coverageRes.data.asOf;
          if (!effectiveBookingId && coverageRes.data.items[0]?.bookingId) {
            setPickedBookingId(coverageRes.data.items[0].bookingId);
          }
        } else if (!coverageRes.aborted) {
          if (isBackground && coverageItemsRef.current) {
            setCoverageStaleError(coverageRes.message);
          } else {
            setCoverageItems(null);
            setCoverageError(coverageRes.message);
          }
        }
      } else if (isWorkerRole) {
        setCoverageItems(null);
        setCoverageError(null);
        setCoverageStaleError(null);
      }

      if (anyOk) {
        setMode('LIVE');
        setLastFetchedIso(latestAsOf ?? new Date().toISOString());
      }
    },
    [
      isLiveSession,
      hasExplicitRowsProp,
      hasAuthoritativeBooking,
      effectiveBookingId,
      isWorkerRole,
      coverageDays,
      onCurrentSessionRevoked,
    ]
  );

  useEffect(() => {
    liveAbortRef.current?.abort();
    liveGenRef.current += 1;

    if (!isLiveSession || hasExplicitRowsProp) {
      setLiveSummaryRows(null);
      setLiveFinanceClose(null);
      setLiveSummaryLoading(false);
      setLiveSummaryError(null);
      setLiveSummaryStaleError(null);
      setCoverageItems(null);
      setCoverageLoading(false);
      setCoverageError(null);
      setCoverageStaleError(null);
      return;
    }

    void loadLiveFeeds({ background: false });

    const intervalId =
      typeof window !== 'undefined'
        ? window.setInterval(() => {
            const vis = typeof document !== 'undefined' ? document.visibilityState : 'visible';
            if (shouldPollAttendanceCoverage(vis, isLiveSession, hasExplicitRowsProp)) {
              void loadLiveFeeds({ background: true });
            }
          }, ATTENDANCE_POLL_INTERVAL_MS)
        : undefined;

    const handleVisibilityChange = () => {
      const vis = typeof document !== 'undefined' ? document.visibilityState : 'visible';
      if (shouldPollAttendanceCoverage(vis, isLiveSession, hasExplicitRowsProp)) {
        void loadLiveFeeds({ background: true });
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      if (intervalId !== undefined) window.clearInterval(intervalId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      liveAbortRef.current?.abort();
    };
  }, [isLiveSession, hasExplicitRowsProp, loadLiveFeeds]);

  const handleSubmitShiftClose = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setCloseError(null);
    setCloseSuccess(null);
    if (!authToken || !effectiveBookingId || !hasAuthoritativeBooking) {
      setCloseError(copy.errNeedBooking);
      return;
    }
    if (!isAdminRole && closeStatus === 'FINANCE_APPROVED') {
      setCloseError(copy.errAdminOnlyApprove);
      return;
    }
    const rawHeadcount = closeHeadcount.trim();
    if (!rawHeadcount) {
      setCloseError(copy.errEmptyHeadcount);
      return;
    }
    const parsedCount = Number(rawHeadcount);
    if (!Number.isSafeInteger(parsedCount) || parsedCount < 0 || parsedCount > 10_000) {
      setCloseError(copy.errInvalidHeadcount);
      return;
    }
    const trimmedNotes = closeNotes.trim();
    if (trimmedNotes.length > 300) {
      setCloseError(copy.errNotesTooLong);
      return;
    }
    if (trimmedNotes && containsRawPiiInNotes(trimmedNotes)) {
      setCloseError(copy.errNotesPii);
      return;
    }
    const gen = sessionGenRef.current;
    setCloseBusy(true);
    try {
      const res = await createFinanceShiftClose(
        {
          bookingId: effectiveBookingId,
          approvedHeadcount: parsedCount,
          status: closeStatus,
          notes: trimmedNotes || null,
        },
        authToken
      );
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        setCloseError(res.error);
        return;
      }
      setShiftCloses((prev) => [res.data, ...prev]);
      setCloseNotes('');
      setCloseSuccess(
        `${copy.closeSuccessLabel} ${res.data.status} (${res.data.approvedHeadcount} ${copy.headcountUnit} · ${copy.refPrefix} ${res.data.id.slice(0, 8)}).`
      );
      setMode('LIVE');
      void loadLiveFeeds({ background: true });
    } finally {
      if (sessionGenRef.current === gen) setCloseBusy(false);
    }
  };

  const handleRetryStandby = async () => {
    if (!authToken) return;
    const gen = sessionGenRef.current;
    setStandbyRetrying(true);
    setStandbyError(null);
    try {
      const standbyRes = await listStandbyPool(authToken);
      if (sessionGenRef.current !== gen) return;
      if (standbyRes.ok) {
        setStandby(standbyRes.data);
        setStandbyError(null);
        setMode('LIVE');
      } else {
        setStandby([]);
        setStandbyError(standbyRes.error || copy.standbyLoadErrorFallback);
      }
    } finally {
      if (sessionGenRef.current === gen) setStandbyRetrying(false);
    }
  };

  const handleAlertTransition = async (id: string, status: 'ACKNOWLEDGED' | 'RESOLVED') => {
    if (!authToken) {
      setAlertError(OFFLINE_BADGE_LABEL);
      return;
    }
    const gen = sessionGenRef.current;
    setAlertError(null);
    setUpdatingId(id);
    try {
      const res = await updateShiftAlertStatus(id, { status }, authToken);
      if (sessionGenRef.current !== gen) return;
      if (!res.ok) {
        if (res.mode === 'OFFLINE') setMode('OFFLINE');
        setAlertError(res.error);
        return;
      }
      setMode('LIVE');
      setAlerts((prev) => prev.map((a) => (a.id === id ? res.data : a)));
    } finally {
      if (sessionGenRef.current === gen) setUpdatingId(null);
    }
  };

  const handleSelectCoverageBooking = (nextId: string) => {
    setPickedBookingId(nextId);
    onSelectBooking?.(nextId);
  };

  const badgeLabel =
    mode === 'LIVE'
      ? liveFeedUnavailable
        ? copy.liveSelectEvent
        : headcountsArePreview
          ? copy.liveAlertsPreview
          : LIVE_BADGE_LABEL
      : OFFLINE_BADGE_LABEL;

  const livePipelineSummary = useMemo(() => {
    if (!liveSummaryRows || liveSummaryRows.length === 0) return null;
    return liveSummaryRows.reduce(
      (acc, r) => ({
        offered: acc.offered + Math.max(0, r.offered),
        accepted: acc.accepted + Math.max(0, r.accepted),
        present: acc.present + Math.max(0, r.present),
        completed: acc.completed + Math.max(0, r.completed),
      }),
      { offered: 0, accepted: 0, present: 0, completed: 0 }
    );
  }, [liveSummaryRows]);

  return (
    <section
      data-testid="buyer-muster-panel"
      aria-labelledby={titleId}
      className="space-y-4 min-w-0"
    >
      <SurfaceCard as="div" elevation={1} padding="md" className="space-y-5 min-w-0">
        <header className="space-y-2 border-b border-[var(--ao-border)] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ao-muted)] tabular-nums">
                {copy.commandPrefix} · {usingPreview ? t('muster.previewSource') : t('muster.liveSource')} · {resolvedSnapshotLabel}
              </p>
              <h2
                id={titleId}
                className="font-display text-2xl font-semibold tracking-tight text-[var(--ao-ink)] flex items-center gap-2 min-w-0"
              >
                <Users className="h-5 w-5 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{t('muster.title')}</span>
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill
                tone={isAttendanceLoading || attendanceDataUnavailable ? 'neutral' : totals.shortfall > 0 ? 'warn' : 'success'}
                label={
                  isAttendanceLoading
                    ? copy.statusLoading
                    : attendanceDataUnavailable
                      ? copy.statusUnavailable
                      : totals.shortfall > 0
                        ? `${copy.gapPrefix}: ${totals.shortfall}`
                        : copy.onTrack
                }
                showDot={false}
              />
              <span data-testid="muster-mode-badge" className="inline-flex">
                <StatusPill
                  tone={mode === 'LIVE' && !headcountsArePreview ? 'success' : 'warn'}
                  label={badgeLabel}
                  showDot={false}
                  mono
                />
              </span>
              {isLiveSession && !hasExplicitRowsProp && (
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="muster-refresh-live-btn"
                  disabled={liveSummaryLoading || coverageLoading}
                  onClick={() => void loadLiveFeeds({ background: false })}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                  className="min-h-11 text-xs"
                >
                  {liveSummaryLoading || coverageLoading ? copy.syncing : copy.refreshLive}
                </Button>
              )}
            </div>
          </div>
          <p className="text-sm text-[var(--ao-ink-soft)]">{t('muster.subtitle')}</p>
        </header>

        {usingPreview && (
          <div
            role="note"
            className="flex items-start gap-2.5 px-3.5 py-2.5 bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-ink-soft)]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-petrol)]" aria-hidden="true" />
            <span>{t('muster.previewNotice')}</span>
          </div>
        )}

        {isLiveSession && !hasExplicitRowsProp && liveSummaryLoading && !liveSummaryRows && (
          <div
            role="status"
            aria-busy="true"
            data-testid="muster-live-loading"
            className="p-4 rounded-[var(--ao-radius-md)] border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] space-y-2.5"
          >
            <div className="h-4 w-36 rounded bg-[var(--ao-tonal)] animate-pulse" />
            <div className="h-16 w-full rounded bg-[var(--ao-tonal)] animate-pulse" />
          </div>
        )}

        {liveSummaryError && !liveSummaryRows && (
          <div
            role="alert"
            data-testid="muster-live-summary-error"
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
          >
            <span className="min-w-0 break-words">
              {copy.summaryFailedPrefix} ({liveSummaryError}).
            </span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void loadLiveFeeds({ background: false })}
              className="min-h-11 text-xs"
            >
              {copy.retry}
            </Button>
          </div>
        )}

        {(liveSummaryStaleError || coverageStaleError) && (
          <div
            role="status"
            data-testid="muster-live-stale-notice"
            className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
          >
            <span className="min-w-0 break-words">
              {copy.stalePrefix} ({liveSummaryStaleError ?? coverageStaleError}) — {copy.staleSuffix}
            </span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void loadLiveFeeds({ background: false })}
              className="min-h-11 text-xs"
            >
              {copy.retrySync}
            </Button>
          </div>
        )}

        {attendanceDataUnavailable && (
          <div
            role="status"
            data-testid="muster-live-unavailable-notice"
            className="flex items-start gap-2.5 px-3.5 py-2.5 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
          >
            <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{copy.unknownNotZeroBanner}</span>
          </div>
        )}

        {isLiveSession && !hasExplicitRowsProp && livePipelineSummary && liveSummaryRows && (
          <div
            data-testid="muster-live-pipeline-strip"
            className="rounded-[var(--ao-radius-card)] bg-[var(--ao-surface)] border border-[var(--ao-border)] p-4 space-y-2.5 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums min-w-0">
                <span className="font-semibold text-[var(--ao-ink)]">
                  {liveSummaryRows.length === 1
                    ? formatRoleCodeLabel(liveSummaryRows[0].roleCode, locale)
                    : `${copy.allRolesLabel} (${liveSummaryRows.length})`}
                </span>
                <div>
                  <span className="text-[var(--ao-muted)]">{copy.pipelineOffered} </span>
                  <span className="font-mono font-semibold text-[var(--ao-ink)]">
                    {livePipelineSummary.offered}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--ao-muted)]">{copy.pipelineAccepted} </span>
                  <span className="font-mono font-semibold text-[var(--ao-ink)]">
                    {livePipelineSummary.accepted}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--ao-muted)]">{copy.pipelinePresent} </span>
                  <span className="font-mono font-semibold text-[var(--ao-petrol)]">
                    {livePipelineSummary.present}
                  </span>
                </div>
                <div>
                  <span className="text-[var(--ao-muted)]">{copy.pipelineCompleted} </span>
                  <span className="font-mono font-semibold text-[var(--ao-success-fg)]">
                    {livePipelineSummary.completed}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {liveFinanceClose ? (
                  <StatusPill
                    tone={liveFinanceClose.evidenceVerified ? 'success' : 'warn'}
                    label={`${copy.closeLabel} ${liveFinanceClose.status} · ${liveFinanceClose.approvedHeadcount} ${copy.seatsUnit} · ${
                      liveFinanceClose.evidenceVerified ? copy.evidenceVerified : copy.evidenceUnverified
                    }`}
                    showDot={false}
                    mono
                  />
                ) : (
                  <span
                    data-testid="muster-finance-close-null"
                    className="inline-flex items-center gap-1.5 text-xs text-[var(--ao-muted)]"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{copy.noFinanceCloseYet}</span>
                  </span>
                )}
              </div>
            </div>
            {liveSummaryRows.length > 1 && (
              <div className="pt-2 border-t border-[var(--ao-border)] flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-[var(--ao-ink-soft)]">
                {liveSummaryRows.map((row) => (
                  <span key={row.roleCode} className="font-mono">
                    {formatRoleCodeLabel(row.roleCode, locale)}: {row.offered}/{row.accepted}/{row.present}/{row.completed}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Top row: Verified Arrivals + Staffing Coverage Bars */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch min-w-0">
          <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 flex flex-col justify-between gap-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.verifiedArrivalsHeading}</h3>
              <span className="text-[11px] font-mono text-[var(--ao-muted)] tabular-nums">
                {hideUnverifiedTotals
                  ? '— / —'
                  : totals.committed > 0
                    ? `${Math.round((totals.arrived / totals.committed) * 100)}%`
                    : '0%'}
              </span>
            </div>
            <div className="flex flex-col sm:flex-row items-center gap-4 min-w-0">
              <div className="shrink-0">
                <ArrivalRadialRing
                  checkedIn={totals.arrived}
                  committed={totals.committed}
                  label={copy.crewArrivalRateAria}
                  size={112}
                  strokeWidth={10}
                  unavailable={hideUnverifiedTotals}
                />
              </div>
              <div className="w-full sm:flex-1 space-y-2 text-xs min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--ao-ink-soft)]">{t('muster.totalCommitted')}</span>
                  <span
                    data-testid="muster-total-committed"
                    className="font-mono font-semibold tabular-nums text-[var(--ao-ink)]"
                  >
                    {hideUnverifiedTotals ? '— / —' : totals.committed}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--ao-ink-soft)]">{t('muster.totalArrived')}</span>
                  <span
                    data-testid="muster-total-arrived"
                    className="font-mono font-semibold tabular-nums text-[var(--ao-ink)]"
                  >
                    {hideUnverifiedTotals ? '— / —' : totals.arrived}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--ao-border)]">
                  <span
                    className={
                      hideUnverifiedTotals
                        ? 'font-medium text-[var(--ao-muted)]'
                        : totals.shortfall > 0
                          ? 'font-medium text-[var(--ao-danger-fg)]'
                          : 'font-medium text-[var(--ao-success-fg)]'
                    }
                  >
                    {t('muster.totalShortfall')}
                  </span>
                  <span
                    data-testid="muster-total-shortfall"
                    className={`font-mono font-semibold tabular-nums ${
                      hideUnverifiedTotals
                        ? 'text-[var(--ao-muted)]'
                        : totals.shortfall > 0
                          ? 'text-[var(--ao-danger-fg)]'
                          : 'text-[var(--ao-success-fg)]'
                    }`}
                  >
                    {hideUnverifiedTotals ? '— / —' : totals.shortfall}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.staffingCoverageHeading}</h3>
              <span className="text-[11px] font-mono text-[var(--ao-muted)] tabular-nums">
                {activeRows.length} {copy.rolesUnit}
              </span>
            </div>
            {activeRows.length === 0 ? (
              <p className="text-xs text-[var(--ao-muted)] py-4 text-center">{t('muster.emptyState')}</p>
            ) : (
              <ul className="space-y-3 flex-1 flex flex-col justify-center">
                {activeRows.map((row) => {
                  const pct =
                    row.committed > 0
                      ? Math.min(100, Math.round((row.arrived / row.committed) * 100))
                      : 0;
                  const gap = Math.max(0, row.committed - row.arrived);
                  return (
                    <li key={row.roleCode} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[var(--ao-ink)] min-w-0 break-words">
                          {row.roleLabel}
                        </span>
                        <span className="flex items-center gap-1.5 font-mono tabular-nums shrink-0">
                          <span
                            className={
                              gap > 0 ? 'text-[var(--ao-brass)] font-semibold' : 'text-[var(--ao-ink-soft)]'
                            }
                          >
                            {row.arrived} / {row.committed}
                          </span>
                          {gap > 0 ? (
                            <AlertTriangle className="h-3.5 w-3.5 text-[var(--ao-brass)]" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--ao-success-fg)]" aria-hidden="true" />
                          )}
                        </span>
                      </div>
                      <div
                        className="h-3 w-full rounded-full bg-[var(--ao-tonal)] overflow-hidden"
                        role="img"
                        aria-label={ft("muster.inline.roleArrivalAria", "{roleLabel}: {arrived} of {committed} arrived", { roleLabel: String(row.roleLabel), arrived: String(row.arrived), committed: String(row.committed) })}
                      >
                        <div
                          className={`h-full rounded-full ${
                            gap > 0 ? 'bg-brass-chart' : 'bg-[var(--ao-petrol)]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Wave V4-08E.2 (2/2): Live Venue Coverage Matrix with M3 k >= 5 Privacy Bands */}
        {isLiveSession && !hasExplicitRowsProp && !isWorkerRole && (
          <div
            data-testid="muster-venue-coverage-section"
            className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 space-y-3 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[var(--ao-ink)] flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-[var(--ao-petrol)] shrink-0" aria-hidden="true" />
                  <span>{copy.liveCoverageHeading}</span>
                </h3>
                <p className="text-xs text-[var(--ao-ink-soft)]">{copy.liveCoverageDesc}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {([7, 14] as const).map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setCoverageDays(days)}
                    aria-pressed={coverageDays === days}
                    className={`ao-focus min-h-11 px-3 rounded-[var(--ao-radius-md)] border text-xs font-medium ${
                      coverageDays === days
                        ? 'bg-[var(--ao-petrol)] text-[var(--ao-inverse)] border-[var(--ao-petrol)]'
                        : 'bg-[var(--ao-surface)] text-[var(--ao-ink-soft)] border-[var(--ao-border-control)] hover:bg-[var(--ao-hover-tint)]'
                    }`}
                  >
                    {days}{copy.windowDaysSuffix}
                  </button>
                ))}
              </div>
            </div>

            {coverageLoading && !coverageItems ? (
              <div
                role="status"
                aria-busy="true"
                className="space-y-2"
              >
                <div className="h-16 w-full rounded bg-[var(--ao-tonal)] animate-pulse" />
                <div className="h-16 w-full rounded bg-[var(--ao-tonal)] animate-pulse" />
              </div>
            ) : coverageError ? (
              <div
                role="alert"
                data-testid="muster-venue-coverage-error"
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
              >
                <span className="min-w-0 break-words">
                  {copy.coverageFailedPrefix} ({coverageError}).
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void loadLiveFeeds({ background: false })}
                  className="min-h-11 text-xs"
                >
                  {copy.retry}
                </Button>
              </div>
            ) : !coverageItems || coverageItems.length === 0 ? (
              <p
                data-testid="muster-venue-coverage-empty"
                className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-4 text-center"
              >
                {copy.noCoverageBookings}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] bg-[var(--ao-surface)] rounded-[var(--ao-radius-md)]">
                {coverageItems.map((item) => {
                  const isSelected = effectiveBookingId === item.bookingId;
                  const zoneText = item.venueMapped
                    ? `${item.venueLabel ?? copy.mappedVenueFallback}${item.zoneCode ? ` · ${copy.zonePrefix} ${item.zoneCode}` : ''}${
                        item.radiusMeters ? ` · ${item.radiusMeters}m` : ''
                      }`
                    : copy.unmappedZoneText;
                  return (
                    <li
                      key={item.bookingId}
                      data-testid={`coverage-item-${item.bookingId}`}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[var(--ao-ink)] break-words">
                            {item.title}
                          </span>
                          <StatusPill
                            tone={COVERAGE_BAND_TONE[item.coverageBand]}
                            label={bandLabels[item.coverageBand]}
                            showDot={false}
                            mono
                          />
                        </div>
                        <div className="text-xs text-[var(--ao-ink-soft)]">
                          {formatRoleCodeLabel(item.roleCode, locale)} · {zoneText}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[var(--ao-muted)]">
                          <span>
                            {copy.committedLabel}:{' '}
                            {item.suppressed || item.committedHeadcount == null
                              ? (item.committedHeadcountBand?.band ?? '<5')
                              : item.committedHeadcount}
                          </span>
                          <span>{copy.assignedBandLabel}: {item.workerCounts.assigned.band}</span>
                          <span>{copy.arrivedBandLabel}: {item.workerCounts.arrived.band}</span>
                          <span>{copy.shortfallBandLabel}: {item.workerCounts.shortfall.band}</span>
                          {item.suppressed && (
                            <span className="text-[var(--ao-warn-fg)]">{copy.m3PrivacyActive}</span>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant={isSelected ? 'primary' : 'secondary'}
                        onClick={() => handleSelectCoverageBooking(item.bookingId)}
                        className="min-h-11 text-xs shrink-0"
                      >
                        {isSelected ? copy.inspectingMuster : copy.loadMuster}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div role="region" aria-label={copy.ganttTitle} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto">
          <VenueScheduleGantt
            rows={resolvedScheduleRows}
            title={copy.ganttTitle}
          />
        </div>

        {activeRows.length > 0 && (
          totals.shortfall > 0 ? (
            <div
              role="alert"
              data-testid="muster-shortfall-alert"
              className="flex items-start gap-2.5 px-4 py-3 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-warn-fg)]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold">{t('muster.alertHeading')}: </span>
                <span>{t('muster.alertBody')}</span>
              </div>
            </div>
          ) : (
            <div
              role="status"
              className="flex items-center gap-2 px-4 py-3 bg-[var(--ao-success-bg)] border border-[var(--ao-success-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-success-fg)]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('muster.allPresent')}</span>
            </div>
          )
        )}

        {/* Bottom row: Time Intervals & Uncovered Gaps Table */}
        <div className="space-y-2.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.timeIntervalsHeading}</h3>
            <span className="text-xs text-[var(--ao-muted)] tabular-nums">
              {isAttendanceLoading
                ? copy.statusLoading
                : attendanceDataUnavailable
                  ? copy.unknownNotZeroShort
                  : totals.shortfall > 0
                    ? `${totals.shortfall} ${totals.shortfall === 1 ? copy.positionsNeedStandbySingular : copy.positionsNeedStandbyPlural}`
                    : copy.allRolesCovered}
            </span>
          </div>
          {activeRows.length === 0 ? (
            <div className="p-6 text-center text-sm text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)]">
              {isAttendanceLoading
                ? copy.statusLoading
                : attendanceDataUnavailable
                  ? copy.unknownNotZeroShort
                  : t('muster.emptyState')}
            </div>
          ) : (
            <div role="region" aria-label={copy.timeIntervalsHeading} tabIndex={0} className="ao-focus min-w-0 overflow-x-auto border border-[var(--ao-border)] rounded-[var(--ao-radius-md)]">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-[var(--ao-tonal-soft)] border-b border-[var(--ao-border)] text-xs font-medium text-[var(--ao-ink-soft)]">
                    <th scope="col" className="py-2.5 px-4 whitespace-nowrap">{t('muster.colRole')}</th>
                    <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colCommitted')}</th>
                    <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colArrived')}</th>
                    <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colShortfall')}</th>
                    <th scope="col" className="py-2.5 px-4 whitespace-nowrap">{t('muster.colEta')}</th>
                    <th scope="col" className="py-2.5 px-4 text-right whitespace-nowrap">{t('muster.colTimestamp')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ao-border)]">
                  {activeRows.map((row) => {
                    const shortfall = Math.max(0, row.committed - row.arrived);
                    return (
                      <tr
                        key={row.roleCode}
                        className={
                          shortfall > 0
                            ? 'bg-[var(--ao-brass-tint)] hover:bg-[var(--ao-warn-bg)]'
                            : 'hover:bg-[var(--ao-hover-tint)]'
                        }
                      >
                        <td className="py-3 px-4">
                          <div className="font-medium text-[var(--ao-ink)]">{row.roleLabel}</div>
                          <div className="text-[11px] font-mono text-[var(--ao-muted)]">{row.roleCode}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-[var(--ao-ink)] tabular-nums">
                          {row.committed}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-[var(--ao-ink)] tabular-nums">
                          {row.arrived}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {shortfall > 0 ? (
                            <span className="font-mono text-xs font-semibold tabular-nums text-[var(--ao-danger-fg)]">
                              {copy.gapPrefix}: {shortfall}
                            </span>
                          ) : (
                            <span className="font-mono text-xs font-semibold tabular-nums text-[var(--ao-success-fg)]">
                              {copy.covered}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-[var(--ao-ink-soft)]">
                          {shortfall > 0 ? row.replacementEta ?? copy.unknownEta : t('muster.etaNotNeeded')}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-[var(--ao-muted)] tabular-nums whitespace-nowrap">
                          {row.updatedAt}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Live Worker Shift Alerts & Standby Replacement Pool */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-[var(--ao-border)] pt-4 min-w-0">
          <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.liveAlertsHeading}</h3>
              <StatusPill
                tone={mode === 'LIVE' ? (alerts.length > 0 ? 'warn' : 'success') : 'neutral'}
                label={mode === 'LIVE' ? `${alerts.length} ${copy.alertsSuffix}` : copy.signInRequired}
                showDot={false}
              />
            </div>
            {mode !== 'LIVE' ? (
              <p className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-3">
                {copy.signInForAlerts}
              </p>
            ) : alertError ? (
              <div
                role="alert"
                data-testid="muster-alerts-error"
                className="px-3 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)] break-words"
              >
                {alertError}
              </div>
            ) : alerts.length === 0 ? (
              <p className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-3">
                {copy.noOpenAlerts}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] bg-[var(--ao-surface)] rounded-[var(--ao-radius-md)] text-xs">
                {alerts.slice(0, 8).map((alert) => (
                  <li key={alert.id} className="p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[var(--ao-ink)] tabular-nums">
                        {alert.shiftRef} · {alert.alertType}
                        {alert.etaMinutes !== null ? ` (+${alert.etaMinutes}m)` : ''}
                      </span>
                      <span className="font-mono text-[var(--ao-muted)]">{alert.status}</span>
                    </div>
                    {alert.status !== 'RESOLVED' && (
                      <div className="flex flex-wrap gap-2">
                        {alert.status === 'OPEN' && (
                          <Button
                            variant="secondary"
                            disabled={updatingId === alert.id}
                            onClick={() => void handleAlertTransition(alert.id, 'ACKNOWLEDGED')}
                            className="min-h-11 text-xs"
                          >
                            {copy.acknowledge}
                          </Button>
                        )}
                        <Button
                          variant="primary"
                          disabled={updatingId === alert.id}
                          onClick={() => void handleAlertTransition(alert.id, 'RESOLVED')}
                          className="min-h-11 text-xs"
                        >
                          {copy.resolve}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-[var(--ao-radius-card)] bg-[var(--ao-tonal-soft)] border border-[var(--ao-border)] p-4 flex flex-col gap-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">{copy.standbyPoolHeading}</h3>
              {mode === 'LIVE' && authToken ? (
                <Button
                  variant="secondary"
                  disabled={standbyRetrying}
                  loading={standbyRetrying}
                  onClick={() => void handleRetryStandby()}
                  className="min-h-11 text-xs"
                >
                  {standbyRetrying ? copy.refreshing : copy.refreshPool}
                </Button>
              ) : (
                <StatusPill tone="neutral" label={copy.readOnly} showDot={false} />
              )}
            </div>
            {mode !== 'LIVE' ? (
              <p className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-3">
                {copy.signInForStandby}
              </p>
            ) : standbyError ? (
              <div
                role="alert"
                data-testid="muster-standby-error"
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-[var(--ao-danger-bg)] border border-[var(--ao-danger-border)] rounded-[var(--ao-radius-md)] text-xs text-[var(--ao-danger-fg)]"
              >
                <span className="min-w-0 break-words">
                  {copy.standbyLoadErrorFallback} ({standbyError})
                </span>
                <Button
                  variant="secondary"
                  disabled={standbyRetrying}
                  loading={standbyRetrying}
                  onClick={() => void handleRetryStandby()}
                  className="min-h-11 text-xs"
                >
                  {standbyRetrying ? copy.retrying : copy.retry}
                </Button>
              </div>
            ) : standby.length === 0 ? (
              <p className="text-xs text-[var(--ao-ink-soft)] border border-dashed border-[var(--ao-border-strong)] rounded-[var(--ao-radius-md)] p-3">
                {copy.noStandbyConfigured}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] bg-[var(--ao-surface)] rounded-[var(--ao-radius-md)] text-xs">
                {standby.slice(0, 8).map((member) => (
                  <li key={member.id} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[var(--ao-ink)]">
                      #{member.priorityRank} {member.workerLabelMasked} · {member.roleName}
                    </span>
                    <StatusPill
                      tone={member.availabilityStatus === 'READY' ? 'success' : 'neutral'}
                      label={member.availabilityStatus}
                      showDot={false}
                      mono
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Wave B: Append-Only Finance Shift Close */}
        <div
          data-testid="finance-shift-close-section"
          className="border-t border-[var(--ao-border)] pt-5 space-y-3 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[var(--ao-ink)]">
                {copy.shiftCloseHeading}
              </h3>
              <p className="text-xs text-[var(--ao-ink-soft)]">
                {isLiveSession && liveSummaryRows && liveSummaryRows.length > 0
                  ? copy.shiftCloseDescSynced
                  : copy.shiftCloseDescPending}
              </p>
            </div>
            <StatusPill
              tone={authToken && hasAuthoritativeBooking ? 'success' : 'warn'}
              label={
                authToken && hasAuthoritativeBooking
                  ? `${copy.livePrefix} · ${effectiveBookingId?.slice(0, 8)}`
                  : copy.disabledDemoBooking
              }
              showDot={false}
              mono
            />
          </div>

          {(!authToken || !hasAuthoritativeBooking) && (
            <p
              role="note"
              className="px-3 py-2 bg-[var(--ao-warn-bg)] border border-[var(--ao-warn-border)] rounded-md text-xs text-[var(--ao-warn-fg)]"
            >
              {copy.demoCloseNote}
            </p>
          )}

          <form onSubmit={(e) => void handleSubmitShiftClose(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
              <span>{copy.approvedHeadcountLabel}</span>
              <input
                type="number"
                min={0}
                max={10000}
                step={1}
                placeholder={copy.approvedHeadcountPlaceholder}
                disabled={closeBusy || !authToken || !hasAuthoritativeBooking || isWorkerRole}
                value={closeHeadcount}
                onChange={(e) => setCloseHeadcount(e.target.value)}
                data-testid="shift-close-headcount"
                className="ao-focus w-full min-h-11 px-3 bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md text-sm text-[var(--ao-ink)] tabular-nums disabled:bg-[var(--ao-tonal)] disabled:opacity-60"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
              <span>{copy.statusLabel}</span>
              <select
                disabled={closeBusy || !authToken || !hasAuthoritativeBooking || isWorkerRole}
                value={closeStatus}
                onChange={(e) => setCloseStatus(e.target.value as ShiftCloseStatus)}
                data-testid="shift-close-status"
                className="ao-focus w-full min-h-11 px-3 bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md text-sm text-[var(--ao-ink)] disabled:bg-[var(--ao-tonal)] disabled:opacity-60"
              >
                <option value="SUBMITTED">{ft("muster.inline.shiftCloseStatus.submitted", "SUBMITTED")}</option>
                {isAdminRole && <option value="FINANCE_APPROVED">{ft("muster.inline.shiftCloseStatus.financeApproved", "FINANCE_APPROVED")}</option>}
                <option value="DISPUTED">{ft("muster.inline.shiftCloseStatus.disputed", "DISPUTED")}</option>
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium text-[var(--ao-ink-soft)]">
              <span>{copy.notesLabel}</span>
              <input
                type="text"
                maxLength={300}
                disabled={closeBusy || !authToken || !hasAuthoritativeBooking || isWorkerRole}
                value={closeNotes}
                onChange={(e) => setCloseNotes(e.target.value)}
                placeholder={copy.notesPlaceholder}
                data-testid="shift-close-notes"
                className="ao-focus w-full min-h-11 px-3 bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-md text-sm text-[var(--ao-ink)] disabled:bg-[var(--ao-tonal)] disabled:opacity-60"
              />
            </label>
            <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                variant="primary"
                disabled={closeBusy || !canSubmitShiftClose}
                loading={closeBusy}
                data-testid="shift-close-submit"
                className="min-h-11"
              >
                {closeBusy ? copy.submitting : copy.recordShiftClose}
              </Button>
              {closeError && (
                <span role="alert" className="text-xs text-[var(--ao-danger-fg)] break-words">
                  {closeError}
                </span>
              )}
              {closeSuccess && (
                <span role="status" aria-live="polite" className="text-xs text-[var(--ao-success-fg)] break-words">
                  {closeSuccess}
                </span>
              )}
            </div>
          </form>

          {shiftCloses.length > 0 && (
            <ul className="divide-y divide-[var(--ao-border)] border border-[var(--ao-border)] rounded-md text-xs">
              {shiftCloses.slice(0, 8).map((sc) => (
                <li key={sc.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[var(--ao-ink)] tabular-nums">
                    {sc.bookingId.slice(0, 8)} · {sc.actorRole} · {sc.approvedHeadcount} {copy.seatsUnit}
                    {sc.notes ? ` · ${sc.notes}` : ''}
                  </span>
                  <span className="font-mono text-[var(--ao-muted)]">{sc.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SurfaceCard>
    </section>
  );
}

export default BuyerMusterPanel;
